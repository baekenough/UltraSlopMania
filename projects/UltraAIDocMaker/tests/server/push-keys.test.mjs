import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { writeState } from '../../skills/ultra-ai-doc-maker/lib/server/state.mjs';
import { cli, header, meta, model, ndjson, para, setup, temp, transport } from './helpers.mjs';

const twice = '{"t":"para","id":"x","text":"처음","te\\u0078t":"나중"}\n';

/** A running server, and every request that push sends to it except the health check, which changes nothing. */
async function serverFor(t) {
  const server = await setup(t);
  const { app, dir, env, token } = server;
  await writeState({ url: 'http://127.0.0.1:4220/', port: 4220, instanceId: 'test', token, pid: process.pid, startedAt: 1 }, env);
  const answer = transport(app.handler);
  const sent = [];
  const request = options => {
    if (options.path !== '/api/health') sent.push(options.path.split('?')[0]);
    return answer(options);
  };
  return { ...server, sent, push: (args, input) => cli(dir, ['push', ...args], input, { request }) };
}

function refused(result, line) {
  assert.deepEqual([result.code, result.data.error.code], [2, 'usage']);
  assert.ok(result.data.error.message.startsWith(line + '번째 줄'), result.data.error.message);
}

// About 700 KB, so three parts. Each part ends at the end of a line.
function long(extra = '') {
  const paragraphs = Array.from({ length: 200 }, (_, i) => para('가'.repeat(1150) + i, 'b' + i));
  const before = ndjson(header, ...paragraphs);
  assert.ok(Buffer.byteLength(before) > 2 * 262144);
  return before + extra + ndjson(meta, { t: 'end' });
}

test('T2 a repeated key without --doc sends nothing, the finished document stays the active one', async t => {
  const { push, sent, get, dir } = await serverFor(t);
  const { data: { id } } = await push(['--final'], model);
  const file = await get('/api/docs/' + id + '/document.hwpx');
  sent.length = 0;
  const input = ndjson(header) + twice + ndjson(meta, { t: 'end' });
  await writeFile(join(dir, 'twice'), input);
  refused(await push(['--final'], input), 2);
  refused(await push(['twice']), 2);
  assert.deepEqual(sent, []);
  const after = await get('/api/docs/' + id + '/document.hwpx');
  assert.equal(after.status, 200);
  assert.deepEqual([after.headers['x-uadm-doc'], after.headers['x-uadm-rev']], [id, file.headers['x-uadm-rev']]);
  assert.ok(after.bytes().equals(file.bytes()));
});

test('T2 a repeated key behind the first part of a long input sends nothing', async t => {
  const { push, sent } = await serverFor(t);
  refused(await push(['--final'], long(twice)), 202);
  assert.deepEqual(sent, []);
  // Corrections, edits and verdicts of an existing document as well.
  const { data: { id } } = await push(['--final'], model);
  sent.length = 0;
  for (const args of [['--final'], ['--edit'], ['--confirm']]) refused(await push(['--doc', id, ...args], '\n' + twice), 2);
  assert.deepEqual(sent, []);
});

test('T2 a correct long input arrives in parts and becomes one document', async t => {
  const { push, sent, get } = await serverFor(t);
  const { code, data } = await push(['--final'], long());
  assert.equal(code, 0);
  assert.deepEqual([data.refused, data.accepted], [[], 203]);
  assert.equal(sent.filter(path => path === '/api/docs').length, 1);
  assert.equal(sent.filter(path => path === '/api/docs/' + data.id + '/lines').length, 4);
  const stored = (await get('/api/docs/' + data.id + '/model.ndjson')).text();
  assert.equal(stored.match(/"t":"para"/g).length, 200);
});

test('T2 without a server push ends at once, although stdin stays open', async t => {
  const dir = await temp(t);
  for (const args of [[], ['--final'], ['--doc', 'aaaaaaaa', '--edit']]) {
    const stdin = new PassThrough();
    // A command that waits for input is released here, and then fails the check of the time.
    const release = setTimeout(() => stdin.end(), 3000);
    const start = performance.now();
    const result = await cli(dir, ['push', ...args], stdin);
    clearTimeout(release);
    stdin.destroy();
    assert.deepEqual([result.code, result.data.error.code], [6, 'no-server']);
    assert.ok(performance.now() - start < 2000, 'waited for input');
  }
});
