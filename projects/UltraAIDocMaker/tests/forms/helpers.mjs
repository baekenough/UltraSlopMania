import assert from 'node:assert/strict';
import { parseXml, writeXml } from '../../skills/ultra-ai-doc-maker/lib/adapters/xml.mjs';
import { after, before } from 'node:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { digest, loadForm, openOwnForm } from '../../skills/ultra-ai-doc-maker/lib/forms/fetch.mjs';
import { readHwpxContent } from '../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs';
import { readZip, writeZip } from '../../skills/ultra-ai-doc-maker/lib/adapters/zip.mjs';

const previous = process.env.UADM_DATA_DIR;
let sandbox;
before(async () => {
  sandbox = await mkdtemp(join(tmpdir(), '서식 시험 '));
  process.env.UADM_DATA_DIR = sandbox;
});
after(async () => {
  if (previous === undefined) delete process.env.UADM_DATA_DIR;
  else process.env.UADM_DATA_DIR = previous;
  if (sandbox) await rm(sandbox, { recursive: true, force: true });
});

export const research = ['18010101', '18201177', '18269889', '18380135'];

export function fixture(id) {
  const name = id === 'seal' ? 'rule_form07.hwp' : 'licbyl-' + id + '.hwpx';
  return readFile(new URL('./fixtures/' + name, import.meta.url));
}

export async function source(id) {
  const bytes = await fixture(id);
  const original = await openOwnForm(bytes, id === 'seal' ? '빈 서식.hwp' : '빈 서식.hwpx');
  const { content } = await readHwpxContent(original.hwpx);
  return { ...original, content };
}

// Use the distributed blank forms, never the maps under test.
export async function distributed(id) {
  const { hwpx } = await loadForm({ id, network: false });
  const { content } = await readHwpxContent(hwpx);
  return { id, hwpx, sha256: digest(hwpx), content };
}

export function field(key, at, expect = '', extra = {}) {
  return { key, at, expect, label: key, kind: 'text', action: 'put', required: false, ...extra };
}

export function mapFor(src, fields, omit = []) {
  return { v: 1, form: src.id, sha256: src.sha256, omit, fields };
}

export function cell(row, col, p = 0, table = 0) {
  return { table, row, col, p };
}

export function xmlParagraph(text, attributes = '') {
  return '<hp:p paraPrIDRef="7" styleIDRef="3" ' + attributes + '><hp:run charPrIDRef="2">' +
    '<hp:t>' + text + '</hp:t></hp:run><hp:linesegarray><hp:lineseg/></hp:linesegarray></hp:p>';
}

// Keep a real package around each small, purpose-built section.
export async function synthetic(...sections) {
  const entries = readZip(await fixture('18269889'));
  for (const [number, xml] of sections.entries()) {
    const section = '<hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" ' +
      'xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph">' + xml + '</hs:sec>';
    entries.set('Contents/section' + number + '.xml', new TextEncoder().encode(section));
  }
  const bytes = writeZip(entries, { stored: ['mimetype'] });
  const src = await openOwnForm(bytes, '가온시.hwpx');
  const { content } = await readHwpxContent(bytes);
  return { ...src, content };
}

// The four research fixtures carry a creator. Independently derive the
// only permitted manifest edit and compare each other entry as bytes.
export function assertPreserved(original, output, edited = []) {
  const before = readZip(original);
  const after = readZip(output);
  assert.deepEqual([...after.keys()], [...before.keys()]);
  for (const [name, bytes] of before) {
    if (edited.includes(name)) continue;
    if (name === 'Contents/content.hpf') {
      const doc = parseXml(new TextDecoder().decode(bytes));
      for (const item of doc.getElementsByTagNameNS('*', 'meta')) {
        if (item.getAttribute('name') === 'creator') item.textContent = '';
      }
      const actual = parseXml(new TextDecoder().decode(after.get(name)));
      assert.equal(writeXml(actual), writeXml(doc));
    } else assert.deepEqual(after.get(name), bytes, name);
  }
}
