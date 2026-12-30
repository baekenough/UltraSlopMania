// Adapted from UltraAISlide lib/server/push-client.mjs.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { Agent, request as httpRequest } from 'node:http';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { APP_ID, LIMITS } from '../core/constants.mjs';
import { repeatedRow } from '../core/parse.mjs';
import { DocError } from '../core/types.mjs';
import { InputError } from '../make.mjs';
import { cliProof, responseProof, VERSION } from './http.mjs';
import { errorInfo, readStates, repairAdvice } from './state.mjs';

const failure = (code = 'no-server') => new DocError(code, errorInfo(code).message);
const validId = id => typeof id === 'string' && /^[a-z0-9]{8,32}$/.test(id);
const maxBody = 262144;
// A busy computer can need seconds for the first answer.
const healthTimeout = 5000;

export function responseError(info, data) {
  if (info?.code === 'not-set-up') {
    const message = repairAdvice(info.message);
    return message ? new DocError(info.code, message) : failure(info.code);
  }
  if (info?.code === 'confirm-needed' && typeof info.message === 'string' &&
      Array.isArray(data?.reviews) && Array.isArray(data.rejected)) {
    return new InputError(info.code, info.message, { reviews: data.reviews, rejected: data.rejected });
  }
  if (['map-mismatch', 'model-invalid', 'human-only', 'too-large', 'bad-file'].includes(info?.code)
      && typeof info.message === 'string') {
    return new InputError(info.code, info.message);
  }
  return failure(info?.code);
}

function request({ port, path, token, body = '', binary, method = 'GET', agent, expected, challenge, verifyResponse },
  createRequest) {
  const headers = {};
  if (challenge) headers['X-UADM-Challenge'] = challenge;
  if (token) headers['X-UADM-Token'] = token;
  if (expected) headers['X-UADM-Doc'] = expected;
  if (method === 'POST') {
    headers['Content-Type'] = /\/(lines|edits|confirm)\b/.test(path) ? 'application/x-ndjson' : 'application/json';
    headers['Content-Length'] = Buffer.byteLength(body);
  }
  return new Promise((resolve, reject) => {
    const options = { hostname: '127.0.0.1', port, path, method, headers, agent };
    if (binary) options.maxHeaderSize = 16 * 1024 * 1024;
    const req = createRequest(options, res => {
      // Authenticate the status and target before subscribing to any body data.
      if (token) {
        try {
          verifyResponse(res.statusCode, res.headers);
        } catch {
          res.destroy();
          reject(failure());
          return;
        }
      }
      const chunks = [];
      let length = 0;
      res.on('data', bytes => {
        length += bytes.length;
        if (length > (binary ? 300 : 16) * 1024 * 1024) req.destroy(failure('too-large'));
        else chunks.push(bytes);
      });
      res.on('error', reject);
      res.on('end', () => {
        const bytes = Buffer.concat(chunks);
        if (binary && res.statusCode === 200) return resolve({ headers: res.headers, bytes });
        try {
          const data = JSON.parse(bytes.toString('utf8') || '{}');
          if (res.statusCode >= 200 && res.statusCode < 300) resolve(data);
          else reject(token ? responseError(data.error, data) : failure());
        } catch {
          reject(failure());
        }
      });
    });
    req.on('error', reject);
    const timer = setTimeout(() => req.destroy(Object.assign(failure(), { late: true })), token ? 120000 : healthTimeout);
    req.once('close', () => clearTimeout(timer));
    req.end(body);
  });
}

// Asking for the state changes nothing, so a late answer may be asked for once
// more. A request that makes or changes a document is never sent twice.
async function verify(state, send, agent) {
  try {
    await checkHealth(state, send, agent);
  } catch (error) {
    if (!error.late) throw error;
    await checkHealth(state, send, agent);
  }
}

async function checkHealth(state, send, agent) {
  const challenge = randomBytes(32).toString('hex');
  const info = await send({ port: state.port, path: '/api/health', agent, challenge });
  if (info?.app !== APP_ID || info.version !== VERSION || info.instanceId !== state.instanceId ||
      typeof info.proof !== 'string' || !/^[0-9a-f]{64}$/.test(info.proof)) {
    throw failure();
  }
  const expected = cliProof(state.token, state.instanceId, state.port, challenge);
  if (!timingSafeEqual(expected, Buffer.from(info.proof, 'hex'))) throw failure();
}

function client(state, send) {
  async function call(path, options) {
    const agent = new Agent({ keepAlive: true, maxSockets: 1 });
    try {
      await verify(state, send, agent);
      // A port can change owners between requests. Only reuse the verified socket.
      agent.createConnection = (_options, callback) => { callback(failure()); };
      const challenge = randomBytes(32).toString('hex');
      const method = options.method ?? 'GET';
      let verified = false;
      function verifyResponse(status, headers) {
        const proof = headers?.['x-uadm-proof'];
        if (verified || typeof proof !== 'string' || !/^[0-9a-f]{64}$/.test(proof)) throw failure();
        const expected = responseProof(state.token, state.instanceId, challenge, method, path, status);
        if (!timingSafeEqual(expected, Buffer.from(proof, 'hex'))) throw failure();
        verified = true;
      }
      const data = await send({ ...options, path, port: state.port, token: state.token, agent, challenge, verifyResponse });
      if (!verified) throw failure();
      return data;
    } catch (error) {
      if (['ECONNRESET', 'ECONNREFUSED', 'EPIPE'].includes(error.code)) throw failure();
      throw error;
    } finally {
      agent.destroy();
    }
  }
  return {
    post: (path, body = '', expected) => call(path, { method: 'POST', body, expected }),
    getJson: path => call(path, { method: 'GET' }),
    get: path => call(path, { method: 'GET', binary: true }),
  };
}

/** @param {{env:NodeJS.ProcessEnv,port?:number,request?:Function,createRequest?:Function}} options */
export async function connect({ env, port, request: transport, createRequest = httpRequest }) {
  const send = transport ?? (options => request(options, createRequest));
  for (const state of await readStates(env)) {
    if (port && Number(port) !== state.port) continue;
    try {
      await verify(state, send, false);
      return client(state, send);
    } catch (error) {
      if (['EPERM', 'EACCES', 'denied'].includes(error.code)) throw error;
    }
  }
  throw failure();
}

// Split bytes only at a newline, including when a Hangul syllable spans two reads.
async function* batches({ cwd, file, stdin }) {
  if (!file && stdin.isTTY) return;
  const input = file && file !== '-' ? createReadStream(resolve(cwd, file)) : stdin;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let tail = Buffer.alloc(0);
  let total = 0;
  try {
    for await (const chunk of input) {
      const buffer = Buffer.from(chunk);
      total += buffer.length;
      if (total > LIMITS.modelBytes) throw failure('too-large');
      const block = Buffer.concat([tail, buffer]);
      let offset = 0;
      while (offset < block.length) {
        const last = block.lastIndexOf(10, Math.min(block.length, offset + maxBody) - 1);
        if (last < offset) break;
        yield decoder.decode(block.subarray(offset, last + 1));
        offset = last + 1;
      }
      tail = block.subarray(offset);
      if (tail.length > maxBody) throw failure('too-large');
    }
    if (tail.length) yield decoder.decode(tail);
  } catch (error) {
    if (error.code === 'ERR_ENCODING_INVALID_ENCODED_DATA') throw failure('bad-file');
    throw error;
  }
}

export function repeated(where) {
  const message = where + '에 같은 항목 이름이 두 번 있습니다. 하나만 남기십시오.';
  return Object.assign(new DocError('usage', message), { info: { code: 'usage', message } });
}

/** Read and check the whole input before a request that changes something. A server only sees one part at a time. */
async function readParts(options) {
  const parts = [];
  for await (const text of batches(options)) parts.push(text);
  const line = repeatedRow(parts.join(''));
  if (line) throw repeated(line + '번째 줄');
  return parts;
}

function validWording(value) {
  return ['checked', 'partly', 'unchecked'].includes(value?.state)
    && [null, 'off', 'skipped', 'time', 'engine', 'size', 'chat', 'judge', 'confirm'].includes(value.reason)
    && Number.isSafeInteger(value.places) && Number.isSafeInteger(value.read)
    && value.read >= 0 && value.read <= value.places;
}

function conversionIssue(issue) {
  if (issue === undefined) return {};
  if (issue?.code !== 'too-large' || typeof issue.message !== 'string') throw failure();
  return { docxError: errorInfo(new InputError(issue.code, issue.message)) };
}

function logoField(logo) {
  if (logo === undefined) return {};
  if (typeof logo?.used !== 'boolean' || typeof logo.institution !== 'string'
      || ![null, 'none', 'left-out', 'type', 'damaged', 'place', 'not-placed', 'denied'].includes(logo.reason)) throw failure();
  const { used, institution, reason } = logo;
  return { logo: { used, institution, reason } };
}

/** @param {object} options */
export async function pushLines(options) {
  // Without a server the input must not be waited for. The health check changes nothing.
  const server = await connect(options);
  const parts = await readParts(options);
  let id = options.doc;
  if (id !== undefined && !validId(id)) throw failure('doc-mismatch');
  if (options.edit || options.confirm) {
    if (!id) throw failure('usage');
    const body = parts.join('');
    if (Buffer.byteLength(body) > maxBody) throw failure('too-large');
    const action = options.confirm ? 'confirm' : 'edits';
    const reply = await server.post('/api/docs/' + id + '/' + action, body, id);
    if (!['edited', 'kept', 'rejected', 'findings', 'human', 'questions'].every(k => Array.isArray(reply[k])) ||
        typeof reply.final !== 'boolean' || !validWording(reply.wording)) throw failure();
    return { id, ...reply, ...logoField(reply.logo) };
  }

  const logo = options['no-logo'] ? false : options.logo;
  const embedFonts = options['embed-fonts'];
  let accepted = 0;
  let result;
  const refused = [];
  async function deliver(text, final) {
    if (!id) {
      const body = JSON.stringify({ host: true, given: options.given, allowOtherInstitution: options['allow-other-institution'],
        logo, embedFonts });
      if (Buffer.byteLength(body) > maxBody) throw failure('too-large');
      const created = await server.post('/api/docs', body);
      if (!validId(created.id)) throw failure('doc-mismatch');
      id = created.id;
    }
    let path = '/api/docs/' + id + '/lines?final=' + (final ? '1' : '0');
    if (options['allow-other-institution']) path += '&allowOtherInstitution=1';
    if (logo !== undefined) path += '&logo=' + (logo ? '1' : '0');
    if (embedFonts) path += '&embedFonts=1';
    const reply = await server.post(path, text, id);
    if (!Number.isSafeInteger(reply.accepted) || reply.accepted < 0 || typeof reply.final !== 'boolean' ||
        !validWording(reply.wording) || !['refused', 'findings', 'places', 'human', 'questions'].every(k => Array.isArray(reply[k]))) throw failure();
    accepted += reply.accepted;
    for (const issue of reply.refused) refused.push(issue);
    const { findings, places, human, questions, wording } = reply;
    result = { findings, places, human, questions, wording, final: reply.final, ...logoField(reply.logo), ...conversionIssue(reply.docxError) };
  }
  for (const text of parts) {
    await deliver(text, false);
    if (refused.length) break;
  }
  if (!id) throw failure('usage');
  if (!refused.length && (options.final || !result)) await deliver('', Boolean(options.final));
  return { id, accepted, refused, ...result };
}

async function download(client, id, ext) {
  const { headers, bytes } = await client.get('/api/docs/' + id + '/document.' + ext);
  const rev = Number(headers['x-uadm-rev']);
  if (headers['x-uadm-doc'] !== id || !Number.isSafeInteger(rev) || rev < 1 || !bytes?.length) {
    throw failure('doc-mismatch');
  }
  return { headers, bytes, rev };
}

/** @param {{doc:string,port?:number,env:NodeJS.ProcessEnv,wait?:number,now?:Function,sleep?:Function}} options */
export async function downloadDocument(options) {
  const { doc: id, now = Date.now, sleep: pause = sleep } = options;
  if (!validId(id)) throw failure('doc-mismatch');
  const until = now() + (options.wait ?? 120) * 1000;
  const states = await readStates(options.env);
  const ports = [...new Set(states.map(state => state.port))].filter(port => !options.port || port === Number(options.port));
  let reached = false;
  for (const port of ports) {
    let server;
    try {
      server = await connect({ ...options, port });
      reached = true;
    } catch (error) {
      if (error.code === 'no-server') continue;
      throw error;
    }
    let retry = true;
    for (;;) {
      try {
        const { headers, bytes: hwpx, rev } = await download(server, id, 'hwpx');
        const final = headers['x-uadm-final'] === '1';
        const reasons = JSON.parse(Buffer.from(headers['x-uadm-reasons'], 'base64url').toString());
        const wording = JSON.parse(Buffer.from(headers['x-uadm-wording'], 'base64url').toString());
        if (!Array.isArray(reasons) || !validWording(wording)) throw failure();
        const mark = headers['x-uadm-logo'];
        const logo = logoField(mark && JSON.parse(Buffer.from(mark, 'base64url').toString()));
        if (!final && headers['x-uadm-docx'] === '0') {
          const encoded = headers['x-uadm-docx-error'];
          const issue = encoded && JSON.parse(Buffer.from(encoded, 'base64url').toString());
          return { hwpx, docx: null, rev, final, reasons, wording, ...logo, ...conversionIssue(issue) };
        }
        const other = await download(server, id, 'docx');
        if (other.rev === rev) return { hwpx, docx: other.bytes, rev, final, reasons, wording, ...logo };
        if (retry) {
          retry = false;
          continue;
        }
      } catch (error) {
        if (error.code === 'doc-mismatch') break;
        if (error.code !== 'not-ready') throw error;
      }
      if (now() >= until) throw failure('not-ready');
      await pause(Math.min(500, until - now()));
    }
  }
  throw failure(reached ? 'doc-mismatch' : 'no-server');
}
