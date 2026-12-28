import { createHash, timingSafeEqual } from 'node:crypto';
import { lstatSync, readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { APP_ID, VERSION, MIN_SLIDES, MAX_SLIDES, DEFAULT_SLIDES, LIMITS } from '../core/constants.mjs';
import { sanitizeText } from '../core/text.mjs';
import { serializeDeck } from '../core/spec.mjs';
import { layoutDeck } from '../core/layout.mjs';
import { buildDeckHtml } from '../deck/build-html.mjs';
import { buildPptx } from '../deck/build-pptx.mjs';
import { createRun, restoreRun } from './orchestrator.mjs';

/** @typedef {import('../core/types.mjs').DeckSpec} DeckSpec */
/** @typedef {import('./orchestrator.mjs').Run} Run */
const types = {
  '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2',
  '.ndjson': 'application/x-ndjson; charset=utf-8',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
};
const messages = {
  forbidden: '접근을 허용하지 않습니다. 로컬 주소를 확인하십시오.',
  'not-found': '요청한 파일 또는 실행을 찾을 수 없습니다.',
  invalid: '입력 형식과 장수를 확인하십시오.', busy: '이미 발표 자료를 만들고 있습니다.',
  starting: '엔진을 준비하고 있습니다. 잠시 후 다시 시도하십시오.',
  'host-mode': '채팅창에서 주제를 말씀해 주십시오.',
  'run-mismatch': '현재 실행 중인 발표 자료의 ID가 요청과 다릅니다. 실행 ID와 포트를 확인하십시오.',
  'not-ready': '아직 발표 자료가 완성되지 않았습니다.',
  'no-outline': '해당 장의 목차가 아직 없습니다.',
  'slide-busy': '다른 작성자가 이 장을 작성하고 있습니다.',
  'unknown-slide': '해당 슬라이드 번호가 없습니다.',
  'not-host': '직접 작성하려면 호스트 모드로 실행하십시오.',
  'too-large': '허용된 입력 크기를 넘었습니다.',
  timeout: '요청 본문을 받는 시간이 초과되었습니다.',
  capacity: '연결이 너무 많습니다. 다른 창을 닫고 다시 시도하십시오.',
  failed: '요청을 처리하지 못했습니다. 다시 시도하십시오.'
};
function json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(value));
}
function error(res, status, code) {
  json(res, status, { error: { code, message: messages[code] } });
}
function digest(text) {
  return createHash('sha256').update(text).digest();
}
function allowList(root) {
  const paths = new Map();
  function visit(prefix) {
    const path = join(root, prefix);
    if (!lstatSync(path, { throwIfNoEntry: false })?.isDirectory()) return;
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      if (!/^[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*$/.test(entry.name)) continue;
      const key = prefix + '/' + entry.name;
      if (entry.isDirectory()) visit(key);
      if (entry.isFile() && ['.mjs', '.css', '.html', '.svg'].includes(extname(key))) {
        paths.set('/' + key, join(root, key));
      }
    }
  }
  visit('ui');
  if (lstatSync(join(root, 'lib'), { throwIfNoEntry: false })?.isDirectory()) visit('lib/core');
  const font = 'vendor/pretendard/PretendardVariable.woff2';
  if (['vendor', 'vendor/pretendard'].every(p => lstatSync(join(root, p), { throwIfNoEntry: false })?.isDirectory())
    && lstatSync(join(root, font), { throwIfNoEntry: false })?.isFile()) paths.set('/' + font, join(root, font));
  return paths;
}
function body(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    const timer = setTimeout(() => finish(408), 10000);
    const disconnected = () => finish(400);
    const end = () => finish(0);
    function read(chunk) {
      const bytes = Buffer.from(chunk);
      size += bytes.length;
      if (size > limit) return finish(413);
      chunks.push(bytes);
    }
    function finish(status) {
      clearTimeout(timer);
      req.off('data', read);
      req.off('end', end);
      req.off('aborted', disconnected);
      req.off('error', disconnected);
      if (status) {
        req.resume?.();
        reject(status);
      } else resolve(Buffer.concat(chunks).toString('utf8'));
    }
    if (Number(req.headers['content-length']) > limit) return finish(413);
    req.on('error', disconnected);
    req.on('aborted', disconnected);
    req.on('end', end);
    req.on('data', read);
  });
}
function frame(type, data, id) {
  return (id ? 'id: ' + id + '\n' : '') + 'event: ' + type + '\ndata: ' + JSON.stringify(data) + '\n\n';
}

// Only a reconnect can enqueue a burst. Give it a bounded chance to drain.
function subscribe(res, clients) {
  let timer;
  let backlog = [];
  let bytes = 0;
  function drop() {
    if (!clients.delete(client)) return;
    clearTimeout(timer);
    backlog = [];
    if (timer && res.destroy) res.destroy();
    else if (!res.destroyed && !res.writableEnded) res.end();
  }
  function drain() {
    clearTimeout(timer);
    timer = null;
    const queue = backlog;
    backlog = [];
    bytes = 0;
    for (const item of queue) client.write(item);
  }
  const client = {
    drop,
    write(item) {
      if (!clients.has(client)) return;
      if (timer) {
        bytes += Buffer.byteLength(item);
        if (bytes > 2 * 1024 * 1024) return drop();
        backlog.push(item);
        return;
      }
      try {
        if (res.write(item) === false) {
          timer = setTimeout(drop, 3000);
          res.once('drain', drain);
        }
      } catch {
        drop();
      }
    }
  };
  clients.add(client);
  res.on('close', drop);
  res.on('error', drop);
  return client;
}

/** Does not listen.
 * @param {{engine:import('./engines/common.mjs').Engine,notice?:{code:string,message:string}|null,token:string,instanceId:string,getPort:()=>number,skillRoot:string,store?:import('./store.mjs').DeckStore|null,concurrency?:number,promptVariant?:string,frameAncestors?:string,edit?:boolean,onRunDone?:(deck:DeckSpec)=>void,onEdited?:(deck:DeckSpec,runId:string,changed:number[])=>void,onShutdown?:()=>void}} options
 * @returns {{handler:(req:object,res:object)=>void,startRun:(options:{topic:string,count:number,theme?:import('../core/types.mjs').ThemeId})=>Run,restore:(saved:{runId:string,deck:DeckSpec})=>Run,close:()=>Promise<void>}} */
export function createApp(options) {
  const { token, instanceId, getPort, concurrency } = options;
  let { engine, notice = null, store, starting = false } = options;
  const paths = allowList(options.skillRoot);
  const secret = digest(token);
  const clients = new Set();
  const finished = new Map();
  let current;
  let closed = false;
  let writes = Promise.resolve();
  const ping = setInterval(() => {
    for (const client of clients) client.write(': ping\n\n');
  }, 15000);
  ping.unref();

  function save(work) {
    writes = writes.then(work).catch(() => options.onSaveError?.());
  }
  function open(input, saved) {
    if (closed || current?.run.status === 'running') throw new Error(messages.busy);
    if (current?.run.editing) current.run.cancel();
    const entry = { start: Date.now(), entries: [], seq: 0, revision: 0, elapsedMs: 0, modified: false, willEdit: false };
    current = entry;
    const lastComplete = new Map(saved?.deck.slides.map(s => [s.n, s]));
    function snapshot(n) {
      const deck = entry.run.deck();
      const slide = deck.slides.find(s => s.n === n);
      // A cancelled or expired correction replays the last slide to the UI.
      // Its replay must not touch a restored deck or produce another CLI result.
      if (lastComplete.has(n) && JSON.stringify(lastComplete.get(n)) === JSON.stringify(slide)) return;
      entry.modified = true;
      // Another worker may already have parsed end but not yet passed its own checks.
      lastComplete.set(n, slide);
      if (!store) return;
      entry.savedCount = deck.count;
      deck.slides = deck.slides.map(s => lastComplete.get(s.n) ?? { ...s, complete: false });
      save(async () => {
        try {
          await store.save(entry.run.id, deck);
          entry.saveFailed = false;
        } catch (error) {
          entry.saveFailed = true;
          throw error;
        }
      });
    }
    function emit(type, data) {
      if (closed && type === 'edit.done') return;
      if (type === 'run.error' && data.code === 'start-failed' && notice?.code === data.code) {
        data = { ...data, message: notice.message };
      }
      if (!type.startsWith('edit.')) entry.elapsedMs = data.elapsedMs ?? data.t;
      const seq = ++entry.seq;
      const message = frame(type, data, data.runId + ':' + seq);
      if (type === 'outline.line' || type === 'outline.partial') {
        entry.entries = entry.entries.filter(e => e.partial !== data.n);
      }
      entry.entries.push({ seq, message, partial: type === 'outline.partial' ? data.n : undefined });
      for (const client of clients) client.write(message);
      if (type === 'slide.start') entry.html = null;
      if (type === 'run.start') options.onRunStart?.(data.runId);
      if (type === 'slide.done' && entry.run) snapshot(data.n);
      if (type === 'edit.start') entry.willEdit = true;
      if (type === 'edit.done') {
        const changed = data.slides.map(s => s.n);
        if (changed.length) {
          entry.revision = seq;
          entry.html = null;
        }
        commit(entry, changed);
      }
      if (type === 'run.done') {
        entry.revision = seq;
        finished.set(data.runId, entry);
        if (finished.size > 3) finished.delete(finished.keys().next().value);
        // Restore emits synchronously before the run object is returned.
        if (entry.run && entry.modified) commit(entry);
      }
      if (type === 'run.error' || type === 'run.cancelled') options.onRunEnd?.(type, data);
    }
    const canSave = () => Boolean(store) && !entry.saveFailed;
    entry.run = saved
      ? restoreRun({ ...saved, emit, hostEditable: engine.name === 'host' })
      : createRun({ ...input, theme: input.theme ?? options.theme, engine, concurrency, emit, canSave,
        dataDir: store?.restoreDir, edit: options.edit, promptVariant: options.promptVariant });
    options.idle?.run(entry.run);
    return entry.run;
  }
  function commit(entry, changed) {
    entry.modified = false;
    const { run, revision } = entry;
    // Capture this version now, even if the edit ends before the first file is written.
    const deck = run.deck();
    if (store && (!changed || changed.length)) {
      const rewrite = Boolean(changed) || entry.savedCount !== deck.count;
      save(async () => {
        if (rewrite) await store.save(run.id, deck);
        const html = entry.revision === revision ? (entry.html ??= buildDeckHtml(layoutDeck(deck))) : buildDeckHtml(layoutDeck(deck));
        await store.saveHtml(run.id, await html);
      });
    }
    if (changed) {
      if (options.onEdited) save(() => options.onEdited(deck, run.id, changed));
    } else {
      if (options.onRunDone) save(() => options.onRunDone(deck));
      if (options.onResult) save(() => options.onResult(deck, run.id, entry.willEdit));
    }
  }
  function hello() {
    const run = current?.run;
    return frame('hello', {
      engine: engine.name, starting, version: VERSION, notice,
      limits: { min: MIN_SLIDES, max: MAX_SLIDES, default: DEFAULT_SLIDES },
      run: run ? { id: run.id, status: run.status, seq: current.seq, elapsedMs: run.status === 'running'
        ? Date.now() - current.start : current.elapsedMs } : null
    });
  }
  function events(req, res) {
    if (clients.size >= 16) return error(res, 429, 'capacity');
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', Connection: 'keep-alive' });
    const client = subscribe(res, clients);
    const run = current?.run;
    client.write(hello());
    if (!run) return;
    const [id, seq] = (req.headers['last-event-id'] || '').split(':');
    // Restoring the same run ID can produce a shorter event history after a restart.
    const last = id === run.id && /^\d+$/.test(seq) ? Number(seq) : 0;
    const after = last > current.seq ? 0 : last;
    for (const item of current.entries) if (item.seq > after) client.write(item.message);
  }
  async function download(res, entry, name, query) {
    if (entry.run.status !== 'done') return error(res, 409, 'not-ready');
    const deck = entry.run.deck();
    const { revision } = entry;
    const editing = entry.run.editing;
    const ext = extname(name);
    const base = deck.title.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || '발표';
    const disposition = ext === '.html' && query.get('download') !== '1' ? 'inline' : 'attachment';
    const bytes = ext === '.ndjson' ? serializeDeck(deck)
      : ext === '.pptx' ? await buildPptx(layoutDeck(deck))
        : await (entry.html ??= buildDeckHtml(layoutDeck(deck)));
    res.writeHead(200, {
      'Content-Type': types[ext],
      'X-UAS-Run': entry.run.id,
      'X-UAS-Revision': String(revision),
      ...(editing ? { 'X-UAS-Editing': '1' } : {}),
      'X-UAS-Slides': String(deck.slides.length),
      'X-UAS-Fallbacks': deck.slides.filter(s => s.fallback).map(s => s.n).join(','),
      'Content-Disposition': disposition + "; filename*=UTF-8''" + encodeURIComponent(base + ext)
    });
    res.end(bytes);
  }
  async function route(req, res) {
    const { method, headers } = req;
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store');
    const hosts = ['127.0.0.1:' + getPort(), 'localhost:' + getPort()];
    const path = req.url.split('?')[0];
    if (!hosts.includes(headers.host) ||
        (headers.origin !== undefined && !hosts.some(h => headers.origin === 'http://' + h)) ||
        (path.startsWith('/api/') && ![undefined, 'same-origin', 'none'].includes(headers['sec-fetch-site']))) return error(res, 403, 'forbidden');
    const post = method === 'POST';
    if (post && !timingSafeEqual(secret, digest(headers['x-uas-token'] ?? ''))) return error(res, 403, 'forbidden');
    if (closed || !/^\/[a-zA-Z0-9_.\/-]*$/.test(path) || path.includes('..')) return error(res, 404, 'not-found');
    const query = new URLSearchParams(req.url.slice(path.length));
    const match = /^\/api\/runs\/([\w-]+)\/(lines|cancel|finish|deck\.html|deck\.pptx|spec\.ndjson)$/.exec(path);
    const [, id, action] = match ?? [];
    if (method === 'GET') {
      if (path === '/' || paths.has(path)) {
        const key = path === '/' ? '/ui/index.html' : path;
        if (!paths.has(key)) return error(res, 404, 'not-found');
        let content = await readFile(paths.get(key));
        if (key === '/ui/index.html') {
          const parents = options.frameAncestors;
          const ancestors = parents && /^[^;\r\n]+$/.test(parents) ? parents : "'none'";
          res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors " + ancestors);
          if (path === '/') {
            const value = token.replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
            content = content.toString('utf8').replaceAll('__UAS_TOKEN__', () => value);
          }
        }
        res.writeHead(200, { 'Content-Type': types[extname(key)] });
        return res.end(content);
      }
      if (path === '/api/events') return events(req, res);
      if (path === '/api/health') {
        const run = current?.run;
        return json(res, 200, { app: APP_ID, version: VERSION, instanceId, pid: process.pid, engine: engine.name, starting,
          run: run ? { id: run.id, status: run.status } : null });
      }
      const entry = id && (current?.run.id === id ? current : finished.get(id));
      if (entry && action.includes('.')) return download(res, entry, action, query);
    }
    if (!post || !(path === '/api/runs' || path === '/api/shutdown' ||
      ['cancel', 'finish', 'lines'].includes(action))) return error(res, 404, 'not-found');
    let text;
    try {
      text = await body(req, action === 'lines' ? 262144 : 8192);
    } catch (status) {
      res.setHeader('Connection', 'close');
      return error(res, status, status === 413 ? 'too-large' : status === 408 ? 'timeout' : 'invalid');
    }
    // Check after the last await. No other request can change the run between
    // this check and the synchronous write, finish or commitment to shut down.
    if (closed) return error(res, 404, 'not-found');
    const run = current?.run;
    const expected = headers['x-uas-run'];
    const guarded = action === 'lines' || action === 'finish' || path === '/api/shutdown';
    if (guarded && expected !== undefined && (run?.id !== expected || (id && id !== expected))) {
      return error(res, 409, 'run-mismatch');
    }
    if (path === '/api/shutdown') {
      closed = true;
      if (run?.editing) run.cancel();
      json(res, 202, {});
      setImmediate(() => options.onShutdown?.());
      return;
    }
    if (path === '/api/runs') {
      if (starting) return error(res, 409, 'starting');
      if (run?.status === 'running') return error(res, 409, 'busy');
      const host = engine.name === 'host';
      if (host && headers['x-uas-client'] !== 'cli') return error(res, 409, 'host-mode');
      let input;
      try {
        input = JSON.parse(text);
      } catch {
        return error(res, 400, 'invalid');
      }
      const topic = typeof input?.topic === 'string' && sanitizeText(input.topic, LIMITS.topic);
      const count = input?.count ?? DEFAULT_SLIDES;
      if (!topic || !Number.isInteger(count) || count < (host ? 1 : MIN_SLIDES) || count > MAX_SLIDES ||
          (input.theme !== undefined && !['harbor', 'forest', 'cobalt', 'clay', 'plum', 'honey', 'graphite'].includes(input.theme))) {
        return error(res, 400, 'invalid');
      }
      return json(res, 202, { runId: open({ topic, count, theme: input.theme }).id });
    }
    if (!run || run.id !== id) return error(res, 404, 'not-found');
    if (action === 'cancel') run.cancel();
    else if (engine.name !== 'host') return error(res, 409, 'not-host');
    else if (action === 'finish') run.finish();
    else {
      const source = query.get('source');
      const n = Number(query.get('n'));
      const writer = headers['x-uas-writer'];
      if (!writer || writer.length > 128 || !['outline', 'slide', 'combined'].includes(source)) return error(res, 400, 'invalid');
      const correcting = run.status === 'done';
      const result = run.push({ source, n, writer }, text, query.get('final') === '1');
      if (correcting && run.status === 'running') options.idle?.run(run);
      if (!result.ok) return error(res, result.code === 'too-large' ? 413 : 409, result.code);
      const { accepted, skipped, unused, unusedOmitted } = result;
      return json(res, 200, { accepted, skipped, unused, unusedOmitted });
    }
    json(res, 202, {});
  }
  return {
    handler(req, res) {
      options.idle?.request(res);
      return route(req, res).catch(() => {
        if (!res.headersSent) error(res, 500, 'failed');
        else res.end();
      });
    },
    activate(ready) {
      const fallback = engine.name === 'codex' && ready.engine.name === 'host' && ready.notice?.code === 'start-failed';
      if (closed || (!starting && !fallback)) return;
      ({ engine, notice, store } = ready);
      starting = false;
      for (const client of clients) client.write(hello());
    },
    startRun: input => open(input),
    restore: saved => open(null, saved),
    async close() {
      closed = true;
      clearInterval(ping);
      current?.run.cancel();
      for (const client of clients) client.drop();
      await Promise.all([writes, engine.stop()]);
    }
  };
}
