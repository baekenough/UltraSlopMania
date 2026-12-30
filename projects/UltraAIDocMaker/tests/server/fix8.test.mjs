import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { judgeVerdicts, reviewsClosed } from '../../skills/ultra-ai-doc-maker/lib/make.mjs';
import { createSession } from '../../skills/ultra-ai-doc-maker/lib/server/session.mjs';
import { writeState } from '../../skills/ultra-ai-doc-maker/lib/server/state.mjs';
import {
  body, cli, clock, fixed, header, host, meta, ndjson, para, setup, temp, transport,
} from './helpers.mjs';
import { verdicts, writer } from './stubs/engine.mjs';

function sample(count) {
  const blocks = Array.from({ length: count }, (_, i) => para(body, 'item' + i));
  const fixes = blocks.map(({ id }) => ({ t: 'fix', at: id, rule: 'S01', text: fixed }));
  return {
    input: ndjson(header, ...blocks, meta, { t: 'end' }),
    edit: ndjson(...fixes, { t: 'done', portion: 1, read: count + 2 }),
  };
}

function changeKey(group, mode) {
  const lines = verdicts([group]).trimEnd().split('\n');
  const done = JSON.parse(lines.pop());
  if (mode === 'missing') delete done.key;
  if (mode === 'short') done.key = 'wrong';
  if (mode === 'typo') {
    const key = done.key;
    done.key = key[0] + (key[1] === '7' ? '8' : '7') + key.slice(2);
  }
  return [...lines.reverse(), JSON.stringify(done), ''].join('\r\n');
}

async function automatic(count, reply) {
  const { input, edit } = sample(count);
  const engine = writer(input, (_, accept) => accept(edit), null, (group, accept) => accept(reply(group)));
  const doc = createSession({ engine, clock: clock() });
  await doc.done;
  assert.equal(engine.calls.filter(call => call === 'judge').length, Math.ceil(count / 10));
  return doc.version();
}

for (const mode of ['typo', 'missing', 'short']) {
  test('A21 automatic judging accepts six valid verdicts with a returned key that is ' + mode, async () => {
    const version = await automatic(6, group => changeKey(group, mode));
    assert.equal(version.edited.length, 6);
    assert.deepEqual(version.rejected, []);
    assert.ok(version.model.body.every(block => block.text === fixed));
    assert.deepEqual(version.result.wording, { state: 'checked', reason: null, read: 8, places: 8 });
  });
}

test('A21 a mistyped key and an absent key on successive calls preserve both keep and drop decisions', async () => {
  const version = await automatic(12, group => {
    const mode = group.pairs[0].pair === 101 ? 'typo' : 'missing';
    return changeKey(group, mode).replace('"say":"drop","lost":null', '"say":"keep","lost":"place"');
  });
  assert.equal(version.edited.length, 10);
  assert.deepEqual(version.rejected.map(r => [r.at, r.reason]), [['item9', 'lost'], ['item11', 'lost']]);
  assert.deepEqual(version.result.wording, { state: 'checked', reason: null, read: 14, places: 14 });
});

test('A21 only the key can be filled in for a judge, even with escaped JSON names', () => {
  const group = { portion: 1, portions: 1, pairs: [{ pair: 101 }], key: 'abcdef123456' };
  const noKey = changeKey(group, 'missing');
  const escaped = changeKey(group, 'short').replace('"key"', '"\\u006bey"');
  for (const valid of [noKey, escaped]) {
    assert.deepEqual(judgeVerdicts(group, valid).map(v => v.pair), [101]);
    assert.equal(reviewsClosed([group], valid), false);
  }
  for (const invalid of [
    noKey.replace('"pairs":1', '"pairs":2'), noKey.replace('"portion":1', '"portion":2'),
    noKey.replace('"pairs":1', '"pairs":1,"pairs":1'), noKey.replace('"done"', '"done","t":"done"'),
    noKey.replace('"pair":101', '"pair":102'), escaped.replace('"wrong"', '"wrong","key":"other"'),
  ]) assert.equal(judgeVerdicts(group, invalid), null);
});

test('A21 the engine cannot close a group with a wrong portion, count, order or duplicate field', async () => {
  const cases = {
    count: (rows, last) => [...rows, last.replace('"pairs":2', '"pairs":1')],
    portion: (rows, last) => [...rows, last.replace('"portion":1', '"portion":2')],
    missing: rows => rows,
    early: (rows, last) => [rows[0], last, rows[1]],
    trailing: (rows, last) => [...rows, last, '{}'],
    repeated: (rows, last) => [...rows, last, last],
    duplicate: (rows, last) => [...rows, last.replace('"pairs":', '"pairs":2,"pairs":')],
    escaped: (rows, last) => [...rows, last.replace('"key":', '"\\u006bey":null,"key":')],
    extra: (rows, last) => [...rows, last.replace('"key":', '"extra":1,"key":')],
  };
  for (const [mode, corrupt] of Object.entries(cases)) {
    const result = await automatic(2, group => {
      const lines = verdicts([group]).trimEnd().split('\n');
      const last = lines.pop();
      return corrupt(lines, last).join('\n');
    });
    assert.equal(result.edited.length, 0, mode);
    assert.deepEqual(result.rejected.map(r => r.reason), ['not-judged', 'not-judged'], mode);
    assert.equal(result.result.wording.read, 2, mode);
  }
});

test('A21 a foreign, missing, duplicate or invalid verdict invalidates just its own engine call', async () => {
  const cases = {
    replace: (a, b) => [a.replace('"pair":111', '"pair":101'), b],
    extra: (a, b) => [a, b, a.replace('"pair":111', '"pair":101')],
    duplicate: (a, b) => [a, b, b],
    repeated: a => [a, a],
    missing: a => [a],
    invalid: (a, b) => [a, b.replace('"lost":null', '"lost":"place"')],
    broken: (a, b) => [a.slice(0, -1), b],
    field: (a, b) => [a.replace('"pair":111', '"pair":111,"pair":111'), b],
  };
  for (const [mode, corrupt] of Object.entries(cases)) {
    const result = await automatic(12, group => {
      if (group.pairs[0].pair === 101) return verdicts([group]);
      const [a, b, last] = verdicts([group]).split('\n');
      return [...corrupt(a, b), last].join('\n');
    });
    assert.equal(result.edited.length, 10, mode);
    assert.deepEqual(result.rejected.map(r => [r.at, r.reason]),
      [['item10', 'not-judged'], ['item11', 'not-judged']], mode);
    assert.deepEqual(result.result.wording, { state: 'partly', reason: 'judge', read: 12, places: 14 }, mode);
  }
});

test('A21 build --confirm still requires the exact key for a complete list of verdicts', async t => {
  const { input, edit } = sample(6);
  const dir = await temp(t);
  await writeFile(join(dir, 'edits'), edit);
  const args = ['build', '-', '--edit', 'edits', '--out', 'out'];
  const pending = await cli(dir, args, input);
  assert.equal(pending.code, 6);
  const [review] = pending.data.reviews;
  args.push('--confirm', 'answer');
  for (const mode of ['typo', 'missing', 'short']) {
    await writeFile(join(dir, 'answer'), changeKey(review, mode));
    const refused = await cli(dir, args, input);
    assert.equal(refused.code, 6);
    assert.deepEqual(refused.data, pending.data);
    assert.ok(!(await readdir(dir)).includes('out'));
  }
  await writeFile(join(dir, 'answer'), verdicts([review]));
  assert.equal((await cli(dir, args, input)).data.edited.length, 6);
});

test('A21 push --confirm still requires the exact key and preserves the pending revision', async t => {
  const { input, edit } = sample(6);
  const { dir, app, token, env, session, get } = await setup(t);
  await writeState({ url: 'http://' + host + '/', port: 4220, instanceId: 'test', pid: process.pid,
    startedAt: 1, token }, env);
  const request = transport(app.handler);
  const { id } = (await cli(dir, ['push', '-', '--final'], input, { request })).data;
  const page = await session();
  const revision = async () => (await get('/api/docs/' + id + '/document.hwpx', page)).headers['x-uadm-rev'];
  const original = await revision();
  const push = (flag, lines) => cli(dir, ['push', '--doc', id, flag, '-'], lines, { request });
  const pending = await push('--edit', edit);
  assert.equal(pending.code, 6);
  const [review] = pending.data.reviews;
  for (const mode of ['typo', 'missing', 'short']) {
    const refused = await push('--confirm', changeKey(review, mode));
    assert.equal(refused.code, 6);
    assert.deepEqual(refused.data, pending.data);
    assert.equal(await revision(), original);
  }
  assert.equal((await push('--confirm', verdicts([review]))).data.edited.length, 6);
  assert.equal(Number(await revision()), Number(original) + 1);
});
