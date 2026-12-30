import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { main } from '../../skills/ultra-ai-doc-maker/lib/server/cli.mjs';
import { listen } from '../../skills/ultra-ai-doc-maker/lib/server/listen.mjs';
import { readStates, removeState, writeState } from '../../skills/ultra-ai-doc-maker/lib/server/state.mjs';
import { connect } from '../../skills/ultra-ai-doc-maker/lib/server/push-client.mjs';
import { createApi } from '../../skills/ultra-ai-doc-maker/ui/api.mjs';
import { pageClient } from './page.mjs';
import {
  call, clock, documentBytes, draft, envFor, fakeLoopback, io, page, secret, setup, temp, transport, until,
} from './helpers.mjs';

const nonce = () => randomBytes(32).toString('hex');
const hosts = ['127.0.0.1', '::1'];
const discovery = token => ({
  port: 4220, url: 'http://127.0.0.1:4220/', startedAt: 1, pid: process.pid, instanceId: 'test', token,
});

test('SEC-04b discovery rejects linked ancestors on read, deletion and creation without creating missing folders', async t => {
  const dir = await temp(t);
  const env = envFor(dir);
  await readStates(env);
  await removeState('test', env);
  assert.ok(!existsSync(env.UADM_STATE_DIR));
  const base = join(dir, 'real');
  await mkdir(base, { mode: 0o700 });
  const real = { ...env, UADM_STATE_DIR: join(base, 'private') };
  const link = join(dir, 'alias');
  await symlink(base, link);
  const via = { ...env, UADM_STATE_DIR: join(link, 'private') };
  const record = discovery(secret());
  await writeState(record, real);
  const count = (await readStates(via)).length;
  await removeState(record.instanceId, via);
  assert.deepEqual([count, (await readStates(real)).length], [0, 1]);
  await assert.rejects(writeState({ ...record, instanceId: 'second' }, via), { code: 'denied' });
  await removeState(record.instanceId, real);
  assert.equal((await readStates(real)).length, 0);
});

function listeners({ error, observe = () => {}, mutate } = {}) {
  const calls = [];
  const closed = [];
  const checked = [];
  const active = new Map();
  function createServer(handler) {
    const server = new EventEmitter();
    let key;
    server.listen = (port, host, done) => {
      key = host + '/' + port;
      calls.push(key);
      const code = error?.(port, host);
      if (code) return server.emit('error', Object.assign(new Error(), { code }));
      active.set(key, handler);
      done();
    };
    server.close = done => {
      if (active.delete(key)) closed.push(key);
      observe('close');
      done();
    };
    return server;
  }
  function loopbackRequest(options, accept) {
    const { hostname, port } = options;
    const key = hostname + '/' + port;
    checked.push(key);
    observe('probe');
    return fakeLoopback(options, response => {
      mutate?.(response, port, hostname);
      accept(response);
    }, active.get(key) ?? active.get((hostname === '::1' ? '::' : '0.0.0.0') + '/' + port));
  }
  return { createServer, loopbackRequest, calls, closed, checked, active };
}

const attempt = (testIO, port = 4220) => listen({ handler() {}, port, ...testIO });
const close = server => new Promise(resolve => server.close(resolve));

test('6.3 keep a shared port when both specific addresses take precedence over the wildcards', async () => {
  const fake = listeners();
  const other = () => assert.fail('Unexpected connection to a wildcard listener');
  fake.active.set('0.0.0.0/4220', other);
  fake.active.set('::/4220', other);
  const result = await attempt(fake);
  assert.equal(result.port, 4220);
  assert.deepEqual(fake.checked, ['127.0.0.1/4220', '::1/4220']);
  await close(result.server);
  assert.deepEqual([...fake.active.keys()], ['0.0.0.0/4220', '::/4220']);
});

test('SEC-10 an occupied IPv6 endpoint releases the IPv4 candidate and retries the pair', async () => {
  const fake = listeners({ error: (p, h) => p === 4220 && h === '::1' ? 'EADDRINUSE' : null });
  const result = await attempt(fake);
  assert.equal(result.port, 4221);
  assert.deepEqual(fake.closed, ['127.0.0.1/4220']);
  assert.deepEqual(fake.checked, ['127.0.0.1/4221', '::1/4221']);
  await close(result.server);
  assert.equal(fake.active.size, 0);
});

test('SEC-10 reject a wrong listener proof on either address, including an unexpected source port', async () => {
  for (const target of hosts) {
    for (const field of ['proof', 'localPort']) {
      const fake = listeners({
        mutate(response, port, host) {
          if (port !== 4220 || host !== target) return;
          if (field === 'proof') response.headers['x-uadm-proof'] = nonce();
          else response.socket.localPort = 51001;
        },
      });
      const result = await attempt(fake);
      assert.equal(result.port, 4221);
      assert.equal(fake.closed.length, 2);
      assert.deepEqual(fake.checked.slice(-2), ['127.0.0.1/4221', '::1/4221']);
      await close(result.server);
      assert.equal(fake.active.size, 0);
    }
  }
});

test('SEC-10 only absent IPv6 loopback permits a single listener, permission errors and exhaustion fail closed', async () => {
  for (const code of ['EADDRNOTAVAIL', 'EAFNOSUPPORT', 'EPERM', 'EACCES', 'EADDRINUSE']) {
    const fake = listeners({ error: (_p, h) => h === '::1' && code });
    if (['EADDRNOTAVAIL', 'EAFNOSUPPORT'].includes(code)) {
      const result = await attempt(fake);
      assert.equal(result.port, 4220);
      assert.deepEqual(fake.checked, ['127.0.0.1/4220']);
      await close(result.server);
    } else {
      await assert.rejects(attempt(fake, 65535), { code: code === 'EADDRINUSE' ? 'busy' : 'denied' });
    }
    assert.equal(fake.active.size, 0);
  }
});

test('SEC-10 publish after both proofs, use an IPv4 link, then remove state before closing both listeners', async t => {
  const context = io(await temp(t));
  context.clock = clock();
  const events = [];
  const state = context.env.UADM_STATE_DIR;
  const fake = listeners({
    observe(event) {
      events.push([event, existsSync(state) ? readdirSync(state).length : 0]);
    },
  });
  const task = main(['serve', '--no-save', '--json'], Object.assign(context, fake));
  await until(() => context.stdout.text.length);
  const ready = JSON.parse(context.stdout.text);
  const count = (await readStates(context.env)).length;
  context.clock.tick(60 * 60000);
  assert.equal(await task, 0);
  assert.ok(ready.link?.startsWith('http://127.0.0.1:4220/'));
  assert.equal(count, 1);
  assert.deepEqual(events, [['probe', 0], ['probe', 0], ['close', 0], ['close', 0]]);
  assert.equal(fake.active.size, 0);
});

function matches(response, key, peerId, challenge, method, path, status = response.status) {
  const message = ['uadm-resp-v1', peerId, challenge, method, path, status].join('\n');
  const expected = createHmac('sha256', key).update(message).digest('hex');
  return response.headers['x-uadm-proof'] === expected;
}

test('SEC-11 an authenticated response binds its status, exact path, method and fresh challenge', async t => {
  const { get, post, token, app, login } = await setup(t);
  const { session, peerId, peer } = (await login(app.issueLink().code)).data();
  const headers = { ...page, 'x-uadm-session': session };
  const path = '/api/institutions?q=%EA%B0%80&empty=';
  const challenge = nonce();
  const result = await get(path, { ...headers, 'x-uadm-challenge': challenge });
  const key = Buffer.from(peer, 'hex');
  assert.equal(result.status, 200);
  assert.ok(matches(result, key, peerId, challenge, 'GET', path));
  assert.ok(!matches(result, key, peerId, challenge, 'GET', path, 403));
  assert.ok(!matches(result, key, peerId, challenge, 'POST', path));
  assert.ok(!matches(result, key, peerId, challenge, 'GET', path.split('?')[0]));
  assert.ok(!matches(result, key, peerId, nonce(), 'GET', path));
  assert.ok(!matches(result, token, 'test', challenge, 'GET', path));
  for (const invalid of [undefined, 'short', 'G'.repeat(64)]) {
    for (const auth of [headers, { 'x-uadm-token': token }]) {
      assert.equal((await get(path, { ...auth, 'x-uadm-challenge': invalid })).status, 403);
    }
  }
  const other = nonce();
  const error = await post('/api/docs', '{}', { ...headers, 'x-uadm-challenge': other });
  assert.equal(error.status, 409);
  assert.ok(matches(error, key, peerId, other, 'POST', '/api/docs'));
  const cliNonce = nonce();
  const cli = await post('/api/link', '', { 'x-uadm-token': token, 'x-uadm-challenge': cliNonce });
  assert.ok(matches(cli, token, 'test', cliNonce, 'POST', '/api/link'));
});

test('SEC-11 CLI refuses an unsigned JSON response or file before the transport reads it', async t => {
  const { env, app, token } = await setup(t);
  await writeState(discovery(token), env);
  const send = transport(app.handler);
  for (const binary of [false, true]) {
    let read = false;
    const request = async options => {
      if (!options.token) return send(options);
      options.verifyResponse?.(200, { 'x-uadm-proof': nonce() });
      read = true;
      return {};
    };
    const client = await connect({ env, request });
    const result = await (binary ? client.get('/api/docs/abcdefgh/document.docx') : client.getJson('/api/forms'))
      .then(() => false, e => e.code === 'no-server');
    assert.deepEqual([read, result], [false, true]);
  }
});

test('SEC-11 real page accepts signed SSE, JSON, 204, preview, both documents and analysed original', async t => {
  const server = await setup(t);
  const statuses = [];
  const api = await pageClient(server, (path, result) => {
    if (['/api/session', '/api/proof'].includes(path)) return;
    assert.ok(/^[0-9a-f]{64}$/.test(result.headers['x-uadm-proof']));
    statuses.push(result.status);
  });
  const id = await server.start();
  await server.post('/api/docs/' + id + '/lines?final=1', draft);
  assert.ok((await api.events()).ok);
  assert.ok(Array.isArray(await api.institutions('가온시')));
  const { rev } = await api.preview(id);
  assert.equal((await api.content(id)).rev, rev);
  for (const ext of ['hwpx', 'docx']) assert.ok((await api.download(id, ext, rev, true)).blob.size > 0);
  await api.answer(id, { t: 'answer', id: 'date', value: '내일' });
  assert.equal((await api.model(id)).rev, rev + 1);
  const bytes = await documentBytes();
  const own = await api.own(new File([bytes], '가온시.hwpx'));
  assert.ok(Buffer.from(await api.original(own.id)).equals(Buffer.from(bytes)));
  await assert.rejects(api.original('F0088'), { status: 404 });
  assert.ok(statuses.includes(204) && statuses.includes(404));
});

test('SEC-11 real page discards unproved responses after a valid preflight, before inspecting any body', async t => {
  const { app } = await setup(t);
  for (const invoke of [api => api.events('abcdefgh:6'), api => api.submit({ request: '시설 안내' }),
    api => api.download('abcdefgh', 'hwpx', 1), api => api.download('abcdefgh', 'docx', 1),
    api => api.original('F0088')]) {
    const challenges = new Set();
    let inspected = false;
    let locked = false;
    let authenticating = false;
    const api = createApi(async (path, options) => {
      const headers = Object.fromEntries(new Headers(options.headers));
      if (path !== '/api/session') challenges.add(headers['x-uadm-challenge']);
      if (path === '/api/session' || path === '/api/proof') {
        const result = await call(app.handler, path, { ...options, headers: { ...page, ...headers } });
        return new Response(result.bytes(), { status: result.status, headers: result.headers });
      }
      authenticating = Boolean(headers['x-uadm-session'] && /^[0-9a-f]{64}$/.test(headers['x-uadm-challenge']));
      function body() { inspected = true; }
      return {
        ok: true, status: 200, headers: new Headers({ 'X-UADM-Rev': '1' }),
        get body() { return body(); }, json: body, arrayBuffer: body, blob: body,
      };
    });
    api.onProofFailure(() => { locked = true; });
    await api.login(app.issueLink().code);
    await assert.rejects(invoke(api), { status: 403 });
    assert.deepEqual([authenticating, challenges.size, locked, inspected], [true, 2, true, false]);
  }
});

test('SEC-11 native CLI response callback authenticates before adding data listeners or parsing errors', async t => {
  const { env, app, token } = await setup(t);
  await writeState(discovery(token), env);
  for (const mode of ['ok', 'unsigned', 'changed-status', 'stale', 'binary']) {
    let inspected = false;
    let seen = '';
    const challenges = new Set();
    function createRequest({ path, headers, method }, accept) {
      const req = new EventEmitter();
      req.end = async body => {
        const challenge = headers['X-UADM-Challenge'];
        challenges.add(challenge);
        const raw = { 'x-uadm-challenge': challenge };
        const authenticated = Boolean(headers['X-UADM-Token']);
        if (authenticated) raw['x-uadm-token'] = headers['X-UADM-Token'];
        const original = await call(app.handler, path, { method, headers: raw, body });
        const result = Object.assign(new EventEmitter(), {
          headers: { ...original.headers }, statusCode: original.status, destroy() {},
        });
        if (authenticated) {
          result.on('newListener', event => { if (event === 'data') inspected = true; });
          if (mode === 'changed-status') result.statusCode = 409;
          if (mode === 'unsigned' || mode === 'binary') delete result.headers['x-uadm-proof'];
          if (mode === 'stale' && seen) result.headers['x-uadm-proof'] = seen;
          seen = original.headers['x-uadm-proof'];
        }
        accept(result);
        result.emit('data', original.bytes());
        result.emit('end');
        req.emit('close');
      };
      return req;
    }
    const client = await connect({ env, createRequest });
    const read = () => mode === 'binary' ? client.get('/api/forms') : client.getJson('/api/forms');
    if (mode === 'stale') {
      await read();
      inspected = false;
    }
    if (mode === 'ok') {
      assert.ok(Array.isArray(await read()));
      assert.ok(inspected);
    } else {
      await assert.rejects(read(), { code: 'no-server' });
      assert.equal(inspected, false);
    }
    assert.equal(challenges.size, mode === 'stale' ? 5 : 3);
  }
});
