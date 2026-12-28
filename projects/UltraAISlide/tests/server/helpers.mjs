import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { setImmediate } from 'node:timers/promises';

export const skillRoot = fileURLToPath(new URL('./stubs/', import.meta.url));
export const token = randomBytes(32).toString('base64url');
export const appOptions = { skillRoot, getPort:() => 4210, token, instanceId:'test' };
export const ndjson = (...rows) => rows.map(r => JSON.stringify(r)).join('\n') + '\n';
export function outline(count) {
  return ndjson({ t:'deck', title:'우산 정리', count }, ...Array.from({length:count},(_,i) =>
    ({ t:'slide', kind:i%2 ? 'statement' : 'closing', n:i+1, title:'우산을 말립니다 ' + (i+1) })), { t:'end' });
}
export const head = title => ndjson({ t:'head', title }, { t:'notes', text:'말릴 자리를 짚습니다.' }, { t:'end' });
export const spec = ndjson({ t:'deck', title:'우산 정리', count:1 }, { t:'slide', n:1, title:'말리는 곳' }) + head('우산을 펼칩니다');
export const envFor = dir => ({ HOME:dir, PATH:'', UAS_STATE_DIR:join(dir,'state'), UAS_DATA_DIR:join(dir,'data') });
export async function temp(t) {
  const dir = await mkdtemp(join(tmpdir(), 'uas-test-'));
  t.after(() => rm(dir, { recursive:true, force:true }));
  return dir;
}
export function io(dir, stdin = '') {
  const stream = () => ({ text:'', write(s) { this.text += s; } });
  return {
    cwd:dir, env:envFor(dir), stdin:Readable.from([stdin]), stdout:stream(), stderr:stream(),
    mockSpeed:0, createServer:fakeServer(), request: async () => { throw new Error('offline'); },
    spawn() { throw new Error('offline'); }
  };
}
export function fakeServer(failure, observe) {
  return handler => {
    const server = new EventEmitter();
    server.listen = (port, host, cb) => {
      observe?.(handler,port,host);
      const code = typeof failure === 'function' ? failure(port) : failure;
      if (code) server.emit('error', Object.assign(new Error(), { code }));
      else cb();
    };
    server.close = cb => cb();
    return server;
  };
}
export async function call(handler, url, { method='GET', headers={}, body='', slow=false } = {}) {
  const req = body instanceof Readable ? body : Readable.from(Array.isArray(body) ? body : [body]);
  Object.assign(req, { method, url, headers:{ host:'127.0.0.1:4210', ...headers } });
  const res = Object.assign(new EventEmitter(), {
    chunks:[], headers:{},
    setHeader(k,v) { this.headers[k.toLowerCase()] = v; },
    writeHead(status,headers={}) {
      this.status = status;
      for (const [k,v] of Object.entries(headers)) this.setHeader(k,v);
      this.headersSent = true;
    },
    write(text) { this.chunks.push(Buffer.from(text)); return !slow; },
    end(text) { if (text) this.write(text); this.ended = true; this.emit('finish'); },
    text() { return Buffer.concat(this.chunks).toString('utf8'); },
    data() { return JSON.parse(this.text()); },
    events() { return this.text().split('\n\n').filter(s => s.includes('event: ')).map(s =>
      ({ type:/event: (.+)/.exec(s)[1], id:/id: (.+)/.exec(s)?.[1], data:JSON.parse(/data: (.+)/.exec(s)[1]) })); }
  });
  await handler(req,res);
  return res;
}
export function transport(handler) {
  return async ({ path, token, body, writer, binary, expectedRun }) => {
    const headers = token ? { 'x-uas-token':token, 'x-uas-client':'cli', 'x-uas-writer':writer } : {};
    if (expectedRun !== undefined) headers['x-uas-run']=expectedRun;
    const res = await call(handler,path,{ method:token ? 'POST':'GET', body, headers });
    if (binary && res.status===200) return {headers:res.headers,bytes:Buffer.concat(res.chunks)};
    const data = res.data();
    if (data.error) throw Object.assign(new Error(), { code:data.error.code, status:res.status });
    return data;
  };
}
export async function until(check) {
  for (let i=0;i<10000;i++) {
    if (check()) return;
    await setImmediate();
  }
  throw new Error('condition not reached');
}
export function child() {
  const result = Object.assign(new EventEmitter(), {
    stdin:new PassThrough(), stdout:new PassThrough(), stderr:new PassThrough(), stopped:false,
    kill() { this.end(null); return true; },
    end(code=0) {
      if (this.stopped) return;
      this.stopped = true;
      this.stdout.end();
      this.stderr.end();
      setImmediate().then(() => this.emit('close', code));
    },
    chunks(raw) {
      const bytes = Buffer.from(raw);
      for (let i=0;i<bytes.length;i+=7) this.stdout.write(bytes.subarray(i,i+7));
    }
  });
  return result;
}
