import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { openRhwp } from '../../skills/ultra-ai-doc-maker/lib/adapters/rhwp.mjs';
import { readZip, writeZip } from '../../skills/ultra-ai-doc-maker/lib/adapters/zip.mjs';
import { hwpxToDocx } from '../../skills/ultra-ai-doc-maker/lib/docx/convert.mjs';
import { readDocxContent } from '../../skills/ultra-ai-doc-maker/lib/docx/content.mjs';
import { compareContent } from '../../skills/ultra-ai-doc-maker/lib/docx/parity.mjs';
import { composeHwpx } from '../../skills/ultra-ai-doc-maker/lib/hwpx/compose.mjs';
import { readHwpxContent } from '../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs';
import { checkHwpx } from '../../skills/ultra-ai-doc-maker/lib/hwpx/validate.mjs';
import { checkPicture } from '../../skills/ultra-ai-doc-maker/lib/logo/picture.mjs';
import { proveLogo } from '../../skills/ultra-ai-doc-maker/lib/logo/proof.mjs';
import { loadDependency, runtimeStatus } from '../../skills/ultra-ai-doc-maker/lib/setup/runtime.mjs';
import { parseModel } from '../../skills/ultra-ai-doc-maker/lib/core/parse.mjs';
import { createHash } from 'node:crypto';
import { jpeg, png } from './draw.mjs';

const decoder = new TextDecoder();
const encoder = new TextEncoder();

function mark(bytes = png(), name = 'a.png') {
  const picture = checkPicture(bytes, name);
  return { ...picture, sha256: createHash('sha256').update(picture.bytes).digest('hex') };
}

function document(type = 'letter', institution = '가온시', to = ['해든군수(안전과장)']) {
  const lines = [
    { t: 'doc', type, title: '상반기 안전점검 협조 요청', institution: { name: institution, id: null, kind: 'local' } },
    ...(type === 'letter' ? [{ t: 'head', to, via: '' }] : type === 'internal' ? [{ t: 'head', to: ['내부결재'], via: '' }] : []),
    { t: 'item', id: 'b1', level: 1, text: '안전점검을 다음과 같이 실시합니다.' },
    { t: 'table', id: 'b2', head: ['구분', '대상'], rows: [['1차', '도서관']] },
    ...(type === 'letter' ? [{ t: 'foot', sender: institution + '장', phone: '000-0000-0000' }] : []),
    { t: 'meta', summary: '안전점검 협조', keywords: ['안전점검'] }, { t: 'end' },
  ];
  const { model, refused } = parseModel(lines.map(line => JSON.stringify(line)).join('\n'));
  assert.deepEqual(refused, []);
  return model;
}

let renderer;
async function draw(bytes, name) {
  if (!renderer) {
    const wasm = readFileSync(runtimeStatus().dir + '/node_modules/@rhwp/core/rhwp_bg.wasm');
    renderer = await openRhwp({ module: await loadDependency('@rhwp/core'), wasm });
  }
  const pages = renderer.open(bytes);
  try {
    const image = /<image x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/.exec(pages.svg(0));
    return { pages: pages.pages, name: pages.find(name)[0], body: pages.find('안전점검을')[0], image: image?.slice(1).map(Number) };
  } finally {
    pages.close();
  }
}

test('L3 mark in letter and internal document, text and layout unchanged, equal in Word', async () => {
  const pictures = [mark(), mark(png({ width: 640, height: 64 })), mark(png({ width: 64, height: 640 })), mark(jpeg(), 'a.jpg')];
  for (const type of ['letter', 'internal']) {
    const plain = await composeHwpx(document(type));
    assert.equal(plain.logo, false);
    const before = await draw(plain.bytes, '가온시');
    for (const logo of pictures) {
      const { bytes, warnings, logo: placed } = await composeHwpx(document(type), { logo });
      assert.equal(placed, true);
      assert.deepEqual(warnings, plain.warnings);
      assert.deepEqual(await checkHwpx(bytes), { ok: true, issues: [] });
      const reading = await readHwpxContent(bytes);
      assert.deepEqual(reading.content, (await readHwpxContent(plain.bytes)).content);
      assert.deepEqual(reading.unread, []);
      const after = await draw(bytes, '가온시');
      assert.deepEqual([after.pages, after.name, after.body], [before.pages, before.name, before.body]);
      const [x, y, width, height] = after.image;
      assert.ok(width <= 75.6 && height <= 68.1 && (width > 75 || height > 67.5), [width, height].join(' x '));
      assert.ok(Math.abs(width / height - logo.width / logo.height) < 0.02 * logo.width / logo.height);
      assert.ok(x + width < after.name.x && y < after.name.y + after.name.h);
      const { bytes: docx, lost } = await hwpxToDocx(bytes);
      assert.deepEqual(lost, (await hwpxToDocx(plain.bytes)).lost);
      assert.equal(compareContent(reading, await readDocxContent(docx)).equal, true);
      assert.deepEqual(proveLogo(bytes, docx, logo), { equal: true, differences: [] });
    }
  }
});

test('L3 the mark stands at the left edge, whatever its shape', async () => {
  const left = [];
  for (const shape of [{ width: 64, height: 640 }, { width: 640, height: 64 }, {}]) {
    const { bytes } = await composeHwpx(document(), { logo: mark(png(shape)) });
    left.push((await draw(bytes, '가온시')).image[0]);
  }
  assert.ok(Math.max(...left) - Math.min(...left) < 1, left.join(' '));
});

test('L3 long names, blanks in the name, several addressees', async () => {
  const logo = mark();
  for (const [name, to] of [['가온시 시설관리공단 생활체육지원센터', undefined], ['가온 시', undefined],
    ['가온특별자치도교육청', ['해든군수(안전과장)', '다솜군수(안전과장)']]]) {
    const { bytes, logo: placed } = await composeHwpx(document('letter', name, to), { logo });
    assert.equal(placed, true, name);
    assert.deepEqual(proveLogo(bytes, (await hwpxToDocx(bytes)).bytes, logo).differences, []);
  }
});

test('L4 no other type gets a mark', async () => {
  for (const type of ['report', 'plan', 'announcement', 'minutes', 'press']) {
    const plain = await composeHwpx(document(type));
    const marked = await composeHwpx(document(type), { logo: mark() });
    assert.equal(marked.logo, false);
    assert.deepEqual(marked.bytes, plain.bytes);
  }
});

test('L5 the proof finds every difference', async () => {
  const logo = mark();
  const other = mark(png({ width: 200, height: 200 }));
  const { bytes: hwpx } = await composeHwpx(document(), { logo });
  const { bytes: docx } = await hwpxToDocx(hwpx);
  function edit(file, name, change) {
    const entries = readZip(file);
    const old = entries.get(name);
    const value = typeof change === 'function' ? encoder.encode(change(decoder.decode(old))) : change;
    assert.notDeepEqual(value, old);
    entries.set(name, value);
    return writeZip(entries, { stored: ['mimetype'] });
  }
  const section = 'Contents/section0.xml';
  const word = 'word/document.xml';
  const media = Array.from(readZip(docx).keys()).find(name => name.startsWith('word/media/') && !name.endsWith('/'));
  const drawing = /<w:drawing>[\s\S]*?<\/w:drawing>/;
  const cases = {
    'other bytes in HWPX': [edit(hwpx, 'BinData/logo.png', other.bytes), docx],
    'other bytes in DOCX': [hwpx, edit(docx, media, other.bytes)],
    'missing in HWPX': [edit(hwpx, section, text => text.replace(/<hp:pic[\s\S]*?<\/hp:pic>/, '')), docx],
    'missing in DOCX': [hwpx, edit(docx, word, text => text.replace(drawing, ''))],
    'twice in HWPX': [edit(hwpx, section, text => text.replace(/<hp:pic[\s\S]*?<\/hp:pic>/, pic => pic + pic)), docx],
    'twice in DOCX': [hwpx, edit(docx, word, text => text.replace(drawing, item => item + item))],
    'other size': [hwpx, edit(docx, word, text => text.replace(/(<wp:extent cx=")(\d+)/, (_, a, n) => a + (n * 2)))],
    'other place in HWPX': [edit(hwpx, section, text => {
      const [pic] = /<hp:pic[\s\S]*?<\/hp:pic>/.exec(text);
      const rest = text.replace(pic, '');
      return rest.replace(/<hp:t>가온시<\/hp:t>/, found => pic + found);
    }), docx],
    'other place in DOCX': [hwpx, edit(docx, word, text => {
      const [item] = drawing.exec(text);
      const rest = text.replace(item, '');
      const at = rest.lastIndexOf('</w:r>');
      return rest.slice(0, at) + item + rest.slice(at);
    })],
    'other mark registered': [hwpx, docx, other],
    'second file in HWPX': [edit(hwpx, 'BinData/more.png', other.bytes), docx],
    'second file in DOCX': [hwpx, edit(docx, 'word/media/more.png', other.bytes)],
    'other alignment in HWPX': [edit(hwpx, 'Contents/header.xml', text => text.replace(/horizontal="LEFT"/g, 'horizontal="RIGHT"')), docx],
    'indented in HWPX': [edit(hwpx, 'Contents/header.xml', text => text.replace(/(<hc:left value=")0"/g, '$19000"')), docx],
    'text beside it in HWPX': [edit(hwpx, section, text => text.replace(/<\/hp:pic><hp:t\/>/, '</hp:pic><hp:t>가</hp:t>')), docx],
    'no file': [hwpx, new Uint8Array(4)],
  };
  // One change of the picture or its line in one file, as [from, to].
  const changes = {
    hwpx: [['treatAsChar="1"', 'treatAsChar="0"'], ['horzOffset="0"', 'horzOffset="15000"'], ['vertOffset="0"', 'vertOffset="20000"'],
      ['horzRelTo="PARA"', 'horzRelTo="PAGE"'], ['horzAlign="LEFT"', 'horzAlign="RIGHT"'], [/<hp:sz width="\d+"/, '<hp:sz width="1600"'],
      [/<hp:curSz width="\d+"/, '<hp:curSz width="1400"'], [/<hp:orgSz width="\d+"/, '<hp:orgSz width="1400"'],
      ['<hp:imgClip left="0"', '<hp:imgClip left="2500"'], ['<hp:flip horizontal="0"', '<hp:flip horizontal="1"'], ['angle="0"', 'angle="90"'],
      ['<hp:offset x="0"', '<hp:offset x="300"'], ['bright="0"', 'bright="50"'], ['alpha="0"', 'alpha="200"'], ['REAL_PIC', 'BLACK_WHITE'],
      ['<hc:scaMatrix e1="1"', '<hc:scaMatrix e1="-1"'], ['<hp:outMargin left="0"', '<hp:outMargin left="900"'],
      ['가온시 로고', '해든군 로고'], ['<hp:effects/>', '<hp:effects><hp:shadow/></hp:effects>'], ['binaryItemIDRef="logo"', 'binaryItemIDRef="gone"']],
    docx: [[/(<a:ext cx=")\d+/, '$1140000'], ['<a:srcRect/>', '<a:srcRect l="50000"/>'], ['<a:xfrm>', '<a:xfrm flipH="1">'],
      ['<a:xfrm>', '<a:xfrm rot="5400000">'], ['<a:off x="0"', '<a:off x="90000"'], ['가온시 로고', '해든군 로고'],
      ['<w:jc w:val="left"/></w:pPr><w:r><w:drawing>', '<w:jc w:val="right"/></w:pPr><w:r><w:drawing>'],
      ['<w:jc w:val="left"/></w:pPr><w:r><w:drawing>', '<w:bidi/><w:jc w:val="left"/></w:pPr><w:r><w:drawing>'],
      ['w:lineRule="atLeast"/><w:ind w:left="0" w:right="0"/><w:jc w:val="left"/></w:pPr><w:r><w:drawing>',
        'w:lineRule="exact"/><w:ind w:left="0" w:right="0"/><w:jc w:val="left"/></w:pPr><w:r><w:drawing>'],
      ['<w:r><w:drawing>', '<w:r><w:rPr><w:vanish/></w:rPr><w:drawing>'], ['<w:r><w:drawing>', '<w:r><w:t>가</w:t><w:drawing>'],
      [/<a:blip ([^>]*)\/>/, '<a:blip $1><a:grayscl/></a:blip>'], [/wp:inline/g, 'wp:anchor'], ['distL="0"', 'distL="90000"'],
      ['r:embed="', 'r:embed="gone']],
  };
  for (const [from, to] of changes.hwpx) {
    cases['HWPX ' + from + ' ' + to] = [edit(hwpx, section, text => text.replace(/<hp:pic[\s\S]*?<\/hp:pic>/, pic => pic.replace(from, to))), docx];
  }
  // The cell, the table and the declared type, first match from the mark or in the whole part.
  const room = {
    hwpx: [[section, '<hp:tbl ', 'cellSpacing="0"', 'cellSpacing="740"'], [section, '<hp:tbl ', 'treatAsChar="1"', 'treatAsChar="0"'],
      [section, '<hp:tbl ', '<hp:inMargin left="140"', '<hp:inMargin left="1200"'], [section, '<hp:tbl ', 'top="140"', 'top="1400"'],
      [section, '<hp:tbl ', '<hp:outMargin left="0"', '<hp:outMargin left="900"'], [section, '<hp:tbl ', 'width="49240"', 'width="30000"'],
      [section, '<hp:tc ', 'hasMargin="0"', 'hasMargin="1"'], [section, '<hp:tc ', 'textDirection="HORIZONTAL"', 'textDirection="VERTICAL"'],
      [section, '<hp:tc ', 'vertAlign="CENTER"', 'vertAlign="BOTTOM"'], [section, '<hp:tc ', 'width="6949"', 'width="1200"'],
      [section, '<hp:tc ', 'height="5608"', 'height="1800"'], [section, '<hp:tc ', 'colSpan="1"', 'colSpan="2"'],
      ['Contents/content.hpf', '', 'isEmbeded="1"', 'isEmbeded="0"'], ['Contents/content.hpf', '', 'image/png', 'text/plain'],
      ['Contents/header.xml', '', /type="PERCENT" value="100"/g, 'type="FIXED" value="100"']],
    docx: [[word, '<w:tbl>', '<w:tblPr>', '<w:tblPr><w:bidiVisual/>'], [word, '<w:tbl>', '<w:tblInd w:type="dxa" w:w="0"', '<w:tblInd w:type="dxa" w:w="800"'],
      [word, '<w:tbl>', '<w:tblPr>', '<w:tblPr><w:tblpPr w:tblpX="900"/>'], [word, '<w:tbl>', '<w:gridCol w:w="1390"', '<w:gridCol w:w="400"'],
      [word, '<w:tbl>', '<w:trHeight w:val="1122" w:hRule="atLeast"', '<w:trHeight w:val="120" w:hRule="exact"'],
      [word, '<w:tc>', '<w:vAlign', '<w:textDirection w:val="tbRl"/><w:vAlign'], [word, '<w:tc>', '<w:vAlign w:val="center"', '<w:vAlign w:val="bottom"'],
      [word, '<w:tc>', '<w:gridSpan w:val="1"', '<w:gridSpan w:val="2"'], [word, '<w:tc>', '<w:left w:type="dxa" w:w="28"', '<w:left w:type="dxa" w:w="440"'],
      ['[Content_Types].xml', '', 'image/png', 'text/plain']],
  };
  function near(from, old, value) {
    return text => {
      const mark = text.search(/<hp:pic|<w:drawing/);
      const start = !from ? 0 : from.includes('tbl') || mark < 0 ? text.indexOf(from) : text.lastIndexOf(from, mark);
      return text.slice(0, start) + text.slice(start).replace(old, value);
    };
  }
  for (const [part, from, old, value] of room.hwpx) cases['HWPX ' + value] = [edit(hwpx, part, near(from, old, value)), docx];
  for (const [part, from, old, value] of room.docx) cases['DOCX ' + value] = [hwpx, edit(docx, part, near(from, old, value))];

  // Written differently, drawn the same.
  const harmless = [
    [edit(hwpx, section, near('<hp:pic ', 'lock="0"', 'lock="1"')), docx], [edit(hwpx, section, near('<hp:pic ', 'zOrder="0"', 'zOrder="1"')), docx],
    ...[['<w:r><w:drawing>', '<w:r><w:rPr/><w:drawing>'], ['<w:r><w:drawing>', '<w:r><w:rPr><w:b w:val="0"/></w:rPr><w:drawing>'],
      ['<a:xfrm>', '<a:xfrm rot="0">'], ['<a:srcRect/>', '<a:srcRect l="0"/>'],
      ['w:val="1122" w:hRule="atLeast"', 'w:val="1122" w:hRule="exact"']].map(([from, to]) => [hwpx, edit(docx, word, text => text.replace(from, to))]),
  ];
  for (const [i, [a, b]] of harmless.entries()) assert.deepEqual(proveLogo(a, b, logo).differences, [], 'harmless ' + i);
  cases['DOCX bold and hidden'] = [hwpx, edit(docx, word, text => text.replace('<w:r><w:drawing>', '<w:r><w:rPr><w:b w:val="0"/><w:vanish/></w:rPr><w:drawing>'))];
  cases['DOCX bold'] = [hwpx, edit(docx, word, text => text.replace('<w:r><w:drawing>', '<w:r><w:rPr><w:b/></w:rPr><w:drawing>'))];
  for (const [from, to] of changes.docx) cases['DOCX ' + from + ' ' + to] = [hwpx, edit(docx, word, text => text.replace(from, to))];
  assert.equal(proveLogo(hwpx, docx, logo).equal, true);
  for (const [label, [a, b, expected = logo]] of Object.entries(cases)) {
    const { equal, differences } = proveLogo(a, b, expected);
    assert.equal(equal, false, label);
    assert.ok(differences.length && differences.every(text => /[가-힣]/.test(text)), label);
  }
});

test('L8 description for screen readers, no trace of the original file', async () => {
  const { bytes } = await composeHwpx(document(), { logo: mark() });
  const { bytes: docx } = await hwpxToDocx(bytes);
  assert.match(decoder.decode(readZip(bytes).get('Contents/section0.xml')), /<hp:shapeComment>가온시 로고<\/hp:shapeComment>/);
  assert.match(decoder.decode(readZip(docx).get('word/document.xml')), /descr="가온시 로고"/);
});
