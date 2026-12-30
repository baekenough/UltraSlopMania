// Adapted from UltraAISlide tests/server/http.test.mjs and run-guard.test.mjs.
import test from 'node:test';
import { verdicts } from './stubs/engine.mjs';
import { pageClient } from './page.mjs';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { copyFile, mkdir, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import {
  setup, page, call, model, draft, secret, documentBytes, until, para, ndjson, fixed, fix, envFor, temp,
} from './helpers.mjs';

test('A15 all API methods authenticate before parsing or disclosing content', async t => {
  const prior = await setup(t);
  const old = await prior.session();
  const { app, get, post, token, auth, session, start } = await setup(t);
  const browser = await session();
  const id = await start();
  const base = '/api/docs/' + id + '/';
  assert.equal((await post(base + 'lines?final=1', model)).status, 200);
  const routes = [
    ...['events', 'institutions', 'forms'].map(name => ['GET', '/api/' + name]),
    ...['link', 'docs', 'shutdown', 'forms/own', 'forms/F0001/analyse', 'forms/F0001/confirm']
      .map(name => ['POST', '/api/' + name]),
    ['GET', '/api/forms/F0088/original.hwpx'],
    ...['cancel', 'edit/skip', 'edits', 'confirm', 'lines', 'answer'].map(name => ['POST', base + name]),
    ...['document.hwpx', 'document.docx', 'content.json', 'model.ndjson', 'preview.hwpx', 'prose?portion=1']
      .map(name => ['GET', base + name]),
  ];
  const wrong = [{}, old, prior.auth, { 'x-uadm-token': secret() }, { ...page, 'x-uadm-session': secret() },
    { ...browser, 'sec-fetch-site': undefined }, { ...browser, 'sec-fetch-site': 'none' }, { cookie: 'fake' }];
  for (const [method, route] of routes) {
    for (const headers of wrong) {
      const response = await call(app.handler, route, { headers, method });
      assert.equal(response.status, 403, route);
      assert.equal(response.data().error.code, 'bad-code');
      assert.ok(!response.text().includes(token) && !response.text().includes('도서관'));
    }
    if (method === 'POST') assert.equal((await post(route, '', { ...browser, origin: undefined })).status, 403);
  }
  for (const path of ['/api/shutdown', '/api/link', base + 'edits', base + 'confirm', base + 'lines']) {
    assert.equal((await post(path, '', browser)).status, 403);
  }
  assert.equal((await get(base + 'prose?portion=1', browser)).status, 403);
  assert.equal((await post('/api/docs', '{"host":true}', browser)).status, 403);
  assert.equal((await post('/api/docs', '{"request":"작성"}', browser)).data().error.code, 'host-mode');
  const health = (await get('/api/health', {})).data();
  assert.deepEqual(Object.keys(health).sort(), ['app', 'instanceId', 'version']);
  assert.equal(health.app, 'ultra-ai-doc-maker');
  for (const headers of [{ host: 'localhost:4221' }, { host: 'other.test:4220' },
    { origin: 'http://localhost:4220' }, { origin: 'null' }, { origin: 'https://127.0.0.1:4220' }]) {
    assert.equal((await get('/', headers)).status, 403);
  }
  for (const site of ['cross-site', 'same-site', '', 'none', 'same-origin, none']) {
    assert.equal((await get('/api/health', { ...auth, 'sec-fetch-site': site })).status, 403);
  }
  for (const path of ['/api/events', '/api/forms?q=가온시', '/api/institutions?q=가온시', base + 'model.ndjson']) {
    assert.equal((await get(path, browser)).status, 200);
  }
  assert.ok((await get('/api/institutions?q=', browser)).data().length <= 20);
});

test('A15 the public shell, core modules, font and the two runtime assets are allow-listed', async t => {
  // The shared test runtime links packages. Serve regular files as in a local installation.
  const dir = await temp(t);
  const env = envFor(dir);
  const core = 'node_modules/@rhwp/core';
  await mkdir(join(dir, core), { recursive: true });
  for (const name of ['rhwp.js', 'rhwp_bg.wasm']) {
    await copyFile(join(env.UADM_RUNTIME_DIR, core, name), join(dir, core, name));
  }
  const server = await setup(t, { env: { ...env, UADM_RUNTIME_DIR: dir } });
  const { get, token } = server;
  const browser = await pageClient(server);
  assert.ok((await browser.wasm()).byteLength > 0);
  const shell = await get('/', { host: 'localhost:4220', origin: 'http://localhost:4220' });
  assert.equal(shell.status, 200);
  assert.ok(!shell.text().includes(token));
  assert.equal(shell.headers['cache-control'], 'no-store');
  assert.equal(shell.headers['x-content-type-options'], 'nosniff');
  assert.equal(shell.headers['referrer-policy'], 'no-referrer');
  assert.equal(shell.headers['access-control-allow-origin'], undefined);
  assert.match(shell.headers['content-security-policy'], /script-src 'self' 'wasm-unsafe-eval'/);
  assert.match(shell.headers['content-security-policy'], /img-src 'self' data: blob:/);
  assert.match(shell.headers['content-security-policy'], /frame-ancestors 'none'/);
  for (const path of ['/ui/index.html', '/ui/app.mjs', '/ui/proposal.mjs', '/ui/fonts/PretendardVariable.woff2',
    '/lib/core/text.mjs', '/lib/adapters/rhwp.mjs', '/deps/rhwp.js', '/deps/rhwp_bg.wasm']) {
    assert.equal((await get(path, {})).status, 200, path);
  }
  for (const path of ['/ui/../index.html', '/ui/%2e%2e/index.html', '/ui\\index.html', '//ui/index.html',
    '/lib/server/http.mjs', '/lib/adapters/kordoc.mjs', '/deps/package.json', '/open?c=unused', '/data/rules.json']) {
    assert.equal((await get(path, {})).status, 404);
  }
});

test('A15 codes are single-use, expire, rotate and count only eligible guesses', async t => {
  const { app, timer, login, get, session, post } = await setup(t);
  const first = app.issueLink();
  assert.ok(/^[A-HJ-NP-Z2-9]{8}$/.test(first.code));
  assert.ok(first.link === 'http://127.0.0.1:4220/#c=' + first.code);
  for (const change of [{ origin: undefined }, { origin: 'http://other.test' }, { 'sec-fetch-site': 'cross-site' },
    { 'sec-fetch-site': undefined }, { 'content-type': 'text/plain' }]) {
    for (let i = 0; i < 5; i++) assert.equal((await login('wrong', { ...page, ...change })).status, 403);
  }
  for (let i = 0; i < 4; i++) assert.equal((await login('wrong')).status, 403);
  const good = await login(first.code);
  assert.equal(good.status, 200);
  assert.equal(Buffer.from(good.data().session, 'base64url').length, 32);
  assert.equal((await login(first.code)).status, 403);
  const expired = app.issueLink();
  timer.tick(600000);
  assert.equal((await login(expired.code)).status, 403);
  const old = app.issueLink();
  const fresh = (await post('/api/link')).data();
  assert.equal((await login(old.code)).status, 403);
  assert.equal((await login(fresh.code)).status, 200);
  const guessed = app.issueLink();
  for (let i = 0; i < 5; i++) assert.equal((await login('wrong')).status, 403);
  assert.equal((await login(guessed.code)).status, 403);
  const oldest = await session();
  const events = await get('/api/events', oldest);
  for (let i = 0; i < 7; i++) await session();
  assert.equal((await get('/api/forms', oldest)).status, 200);
  const newest = await session();
  assert.ok(events.ended);
  assert.equal((await get('/api/forms', oldest)).status, 403);
  assert.equal((await get('/api/forms', newest)).status, 200);
});

test('A15 input limits and timeout apply before EOF, own forms require authentication first', async t => {
  const { post, timer, session } = await setup(t);
  const body = new PassThrough();
  assert.equal((await post('/api/forms/own', body, {})).status, 403);
  assert.equal(body.listenerCount('data'), 0);
  const headers = { ...await session(), 'content-length': String(20 * 1024 * 1024 + 1) };
  assert.equal((await post('/api/forms/own', body, headers)).status, 413);
  const large = post('/api/docs', body);
  body.write(Buffer.alloc(262145));
  assert.equal((await large).status, 413);
  body.end();
  const stream = new PassThrough();
  const delayed = post('/api/docs', stream);
  timer.tick(10000);
  assert.equal((await delayed).status, 408);
  stream.end();
});

test('A15 own form bytes, server-held proposal, session binding and hash confirmation', async t => {
  const { session, post, env } = await setup(t);
  const browser = await session();
  const headers = { ...browser, 'content-type': 'application/octet-stream', 'x-uadm-name': encodeURIComponent('가온시.hwpx') };
  const bytes = await documentBytes();
  for (const name of [undefined, '../user.hwpx', '%2Ftmp%2Fuser.hwpx', '%zz', 'file.docx']) {
    const response = await post('/api/forms/own', bytes, { ...headers, 'x-uadm-name': name });
    assert.equal(response.status, 400);
  }
  const res = await post('/api/forms/own', bytes, headers);
  assert.equal(res.status, 200, res.status === 200 ? '' : res.text());
  const { id, sha256, fields, map } = res.data();
  assert.match(id, /^own-[a-f0-9]{12}$/);
  assert.ok(Array.isArray(fields));
  assert.equal(map, undefined);
  const path = '/api/forms/' + id;
  assert.equal((await post(path + '/analyse', '{}', browser)).status, 200);
  const confirm = path + '/confirm';
  const body = JSON.stringify({ sha256, map: { form: 'F9999' } });
  assert.equal((await post(confirm, body, await session())).status, 409);
  assert.equal((await post(confirm, '{"sha256":"bad"}', browser)).status, 409);
  assert.ok(!(await readdir(env.UADM_DATA_DIR)).includes('.maps'));
  const approved = await post(confirm, body, browser);
  assert.equal(approved.status, 204, approved.text());
  assert.equal((await post(confirm, body, browser)).status, 409);
  const saved = JSON.parse(await readFile(join(env.UADM_DATA_DIR, '.maps', id + '.json')));
  assert.equal(saved.form, id);
  assert.equal(saved.sha256, sha256);
});

test('A15 stream order, replay, preview revisions, stalls and connection limit', async t => {
  const { app, auth, post, get, start, timer, token } = await setup(t);
  const stream = await get('/api/events');
  const stalled = await call(app.handler, '/api/events', { headers: auth, slow: true });
  const id = await start();
  const base = '/api/docs/' + id + '/';
  assert.equal((await post('/api/docs', '{"host":true}')).data().error.code, 'busy');
  for (const file of ['model.ndjson', 'document.hwpx', 'document.docx']) {
    assert.equal((await get(base + file)).data().error.code, 'not-ready');
  }
  assert.equal((await post(base + 'edits', fix)).data().error.code, 'not-ready');
  await post(base + 'lines', draft);
  timer.tick(0);
  await until(() => stream.events().some(event => event.type === 'preview'));
  assert.equal((await get(base + 'preview.hwpx')).status, 200);
  await post(base + 'lines', ndjson(para(fixed, 'b2')));
  timer.tick(299);
  assert.equal(stream.events().filter(event => event.type === 'preview').length, 1);
  timer.tick(1);
  await until(() => stream.events().filter(event => event.type === 'preview').length === 2);
  const final = await post(base + 'lines?final=1');
  assert.equal(final.status, 200);
  const events = stream.events();
  assert.deepEqual(events.slice(0, 2).map(e => e.type), ['hello', 'doc.start']);
  assert.deepEqual(events.slice(-3).map(e => e.type), ['preview', 'checks', 'doc.done']);
  assert.ok(!stream.text().includes(token));
  assert.equal(events.at(-1).data.final, false);
  const newest = events.at(-1).data.rev;
  const content = await get(base + 'content.json');
  assert.equal(content.headers['x-uadm-rev'], String(newest));
  assert.ok(!content.text().includes('초안'));
  for (const file of ['document.hwpx', 'document.docx', 'model.ndjson']) {
    const reply = await get(base + file);
    assert.equal(reply.headers['x-uadm-rev'], String(newest));
    assert.ok(decodeURIComponent(reply.headers['content-disposition']).includes('-초안.'));
  }
  const replay = (await get('/api/events')).events();
  assert.equal(replay.filter(e => e.type === 'preview').length, 1);
  assert.equal(replay[0].data.doc.status, 'done');
  const reconnect = last => get('/api/events', { ...auth, 'last-event-id': last });
  assert.deepEqual((await reconnect(replay.at(-3).id)).events().slice(1), replay.slice(-2));
  assert.deepEqual((await reconnect(id + ':9999')).events(), replay);
  for (let i = 0; i < 11; i++) assert.equal((await get('/api/events')).status, 200);
  assert.equal((await get('/api/events')).status, 429);
  timer.tick(3000);
  assert.ok(stalled.ended);
  timer.tick(12000);
  assert.match(stream.text(), /: ping/);
  assert.equal((await get('/api/events')).status, 200);
});

test('A15 a delayed body cannot change a different document, generation or revoked session', async t => {
  const { get, post, start, session } = await setup(t);
  const id = await start();
  const base = '/api/docs/' + id + '/';
  await post(base + 'lines?final=1', model);
  const late = ['lines?final=1', 'edits', 'cancel', '/api/shutdown', '/api/docs'].map(path => {
    const body = new PassThrough();
    const response = post(path.startsWith('/') ? path : base + path, body);
    body.write(' ');
    return { response, body };
  });
  await post(base + 'lines?final=1', ndjson(para(fixed)));
  late[0].body.end();
  assert.equal((await late.shift().response).status, 409);
  const next = await start();
  for (const { response, body } of late) {
    body.end();
    assert.equal((await response).data().error.code, 'doc-mismatch');
  }
  const stream = new PassThrough();
  const pending = post('/api/docs/' + next + '/cancel', stream, await session());
  for (let i = 0; i < 8; i++) await session();
  stream.end();
  assert.equal((await pending).status, 403);
  assert.equal((await get('/api/events')).events()[0].data.doc.status, 'writing');
});

test('A15 a page can use its confirmed own form without exposing the filename or request to the event stream', async t => {
  let received;
  const engine = {
    name: 'mock',
    async write(input, accept) {
      received = input;
      accept(ndjson({ t: 'doc', type: 'form', title: '가온시 문서', institution: '가온시', form: input.form.id }, { t: 'end' }));
    },
    async stop() {},
  };
  const { post, get, session } = await setup(t, { engine });
  const browser = await session();
  const events = await get('/api/events', browser);
  const headers = { ...browser, 'x-uadm-name': encodeURIComponent('비공개파일명.hwpx'), 'content-type': 'application/octet-stream' };
  const response = await post('/api/forms/own', await documentBytes(), headers);
  const { id, sha256 } = response.data();
  const request = JSON.stringify({ request: '비공개 요청 문장', form: id, type: 'form', institution: '가온시' });
  assert.equal((await post('/api/docs', request, browser)).data().error.code, 'map-missing');
  assert.equal((await post('/api/forms/' + id + '/confirm', JSON.stringify({ sha256 }), browser)).status, 204);
  const started = await post('/api/docs', request, browser);
  assert.equal(started.status, 202);
  await until(() => events.events().some(event => event.type === 'doc.done'));
  assert.equal(received.form.id, id);
  assert.equal(received.map.sha256, sha256);
  assert.doesNotMatch(JSON.stringify(received.form), /비공개파일명/);
  assert.doesNotMatch(events.text(), /비공개파일명|비공개 요청 문장/);
});

test('A15 host corrections cannot start a new editing pass with an empty final request', async t => {
  const { start, post, get } = await setup(t);
  const path = '/api/docs/' + await start() + '/';
  await post(path + 'lines?final=1', model);
  const waiting = await post(path + 'edits', fix);
  assert.equal(waiting.status, 409);
  assert.equal((await post(path + 'confirm', verdicts(waiting.data().reviews))).status, 200);
  const before = await get(path + 'document.hwpx');
  await post(path + 'lines?final=1');
  assert.equal((await post(path + 'edits', fix)).data().error.code, 'edit-done');
  const after = await get(path + 'document.hwpx');
  assert.equal(before.headers['x-uadm-rev'], after.headers['x-uadm-rev']);
  assert.equal((await post(path + 'edit/skip')).status, 202);
});

test('A15 not-set-up is explicit, engine activation repeats hello, and malformed IDs cannot reach the store', async t => {
  const { app, post, get } = await setup(t, { ready: false });
  const stream = await get('/api/events');
  assert.equal(stream.events()[0].data.ready, false);
  assert.equal((await post('/api/docs', '{"host":true}')).data().error.code, 'not-set-up');
  app.activate({ engine: null });
  assert.equal(stream.events()[1].data.ready, true);
  for (const path of ['/api/forms/own-ABC/analyse', '/api/forms/F123/confirm', '/api/docs/ABCDEFGH/lines',
    '/api/docs/abcdefg/edits', '/api/docs/../lines']) {
    assert.equal((await post(path)).status, 404);
  }
});
