import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { loadLogo, saveLogo } from '../../skills/ultra-ai-doc-maker/lib/logo/store.mjs';
import { call, envFor, page as pageHeaders, secret, setup, temp, until, clock } from './helpers.mjs';
import { city, copySkill, entry, lines, mark, office, secretText } from './logo-fixture.mjs';
import { deferred, writer } from './stubs/engine.mjs';

const at = name => '?institution=' + encodeURIComponent(name);
const upload = (institution = city, changes = {}) => ({
  'content-type': 'application/octet-stream', 'x-uadm-name': encodeURIComponent('우리 마크.png'),
  'x-uadm-institution': encodeURIComponent(institution), 'x-uadm-agree': 'use,not-seal', ...changes,
});
const code = res => [res.status, res.data().error?.code];
const save = (env, institution = city) =>
  saveLogo({ institution, bytes: mark(), name: 'a.png', agreed: ['use', 'not-seal'] }, env);

/** The app with a made-up catalogue and an office that answers without a network. */
async function serverWith(t, catalogue, site = office(), extra = {}) {
  const dir = await temp(t);
  const env = envFor(dir);
  const load = await copySkill(dir, catalogue);
  const { createApp } = await load('server/http.mjs');
  const timer = clock();
  const token = secret();
  const app = createApp({ getPort: () => 4220, instanceId: 'test', token, env, clock: timer, logoRequest: site.request, ...extra });
  t.after(() => app.close());
  async function session() {
    const res = await call(app.handler, '/api/session', {
      method: 'POST', headers: pageHeaders, body: JSON.stringify({ code: app.issueLink().code }),
    });
    const auth = { ...pageHeaders, 'x-uadm-session': res.data().session };
    return {
      auth,
      get: url => call(app.handler, '/api/logos' + url, { headers: auth }),
      post: (url, body = '', headers = {}) => call(app.handler, '/api/logos' + url, { method: 'POST', body, headers: { ...auth, ...headers } }),
    };
  }
  return { env, app, timer, token, session, site };
}

test('L7 every route needs the current secret, before a body is read or an address is asked', async t => {
  const server = await serverWith(t, [entry(city)]);
  await save(server.env);
  const old = await server.session();
  for (let i = 0; i < 8; i++) await server.session();
  const id = 'a'.repeat(32);
  const routes = [
    ['GET', at(city)], ['GET', '/image' + at(city)], ['GET', '/source' + at(city)], ['GET', '/candidate/' + id],
    ['POST', ''], ['POST', '/remove'], ['POST', '/fetch'],
  ];
  const bad = [
    {}, { 'x-uadm-token': secret() }, { ...pageHeaders, 'x-uadm-session': secret() }, old.auth,
    { 'x-uadm-token': server.token, origin: 'https://evil.example' }, { 'x-uadm-token': server.token, 'sec-fetch-site': 'cross-site' },
    { 'x-uadm-token': server.token, host: 'evil.example' },
  ];
  for (const [method, url] of routes) {
    for (const headers of bad) {
      const body = new Readable({ read() { assert.fail('body was read'); } });
      const res = await call(server.app.handler, '/api/logos' + url, { method, body, headers: { ...upload(), ...headers } });
      assert.deepEqual(code(res), [403, 'bad-code'], method + url);
      assert.ok(!res.text().includes(city));
    }
  }
  assert.equal(server.site.asked.length, 0);
  assert.ok(await loadLogo(city, server.env));
});

test('L6 L7 register, show, replace and remove from the page', async t => {
  const server = await setup(t);
  const auth = await server.session();
  const get = url => server.get('/api/logos' + url, auth);
  const post = (url, body, headers = {}) => server.post('/api/logos' + url, body, { ...auth, ...headers });
  assert.deepEqual((await get(at(city))).data(), { logo: null });
  assert.deepEqual(code(await get('/image' + at(city))), [404, 'usage']);

  for (const agree of [undefined, '', 'use', 'not-seal', 'use,not-seal,other', 'not-seal,use']) {
    const headers = upload(city, { 'x-uadm-agree': agree });
    if (agree === undefined) delete headers['x-uadm-agree'];
    const body = new Readable({ read() { assert.fail('body was read'); } });
    const res = await post('', body, headers);
    assert.deepEqual(code(res), [409, 'consent-needed']);
    assert.match(res.data().error.message, /권한이 있습니다.*서명이 아닙니다/);
  }
  assert.ok(!existsSync(join(server.env.UADM_DATA_DIR, '.logos')));

  const saved = await post('', mark(), upload());
  assert.equal(saved.status, 200);
  assert.deepEqual([saved.data().institution, saved.data().width, saved.data().replaced], [city, 200, false]);
  assert.ok(!saved.text().includes('우리'));
  const { logo } = (await get(at(city))).data();
  assert.deepEqual([logo.type, logo.width, logo.height, logo.sha256], ['png', 200, 180, saved.data().sha256]);
  assert.match(logo.registered, /^\d{4}-\d\d-\d\d$/);
  assert.ok(!('bytes' in logo));
  const image = await get('/image' + at(city));
  assert.deepEqual([image.status, image.headers['content-type'], image.headers['x-content-type-options'], image.headers['cache-control']],
    [200, 'image/png', 'nosniff', 'no-store']);
  assert.equal(image.headers['content-length'], String(image.bytes().length));
  assert.ok(!('content-disposition' in image.headers));
  assert.deepEqual(new Uint8Array(image.bytes()), new Uint8Array((await loadLogo(city, server.env)).bytes));
  assert.ok(!image.bytes().includes(secretText));
  assert.deepEqual((await get(at('가온시의회'))).data(), { logo: null });
  assert.equal((await post('', mark(90, 90), upload())).data().replaced, true);

  const folder = join(server.env.UADM_DATA_DIR, '.logos');
  const file = join(folder, (await readdir(folder))[0]);
  const text = await readFile(file, 'utf8');
  await writeFile(file, text.slice(0, 200) + text.slice(210));
  const broken = await get(at(city));
  assert.deepEqual([broken.status, broken.data().logo], [200, null]);
  assert.deepEqual(code(await get('/image' + at(city))), [409, 'bad-file']);
  assert.deepEqual((await post('/remove', JSON.stringify({ institution: city }))).data(), { removed: true });
  assert.deepEqual((await post('/remove', JSON.stringify({ institution: city }))).data(), { removed: false });
});

test('L7 wrong names, sizes, types and methods are refused without a trace', async t => {
  const server = await setup(t);
  const auth = await server.session();
  const post = (url, body, headers = {}) => server.post('/api/logos' + url, body, { ...auth, ...headers });
  const cases = [
    [mark(), upload(city, { 'x-uadm-name': encodeURIComponent('시장 직인.png') }), 409, 'human-only'],
    [mark(), upload(city, { 'x-uadm-name': '..%2Fa.png' }), 400, 'bad-file'],
    [mark(), upload(city, { 'x-uadm-name': '%E0%A4%A' }), 400, 'bad-file'],
    [mark(), upload(city, { 'content-type': 'image/png' }), 400, 'bad-file'],
    [mark(), upload(city, { 'x-uadm-name': 'a.svg' }), 409, 'bad-file'],
    [Buffer.from('<svg/>'), upload(), 409, 'bad-file'],
    [mark(), upload('가\u202e온시'), 400, 'usage'], [mark(), upload(' '), 400, 'usage'],
    [mark(), upload(city, { 'x-uadm-institution': '%' }), 400, 'usage'], [mark(), upload('가'.repeat(300)), 400, 'usage'],
    [Buffer.alloc(0), upload(), 409, 'bad-file'],
    [[mark(), Buffer.alloc(1_000_000)], upload(), 413, 'too-large'],
    // Nothing ever arrives. The announced length is enough.
    [new Readable({ read() {} }), upload(city, { 'content-length': '1000001' }), 413, 'too-large'],
  ];
  for (const [body, headers, status, name] of cases) {
    const res = await post('', body, headers);
    assert.deepEqual(code(res), [status, name], JSON.stringify(headers));
    assert.ok(!/직인|a\.svg|가온시/.test(res.text().replace('관인과 서명', '')), res.text());
  }
  for (const body of ['', '[]', '{}', '{"institution":["가온시"]}', '{"institution":""}']) {
    assert.deepEqual(code(await post('/remove', body)), [400, 'usage']);
  }
  assert.deepEqual(code(await post('/remove', JSON.stringify({ institution: city, pad: 'x'.repeat(5000) }))), [413, 'too-large']);
  for (const url of ['', '?institution=', at(city) + '&institution=b', at(city) + '&x=1', '?name=a']) {
    assert.deepEqual(code(await server.get('/api/logos' + url, auth)), [400, 'usage'], url);
  }
  for (const [method, url] of [['POST', '/image'], ['POST', '/source'], ['POST', '/candidate/' + 'a'.repeat(32)],
    ['GET', '/fetch'], ['GET', '/remove'], ['GET', '/other'], ['GET', '/candidate/short'], ['DELETE', '']]) {
    const res = await call(server.app.handler, '/api/logos' + url, { method, headers: auth });
    assert.deepEqual(code(res), [404, 'usage'], method + url);
  }
  assert.ok(!existsSync(join(server.env.UADM_DATA_DIR, '.logos')));
});

test('L6 --no-save keeps registered marks and refuses changes, an open document does not disturb a mark', async t => {
  const closed = await serverWith(t, [entry(city)], office(), { logos: false });
  await save(closed.env);
  const { get, post } = await closed.session();
  assert.equal((await get(at(city))).data().logo.type, 'png');
  for (const [url, body, headers] of [['', mark(), upload()], ['/remove', '{"institution":"가온시"}'], ['/fetch', '{"institution":"가온시"}']]) {
    assert.deepEqual(code(await post(url, body, headers)), [409, 'usage']);
  }
  assert.equal(closed.site.asked.length, 0);
  assert.ok(await loadLogo(city, closed.env));

  // The generation of the document changes while the picture is on its way.
  const server = await setup(t);
  const auth = await server.session();
  const id = await server.start();
  const body = new Readable({ read() {} });
  const sending = server.post('/api/logos', body, { ...auth, ...upload() });
  assert.equal((await server.post('/api/docs/' + id + '/lines?final=1', lines())).status, 200);
  body.push(mark());
  body.push(null);
  assert.equal((await sending).status, 200);
});

test('L11 a fetched picture is a candidate of one session until the user agrees', async t => {
  const server = await serverWith(t, [entry(city), entry('해든군', { access: 'blocked', file: null })]);
  const user = await server.session();
  const other = await server.session();
  const body = JSON.stringify({ institution: city });
  assert.equal((await user.get('/source' + at(city))).data().page, entry(city).page);
  assert.deepEqual((await user.get('/source' + at('없는시'))).data(), { page: null });
  assert.equal(server.site.asked.length, 0);

  const found = (await user.post('/fetch', body)).data();
  assert.deepEqual([found.status, found.type, found.width, found.page, found.checked], ['fetched', 'png', 200, entry(city).page, '2026-12-30']);
  assert.match(found.candidate, /^[0-9a-f]{32}$/);
  assert.ok(!('bytes' in found));
  assert.deepEqual(server.site.asked, [entry(city).file]);
  assert.ok(!existsSync(join(server.env.UADM_DATA_DIR, '.logos')));
  const image = await user.get('/candidate/' + found.candidate);
  assert.deepEqual([image.status, image.headers['content-type']], [200, 'image/png']);
  assert.ok(!image.bytes().includes(secretText));
  assert.deepEqual(code(await other.get('/candidate/' + found.candidate)), [404, 'usage']);

  const take = (institution, changes) => ({
    'x-uadm-candidate': found.candidate, 'x-uadm-institution': encodeURIComponent(institution), 'x-uadm-agree': 'use,not-seal', ...changes,
  });
  assert.deepEqual(code(await other.post('', '', take(city))), [404, 'usage']);
  assert.deepEqual(code(await user.post('', '', take('해든군'))), [400, 'usage']);
  assert.deepEqual(code(await user.post('', mark(), take(city))), [400, 'usage']);
  assert.deepEqual(code(await user.post('', '', take(city, { 'x-uadm-agree': 'use' }))), [409, 'consent-needed']);
  assert.ok(!existsSync(join(server.env.UADM_DATA_DIR, '.logos')));
  const saved = await user.post('', '', take(city));
  assert.deepEqual([saved.status, saved.data().source, saved.data().sha256], [200, entry(city).page, found.sha256]);
  assert.deepEqual(code(await user.get('/candidate/' + found.candidate)), [404, 'usage']);

  assert.deepEqual((await user.post('/fetch', JSON.stringify({ institution: '해든군' }))).data(),
    { status: 'page', page: entry(city).page, reason: 'blocked' });
  assert.deepEqual((await user.post('/fetch', JSON.stringify({ institution: '없는시' }))).data(), { status: 'page', page: null, reason: 'none' });
  for (const text of ['*', '가온', '가온시, 해든군']) {
    assert.equal((await user.post('/fetch', JSON.stringify({ institution: text }))).data().reason, 'none');
  }
  assert.equal(server.site.asked.length, 1);
});

test('L11 one candidate for ten minutes, one fetch at a time, ten in an hour', async t => {
  const wait = deferred();
  let hold = false;
  const site = office(async () => {
    if (hold) await wait.promise;
    return new Response(mark(), { headers: { 'content-type': 'image/png' } });
  });
  const server = await serverWith(t, [entry(city)], site);
  const user = await server.session();
  const fetch = () => user.post('/fetch', JSON.stringify({ institution: city }));
  const first = (await fetch()).data().candidate;
  const second = (await fetch()).data().candidate;
  assert.deepEqual(code(await user.get('/candidate/' + first)), [404, 'usage']);
  server.timer.tick(599999);
  assert.equal((await user.get('/candidate/' + second)).status, 200);
  server.timer.tick(1);
  assert.deepEqual(code(await user.get('/candidate/' + second)), [404, 'usage']);

  hold = true;
  const slow = fetch();
  await until(() => site.asked.length === 3);
  assert.deepEqual(code(await fetch()), [409, 'busy']);
  wait.resolve();
  assert.equal((await slow).status, 200);
  for (let i = 4; i <= 10; i++) assert.equal((await fetch()).status, 200);
  assert.deepEqual(code(await fetch()), [409, 'busy']);
  assert.equal(site.asked.length, 10);
  server.timer.tick(3600000);
  assert.equal((await fetch()).status, 200);
});

test('L11 failures of the address become a page to open, a lost session keeps nothing', async t => {
  const answers = {
    type: () => new Response('<html>', { headers: { 'content-type': 'text/html' } }),
    'bad-file': () => new Response('<html>', { headers: { 'content-type': 'image/png' } }),
    'too-large': () => new Response(Buffer.alloc(1_000_001), { headers: { 'content-type': 'image/png' } }),
    blocked: () => new Response(null, { status: 302, headers: { location: 'https://evil.example/a.png' } }),
    offline: () => { throw new TypeError('fetch failed', { cause: { code: 'ENOTFOUND' } }); },
  };
  let answer;
  const site = office((...args) => answer(...args));
  const server = await serverWith(t, [entry(city)], site);
  const user = await server.session();
  for (const [reason, make] of Object.entries(answers)) {
    answer = make;
    const res = await user.post('/fetch', JSON.stringify({ institution: city }));
    assert.deepEqual([res.status, res.data()], [200, { status: 'page', page: entry(city).page, reason }]);
  }
  assert.ok(site.asked.every(address => address === entry(city).file));

  const wait = deferred();
  answer = async () => {
    await wait.promise;
    return new Response(mark(), { headers: { 'content-type': 'image/png' } });
  };
  const slow = user.post('/fetch', JSON.stringify({ institution: city }));
  await until(() => site.asked.length === 6);
  for (let i = 0; i < 8; i++) await server.session();
  wait.resolve();
  assert.deepEqual(code(await slow), [403, 'bad-code']);
});

test('L6 L11 documents never ask the network, and one document can leave the mark out', async t => {
  t.mock.method(globalThis, 'fetch', () => assert.fail('network was used'));
  const engine = writer(lines(), (part, send) => send(JSON.stringify({ t: 'done', portion: part.portion, read: part.places.length }) + '\n'));
  const server = await serverWith(t, [entry(city)], office(() => assert.fail('network was used')), { engine });
  await save(server.env);
  const { auth } = await server.session();
  const run = async data => {
    const res = await call(server.app.handler, '/api/docs', {
      method: 'POST', headers: auth, body: JSON.stringify({ request: '안내문', type: 'letter', institution: city, ...data }),
    });
    if (res.status !== 202) return res;
    const base = '/api/docs/' + res.data().id + '/document.hwpx';
    let file;
    for (let i = 0; i < 500; i++) {
      file = await call(server.app.handler, base, { headers: auth });
      if (file.status === 200) return file;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    return file;
  };
  const marked = await run({});
  const plain = await run({ logo: false });
  assert.deepEqual([marked.status, plain.status], [200, 200]);
  const { readZip } = await import('../../skills/ultra-ai-doc-maker/lib/adapters/zip.mjs');
  const pictures = file => [...readZip(new Uint8Array(file.bytes())).keys()].filter(name => name.startsWith('BinData/'));
  assert.deepEqual([pictures(marked).length, pictures(plain).length], [1, 0]);
  assert.deepEqual(code(await run({ logo: 'no' })), [400, 'usage']);
  assert.equal(server.site.asked.length, 0);
});
