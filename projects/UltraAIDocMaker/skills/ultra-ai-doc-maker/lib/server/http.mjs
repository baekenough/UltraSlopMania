// Adapted from UltraAISlide lib/server/http.mjs.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { constants, open } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_ID, DOC_TYPES, LIMITS } from '../core/constants.mjs';
import { validateModel } from '../core/model.mjs';
import { repeatedKey, repeatedRow, serializeModel } from '../core/parse.mjs';
import { safeFileName, cleanText } from '../core/text.mjs';
import { DocError } from '../core/types.mjs';
import {
  checkFormInstitution, conversionErrorInfo, documentRules, documentTitle, exportDocx, InputError, portionOf, readMap, refusedError, validFormId,
} from '../make.mjs';
import { runtimeStatus, slowNotice } from '../setup/runtime.mjs';
import { readHwpxContent } from '../hwpx/content.mjs';
import { institutionKey, lookupInstitution, searchInstitutions } from '../rules/institutions.mjs';
import { analyseForm } from '../forms/analyse.mjs';
import { searchForms, loadForm, openOwnForm, saveMap } from '../forms/catalog.mjs';
import { fetchLogo, findSource } from '../logo/catalogue.mjs';
import { fontBytes, replacements } from '../fonts/table.mjs';
import { checkPicture, maxPictureBytes } from '../logo/picture.mjs';
import { loadLogo, markOwner, refuseSeal, removeLogo, saveLogo } from '../logo/store.mjs';
import { cached, digest as fileDigest, privateArea } from '../forms/fetch.mjs';
import { createSession } from './session.mjs';
import { createEvents } from './events.mjs';
import { errorInfo, runtimeNotice } from './state.mjs';

export const VERSION = '1.0.0';
const maxFormBytes = 20 * 1024 * 1024;
const candidateLife = 10 * 60000;
const logoTypes = { png: 'image/png', jpeg: 'image/jpeg' };
export const logoAgreement = ['use', 'not-seal'];
export const logoConsent = '다음 두 가지를 확인해 주십시오. 1. 저는 이 로고를 이 기관의 문서에 쓸 권한이 있습니다. ' +
  '2. 이 그림은 관인, 직인, 계인이나 서명이 아닙니다. 프로그램은 그림이 관인이나 서명인지 구별하지 못합니다.';
const root = fileURLToPath(new URL('../../', import.meta.url));
const types = {
  '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.wasm': 'application/wasm',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
  '.ndjson': 'application/x-ndjson; charset=utf-8', '.hwpx': 'application/hwp+zip',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};
const assets = new Set([
  'ui/index.html', 'ui/logo.svg', 'ui/fonts/PretendardVariable.woff2', 'ui/styles.css',
  ...'api app content geometry panels preview proposal renderer request state stream viewer'.split(' ').map(name => 'ui/' + name + '.mjs'),
  ...'constants types text parse model normalise'.split(' ').map(name => 'lib/core/' + name + '.mjs'),
  'lib/adapters/rhwp.mjs', 'lib/fonts/names.mjs', 'lib/fonts/outline.mjs',
]);
const fontPath = '/lib/fonts/files/';
const fontFiles = new Set(Object.values(replacements).flatMap(({ regular, bold }) => [regular, bold]).filter(Boolean));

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

// Validate the entire batch before the first row changes the document.
function checkRows(text) {
  if (repeatedRow(text)) fail('usage', 400);
}

function queryBoolean(query, name) {
  const values = query.getAll(name);
  if (!values.length) return undefined;
  if (values.length !== 1 || !['1', '0', 'true', 'false'].includes(values[0])) fail('usage', 400);
  return values[0] === '1' || values[0] === 'true';
}

function parse(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    fail('usage', 400);
  }
  if (!data || typeof data !== 'object' || Array.isArray(data) || repeatedKey(text)) fail('usage', 400);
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
    let code;
    try {
      const data = JSON.parse(text);
      if (repeatedKey(text)) fail('usage', 400);
      code = data?.code;
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      // A malformed JSON attempt from this page counts as a wrong guess.
    }
    if (!pending || pending !== observed || now() >= pending.expires) return invalid();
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
  const bytes = file && await cached(file, maxFormBytes, shipped ? undefined : env);
  if (!bytes?.byteLength || bytes.byteLength > maxFormBytes || fileDigest(bytes) !== sha256) return null;
  if (!converted) return bytes;
  const name = id.startsWith('own-') ? id : sha256;
  const hwpx = dir && await cached(join(dir, name + '.hwpx'), maxFormBytes, env);
  if (!hwpx?.byteLength || hwpx.byteLength > maxFormBytes || fileDigest(hwpx) !== hwpxSha256) return null;
  return hwpx;
}

async function download(res, doc, name, cli, query, guard) {
  const live = name === 'preview.hwpx' || name === 'content.json';
  if (cli && (name === 'document.hwpx' || name === 'document.docx')) {
    const waiting = doc.confirmation();
    if (waiting) throw waiting;
  }
  const version = live ? doc.preview() : doc.version();
  if (!version) fail('not-ready');
  let docx;
  if (name === 'document.docx') {
    docx = await exportDocx(version, queryBoolean(query, 'embedFonts'));
    guard();
    if (doc.version() !== version) fail('doc-mismatch');
  }
  res.setHeader('X-UADM-Rev', String(version.rev));
  res.setHeader('X-UADM-Doc', doc.id);
  if (name === 'content.json') return json(res, 200, version.content);
  const ext = extname(name);
  const result = live ? version : version.result;
  const bytes = name === 'model.ndjson' ? serializeModel(version.model)
    : name === 'document.docx' ? docx : result[ext.slice(1)];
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
      if (result.logo) res.setHeader('X-UADM-Logo', Buffer.from(JSON.stringify(result.logo)).toString('base64url'));
      if (result.docxError) {
        res.setHeader('X-UADM-Docx-Error', Buffer.from(JSON.stringify(result.docxError)).toString('base64url'));
      }
    }
  }
  res.writeHead(200, { 'Content-Type': types[ext] });
  res.end(bytes);
}

function uploadName(headers, pattern) {
  if (headers['content-type'] !== 'application/octet-stream') fail('bad-file', 400);
  let name;
  try {
    name = decodeURIComponent(headers['x-uadm-name'] ?? '');
  } catch {
    fail('bad-file', 400);
  }
  if (!name || /[\\/\p{C}:]/u.test(name) || !pattern.test(name)) fail('bad-file', 400);
  return name;
}
const ownName = headers => uploadName(headers, /\.hwpx?$/i);

/** One whole name. A mark never covers another institution. */
export function logoInstitution(value) {
  try {
    return markOwner(value);
  } catch (error) {
    throw Object.assign(error, { status: 400 });
  }
}

export async function logoInfo(institution, env) {
  try {
    const picture = await loadLogo(institution, env);
    if (!picture) return null;
    const { bytes, ...info } = picture;
    return info;
  } catch (error) {
    if (error.code !== 'bad-file') throw error;
    return { institution, damaged: true };
  }
}

/** The address of the reviewed entry, without any use of the network. */
export function logoSource(institution) {
  return findSource(institution) ?? { page: null };
}

/** The texts of lib/logo are fixed and name neither a path nor the file of the user. */
export function logoError(error) {
  const info = errorInfo(error);
  const known = error instanceof DocError && ['consent-needed', 'human-only', 'bad-file', 'too-large', 'usage', 'busy'].includes(info.code);
  return known ? { code: info.code, message: cleanText(error.message, 600) } : info;
}

/** Fetched and uploaded pictures stay in memory. Each session has at most one, and only its own.
 * @param {{clock?:object,request?:typeof fetch}} options */
function logoCandidates({ clock, request }) {
  const timers = clock ?? globalThis;
  const now = () => clock ? clock.now() : Date.now();
  const candidates = new Map();
  let calls = [];
  let busy = false;

  function drop(key) {
    const old = candidates.get(key);
    if (!old) return;
    timers.clearTimeout(old.timer);
    old.signal?.removeEventListener('abort', old.abort);
    candidates.delete(key);
  }

  function peek(key, id) {
    const found = candidates.get(key);
    if (!found || found.saving || found.id !== id || now() >= found.expires) fail('usage', 404);
    return found;
  }

  // The reserved slot stays invisible. Its identity protects newer candidates
  // even if a replacement has itself already expired or been registered.
  async function consume(key, id, institution, store) {
    const found = peek(key, id);
    if (institutionKey(found.institution) !== institutionKey(institution)) fail('usage', 400);
    found.saving = true;
    try {
      const saved = await store(found.picture);
      if (candidates.get(key) === found) drop(key);
      return saved;
    } catch (error) {
      if (candidates.get(key) === found && now() < found.expires) found.saving = false;
      throw error;
    }
  }

  async function load(institution) {
    // Only a fetchable entry leads to a request. Nothing else counts.
    if (findSource(institution)?.fetchable) {
      const time = now();
      calls = calls.filter(start => time - start < 3600000);
      if (calls.length >= 10) {
        const seconds = Math.ceil((calls[0] + 3600000 - time) / 1000);
        const minutes = Math.floor(seconds / 60);
        const wait = [minutes && minutes + '분', seconds % 60 && seconds % 60 + '초'].filter(Boolean).join(' ');
        throw new DocError('busy', '로고는 한 시간에 10번까지 내려받을 수 있습니다. ' + wait + ' 뒤에 다시 시도하십시오.');
      }
      if (busy) fail('busy');
      calls.push(time);
    } else if (busy) fail('busy');
    busy = true;
    try {
      return await fetchLogo(institution, request ? { request } : {});
    } finally {
      busy = false;
    }
  }

  function keep(key, institution, picture, signal) {
    drop(key);
    const id = randomBytes(16).toString('hex');
    const abort = () => drop(key);
    const timer = timers.setTimeout(abort, candidateLife);
    timer?.unref?.();
    signal?.addEventListener('abort', abort, { once: true });
    candidates.set(key, { id, institution, picture, timer, signal, abort, expires: now() + candidateLife });
    return id;
  }

  return {
    load, keep, peek, consume,
    close() {
      for (const key of [...candidates.keys()]) drop(key);
    },
  };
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
 * logos?:boolean,logoRequest?:typeof fetch,edit?:boolean,ready?:boolean,notice?:object,idle?:object,onShutdown?:Function,
 * onDone?:Function,onSaveError?:Function}} options */
export function createApp(options) {
  const { token, instanceId, getPort, store, env = process.env, idle, clock } = options;
  const runtime = runtimeStatus(env);
  // A check without a result at the start is repeated for each document.
  const installation = runtime.slow ? null : runtimeNotice(runtime, { local: false });
  const usable = runtime.ready || runtime.slow === true;
  const auth = access(token, instanceId, getPort, () => clock ? clock.now() : Date.now());
  const proposals = new Map();
  const candidates = logoCandidates({ clock, request: options.logoRequest });
  // A completed analysis grants access to one exact original for this session.
  // Keep digests, not a second copy of every uploaded file.
  const analysed = new WeakMap();
  const fonts = new Map();
  let engine = options.engine ?? null;
  let notice = installation ?? options.notice ?? null;
  let ready = options.ready ?? usable;
  let current;
  let closed = false;
  let retired;

  function hello(seq) {
    const doc = current ? { id: current.id, status: current.status, seq } : null;
    return { engine: engine?.name ?? 'host', ready, notice, doc };
  }
  const events = createEvents(hello, clock);

  // Check a file once and serve exactly the bytes that were checked.
  function shippedFont(file) {
    if (!fontFiles.has(file)) return null;
    if (!fonts.has(file)) fonts.set(file, fontBytes(file).catch(() => null));
    return fonts.get(file);
  }

  function disableEngine() {
    if (!engine || closed) return;
    const old = engine;
    engine = null;
    notice = errorInfo('engine-isolation');
    events.update();
    retired = Promise.resolve().then(() => old.stop()).catch(() => undefined);
  }

  function start(input, host, rules, { allowOtherInstitution, logo, embedFonts }) {
    if (closed || current?.status === 'writing') fail('busy');
    current = createSession({
      engine: host ? null : engine, store, clock, input, rules, env, logo, embedFonts,
      allowOtherInstitution: allowOtherInstitution === true,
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

  function agreed(headers) {
    if (headers['x-uadm-agree'] !== logoAgreement.join(',')) throw Object.assign(new DocError('consent-needed', logoConsent), { status: 409 });
    return logoAgreement;
  }

  function percentDecoded(value) {
    try {
      return decodeURIComponent(value ?? '');
    } catch {
      fail('usage', 400);
    }
  }

  async function showLogo({ action, query, key, res, guard }) {
    if (action?.startsWith('candidate/')) {
      if (query.size) fail('usage', 400);
      return sendLogo(res, candidates.peek(key, action.slice(10)).picture);
    }
    if (query.size !== 1) fail('usage', 400);
    const institution = logoInstitution(query.get('institution'));
    if (action === 'source') return json(res, 200, logoSource(institution));
    if (action === 'image') {
      const picture = await loadLogo(institution, env);
      guard();
      if (!picture) fail('usage', 404);
      return sendLogo(res, picture);
    }
    const found = await logoInfo(institution, env);
    guard();
    // A damaged record can only be replaced or removed.
    return json(res, 200, found?.damaged ? { logo: null, damaged: true } : { logo: found ?? null });
  }

  function sendLogo(res, { type, bytes }) {
    res.writeHead(200, { 'Content-Type': logoTypes[type], 'Content-Length': String(bytes.byteLength) });
    res.end(bytes);
  }

  function storeLogo({ headers: h, bytes, key, consent }) {
    const institution = logoInstitution(percentDecoded(h['x-uadm-institution']));
    const id = h['x-uadm-candidate'];
    if (id === undefined) {
      return saveLogo({ institution, agreed: consent, bytes, name: uploadName(h, /./) }, env);
    }
    if (bytes.length) fail('usage', 400);
    return candidates.consume(key, id, institution, picture => saveLogo({
      institution, agreed: consent, bytes: picture.bytes, name: 'logo.' + picture.type, source: picture.page,
    }, env));
  }

  function previewCandidate({ headers: h, bytes, key }) {
    if (h['x-uadm-candidate'] !== undefined) fail('usage', 400);
    const institution = logoInstitution(percentDecoded(h['x-uadm-institution']));
    const name = uploadName(h, /./);
    refuseSeal(name);
    const picture = checkPicture(bytes, name);
    const { type, width, height } = picture;
    const candidate = candidates.keep(key, institution, picture, auth.signal(key));
    const small = Math.max(width, height) < 150 ? '그림이 작아 인쇄하면 거칠게 보일 수 있습니다.' : null;
    const hint = [picture.hint, small].filter(Boolean).join(' ') || null;
    return { status: 'ready', candidate, type, width, height, hint };
  }

  async function fetchCandidate({ institution, key, guard }) {
    const { bytes, status, ...reply } = await candidates.load(institution);
    guard();
    if (status !== 'fetched') return { status, page: reply.page, reason: reply.reason };
    const { type, width, height, sha256, page, terms, checked } = reply;
    const candidate = candidates.keep(key, institution, { type, bytes, page }, auth.signal(key));
    return { status, candidate, type, width, height, sha256, page, terms, checked, ...(reply.hint && { hint: reply.hint }) };
  }

  /** Marks belong to the computer, not to the current document. Only the access is checked again. */
  async function handleLogo({ method, action, query, req, res, key, guard }) {
    const get = !action || action === 'image' || action === 'source' || action.startsWith('candidate/');
    if (method === 'GET' && get) return showLogo({ action, query, key, res, guard });
    if (method !== 'POST' || (action && get) || query.size) fail('usage', 404);
    if (options.logos === false) {
      throw Object.assign(new DocError('usage', '저장하지 않는 서버에서는 로고를 등록하거나 지울 수 없습니다.'), { status: 409 });
    }
    // Ask before the picture is read. A refused request leaves nothing behind.
    const consent = action ? null : agreed(req.headers);
    const upload = !action || action === 'preview';
    const bytes = await body(req, upload ? maxPictureBytes : 4096, clock ?? globalThis);
    guard();
    if (!action) return json(res, 200, await storeLogo({ headers: req.headers, bytes, key, consent }));
    if (action === 'preview') return json(res, 200, previewCandidate({ headers: req.headers, bytes, key }));
    const data = parse(decode(bytes));
    const institution = logoInstitution(data.institution);
    if (action === 'fetch') return json(res, 200, await fetchCandidate({ institution, key, guard }));
    return json(res, 200, await removeLogo(institution, env));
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

    const logo = /^\/api\/logos(?:\/(image|source|remove|fetch|preview|candidate\/[a-f0-9]{32}))?$/.exec(path);
    if (logo) {
      const access = () => {
        if (closed || key !== auth.authorize(req, path)) fail('bad-code', 403);
      };
      try {
        return await handleLogo({ method, action: logo[1], query, req, res, key, guard: access });
      } catch (error) {
        throw Object.assign(new DocError('internal', ''), { status: error.status, info: logoError(error) });
      }
    }

    if (method === 'GET') {
      if (!path.startsWith('/api/')) {
        if (path.startsWith(fontPath)) {
          const font = await shippedFont(path.slice(fontPath.length));
          if (!font || closed) fail('usage', 404);
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          res.writeHead(200, { 'Content-Type': types['.ttf'] });
          return res.end(font);
        }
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
        return download(res, doc, action, auth.isToken(key), query, guard);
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
      const status = installation ? null : runtimeStatus(env);
      const missing = installation ?? slowNotice(status) ?? runtimeNotice(status, { local: false });
      if (missing) return json(res, 409, { error: missing });
      if (!host && !engine) fail('host-mode');
      if (host && data.given !== undefined && typeof data.given !== 'string') fail('usage', 400);
      if (data.logo !== undefined && typeof data.logo !== 'boolean') fail('usage', 400);
      if (data.embedFonts !== undefined && typeof data.embedFonts !== 'boolean') fail('usage', 400);
      const rules = options.rules ?? documentRules();
      const input = host ? { given: data.given } : await engineInput(data, rules, env);
      guard();
      return json(res, 202, { id: start(input, host, rules, data).id });
    }
    if (action === 'cancel' || skip) {
      if (skip) {
        if (wasEditing) doc.skipEdit();
      } else doc.cancel();
      return json(res, 202, {});
    }
    if (action === 'lines' || action === 'edits' || action === 'confirm') {
      checkRows(text);
      const prior = doc.done;
      let work;
      if (action === 'edits') work = doc.edit(text);
      else if (action === 'confirm') work = doc.confirm(text);
      else {
        const on = name => query.get(name) === '1';
        const logo = queryBoolean(query, 'logo');
        work = doc.push(text, on('final'), h['x-uadm-writer'], on('allowOtherInstitution'),
          logo === undefined ? undefined : !logo, queryBoolean(query, 'embedFonts'));
      }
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
        const info = error.info ?? conversionErrorInfo(error) ?? errorInfo(error);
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
      ready = usable;
      events.update();
      return slowNotice(runtime) ?? runtimeNotice(runtime);
    },
    async close() {
      closed = true;
      current?.cancel();
      auth.close();
      proposals.clear();
      candidates.close();
      events.close();
      await Promise.all([store?.flush(), engine?.stop(), retired]);
    },
  };
}
