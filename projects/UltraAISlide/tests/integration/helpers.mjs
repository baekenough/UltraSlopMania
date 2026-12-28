import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import { createEngine } from '../../skills/ultra-ai-slide/lib/server/engines/index.mjs';
import { createRun } from '../../skills/ultra-ai-slide/lib/server/orchestrator.mjs';

export const skillRoot = fileURLToPath(new URL('../../skills/ultra-ai-slide/', import.meta.url));
export const TOPIC = '베란다 화분을 겨울에 들여놓는 순서';

/** A whole run with the mock engine and no waiting, the editing step included.
 * `first` is the deck at the moment of run.done, before the step can change it. */
export async function mockRun({ count = 10, env = {}, theme, edit = true } = {}) {
  const events = [];
  let first;
  const engine = createEngine('mock', { env, mockSpeed: 0 });
  await engine.start();
  const run = createRun({ engine, topic: TOPIC, count, theme, edit, emit(type, data) {
    events.push({ type, ...structuredClone(data) });
    if (type === 'run.done') first = structuredClone(run.deck());
  } });
  const { status } = await run.done;
  await waitFor(() => !run.editing);
  await engine.stop();
  return { run, first, events, status, of: (type, n) => events.filter(e => e.type === type && (n === undefined || e.n === n)) };
}

export async function tempDir(t) {
  const dir = await mkdtemp(join(tmpdir(), 'uas-integration-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

export function cliIo(cwd, stdin = '') {
  const sink = () => ({ text: '', write(s) { this.text += s; return true; } });
  return { cwd, env: {}, stdin: Readable.from([stdin]), stdout: sink(), stderr: sink() };
}

/** `serve` with the mock engine, all files in one folder and a server that never listens. */
export function serveIo(dir) {
  return {
    ...cliIo(dir), mockSpeed: 0,
    env: { HOME: dir, PATH: '', UAS_STATE_DIR: join(dir, 'state'), UAS_DATA_DIR: join(dir, 'data') },
    request: async () => { throw new Error('offline'); },
    createServer: () => Object.assign(new EventEmitter(), { listen(port, host, done) { done(); }, close(done) { done(); } }),
  };
}

/** Calls the HTTP handler directly. No port is opened. */
export async function request(handler, url, { method = 'GET', headers = {}, body = '' } = {}) {
  const req = Object.assign(Readable.from([body]), { method, url, headers: { host: '127.0.0.1:4210', ...headers } });
  const res = Object.assign(new EventEmitter(), {
    chunks: [], headers: {}, status: 0,
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    writeHead(status, values = {}) { this.status = status; for (const [k, v] of Object.entries(values)) this.setHeader(k, v); },
    write(chunk) { this.chunks.push(Buffer.from(chunk)); return true; },
    end(chunk) { if (chunk) this.write(chunk); this.emit('close'); },
  });
  Object.defineProperties(res, {
    bytes: { get() { return Buffer.concat(this.chunks); } },
    text: { get() { return this.bytes.toString('utf8'); } },
  });
  await handler(req, res);
  return res;
}

export async function waitFor(check, limit = 10000) {
  for (const end = Date.now() + limit; Date.now() < end; await new Promise(r => setTimeout(r, 5))) {
    const value = await check();
    if (value) return value;
  }
  throw new Error('timed out');
}

export function deckData(html) {
  return JSON.parse(/<script type="application\/json" id="uas-deck">([\s\S]*?)<\/script>/.exec(html)[1]);
}

/** Entries of a ZIP file from its central directory. */
export function unzip(bytes) {
  const zip = Buffer.from(bytes);
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  if (end < 0) throw new Error('not a ZIP file');
  const files = new Map();
  for (let i = 0, at = zip.readUInt32LE(end + 16); i < zip.readUInt16LE(end + 10); i++) {
    const method = zip.readUInt16LE(at + 10);
    const size = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const local = zip.readUInt32LE(at + 42);
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength);
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const raw = zip.subarray(start, start + size);
    files.set(name, (method === 8 ? inflateRawSync(raw) : raw).toString('utf8'));
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  return files;
}
