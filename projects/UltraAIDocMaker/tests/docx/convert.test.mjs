import assert from 'node:assert/strict';
import test from 'node:test';
import { readZip, writeZip } from '../../skills/ultra-ai-doc-maker/lib/adapters/zip.mjs';
import { readHwpxContent } from '../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs';
import { hwpxToDocx } from '../../skills/ultra-ai-doc-maker/lib/docx/convert.mjs';
import { readDocxContent } from '../../skills/ultra-ai-doc-maker/lib/docx/content.mjs';
import { compareContent } from '../../skills/ultra-ai-doc-maker/lib/docx/parity.mjs';
import {
  allText, checkDocx, fixture, hwpx, paragraph, part, put, roundTrip, section, table, text,
} from './helpers.mjs';

test('A10 floating tables retain their anchors among runs and adjacent tables', async () => {
  const first = table([['둘']], true);
  const second = table([['넷']], true);
  const third = table([['다섯']], true);
  const input = hwpx(paragraph('<hp:t>하나</hp:t>' + first + '<hp:t>셋</hp:t>'
    + second + third + '<hp:t>여섯</hp:t>').replace('<hp:p ', '<hp:p pageBreak="1" '));
  const { after, lost, document } = await roundTrip(input);
  assert.equal(allText(after.content), '하나둘셋넷다섯여섯');
  assert.equal(document.match(/<w:pageBreakBefore/g).length, 1);
  assert.deepEqual(lost, [{ what: '표의 떠 있는 위치', text: false, count: 3 }]);
});

test('A10 tabs, line breaks, literal field names, punctuation, character spacing and properties', async () => {
  const literal = '<hp:t>공문 * _ | &lt; # ~ $ \\ &amp;<hp:tab/>가<hp:lineBreak/>나'
    + '<hp:nbSpace/>다<hp:fwSpace/>라<hp:hyphen/>마</hp:t>';
  const body = paragraph(literal) + paragraph('<hp:t>CURRENT</hp:t>') + paragraph('<hp:t>SECTION</hp:t>');
  const input = hwpx(body, entries => {
    const path = 'Contents/content.hpf';
    put(entries, path, text(entries, path).replace('<opf:metadata>', '<opf:metadata>'
      + '<opf:title>가온시</opf:title>'
      + '<opf:meta name="description" content="text">점검 &amp; 협조</opf:meta>'
      + '<opf:meta name="keyword" content="text">해든군, 공문</opf:meta>'));
    const header = 'Contents/header.xml';
    put(entries, header, text(entries, header).replace(/<hh:spacing hangul="[^"]*"/, '<hh:spacing hangul="-5"'));
  });
  const { after, entries, document } = await roundTrip(input);
  const printed = after.content.filter(block => block.text);
  assert.equal(printed[0].text, '공문 * _ | < # ~ $ \\ &\t가\n나\u00a0다\u2007라-마');
  assert.deepEqual(printed.slice(1).map(p => p.text), ['CURRENT', 'SECTION']);
  assert.match(document, /<w:spacing w:val="-12"/);
  const props = text(entries, 'docProps/core.xml');
  assert.match(props, /<dc:title>가온시<\/dc:title>/);
  assert.match(props, /<dc:description>점검 &amp; 협조<\/dc:description>/);
  assert.match(props, /<cp:keywords>해든군, 공문<\/cp:keywords>/);
});

test('A10 picture data and display size come from the package and manifest', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const image = '<hp:pic><hp:sz width="7200" height="3600"/><hp:pos treatAsChar="1"/>'
    + '<hc:img binaryItemIDRef="asset"/></hp:pic>';
  const body = paragraph('<hp:t>앞</hp:t>' + image + '<hp:t>뒤</hp:t>');
  const input = hwpx(body, entries => {
    entries.set('BinData/dot.png', png);
    const path = 'Contents/content.hpf';
    put(entries, path, text(entries, path).replace('<opf:manifest>',
      '<opf:manifest><opf:item id="asset" href="BinData/dot.png" media-type="image/png"/>'));
  });
  const { entries, lost, document } = await roundTrip(input);
  assert.deepEqual(lost, []);
  const filename = [...entries.keys()].find(key => /^word\/media\/.+\.png$/.test(key));
  assert.deepEqual(Buffer.from(entries.get(filename)), png);
  assert.match(document, /앞[\s\S]*<wp:extent cx="914400" cy="457200"[\s\S]*뒤/);
  assert.ok(text(entries, 'word/_rels/document.xml.rels').includes(filename.slice(5)));
  const missing = await hwpxToDocx(hwpx(body));
  assert.deepEqual(missing.lost, [{ what: '그림', count: 1, text: false }]);
});

test('A10 cover keeps printed headers and footers while hiding the page field', async () => {
  const control = '<hp:ctrl><hp:pageNum pos="TOP_RIGHT"/><hp:pageHiding hidePageNum="1"/></hp:ctrl>';
  const header = part('header', '가온시');
  const footer = part('footer', '해든군');
  const input = hwpx(paragraph(header + footer + control + '<hp:t>표지</hp:t>'));
  const { entries, after } = await roundTrip(input);
  assert.match(text(entries, 'word/header1.xml'), /가온시[\s\S]*PAGE/);
  assert.match(text(entries, 'word/header2.xml'), /가온시/);
  assert.doesNotMatch(text(entries, 'word/header2.xml'), /PAGE/);
  assert.match(text(entries, 'word/footer2.xml'), /해든군/);
  assert.deepEqual(after.content.filter(p => p.text && p.where !== 'body').map(p => p.text), ['가온시', '해든군']);
});

test('A10 sections follow the spine and keep their page setup, header and footer', async () => {
  const landscape = '<hp:secPr><hp:pagePr width="50000" height="70000" landscape="NARROWLY">'
    + '<hp:margin top="4000" header="2000" bottom="3000" footer="500" left="1000" gutter="1000" right="3000"/>'
    + '</hp:pagePr></hp:secPr>';
  const last = paragraph(part('header', '가온시') + part('footer', '끝') + '<hp:t>두 번째</hp:t>');
  const first = paragraph(landscape + part('header', '해든군') + part('footer', '시작') + '<hp:t>첫 번째</hp:t>');
  const input = hwpx(last, entries => {
    const path = 'Contents/content.hpf';
    put(entries, 'Contents/section12.xml', section(first));
    put(entries, path, text(entries, path)
      .replace('<opf:manifest>', '<opf:manifest><opf:item id="x" href="Contents/section12.xml"/>')
      .replace('<opf:spine>', '<opf:spine><opf:itemref idref="x"/>'));
  });
  const { document, after } = await roundTrip(input);
  assert.equal(document.match(/<w:sectPr>/g).length, 2);
  assert.match(document, /<w:pgSz w:w="14000" w:h="10000" w:orient="landscape"/);
  assert.match(document, /<w:pgMar w:top="1200" w:right="600" w:bottom="700" w:left="400"/);
  assert.equal(allText(after.content.filter(item => item.where === 'body')), '첫번째두번째');
});

test('A10 gradient approximated with its first stop is only a warning', async () => {
  const input = hwpx(paragraph(table([['가온시']])), entries => {
    const path = 'Contents/header.xml';
    const gradient = '<hc:fillBrush><hc:gradation><hc:color value="#113355"/>'
      + '<hc:color value="#334455"/></hc:gradation></hc:fillBrush>';
    put(entries, path, text(entries, path).replace('</hh:borderFill>', gradient + '</hh:borderFill>'));
  });
  const { lost, document } = await roundTrip(input);
  assert.deepEqual(lost, [{ what: '셀의 그라데이션', count: 1, text: false }]);
  assert.match(document, /<w:shd w:fill="113355"/);
});

const unsupported = [
  ['수식 “1+2”', '<hp:equation><hp:script>1+2</hp:script></hp:equation>'],
  ['지원하지 않는 개체', '<hp:dutmal><hp:mainText>본말</hp:mainText><hp:subText>덧말</hp:subText></hp:dutmal>'],
  ['지원하지 않는 문자', '<hp:t><hp:custom>문자</hp:custom></hp:t>'],
  ['옮기지 못한 글자', '<hp:fieldBegin><hp:t>기타 문구</hp:t></hp:fieldBegin>'],
];
for (const [what, item] of unsupported) {
  test('A10 text loss must fail even when the supported body matches: ' + what, async () => {
    const input = hwpx(paragraph('<hp:t>본문</hp:t>' + item + item));
    const before = await readHwpxContent(input);
    const { bytes, lost } = await hwpxToDocx(input);
    await checkDocx(bytes);
    const after = await readDocxContent(bytes);
    assert.equal(compareContent(before.content, after.content).equal, true);
    assert.deepEqual(lost, [{ what, count: 2, text: true }]);
    assert.equal(compareContent(before, { ...after, lost }).equal, false);
  });
}

test('A10 malformed XML, absent main parts and unsafe table sizes fail safely', async () => {
  const entries = readZip(fixture('notice'));
  await assert.rejects(readDocxContent(fixture('notice')), { code: 'bad-file' });
  entries.delete('Contents/header.xml');
  await assert.rejects(hwpxToDocx(writeZip(entries)), { code: 'bad-file' });
  await assert.rejects(hwpxToDocx(hwpx('<hp:p>')), { code: 'bad-file' });
  const huge = paragraph(table([['가']]).replace('colSpan="1"', 'colSpan="999999999"'));
  await assert.rejects(hwpxToDocx(hwpx(huge)), { code: 'too-large' });
});

test('A10 a header anchor between text runs leaves both fragments in order', async () => {
  const body = '<hp:t>앞</hp:t>' + part('header', '가온시') + '<hp:t>뒤</hp:t>';
  const { after } = await roundTrip(hwpx(paragraph(body)));
  assert.deepEqual(after.content.filter(p => p.where === 'body' && p.text).map(p => p.text), ['앞', '뒤']);
});

test('A10 a page number in a footer table is hidden on the first page alone', async () => {
  const cells = table([['가온시', '번호']]).replace('<hp:t>번호</hp:t>', '<hp:ctrl><hp:autoNum numType="PAGE"/></hp:ctrl>');
  const footer = '<hp:ctrl><hp:footer><hp:subList>' + paragraph(cells)
    + '</hp:subList></hp:footer><hp:pageHiding hidePageNum="1"/></hp:ctrl>';
  const { entries } = await roundTrip(hwpx(paragraph(footer + '<hp:t>본문</hp:t>')));
  assert.match(text(entries, 'word/footer1.xml'), /PAGE/);
  assert.match(text(entries, 'word/footer2.xml'), /가온시/);
  assert.doesNotMatch(text(entries, 'word/footer2.xml'), /PAGE/);
});

test('A10 inactive alternative text is neither printed nor reported as lost', async () => {
  const choice = '<hp:switch><hp:case><hp:t>대체</hp:t></hp:case>'
    + '<hp:default><hp:t>기본</hp:t></hp:default></hp:switch>';
  const { lost, after } = await roundTrip(hwpx(paragraph(choice)));
  assert.deepEqual(lost, []);
  assert.equal(allText(after.content), '기본');
});

test('A10 unsupported automatic numbers are flagged even without a literal text node', async () => {
  const control = '<hp:ctrl><hp:autoNum numType="FIGURE" num="1"/></hp:ctrl>';
  const { lost, bytes } = await hwpxToDocx(hwpx(paragraph('<hp:t>그림</hp:t>' + control)));
  assert.deepEqual(lost, [{ what: '자동 번호', count: 1, text: true }]);
  await checkDocx(bytes);
});

test('A10 equal odd and even headers still count as two declared parts', async () => {
  const base = part('header', '가온시');
  const odd = base.replace('<hp:header>', '<hp:header applyPageType="ODD">');
  const even = base.replace('<hp:header>', '<hp:header applyPageType="EVEN">');
  const input = hwpx(paragraph(odd + even + '<hp:t>본문</hp:t>'));
  const { entries, after } = await roundTrip(input);
  assert.match(text(entries, 'word/settings.xml'), /<w:evenAndOddHeaders/);
  assert.equal(after.content.filter(p => p.where === 'header' && p.text === '가온시').length, 2);
});
