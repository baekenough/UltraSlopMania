import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomBytes, webcrypto } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { mkdir, rename, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { PassThrough } from 'node:stream';
import { readZip, writeZip } from '../../skills/ultra-ai-doc-maker/lib/adapters/zip.mjs';
import { main } from '../../skills/ultra-ai-doc-maker/lib/server/cli.mjs';
import { createEvents } from '../../skills/ultra-ai-doc-maker/lib/server/events.mjs';
import { proposalText } from '../../skills/ultra-ai-doc-maker/lib/server/http.mjs';
import { connect } from '../../skills/ultra-ai-doc-maker/lib/server/push-client.mjs';
import { writeState } from '../../skills/ultra-ai-doc-maker/lib/server/state.mjs';
import { createApi, connect as connectPage } from '../../skills/ultra-ai-doc-maker/ui/api.mjs';
import {
  call, clock, documentBytes, envFor, fakeServer, io, page, setup, temp, transport, until,
} from './helpers.mjs';

const nonce = () => randomBytes(32).toString('hex');

test('SEC-01 idle shutdown rejects new requests and removes discovery before releasing the port', async t => {
  const context = io(await temp(t));
  context.clock = clock();
  let handler;
  let atClose;
  context.createServer = fn => {
    handler = fn;
    const server = fakeServer()(fn);
    server.close = cb => {
      atClose = readdirSync(context.env.UADM_STATE_DIR).length;
      cb();
    };
    return server;
  };
  const task = main(['serve', '--no-save', '--json'], context);
  await until(() => context.stdout.text.length > 0);
  assert.equal(readdirSync(context.env.UADM_STATE_DIR).length, 1);
  context.clock.tick(60 * 60000);
  const request = call(handler, '/api/health');
  assert.equal(await task, 0);
  assert.deepEqual([atClose, (await request).status === 200], [0, false]);
});

async function discovery(t) {
  const { env, app, token } = await setup(t);
  await writeState({
    port: 4220, url: 'http://127.0.0.1:4220/', startedAt: 1, pid: process.pid, instanceId: 'test', token,
  }, env);
  return { env, send: transport(app.handler), token };
}

test('SEC-01 public health metadata alone cannot authorise a token or a document body', async t => {
  const { env, send } = await discovery(t);
  const health = await send({ path: '/api/health' });
  let privateRequest = false;
  const request = async options => {
    if (options.token || options.body || options.expected || options.path !== '/api/health') privateRequest = true;
    return health;
  };
  const rejected = await connect({ env, request }).then(client => client.post('/api/docs', '{}'))
    .then(() => false, error => error.code === 'no-server');
  assert.deepEqual([privateRequest, rejected], [false, true]);
});

test('SEC-01 require a fresh proof on each new socket and reject a repeated or malformed proof', async t => {
  const { env, send, token } = await discovery(t);
  for (const invalid of ['repeat', 'missing', 'short', 'wrong']) {
    let first;
    let privateRequest = false;
    const seen = new Set();
    const request = async options => {
      if (options.path !== '/api/health' || options.token || options.body || options.expected) {
        privateRequest = true;
        return {};
      }
      const { challenge } = options;
      seen.add(challenge);
      const data = await send(options);
      if (!first) {
        first = data;
        return data;
      }
      const proof = { repeat: first.proof, missing: undefined, short: 'ab', wrong: nonce() }[invalid];
      return { ...data, proof };
    };
    const client = await connect({ env, request });
    const rejected = await client.post('/api/docs', '{}', 'abcdefgh')
      .then(() => false, error => error.code === 'no-server');
    assert.deepEqual([privateRequest, rejected, seen.size], [false, true, 2]);
    const challenge = seen.values().next().value;
    assert.ok(/^[0-9a-f]{64}$/.test(challenge));
    const proof = createHmac('sha256', token).update('uadm-cli-v1\ntest\n4220\n' + challenge).digest('hex');
    assert.ok(first.proof === proof);
  }
});

async function verifyPage({ peer, peerId }, challenge, proof) {
  const key = await webcrypto.subtle.importKey('raw', Buffer.from(peer, 'hex'),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  const text = new TextEncoder().encode('uadm-page-v1\n' + peerId + '\n' + challenge);
  return webcrypto.subtle.verify('HMAC', key, Buffer.from(proof, 'hex'), text);
}

test('SEC-02 isolated page proof needs no session secret, binds the nonce, and expires with the session', async t => {
  const { app, get, login, token, session } = await setup(t);
  const credentials = (await login(app.issueLink().code)).data();
  const { peer, peerId } = credentials;
  assert.ok(/^[0-9a-f]{64}$/.test(peer) && /^[0-9a-f]{32}$/.test(peerId));
  const challenge = nonce();
  const headers = { 'sec-fetch-site': 'same-origin', 'x-uadm-peer': peerId, 'x-uadm-challenge': challenge };
  const result = await get('/api/proof', headers);
  assert.equal(result.status, 200);
  assert.equal(result.headers['cache-control'], 'no-store');
  assert.deepEqual(Object.keys(result.data()), ['proof']);
  const { proof } = result.data();
  assert.ok(/^[0-9a-f]{64}$/.test(proof));
  assert.ok([peer, credentials.session, token].every(value => !result.text().includes(value)));
  assert.ok(await verifyPage(credentials, challenge, proof));
  assert.ok(!await verifyPage(credentials, nonce(), proof));
  const other = (await login(app.issueLink().code)).data();
  assert.ok(!await verifyPage({ ...credentials, peer: other.peer }, challenge, proof));
  assert.ok(!await verifyPage({ ...credentials, peerId: other.peerId }, challenge, proof));
  for (const change of [{ host: 'other.test' }, { origin: 'null' }, { 'sec-fetch-site': 'cross-site' },
    { 'sec-fetch-site': undefined }, { 'x-uadm-peer': undefined }, { 'x-uadm-peer': nonce().slice(0, 32) },
    { 'x-uadm-challenge': undefined }, { 'x-uadm-challenge': 'a' }, { 'x-uadm-challenge': 'z'.repeat(64) }]) {
    assert.equal((await get('/api/proof', { ...headers, ...change })).status, 403);
  }
  for (const path of ['/api/events', '/api/forms', '/api/institutions']) {
    assert.equal((await get(path, headers)).status, 403);
    assert.equal((await get(path, { ...headers, 'x-uadm-session': proof })).status, 403);
  }
  for (let i = 0; i < 7; i++) await session();
  assert.equal((await get('/api/proof', headers)).status, 403);
});

test('SEC-02 the real page checks again before resuming, then locks on a stale proof', async t => {
  const { app, start, timer } = await setup(t);
  await start();
  const sequence = [];
  const challenges = new Set();
  let previous;
  let unsafe = false;
  let expired = false;
  let received = false;
  let resumed = false;
  let retries = 0;
  const api = createApi(async (path, options) => {
    const headers = Object.fromEntries(new Headers(options.headers));
    sequence.push(path);
    if (path === '/api/proof') {
      if (options.method !== 'GET' || options.body !== undefined ||
          Object.keys(headers).sort().join() !== 'x-uadm-challenge,x-uadm-peer') unsafe = true;
      challenges.add(headers['x-uadm-challenge']);
      if (challenges.size === 3) return Response.json(previous);
    }
    if (path === '/api/events' && headers['last-event-id']) resumed = true;
    const result = await call(app.handler, path, { ...options, headers: { ...page, ...headers } });
    if (path === '/api/proof') previous = result.data();
    if (path === '/api/events') result.end();
    return new Response(result.bytes(), { status: result.status, headers: result.headers });
  });
  await api.login(app.issueLink().code);
  const stop = connectPage(api, event => {
    if (event.kind === 'doc.start') received = true;
    if (event.kind === 'reconnecting') retries++;
  }, () => { expired = true; }, timer);
  t.after(stop);
  await until(() => retries === 1);
  assert.ok(received);
  timer.tick(1000);
  await until(() => retries === 2 || expired);
  assert.ok(resumed);
  timer.tick(2000);
  await until(() => expired);
  await assert.rejects(api.submit({ request: '도서관 운영' }), { status: 403 });
  assert.equal(unsafe, false);
  assert.equal(challenges.size, 3);
  assert.deepEqual(sequence, ['/api/session', '/api/proof', '/api/events', '/api/proof', '/api/events', '/api/proof']);
});

test('SEC-05 only regular files below real directories are public assets', async t => {
  const root = await temp(t);
  const runtime = join(root, 'runtime');
  const env = { ...envFor(root), UADM_RUNTIME_DIR: runtime };
  const { get } = await setup(t, { skillRoot: root, env });
  const core = join(runtime, 'node_modules', '@rhwp', 'core');
  const files = [
    ['/deps/rhwp.js', join(core, 'rhwp.js')], ['/deps/rhwp_bg.wasm', join(core, 'rhwp_bg.wasm')],
    ['/', join(root, 'ui', 'index.html')], ['/lib/core/text.mjs', join(root, 'lib', 'core', 'text.mjs')],
  ];
  for (const [path, file] of files) {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, 'regular');
    assert.equal((await get(path, {})).text(), 'regular');
    await rename(file, file + '.copy');
    await symlink(file + '.copy', file);
    assert.equal((await get(path, {})).status, 404, path);
    await rename(file + '.copy', file);
  }
  for (const dir of [core, dirname(core), dirname(dirname(core)), runtime]) {
    await rename(dir, dir + '.copy');
    await symlink(dir + '.copy', dir);
    for (const [path] of files.slice(0, 2)) assert.equal((await get(path, {})).status, 404);
    await rename(dir, dir + '.link');
    await rename(dir + '.copy', dir);
  }
  await rename(files[0][1], files[0][1] + '.copy');
  await mkdir(files[0][1]);
  assert.equal((await get(files[0][0], {})).status, 404);
});

test('SEC-06 clean and limit unclear text from an uploaded form without changing its cached contents', async t => {
  const { post, session, get } = await setup(t);
  const browser = await session();
  const entries = readZip(await documentBytes());
  const section = 'Contents/section0.xml';
  const text = '문구\u202e' + '가'.repeat(405) + '__';
  const xml = Buffer.from(entries.get(section)).toString().replace('가온시 도서관', text);
  assert.ok(xml.includes(text));
  entries.set(section, Buffer.from(xml));
  const bytes = writeZip(entries, { stored: 'mimetype' });
  const response = await post('/api/forms/own', bytes, {
    ...browser, 'content-type': 'application/octet-stream', 'x-uadm-name': 'test.hwpx',
  });
  assert.equal(response.status, 200);
  const { id, unclear } = response.data();
  const item = unclear.find(u => u.text.startsWith('문구'));
  assert.ok(item);
  assert.ok(!response.text().includes('\u202e') && item.text.length === 300 && item.text.endsWith('…'));
  assert.ok(item.reason && item.at);
  const original = await get('/api/forms/' + id + '/original.hwpx', browser);
  assert.ok(original.bytes().equals(Buffer.from(bytes)));
});

test('SEC-06 apply the same output limits to reasons and manual labels even if the analyser changes', () => {
  const label = '서명\u202e' + '가'.repeat(400);
  const result = proposalText({
    map: { fields: [] }, unclear: [{ at: { paragraph: 0 }, text: '내용', reason: label }], human: [label],
  });
  assert.deepEqual(result.human, ['서명' + '가'.repeat(297) + '…']);
  assert.equal(result.unclear[0].reason, result.human[0]);
});

test('SEC-07 keep latest checks and completion, bound line history, and preserve live order and resume ids', async () => {
  const id = 'abcdefgh';
  const events = createEvents(seq => ({ doc: { id, seq, status: 'done' } }), clock());
  const open = last => call((req, res) => events.open(req, res), '/api/events', {
    headers: { 'last-event-id': last },
  });
  const live = await open();
  events.emit('doc.start', { id });
  for (let rev = 1; rev <= 200; rev++) {
    events.emit('preview', { rev });
    events.emit('checks', { rev });
    events.emit('doc.done', { rev });
  }
  assert.equal(live.events().length, 602);
  live.end();
  const first = (await open()).events();
  assert.deepEqual(first.slice(1).map(e => e.type), ['doc.start', 'preview', 'checks', 'doc.done']);
  assert.deepEqual(first.slice(-3).map(e => e.data.rev), [200, 200, 200]);
  for (let i = 0; i < 1800; i++) {
    events.emit('line', { id: 'b' + i, change: 'added', block: { text: '한'.repeat(900) } });
  }
  events.emit('checks', { rev: 201 });
  events.emit('doc.done', { rev: 201 });
  const replay = await open();
  assert.ok(replay.events().length <= 1034 && replay.bytes().length < 2 * 1024 * 1024 + 1024);
  assert.equal(replay.events()[1].type, 'doc.start');
  assert.equal(replay.events().at(-3).data.id, 'b1799');
  assert.deepEqual((await open(id + ':2401')).events().slice(1), replay.events().slice(-2));
  events.emit('doc.start', { id: 'ijklmnop' });
  assert.equal((await open()).events().length, 2);
  for (let i = 0; i < 1500; i++) events.emit('line', { id: 'a' + i, change: 'removed' });
  const tail = (await open()).events();
  assert.equal(tail.length, 1026);
  assert.equal(tail[1].type, 'doc.start');
  assert.equal(tail.at(-1).data.id, 'a1499');
  events.close();
});

test('SEC-08 two overlapping exchanges of one code create exactly one session', async t => {
  const { app, post, get } = await setup(t);
  const raw = JSON.stringify({ code: app.issueLink().code });
  const uploads = [new PassThrough(), new PassThrough()];
  const pending = uploads.map(body => post('/api/session', body, page));
  for (const input of uploads) input.write(raw.slice(0, -1));
  for (const input of uploads.reverse()) input.end(raw.slice(-1));
  const replies = await Promise.all(pending);
  assert.deepEqual(replies.map(r => r.status).sort(), [200, 403]);
  assert.equal(replies.find(r => r.status === 403).data().error.code, 'bad-code');
  const { session } = replies.find(r => r.status === 200).data();
  assert.equal((await get('/api/institutions', { ...page, 'x-uadm-session': session })).status, 200);
});
