import assert from 'node:assert/strict';
import test from 'node:test';
import { writeZip } from '../../skills/ultra-ai-doc-maker/lib/adapters/zip.mjs';
import { hwpxToDocx } from '../../skills/ultra-ai-doc-maker/lib/docx/convert.mjs';
import { readDocxContent } from '../../skills/ultra-ai-doc-maker/lib/docx/content.mjs';
import { readHwpxContent } from '../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs';
import { compareContent } from '../../skills/ultra-ai-doc-maker/lib/docx/parity.mjs';
import { allText, checkDocx, hwpx, paragraph, put, table, text } from './helpers.mjs';

const main = 'word/document.xml';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const brush = (color, alpha = 0) =>
  '<hc:fillBrush><hc:winBrush faceColor="' + color + '" alpha="' + alpha + '"/></hc:fillBrush>';
const box = (fill, pos = '') => '<hp:rect textWrap="IN_FRONT_OF_TEXT"><hp:sz width="16536" height="2848"/>'
  + pos + fill + '<hp:drawText><hp:subList>' + paragraph('<hp:t>제목</hp:t>')
  + '</hp:subList></hp:drawText></hp:rect>';

function source(body, edit, extra) {
  return hwpx(body, entries => {
    const header = 'Contents/header.xml';
    if (edit) put(entries, header, edit(text(entries, header)));
    extra?.(entries);
  });
}

const white = h => h.replace('textColor="#000000"', 'textColor="#FFFFFF"');
function shaded(fill) {
  return h => h.replace('</hh:borderFills>', '<hh:borderFill id="93">' + fill + '</hh:borderFill></hh:borderFills>');
}
function cell(fill) {
  return source(paragraph(table([['가온시']]).replace('borderFillIDRef="1"', 'borderFillIDRef="93"')), shaded(fill));
}

async function convert(input) {
  const before = await readHwpxContent(input);
  const { bytes, lost } = await hwpxToDocx(input);
  const { entries } = await checkDocx(bytes);
  const doc = text(entries, main);
  const after = await readDocxContent(bytes);
  return { before, entries, doc, after, lost };
}

function same(result) {
  assert.deepEqual(compareContent(result.before, { ...result.after, lost: result.lost }),
    { equal: true, differences: [] });
}

async function obscured(sample, replacement) {
  const { entries, doc, before } = sample;
  assert.notEqual(replacement, doc);
  put(entries, main, replacement);
  const changed = await readDocxContent(writeZip(entries));
  const result = compareContent(before, changed);
  assert.equal(result.equal, false);
  assert.ok(result.differences.some(d => d.path.includes('visibility') && d.b?.what));
}

for (const [color, alpha] of [['#FF000000', 0], ['#ABCDEF', 255], ['#80112233', 0]]) {
  test('A10 transparent and translucent fills: ' + color + '/' + alpha, async () => {
    const sample = await convert(cell(brush(color, alpha)));
    if (color.startsWith('#80')) assert.match(sample.doc, /w:fill="889199"/i);
    else assert.doesNotMatch(sample.doc, /<w:shd /);
    same(sample);
  });
}

test('A10 auto and none inherit the effective background without black fill', async () => {
  for (const color of ['none', 'auto']) {
    const sample = await convert(cell(brush(color)));
    assert.doesNotMatch(sample.doc, /<w:shd /);
    same(sample);
  }
});

test('A10 white box title retains its background and removing it fails parity', async () => {
  const sample = await convert(source(paragraph(box(brush('#A6A7D8'))), white));
  assert.match(sample.doc, /<w:pPr>[\s\S]*?w:fill="A6A7D8"/);
  same(sample);
  await obscured(sample, sample.doc.replaceAll('A6A7D8', 'FFFFFF'));
});

test('A11 new white on white in just one run fails without changing text', async () => {
  const sample = await convert(hwpx(paragraph('<hp:t>가온시</hp:t><hp:t>해든군</hp:t>')));
  await obscured(sample, sample.doc.replace('w:color w:val="000000"', 'w:color w:val="FFFFFF"'));
});

test('A11 nested cell inherits outer cell background', async () => {
  const inner = table([['가온시']]);
  const outer = table([['내용']]).replace('borderFillIDRef="1"', 'borderFillIDRef="93"')
    .replace('<hp:t>내용</hp:t>', inner);
  const sample = await convert(source(paragraph(outer), shaded(brush('#F0F0F0'))));
  same(sample);
  await obscured(sample, sample.doc.replace('F0F0F0', '000000'));
});

for (const [kind, change] of [
  ['page', xml => xml.replace('<w:body>', '<w:background w:color="000000"/><w:body>')],
  ['paragraph', xml => xml.replace('<w:pPr>', '<w:pPr><w:shd w:fill="000000"/>')],
  ['run', xml => xml.replace('<w:rPr>', '<w:rPr><w:shd w:fill="000000"/>')],
  ['highlight', xml => xml.replace('<w:rPr>', '<w:rPr><w:highlight w:val="black"/>')],
]) {
  test('A11 invisible text from ' + kind + ' background is detected', async () => {
    const sample = await convert(hwpx(paragraph('<hp:t>원문</hp:t>')));
    await obscured(sample, change(sample.doc));
  });
}

test('A10 original white text on white is disclosed, but is not a new loss', async () => {
  const sample = await convert(source(paragraph('<hp:t>원문</hp:t>'), white));
  same(sample);
  assert.ok(sample.lost.some(item => !item.text && item.what.includes('원본')));
});

test('A10 paragraph and character shading, with highlight taking precedence', async () => {
  const input = source(paragraph('<hp:t>가온시</hp:t>'), h => white(shaded(brush('#123456'))(h))
    .replace('<hh:border borderFillIDRef="1"', '<hh:border borderFillIDRef="93"')
    .replace('shadeColor="none"', 'shadeColor="#234567"'));
  const sample = await convert(input);
  assert.match(sample.doc, /w:fill="123456"/);
  assert.match(sample.doc, /w:fill="234567"/);
  same(sample);
  await obscured(sample, sample.doc.replace('<w:rPr>', '<w:rPr><w:highlight w:val="white"/>'));
});

test('A10 exact line heights below 85 percent of the printed font expand', async () => {
  const sample = await convert(source(paragraph('<hp:t>제목</hp:t>'), h =>
    h.replace('type="PERCENT" value="160"', 'type="PERCENT" value="80"')));
  assert.match(sample.doc, /w:line="192" w:lineRule="atLeast"/);
  same(sample);
});

test('A10 certificate background floats behind the text at its original offsets', async () => {
  const pic = '<hp:pic textWrap="BEHIND_TEXT"><hp:sz width="39646" height="51900"/>'
    + '<hp:pos treatAsChar="0" vertRelTo="PARA" horzRelTo="COLUMN" vertOffset="1364" horzOffset="4272"/>'
    + '<hc:img binaryItemIDRef="dot"/></hp:pic>';
  const sample = await convert(source(paragraph(pic) + paragraph('<hp:t>상장</hp:t>'), null,
    e => e.set('BinData/dot.png', png)));
  assert.match(sample.doc, /<wp:anchor [^>]*behindDoc="(?:1|true)"/);
  assert.match(sample.doc, /<wp:wrapNone\/>/);
  assert.match(sample.doc, /<wp:positionH relativeFrom="column"><wp:posOffset>542544/);
  assert.match(sample.doc, /<wp:positionV relativeFrom="paragraph"><wp:posOffset>173228/);
  assert.doesNotMatch(sample.doc, /<wp:inline/);
  same(sample);
});

test('A10 a form label anchored to the paper stays at its top coordinates', async () => {
  const pos = '<hp:pos treatAsChar="0" vertRelTo="PAPER" horzRelTo="PAPER" vertAlign="TOP" '
    + 'horzAlign="LEFT" vertOffset="2939" horzOffset="4583"/>';
  const sample = await convert(hwpx(paragraph('<hp:t>본문</hp:t>') + paragraph(box('', pos))));
  const frame = sample.doc.match(/<w:framePr [^>]+>/)?.[0] ?? '';
  for (const attribute of ['w:x="917"', 'w:y="588"', 'w:hAnchor="page"', 'w:vAnchor="page"']) {
    assert.ok(frame.includes(attribute));
  }
  same(sample);
});

for (const [what, control, label] of [
  ['WordArt', '<hp:textart text="해든군"/>', '해든군'],
  ['selected combo', '<hp:comboBox selectedValue="2"><hp:listItem displayText="갑" value="1"/>'
    + '<hp:listItem displayText="을" value="2"/></hp:comboBox>', '을'],
  ['typed combo', '<hp:comboBox selectedValue="가온시"/>', '가온시'],
]) {
  test('A10 printed ' + what + ' has an exact position in the text', async () => {
    const sample = await convert(hwpx(paragraph('<hp:t>앞</hp:t>' + control + '<hp:t>뒤</hp:t>')));
    assert.equal(allText(sample.after.content), '앞' + label + '뒤');
    same(sample);
  });
}

test('A11 joining two paragraphs across a footnote anchor changes physical boundaries', async () => {
  const note = '<hp:ctrl><hp:footNote number="1"><hp:subList>' + paragraph('<hp:t>근거</hp:t>')
    + '</hp:subList></hp:footNote></hp:ctrl>';
  const sample = await convert(hwpx(paragraph('<hp:t>첫째</hp:t>' + note) + paragraph('<hp:t>둘째</hp:t>')));
  same(sample);
  const merged = sample.doc.replace(/<\/w:p><w:p><w:pPr>.*?<\/w:pPr>/, '');
  assert.notEqual(merged, sample.doc);
  put(sample.entries, main, merged);
  const changed = await readDocxContent(writeZip(sample.entries));
  assert.equal(compareContent(sample.before, changed).equal, false);
});

function master(extra = '') {
  const page = '<hp:secPr><hp:pagePr width="59528" height="84188"/>'
    + '<hp:masterPage idRef="masterpage0"/><hp:masterPage idRef="masterpage0"/></hp:secPr>';
  const field = '<hp:ctrl><hp:autoNum numType="PAGE" num="1"/></hp:ctrl>';
  const bottom = '<hp:rect><hp:pos treatAsChar="0" vertAlign="BOTTOM" vertRelTo="PAPER"/>'
    + '<hp:drawText><hp:subList>' + paragraph('<hp:t>아래 </hp:t>' + field + '<hp:t> 쪽</hp:t>')
    + '</hp:subList></hp:drawText></hp:rect>';
  const doc = '<masterPage xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph" id="masterpage0" type="BOTH">'
    + '<hp:subList>' + paragraph('<hp:t>위쪽</hp:t>') + paragraph(bottom) + extra + '</hp:subList></masterPage>';
  return source(paragraph(page + '<hp:t>본문</hp:t>'), null, entries => {
    const path = 'Contents/content.hpf';
    put(entries, path, text(entries, path).replace('</opf:manifest>',
      '<opf:item id="masterpage0" href="Contents/masterpage0.xml" media-type="application/xml"/></opf:manifest>'));
    put(entries, 'Contents/masterpage0.xml', doc);
  });
}

test('A10 a referenced master page prints once, including a dynamic footer field', async () => {
  const sample = await convert(master());
  assert.equal(allText(sample.after.content.filter(p => p.where === 'header')), '위쪽');
  assert.equal(allText(sample.after.content.filter(p => p.where === 'footer')), '아래쪽');
  assert.match(text(sample.entries, 'word/footer1.xml'), /아래 [\s\S]*w:instr="PAGE"[\s\S]* 쪽/);
  same(sample);
});

test('A11 a missing master is named as unread text', async () => {
  const input = source(paragraph('<hp:secPr><hp:masterPage idRef="absent"/></hp:secPr><hp:t>본문</hp:t>'));
  const sample = await convert(input);
  assert.ok(sample.lost.some(item => item.text && item.what.includes('바탕쪽')));
  assert.equal(compareContent(sample.before, sample.after).equal, false);
});

test('A10 the page colour is used behind white letters', async () => {
  const page = '<hp:secPr><hp:pageBorderFill type="BOTH" fillArea="PAPER" borderFillIDRef="93"/></hp:secPr>';
  const sample = await convert(source(paragraph(page + '<hp:t>가온시</hp:t>'),
    h => white(shaded(brush('#112244'))(h))));
  assert.match(sample.doc, /<w:background w:color="112244"/);
  same(sample);
  await obscured(sample, sample.doc.replace('112244', 'FFFFFF'));
});

test('A11 a character style can hide a run without a direct vanish property', async () => {
  const sample = await convert(hwpx(paragraph('<hp:t>가온시</hp:t>')));
  const styles = 'word/styles.xml';
  put(sample.entries, styles, text(sample.entries, styles).replace('</w:styles>',
    '<w:style w:type="character" w:styleId="Hidden"><w:rPr><w:vanish/></w:rPr></w:style></w:styles>'));
  await obscured(sample, sample.doc.replace('<w:rPr>', '<w:rPr><w:rStyle w:val="Hidden"/>'));
});

test('A10 automatic foreground switches to white against an opaque dark background', async () => {
  const input = source(paragraph(box(brush('#000000'))), h => h.replace('textColor="#000000"', 'textColor="auto"'));
  const sample = await convert(input);
  assert.match(sample.doc, /<w:color w:val="FFFFFF"/);
  assert.ok(!sample.lost.some(item => item.what.includes('원본에서 글자색')));
  same(sample);
});

test('A10 translucent character shading is composited over the box instead of the page', async () => {
  const input = source(paragraph(box(brush('#000000'))), h =>
    white(h).replace('shadeColor="none"', 'shadeColor="#80FFFFFF"'));
  const sample = await convert(input);
  assert.match(sample.doc, /w:fill="7F7F7F"/);
  same(sample);
});

test('A11 a faint white-on-nearly-white edit is reported by character offset', async () => {
  const sample = await convert(hwpx(paragraph('<hp:t>해든군 </hp:t><hp:t>제목</hp:t>')));
  const xml = sample.doc.replace(/(<w:color w:val="000000".*?<w:color w:val=")000000"/, '$1FEFEFE"');
  put(sample.entries, main, xml);
  const result = compareContent(sample.before, await readDocxContent(writeZip(sample.entries)));
  assert.equal(result.equal, false);
  assert.equal(result.differences[0].path, 'visibility.body[3]');
});

test('A11 a change in header or footer contrast cannot pass', async () => {
  const sample = await convert(master());
  same(sample);
  const name = 'word/header1.xml';
  put(sample.entries, name, text(sample.entries, name).replace('w:color w:val="000000"', 'w:color w:val="FFFFFF"'));
  const changed = await readDocxContent(writeZip(sample.entries));
  const result = compareContent(sample.before, changed);
  assert.ok(result.differences.some(item => item.path.startsWith('visibility.header.')));
});

test('A10 master IDs and PAGE field offsets survive the DOCX reading', async () => {
  const { after } = await convert(master());
  const top = after.content.find(p => p.text === '위쪽');
  const bottom = after.content.find(p => p.text === '아래  쪽');
  assert.equal(top.masterPage, 'masterpage0');
  assert.equal(bottom.masterPage, 'masterpage0');
  assert.deepEqual(bottom.pageNumbers, [{ offset: 3, format: 'DIGIT' }]);
  assert.ok(after.content.indexOf(top) < after.content.findIndex(p => p.text === '본문'));
});

test('A10 private characters stay in the document with a located warning', async () => {
  const code = String.fromCodePoint(0xf0032);
  const sample = await convert(hwpx(paragraph('<hp:t>가' + code + code + '</hp:t>')));
  assert.equal(sample.after.content[0].text, '가' + code + code);
  assert.deepEqual(sample.after.warnings, [
    { what: '전용 문자 U+F0032', where: 'body', path: 'content[0].text', offset: 1, count: 2 },
  ]);
  same(sample);
});
