import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { reviewsClosed } from '../../skills/ultra-ai-doc-maker/lib/make.mjs';
import { parseVerdicts } from '../../skills/ultra-ai-doc-maker/lib/rules/edit.mjs';
import { createSession } from '../../skills/ultra-ai-doc-maker/lib/server/session.mjs';
import { body, cli, clock, fix, model, setup, temp } from './helpers.mjs';
import { verdicts, writer } from './stubs/engine.mjs';

const duplicate = text => text.replace('"key":', '"key":"000000000000","key":');

test('SEC-12 only done keys accepted by the rules can close a review', () => {
  const reviews = [{ portion: 1, pairs: [{ pair: 101 }], key: 'abcdef012345' }];
  const good = verdicts(reviews);
  for (const text of [
    duplicate(good), good.replace('"key":', '"\\u006bey":null,"key":'),
    good.replace('"portion":', '"portion":2,"portion":'),
    good.replace('"pairs":', '"pairs":2,"pairs":'),
    good.replace('"done"', '"done","t":"done"'),
  ]) {
    assert.equal(parseVerdicts(text).keys.length, 0);
    assert.equal(reviewsClosed(reviews, text), false);
  }
});

test('SEC-12 each valid key must belong to its portion and exact number of pairs', () => {
  const reviews = [
    { portion: 1, pairs: [{ pair: 101 }], key: 'abcdef012345' },
    { portion: 2, pairs: [{ pair: 201 }], key: '123456abcdef' },
  ];
  const good = verdicts([...reviews].reverse()).replaceAll('\n', '\r\n').replace('"done"', '"d\\u006fne"');
  assert.equal(reviewsClosed(reviews, good), true);
  for (const text of [
    verdicts(reviews.map((r, i) => ({ ...r, key: reviews[1 - i].key }))),
    good.replace('"pairs":1', '"pairs":2'), good.replace('"portion":2', '"portion":3'),
  ]) {
    assert.equal(parseVerdicts(text).keys.length, 2);
    assert.equal(reviewsClosed(reviews, text), false);
  }
});

test('SEC-12 build refuses duplicate keys before creating the output directory', async t => {
  const dir = await temp(t);
  await writeFile(join(dir, 'edit'), fix);
  const args = ['build', '-', '--out', 'out', '--edit', 'edit'];
  const first = await cli(dir, args, model);
  const good = verdicts(first.data.reviews);
  await writeFile(join(dir, 'confirm'), duplicate(good));
  const rejected = await cli(dir, [...args, '--confirm', 'confirm'], model);
  // The same answer as over HTTP.
  assert.equal(rejected.code, 2);
  assert.equal(rejected.data.error.code, 'usage');
  assert.ok(!(await readdir(dir)).includes('out'));
  await writeFile(join(dir, 'confirm'), good);
  assert.equal((await cli(dir, [...args, '--confirm', 'confirm'], model)).code, 0);
});

test('SEC-12 a refused confirmation keeps the revision and the pending review for retry', async t => {
  const { start, post, get, session } = await setup(t);
  const page = await session();
  const base = '/api/docs/' + await start() + '/';
  await post(base + 'lines?final=1', model);
  const previous = await get(base + 'document.hwpx', page);
  const pending = await post(base + 'edits', fix);
  const good = verdicts(pending.data().reviews);
  const refused = await post(base + 'confirm', duplicate(good));
  assert.equal(refused.status, 400);
  assert.equal(refused.data().error.code, 'usage');
  const retry = await post(base + 'confirm', '');
  assert.deepEqual(retry.data(), pending.data());
  const current = await get(base + 'document.hwpx', page);
  assert.equal(current.headers['x-uadm-rev'], previous.headers['x-uadm-rev']);
  assert.ok(current.bytes().equals(previous.bytes()));
  assert.equal((await post(base + 'confirm', good)).status, 200);
});

test('SEC-12 the automatic pass keeps the original when the judge repeats a done key', async () => {
  const engine = writer(model, (_, accept) => accept(fix), null,
    (review, accept) => accept(duplicate(verdicts([review]))));
  const doc = createSession({ engine, clock: clock() });
  await doc.done;
  assert.equal(doc.version().model.body[0].text, body);
  assert.equal(doc.version().result.wording.reason, 'judge');
});
