import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readZip } from '../../skills/ultra-ai-doc-maker/lib/adapters/zip.mjs';
import { parseXml } from '../../skills/ultra-ai-doc-maker/lib/adapters/xml.mjs';
import { openHwpx } from '../../skills/ultra-ai-doc-maker/lib/hwpx/package.mjs';
import { readHwpxContent } from '../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs';
import { hwpxToDocx } from '../../skills/ultra-ai-doc-maker/lib/docx/convert.mjs';
import { loadForm, loadMap, openOwnForm, saveMap } from '../../skills/ultra-ai-doc-maker/lib/forms/catalog.mjs';
import { analyseForm } from '../../skills/ultra-ai-doc-maker/lib/forms/analyse.mjs';
import { inspectMap, validateMap } from '../../skills/ultra-ai-doc-maker/lib/forms/map.mjs';
import { fillForm } from '../../skills/ultra-ai-doc-maker/lib/forms/fill.mjs';
import { formLayout, guardForm } from '../../skills/ultra-ai-doc-maker/lib/forms/guard.mjs';
import { digest } from '../../skills/ultra-ai-doc-maker/lib/forms/fetch.mjs';
import { synthetic, xmlParagraph } from './helpers.mjs';

const file = 'Contents/content.hpf';
const mismatch = { code: 'map-mismatch' };
const elements = (node, tag) => [...node.getElementsByTagNameNS('*', tag)];
const names = ['도하늘', '한가람', '나해솔', '고여름', '이바다'];

async function personal() {
  const src = await synthetic(xmlParagraph('장소:'));
  const pkg = await openHwpx(src.hwpx);
  const doc = pkg.xml(file);
  const metadata = elements(doc, 'metadata')[0];
  for (const [i, key] of ['creator', 'lastsaveby', 'Author', 'LastModifiedBy', 'last-saved-by', 'description'].entries()) {
    const child = doc.createElementNS(metadata.namespaceURI, 'opf:meta');
    child.setAttribute('name', key);
    child.setAttribute('content', i === 2 ? names[i] : 'text');
    if (i !== 2) child.textContent = names[i] ?? '가온시 자료';
    metadata.appendChild(child);
  }
  const author = doc.createElementNS(metadata.namespaceURI, 'opf:creator');
  author.appendChild(doc.createCDATASection(names[0]));
  metadata.appendChild(author);
  pkg.setXml(file, doc);
  const opened = await openOwnForm(pkg.save(), '가온시.hwpx');
  const { map } = analyseForm(src.content, opened);
  return { ...opened, map, values: { [map.fields[0].key]: '가온시청' } };
}

test('fix8 removes every author and last saver, even without answers, preserving unrelated entries', async () => {
  const src = await personal();
  const initial = digest(src.hwpx);
  for (const values of [src.values, {}]) {
    const { bytes } = await fillForm({ ...src, values });
    const items = readZip(bytes);
    const xml = new TextDecoder().decode(items.get(file));
    for (const name of names) assert.equal(xml.includes(name), false);
    assert.ok(xml.includes('가온시 자료'));
    assert.equal(digest(src.hwpx), initial);
    for (const [key, before] of readZip(src.hwpx)) {
      if (key !== file && (!Object.keys(values).length || key !== 'Contents/section0.xml')) {
        assert.deepEqual(items.get(key), before, key);
      }
    }
    const { bytes: word } = await hwpxToDocx(bytes);
    const docx = readZip(word);
    for (const [key, part] of docx) {
      if (key.endsWith('.xml')) for (const name of names) assert.ok(!new TextDecoder().decode(part).includes(name), key);
    }
    const core = parseXml(new TextDecoder().decode(docx.get('docProps/core.xml')));
    for (const tag of ['creator', 'lastModifiedBy']) {
      for (const item of elements(core, tag)) assert.ok(['', 'UltraAIDocMaker', 'Un-named'].includes(item.textContent));
    }
  }
});

test('fix8 guard only permits clearing the person values, with the property nodes preserved', async () => {
  const src = await personal();
  const { pkg, index, before } = await inspectMap(src.hwpx, src.map);
  const source = formLayout(pkg, index);
  const { bytes, changes } = await fillForm(src);
  const { content: after } = await readHwpxContent(bytes);
  const check = p => guardForm({ before, after, changes, layout: { source, result: formLayout(p) } }).ok;
  assert.ok(check(await openHwpx(bytes)));
  for (const key of ['creator', 'lastsaveby', 'description', 'Author', 'LastModifiedBy', 'missing', 'title', 'renamed']) {
    const out = await openHwpx(bytes);
    const doc = out.xml(file);
    const meta = name => elements(doc, 'meta').find(n => n.getAttribute('name') === name);
    if (key === 'title') elements(doc, 'title')[0].textContent = '다른 제목';
    else if (key === 'missing') meta('creator').parentNode.removeChild(meta('creator'));
    else if (key === 'renamed') meta('lastsaveby').setAttribute('name', 'unknown');
    else if (key === 'Author') meta(key).setAttribute('content', names[1]);
    else meta(key).textContent = names[1];
    assert.equal(check(out), false, key);
  }
});

for (const id of ['F0088', 'F0620']) {
  test('fix8 exact uploaded edition uses the installed map through confirmation and reopening ' + id, async () => {
    const { bytes, entry, hwpx } = await loadForm({ id });
    const installed = await loadMap(id);
    assert.equal(installed.sha256, entry.sha256);
    const own = await openOwnForm(bytes, '가온시.' + entry.format);
    const { content } = await readHwpxContent(own.hwpx);
    const { map } = analyseForm(content, own);
    const expected = { ...installed, form: own.id, sha256: own.sha256 };
    assert.ok(!validateMap(map, content).length);
    assert.deepEqual(map, expected);
    assert.deepEqual(await loadMap(own.id), expected);
    await saveMap(structuredClone(map));
    const reopened = await loadForm({ id: own.id });
    const bound = await loadMap(own.id);
    assert.ok((await inspectMap(reopened.hwpx, bound)).shipped);
    assert.ok((await inspectMap(own.hwpx, installed)).shipped);
    assert.ok(validateMap({ ...installed, form: own.id }, content).length);
    const bad = structuredClone(bound);
    bad.fields[0].expect += '가';
    await assert.rejects(saveMap(bad), mismatch);
    await assert.rejects(inspectMap(own.hwpx, { ...bound, form: 'own-000000000000' }), mismatch);
    await assert.rejects(inspectMap(hwpx, { ...installed, sha256: entry.originalSha256 }), mismatch);
    const other = await loadMap(id === 'F0088' ? 'F0620' : 'F0088');
    await assert.rejects(inspectMap(own.hwpx, other), mismatch);
    const before = await fillForm({ hwpx, map: installed });
    if (!before.changes.length) assert.deepEqual(before.bytes, hwpx);
  });
}

test('fix8 reusing the same printed text with other bytes or a forged own cache grants no review', async () => {
  const { hwpx } = await loadForm({ id: 'F0088' });
  const map = await loadMap('F0088');
  const pkg = await openHwpx(hwpx);
  const doc = pkg.xml(file);
  elements(doc, 'title')[0].textContent = '가온시';
  pkg.setXml(file, doc);
  const own = await openOwnForm(pkg.save(), '가온시.hwpx');
  assert.equal(await loadMap(own.id), null);
  await assert.rejects(inspectMap(own.hwpx, map), mismatch);
  await assert.rejects(inspectMap(own.hwpx, { ...map, form: own.id, sha256: own.sha256 }), mismatch);
  const real = await openOwnForm(hwpx, '가온시.hwpx');
  await writeFile(join(process.env.UADM_DATA_DIR, '.forms', real.id + '.hwpx'), own.hwpx);
  await assert.rejects(loadMap(real.id), { code: 'form-changed' });
});
