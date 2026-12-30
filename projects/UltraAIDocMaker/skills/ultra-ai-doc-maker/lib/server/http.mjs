// Adapted from UltraAISlide lib/server/http.mjs.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { constants, open } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_ID, DOC_TYPES, LIMITS } from '../core/constants.mjs';
import { validateModel } from '../core/model.mjs';
import { serializeModel } from '../core/parse.mjs';
import { safeFileName, cleanText } from '../core/text.mjs';
import { DocError } from '../core/types.mjs';
import {
  checkFormInstitution, documentRules, documentTitle, InputError, portionOf, readMap, refusedError, validFormId,
} from '../make.mjs';
import { runtimeStatus } from '../setup/runtime.mjs';
import { readHwpxContent } from '../hwpx/content.mjs';
import { lookupInstitution, searchInstitutions } from '../rules/institutions.mjs';
import { analyseForm } from '../forms/analyse.mjs';
import { searchForms, loadForm, openOwnForm, saveMap } from '../forms/catalog.mjs';
import { cached, digest as fileDigest, privateArea } from '../forms/fetch.mjs';
import { createSession } from './session.mjs';
import { createEvents } from './events.mjs';
import { errorInfo, runtimeNotice } from './state.mjs';

export const VERSION = '1.0.0';
const maxFormBytes = 20 * 1024 * 1024;
const root = fileURLToPath(new URL('../../', import.meta.url));
const types = {
  '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.wasm': 'application/wasm',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2',
  '.ndjson': 'application/x-ndjson; charset=utf-8', '.hwpx': 'application/hwp+zip',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};
const assets = new Set([
  'ui/index.html', 'ui/logo.svg', 'ui/fonts/PretendardVariable.woff2', 'ui/styles.css',
  ...'api app content geometry panels preview proposal renderer request state stream viewer'.split(' ').map(name => 'ui/' + name + '.mjs'),
  ...'constants types text parse model normalise'.split(' ').map(name => 'lib/core/' + name + '.mjs'),
  'lib/adapters/rhwp.mjs',
]);

async function asset(path, skill, runtime) {
  const dependency = path === '/deps/rhwp.js' || path === '/deps/rhwp_bg.wasm';
  const key = path === '/' ? 'ui/index.html' : path.slice(1);
  if (!dependency && !assets.has(key)) return null;
  const parts = dependency ? ['node_modules', '@rhwp', 'core', path.slice(6)] : key.split('/');
  let file = resolve(dependency ? runtime : skill);
  let handle;
  try {
    for (const part of parts) {
      if (!lstatSync(file).isDirectory()) return null;
      file = join(file, part);
    }
    const entry = lstatSync(file);
    if (!entry.isFile()) return null;
    // Refuse a replaced leaf even if its parent was swapped after the walk.
    handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const opened = await handle.stat();
    if (!opened.isFile() || entry.dev !== opened.dev || entry.ino !== opened.ino) return null;
    return { type: types[extname(file)], bytes: await handle.readFile() };
  } catch {
    return null;
  } finally {
    await handle?.close();
  }
}

function headers(res, ancestors) {
  const frames = ancestors && /^[^;\r\n]+$/.test(ancestors) ? ancestors : "'none'";
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; " +
    "style-src 'self'; font-src 'self'; img-src 'self' data: blob:; connect-src 'self'; " +
    "base-uri 'none'; form-action 'none'; frame-ancestors " + frames);
}

function json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(value));
}

function fail(code, status = 409) {
  throw Object.assign(new DocError(code, errorInfo(code).message), { status });
}

function parse(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    fail('usage', 400);
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) fail('usage', 400);
  return data;
}

function body(req, limit, clock) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    const timer = clock.setTimeout(() => finish(408), 10000);
    const disconnected = () => finish(400);
    const end = () => finish(0);
    function read(chunk) {
      const bytes = Buffer.from(chunk);
      size += bytes.length;
      if (size > limit) return finish(413);
      chunks.push(bytes);
    }
    function finish(status) {
      clock.clearTimeout(timer);
      req.off('data', read);
      req.off('end', end);
      req.off('aborted', disconnected);
      req.off('error', disconnected);
      if (status) {
        req.resume?.();
        reject({ status, code: status === 413 ? 'too-large' : 'usage' });
      } else resolve(Buffer.concat(chunks));
    }
    if (Number(req.headers['content-length']) > limit) return finish(413);
    req.on('error', disconnected);
    req.on('aborted', disconnected);
    req.on('end', end);
    req.on('data', read);
  });
}

function decode(buffer) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    fail('bad-file', 400);
  }
}

function digest(text) {
  return createHash('sha256').update(typeof text === 'string' ? text : '').digest();
}

function validChallenge(value) {
  return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
}

/** @param {string} token @param {string} instanceId @param {number} port @param {string} challenge */
export function cliProof(token, instanceId, port, challenge) {
  if (!token || !validChallenge(challenge)) fail('bad-code', 403);
  return createHmac('sha256', token).update(['uadm-cli-v1', instanceId, port, challenge].join('\n')).digest();
}

/** @param {string|Buffer} key @param {string} id @param {string} challenge
 * @param {string} method @param {string} path @param {number} status */
export function responseProof(key, id, challenge, method, path, status) {
  const message = ['uadm-resp-v1', id, challenge, method, path, status].join('\n');
  return createHmac('sha256', key).update(message).digest();
}

// Sign at the common header boundary, including errors, empty 204s and SSE.
function signResponse(req, res, key, id) {
  const challenge = req.headers['x-uadm-challenge'];
  if (!validChallenge(challenge)) fail('bad-code', 403);
  if (!res) return; // The same request is re-authorized after asynchronous work.
  const { method, url } = req;
  const writeHead = res.writeHead;
  res.writeHead = function (status, ...rest) {
    const proof = responseProof(key, id, challenge, method, url, status);
    this.setHeader('X-UADM-Proof', proof.toString('hex'));
    return writeHead.call(this, status, ...rest);
  };
}

function access(token, instanceId, port, now) {
  const secret = digest(token);
  const sessions = new Map();
  let pending;
  const invalid = () => fail('bad-code', 403);

  function issue() {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const code = Array.from(randomBytes(8), byte => alphabet[byte & 31]).join('');
    pending = { hash: digest(code), expires: now() + 600000, tries: 0 };
    return { link: 'http://127.0.0.1:' + port() + '/#c=' + code, code };
  }

  function login(text, observed) {
    if (!pending || pending !== observed || now() >= pending.expires) return invalid();
    let code;
    try {
      code = JSON.parse(text)?.code;
    } catch {
      // A malformed JSON attempt from this page counts as a wrong guess.
    }
    if (!timingSafeEqual(pending.hash, digest(code))) {
      if (++pending.tries >= 5) pending = null;
      return invalid();
    }
    pending = null;
    const session = randomBytes(32).toString('base64url');
    if (sessions.size === 8) {
      const oldest = sessions.keys().next().value;
      sessions.get(oldest).controller.abort();
      sessions.delete(oldest);
    }
    const peerId = randomBytes(16).toString('hex');
    const peer = randomBytes(32);
    sessions.set(digest(session), { controller: new AbortController(), peerId, peer });
    return { session, peerId, peer: peer.toString('hex') };
  }

  function pageProof(headers) {
    const id = headers['x-uadm-peer'];
    const challenge = headers['x-uadm-challenge'];
    if (!validChallenge(challenge)) invalid();
    for (const { peerId, peer } of sessions.values()) {
      if (id !== peerId) continue;
      const message = ['uadm-page-v1', peerId, challenge].join('\n');
      return { proof: createHmac('sha256', peer).update(message).digest('hex') };
    }
    invalid();
  }

  function authorize(req, path, res) {
    const { headers: h, method } = req;
    const hosts = ['127.0.0.1:' + port(), 'localhost:' + port()];
    if (!hosts.includes(h.host) || (h.origin !== undefined && h.origin !== 'http://' + h.host)) invalid();
    if (!path.startsWith('/api/') && !h['x-uadm-session'] && !h['x-uadm-token']) return null;
    const site = h['sec-fetch-site'];
    const own = site === 'same-origin';
    if (site !== undefined && !own) invalid();
    if (method === 'GET' && path === '/api/health') return null;
    if (path === '/api/proof') {
      if (method !== 'GET' || !own || h['x-uadm-session'] !== undefined ||
          h['x-uadm-token'] !== undefined || h['last-event-id'] !== undefined) invalid();
      return null;
    }
    if (method === 'POST' && path === '/api/session') {
      if (!own || !h.origin || !/^application\/json(?:\s*;|$)/i.test(h['content-type'] ?? '')) invalid();
      return null;
    }
    if (token && timingSafeEqual(secret, digest(h['x-uadm-token']))) {
      signResponse(req, res, token, instanceId);
      if (/\/(answer|original\.hwpx)$/.test(path)) invalid();
      return secret;
    }
    if (!own || (method === 'POST' && !h.origin)) invalid();
    const candidate = digest(h['x-uadm-session']);
    let match;
    for (const key of sessions.keys()) if (timingSafeEqual(key, candidate)) match = key;
    if (!match) invalid();
    const { peer, peerId } = sessions.get(match);
    signResponse(req, res, peer, peerId);
    if (path.startsWith('/api/docs/') && path.endsWith('/confirm')) invalid();
    if (['/api/link', '/api/shutdown'].includes(path) || /\/(lines|edits|prose)$/.test(path)) invalid();
    return match;
  }

  return {
    issue, login, authorize, pageProof,
    pending: () => pending,
    isToken: key => key === secret,
    signal: key => sessions.get(key)?.controller.signal,
    close() {
      pending = null;
      for (const session of sessions.values()) session.controller.abort();
      sessions.clear();
    },
  };
}

function answerLine(text, doc) {
  const line = text.replace(/\r?\n$/, '');
  if (/[\r\n]/.test(line) || Buffer.byteLength(line) > LIMITS.lineBytes) fail('usage', 400);
  const row = parse(line);
  if (row.t !== 'answer') fail('usage', 400);
  const [issue] = validateModel(row, { line: true });
  if (issue) return { reason: issue.code };
  // JSON.parse retains the last occurrence of a repeated key. The only valid
  // object here contains three string keys and three string values.
  if (line.match(/"(?:[^"\\]|\\.)*"/gu)?.length !== 6) fail('usage', 400);
  if (!doc.version().result.questions.some(q => q.id === row.id)) return { reason: 'question-not-found' };
  return { line: JSON.stringify({ t: 'answer', id: row.id, value: row.value }) };
}

function refuseAnswer(res, reason) {
  const error = refusedError([{ reason, line: 1 }]);
  const code = ['question-not-found', 'question-marker-missing', 'invalid-answer'].includes(reason) ? reason
    : ['invalid-disclosure', 'invalid-department'].includes(reason) ? 'invalid-answer' : error.code;
  return json(res, 400, { error: { code, message: error.message } });
}

// Loading a catalogue HWP again could regenerate a missing conversion. A GET
// may only read bytes already verified during analysis, never convert or fetch.
async function analysedBytes(known, env) {
  const { id, shipped, sha256, hwpxSha256 } = known;
  const converted = sha256 !== hwpxSha256;
  const dir = (!shipped || converted) && await privateArea(env, '.forms', false);
  const file = shipped || (dir && join(dir, id + (converted ? '.hwp' : '.hwpx')));
  const bytes = file && await cached(file, maxFormBytes);
  if (!bytes?.byteLength || bytes.byteLength > maxFormBytes || fileDigest(bytes) !== sha256) return null;
  if (!converted) return bytes;
  const name = id.startsWith('own-') ? id : sha256;
  const hwpx = dir && await cached(join(dir, name + '.hwpx'), maxFormBytes);
  if (!hwpx?.byteLength || hwpx.byteLength > maxFormBytes || fileDigest(hwpx) !== hwpxSha256) return null;
  return hwpx;
}

function download(res, doc, name, cli) {
  const live = name === 'preview.hwpx' || name === 'content.json';
  if (cli && (name === 'document.hwpx' || name === 'document.docx')) {
    const waiting = doc.confirmation();
    if (waiting) throw waiting;
  }
  const version = live ? doc.preview() : doc.version();
  if (!version) fail('not-ready');
  res.setHeader('X-UADM-Rev', String(version.rev));
  res.setHeader('X-UADM-Doc', doc.id);
  if (name === 'content.json') return json(res, 200, version.content);
  const ext = extname(name);
  const result = live ? version : version.result;
  const bytes = name === 'model.ndjson' ? serializeModel(version.model) : result[ext.slice(1)];
  if (!bytes && result.docxError) throw new InputError(result.docxError.code, result.docxError.message);
  if (!bytes) fail(version.code ?? 'not-ready');
  if (!live) {
    const base = safeFileName(documentTitle(version.model.title), 'document') + (result.final ? '' : '-초안');
    res.setHeader('Content-Disposition', "attachment; filename*=UTF-8''" + encodeURIComponent(base + ext));
    res.setHeader('X-UADM-Final', result.final ? '1' : '0');
    res.setHeader('X-UADM-Docx', result.docx ? '1' : '0');
    if (cli) {
      const reasons = Buffer.from(JSON.stringify(result.reasons)).toString('base64url');
      res.setHeader('X-UADM-Reasons', reasons);
      res.setHeader('X-UADM-Wording', Buffer.from(JSON.stringify(result.wording)).toString('base64url'));
      if (result.docxError) {
        res.setHeader('X-UADM-Docx-Error', Buffer.from(JSON.stringify(result.docxError)).toString('base64url'));
      }
    }
  }
  res.writeHead(200, { 'Content-Type': types[ext] });
  res.end(bytes);
}

function ownName(headers) {
  if (headers['content-type'] !== 'application/octet-stream') fail('bad-file', 400);
  let name;
  try {
    name = decodeURIComponent(headers['x-uadm-name'] ?? '');
  } catch {
    fail('bad-file', 400);
  }
  if (!name || /[\\/\p{C}:]/u.test(name) || !/\.hwpx?$/i.test(name)) fail('bad-file', 400);
  return name;
}

function describe(field) {
  const { at, key, kind } = field;
  const place = at.table == null ? (at.paragraph + 1) + '번째 문단'
    : (at.table + 1) + '번째 표 ' + (at.row + 1) + '행 ' + (at.col + 1) + '열';
  const labels = { human: '사람이 채울 곳', body: '본문', date: '날짜', text: '글', choice: '선택' };
  const goesIn = field.options?.map(option => cleanText(option)).join(', ') || labels[kind] || '글';
  return { key, label: cleanText(field.label), place, goesIn };
}

/** @param {ReturnType<typeof analyseForm>} proposal */
export function proposalText({ map, unclear, human }) {
  return {
    fields: map.fields.map(describe),
    unclear: unclear.map(({ at, text, reason }) => ({ at, text: cleanText(text), reason: cleanText(reason) })),
    human: human.map(label => cleanText(label)),
  };
}

async function engineInput(data, rules, env) {
  const { request, type = null, institution = null, form = null } = data;
  if (typeof request !== 'string' || !request.trim() || (type !== null && (typeof type !== 'string' || !Object.hasOwn(DOC_TYPES, type))) ||
      (institution !== null && typeof institution !== 'string') || (form !== null && !validFormId(form))) {
    fail('usage', 400);
  }
  const selected = institution && (lookupInstitution(institution) ?? institution);
  if (!form) {
    if (type === 'form') fail('map-missing');
    return { request, type, institution: selected, form: null, map: null, rules };
  }
  if (type && type !== 'form') fail('usage', 400);
  const { entry } = await loadForm({ id: form, network: false, env });
  checkFormInstitution(entry, selected, data.allowOtherInstitution);
  const map = await readMap(form, env);
  // Clean labels before the writer sees them. The original map is used for filling.
  const fields = map.fields.map(field => ({
    ...field, label: cleanText(field.label), options: field.options?.map(option => cleanText(option)),
  }));
  return {
    request, type: 'form', institution: selected || (entry.kind !== 'shared' && cleanText(entry.institution)) || null,
    rules, map: { ...map, fields },
    form: { id: form, name: cleanText(entry.name), kind: entry.kind },
  };
}

/** In-process handler; only listen.mjs binds a socket.
 * @param {{token:string,instanceId:string,getPort:()=>number,engine?:object|null,
 * env?:NodeJS.ProcessEnv,clock?:object,store?:object,rules?:object[],skillRoot?:string,
 * edit?:boolean,ready?:boolean,notice?:object,idle?:object,onShutdown?:Function,
 * onDone?:Function,onSaveError?:Function}} options */
export function createApp(options) {
  const { token, instanceId, getPort, store, env = process.env, idle, clock } = options;
  const runtime = runtimeStatus(env);
  const installation = runtimeNotice(runtime, { local: false });
  const auth = access(token, instanceId, getPort, () => clock ? clock.now() : Date.now());
  const proposals = new Map();
  // A completed analysis grants access to one exact original for this session.
  // Keep digests, not a second copy of every uploaded file.
  const analysed = new WeakMap();
  let engine = options.engine ?? null;
  let notice = installation ?? options.notice ?? null;
  let ready = options.ready ?? runtime.ready;
  let current;
  let closed = false;
  let retired;

  function hello(seq) {
    const doc = current ? { id: current.id, status: current.status, seq } : null;
    return { engine: engine?.name ?? 'host', ready, notice, doc };
  }
  const events = createEvents(hello, clock);

  function disableEngine() {
    if (!engine || closed) return;
    const old = engine;
    engine = null;
    notice = errorInfo('engine-isolation');
    events.update();
    retired = Promise.resolve().then(() => old.stop()).catch(() => undefined);
  }

  function start(input, host, rules, allowOtherInstitution) {
    if (closed || current?.status === 'writing') fail('busy');
    current = createSession({
      engine: host ? null : engine, store, clock, input, rules, env, allowOtherInstitution,
      edit: options.edit, onIsolationFailure: disableEngine, onSaveError: options.onSaveError,
      emit(type, data) {
        if (closed) return;
        events.emit(type, data);
        if (type === 'doc.done') options.onDone?.({ id: current.id, rev: data.rev, final: data.final });
      },
    });
    idle?.run(current);
    return current;
  }

  async function original(id, key, res, guard) {
    const forms = analysed.get(key);
    const known = forms?.get(id);
    if (!known) fail('form-unknown', 404);
    let hwpx;
    try {
      hwpx = await analysedBytes(known, env);
    } catch {
      fail('form-unknown', 404);
    }
    guard();
    if (known !== forms.get(id) || !hwpx) fail('form-unknown', 404);
    res.writeHead(200, { 'Content-Type': types['.hwpx'], 'Content-Length': String(hwpx.byteLength) });
    res.end(hwpx);
  }

  async function handleForm({ path, id, action, bytes, req, res, guard, key }) {
    if (action === 'confirm') {
      const data = parse(decode(bytes));
      const map = proposals.get(key);
      if (!map || map.form !== id || map.sha256 !== data.sha256) fail('map-mismatch');
      const { entry } = await loadForm({ id, network: false, env });
      guard();
      if (map !== proposals.get(key) || entry.sha256 !== map.sha256) fail('map-mismatch');
      proposals.delete(key);
      await saveMap(map, env);
      res.writeHead(204);
      return res.end();
    }
    let source;
    if (path === '/api/forms/own') {
      source = await openOwnForm(bytes, ownName(req.headers), env);
    } else {
      if (id.startsWith('own-') && !auth.isToken(key) && !analysed.get(key)?.has(id)) fail('form-unknown', 404);
      const { entry, hwpx, from, file } = await loadForm({ id, network: true, env });
      source = { id: entry.id, sha256: entry.sha256, hwpx, shipped: from === 'skill' ? file : null };
    }
    const { content } = await readHwpxContent(source.hwpx);
    const { map, unclear, human } = analyseForm(content, source);
    map.form = source.id;
    map.sha256 = source.sha256;
    guard();
    if (!proposals.has(key)) {
      auth.signal(key)?.addEventListener('abort', () => proposals.delete(key), { once: true });
    }
    proposals.set(key, map);
    if (!auth.isToken(key)) {
      if (!analysed.has(key)) analysed.set(key, new Map());
      analysed.get(key).set(source.id, {
        id: source.id, shipped: source.shipped, sha256: source.sha256, hwpxSha256: fileDigest(source.hwpx),
      });
    }
    return json(res, 200, {
      id: source.id, sha256: source.sha256, ...proposalText({ map, unclear, human }),
    });
  }

  async function answer(doc, text, signal, res) {
    const { line, reason } = answerLine(text, doc);
    if (reason) return refuseAnswer(res, reason);
    const work = doc.push(line, true, 'page');
    const completion = doc.done;
    idle?.run(doc);
    const revoked = () => {
      if (doc.done === completion) doc.cancel();
    };
    signal.addEventListener('abort', revoked, { once: true });
    try {
      const reply = await work;
      if (closed || signal.aborted) fail('bad-code', 403);
      if (doc !== current || doc.done !== completion) fail('doc-mismatch');
      if (reply.refused.length) return refuseAnswer(res, reply.refused[0].reason);
      res.writeHead(204);
      res.end();
    } catch (error) {
      if (signal.aborted) fail('bad-code', 403);
      if (['model-invalid', 'human-only', 'too-large'].includes(error.code)) error.status = 400;
      throw error;
    } finally {
      signal.removeEventListener('abort', revoked);
    }
  }

  async function route(req, res) {
    const { method, headers: h } = req;
    headers(res, env.UADM_FRAME_ANCESTORS);
    const path = req.url.split('?')[0];
    const key = auth.authorize(req, path, res);
    const query = new URLSearchParams(req.url.slice(path.length));
    if (closed || !/^\/[a-zA-Z0-9_.\/-]*$/.test(path) || path.includes('..')) fail('usage', 404);
    const match = /^\/api\/docs\/([a-z0-9]{8,32})\/(lines|edits|confirm|prose|answer|cancel|edit\/skip|preview\.hwpx|content\.json|document\.hwpx|document\.docx|model\.ndjson)$/.exec(path);
    const [, id, action] = match ?? [];
    const form = /^\/api\/forms\/(F\d{4}|own-[a-f0-9]{12})\/(analyse|confirm)$/.exec(path);
    const doc = current;
    const generation = doc?.generation;
    const active = engine;
    const pending = auth.pending();
    const signal = auth.signal(key);
    const skip = action === 'edit/skip';
    const wasEditing = doc?.editing;
    function guard() {
      if (closed || key !== auth.authorize(req, path)) fail('bad-code', 403);
      if (doc !== current || (id && doc?.id !== id) ||
          (!skip && (doc?.generation !== generation || active !== engine)) ||
          (h['x-uadm-doc'] !== undefined && h['x-uadm-doc'] !== doc?.id)) fail('doc-mismatch');
    }

    if (method === 'GET') {
      if (!path.startsWith('/api/')) {
        const file = await asset(path, options.skillRoot ?? root, runtime.dir);
        if (!file || closed) fail('usage', 404);
        res.writeHead(200, { 'Content-Type': file.type });
        return res.end(file.bytes);
      }
      if (path === '/api/health') {
        const data = { app: APP_ID, version: VERSION, instanceId };
        const challenge = h['x-uadm-challenge'];
        if (challenge !== undefined) data.proof = cliProof(token, instanceId, getPort(), challenge).toString('hex');
        return json(res, 200, data);
      }
      if (path === '/api/proof') {
        if (query.size) fail('bad-code', 403);
        return json(res, 200, auth.pageProof(h));
      }
      if (path === '/api/events') {
        if (!events.open(req, res)) fail('busy', 429);
        if (signal) {
          const close = () => res.end();
          signal.addEventListener('abort', close, { once: true });
          res.once('close', () => signal.removeEventListener('abort', close));
        }
        return;
      }
      if (path === '/api/institutions') {
        return json(res, 200, searchInstitutions(query.get('q') ?? '', 20));
      }
      if (path === '/api/forms') {
        const entries = await searchForms({ text: query.get('q') ?? '', institution: query.get('institution') ?? '' });
        if (closed || key !== auth.authorize(req, path)) fail('bad-code', 403);
        return json(res, 200, entries);
      }
      const fileMatch = /^\/api\/forms\/(F\d{4}|own-[a-f0-9]{12})\/original\.hwpx$/.exec(path);
      if (fileMatch) {
        if (query.size) fail('usage', 400);
        return original(fileMatch[1], key, res, guard);
      }
      if (action === 'prose') {
        guard();
        const version = doc.version();
        if (!version) fail('not-ready');
        const numbers = query.getAll('portion');
        const portion = portionOf(version, numbers[0]);
        if (numbers.length > 1 || !portion) fail('usage', 400);
        return json(res, 200, portion);
      }
      if (action?.includes('.')) {
        guard();
        return download(res, doc, action, auth.isToken(key));
      }
      fail('usage', 404);
    }

    if (method !== 'POST') fail('usage', 404);
    if (action === 'answer') {
      guard();
      if (!doc.version()) fail(doc.files() ? 'busy' : 'not-ready');
      if (query.size || !/^application\/json(?:\s*;|$)/i.test(h['content-type'] ?? '')) fail('usage', 400);
    }
    const own = path === '/api/forms/own';
    if (own && Number(h['content-length'] ?? 0) <= maxFormBytes) ownName(h);
    const bytes = await body(req, own ? maxFormBytes : 262144, clock ?? globalThis);
    if (closed || key !== auth.authorize(req, path)) fail('bad-code', 403);
    if (path === '/api/session') return json(res, 200, auth.login(bytes.toString('utf8'), pending));
    if (path === '/api/link') return json(res, 200, auth.issue());
    guard();
    if (own || form) {
      return handleForm({ path, id: form?.[1], action: form?.[2], bytes, req, res, guard, key });
    }
    if (path === '/api/shutdown') {
      closed = true;
      json(res, 202, {});
      options.onShutdown?.();
      return;
    }
    const text = decode(bytes);
    if (action === 'answer') return answer(doc, text, signal, res);
    if (path === '/api/docs') {
      const data = parse(text);
      const host = data.host === true;
      if (host && !auth.isToken(key)) fail('bad-code', 403);
      if (!host && auth.isToken(key)) fail('usage', 400);
      if (doc?.status === 'writing') fail('busy');
      if (!ready && !installation) fail('not-set-up');
      // A dependency can disappear after startup, even if a module is already cached.
      const missing = installation ?? runtimeNotice(runtimeStatus(env), { local: false });
      if (missing) return json(res, 409, { error: missing });
      if (!host && !engine) fail('host-mode');
      if (host && data.given !== undefined && typeof data.given !== 'string') fail('usage', 400);
      const rules = options.rules ?? documentRules();
      const input = host ? { given: data.given } : await engineInput(data, rules, env);
      guard();
      return json(res, 202, { id: start(input, host, rules, data.allowOtherInstitution === true).id });
    }
    if (action === 'cancel' || skip) {
      if (skip) {
        if (wasEditing) doc.skipEdit();
      } else doc.cancel();
      return json(res, 202, {});
    }
    if (action === 'lines' || action === 'edits' || action === 'confirm') {
      const prior = doc.done;
      let work;
      if (action === 'edits') work = doc.edit(text);
      else if (action === 'confirm') work = doc.confirm(text);
      else work = doc.push(text, query.get('final') === '1', h['x-uadm-writer'], query.get('allowOtherInstitution') === '1');
      if (prior !== doc.done) idle?.run(doc);
      const reply = await work;
      if (closed || doc !== current || key !== auth.authorize(req, path)) fail('doc-mismatch');
      return json(res, 200, reply);
    }
    fail('usage', 404);
  }

  return {
    handler(req, res) {
      idle?.request(res);
      return route(req, res).catch(error => {
        if (res.headersSent) return res.end();
        const info = errorInfo(error);
        if (info.code === 'confirm-needed' && error.detail) {
          const { reviews, rejected } = error.detail;
          return json(res, 409, { error: info, reviews, rejected });
        }
        const status = [400, 403, 404, 408, 409, 413, 429].includes(error.status)
          ? error.status : info.code === 'internal' ? 500 : info.code === 'too-large' ? 413 : 409;
        if (status === 408 || status === 413) res.setHeader('Connection', 'close');
        json(res, status, { error: info });
      });
    },
    issueLink: auth.issue,
    stopAccepting() {
      closed = true;
    },
    activate(next) {
      if (closed) return;
      engine = next.engine;
      notice = installation ?? next.notice ?? null;
      ready = runtime.ready;
      events.update();
      return runtimeNotice(runtime);
    },
    async close() {
      closed = true;
      current?.cancel();
      auth.close();
      proposals.clear();
      events.close();
      await Promise.all([store?.flush(), engine?.stop(), retired]);
    },
  };
}
