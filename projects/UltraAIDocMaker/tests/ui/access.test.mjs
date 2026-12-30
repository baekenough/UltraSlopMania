import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { createApi, filename } from '../../skills/ultra-ai-doc-maker/ui/api.mjs';
import { mount } from '../../skills/ultra-ai-doc-maker/ui/app.mjs';
import { fakeDocument, fakeUrls, harness, html, testPeer, tick } from './fake.mjs';
import { draft, hello, letter } from './fixtures.mjs';

test('A17 | erase fragment before POST, no secret in DOM, history, navigation or storage; reload requires code', async t => {
  const once = randomUUID().slice(0, 8);
  const peer = testPeer();
  const document = fakeDocument();
  const storage = new Map();
  const address = { pathname: '/', search: '', hash: '#c=' + once, href: '/#c=' + once };
  const history = {
    replaceState(state, title, path) {
      assert.equal(state, null);
      assert.equal(title, '');
      address.href = path;
      address.hash = '';
    },
  };
  const browser = { location: address, history, localStorage: storage, sessionStorage: storage, document };
  const checks = [];
  const api = createApi(async (path, init) => {
    if (path === '/api/session') {
      checks.push(address.href === '/', init.method === 'POST', init.credentials === 'omit',
        JSON.parse(init.body).code === once, !init.headers['X-UADM-Session']);
      return peer.login();
    }
    if (path === '/api/proof') return peer.proof(init);
    checks.push(init.credentials === 'omit', peer.authorized(init));
    const response = path === '/deps/rhwp_bg.wasm'
      ? { ok: true, arrayBuffer: async () => new ArrayBuffer(1) }
      : { ok: true, json: async () => [] };
    return peer.signed(path, init, response);
  });
  const app = mount(document, {
    api, urls: fakeUrls(),
    subscribe(_api, dispatch) {
      dispatch({ kind: 'hello', data: hello });
      return () => {};
    },
  });
  t.after(app.dispose);
  const exchange = api.fragment(browser.location, browser.history);
  assert.ok(browser.location.hash === '');
  await app.start(exchange);
  await api.wasm();
  assert.ok(checks.length >= 10 && checks.every(Boolean));
  assert.equal(storage.size, 0);
  const visible = [html, document.body.textContent, document.getElementById('code').value,
    address.href, address.hash, JSON.stringify(api)].join('\n');
  assert.ok(!visible.includes(once) && !peer.exposed(visible));
  const fresh = createApi(async () => { throw new Error('unexpected request'); });
  assert.equal(fresh.fragment(address, history), null);
  await assert.rejects(fresh.forms(), { status: 403 });
  const reload = await harness(t, { locked: true });
  assert.equal(reload.get('login').hidden, false);
  assert.equal(reload.calls.length, 0);
});

test('A17 | bad code clears input and requests a fresh code in chat', async t => {
  const { get } = await harness(t, { locked: true, deny: true });
  get('code').value = 'x'.repeat(8);
  get('login').requestSubmit();
  await tick();
  assert.equal(get('login').hidden, false);
  assert.equal(get('code').value, '');
  assert.match(get('error').textContent, /채팅/);
});

test('A17 | authenticated downloads use Content-Disposition filenames and dispose of blob URLs', async t => {
  const { get, play, document, urls, calls } = await harness(t);
  play(draft);
  await tick();
  for (const format of ['hwpx', 'docx']) {
    get(format).click();
    await tick();
    const call = calls.at(-1);
    assert.equal(call.path, '/api/docs/d1/document.' + format + (format === 'docx' ? '?embedFonts=0' : ''));
    assert.equal(call.authenticated, true);
    assert.equal(call.init.credentials, 'omit');
    const saved = document.saved.at(-1);
    assert.equal(saved.name, '점검-초안.' + format);
    assert.match(saved.url, /^blob:/);
    await wait(5);
    assert.equal(urls.blobs.has(saved.url), false);
  }
  assert.equal(urls.blobs.size, 2);
  assert.equal(filename('attachment; filename="dir/file.docx"', 'other'), 'file.docx');
  assert.equal(filename("attachment; filename*=UTF-8''%GG", 'fallback'), 'fallback');
  assert.equal(filename(null, 'fallback'), 'fallback');
});

test('A17 | blocked download, or a changed revision, offers saving through chat', async t => {
  for (const blocked of [true, false]) {
    const { get, play, document } = await harness(t, {
      blocked,
      respond(path, response) {
        if (!blocked && path.endsWith('document.hwpx')) response.headers.get = () => '99';
        return response;
      },
    });
    play(letter);
    await tick();
    get('hwpx').click();
    await tick();
    assert.equal(document.saved.length, 0);
    assert.match(get('save-help').textContent, /받지 못했습니다.*채팅창에서 저장/);
  }
});

test('A17 | ordinary cancel is not editing skip and token-only routes are absent', async t => {
  const { get, play, calls } = await harness(t);
  play(letter.slice(0, 2));
  get('cancel').click();
  await tick();
  assert.equal(calls.at(-1).path, '/api/docs/d1/cancel');
  assert.ok(calls.at(-1).authenticated);
  assert.equal(calls.some(call => /\/(shutdown|lines|edits)(?:$|\?)/.test(call.path)), false);
});
