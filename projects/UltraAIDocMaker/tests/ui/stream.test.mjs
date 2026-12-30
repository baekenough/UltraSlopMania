import test from 'node:test';
import assert from 'node:assert/strict';
import { connect, createApi, decode } from '../../skills/ultra-ai-doc-maker/ui/api.mjs';
import { eventParser } from '../../skills/ultra-ai-doc-maker/ui/stream.mjs';
import { harness, testPeer, tick, until } from './fake.mjs';

const record = new TextEncoder().encode([
  ': 연결 확인\r\n',
  'event: hello\r\ndata: {"engine":"host","ready":true,"doc":null}\r\n\r\n',
  'id: d1:1\r\nevent: doc.start\r\ndata: {"id":"d1","type":"letter",\r\n',
  'data: "title":"점검 안내","institution":"가온시"}\r\n\r\n',
  'id:d1:2\nevent: line\ndata: {"id":"b1","change":"added","block":"해든군"}\n\n',
  ': comment\r\rid: d1:3\revent: preview\rdata: {"rev":1}\r\r',
  'id: d1:4\nevent: checks\ndata: {"rev":2}',
].join(''));

function parsed(chunks) {
  const records = [];
  const feed = eventParser((kind, msg) => records.push(decode(kind, msg)));
  for (const bytes of chunks) feed(bytes);
  return records;
}

test('A17 | every byte boundary, split CRLF, UTF-8, comments, multiline data and partial final event', () => {
  const expected = parsed([record]);
  assert.deepEqual(expected.map(item => item.kind), ['hello', 'doc.start', 'line', 'preview']);
  assert.equal(expected[1].data.title, '점검 안내');
  assert.equal(expected[2].data.block, '해든군');
  assert.equal(expected[3].seq, 3);
  for (let i = 0; i <= record.length; i++) {
    assert.deepEqual(parsed([record.slice(0, i), record.slice(i)]), expected, 'cut ' + i);
  }
  assert.deepEqual(parsed(Array.from(record, byte => Uint8Array.of(byte))), expected);
});

function stream(bytes) {
  return new ReadableStream({
    start(controller) {
      if (bytes) controller.enqueue(bytes);
      controller.close();
    },
  });
}

test('A17 | authenticated fetch resumes at committed ID, bounded retry waits, stops on 403', async t => {
  const peer = testPeer();
  const attempts = [];
  const updates = [];
  const timers = [];
  let expired = 0;
  const api = createApi(async (path, init) => {
    if (path === '/api/session') return peer.login();
    if (path === '/api/proof') return peer.proof(init);
    attempts.push({
      path, last: init.headers['Last-Event-ID'], authenticated: peer.authorized(init),
      omit: init.credentials === 'omit',
    });
    if (attempts.length === 7) return peer.signed(path, init, { ok: false, status: 403 });
    if (attempts.length > 1 && attempts.length % 2) throw new Error('offline');
    return peer.signed(path, init, { ok: true, body: stream(attempts.length === 1 ? record : undefined) });
  });
  await api.login('x'.repeat(8));
  const clock = {
    setTimeout(run, ms) { timers.push({ run, ms }); },
    clearTimeout() {},
  };
  const stop = connect(api, event => updates.push(event), () => { expired++; }, clock);
  t.after(stop);
  await until(() => timers.length);
  for (const ms of [1000, 2000, 4000, 8000, 15000, 15000]) {
    const timer = timers.shift();
    assert.equal(timer.ms, ms);
    await timer.run();
  }
  assert.equal(attempts.length, 7);
  assert.ok(attempts.every(a => a.authenticated && a.omit && a.path === '/api/events'));
  assert.equal(attempts[0].last, undefined);
  assert.ok(attempts.slice(1).every(a => a.last === 'd1:3'));
  assert.equal(expired, 1);
  assert.equal(timers.length, 0);
  assert.equal(updates.filter(u => u.kind === 'reconnecting').length, 6);
});

test('A17 | full page receives split bytes through fetch, reader cancelled on disposal', async t => {
  let cancelled = false;
  const body = new ReadableStream({
    start(controller) {
      for (const byte of record) controller.enqueue(Uint8Array.of(byte));
    },
    cancel() { cancelled = true; },
  });
  const { get, app, calls } = await harness(t, {
    realStream: true,
    respond(path) { if (path === '/api/events') return { ok: true, body }; },
  });
  await tick();
  assert.equal(get('doc-title').textContent, '점검 안내');
  assert.equal(get('workspace').hidden, false);
  assert.equal(calls.find(call => call.path === '/api/events').authenticated, true);
  app.dispose();
  await tick();
  assert.equal(cancelled, true);
});

test('A17 | stream access refused returns to the one-time code field', async t => {
  const { get, calls } = await harness(t, {
    realStream: true,
    respond(path) { if (path === '/api/events') return { ok: false, status: 403 }; },
  });
  await tick();
  assert.equal(get('login').hidden, false);
  assert.equal(get('workspace').hidden, true);
  assert.equal(get('start').hidden, true);
  assert.match(get('code-hint').textContent, /새 일회용 코드/);
  assert.equal(calls.filter(call => call.path === '/api/events').length, 1);
});
