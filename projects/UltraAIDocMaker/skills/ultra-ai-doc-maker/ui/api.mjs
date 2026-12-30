import { readEvents } from './stream.mjs';
import { events } from './state.mjs';

/** @typedef {(update:import('./state.mjs').Update)=>void} Dispatch */
const messages = {
  'bad-proof': '문서 작성 프로그램이 종료되었습니다. 채팅창에서 새 링크를 받아 여십시오.',
  'bad-code': '코드를 확인하십시오. 이미 쓴 코드나 만료된 코드는 채팅에서 다시 받으십시오.',
  'host-mode': '채팅창에서 문서를 요청하십시오.',
  'not-set-up': '채팅창에서 설치를 마친 뒤 다시 시도하십시오.',
  'check-slow': '설치한 패키지를 확인하는 데 시간이 너무 오래 걸렸습니다. 잠시 뒤 다시 시도하십시오.',
  'not-ready': '파일을 준비하고 있습니다.',
  'map-mismatch': '문서 작성 기관과 서식 제공 기관, 선택한 서식의 입력 위치를 확인하십시오.',
  'map-missing': '서식의 입력 위치를 먼저 확인하십시오.',
  'form-unavailable': '서식을 불러오지 못했습니다. 원본 파일을 확인하십시오.',
  'form-changed': '서식이 바뀌었습니다. 다시 분석하십시오.',
  'question-not-found': '이미 처리한 질문입니다. 최신 문서를 확인하십시오.',
  'question-marker-missing': '이 답변을 넣을 자리가 없습니다. 채팅창에서 문서를 확인하십시오.',
  'invalid-answer': '질문 표시를 빼고 답변을 입력하십시오.',
  'too-large': '입력한 내용이 너무 깁니다. 내용을 줄여서 다시 시도하십시오.',
  'doc-mismatch': '문서가 바뀌었습니다. 최신 문서의 질문을 확인하십시오.',
  'bad-file': '서식 파일을 읽지 못했습니다. 파일을 확인하십시오.',
  busy: '다른 문서를 작성하고 있습니다.',
};

export class RequestError extends Error {
  /** @param {number} status @param {string} [code] @param {string} [detail] Text of the server, for routes that explain a file. */
  constructor(status, code, detail) {
    const fallback = status === 409 ? '현재 문서나 서식이 바뀌었습니다. 내용을 확인한 뒤 다시 시도하십시오.' :
      '요청을 처리하지 못했습니다. 연결을 확인한 뒤 다시 시도하십시오.';
    super(messages[code] || fallback);
    this.status = status;
    this.code = code;
    this.detail = typeof detail === 'string' ? detail.slice(0, 600) : '';
  }
}

/** @param {string} id @param {string} file */
export function pathFor(id, file) {
  if (!/^[a-zA-Z0-9_-]+$/.test(id) || !/^[a-z.]+$/.test(file)) {
    throw new RequestError(400);
  }
  return '/api/docs/' + id + '/' + file;
}

function formPath(id) {
  if (!/^[\w-]+$/.test(id)) throw new RequestError(400);
  return '/api/forms/' + id;
}

/** @param {string|null} disposition @param {string} fallback */
export function filename(disposition, fallback) {
  const encoded = /filename\*\s*=\s*UTF-8'[^']*'([^;]+)/i.exec(disposition);
  const plain = /filename\s*=\s*(?:"([^"]+)"|([^;]+))/i.exec(disposition);
  let value = plain?.[1] ?? plain?.[2] ?? '';
  if (encoded) {
    try {
      value = decodeURIComponent(encoded[1].trim());
    } catch {
      // Fall back to the ordinary filename parameter.
    }
  }
  return value.split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').trim() || fallback;
}

const digest = /^[0-9a-f]{64}$/;
const publicId = /^[0-9a-f]{32}$/;

function bytesOf(hex) {
  return Uint8Array.from(hex.match(/../g), pair => Number.parseInt(pair, 16));
}

function challengeHex() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

// An empty referrer makes WebKit send a null Origin on a same-origin POST.
const local = {
  mode: 'same-origin', credentials: 'omit', redirect: 'error',
  referrerPolicy: 'same-origin', referrer: '/', cache: 'no-store',
};

/** @param {typeof fetch} request */
export function createApi(request) {
  let session = '';
  let peerId = '';
  let key = null;
  let generation = 0;
  let lifetime = new AbortController();
  let onFailure;

  function reset() {
    generation++;
    session = '';
    peerId = '';
    key = null;
    const previous = lifetime;
    lifetime = new AbortController();
    previous.abort();
  }

  function current(version, signal) {
    if (version !== generation || signal.aborted) throw new RequestError(409, 'doc-mismatch');
  }

  function unproved(version, signal) {
    current(version, signal);
    reset();
    const error = new RequestError(403, 'bad-proof');
    // Notify the page even when the initiating control has already been removed.
    onFailure?.(error);
    throw error;
  }

  function nonce(version, signal) {
    current(version, signal);
    try {
      return challengeHex();
    } catch {
      unproved(version, signal);
    }
  }

  async function verified(proof, text) {
    if (typeof proof !== 'string' || !digest.test(proof)) return false;
    return crypto.subtle.verify('HMAC', key, bytesOf(proof), new TextEncoder().encode(text));
  }

  async function prove(version, signal) {
    const challenge = nonce(version, signal);
    // A network failure may be retried. A response without valid proof ends the session.
    const response = await request('/api/proof', {
      ...local, method: 'GET', signal,
      headers: { 'X-UADM-Peer': peerId, 'X-UADM-Challenge': challenge },
    });
    current(version, signal);
    let valid = false;
    try {
      if (response.status === 200 && response.ok) {
        const { proof } = await response.json();
        current(version, signal);
        valid = await verified(proof, 'uadm-page-v1\n' + peerId + '\n' + challenge);
      }
    } catch {
      // A malformed response or unavailable verifier cannot authorize a request.
    }
    if (!valid) unproved(version, signal);
  }

  // Fetch may use a different connection from the preflight. Authenticate
  // the exact request target and status before exposing any response body.
  async function verifiedResponse(response, challenge, method, path) {
    try {
      const proof = response.headers.get('X-UADM-Proof');
      const text = ['uadm-resp-v1', peerId, challenge, method, path, String(response.status)].join('\n');
      return await verified(proof, text);
    } catch {
      return false;
    }
  }

  async function call(path, { json, bytes, signal, headers = {} } = {}) {
    const version = generation;
    const active = signal ? AbortSignal.any([signal, lifetime.signal]) : lifetime.signal;
    const options = { ...local, signal: active, headers };
    const authenticated = path !== '/api/session';
    let challenge;
    if (authenticated) {
      if (!session || !key) throw new RequestError(403, 'bad-code');
      await prove(version, active);
      challenge = nonce(version, active);
      headers['X-UADM-Challenge'] = challenge;
      headers['X-UADM-Session'] = session;
    }
    if (json !== undefined || bytes !== undefined) {
      options.method = 'POST';
      headers['Content-Type'] = bytes !== undefined ? 'application/octet-stream' : 'application/json';
      options.body = bytes ?? JSON.stringify(json);
    }
    const response = await request(path, options);
    current(version, active);
    if (authenticated) {
      const valid = await verifiedResponse(response, challenge, options.method || 'GET', path);
      current(version, active);
      if (!valid) unproved(version, active);
    }
    if (!response.ok) {
      if (response.status === 403) {
        reset();
        throw new RequestError(403, 'bad-code');
      }
      const problem = await response.json().catch(() => null);
      throw new RequestError(response.status, problem?.error?.code, problem?.error?.message);
    }
    return response;
  }

  // Show only the two picture types, whatever else a response may claim to be.
  async function picture(path, signal) {
    const response = await call(path, { signal });
    const type = response.headers.get('Content-Type');
    if (!['image/png', 'image/jpeg'].includes(type)) throw new RequestError(409, 'bad-file');
    return new Blob([await response.arrayBuffer()], { type });
  }

  const logoPath = (part, institution) => '/api/logos' + part + '?' + new URLSearchParams({ institution });

  async function login(code) {
    reset();
    const version = generation;
    const { signal } = lifetime;
    const response = await call('/api/session', { json: { code } });
    const answer = await response.json().catch(() => null);
    current(version, signal);
    if (typeof answer?.session !== 'string' || !answer.session ||
        typeof answer.peerId !== 'string' || !publicId.test(answer.peerId) ||
        typeof answer.peer !== 'string' || !digest.test(answer.peer)) unproved(version, signal);
    const raw = bytesOf(answer.peer);
    let imported;
    try {
      imported = await crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
    } catch {
      unproved(version, signal);
    } finally {
      raw.fill(0);
    }
    current(version, signal);
    key = imported;
    peerId = answer.peerId;
    session = answer.session;
  }

  function fragment(location, history) {
    const params = new URLSearchParams(location.hash.slice(1));
    if (!params.has('c')) return null;
    history.replaceState(null, '', location.pathname + location.search);
    return login(params.get('c'));
  }

  async function file(id, name, signal) {
    const response = await call(pathFor(id, name), { signal });
    const header = response.headers.get('X-UADM-Rev');
    if (!/^\d+$/.test(header)) throw new RequestError(409, 'not-ready');
    const rev = Number(header);
    if (name === 'preview.hwpx') return { rev, bytes: new Uint8Array(await response.arrayBuffer()) };
    if (name === 'content.json') return { rev, content: await response.json() };
    return { rev, lines: await response.text() };
  }

  return {
    login, fragment, reset,
    onProofFailure(listener) { onFailure = listener; },
    submit: async input => (await call('/api/docs', { json: input })).json(),
    async answer(id, line) {
      const response = await call(pathFor(id, 'answer'), { json: line });
      if (response.status === 204) return;
      const result = await response.json();
      if (result.refused?.length) throw new RequestError(409, result.refused[0].reason);
    },
    cancel: id => call(pathFor(id, 'cancel'), { json: {} }),
    skip: id => call(pathFor(id, 'edit') + '/skip', { json: {} }),
    async institutions(q) {
      return (await call('/api/institutions?' + new URLSearchParams({ q }))).json();
    },
    async forms(q = '', institution = '') {
      const response = await call('/api/forms?' + new URLSearchParams({ q, institution }));
      return response.json();
    },
    async own(file) {
      if (!/^[^/\\\u0000-\u001f]+\.hwpx?$/i.test(file.name) || file.size > 20 * 1024 * 1024) {
        throw new RequestError(400, 'bad-file');
      }
      const headers = { 'X-UADM-Name': encodeURIComponent(file.name) };
      return (await call('/api/forms/own', { bytes: file, headers })).json();
    },
    async analyse(id) {
      return (await call(formPath(id) + '/analyse', { json: {} })).json();
    },
    async original(id, signal) {
      const response = await call(formPath(id) + '/original.hwpx', { signal });
      return new Uint8Array(await response.arrayBuffer());
    },
    logo: async (institution, signal) => (await call(logoPath('', institution), { signal })).json(),
    logoImage: (institution, signal) => picture(logoPath('/image', institution), signal),
    async fetchLogo(institution) {
      return (await call('/api/logos/fetch', { json: { institution } })).json();
    },
    logoCandidate(id) {
      if (!publicId.test(id)) throw new RequestError(400);
      return picture('/api/logos/candidate/' + id);
    },
    /** The cleaned picture becomes a candidate. Nothing is stored. */
    async previewLogo(institution, file) {
      const headers = { 'X-UADM-Institution': encodeURIComponent(institution), 'X-UADM-Name': encodeURIComponent(file.name) };
      return (await call('/api/logos/preview', { bytes: file, headers })).json();
    },
    /** Call only after the user has checked both statements. */
    async registerLogo(institution, candidate) {
      const headers = {
        'X-UADM-Institution': encodeURIComponent(institution), 'X-UADM-Agree': 'use,not-seal', 'X-UADM-Candidate': candidate,
      };
      return (await call('/api/logos', { bytes: new Uint8Array(0), headers })).json();
    },
    async removeLogo(institution) {
      return (await call('/api/logos/remove', { json: { institution } })).json();
    },
    confirm: (id, sha256) => call(formPath(id) + '/confirm', { json: { sha256 } }),
    events(last, signal) {
      const headers = { Accept: 'text/event-stream' };
      if (last) headers['Last-Event-ID'] = last;
      return call('/api/events', { signal, headers });
    },
    async download(id, format, rev, draft, embedFonts) {
      const choice = embedFonts === undefined ? '' : '?embedFonts=' + (embedFonts ? '1' : '0');
      const response = await call(pathFor(id, 'document.' + format) + choice);
      if (response.headers.get('X-UADM-Rev') !== String(rev)) throw new RequestError(409, 'not-ready');
      const fallback = '문서' + (draft ? '-초안.' : '.') + format;
      const name = filename(response.headers.get('Content-Disposition'), fallback);
      return { name, blob: await response.blob() };
    },
    preview: (id, signal) => file(id, 'preview.hwpx', signal),
    content: (id, signal) => file(id, 'content.json', signal),
    model: (id, signal) => file(id, 'model.ndjson', signal),
    wasm: async () => (await call('/deps/rhwp_bg.wasm')).arrayBuffer(),
  };
}

/** @param {string} kind @param {MessageEvent} message */
export function decode(kind, message) {
  const data = JSON.parse(message.data);
  if (!data || typeof data !== 'object') throw new Error();
  if (kind === 'hello') return { kind, data };
  const match = /^([\w-]+):(\d+)$/.exec(message.lastEventId);
  if (!match) throw new Error();
  if (['preview', 'checks', 'doc.done'].includes(kind) && !Number.isSafeInteger(data.rev)) {
    throw new Error();
  }
  return { kind, data, docId: match[1], seq: Number(match[2]) };
}


// The boundary advances only after dispatch. Partial data must be replayed on reconnect.
/** @param {ReturnType<typeof createApi>} api @param {Dispatch} dispatch @param {Function} expired */
export function connect(api, dispatch, expired, clock = globalThis) {
  const controller = new AbortController();
  const { signal } = controller;
  let last = '';
  let delay = 1000;
  let timer;

  function receive(kind, message) {
    if (signal.aborted || !events.includes(kind)) return;
    let update;
    try {
      update = decode(kind, message);
    } catch {
      dispatch({ kind: 'warning', data: { message: '진행 정보를 읽지 못했습니다. 다시 연결하십시오.' } });
      return;
    }
    dispatch(update);
    if (kind !== 'hello') {
      last = message.lastEventId;
      delay = 1000;
    }
  }

  async function open() {
    try {
      const response = await api.events(last, signal);
      if (signal.aborted) return;
      await readEvents(response.body, signal, receive);
    } catch (error) {
      if (signal.aborted) return;
      if (error.status === 403) {
        expired(error);
        return;
      }
    }
    if (signal.aborted) return;
    dispatch({ kind: 'reconnecting' });
    timer = clock.setTimeout(open, delay);
    delay = Math.min(delay * 2, 15000);
  }

  open();
  return () => {
    controller.abort();
    clock.clearTimeout(timer);
  };
}
