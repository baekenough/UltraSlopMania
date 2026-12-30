import assert from 'node:assert/strict';
import test from 'node:test';
import { parseModel } from '../../skills/ultra-ai-doc-maker/lib/core/parse.mjs';
import { composeHwpx } from '../../skills/ultra-ai-doc-maker/lib/hwpx/compose.mjs';
import { readHwpxContent } from '../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs';
import { readZip, writeZip } from '../../skills/ultra-ai-doc-maker/lib/adapters/zip.mjs';
import { hwpxToDocx } from '../../skills/ultra-ai-doc-maker/lib/docx/convert.mjs';
import { readDocxContent } from '../../skills/ultra-ai-doc-maker/lib/docx/content.mjs';
import { compareContent } from '../../skills/ultra-ai-doc-maker/lib/docx/parity.mjs';
import { checkDocx, put, text } from './helpers.mjs';

const meta = { summary: '가온시 시설 점검 & 협조 요청', keywords: ['점검', '해든군', '시설'] };
const path = 'docProps/core.xml';

async function compose(type = 'letter') {
  const lines = [
    { t: 'doc', type, title: '시설 점검 안내', institution: '가온시' },
    { t: 'head', to: ['해든군수'], via: '' },
    { t: 'para', id: 'a', text: '시설을 점검합니다.' },
    { t: 'foot', sender: '가온시장' },
    { t: 'meta', ...meta }, { t: 'end' },
  ];
  const { model } = parseModel(lines.map(line => JSON.stringify(line)).join('\n'));
  const { bytes } = await composeHwpx(model);
  const before = await readHwpxContent(bytes);
  const docx = await hwpxToDocx(bytes);
  const { entries } = await checkDocx(docx.bytes);
  return { before, entries, docx };
}

const sample = compose();

for (const type of ['internal', 'announcement', 'minutes', 'press', 'report', 'plan']) {
  test('A10 real metadata round trip: ' + type, async () => {
    const { before, docx } = await compose(type);
    const after = await readDocxContent(docx.bytes);
    assert.deepEqual(after.properties, meta);
    assert.deepEqual(compareContent(before, { ...after, lost: docx.lost }), { equal: true, differences: [] });
  });
}

test('A10 actual composeHwpx stores summary and ordered keywords in both packages', async () => {
  const { before, entries, docx } = await sample;
  const after = await readDocxContent(docx.bytes);
  assert.deepEqual(before.properties, meta);
  assert.match(text(entries, path), /<dc:description>가온시 시설 점검 &amp; 협조 요청<\/dc:description>/);
  assert.match(text(entries, path), /<cp:keywords>점검, 해든군, 시설<\/cp:keywords>/);
  assert.deepEqual(after.properties, meta);
  assert.deepEqual(compareContent(before, after), { equal: true, differences: [] });
});

const mutations = [
  ['summary changed', '시설 점검 &amp;', '시설 확인 &amp;', 'summary'],
  ['keyword missing', '점검, 해든군, 시설', '점검, 시설', 'keywords'],
  ['keywords swapped', '점검, 해든군', '해든군, 점검', 'keywords'],
  ['comma without space', '점검, 해든군, 시설', '점검,해든군,시설', null],
];

for (const [name, from, to, affected] of mutations) {
  test('A11 core properties: ' + name, async () => {
    const { before, docx } = await sample;
    const entries = readZip(docx.bytes);
    const original = text(entries, path);
    assert.ok(original.includes(from));
    put(entries, path, original.replace(from, to));
    const after = await readDocxContent(writeZip(entries));
    assert.ok(compareContent(before.content, after.content).equal);
    const result = compareContent(before, after);
    assert.equal(result.equal, affected === null);
    if (affected) assert.ok(result.differences[0].path.startsWith('properties.' + affected));
    else assert.deepEqual(after.properties, meta);
  });
}

test('A11 a deleted property part cannot certify equality', async () => {
  const { before, docx } = await sample;
  const entries = readZip(docx.bytes);
  entries.delete(path);
  const after = await readDocxContent(writeZip(entries));
  assert.deepEqual(after.properties, { summary: '', keywords: [] });
  assert.equal(compareContent(before, after).equal, false);
});

test('A11 text losses on either reading fail but layout warnings do not', () => {
  const reading = { content: [], unread: [], properties: meta };
  const loss = { what: '각주', count: 1, text: true };
  const lost = { ...reading, lost: [loss] };
  assert.equal(compareContent(reading, lost).equal, false);
  assert.equal(compareContent(lost, reading).equal, false);
  assert.equal(compareContent({ ...reading, lost: [{ ...loss, text: false }] }, reading).equal, true);
});
