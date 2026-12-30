import { readFileSync } from 'node:fs';
import { setImmediate } from 'node:timers/promises';
import { mount } from '../../skills/ultra-ai-doc-maker/ui/app.mjs';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { createApi, decode } from '../../skills/ultra-ai-doc-maker/ui/api.mjs';
import { content, entry, hello, model } from './fixtures.mjs';

export const ui = new URL('../../skills/ultra-ai-doc-maker/ui/', import.meta.url);
export const html = readFileSync(new URL('index.html', ui), 'utf8');
// Wait for the real Web Crypto verifier, without guessing how many turns it takes.
const verifying = new Set();
export async function until(predicate) {
  const end = Date.now() + 3000;
  do {
    await setImmediate();
    if (predicate()) return;
  } while (Date.now() < end);
  throw new Error('Condition did not settle');
}

export function tick() {
  return until(() => {
    for (const item of verifying) if (item.signal.aborted) verifying.delete(item);
    return !verifying.size;
  });
}

export function testPeer() {
  const session = randomUUID();
  const peerId = randomBytes(16).toString('hex');
  const key = randomBytes(32);
  return {
    login: () => ({ ok: true, status: 200, json: async () => ({ session, peerId, peer: key.toString('hex') }) }),
    authorized: init => init.headers['X-UADM-Session'] === session,
    exposed: text => [session, peerId, key.toString('hex')].some(value => text.includes(value)),
    signed(path, init, response) {
      const status = response.status ?? 200;
      const challenge = init.headers['X-UADM-Challenge'];
      const method = init.method ?? 'GET';
      const message = ['uadm-resp-v1', peerId, challenge, method, path, status].join('\n');
      const proof = createHmac('sha256', key).update(message, 'utf8').digest('hex');
      return {
        ...response, status,
        headers: {
          get(name) {
            if (name.toLowerCase() === 'x-uadm-proof') return proof;
            return response.headers?.get(name) ?? null;
          },
        },
      };
    },
    proof(init) {
      const nonce = init.headers['X-UADM-Challenge'];
      if (init.headers['X-UADM-Peer'] !== peerId || !/^[0-9a-f]{64}$/.test(nonce)) {
        return { ok: false, status: 403 };
      }
      const message = ['uadm-page-v1', peerId, nonce].join('\n');
      const proof = createHmac('sha256', key).update(message, 'utf8').digest('hex');
      return { ok: true, status: 200, json: async () => ({ proof }) };
    },
  };
}

// Adapted from UltraAISlide tests/ui/interface.test.mjs: model controls with EventTarget.
class Control extends EventTarget {
  children = [];
  attrs = new Map();
  style = {};
  value = '';
  hidden = false;
  disabled = false;
  text = '';
  className = '';
  classList = {
    add: name => { this.className += ' ' + name; },
    remove: name => { this.className = this.className.replace(name, ''); },
  };
  constructor(tag, owner) {
    super();
    this.tag = tag;
    this.owner = owner;
  }
  set innerHTML(_) { throw new Error('markup'); }
  set textContent(value) {
    this.replaceChildren();
    this.text = String(value);
  }
  get textContent() {
    return this.text + this.children.map(child => child.textContent).join('');
  }
  get isConnected() { return this.parent?.isConnected ?? this.tag === 'root'; }
  focus() { this.owner.activeElement = this; }
  getAttribute(key) { return this.attrs.get(key) ?? null; }
  setAttribute(key, value) { this.attrs.set(key, String(value)); }
  toggleAttribute(key, active) {
    if (active) this.setAttribute(key, '');
    else this.removeAttribute(key);
    if (key === 'hidden') this.hidden = active;
  }
  removeAttribute(key) {
    this.attrs.delete(key);
    if (key === 'href') this.href = '';
  }
  append(...nodes) {
    for (const child of nodes) {
      child.parent = this;
      this.children.push(child);
    }
  }
  replaceChildren(...nodes) {
    for (const child of this.children) child.parent = null;
    this.text = '';
    this.children = [];
    this.append(...nodes);
  }
  fire(type, props = {}) {
    const event = Object.assign(new Event(type, { cancelable: true }), props);
    this.dispatchEvent(event);
    return event;
  }
  click() {
    if (!this.disabled) {
      this.focus();
      if (this.tag === 'a' && this.download) this.owner.saved.push({ name: this.download, url: this.href });
      this.fire('click');
    }
  }
  remove() {
    if (this.parent) this.parent.children = this.parent.children.filter(node => node !== this);
    this.parent = null;
  }
  requestSubmit() { this.fire('submit'); }
  setCustomValidity(value) { this.problem = value; }
  reportValidity() { return !this.problem; }
  showModal() { this.open = true; }
  close() {
    this.open = false;
    this.fire('close');
  }
  async decode() {
    if (!this.src.startsWith('blob:')) throw new Error('unsafe image');
  }
}

export function fakeDocument() {
  const ids = new Map();
  const document = Object.assign(new EventTarget(), {
    getElementById(id) {
      if (!ids.has(id)) throw new Error('Unknown ID ' + id);
      return ids.get(id);
    },
    saved: [],
    createElement(tag) {
      const element = new Control(tag, document);
      if (tag === 'a' && !document.blocked) element.download = '';
      return element;
    },
  });
  const stack = [document.createElement('root')];
  for (const token of html.match(/<[^>]+>|[^<]+/g)) {
    if (token.startsWith('</')) {
      stack.pop();
    } else if (token.startsWith('<!')) {
      continue;
    } else if (token.startsWith('<')) {
      const tag = token.match(/^<([\w-]+)/)[1];
      const child = document.createElement(tag);
      const id = token.match(/\bid="([^"]+)"/)?.[1];
      if (id) ids.set(id, child);
      if (tag === 'body') document.body = child;
      child.hidden = /\shidden(?:\s|>)/.test(token);
      child.value = token.match(/\bvalue="([^"]*)"/)?.[1] ?? '';
      stack.at(-1).append(child);
      if (!/^(meta|link|input|img|br)$/.test(tag) && !token.endsWith('/>')) stack.push(child);
    } else {
      stack.at(-1).text += token;
    }
  }
  document.getElementById('page-style').sheet = {
    cssRules: ['.crop', '.crop img', '.writer', '.checker'].map(selectorText => ({ selectorText, style: {} })),
  };
  return document;
}

export function fakeUrls() {
  let seq = 0;
  const blobs = new Map();
  const revoked = [];
  return {
    blobs, revoked,
    createObjectURL(blob) {
      const key = 'blob:local-' + (++seq);
      blobs.set(key, blob);
      return key;
    },
    revokeObjectURL(url) {
      revoked.push(url);
      blobs.delete(url);
    },
  };
}

export const hit = { page: 1, x: 200, y: 310, w: 54, h: 20 };

export async function openRhwp(options = {}) {
  return {
    open(bytes) {
      const rev = bytes[0];
      return {
        pages: 2,
        svg: index => '<svg viewBox="0 0 800 1100"><text>' + rev + '-' + index + '</text></svg>',
        find: options.find ?? (() => [hit]),
        close: () => options.closed?.push(rev),
      };
    },
  };
}

export async function harness(t, options = {}) {
  const document = fakeDocument();
  const get = id => document.getElementById(id);
  const calls = [];
  const streams = [];
  const urls = fakeUrls();
  const closed = [];
  let rev = 1;
  let peer;
  document.blocked = options.blocked;
  async function request(path, init) {
    if (path === '/api/session') {
      calls.push({ path, referrer: init.referrer, policy: init.referrerPolicy });
      if (options.deny) return { ok: false, status: 403 };
      peer = testPeer();
      return peer.login();
    }
    if (path === '/api/proof') {
      const proof = peer.proof(init);
      const override = options.proof?.(init, proof);
      if (override) return override;
      if (proof.ok) verifying.add({ signal: init.signal, proof: true });
      return proof;
    }
    // Requests at the same time share a signal: end one proof, never the pending answer of another request.
    const task = [...verifying].find(item => item.proof && item.signal === init.signal);
    if (task) verifying.delete(task);
    const { 'X-UADM-Session': given, ...headers } = init.headers;
    const authenticated = peer.authorized(init);
    calls.push({ path, init: { ...init, headers }, authenticated });
    if (!authenticated) return { ok: false, status: 403 };
    const response = {
      ok: true,
      headers: { get: name => name === 'X-UADM-Rev' ? String(rev) :
        "attachment; filename*=UTF-8''" + encodeURIComponent('점검-초안.' + path.split('?')[0].split('.').pop()) },
      blob: async () => new Blob(['file']),
      arrayBuffer: async () => new Uint8Array([rev]).buffer,
      text: async () => model,
      json: async () => content,
    };
    if (path.startsWith('/api/institutions?')) {
      response.json = async () => [{ id: 'city', name: '가온시', kind: 'local' }];
    }
    if (path === '/api/forms/own' || path.endsWith('/analyse')) {
      response.json = async () => ({
        id: path.endsWith('/own') ? 'own-123456abcdef' : path.split('/')[3], sha256: 'b'.repeat(64),
        fields: [{ key: 'dept', label: '부서', place: '첫 표 2행', goesIn: '부서 이름' }],
        human: ['서명'], unclear: options.unclear ?? [],
      });
    }
    if (path.startsWith('/api/forms?')) response.json = async () => options.forms ?? [entry];
    if (path === '/api/docs') response.json = async () => ({ id: 'd1' });
    const result = await (options.respond?.(path, response) ?? response);
    if (options.unsigned?.(path)) return result;
    const signed = peer.signed(path, init, result);
    // A delayed network reply must not hold tick() open. Once available, wait
    // until verification releases it to the normal HTTP status handling.
    const pending = { signal: init.signal };
    verifying.add(pending);
    return {
      ...signed,
      get ok() {
        verifying.delete(pending);
        return signed.ok;
      },
    };
  }
  function subscribe(api, dispatch) {
    const stream = {
      path: '/api/events',
      onerror() { dispatch({ kind: 'reconnecting' }); },
      send(kind, data, seq, id) {
        if (!this.closed) dispatch(decode(kind, {
          data: JSON.stringify(data), lastEventId: id + ':' + seq,
        }));
      },
    };
    streams.push(stream);
    return () => { stream.closed = true; };
  }
  const api = createApi(request);
  const app = mount(document, {
    api, browser: options.browser, subscribe: options.subscribe ?? (options.realStream ? undefined : subscribe), urls,
    renderer: () => openRhwp({ closed, find: options.find }),
  });
  t.after(() => app.dispose());
  await app.start(options.locked ? null : api.login('x'.repeat(8)));
  let seq = 0;
  function play(events, id = 'd1', start = seq) {
    seq = start;
    for (const [kind, data] of events) {
      if (data.rev) rev = data.rev;
      if (kind !== 'hello') seq++;
      streams.at(-1).send(kind, data, seq, id);
    }
  }
  if (streams.length) play([['hello', options.hello ?? hello]]);
  return { document, get, calls, streams, urls, app, api, closed, play };
}
