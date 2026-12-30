import test from 'node:test';
import assert from 'node:assert/strict';
import { createPreview } from '../../skills/ultra-ai-doc-maker/ui/preview.mjs';
import { cursor, enlargement, units } from '../../skills/ultra-ai-doc-maker/ui/geometry.mjs';
import { fakeUrls, hit, openRhwp, tick } from './fake.mjs';

function scenario({ load, decode } = {}) {
  const urls = fakeUrls();
  const closed = [];
  const failures = [];
  const frames = [];
  const preview = createPreview({
    urls,
    load: load ?? (async id => ({ rev: Number(id), bytes: [Number(id)] })),
    renderer: () => openRhwp({ closed }),
    image: () => ({ decode: decode ?? (async () => {}) }),
    present: frame => frames.push(frame),
    fail: error => failures.push(error),
  });
  return { preview, urls, closed, failures, frames };
}

test('A17 | newest revision wins even if an older fetch completes last', async () => {
  let finish;
  let count = 0;
  const { preview, urls, frames } = scenario({
    load: () => ++count === 1 ? new Promise(resolve => { finish = resolve; }) : { rev: 2, bytes: [2] },
  });
  const older = preview.update('d', 1);
  await preview.update('d', 2);
  finish({ rev: 1, bytes: [1] });
  await older;
  await preview.update('d', 1);
  assert.deepEqual(frames.map(frame => frame.rev), [2]);
  assert.equal(urls.blobs.size, 2);
  const blob = urls.blobs.values().next().value;
  assert.equal(blob.type, 'image/svg+xml');
  assert.match(await blob.text(), /2-0/);
  preview.clear();
  assert.equal(urls.blobs.size, 0);
});

test('A17 | old pages stay until decoding succeeds and superseded blobs are freed once', async () => {
  let decode;
  let rev = 0;
  const { preview, urls, closed } = scenario({
    load: () => ({ rev: ++rev, bytes: [rev] }),
    decode: () => rev === 2 ? new Promise(resolve => { decode = resolve; }) : Promise.resolve(),
  });
  await preview.update('d1', 1);
  const late = preview.update('d1', 2);
  await tick();
  assert.equal(preview.current().rev, 1);
  assert.ok(urls.blobs.has(preview.current().sheets[0].url));
  await preview.update('d1', 3);
  decode();
  await late;
  assert.equal(preview.current().rev, 3);
  preview.clear();
  assert.deepEqual(closed.sort(), [1, 2, 3]);
  assert.equal(urls.revoked.length, 5);
  assert.equal(new Set(urls.revoked).size, 5);
});

test('A17 | decode failure, wrong response revision and reset do not publish a partial frame', async () => {
  let rev = 1;
  const { preview, urls, failures } = scenario({
    load: () => ({ rev, bytes: [rev] }),
    decode: async () => { if (rev === 2) throw new Error('decode'); },
  });
  await preview.update('d1', 1);
  rev = 2;
  await preview.update('d1', 2);
  await preview.update('d1', 3);
  assert.equal(failures.length, 2);
  assert.equal(preview.current().rev, 1);
  assert.equal(urls.blobs.size, 2);
  rev = 1;
  await preview.update('d2', 1);
  assert.equal(preview.current().id, 'd2');
  preview.clear();
  assert.equal(urls.blobs.size, 0);
});

test('A17 | zero, one, several and invalid hits, clipping at corners and cursor isolation', () => {
  const size = units('<svg viewBox="0 0 800 1100">', {});
  const sizes = [size, size];
  assert.deepEqual(enlargement([], sizes, 0), { page: 0, crop: null });
  assert.deepEqual(enlargement([hit, hit], sizes, 0), { page: 1, crop: null });
  assert.equal(enlargement([{ ...hit, w: 0 }], sizes, 0).crop, null);
  for (const x of [0, 250, 746]) {
    const { page, crop } = enlargement([{ ...hit, x }], sizes, 0);
    assert.equal(page, 1);
    assert.ok(crop.width > 100);
    assert.ok(crop.left <= 0 && crop.left + crop.width >= 100);
  }
  assert.equal(cursor([hit], 0, size), null);
  assert.equal(cursor([hit, hit], 1, size), null);
  assert.equal(cursor([hit], 1, size), 320 * 100 / 1100);
});
