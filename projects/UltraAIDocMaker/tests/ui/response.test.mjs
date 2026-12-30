import test from 'node:test';
import assert from 'node:assert/strict';
import { connect, createApi } from '../../skills/ultra-ai-doc-maker/ui/api.mjs';
import { harness, testPeer, tick, until } from './fake.mjs';
import { letter } from './fixtures.mjs';

function unsignedClient(reply) {
  const peer = testPeer();
  return createApi(async (path, init) => {
    if (path === '/api/session') return peer.login();
    if (path === '/api/proof') return peer.proof(init);
    return reply();
  });
}

test('SEC-11 | a valid preflight does not authorize an unsigned stream or even its first event', async t => {
  let events = 0;
  let retries = 0;
  let locked = false;
  let reads = 0;
  const api = unsignedClient(() => {
    const body = new ReadableStream({
      start(controller) {
        const text = 'event: hello\ndata: {"engine":"host","ready":true,"doc":null}\n\n';
        controller.enqueue(new TextEncoder().encode(text));
        controller.close();
      },
    });
    const reader = body.getReader.bind(body);
    body.getReader = () => { reads++; return reader(); };
    return { ok: true, status: 200, headers: new Headers(), body };
  });
  await api.login('x'.repeat(8));
  const stop = connect(api, event => {
    if (event.kind === 'hello') events++;
  }, () => { locked = true; }, {
    setTimeout() { retries++; }, clearTimeout() {},
  });
  t.after(stop);
  await until(() => locked || retries);
  assert.deepEqual({ locked, events, reads, retries }, { locked: true, events: 0, reads: 0, retries: 0 });
});

test('SEC-11 | a valid preflight does not authorize unsigned file bytes or a suggested filename', async () => {
  let reads = 0;
  let accepted = false;
  let locked = false;
  const api = unsignedClient(() => ({
    ok: true, status: 200, headers: new Headers({ 'X-UADM-Rev': '1' }),
    blob: async () => { reads++; return new Blob(['0']); },
  }));
  api.onProofFailure(() => { locked = true; });
  await api.login('x'.repeat(8));
  try {
    await api.download('d1', 'hwpx', 1, false);
    accepted = true;
  } catch (error) {
    assert.equal(error.code, 'bad-proof');
  }
  assert.deepEqual({ locked, reads, accepted }, { locked: true, reads: 0, accepted: false });
});

test('SEC-11 | proof binds the exact encoded URL, method, status, current peer and per-request nonce', async () => {
  for (const fault of ['query', 'empty', 'method', 'status', 'peer', 'replay', 'format', 'verifier']) {
    const peer = testPeer();
    let reads = 0;
    let calls = 0;
    let previous;
    let locks = 0;
    const api = createApi(async (path, init) => {
      if (path === '/api/session') return peer.login();
      if (path === '/api/proof') return peer.proof(init);
      calls++;
      const response = { status: 200, ok: true, json: async () => { reads++; return []; } };
      if (!previous) {
        previous = peer.signed(path, init, response);
        return previous;
      }
      if (fault === 'query') return peer.signed(path.replace('+', '%20'), init, response);
      if (fault === 'empty') return peer.signed(path.replace('&institution=', ''), init, response);
      if (fault === 'method') return peer.signed(path, { ...init, method: 'POST' }, response);
      if (fault === 'status') return { ...peer.signed(path, init, response), status: 202 };
      if (fault === 'peer') return testPeer().signed(path, init, response);
      if (fault === 'replay') return previous;
      if (fault === 'format') return { ...response, headers: { get: () => 'z'.repeat(64) } };
      return { ...response, headers: { get() { throw new Error('unavailable'); } } };
    });
    api.onProofFailure(() => { locks++; });
    await api.login('x'.repeat(8));
    await api.forms('시설 점검+신청', '');
    assert.equal(reads, 1);
    await assert.rejects(api.forms('시설 점검+신청', ''), { code: 'bad-proof' }, fault);
    await assert.rejects(api.forms(), { code: 'bad-code' });
    assert.deepEqual({ reads, calls, locks }, { reads: 1, calls: 2, locks: 1 }, fault);
  }
});

test('SEC-11 | unsigned success, 204, error, model, WASM and form responses stay unread', async () => {
  const operations = [
    [200, api => api.forms('서식', '가온시')],
    [202, api => api.submit({ request: '점검' })],
    [204, api => api.answer('d1', { t: 'answer', id: 'dept', value: '안전과' })],
    [403, api => api.institutions('가온시')],
    [409, api => api.confirm('F0123', 'a'.repeat(64))],
    [500, api => api.cancel('d1')],
    [200, api => api.original('F0123')],
    [200, api => api.preview('d1')],
    [200, api => api.model('d1')],
    [200, api => api.content('d1')],
    [200, api => api.wasm()],
  ];
  for (const [status, action] of operations) {
    let reads = 0;
    const read = () => { reads++; throw new Error('Unexpected body access'); };
    const api = unsignedClient(() => ({
      status, ok: status < 300, json: read, blob: read, text: read, arrayBuffer: read,
      headers: { get(name) { return name === 'X-UADM-Proof' ? null : read(); } },
    }));
    await api.login('x'.repeat(8));
    await assert.rejects(action(api), { status: 403, code: 'bad-proof' });
    assert.equal(reads, 0);
    await assert.rejects(api.events('d1:1'), { code: 'bad-code' });
  }
});

test('SEC-11 | signed no-content and error replies keep the normal behavior and session', async () => {
  const peer = testPeer();
  let reads = 0;
  const api = createApi(async (path, init) => {
    if (path === '/api/session') return peer.login();
    if (path === '/api/proof') return peer.proof(init);
    const error = path.endsWith('/confirm');
    return peer.signed(path, init, {
      status: error ? 409 : 204, ok: !error,
      json: async () => { reads++; return { error: { code: 'form-changed' } }; },
    });
  });
  await api.login('x'.repeat(8));
  await assert.rejects(api.confirm('F0123', 'a'.repeat(64)), { status: 409, code: 'form-changed' });
  await api.answer('d1', { t: 'answer', id: 'dept', value: '안전과' });
  assert.equal(reads, 1);
  api.reset();
});

test('SEC-11 | a reset or cancellation during response verification discards only the old request', async () => {
  for (const rotate of [false, true]) {
    let peer;
    let replacement;
    let reads = 0;
    let locks = 0;
    const controller = new AbortController();
    const api = createApi(async (path, init) => {
      if (path === '/api/session') {
        peer = testPeer();
        return peer.login();
      }
      if (path === '/api/proof') return peer.proof(init);
      const response = peer.signed(path, init, {
        ok: true, status: 200, arrayBuffer: async () => { reads++; return new ArrayBuffer(0); },
        json: async () => [],
      });
      if (!path.endsWith('original.hwpx')) return response;
      const get = response.headers.get;
      response.headers.get = name => {
        const header = get(name);
        queueMicrotask(() => {
          if (rotate) replacement = api.login('y'.repeat(8));
          else controller.abort();
        });
        return header;
      };
      return response;
    });
    api.onProofFailure(() => { locks++; });
    await api.login('x'.repeat(8));
    await assert.rejects(api.original('F0123', controller.signal), { status: 409 });
    if (rotate) await replacement;
    assert.deepEqual(await api.forms(), []);
    assert.deepEqual({ reads, locks }, { reads: 0, locks: 0 });
    api.reset();
  }
});

test('SEC-11 | unsigned HWPX and DOCX replies cannot create a blob, a saved file or a normal download error', async t => {
  for (const format of ['hwpx', 'docx']) {
    let reads = 0;
    const target = '/api/docs/d1/document.' + format + (format === 'docx' ? '?embedFonts=0' : '');
    const { get, play, document, urls, streams, api } = await harness(t, {
      unsigned: path => path === target,
      respond(path, response) {
        if (path !== target) return;
        response.status = 200;
        response.headers = new Headers({ 'X-UADM-Rev': '1', 'X-UADM-Proof': '0'.repeat(64) });
        response.blob = async () => { reads++; return new Blob(['0']); };
      },
    });
    play(letter);
    await tick();
    assert.ok(!get(format).disabled);
    const count = urls.revoked.length;
    const shown = urls.blobs.size;
    get(format).click();
    await until(() => !get('login').hidden);
    await tick();
    assert.equal(reads, 0);
    assert.equal(document.saved.length, 0);
    assert.equal(urls.blobs.size, 0);
    assert.equal(urls.revoked.length, count + shown);
    assert.ok(get('workspace').hidden && streams[0].closed);
    assert.match(get('error').textContent, /프로그램.*종료.*새 링크/);
    await assert.rejects(api.forms(), { code: 'bad-code' });
  }
});

test('SEC-11 | an unsigned lookup locks the live page, keeps the typed request and ignores its data', async t => {
  let reads = 0;
  const { get, document, api } = await harness(t, {
    unsigned: path => path.startsWith('/api/institutions?q=') && !path.endsWith('='),
    respond(path, response) {
      if (!path.startsWith('/api/institutions?q=') || path.endsWith('=')) return;
      response.headers = new Headers();
      response.status = 200;
      response.json = async () => { reads++; return [{ name: '확인하지 않은 검색 결과' }]; };
    },
  });
  get('request').value = '점검 문서';
  get('institution').value = '해든군';
  get('institution').fire('input');
  await until(() => !get('login').hidden);
  assert.equal(reads, 0);
  assert.equal(get('start').hidden, true);
  assert.doesNotMatch(document.body.textContent, /확인하지 않은 검색 결과/);
  assert.match(get('draft-text').textContent, /점검 문서.*해든군/);
  assert.match(get('error').textContent, /새 링크/);
  await assert.rejects(api.institutions('가온시'), { code: 'bad-code' });
});
