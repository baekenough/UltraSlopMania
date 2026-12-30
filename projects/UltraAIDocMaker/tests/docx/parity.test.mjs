import assert from 'node:assert/strict';
import test from 'node:test';
import { readZip, writeZip } from '../../skills/ultra-ai-doc-maker/lib/adapters/zip.mjs';
import { readHwpxContent } from '../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs';
import { hwpxToDocx } from '../../skills/ultra-ai-doc-maker/lib/docx/convert.mjs';
import { readDocxContent } from '../../skills/ultra-ai-doc-maker/lib/docx/content.mjs';
import { compareContent } from '../../skills/ultra-ai-doc-maker/lib/docx/parity.mjs';
import { fixture, hwpx, paragraph, part, put, table, text } from './helpers.mjs';

const main = 'word/document.xml';
const twoRows = table([['구분', '개수'], ['도서관', '둘']]);
const source = hwpx(paragraph(part('header', '안내') + part('footer', '끝')
  + '<hp:t>가온시</hp:t>' + twoRows));

async function mutate(input, path, edit) {
  const before = await readHwpxContent(input);
  const { bytes } = await hwpxToDocx(input);
  const entries = readZip(bytes);
  const original = text(entries, path);
  const changed = edit(original);
  assert.notEqual(changed, original);
  put(entries, path, changed);
  const after = await readDocxContent(writeZip(entries));
  const result = compareContent(before.content, after.content);
  assert.equal(result.equal, false);
  return result.differences;
}

test('A11 a single changed letter reports both readings and the paragraph path', async () => {
  const differences = await mutate(source, main, xml => xml.replace('가온시', '가온군'));
  assert.deepEqual(differences, [{ path: 'body[0].text', a: '가온시', b: '가온군' }]);
});

test('A11 swapping rows changes cell content at the original addresses', async () => {
  const differences = await mutate(source, main, xml =>
    xml.replace(/(<w:tr>[\s\S]*?<\/w:tr>)(<w:tr>[\s\S]*?<\/w:tr>)/, '$2$1'));
  assert.equal(differences.length, 4);
  assert.deepEqual(differences[0], { path: 'body[1].cells[0].content[0].text', a: '구분', b: '도서관' });
});

test('A11 dropping a horizontal span cannot pass with identical cell text', async () => {
  const differences = await mutate(fixture('sihaeng'), main, xml =>
    xml.replace(/<w:gridSpan w:val="(?:[2-9]|\d{2,})"\/>/, ''));
  assert.ok(differences.some(d => d.path.endsWith('.cs') && d.b === 1));
});

test('A11 a missing vertical continuation shortens a row span', async () => {
  const differences = await mutate(fixture('a'), main, xml =>
    xml.replace('<w:vMerge w:val="continue"/>', ''));
  assert.ok(differences.some(d => d.path.endsWith('.rs') && d.a > d.b));
});

test('A11 removing a footer reference leaves an orphan part, not a printed footer', async () => {
  const differences = await mutate(source, main, xml => xml.replace(/<w:footerReference [^>]*\/>/, ''));
  assert.deepEqual(differences, [{ path: 'footer.length', a: 1, b: 0 }]);
});

test('A11 header text is read from the referenced part', async () => {
  const differences = await mutate(source, 'word/header1.xml', xml => xml.replace('안내', '안건'));
  assert.deepEqual(differences, [{ path: 'header[0].text', a: '안내', b: '안건' }]);
});

test('A11 nested cells remain distinct, including when concatenated text is unchanged', async () => {
  const nested = table([['가온시', '해든군']]);
  const input = hwpx(paragraph(table([['안내']]).replace('<hp:t>안내</hp:t>', nested)));
  const differences = await mutate(input, main, xml => xml.replace('가온시', '가온').replace('해든군', '시해든군'));
  assert.equal(differences.length, 2);
  assert.equal(differences[1].path, 'body[0].cells[0].content[0].cells[1].content[0].text');
});

test('A11 table dimensions, addresses and spans are compared independently of text', async () => {
  const { content } = await readHwpxContent(source);
  const other = structuredClone(content);
  const grid = other.find(block => block.kind === 'table');
  grid.rows++;
  grid.cols++;
  grid.cells[0].r++;
  grid.cells[0].c++;
  grid.cells[0].rs++;
  grid.cells[0].cs++;
  const { differences } = compareContent(content, other);
  assert.deepEqual(differences.map(d => d.path.split('.').at(-1)), ['rows', 'cols', 'r', 'c', 'rs', 'cs']);
});

test('A11 only whitespace is discarded, ordered differences stop at twenty', () => {
  const p = text => ({ kind: 'p', where: 'body', text });
  assert.equal(compareContent([p('가\t온\n시'), p(' ')], [p('가온\u00a0시')]).equal, true);
  assert.equal(compareContent([p('가')], [p('가'.normalize('NFD'))]).equal, false);
  assert.equal(compareContent([p('123')], [p('124')]).equal, false);
  assert.equal(compareContent([p('가'), p('나')], [p('나'), p('가')]).equal, false);
  const first = Array.from({ length: 40 }, (_, i) => p('가' + i));
  const second = Array.from({ length: 40 }, (_, i) => p('나' + i));
  const result = compareContent(first, second);
  assert.equal(result.equal, false);
  assert.equal(result.differences.length, 20);
  assert.equal(result.differences.at(-1).path, 'body[19].text');
});

function documentWith(inline) {
  const entries = new Map();
  const namespace = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  put(entries, main, '<w:document xmlns:w="' + namespace + '"><w:body><w:p>' + inline
    + '</w:p></w:body></w:document>');
  return writeZip(entries);
}

test('A10 reader ignores only page fields, including cached and split instructions', async () => {
  const xml = '<w:r><w:t>12</w:t></w:r>'
    + '<w:fldSimple w:instr=" PAGE "><w:r><w:t>9</w:t></w:r></w:fldSimple>'
    + '<w:r><w:fldChar w:fldCharType="begin"/><w:instrText>NU</w:instrText></w:r>'
    + '<w:r><w:instrText>MPAGES</w:instrText><w:fldChar w:fldCharType="separate"/></w:r>'
    + '<w:r><w:t>10</w:t><w:fldChar w:fldCharType="end"/></w:r>'
    + '<w:fldSimple w:instr="DATE"><w:r><w:t>13</w:t></w:r></w:fldSimple>'
    + '<w:hyperlink><w:r><w:t>가온시</w:t></w:r></w:hyperlink>';
  const result = await readDocxContent(documentWith(xml));
  assert.deepEqual(result.content, [{ kind: 'p', where: 'body', text: '1213가온시' }]);
  assert.deepEqual(result.unread, []);
});

test('A10 reader identifies unhandled notes and text boxes instead of certifying equality', async () => {
  const xml = '<w:r><w:footnoteReference w:id="2"/><w:endnoteReference w:id="3"/>'
    + '<w:drawing><w:txbxContent><w:p><w:r><w:t>해든군</w:t></w:r></w:p>'
    + '</w:txbxContent></w:drawing></w:r>';
  const result = await readDocxContent(documentWith(xml));
  assert.deepEqual(result.unread, [
    { what: '각주', count: 1 }, { what: '미주', count: 1 }, { what: '글상자', count: 1 },
  ]);
  assert.equal(compareContent(result, result).equal, false);
});
