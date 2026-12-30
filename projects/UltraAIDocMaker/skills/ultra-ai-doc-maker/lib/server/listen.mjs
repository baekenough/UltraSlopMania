// Adapted from UltraAISlide lib/server/listen.mjs.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer as httpServer, request as httpRequest } from 'node:http';

export class UsageError extends Error {
  constructor(message = '1부터 65535 사이의 포트 번호를 입력하십시오.') {
    super(message);
    this.code = 'usage';
  }
}
export class ListenError extends Error {
  /** @param {'listen-denied'|'no-free-port'} code */
  constructor(code) {
    super(code === 'listen-denied'
      ? '로컬 서버를 열 권한이 없습니다. 이번 서버 실행 명령 하나만 승인하거나 build로 문서 파일을 만드십시오.'
      : '사용 가능한 포트가 없습니다. --port로 다른 번호를 지정하십시오.');
    this.code = code === 'listen-denied' ? 'denied' : 'busy';
  }
}

/** @param {{flag?:string,env?:string}} input @returns {{port:number,source:'flag'|'env'|'default'}} */
export function resolvePort({ flag, env }) {
  if (env === '') env = undefined;
  const value = flag ?? env ?? '4220';
  if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 65535) throw new UsageError();
  return { port: Number(value), source: flag != null ? 'flag' : env != null ? 'env' : 'default' };
}

function bind(server, hostname, port) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, hostname, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });
}

function group(servers) {
  return {
    close(done) {
      let remaining = servers.length;
      if (!remaining) return done();
      for (const server of servers) {
        server.close(() => {
          if (--remaining === 0) done();
        });
      }
    },
    closeAllConnections() {
      for (const server of servers) server.closeAllConnections?.();
    },
  };
}

function requestProof({ hostname, port, challenge }, createRequest) {
  return new Promise((resolve, reject) => {
    const req = createRequest({
      hostname, port, agent: false, method: 'HEAD', path: '/api/health',
      headers: { 'X-UADM-Challenge': challenge, Connection: 'close' },
    }, res => {
      const localPort = res.socket?.localPort;
      res.resume();
      resolve({ status: res.statusCode, localPort, proof: res.headers['x-uadm-proof'] });
    });
    const timeout = setTimeout(() => req.destroy(new Error('Loopback timeout')), 1500);
    req.once('close', () => clearTimeout(timeout));
    req.once('error', reject);
    req.end();
  });
}

// A successful bind alone does not tell us which listener receives a connection.
// Each address has a separate temporary key. Include the source port to detect
// even a forwarded probe that reaches us over a different TCP connection.
function candidate(hostname, port, handler) {
  const key = randomBytes(32);
  const challenge = randomBytes(32).toString('hex');
  let ready = false;
  function proof(sourcePort) {
    const message = ['uadm-bind-v1', hostname, port, challenge, sourcePort].join('\n');
    return createHmac('sha256', key).update(message).digest();
  }
  function receive(req, res) {
    if (ready) return handler(req, res);
    if (req.method === 'HEAD' && req.url === '/api/health' && req.socket?.remoteAddress === hostname &&
        req.headers['x-uadm-challenge'] === challenge && req.socket.remotePort) {
      res.writeHead(204, { 'X-UADM-Proof': proof(req.socket.remotePort).toString('hex'), 'Cache-Control': 'no-store' });
    } else res.writeHead(503, { Connection: 'close' });
    res.end();
  }
  return {
    receive,
    async verify(send) {
      const createRequest = send ? (options, callback) => send(options, callback, receive) : httpRequest;
      const result = await requestProof({ hostname, port, challenge }, createRequest);
      return result?.status === 204 && Number.isInteger(result.localPort) &&
        typeof result.proof === 'string' && /^[a-f0-9]{64}$/.test(result.proof) &&
        timingSafeEqual(proof(result.localPort), Buffer.from(result.proof, 'hex'));
    },
    activate() {
      key.fill(0);
      ready = true;
    },
  };
}

/** @param {{handler:Function,port:number,createServer?:Function,loopbackRequest?:Function}} options
 * @returns {Promise<{server:object,port:number,reused:null}>} */
export async function listen({ handler, port, createServer = httpServer, loopbackRequest }) {
  for (let p = port; p <= Math.min(port + 20, 65535); p++) {
    const bound = [];
    const endpoints = [];
    const server = group(bound);
    let probing = false;
    try {
      for (const hostname of ['127.0.0.1', '::1']) {
        const endpoint = candidate(hostname, p, handler);
        const socket = createServer(endpoint.receive);
        try {
          await bind(socket, hostname, p);
        } catch (error) {
          if (hostname === '::1' && ['EADDRNOTAVAIL', 'EAFNOSUPPORT'].includes(error.code)) continue;
          throw error;
        }
        bound.push(socket);
        endpoints.push(endpoint);
      }
      // Some systems allow a wildcard listener (0.0.0.0 or ::) on the same port.
      // Keep it only if each specific loopback address reaches our own listener.
      probing = true;
      for (const endpoint of endpoints) {
        if (!await endpoint.verify(loopbackRequest)) throw new Error('Loopback proof failed');
      }
      for (const endpoint of endpoints) endpoint.activate();
      return { server, port: p, reused: null };
    } catch (error) {
      const stopped = new Promise(resolve => server.close(resolve));
      server.closeAllConnections();
      await stopped;
      if (['EPERM', 'EACCES'].includes(error.code)) throw new ListenError('listen-denied');
      if (!probing && error.code !== 'EADDRINUSE') throw error;
    }
  }
  throw new ListenError('no-free-port');
}

/** Idle time starts at the end of the last request, stream or run. */
export function idleTimer(minutes, shutdown, clock = globalThis) {
  let requests = 0;
  let runs = 0;
  let timer;
  let stopped = false;
  function refresh() {
    clock.clearTimeout(timer);
    if (!stopped && minutes && !requests && !runs) timer = clock.setTimeout(shutdown, minutes * 60000);
  }
  refresh();
  return {
    request(res) {
      requests++;
      refresh();
      let ended = false;
      const release = () => {
        if (ended) return;
        ended = true;
        requests--;
        refresh();
      };
      res.once('finish', release);
      res.once('close', release);
    },
    run(run) {
      runs++;
      refresh();
      run.done.then(() => {
        runs--;
        refresh();
      });
    },
    refresh,
    stop() {
      stopped = true;
      clock.clearTimeout(timer);
    }
  };
}
