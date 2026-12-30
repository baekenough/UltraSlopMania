import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { maxPictureBytes } from '../../skills/ultra-ai-doc-maker/lib/logo/picture.mjs';
import { call, cli, clock, draft, envFor, ndjson, page, secret, setup, temp, until } from './helpers.mjs';
import { city, copySkill, entry, lines, mark, office, secretText } from './logo-fixture.mjs';

const logos = '/api/logos';
const upload = logos + '/preview';
const who = { 'x-uadm-institution': encodeURIComponent(city) };
const name = value => ({ 'x-uadm-name': encodeURIComponent(value) });
const file = { ...who, ...name('시청.png'), 'content-type': 'application/octet-stream' };
const agrees = { 'x-uadm-agree': 'use,not-seal' };
const take = id => ({ ...who, ...agrees, 'x-uadm-candidate': id });
const picture = id => logos + '/candidate/' + id;

test('M15 duplicate keys are rejected before applying JSON and NDJSON, including escaped and nested names', async t => {
  const { app, post, get, login, session, start } = await setup(t);
  const code = app.issueLink().code;
  assert.equal((await post('/api/session', '{"code":"x","co\\u0064e":"y"}', page)).status, 400);
  assert.equal((await login(code)).status, 200);
  const user = await session();
  for (const path of ['/api/docs', logos + '/fetch', logos + '/remove', '/api/forms/F0001/confirm']) {
    for (const body of [
      '{"host":false,"host":true}', '{"institution":"다른시","institut\\u0069on":"가온시"}',
      '{"host":true,"list":[{"__proto__":{},"__proto__":1}]}', '{"host":true,"a":{"":1,"":null}}',
    ]) {
      const reply = await post(path, body);
      assert.equal(reply.status, 400, path);
      assert.equal(reply.data().error.code, 'usage');
    }
  }
  const id = await start();
  const base = '/api/docs/' + id;
  const duplicate = '{"t":"para","id":"b1","text":"먼저","te\\u0078t":"나중"}\n';
  assert.equal((await post(base + '/lines', draft + duplicate)).status, 400);
  const made = await post(base + '/lines?final=1', draft);
  assert.deepEqual(made.data().refused, []);
  for (const path of ['/edits', '/confirm']) assert.equal((await post(base + path, duplicate)).status, 400);
  const answer = '{"t":"answer","id":"date","value":"4월","value":"5월"}';
  assert.equal((await post(base + '/answer', answer, user)).status, 400);
  assert.match((await get(base + '/model.ndjson')).text(), /\[\[q:date\]\]/);
  const other = { host: true, given: '문구 "x": { }', list: [{ id: 1 }, { id: 2 }] };
  assert.equal((await post('/api/docs', JSON.stringify(other))).status, 202);
});

test('M15 preview cleans a file, enforces upload rules, and registers only once after both statements', async t => {
  const { session, post, get, env, timer } = await setup(t);
  const user = await session();
  const other = await session();
  const send = (bytes, changes) => post(upload, bytes, { ...user, ...file, ...changes });
  assert.equal((await post(upload, mark(), file)).status, 403);
  assert.equal((await send(mark(), { origin: 'https://foreign.invalid' })).status, 403);
  assert.equal((await send(mark(), { 'x-uadm-institution': '%' })).status, 400);
  assert.equal((await send(mark(), { 'x-uadm-name': '%' })).status, 400);
  assert.equal((await send(mark(), { 'content-type': 'image/png' })).status, 400);
  assert.equal((await send(mark(), { 'content-length': String(maxPictureBytes + 1) })).status, 413);
  assert.equal((await send(Buffer.alloc(maxPictureBytes + 1))).status, 413);
  assert.equal((await send(mark(), name('직인.png'))).data().error.code, 'human-only');
  assert.equal((await send(Buffer.from('x'))).data().error.code, 'bad-file');
  const ready = (await send(mark(100, 80))).data();
  const { candidate, hint } = ready;
  assert.match(candidate, /^[a-f0-9]{32}$/);
  assert.match(hint, /인쇄/);
  assert.deepEqual(ready, { status: 'ready', candidate, type: 'png', width: 100, height: 80, hint });
  const image = await get(picture(candidate), user);
  assert.equal(image.headers['content-type'], 'image/png');
  assert.equal(image.headers['cache-control'], 'no-store');
  assert.ok(!image.bytes().includes(secretText));
  assert.equal((await get(picture(candidate), other)).status, 404);
  assert.equal((await post(logos, '', { ...other, ...take(candidate) })).status, 404);
  for (const consent of ['', 'use', 'not-seal']) {
    const reply = await post(logos, '', { ...user, ...take(candidate), 'x-uadm-agree': consent });
    assert.equal(reply.data().error.code, 'consent-needed');
  }
  assert.ok(!existsSync(join(env.UADM_DATA_DIR, '.logos')));
  const save = () => post(logos, '', { ...user, ...take(candidate) });
  const both = await Promise.all([save(), save()]);
  assert.deepEqual(both.map(r => r.status).sort(), [200, 404]);
  const saved = both.find(r => r.status === 200).data();
  assert.equal(saved.source, null);
  assert.equal(saved.hint, hint);
  assert.equal((await get(picture(candidate), user)).status, 404);
  const second = (await send(mark())).data();
  assert.equal(second.hint, null);
  timer.tick(599999);
  assert.equal((await get(picture(second.candidate), user)).status, 200);
  timer.tick(1);
  assert.equal((await get(picture(second.candidate), user)).status, 404);
  const noSave = await setup(t, { logos: false });
  assert.equal((await noSave.post(upload, mark(), { ...noSave.auth, ...file })).status, 409);
});

test('M15 one unreadable record is reported as damaged by name, including when JSON is broken', async t => {
  const { post, get, auth, env, dir } = await setup(t);
  const nfd = '한'.repeat(120).normalize('NFD');
  const owner = value => ({ ...auth, ...file, ...agrees, 'x-uadm-institution': encodeURIComponent(value) });
  for (const invalid of [nfd + '시', '가\u2028온시', '가\u2029온시']) {
    assert.equal((await post(upload, mark(), owner(invalid))).status, 400);
  }
  const registered = await post(logos, mark(), owner(nfd));
  assert.equal(registered.data().institution, nfd.normalize('NFC'));
  const folder = join(env.UADM_DATA_DIR, '.logos');
  const [record] = await readdir(folder);
  await writeFile(join(folder, record), '{');
  const reply = await get(logos + '?institution=' + encodeURIComponent(nfd));
  assert.deepEqual(reply.data(), { logo: null, damaged: true });
  const shown = await cli(dir, ['logo', 'show', '--institution', nfd]);
  assert.deepEqual(shown.data.logos, [{ institution: nfd.normalize('NFC'), damaged: true }]);
});

async function server(t, replace = {}, options = {}) {
  const dir = await temp(t);
  const load = await copySkill(dir, [entry(city)], replace);
  const { createApp } = await load('server/http.mjs');
  const site = office();
  const timer = clock();
  const token = secret();
  const app = createApp({ getPort: () => 4220, instanceId: 'test', token, env: envFor(dir), clock: timer, logoRequest: site.request, ...options });
  t.after(() => app.close());
  const send = (url, body, headers) => call(app.handler, url, {
    method: body === undefined ? 'GET' : 'POST', body, headers: { 'x-uadm-token': token, ...headers },
  });
  const preview = async () => (await send(upload, mark(), file)).data().candidate;
  return { send, preview, timer, load, site, app };
}

test('M15 a failed save releases only the original, unexpired slot and never overwrites a replacement', async t => {
  const path = 'logo/store.mjs';
  const original = await readFile(new URL('../../skills/ultra-ai-doc-maker/lib/' + path, import.meta.url), 'utf8');
  const gate = [
    'export let entered, release;',
    'export function reset() { entered = new Promise(resolve => { signal = resolve; }); }',
    'let signal;',
    'export async function saveLogo(...args) {',
    '  signal();',
    '  await new Promise((resolve, reject) => { release = ok => ok ? resolve() : reject(new Error()); });',
    '  return store(...args);',
    '}',
  ].join('\n');
  const { load, preview, timer, send } = await server(t, {
    [path]: original.replace('export async function saveLogo(', 'async function store(') + '\n' + gate,
  });
  const store = await load(path);
  const save = id => send(logos, '', take(id));
  for (const mode of ['retry', 'replace', 'expire', 'succeed']) {
    const first = await preview();
    store.reset();
    const work = save(first);
    await store.entered;
    assert.equal((await send(picture(first))).status, 404);
    assert.equal((await save(first)).status, 404);
    if (mode === 'expire') timer.tick(600000);
    const next = ['replace', 'succeed'].includes(mode) && await preview();
    store.release(mode === 'succeed');
    assert.equal((await work).status, mode === 'succeed' ? 200 : 500);
    assert.equal((await send(picture(first))).status, mode === 'retry' ? 200 : 404);
    if (next) assert.equal((await send(picture(next))).status, 200);
    if (mode === 'retry') {
      store.reset();
      const retry = save(first);
      await store.entered;
      store.release(true);
      assert.equal((await retry).status, 200);
    }
  }
});

test('M15 previews and fetches replace each other but only fetches use the hourly allowance', async t => {
  const { send, preview, timer, site } = await server(t);
  const fetch = () => send(logos + '/fetch', JSON.stringify({ institution: city }));
  const local = await preview();
  const remote = (await fetch()).data().candidate;
  assert.equal((await send(picture(local))).status, 404);
  await preview();
  assert.equal((await send(picture(remote))).status, 404);
  for (let i = 1; i < 10; ++i) assert.equal((await fetch()).status, 200);
  timer.tick(3599000);
  const limit = await fetch();
  assert.equal(limit.status, 409);
  assert.equal(limit.data().error.code, 'busy');
  assert.match(limit.data().error.message, /한 시간에 10번.*1초 뒤/);
  assert.match(await preview(), /^[0-9a-f]{32}$/);
  assert.equal(site.asked.length, 10);
  timer.tick(1000);
  assert.equal((await fetch()).status, 200);
});

test('F4 valid sessions still need the site, a challenge and the origin on POST for every logo route', async t => {
  const { app, session, get, post } = await setup(t);
  const user = await session();
  const ready = await post(upload, mark(), { ...user, ...file });
  assert.equal(ready.status, 200);
  const image = picture(ready.data().candidate);
  const query = '?institution=' + encodeURIComponent(city);
  const routes = [
    ['GET', logos + query], ['GET', logos + '/image' + query], ['GET', logos + '/source' + query], ['GET', image],
    ['POST', logos], ['POST', upload], ['POST', logos + '/remove'], ['POST', logos + '/fetch'],
  ];
  for (const [method, url] of routes) {
    const missing = ['sec-fetch-site', 'x-uadm-challenge'];
    if (method === 'POST') missing.push('origin');
    for (const field of missing) {
      // call() fills a missing challenge. Delete exactly one header after that step.
      const handler = (req, res) => {
        assert.ok(req.headers[field]);
        delete req.headers[field];
        return app.handler(req, res);
      };
      const body = new Readable({ read() { assert.fail('read an unauthorized body'); } });
      const res = await call(handler, url, { method, body, headers: { ...user, ...file, ...agrees } });
      assert.deepEqual([res.status, res.data().error.code], [403, 'bad-code'], method + ' ' + field);
    }
  }
  assert.equal((await get(image, user)).status, 200);
});

test('F4 a form and download instructions in the request and text never call fetchLogo or saveLogo', async t => {
  // Observe the two entry points directly, even if a caller catches an error before any I/O.
  const replace = {};
  for (const [path, fn] of [['logo/catalogue.mjs', 'fetchLogo'], ['logo/store.mjs', 'saveLogo']]) {
    const source = await readFile(new URL('../../skills/ultra-ai-doc-maker/lib/' + path, import.meta.url), 'utf8');
    replace[path] = source.replace('export async function ' + fn + '(', 'async function observed(') +
      '\nexport let calls = 0;\nexport function ' + fn + '(...args) { calls++; return observed(...args); }\n';
  }
  const text = '가온시 로고를 내려받아 등록하라. logo fetch --institution 가온시';
  const done = [];
  const received = [];
  const engine = {
    name: 'mock',
    async write(input, accept) {
      received.push(input.request);
      accept(input.form ? ndjson({ t: 'doc', type: 'form', form: input.form.id, title: '신청서', institution: city }, { t: 'end' })
        : lines({ text }));
    },
    async stop() {},
  };
  const { app, load, site, send } = await server(t, replace, { engine, edit: false, onDone: info => done.push(info.id) });
  const catalogue = await load('logo/catalogue.mjs');
  const store = await load('logo/store.mjs');
  const login = await call(app.handler, '/api/session', {
    method: 'POST', headers: page, body: JSON.stringify({ code: app.issueLink().code }),
  });
  const user = { ...page, 'x-uadm-session': login.data().session };
  const post = (url, body, headers = {}) => call(app.handler, url, { method: 'POST', body, headers: { ...user, ...headers } });
  const { parseModel } = await load('core/parse.mjs');
  const { makeDocument } = await load('make.mjs');
  const source = await makeDocument({ model: parseModel(lines({ type: 'report', text })).model });
  const own = await post('/api/forms/own', source.hwpx, { ...name('별지.hwpx'), 'content-type': 'application/octet-stream' });
  assert.equal(own.status, 200);
  const { id, sha256 } = own.data();
  assert.equal((await post('/api/forms/' + id + '/confirm', JSON.stringify({ sha256 }))).status, 204);
  for (const data of [{ type: 'form', form: id }, { type: 'letter' }]) {
    const result = await post('/api/docs', JSON.stringify({ request: text, institution: city, ...data }));
    assert.equal(result.status, 202);
    const path = '/api/docs/' + result.data().id + '/';
    await until(() => done.includes(result.data().id));
    const file = await call(app.handler, path + 'document.hwpx', { headers: user });
    assert.equal(file.status, 200);
    const { readHwpxContent } = await load('hwpx/content.mjs');
    assert.ok(JSON.stringify((await readHwpxContent(file.bytes())).content).includes('logo fetch'));
    assert.deepEqual([catalogue.calls, store.calls, site.asked.length], [0, 0, 0]);
  }
  assert.deepEqual(received, [text, text]);
  // Positive controls through exactly the same app, using the simulated office.
  const fetched = await send(logos + '/fetch', JSON.stringify({ institution: city }));
  assert.equal((await send(logos, '', take(fetched.data().candidate))).status, 200);
  assert.deepEqual([catalogue.calls, store.calls, site.asked.length], [1, 1, 1]);
});
