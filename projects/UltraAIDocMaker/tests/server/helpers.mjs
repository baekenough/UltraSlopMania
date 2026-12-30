// Adapted from UltraAISlide tests/server/helpers.mjs.
import { EventEmitter } from 'node:events';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { setImmediate } from 'node:timers/promises';
import { createApp } from '../../skills/ultra-ai-doc-maker/lib/server/http.mjs';
import { main } from '../../skills/ultra-ai-doc-maker/lib/server/cli.mjs';
import { responseError } from '../../skills/ultra-ai-doc-maker/lib/server/push-client.mjs';
import { runtimeStatus } from '../../skills/ultra-ai-doc-maker/lib/setup/runtime.mjs';
import { makeDocument } from '../../skills/ultra-ai-doc-maker/lib/make.mjs';
import { parseModel } from '../../skills/ultra-ai-doc-maker/lib/core/parse.mjs';

export const secret = () => randomBytes(32).toString('base64url');
export const ndjson = (...rows) => rows.map(row => JSON.stringify(row)).join('\n') + '\n';
export const header = { t: 'doc', type: 'report', title: '도서관 운영', institution: '가온시' };
export const para = (text, id = 'b1') => ({ t: 'para', id, text });
export const body = '도서관 개방을 성공적으로 마쳤습니다.';
export const fixed = '도서관 개방을 마쳤습니다.';
export const fix = ndjson({ t: 'fix', at: 'b1', rule: 'S01', text: fixed }, { t: 'done', portion: 1, read: 3 });
export const meta = { t: 'meta', summary: '도서관 운영 결과', keywords: ['도서관'] };
export const model = ndjson(header, para(body), meta, { t: 'end' });
export const draft = ndjson(header, para('개방일은 [[q:date]]입니다.'),
  { t: 'question', id: 'date', label: '개방일', ask: '언제 엽니까?' }, meta, { t: 'end' });
export const host = '127.0.0.1:4220';
export const page = { origin: 'http://' + host, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };

export async function documentBytes() {
  const input = parseModel(ndjson(header, para('가온시 도서관'), meta, { t: 'end' }));
  return (await makeDocument({ model: input.model })).hwpx;
}

export async function temp(t) {
  const dir = await mkdtemp(join(tmpdir(), 'uadm-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

export function envFor(dir) {
  const env = {
    HOME: dir, PATH: '', TMPDIR: dir, UADM_RUNTIME_DIR: process.env.UADM_RUNTIME_DIR,
    UADM_STATE_DIR: join(dir, 'state'), UADM_DATA_DIR: join(dir, 'data'),
  };
  if (!runtimeStatus(env).ready) throw new Error('UADM_RUNTIME_DIR is required');
  return env;
}

export function fakeServer(failure, observe) {
  return handler => {
    const server = new EventEmitter();
    server.listen = (port, hostname, cb) => {
      observe?.(handler, port, hostname);
      const code = typeof failure === 'function' ? failure(port, hostname) : failure;
      if (code) server.emit('error', Object.assign(new Error(), { code }));
      else cb();
    };
    server.close = cb => cb();
    return server;
  };
}

export function fakeLoopback({ hostname, method, path, headers }, accept, handler) {
  const localPort = 51000;
  const req = {
    method, url: path, socket: { remotePort: localPort, remoteAddress: hostname },
    headers: Object.fromEntries(new Headers(headers)),
  };
  const outgoing = new EventEmitter();
  const res = {
    socket: { localPort }, headers: {},
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    writeHead(status, headers = {}) {
      this.statusCode = status;
      for (const [name, value] of Object.entries(headers)) this.setHeader(name, value);
    },
    resume() {},
    end() {
      accept(this);
      outgoing.emit('close');
    },
  };
  outgoing.end = () => handler(req, res);
  return outgoing;
}

export function io(dir, input = '') {
  const stream = () => ({ text: '', write(s) { this.text += s; } });
  return {
    cwd: dir, env: envFor(dir), stdin: input instanceof Readable ? input : Readable.from([input]),
    stdout: stream(), stderr: stream(), mockSpeed: 0, createServer: fakeServer(),
    loopbackRequest: fakeLoopback,
    request: async () => { throw new Error('offline'); },
    spawn() { throw new Error('offline'); },
  };
}

export async function cli(dir, args, input, extra) {
  const ctx = Object.assign(io(dir, input), extra);
  const code = await main([...args, '--json'], ctx);
  return { code, data: JSON.parse(ctx.stdout.text), message: ctx.stderr.text };
}

export function clock() {
  let time = 0;
  let serial = 0;
  const timers = new Map();
  return {
    now: () => time,
    setTimeout(fn, delay) {
      timers.set(++serial, { fn, at: time + delay });
      return serial;
    },
    clearTimeout: id => timers.delete(id),
    tick(ms) {
      const to = time + ms;
      for (;;) {
        const first = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
        if (!first || first[1].at > to) break;
        timers.delete(first[0]);
        time = first[1].at;
        first[1].fn();
      }
      time = to;
    },
  };
}

export async function call(handler, url, { method = 'GET', headers = {}, body = '', slow = false } = {}) {
  if ((headers['x-uadm-token'] || headers['x-uadm-session']) && !('x-uadm-challenge' in headers)) {
    headers = { ...headers, 'x-uadm-challenge': randomBytes(32).toString('hex') };
  }
  const req = body instanceof Readable ? body : Readable.from(Array.isArray(body) ? body : [body]);
  Object.assign(req, { method, url, headers: { host, ...headers } });
  const res = Object.assign(new EventEmitter(), {
    chunks: [], headers: {},
    setHeader(key, value) { this.headers[key.toLowerCase()] = value; },
    writeHead(status, values = {}) {
      this.status = status;
      for (const [key, value] of Object.entries(values)) this.setHeader(key, value);
      this.headersSent = true;
    },
    write(text) {
      this.chunks.push(Buffer.from(text));
      return !slow;
    },
    end(text) {
      if (text) this.write(text);
      this.ended = true;
      this.emit('finish');
    },
    bytes() { return Buffer.concat(this.chunks); },
    text() { return this.bytes().toString('utf8'); },
    data() { return JSON.parse(this.text()); },
    events() {
      const frames = this.text().split('\n\n').filter(s => s.includes('event: '));
      return frames.map(s => ({
        type: /event: (.+)/.exec(s)[1], id: /id: (.+)/.exec(s)?.[1], data: JSON.parse(/data: (.+)/.exec(s)[1]),
      }));
    },
  });
  await handler(req, res);
  if ('set-cookie' in res.headers) throw new Error('Unexpected cookie');
  return res;
}

export function transport(handler) {
  return async ({ path, token, method, body, binary, expected, challenge, verifyResponse }) => {
    const headers = token ? { 'x-uadm-token': token } : {};
    if (challenge) headers['x-uadm-challenge'] = challenge;
    if (expected) headers['x-uadm-doc'] = expected;
    const res = await call(handler, path, { method, body, headers });
    verifyResponse?.(res.status, res.headers);
    if (binary && res.status === 200) return { headers: res.headers, bytes: res.bytes() };
    const data = res.data();
    if (data.error) throw Object.assign(responseError(data.error, data), { status: res.status });
    return data;
  };
}

export async function until(check) {
  for (let i = 0; i < 10000; i++) {
    if (check()) return;
    await setImmediate();
  }
  throw new Error('Condition not reached');
}

export async function setup(t, extra = {}) {
  const dir = await temp(t);
  const token = secret();
  const env = envFor(dir);
  const timer = clock();
  const app = createApp({ getPort: () => 4220, instanceId: 'test', token, env, clock: timer, ...extra });
  t.after(() => app.close());
  const auth = { 'x-uadm-token': token };
  const get = (url, headers = auth) => call(app.handler, url, { headers });
  const post = (url, body = '', headers = auth) => call(app.handler, url, { method: 'POST', body, headers });
  const start = async () => (await post('/api/docs', JSON.stringify({ host: true }))).data().id;
  const login = (code, headers = page) => post('/api/session', JSON.stringify({ code }), headers);
  async function session() {
    const res = await login(app.issueLink().code);
    if (res.status !== 200) throw new Error('Invalid login');
    return { ...page, 'x-uadm-session': res.data().session };
  }
  return { dir, env, app, timer, token, auth, get, post, start, login, session };
}
