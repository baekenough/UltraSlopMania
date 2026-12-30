import assert from 'node:assert/strict';
import test from 'node:test';
import { readZip, writeZip } from '../../skills/ultra-ai-doc-maker/lib/adapters/zip.mjs';
import { hwpxToDocx } from '../../skills/ultra-ai-doc-maker/lib/docx/convert.mjs';
import { readDocxContent } from '../../skills/ultra-ai-doc-maker/lib/docx/content.mjs';
import { readHwpxContent } from '../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs';
import { compareContent } from '../../skills/ultra-ai-doc-maker/lib/docx/parity.mjs';
import { allText, checkDocx, hwpx, paragraph, put, table, text } from './helpers.mjs';

const main = 'word/document.xml';
const header = 'Contents/header.xml';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const picture = '<hp:pic><hp:sz width="7200" height="7200"/><hc:img binaryItemIDRef="dot"/>'
  + '<hp:shapeComment>그림 설명</hp:shapeComment></hp:pic>';

function withHeader(body, change) {
  return hwpx(body, entries => put(entries, header, change(text(entries, header))));
}

function illustrated(data = png, extension = 'png') {
  const body = paragraph('<hp:t>가온시</hp:t>' + picture);
  return hwpx(body, entries => entries.set('BinData/dot.' + extension, data));
}

async function convert(input) {
  const output = await hwpxToDocx(input);
  const { entries } = await checkDocx(output.bytes);
  const doc = text(entries, main);
  const after = await readDocxContent(output.bytes);
  const before = await readHwpxContent(input);
  return { doc, entries, output, after, before, printed: allText(after.content) };
}

function verified({ before, after, output }) {
  assert.deepEqual(output.lost.filter(item => item.text), []);
  assert.deepEqual(compareContent(before, after), { equal: true, differences: [] });
}

test('A10 compose between runs and in controls retains all twelve circled labels', async () => {
  const labels = '①②③④⑤⑥⑦⑧⑨⑩⑪⑫';
  const parts = Array.from(labels, (label, index) => {
    const compose = '<hp:compose composeText="' + label + '" circleType="CHAR"/>';
    return index % 2 ? '<hp:ctrl>' + compose + '</hp:ctrl>' : compose;
  });
  const result = await convert(hwpx(paragraph('<hp:t>이름</hp:t>' + parts.join('') + '<hp:t>주소</hp:t>')));
  assert.equal(result.printed, '이름' + labels + '주소');
  verified(result);
});

test('A10 numbered paragraphs get one prefix each, including inside cells', async () => {
  const head = '<hh:numbering id="81" start="1"><hh:paraHead level="1" start="1" numFormat="DIGIT">'
    + '^1.</hh:paraHead></hh:numbering>';
  const body = paragraph('<hp:t>이름</hp:t>') + paragraph(table([['주소']])).replace('paraPrIDRef="0"', 'paraPrIDRef="1"');
  const input = withHeader(body, xml => xml
    .replace(/<hh:heading [^>]*\/>/, '<hh:heading type="NUMBER" level="0" idRef="81"/>')
    .replace('</hh:refList>', head + '</hh:refList>'));
  const result = await convert(input);
  assert.equal(result.printed, '1.이름2.주소');
  verified(result);
});

test('A10 checked and plain bullet marks survive conversion', async () => {
  const checked = paragraph('<hp:t>선택</hp:t>').replace('<hp:p ', '<hp:p checked="1" ');
  const input = withHeader(paragraph('<hp:t>확인</hp:t>') + checked, xml => xml
    .replace(/<hh:heading [^>]*\/>/, '<hh:heading type="BULLET" level="0" idRef="81"/>')
    .replace('</hh:refList>', '<hh:bullet id="81" char="☐" checkedChar="☑"><hh:paraHead checkable="1"/></hh:bullet></hh:refList>'));
  const result = await convert(input);
  assert.equal(result.printed, '☐확인☑선택');
  verified(result);
});

test('A10 an anchored text box keeps its border and nested content at the anchor', async () => {
  const inside = paragraph('<hp:t>직인</hp:t>') + paragraph(table([['해든군']]));
  const box = '<hp:container><hp:rect><hp:lineShape style="DASH" width="113" color="#224466"/>'
    + '<hp:drawText><hp:subList>' + inside + '</hp:subList></hp:drawText></hp:rect></hp:container>';
  const result = await convert(hwpx(paragraph('<hp:t>앞</hp:t>' + box + '<hp:t>뒤</hp:t>')));
  assert.equal(result.printed, '앞직인해든군뒤');
  assert.match(result.doc, /<w:pBdr>[\s\S]*w:val="dashed"[\s\S]*224466/);
  verified(result);
});

test('A10 picture descriptions and geometric shape comments are not printed text', async () => {
  const line = '<hp:line><hp:shapeComment>선입니다.</hp:shapeComment></hp:line>';
  const result = await convert(hwpx(paragraph(line + picture + '<hp:t>안내</hp:t>'),
    entries => entries.set('BinData/dot.png', png)));
  assert.equal(result.printed, '안내');
  assert.match(result.doc, /descr="그림 설명"/);
  verified(result);
});

test('A10 highlight and title marks are not text losses', async () => {
  const input = hwpx(paragraph('<hp:t><hp:titleMark ignore="1"/>가<hp:markpenBegin color="#FF0000"/>'
    + '온<hp:markpenEnd/>시</hp:t>'));
  const result = await convert(input);
  assert.equal(result.printed, '가온시');
  assert.match(result.doc, /w:fill="FF0000"/);
  verified(result);
});

test('A10 captions precede or follow their own table according to the side', async () => {
  function caption(side, label) {
    return '<hp:caption side="' + side + '"><hp:subList>' + paragraph('<hp:t>' + label + '</hp:t>')
      + '</hp:subList></hp:caption>';
  }
  const above = table([['하나']]).replace('</hp:tbl>', caption('TOP', '위') + '</hp:tbl>');
  const below = table([['둘']]).replace('</hp:tbl>', caption('BOTTOM', '아래') + '</hp:tbl>');
  const result = await convert(hwpx(paragraph(above + below)));
  assert.equal(result.printed, '위하나둘아래');
  verified(result);
});

test('A10 a tall inline picture does not have an exact line height', async () => {
  const result = await convert(illustrated());
  assert.match(result.doc, /<w:spacing [^>]*w:lineRule="atLeast"/);
  verified(result);
});

test('A10 a paragraph-relative floating table below its anchor follows the printed label', async () => {
  const grid = table([['업무인계인수서']], true).replace('<hp:pos ',
    '<hp:pos vertRelTo="PARA" vertAlign="TOP" vertOffset="2138" ');
  const result = await convert(hwpx(paragraph(grid + '<hp:t>[별지 제1호 서식]</hp:t>')));
  assert.equal(result.printed, '[별지제1호서식]업무인계인수서');
  verified(result);
});

test('A10 private-use arrow and square are readable without a symbol font', async () => {
  const result = await convert(hwpx(paragraph('<hp:t>앞\uf0e8뒤\uf0a7</hp:t>')));
  assert.doesNotMatch(result.printed, /[\ue000-\uf8ff]/u);
  assert.match(result.printed, /^앞[➔➜➞➨→➡]뒤[■▪]$/u);
  verified(result);
});

test('A11 hiding a run cannot pass equality', async () => {
  const input = hwpx(paragraph('<hp:t>가온시</hp:t>'));
  const { entries, before, doc } = await convert(input);
  put(entries, main, doc.replace('</w:rPr>', '<w:vanish/></w:rPr>'));
  const changed = await readDocxContent(writeZip(entries));
  assert.equal(compareContent(before, changed).equal, false);
});

test('A11 deleting a picture even with its media and relationship is detected', async () => {
  const { entries, before, after, doc } = await convert(illustrated());
  put(entries, main, doc.replace(/<w:drawing>[\s\S]*?<\/w:drawing>/, ''));
  const rels = 'word/_rels/document.xml.rels';
  put(entries, rels, text(entries, rels).replace(/<Relationship [^>]*Target="media\/[^>]+\/>/g, ''));
  for (const key of entries.keys()) if (key.startsWith('word/media/')) entries.delete(key);
  const changed = await readDocxContent(writeZip(entries));
  assert.equal(compareContent(after, changed).equal, false);
  assert.equal(compareContent(before, changed).equal, false);
});

test('A11 an image reference with missing bytes cannot pass equality', async () => {
  const { entries, before, after } = await convert(illustrated());
  for (const key of entries.keys()) if (key.startsWith('word/media/')) entries.delete(key);
  const changed = await readDocxContent(writeZip(entries));
  assert.equal(compareContent(after, changed).equal, false);
  assert.equal(compareContent(before, changed).equal, false);
});

for (const [tag, expected] of [['supscript', 'superscript'], ['subscript', 'subscript']]) {
  test('A10 baseline shift: ' + expected, async () => {
    const input = withHeader(paragraph('<hp:t>2</hp:t>'), xml =>
      xml.replace('</hh:charPr>', '<hh:' + tag + '/></hh:charPr>'));
    const result = await convert(input);
    assert.ok(result.doc.includes('<w:vertAlign w:val="' + expected + '"'));
    verified(result);
  });
}

test('A10 diagonal cell borders are preserved in both directions', async () => {
  const input = withHeader(paragraph(table([['표']])), xml => xml
    .replace(/<hh:slash [^>]+\/>/, '<hh:slash type="CENTER"/>')
    .replace(/<hh:backSlash [^>]+\/>/, '<hh:backSlash type="CENTER"/>')
    .replace('</hh:borderFill>', '<hh:diagonal type="SOLID" width="0.12 mm" color="#001122"/></hh:borderFill>'));
  const result = await convert(input);
  assert.match(result.doc, /<w:tl2br w:val="single"/);
  assert.match(result.doc, /<w:tr2bl w:val="single"/);
  verified(result);
});

test('A10 conflicting widths preserve each requested width and warn on a grid conflict', async () => {
  const source = table([['하나'], ['둘'], ['셋']]).replace('width="5000"', 'width="15000"');
  const result = await convert(hwpx(paragraph(source)));
  const widths = Array.from(result.doc.matchAll(/<w:tcW [^>]*w:w="(\d+)"/g), match => +match[1]);
  assert.deepEqual(widths, [3000, 1000, 1000]);
  assert.ok(result.output.lost.some(entry => !entry.text && entry.what.includes('너비')));
  verified(result);
});

for (const [ext, data] of [['tif', [73, 73, 42, 0, 8, 0, 0, 0]], ['wmf', [1, 0, 9, 0, 0, 3, 0, 0]]]) {
  test('A10 embed native ' + ext + ' payloads and declare their content type', async () => {
    const input = illustrated(Uint8Array.from(data), ext);
    const { bytes, lost } = await hwpxToDocx(input);
    const entries = readZip(bytes);
    const key = [...entries.keys()].find(name => name.startsWith('word/media/') && name.endsWith('.' + ext));
    assert.ok(key);
    assert.deepEqual(Array.from(entries.get(key)), data);
    assert.ok(text(entries, '[Content_Types].xml').includes('Extension="' + ext + '"'));
    assert.equal(lost.some(item => item.what === '그림'), false);
  });
}

test('A10 paired private-use digits in composed text become real circled numbers', async () => {
  const pairs = [0xf0292, 0xf0293, 0xf0294].map(code => String.fromCodePoint(0xf0289, code));
  const xml = pairs.map(pair => '<hp:compose circleType="CHAR" composeText="' + pair + '"/>').join('');
  const result = await convert(hwpx(paragraph(xml)));
  assert.equal(result.printed, '⑩⑪⑫');
  verified(result);
});

test('A10 grouped images keep every occurrence and use nonzero original dimensions', async () => {
  const group = picture.replace('<hp:sz width="7200" height="7200"/>',
    '<hp:curSz width="0" height="0"/><hp:orgSz width="7200" height="3600"/>');
  const input = hwpx(paragraph('<hp:container>' + group + group + '</hp:container>'),
    entries => entries.set('BinData/dot.png', png));
  const { doc, after } = await convert(input);
  assert.equal(after.pictures, 2);
  assert.equal(doc.match(/<wp:extent cx="914400" cy="457200"/g).length, 2);
});

test('A10 a positive offset does not reverse adjacent anchored tables without anchor text', async () => {
  const first = table([['직인']], true).replace('<hp:pos ',
    '<hp:pos vertRelTo="PARA" vertAlign="TOP" vertOffset="1527" ');
  const input = hwpx(paragraph(first + table([['가온시']]) + '<hp:t> </hp:t>'));
  const result = await convert(input);
  assert.equal(result.printed, '직인가온시');
  verified(result);
});

test('A11 a removed occurrence is caught even if the same image is still referenced', async () => {
  const input = hwpx(paragraph(picture + picture + '<hp:t>해든군</hp:t>'),
    entries => entries.set('BinData/dot.png', png));
  const { entries, doc, before, after } = await convert(input);
  assert.equal(after.pictures, 2);
  assert.equal([...entries.keys()].filter(k => /^word\/media\/.+/.test(k)).length, 1);
  put(entries, main, doc.replace(/<w:drawing>[\s\S]*?<\/w:drawing>/, ''));
  const changed = await readDocxContent(writeZip(entries));
  assert.equal(changed.pictures, 1);
  assert.equal(compareContent(before, changed).equal, false);
});

test('A11 stale image relationships expose deletion in files without custom properties', async () => {
  const { entries, doc } = await convert(illustrated());
  entries.delete('docProps/custom.xml');
  put(entries, main, doc.replace(/<w:drawing>[\s\S]*?<\/w:drawing>/, ''));
  const changed = await readDocxContent(writeZip(entries));
  assert.ok(changed.unread.some(item => item.what === '본문에서 빠진 그림'));
});

test('A10 an embedded checked control caption cannot silently disappear', async () => {
  const field = '<hp:checkBtn caption="동의함" value="CHECKED"/>';
  const { output } = await convert(hwpx(paragraph(field + '<hp:t>본문</hp:t>')));
  assert.ok(output.lost.some(item => item.text));
});

test('A10 disabled vanish does not hide visible characters', async () => {
  const { entries, doc, before } = await convert(hwpx(paragraph('<hp:t>가온시</hp:t>')));
  put(entries, main, doc.replace('</w:rPr>', '<w:vanish w:val="0"/></w:rPr>'));
  const visible = await readDocxContent(writeZip(entries));
  assert.equal(compareContent(before, visible).equal, true);
});

test('A10 use a common grid within 5 mm when a majority width would miss a minority row', async () => {
  const source = table([['가'], ['나'], ['다']]).replace('width="5000"', 'width="7200"');
  const result = await convert(hwpx(paragraph(source)));
  const column = Number(result.doc.match(/<w:gridCol w:w="(\d+)"/)[1]);
  for (const width of [1440, 1000]) assert.ok(Math.abs(column - width) * 25.4 / 1440 <= 5);
  assert.ok(!result.output.lost.some(entry => entry.what.includes('셀 너비')));
  verified(result);
});

for (const hiddenBy of ['deletion', 'hidden run']) {
  test('A11 a drawing in a ' + hiddenBy + ' is not a visible picture', async () => {
    const { entries, doc, before } = await convert(illustrated());
    const visible = doc.match(/<w:r>(?:(?!<\/w:r>)[\s\S])*?<w:drawing>[\s\S]*?<\/w:r>/)[0];
    const hidden = hiddenBy === 'deletion' ? '<w:del>' + visible + '</w:del>'
      : visible.replace('<w:r>', '<w:r><w:rPr><w:vanish/></w:rPr>');
    put(entries, main, doc.replace(visible, hidden));
    const changed = await readDocxContent(writeZip(entries));
    assert.equal(changed.pictures, 0);
    assert.equal(compareContent(before, changed).equal, false);
  });
}

test('A10 a page-bottom note remains below a floating table without room above for one line', async () => {
  const grid = table([['위촉장']], true).replace('<hp:pos ',
    '<hp:pos vertRelTo="PARA" vertAlign="TOP" vertOffset="176" ')
    .replace('<hp:tbl ', '<hp:tbl textWrap="TOP_AND_BOTTOM" ');
  const body = paragraph(grid + '<hp:t>용지 규격</hp:t>').replace(/<\/hp:p>$/,
    '<hp:linesegarray><hp:lineseg vertpos="72854" vertsize="900"/></hp:linesegarray></hp:p>');
  const result = await convert(hwpx(body));
  assert.equal(result.printed, '위촉장용지규격');
  verified(result);
});

test('A10 unsigned negative offsets do not move a table past the following line', async () => {
  const grid = table([['가온시']], true).replace('<hp:pos ',
    '<hp:pos vertRelTo="PARA" vertAlign="TOP" vertOffset="4294967096" ');
  const result = await convert(hwpx(paragraph(grid + '<hp:t>안내</hp:t>')));
  assert.equal(result.printed, '가온시안내');
  verified(result);
});

test('A10 circled anchor text can also precede a floating table', async () => {
  const grid = table([['해든군']], true).replace('<hp:pos ',
    '<hp:pos vertRelTo="PARA" vertAlign="TOP" vertOffset="2138" ');
  const result = await convert(hwpx(paragraph(grid + '<hp:compose composeText="①"/>')));
  assert.equal(result.printed, '①해든군');
  verified(result);
});

test('A10 an anchor between two tables keeps the first table before the second', async () => {
  const first = table([['첫 표']], true).replace('<hp:pos ',
    '<hp:pos vertRelTo="PARA" vertAlign="TOP" vertOffset="1527" ');
  const result = await convert(hwpx(paragraph(first + '<hp:t>서식</hp:t>' + table([['둘째 표']]))));
  assert.equal(result.printed, '서식첫표둘째표');
  verified(result);
});
