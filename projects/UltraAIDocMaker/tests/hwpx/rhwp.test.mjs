import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadDependency, runtimeStatus } from '../../skills/ultra-ai-doc-maker/lib/setup/runtime.mjs';
import { openRhwp } from '../../skills/ultra-ai-doc-maker/lib/adapters/rhwp.mjs';
import { hwpToHwpx, markdownToHwpx } from '../../skills/ultra-ai-doc-maker/lib/adapters/kordoc.mjs';
import { composeHwpx } from '../../skills/ultra-ai-doc-maker/lib/hwpx/compose.mjs';
import { readHwpxContent } from '../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs';
import { checkHwpx } from '../../skills/ultra-ai-doc-maker/lib/hwpx/validate.mjs';
import { model, paragraphs } from './model.mjs';

async function preview() {
  const module = await loadDependency('@rhwp/core');
  const wasm = readFileSync(join(runtimeStatus().dir, 'node_modules/@rhwp/core/rhwp_bg.wasm'));
  return { module, rhwp: await openRhwp({ module, wasm }) };
}

test('Fix3: page preview awaits asynchronous WASM initialization and never calls initSync', async t => {
  const core = await loadDependency('@rhwp/core');
  const wasm = readFileSync(join(runtimeStatus().dir, 'node_modules/@rhwp/core/rhwp_bg.wasm'));
  const { bytes } = await markdownToHwpx('가온시 안내');
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: {} });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'document', previous);
    else delete globalThis.document;
  });
  let ready = false;
  const module = {
    HwpDocument: core.HwpDocument,
    initSync() { assert.fail('Synchronous initialization is unavailable on the page'); },
    async default(input) {
      assert.equal(input.module_or_path, wasm);
      await core.default(input);
      ready = true;
    },
  };
  const rhwp = await openRhwp({ module, wasm });
  assert.equal(ready, true);
  const pages = rhwp.open(bytes);
  t.after(() => pages.close());
  assert.match(pages.svg(0), /<svg/);
});

test('A5: actual report body hit is on the second page at the exact scalar boundaries', async t => {
  const { rhwp, module } = await preview();
  const input = model('report');
  input.info.date = '2027. 2. 1.';
  const { bytes } = await composeHwpx(input);
  const pages = rhwp.open(bytes);
  t.after(() => pages.close());
  assert.equal(pages.pages, 2);
  assert.match(pages.svg(1), /<svg/);
  assert.deepEqual(pages.find(input.title).map(hit => hit.page), [0]);
  assert.deepEqual(pages.find('없는 글자'), []);
  assert.deepEqual(pages.find(''), []);
  const doc = new module.HwpDocument(bytes);
  t.after(() => doc.free());
  const layout = JSON.parse(doc.getPageTextLayout(1));
  const run = layout.runs.find(r => r.text === input.body[0].text);
  assert.ok(run);
  const [hit] = pages.find('정비합니다');
  assert.equal(hit.page, 1);
  assert.equal(hit.x, run.x + run.charX[4]);
  assert.equal(hit.y, run.y);
  assert.equal(hit.h, run.h);
  assert.ok(Math.abs(hit.w - (run.charX[9] - run.charX[4])) < 1e-6);
  pages.close();
  assert.throws(() => pages.svg(0), { code: 'bad-file' });
});

test('A5: adjacent real runs with different fonts form a single hit', async t => {
  const { rhwp, module } = await preview();
  const { bytes } = await markdownToHwpx('아침 **가온시** 공원');
  const doc = new module.HwpDocument(bytes);
  t.after(() => doc.free());
  const runs = JSON.parse(doc.getPageTextLayout(0)).runs.filter(r => r.text);
  assert.ok(runs.length >= 3);
  const pages = rhwp.open(bytes);
  t.after(() => pages.close());
  const hits = pages.find('침 가온시 공');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].x, runs[0].x + runs[0].charX[1]);
  assert.ok(hits[0].w > runs[1].w);
});

test('A5: scalar offsets, display text, separate cells and repeated matches', async () => {
  const wasm = new Uint8Array();
  let freed = 0;
  const runs = [
    { text: '🌳해', x: 12, y: 10, w: 15, h: 10, charX: [0, 9, 15], cellIdx: 1 },
    { text: '든군', x: 27, y: 8, w: 16, h: 12, charX: [0, 8, 16], cellIdx: 1 },
    { text: '가', displayText: '시시', x: 45, y: 8, w: 20, h: 12,
      charX: [0, 20], displayCharX: [0, 11, 20], cellIdx: 2 },
  ];
  const module = {
    async default(input) { assert.equal(input.module_or_path, wasm); },
    HwpDocument: class {
      pageCount() { return 1; }
      getPageTextLayout() { return JSON.stringify({ runs }); }
      free() { freed++; }
    },
  };
  const rhwp = await openRhwp({ module, wasm });
  const pages = rhwp.open(new Uint8Array());
  assert.deepEqual(pages.find('해든'), [{ page: 0, x: 21, y: 8, w: 14, h: 12 }]);
  assert.deepEqual(pages.find('군시'), []);
  assert.deepEqual(pages.find('시').map(r => r.w), [11, 9]);
  pages.close();
  pages.close();
  assert.equal(freed, 1);
});

test('SEC-13: overlapping matches share bounds work across uneven runs', async t => {
  const runs = Array.from({ length: 128 }, (_, i) => ({
    text: '가', charX: [0, 5], x: i * 5, y: i % 2, h: 8,
  }));
  const layout = JSON.stringify({ runs });
  const module = {
    async default() {},
    HwpDocument: class {
      pageCount() { return 1; }
      getPageTextLayout() { return layout; }
      free() {}
    },
  };
  const pages = (await openRhwp({ module, wasm: new Uint8Array() })).open(new Uint8Array());
  t.after(() => pages.close());
  const min = Math.min;
  let comparisons = 0;
  const spy = t.mock.method(Math, 'min', (...args) => {
    comparisons++;
    return min(...args);
  });
  const hits = pages.find('가'.repeat(64));
  spy.mock.restore();
  assert.deepEqual(hits, Array.from({ length: 65 }, (_, i) => ({ page: 0, x: i * 5, y: 0, w: 320, h: 9 })));
  assert.ok(comparisons < 8 * runs.length);
});

test('A5: in-memory HWP conversion preserves Korean text and returns a valid HWPX', async t => {
  const { module } = await preview();
  const { bytes } = await markdownToHwpx('해든군 공원 안내');
  const doc = new module.HwpDocument(bytes);
  t.after(() => doc.free());
  const hwpx = await hwpToHwpx(doc.exportHwp());
  assert.ok(hwpx instanceof Uint8Array);
  assert.deepEqual(await checkHwpx(hwpx), { ok: true, issues: [] });
  const { content } = await readHwpxContent(hwpx);
  assert.ok(paragraphs(content).includes('해든군 공원 안내'));
});
