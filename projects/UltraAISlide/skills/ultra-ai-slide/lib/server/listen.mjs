import { createServer as httpServer } from 'node:http';

export class UsageError extends Error {
  constructor(message = '1부터 65535 사이의 포트 번호를 입력하십시오.') {
    super(message);
    this.name = 'UsageError';
  }
}
export class ListenError extends Error {
  /** @param {'listen-denied'|'no-free-port'} code */
  constructor(code) {
    super(code === 'listen-denied'
      ? '로컬 서버를 열 권한이 없습니다. 이번 서버 실행 명령 하나만 승인하거나 build로 HTML 파일을 만드십시오.'
      : '사용 가능한 포트가 없습니다. --port로 다른 번호를 지정하십시오.');
    this.code = code;
  }
}

/** @param {{flag?:string,env?:string}} input @returns {{port:number,source:'flag'|'env'|'default'}} */
export function resolvePort({ flag, env }) {
  if (env === '') env = undefined;
  const value = flag ?? env ?? '4210';
  if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 65535) throw new UsageError();
  return { port: Number(value), source: flag != null ? 'flag' : env != null ? 'env' : 'default' };
}

/** @param {{handler:Function,port:number,allowReuse:boolean,probe?:(port:number)=>Promise<object|null>,createServer?:Function}} options
 * @returns {Promise<{server:object|null,port:number,reused:object|null}>} */
export async function listen({ handler, port, allowReuse, probe, createServer = httpServer }) {
  for (let p = port; p <= Math.min(port + 20, 65535); p++) {
    const server = createServer(handler);
    try {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(p, '127.0.0.1', () => {
          server.removeListener('error', reject);
          resolve();
        });
      });
      return { server, port: p, reused: null };
    } catch (error) {
      if (['EPERM', 'EACCES'].includes(error.code)) throw new ListenError('listen-denied');
      if (error.code !== 'EADDRINUSE') throw error;
      if (allowReuse && probe) {
        const reused = await probe(p);
        if (reused) return { server: null, port: p, reused };
      }
    }
  }
  throw new ListenError('no-free-port');
}

/** Idle time starts at the end of the last request, stream or run. */
export function idleTimer(minutes, shutdown) {
  let requests = 0;
  let runs = 0;
  let timer;
  let stopped = false;
  function refresh() {
    clearTimeout(timer);
    if (!stopped && minutes && !requests && !runs) timer = setTimeout(shutdown, minutes * 60000);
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
      run.done.then(() => { runs--; refresh(); });
    },
    refresh,
    stop() { stopped = true; clearTimeout(timer); }
  };
}
