import assert from 'node:assert/strict';
import test from 'node:test';
import { writeZip } from '../../skills/ultra-ai-doc-maker/lib/adapters/zip.mjs';
import { hwpxToDocx } from '../../skills/ultra-ai-doc-maker/lib/docx/convert.mjs';
import { readDocxContent } from '../../skills/ultra-ai-doc-maker/lib/docx/content.mjs';
import { compareContent } from '../../skills/ultra-ai-doc-maker/lib/docx/parity.mjs';
import { readHwpxContent } from '../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs';
import { checkDocx, hwpx, paragraph, put, table, text } from './helpers.mjs';
import { readHwpxContent as readFixture } from './stubs/content.mjs';

const main = 'word/document.xml';

function reference(kind, label, number = 1) {
  const marker = '<hp:ctrl><hp:autoNum numType="' + kind.toUpperCase() + '" num="' + number + '">'
    + '<hp:autoNumFormat type="DIGIT" suffixChar=")"/></hp:autoNum></hp:ctrl>';
  return '<hp:ctrl><hp:' + kind + ' number="' + number + '" suffixChar="41"><hp:subList>'
    + paragraph(marker + '<hp:t> ' + label + '</hp:t>') + '</hp:subList></hp:' + kind + '></hp:ctrl>';
}

async function converted(body) {
  const input = hwpx(body);
  const before = await readHwpxContent(input);
  const { bytes, lost } = await hwpxToDocx(input);
  const { entries } = await checkDocx(bytes);
  const after = await readDocxContent(bytes);
  return { input, before, entries, after, lost };
}

for (const kind of ['footNote', 'endNote']) {
  const tag = kind.toLowerCase();
  const path = 'word/' + tag + 's.xml';
  const body = paragraph('<hp:t>앞</hp:t>' + reference(kind, '가온시 자료', 3)
    + '<hp:t>중간</hp:t>' + reference(kind, '해든군 자료', 4) + '<hp:t>뒤</hp:t>');

  test('A10 native ' + kind + ' references and text keep the anchor order', async () => {
    const { input, entries, after, lost } = await converted(body);
    const doc = text(entries, main);
    const notes = text(entries, path);
    const refs = Array.from(doc.matchAll(new RegExp('<w:' + tag + 'Reference w:id="(\\d+)"', 'g')), m => m[1]);
    assert.equal(new Set(refs).size, 2);
    for (const id of refs) {
      const start = '<w:' + tag + ' w:id="' + id + '">';
      const item = notes.split(start)[1]?.split('</w:' + tag + '>')[0];
      assert.ok(item?.includes('<w:' + tag + 'Ref/>'));
    }
    assert.match(doc, /<w:numStart w:val="3"/);
    assert.doesNotMatch(doc, /가온시 자료|해든군 자료/);
    assert.ok(text(entries, 'word/_rels/document.xml.rels').includes('/' + tag + 's"'));
    assert.deepEqual(after.content.map(p => [p.note, p.text.trim()]), [
      [undefined, '앞'], [kind, '가온시 자료'], [undefined, '중간'], [kind, '해든군 자료'], [undefined, '뒤'],
    ]);
    assert.deepEqual(lost.filter(item => item.text), []);
    assert.deepEqual(after.unread, []);
    const expected = await readFixture(input);
    assert.deepEqual(after.content, expected.content);
    assert.deepEqual(compareContent(expected, { ...after, lost }), { equal: true, differences: [] });
  });

  test('A10 P2 ' + kind + ' comparison requires a complete source reading', async () => {
    const { before, after, lost } = await converted(body);
    const comparison = compareContent(before, { ...after, lost });
    assert.deepEqual(before.unread, []);
    assert.deepEqual(before.content, after.content);
    assert.deepEqual(comparison, { equal: true, differences: [] });
  });

  test('A11 ' + kind + ' text changes, missing parts and lost anchors fail equality', async () => {
    const { entries, after } = await converted(body);
    const doc = text(entries, main);
    const original = text(entries, path);
    assert.match(original, /가온시 자료/);
    put(entries, path, original.replace('가온시 자료', '다른 자료'));
    assert.equal(compareContent(after, await readDocxContent(writeZip(entries))).equal, false);
    put(entries, path, original);
    put(entries, main, doc.replace(new RegExp('<w:' + tag + 'Reference [^>]+/>'), ''));
    assert.equal(compareContent(after, await readDocxContent(writeZip(entries))).equal, false);
    put(entries, main, doc);
    entries.delete(path);
    const changed = await readDocxContent(writeZip(entries));
    assert.ok(changed.unread.length);
    assert.equal(compareContent(after, changed).equal, false);
  });
}

test('A10 a note inside a table cell stays in that cell', async () => {
  const cell = table([['표시']]).replace('<hp:t>표시</hp:t>', '<hp:t>표시</hp:t>' + reference('footNote', '근거'));
  const { before, after, lost } = await converted(paragraph(cell));
  const [first, note] = after.content[0].cells[0].content;
  assert.equal(first.text, '표시');
  assert.equal(note.note, 'footNote');
  assert.equal(note.text.trim(), '근거');
  assert.deepEqual(compareContent(before, { ...after, lost }), { equal: true, differences: [] });
});

test('A11 notes are distinct from identical body text and other note types', () => {
  const body = { where: 'body', kind: 'p', text: '근거' };
  const foot = { ...body, note: 'footNote' };
  const end = { ...body, note: 'endNote' };
  assert.equal(compareContent([foot], [body]).equal, false);
  assert.equal(compareContent([foot], [end]).equal, false);
});

test('A10 each lost equation identifies its script and counts repeated expressions', async () => {
  const equation = script => '<hp:equation><hp:script>' + script + '</hp:script></hp:equation>';
  const first = equation('{분자} over {분모} \n');
  const second = equation('가 &lt; 나');
  const { before, after, lost } = await converted(paragraph(first + second + first));
  assert.deepEqual(lost, [
    { what: '수식 “{분자} over {분모}”', count: 2, text: true },
    { what: '수식 “가 < 나”', count: 1, text: true },
  ]);
  assert.equal(compareContent(before, { ...after, lost }).equal, false);
});

test('A10 a footnote and an endnote may use the same ID without sharing content', async () => {
  const mixed = paragraph('<hp:t>원문</hp:t>' + reference('footNote', '출처') + reference('endNote', '설명'));
  const { after, entries } = await converted(mixed);
  assert.deepEqual(after.unread, []);
  assert.deepEqual(after.content.map(block => block.text.trim()), ['원문', '출처', '설명']);
  assert.deepEqual(after.content.slice(1).map(block => block.note), ['footNote', 'endNote']);
  assert.match(text(entries, main), /<w:footnoteReference w:id="1"\/>.*<w:endnoteReference w:id="1"\/>/);
});

test('A11 the reference relationship and the displayed note mark must both exist', async () => {
  const { after, entries } = await converted(paragraph('<hp:t>원문</hp:t>' + reference('footNote', '출처')));
  const rels = 'word/_rels/document.xml.rels';
  const path = 'word/footnotes.xml';
  const original = text(entries, rels);
  put(entries, rels, original.replace(/<Relationship [^>]*Target="footnotes.xml"[^>]*\/>/, ''));
  const broken = await readDocxContent(writeZip(entries));
  assert.ok(broken.unread.some(entry => entry.what === '각주'));
  assert.equal(compareContent(after, broken).equal, false);
  put(entries, rels, original);
  put(entries, path, text(entries, path).replaceAll('<w:footnoteRef/>', ''));
  const missing = await readDocxContent(writeZip(entries));
  assert.ok(missing.unread.some(entry => entry.what === '빠진 주석 표시'));
  assert.equal(compareContent(after, missing).equal, false);
});

test('A10 note paragraphs and tables remain part of the note', async () => {
  const extra = paragraph(table([['해든군']])) + paragraph('<hp:t>두 번째</hp:t>');
  const note = reference('footNote', '첫 번째').replace('</hp:subList>', extra + '</hp:subList>');
  const { after, lost } = await converted(paragraph('<hp:t>앞</hp:t>' + note + '<hp:t>뒤</hp:t>'));
  assert.deepEqual(lost, [{ what: '각주 번호의 앞뒤 기호', count: 1, text: false }]);
  const parts = after.content.filter(block => block.note);
  assert.deepEqual(parts.map(block => block.kind), ['p', 'table', 'p']);
  assert.equal(parts[1].cells[0].content[0].text, '해든군');
  assert.equal(parts[2].text, '두 번째');
});
