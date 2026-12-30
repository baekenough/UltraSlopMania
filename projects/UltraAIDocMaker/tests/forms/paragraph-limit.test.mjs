import test from 'node:test';
import assert from 'node:assert/strict';
import { readZip, writeZip } from '../../skills/ultra-ai-doc-maker/lib/adapters/zip.mjs';
import { analyseForm } from '../../skills/ultra-ai-doc-maker/lib/forms/analyse.mjs';
import { checkStructure, digest, openOwnForm } from '../../skills/ultra-ai-doc-maker/lib/forms/fetch.mjs';
import { checkFormPages, fillForm } from '../../skills/ultra-ai-doc-maker/lib/forms/fill.mjs';
import { fixture, mapFor, synthetic, xmlParagraph } from './helpers.mjs';

const section = 'Contents/section0.xml';
const root = xml => Buffer.from('<hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" ' +
  'xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph">' + xml + '</hs:sec>');
const parts = text => new Map([[section, root(xmlParagraph(text))]]);
const excess = error => error.code === 'too-large' && /10,000자|500회/.test(error.message);

async function pack(text) {
  const entries = readZip(await fixture('18269889'));
  entries.set(section, root(xmlParagraph(text)));
  return writeZip(entries, { stored: ['mimetype'] });
}

test('SEC-18 a paragraph is counted across runs, controls, CDATA and character references', () => {
  const run = '</hp:t></hp:run><hp:run charPrIDRef="2"><hp:t>';
  for (const text of [
    '가 '.repeat(70000), '가'.repeat(5000) + run + '<![CDATA[' + '나'.repeat(5001) + ']]>',
    '가'.repeat(10000) + '&#xAC00;', '<hp:nbSpace/>'.repeat(10001),
    '<hp:lineBreak/>'.repeat(10000), '<hp:lineBreak/>'.repeat(250) + run + '&#10;'.repeat(251),
    '가\n'.repeat(501), '<hp:compose composeText="' + '가'.repeat(10001) + '"/>',
  ]) assert.throws(() => checkStructure(parts(text)), excess);
  assert.throws(() => checkStructure(new Map([['Contents/masterpage0.xml', root(xmlParagraph('가'.repeat(10001)))]])), excess);
});

test('SEC-18 exactly 10000 characters or 500 line breaks pass and nested paragraphs have their own count', () => {
  const outer = xmlParagraph('가'.repeat(5000) + '</hp:t><hp:subList>' +
    xmlParagraph('나'.repeat(10000)) + '</hp:subList><hp:t>' + '다'.repeat(5000));
  const doc = outer + xmlParagraph('<hp:lineBreak/>'.repeat(500)) + xmlParagraph('𠀀'.repeat(10000));
  assert.doesNotThrow(() => checkStructure(new Map([[section, root(doc)]])));
});

test('SEC-18 compressed input and the page checker refuse before drawing, including an original for comparison', async () => {
  const huge = await pack('가 '.repeat(70000));
  const breaks = await pack('<hp:lineBreak/>'.repeat(10000));
  for (const bytes of [huge, breaks]) {
    await assert.rejects(openOwnForm(bytes, '가온시.hwpx'), excess);
    await assert.rejects(checkFormPages(bytes), excess);
    await assert.rejects(checkFormPages(await pack('가온시'), { original: bytes }), excess);
  }
});

test('SEC-18 long user values get the size reason before field and body syntax checks', async () => {
  const src = await synthetic(xmlParagraph('장소:'));
  const { map } = analyseForm(src.content, src);
  for (const value of ['가'.repeat(10001), '가\n'.repeat(501), '\r\n'.repeat(501)]) {
    const values = { [map.fields[0].key]: value };
    await assert.rejects(fillForm({ hwpx: src.hwpx, map, values }), excess);
    await assert.rejects(fillForm({ hwpx: src.hwpx, map, body: [{ t: 'para', text: value }] }), excess);
  }
});

test('SEC-18 a short answer can put the complete printed paragraph over the limit', async () => {
  const src = await synthetic(xmlParagraph('장소:' + ' '.repeat(9996)));
  const { map } = analyseForm(src.content, src);
  assert.equal(map.fields[0].action, 'append');
  await assert.rejects(fillForm({ hwpx: src.hwpx, map, values: { [map.fields[0].key]: '가온시' } }), excess);
});

test('SEC-18 direct fill cannot skip the printed paragraph check', async () => {
  const src = await synthetic(xmlParagraph('장소:'));
  const bytes = await pack('가'.repeat(10001));
  await assert.rejects(fillForm({ hwpx: bytes, map: mapFor({ id: src.id, sha256: digest(bytes) }, []) }), excess);
});
