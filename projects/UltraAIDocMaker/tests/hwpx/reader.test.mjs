import test from 'node:test';
import assert from 'node:assert/strict';
import { readZip, writeZip } from '../../skills/ultra-ai-doc-maker/lib/adapters/zip.mjs';
import { parseXml, writeXml } from '../../skills/ultra-ai-doc-maker/lib/adapters/xml.mjs';
import { markdownToHwpx } from '../../skills/ultra-ai-doc-maker/lib/adapters/kordoc.mjs';
import { loadDependency } from '../../skills/ultra-ai-doc-maker/lib/setup/runtime.mjs';
import { openHwpx } from '../../skills/ultra-ai-doc-maker/lib/hwpx/package.mjs';
import { drawTextLists, generatedPrefixes, readHwpxContent } from '../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs';
import { checkHwpx } from '../../skills/ultra-ai-doc-maker/lib/hwpx/validate.mjs';
import { readDocxContent } from '../../skills/ultra-ai-doc-maker/lib/docx/content.mjs';

const encode = value => new TextEncoder().encode(value);
const layout = '<h:linesegarray><h:lineseg textpos="0"/></h:linesegarray>';
const p = value => '<h:p><h:run>' + value + '</h:run>' + layout + '</h:p>';
const text = value => '<h:t>' + value + '</h:t>';
const section = value => '<s:sec xmlns:s="urn:s" xmlns:h="urn:h">' + value + '</s:sec>';
const list = value => '<h:subList>' + value + '</h:subList>';
const para = (value, where = 'body') => ({ kind: 'p', text: value, where });

function cell(r, c, rs, cs, value) {
  return '<h:tc>' + list(value) +
    `<h:cellAddr rowAddr="${r}" colAddr="${c}"/><h:cellSpan rowSpan="${rs}" colSpan="${cs}"/></h:tc>`;
}

function tables() {
  const inner = '<h:tbl rowCnt="1" colCnt="1"><h:tr>' +
    cell(0, 0, 1, 1, p(text('안쪽'))) + '</h:tr></h:tbl>';
  const outer = '<h:tbl rowCnt="2" colCnt="3"><h:tr>' +
    cell(0, 0, 2, 1, p(text('세로'))) +
    cell(0, 1, 1, 2, p(text('앞') + inner + text('뒤'))) + '</h:tr><h:tr>' +
    cell(1, 1, 1, 1, p(text(''))) + cell(1, 2, 1, 1, p(text('마지막'))) + '</h:tr></h:tbl>';
  return p(outer);
}

function fixture() {
  const header = '<h:ctrl><h:header>' + list(p(text('머리말'))) + '</h:header></h:ctrl>';
  const footer = '<h:ctrl><h:footer>' + list(p(text('꼬리말'))) + '</h:footer></h:ctrl>';
  const runs = '<h:p><h:run>' + text('가온') + '</h:run><h:run>' +
    text('시<h:tab/>안내<h:lineBreak/>다음<h:nbSpace/>줄') + '</h:run></h:p>';
  const unknown = '<h:ctrl><h:endNote><h:other>지원하지 않는 미주 구조</h:other></h:endNote></h:ctrl>';
  const manifest = '<package><manifest><item id="one" href="Contents/section1.xml"/>' +
    '<item id="two" href="Contents/section0.xml"/></manifest>' +
    '<spine><itemref idref="one"/><itemref idref="two"/></spine></package>';
  return writeZip(new Map([
    ['BinData/그림.bin', Uint8Array.of(1, 0, 2, 255)],
    ['Contents/content.hpf', encode(manifest)],
    ['Contents/section0.xml', encode(section(p(text('둘째 구역') + unknown + unknown + footer)))],
    ['Contents/section1.xml', encode(section(p(header + text('첫 구역')) + runs + tables()))],
    ['mimetype', encode('application/hwp+zip')],
  ]));
}

test('A5: spine order, header and footer, merged and nested cells, text runs and unread objects', async () => {
  const { content, unread } = await readHwpxContent(fixture());
  assert.deepEqual(content.slice(0, 3), [
    para('머리말', 'header'), para('첫 구역'), para('가온시\t안내\n다음\u00a0줄'),
  ]);
  const nested = {
    kind: 'table', where: 'body', rows: 1, cols: 1,
    cells: [{ r: 0, c: 0, rs: 1, cs: 1, content: [para('안쪽')] }],
  };
  assert.deepEqual(content[3], {
    kind: 'table', where: 'body', rows: 2, cols: 3,
    cells: [
      { r: 0, c: 0, rs: 2, cs: 1, content: [para('세로')] },
      { r: 0, c: 1, rs: 1, cs: 2, content: [para('앞'), nested, para('뒤')] },
      { r: 1, c: 1, rs: 1, cs: 1, content: [para('')] },
      { r: 1, c: 2, rs: 1, cs: 1, content: [para('마지막')] },
    ],
  });
  assert.deepEqual(content.slice(4), [para('둘째 구역'), para('꼬리말', 'footer')]);
  assert.deepEqual(unread, [{ what: 'endNote', count: 2 }]);
});

test('A5: only an edited paragraph loses stale layout; untouched bytes and stored mimetype survive', async () => {
  const bytes = fixture();
  const before = readZip(bytes);
  const pkg = await openHwpx(bytes);
  const name = 'Contents/section1.xml';
  const doc = pkg.xml(name);
  const segments = doc.getElementsByTagNameNS('*', 'linesegarray').length;
  const node = Array.from(doc.getElementsByTagNameNS('*', 't')).find(n => n.textContent === '안쪽');
  node.textContent = '바꿈';
  pkg.setXml(name, doc);
  assert.equal(doc.getElementsByTagNameNS('*', 'linesegarray').length, segments - 1);
  assert.equal(node.parentNode.parentNode.getElementsByTagNameNS('*', 'linesegarray').length, 0);
  const saved = pkg.save();
  assert.equal(new TextDecoder().decode(saved.slice(30, 38)), 'mimetype');
  assert.deepEqual([...saved.slice(8, 10)], [0, 0]);
  const after = readZip(saved);
  assert.equal(after.size, before.size);
  for (const [path, entry] of before) {
    if (path !== name) assert.deepEqual(after.get(path), entry);
  }
  assert.match(new TextDecoder().decode(after.get(name)), /바꿈/);
  const reopened = await openHwpx(saved);
  reopened.setXml(name, reopened.xml(name));
  assert.deepEqual(readZip(reopened.save()), after);
});

test('SEC-13: clear repeated stale caches without reindexing siblings for each copy', async t => {
  const { Element } = await loadDependency('@xmldom/xmldom');
  const name = 'Contents/section0.xml';
  const entries = readZip(fixture());
  const lines = '<h:linesegarray>' + '<h:lineseg textpos="0"/>'.repeat(128) + '</h:linesegarray>';
  const edited = '<h:p><h:run>' + text('가온시') + '</h:run>' + layout.repeat(256) + '</h:p>';
  entries.set(name, encode(section(edited + '<h:p>' + text('유지') + lines + '</h:p>')));
  const pkg = await openHwpx(writeZip(entries));
  const doc = pkg.xml(name);
  doc.getElementsByTagNameNS('*', 't')[0].textContent = '해든군';
  const remove = t.mock.method(Element.prototype, 'removeChild');
  pkg.setXml(name, doc);
  assert.ok(remove.mock.callCount() < 4);
  assert.equal(doc.getElementsByTagNameNS('*', 'linesegarray').length, 1);
  pkg.setXml(name, doc);
  const saved = (await openHwpx(pkg.save())).xml(name);
  assert.equal(saved.getElementsByTagNameNS('*', 'lineseg').length, 128);
  assert.equal(saved.documentElement.textContent, '해든군유지');
});

test('A5: XML accepts predefined escapes and CDATA, rejects DTDs, undeclared entities and broken syntax', () => {
  const xml = '<a>가&amp;온&#x21;<![CDATA[<&>]]></a>';
  assert.equal(parseXml(writeXml(parseXml(xml))).documentElement.textContent, '가&온!<&>');
  for (const text of [
    '<!DOCTYPE a><a/>', '<!DOCTYPE a [<!ENTITY e "가">]><a>&e;</a>', '<a>&unknown;</a>',
    '<a>&</a>', '<a>&#0;</a>', '<a><b></a>', '<a/><b/>', '<a>', '<a x="0" x="1"/>',
  ]) assert.throws(() => parseXml(text), { code: 'bad-file' });
});

for (const opener of ['<!--', '<![CDATA[', '<?a']) {
  test('SEC-13: reject unclosed ' + opener + ' before DOM parsing', async t => {
    const { DOMParser } = await loadDependency('@xmldom/xmldom');
    const parse = t.mock.method(DOMParser.prototype, 'parseFromString');
    const broken = '<a><!--ok--><?a ok?><![CDATA[안내]]>' + opener.repeat(256) + '</a>';
    assert.throws(() => parseXml(broken), { code: 'bad-file' });
    assert.equal(parse.mock.callCount(), 0);
  });
}

test('SEC-13: skip only closed literals and validate references on both sides', async () => {
  const literals = '<?a & <!-- ?><![CDATA[<?a & <!--]]><!--<?a &-->';
  const xml = '<a x="&quot;">&amp;' + literals + '&#44032;&#x1f600;&apos;</a>';
  const root = parseXml(xml).documentElement;
  assert.equal(root.getAttribute('x'), '"');
  assert.equal(root.textContent, "&<?a & <!--가😀'");
  for (const bad of ['&', '&unknown;', '&#xD800;', '&#1114112;', '&#0;', '&am<!-- -->p;']) {
    for (const value of [bad + literals, literals + bad]) {
      assert.throws(() => parseXml('<a>' + value + '</a>'), { code: 'bad-file' });
    }
  }
  await assert.rejects(sample(p(text('가온시' + '<!--'.repeat(256)))), { code: 'bad-file' });
});

test('SEC-03: reject the 257th open element before allocating it or normalizing the DOM', async t => {
  const nested = (n, inner) => '<a>'.repeat(n) + inner + '</a>'.repeat(n);
  const literal = '<!--<b>--><?test <b>?><![CDATA[' + '<b>'.repeat(300) + ']]>';
  const honest = nested(255, literal + '<leaf title=">"/>'.repeat(300));
  assert.equal(parseXml(honest).getElementsByTagName('leaf').length, 300);
  const { Document } = await loadDependency('@xmldom/xmldom');
  const calls = t.mock.method(Document.prototype, 'createElementNS');
  assert.throws(() => parseXml(nested(256, '<leaf/>')), { code: 'bad-file' });
  assert.equal(calls.mock.callCount(), 256);
  assert.throws(() => parseXml(nested(15000, '가온시')), { code: 'bad-file' });
  assert.equal(calls.mock.callCount(), 512);
});

test('SEC-03: HWPX nested text boxes allow a deep document and reject excessive nesting', async () => {
  const boxes = levels => '<h:p><h:run><h:rect><h:drawText><h:subList>'.repeat(levels) +
    p(text('가온시')) + '</h:subList></h:drawText></h:rect></h:run></h:p>'.repeat(levels);
  assert.deepEqual((await sample(boxes(50))).content, [para('가온시')]);
  await assert.rejects(sample(boxes(2000)), { code: 'bad-file' });
});

test('SEC-03: DOCX content controls use the same parser depth limit', async () => {
  function read(levels) {
    const xml = '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
      '<w:sdt><w:sdtContent>'.repeat(levels) + '<w:p><w:r><w:t>해든군</w:t></w:r></w:p>' +
      '</w:sdtContent></w:sdt>'.repeat(levels) + '</w:body></w:document>';
    return readDocxContent(writeZip(new Map([['word/document.xml', encode(xml)]])));
  }
  assert.equal((await read(125)).content[0].text, '해든군');
  await assert.rejects(read(1500), { code: 'bad-file' });
});

test('A5: raw ZIP paths are checked before normalisation', async () => {
  const Zip = await loadDependency('jszip');
  for (const path of ['../file', 'x/../file', '/root', '..\\file', 'C:/file']) {
    const zip = new Zip();
    zip.file(path, 'data', { createFolders: false });
    const bytes = await zip.generateAsync({ type: 'uint8array' });
    assert.throws(() => readZip(bytes), { code: 'bad-file' });
  }
});

test('A5: JSZip can read the adapter output and the adapter can read streamed DEFLATE', async () => {
  const Zip = await loadDependency('jszip');
  const expected = readZip(fixture());
  const zip = await Zip.loadAsync(fixture(), { checkCRC32: true });
  const bytes = await zip.generateAsync({ type: 'uint8array', streamFiles: true, compression: 'DEFLATE' });
  assert.deepEqual(readZip(bytes), expected);
});

test('A5: advertised count and uncompressed size limits are enforced before inflation', () => {
  const bytes = writeZip(new Map([['x', encode('text')]]));
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.length - 22;
  view.setUint16(end + 10, 5001, true);
  assert.throws(() => readZip(bytes), { code: 'too-large' });
  view.setUint16(end + 10, 1, true);
  const central = view.getUint32(end + 16, true);
  view.setUint32(central + 24, 300_000_001, true);
  assert.throws(() => readZip(bytes), { code: 'too-large' });
});

test('A5: forged small size cannot bypass the inflation limit', () => {
  const bytes = writeZip(new Map([['x', new Uint8Array(1_000_000)]]));
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const central = view.getUint32(bytes.length - 6, true);
  view.setUint32(central + 24, 100, true);
  view.setUint32(22, 100, true);
  assert.throws(() => readZip(bytes), { code: 'too-large' });
});

test('A5: corrupted compressed data and a malformed XML member fail validation', async () => {
  const { bytes } = await markdownToHwpx('가온시');
  const entries = readZip(bytes);
  entries.set('Contents/section0.xml', encode('<a>'));
  const broken = writeZip(entries, { stored: ['mimetype'] });
  const result = await checkHwpx(broken);
  assert.equal(result.ok, false);
  assert.ok(result.issues.length);
  await assert.rejects(readHwpxContent(broken), { code: 'bad-file' });
  broken[38] ^= 1;
  assert.throws(() => readZip(broken), { code: 'bad-file' });
  assert.equal((await checkHwpx(new Uint8Array(3))).ok, false);
});

test('A5: real head and foot controls from kordoc are read in their own location', async () => {
  const { bytes } = await markdownToHwpx('본문', { page: { header: '가온시', footer: '해든군' } });
  const { content, unread } = await readHwpxContent(bytes);
  assert.deepEqual(unread, []);
  for (const [where, text] of [['header', '가온시'], ['footer', '해든군'], ['body', '본문']]) {
    assert.ok(content.some(block => block.where === where && block.text === text));
  }
});

test('A5: section sizes follow the spine and only fonts referenced by printed characters are listed', async () => {
  const entries = readZip(fixture());
  entries.set('Contents/header.xml', encode(
    '<header><fontface lang="HANGUL"><font id="2" face="가온체"/><font id="4" face="해든체"/></fontface>' +
    '<fontface lang="LATIN"><font id="1" face="Gaon"/></fontface>' +
    '<charPr id="0"><fontRef hangul="2" latin="1"/></charPr></header>'));
  function page(width, landscape, textValue) {
    return encode(section(p('<h:secPr><h:pagePr width="' + width + '" height="14400" landscape="' + landscape +
      '"><h:margin top="720" left="3600"/></h:pagePr></h:secPr>' + text(textValue))));
  }
  entries.set('Contents/section0.xml', page(3600, 'NARROWLY', 'A'));
  entries.set('Contents/section1.xml', page(7200, 'WIDELY', '가'));
  const { properties, layout } = await readHwpxContent(writeZip(entries));
  assert.deepEqual(properties, { summary: '', keywords: [] });
  assert.deepEqual(layout.fonts, ['가온체', 'Gaon']);
  assert.deepEqual(layout.pages, [
    { width: 25.4, height: 50.8, margins: { left: 12.7, top: 2.54 } },
    { width: 50.8, height: 12.7, margins: { left: 12.7, top: 2.54 } },
  ]);
});

function sample(body, header = '<header/>') {
  return readHwpxContent(writeZip(new Map([
    ['mimetype', encode('application/hwp+zip')],
    ['Contents/header.xml', encode(header)],
    ['Contents/section0.xml', encode(section(body))],
  ])));
}

test('A5: combined characters are part of the adjacent text, also inside a control', async () => {
  const glyphs = '①②③④⑤⑥⑦⑧⑨⑩⑪⑫';
  const chars = [...glyphs].map(value => '<h:compose composeText="' + value + '"/>').join('');
  const { content, unread } = await sample(p(chars + '<h:ctrl><h:compose composeText="○우"/></h:ctrl>' + text('주소')));
  assert.deepEqual(content, [para(glyphs + '○우주소')]);
  assert.deepEqual(unread, []);
});

test('A5: generated numbers, nested numbering, outline and bullets are visible exactly once', async () => {
  const header = '<header>' +
    '<paraPr id="10"><heading type="NUMBER" idRef="2" level="0"/></paraPr>' +
    '<paraPr id="11"><heading type="NUMBER" idRef="2" level="1"/></paraPr>' +
    '<paraPr id="12"><heading type="BULLET" idRef="3" level="0"/></paraPr>' +
    '<paraPr id="13"><heading type="OUTLINE" idRef="0" level="0"/></paraPr>' +
    '<numbering id="2"><paraHead level="1" numFormat="DIGIT" start="1">^1.</paraHead>' +
    '<paraHead level="2" numFormat="HANGUL_SYLLABLE" start="1">^1.^2)</paraHead></numbering>' +
    '<bullet id="3" char="▷"/></header>';
  const numbered = id => p(text('안내')).replace('<h:p>', '<h:p paraPrIDRef="' + id + '">');
  const body = p('<h:secPr outlineShapeIDRef="2"/>' + text('제목')) +
    [10, 11, 11, 10, 11, 12, 13].map(numbered).join('');
  const { content, unread } = await sample(body, header);
  const prefixes = ['1. ', '1.가) ', '1.나) ', '2. ', '2.가) ', '▷ ', '1. '];
  assert.deepEqual(content.slice(1), prefixes.map(generated => ({ ...para(generated + '안내'), generated })));
  assert.deepEqual(unread, []);
});

test('A5: alternative descriptions of pictures and shapes are not unread body objects', async () => {
  const comment = '<h:shapeComment>대체 설명</h:shapeComment>';
  const { content, unread } = await sample(p('<h:line>' + comment + '</h:line><h:pic>' + comment + '</h:pic>' + text('본문')));
  assert.deepEqual(content, [para('본문')]);
  assert.deepEqual(unread, []);
});

test('SEC-13: resolve numbering formats once across repeated paragraphs', async t => {
  const { Element } = await loadDependency('@xmldom/xmldom');
  const header = parseXml('<header><paraPr id="p"><heading type="NUMBER" idRef="n" level="0"/></paraPr>' +
    '<numbering id="n">' + '<paraHead level="9"/>'.repeat(64) +
    '<paraHead level="1">^1.</paraHead><paraHead level="1">^1)</paraHead></numbering></header>');
  const root = parseXml('<body>' + '<p paraPrIDRef="p"/>'.repeat(64) + '</body>').documentElement;
  const get = Element.prototype.getAttribute;
  let levels = 0;
  t.mock.method(Element.prototype, 'getAttribute', function (name) {
    if (name === 'level' && this.localName === 'paraHead') levels++;
    return get.call(this, name);
  });
  const prefixes = generatedPrefixes(header.documentElement, [root]);
  assert.equal(prefixes.get(root.lastChild), '64. ');
  assert.ok(levels <= 66);
});

test('SEC-13: nested shapes do not rescan descendants at every level', async t => {
  const { Element } = await loadDependency('@xmldom/xmldom');
  const root = parseXml('<box>'.repeat(100) + '<drawText><subList/></drawText>'.repeat(8) +
    '</box>'.repeat(100)).documentElement;
  const scans = t.mock.method(Element.prototype, 'getElementsByTagNameNS');
  assert.equal(drawTextLists(root).length, 8);
  assert.ok(scans.mock.callCount() <= 1);
});

test('SEC-13: every private-use code can be reported without exceeding the argument limit', async () => {
  const chars = [];
  for (const start of [0xf0000, 0x100000]) {
    for (let offset = 0; offset < 0xfffe; offset++) chars.push(String.fromCodePoint(start + offset));
  }
  const { warnings } = await sample(p(text(chars.join(''))));
  assert.ok(warnings.length > 130000);
  assert.equal(warnings.at(-1).what, '전용 문자 U+10FFFD');
});

test('A5: text boxes appear in place, including nested boxes and cell content', async () => {
  const box = body => '<h:rect><h:drawText>' + list(body) + '</h:drawText></h:rect>';
  const nested = box(p(text('안')) + p(text('쪽')));
  const { content, unread } = await sample(p(text('앞') + box(p(text('글') + nested) + tables()) + text('뒤')));
  assert.deepEqual(content.slice(0, 4), ['앞', '글', '안', '쪽'].map(s => para(s)));
  assert.equal(content[4].cells[0].content[0].text, '세로');
  assert.deepEqual(content[5], para('뒤'));
  assert.deepEqual(unread, []);
});

test('A5: combined Hangul font number halves and picture parameters are handled as printed', async () => {
  const digits = ['\u{f02b1}', '\u{f0289}\u{f0292}', '\u{f0289}\u{f0293}', '\u{f0289}\u{f0294}'];
  const compose = digits.map(text => '<h:compose composeText="' + text + '"/>').join('');
  const picture = '<h:pic><h:parameterset><h:stringParam>설명</h:stringParam></h:parameterset></h:pic>';
  const { content, unread } = await sample(p(compose + picture));
  assert.deepEqual(content, [para('[1]⑩⑪⑫')]);
  assert.deepEqual(unread, []);
});

function singleTable(properties, value = text('항목'), wrap = 'TOP_AND_BOTTOM') {
  return '<h:tbl rowCnt="1" colCnt="1" textWrap="' + wrap + '">' + properties +
    '<h:tr>' + cell(0, 0, 1, 1, p(value)) + '</h:tr></h:tbl>';
}

const captions = (side, body) => '<h:caption side="' + side + '">' + list(body) + '</h:caption>';
const words = blocks => blocks.map(block => block.kind === 'p' ? block.text : block.cells[0].content[0].text);

test('Fix3: caption sides determine reading order, even in a nested table', async () => {
  for (const side of ['TOP', 'LEFT', 'BOTTOM', 'RIGHT']) {
    const title = captions(side, p(text('가온') + text('시')) + p(text('현황')));
    const inner = singleTable(title);
    const { content, unread } = await sample(p(singleTable('', text('앞') + inner + text('뒤'))));
    assert.deepEqual(unread, []);
    const blocks = content[0].cells[0].content;
    const expected = ['TOP', 'LEFT'].includes(side) ? ['가온시', '현황', '항목'] : ['항목', '가온시', '현황'];
    assert.deepEqual(words(blocks), ['앞', ...expected, '뒤']);
    assert.equal(blocks.find(block => block.kind === 'table').cells[0].r, 0);
  }
  const empty = singleTable(captions('TOP', p('') + p(text(''))));
  assert.deepEqual(words((await sample(p(empty))).content), ['항목']);
});

function positionedTable(offset, options = {}) {
  const { inline = 0, relative = 'PARA', align = 'TOP', wrap, caption = '' } = options;
  const position = `<h:pos treatAsChar="${inline}" vertRelTo="${relative}" vertAlign="${align}" vertOffset="${offset}"/>`;
  return singleTable(position + caption, text('표'), wrap);
}

function anchor(body) {
  const line = layout.replace('textpos="0"', 'textpos="0" vertpos="26952" vertsize="1300"');
  return '<h:p><h:run>' + body + '</h:run>' + line + '</h:p>';
}

test('Fix3: floating tables below the anchor follow its complete text, with their captions', async () => {
  for (const wrap of ['TOP_AND_BOTTOM', 'SQUARE']) {
    const table = positionedTable(2138, { wrap, caption: captions('TOP', p(text('현황'))) });
    const following = '</h:run><h:run>' + text('이관') + text(' 목록');
    const body = p(text('시작')) + anchor(text('가온시 ') + table + following) + p(text('다음'));
    const { content, unread } = await sample(body);
    assert.deepEqual(words(content), ['시작', '가온시 이관 목록', '현황', '표', '다음']);
    assert.deepEqual(unread, []);
  }
  const { content } = await sample(anchor(positionedTable(1300) + text('해든군')));
  assert.deepEqual(words(content), ['해든군', '표']);
  const two = anchor(positionedTable(2138) + text('가온시') + singleTable(''));
  assert.deepEqual(words((await sample(two)).content), ['가온시', '표', '항목']);
});

test('Fix3: overlapping, inline, page-relative or upward tables keep their original order', async () => {
  for (const table of [
    positionedTable(589), positionedTable(0), positionedTable(-200), positionedTable(4294967071),
    positionedTable(2138, { inline: 1 }), positionedTable(2138, { relative: 'PAGE' }),
    positionedTable(2138, { align: 'BOTTOM' }),
  ]) {
    const { content } = await sample(anchor(table + text('용지 규격')));
    assert.deepEqual(words(content), ['표', '용지 규격']);
  }
  const tables = positionedTable(2138) + singleTable('') + text('  ');
  assert.deepEqual(words((await sample(anchor(tables))).content), ['표', '항목', '  ']);
});

test('Fix3: special-font symbols in text, compositions and generated bullets share the same values', async () => {
  const header = '<header><paraPr id="5"><heading type="BULLET" idRef="3" level="0"/></paraPr>' +
    '<bullet id="3" char="&#xf0a7;"/></header>';
  const body = p(text('\uf0e8\uf0a7\uf09f\uf0ff') + '<h:compose composeText="&#xf09f;"/>')
    .replace('<h:p>', '<h:p paraPrIDRef="5">');
  const { content, unread } = await sample(body, header);
  assert.deepEqual(content, [{ ...para('▪ ➨▪•\uf0ff•'), generated: '▪ ' }]);
  assert.deepEqual(unread, []);
});

test('Fix3: footnote text stays at the reference, marked and without the automatic number', async () => {
  const note = '<h:ctrl><h:footNote>' + list(p('<h:ctrl><h:autoNum numType="FOOTNOTE"/></h:ctrl>' +
    text('자료') + text(' 출처')) + p(text('추가 설명'))) + '</h:footNote></h:ctrl>';
  const equation = '<h:equation><h:script>x+y</h:script></h:equation>';
  const { content, unread } = await sample(p(text('앞') + note + text('뒤') + equation));
  assert.deepEqual(content, [
    para('앞'), { ...para('자료 출처'), note: 'footNote' },
    { ...para('추가 설명'), note: 'footNote' }, para('뒤'),
  ]);
  assert.deepEqual(unread, [{ what: 'equation', count: 1 }]);
});

test('Fix4: endnotes stay at the reference and remain distinct from footnotes', async () => {
  const end = '<h:ctrl><h:endNote>' + list(
    p('<h:ctrl><h:autoNum numType="ENDNOTE"/></h:ctrl>' + text('가온시') + text(' 자료')) +
    p(text('추가 설명'))) + '</h:endNote></h:ctrl>';
  const foot = '<h:ctrl><h:footNote>' + list(p(text('각주 내용'))) + '</h:footNote></h:ctrl>';
  const { content, unread } = await sample(p(text('앞') + end + text('사이') + foot + text('뒤')));
  assert.deepEqual(unread, []);
  assert.deepEqual(content, [
    para('앞'), { ...para('가온시 자료'), note: 'endNote' },
    { ...para('추가 설명'), note: 'endNote' }, para('사이'),
    { ...para('각주 내용'), note: 'footNote' }, para('뒤'),
  ]);
});

test('Fix3: unrecognized caption or note structures still report unhandled text', async () => {
  const caption = '<h:caption side="TOP"><h:other>항목 설명</h:other></h:caption>';
  const note = '<h:ctrl><h:footNote><h:other>참고</h:other></h:footNote></h:ctrl>';
  const { unread } = await sample(p(singleTable(caption) + note));
  assert.deepEqual(unread, [{ what: 'caption', count: 1 }, { what: 'footNote', count: 1 }]);
});

test('Fix5: known Hancom symbols are readable in text and table cells', async () => {
  const seal = '\u{f0099}\u{f00e1}\u{f012b}';
  const marks = '\u{f02ee}\u{f02fc}\u{f03da}\u{f0852}가온시\u{f0853}\uf53a글';
  const lines = '\u{f0806}\u{f080f}\u{f0808}\u{f0810}\u{f080c}\u{f0827}\u{f0832}\u{f080e}';
  const { content, unread, warnings } = await sample(p(text(seal + marks)) + p(singleTable('', text(lines))));
  assert.deepEqual(content[0], para('(인)[인](인)◆►□“가온시”ᄒᆞᆫ글'));
  assert.deepEqual(content[1].cells[0].content, [para('┌─┐│└══┘')]);
  assert.deepEqual(unread, []);
  assert.equal(warnings, undefined);
});

test('Fix5: unknown private symbols preserve their text and name the exact paragraph or cell', async () => {
  const raw = '\u{f0032}';
  const body = p(text('가온' + raw + raw)) + p(singleTable('', text('🌳' + raw + '\ue001')));
  const { content, unread, warnings } = await sample(body);
  assert.deepEqual(words(content), ['가온' + raw + raw, '🌳' + raw + '\ue001']);
  assert.deepEqual(unread, []);
  const path = 'content[1].cells[0].content[0].text';
  assert.deepEqual(warnings, [
    { what: '전용 문자 U+F0032', count: 2, where: 'body', path: 'content[0].text', offset: 2 },
    { what: '전용 문자 U+F0032', count: 1, where: 'body', path, offset: 2 },
    { what: '전용 문자 U+E001', count: 1, where: 'body', path, offset: 4 },
  ]);
});

test('Fix5: square numbers keep their identity in plain text and compositions beside circles', async () => {
  const digits = Array.from({ length: 10 }, (_, i) => String.fromCodePoint(0xf02b0 + i)).join('');
  const pair = '<h:compose composeText="\u{f02ba}\u{f02c3}"/>';
  const single = '<h:compose composeText="\u{f02b1}"/>';
  const circle = '<h:compose composeText="\u{f0289}\u{f0292}"/>';
  const { content } = await sample(p(text(digits)) + p(single + text('①') + pair + circle));
  assert.deepEqual(content, [para('[0][1][2][3][4][5][6][7][8][9]'), para('[1]①[10]⑩')]);
});

function masterSample() {
  const ref = '<h:masterPage idRef="m"/>';
  const body = p('<h:secPr>' + ref + ref + '</h:secPr>' + text('본문'));
  const field = '<h:ctrl><h:autoNum numType="PAGE" num="1"><h:autoNumFormat type="DIGIT"/></h:autoNum></h:ctrl>';
  const box = '<h:rect><h:drawText>' + list(p(text('- ') + field + text(' -')) + p(field)) +
    '</h:drawText><h:pos vertRelTo="PAPER" vertAlign="BOTTOM"/></h:rect>';
  const master = '<masterPage xmlns:h="urn:h" id="m">' + list(p(text('가온시')) + p(box)) + '</masterPage>';
  return readHwpxContent(writeZip(new Map([
    ['mimetype', encode('application/hwp+zip')],
    ['Contents/content.hpf', encode('<package><manifest><item id="m" href="Contents/masterpage0.xml"/></manifest></package>')],
    ['Contents/section0.xml', encode(section(body))],
    ['Contents/masterpage0.xml', encode(master)],
    ['Contents/masterpage1.xml', encode(master.replace('id="m"', 'id="unused"'))],
  ])));
}

test('Fix5: only referenced master pages contribute text, once per section in header and footer', async () => {
  const { content, unread } = await masterSample();
  assert.deepEqual(content, [
    { ...para('가온시', 'header'), masterPage: 'm' }, para('본문'),
    { ...para('-  -', 'footer'), masterPage: 'm', pageNumbers: [{ offset: 2, format: 'DIGIT' }] },
    { ...para('', 'footer'), masterPage: 'm', pageNumbers: [{ offset: 0, format: 'DIGIT' }] },
  ]);
  assert.deepEqual(unread, []);
});

test('Fix5: WordArt text appears at the anchor and its alternate description is excluded', async () => {
  const art = '<h:textart text="가온시 &amp; 해든군"><h:shapeComment>대체 문구</h:shapeComment></h:textart>';
  const { content, unread } = await sample(p(text('앞') + art + text('뒤')));
  assert.deepEqual(content, [para('앞가온시 & 해든군뒤')]);
  assert.deepEqual(unread, []);
});

test('Fix5: combo boxes show the selection once, with no extra candidate text', async () => {
  const box = value => '<h:comboBox selectedValue="' + value + '"><h:listItem value="a" displayText="가온시"/>' +
    '<h:listItem value="b" displayText="해든군"/></h:comboBox>';
  const { content, unread } = await sample(p(text('선택 ') + box('b') + text(' / ') + box('직접 입력') + box('')));
  assert.deepEqual(content, [para('선택 해든군 / 직접 입력')]);
  assert.deepEqual(unread, []);
});
