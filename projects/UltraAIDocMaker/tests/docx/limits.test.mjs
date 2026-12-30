import assert from 'node:assert/strict';
import test from 'node:test';
import { readZip, writeZip } from '../../skills/ultra-ai-doc-maker/lib/adapters/zip.mjs';
import { parseXml } from '../../skills/ultra-ai-doc-maker/lib/adapters/xml.mjs';
import { hwpxToDocx } from '../../skills/ultra-ai-doc-maker/lib/docx/convert.mjs';
import { readDocxContent } from '../../skills/ultra-ai-doc-maker/lib/docx/content.mjs';
import { readHwpxContent } from '../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs';
import { compareContent } from '../../skills/ultra-ai-doc-maker/lib/docx/parity.mjs';
import { hwpx, paragraph, put, roundTrip, table, text } from './helpers.mjs';

const main = 'word/document.xml';
const header = 'Contents/header.xml';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const label = paragraph('<hp:t>가온시</hp:t>');
const picture = '<hp:pic textWrap="BEHIND_TEXT"><hp:sz width="39646" height="51900"/>'
  + '<hp:pos treatAsChar="0" vertRelTo="PAPER" horzRelTo="PAPER"/>'
  + '<hc:img binaryItemIDRef="dot"/></hp:pic>';
const withImage = pic => hwpx(paragraph(pic) + label, entries => entries.set('BinData/dot.png', png));

for (const [dim, clip] of [
  ['dimwidth="1000" dimheight="2000"', 'left="200" top="800" right="800" bottom="1200"'],
  ['dimwidth="0" dimheight="0"', 'left="15" top="30" right="60" bottom="45"'],
]) {
  test('A10 picture crop uses original dimensions or intrinsic pixels ' + dim, async () => {
    const input = withImage(picture.replace('<hc:img', '<hp:imgDim ' + dim + '/><hp:imgClip ' + clip + '/><hc:img'));
    const { document, lost } = await roundTrip(input);
    const rect = parseXml(document).getElementsByTagNameNS('*', 'srcRect')[0];
    assert.ok(rect);
    assert.deepEqual(['l', 't', 'r', 'b'].map(key => +rect.getAttribute(key)), [20000, 40000, 20000, 40000]);
    if (dim.includes('"0"')) assert.ok(lost.some(item => !item.text && item.what.includes('96dpi')));
    else assert.deepEqual(lost, []);
  });
}

test('A10 invalid picture crop is disclosed', async () => {
  const clip = '<hp:imgClip left="70" top="0" right="10" bottom="50"/>';
  const { lost } = await roundTrip(withImage(picture.replace('<hc:img', clip + '<hc:img')));
  assert.ok(lost.some(entry => !entry.text && entry.what.includes('잘라')));
});

function wideGrid() {
  const widths = Array(64).fill(800);
  widths[32] = 20;
  function row(r, edges) {
    let start = 0;
    const cells = edges.map(end => {
      const width = widths.slice(start, end).reduce((a, b) => a + b);
      const cell = '<hp:tc><hp:subList>' + label + '</hp:subList><hp:cellAddr rowAddr="' + r
        + '" colAddr="' + start + '"/><hp:cellSpan rowSpan="1" colSpan="' + (end - start)
        + '"/><hp:cellSz width="' + width + '" height="1800"/></hp:tc>';
      start = end;
      return cell;
    });
    return '<hp:tr>' + cells.join('') + '</hp:tr>';
  }
  const edges = widths.map((_, i) => i + 1);
  return '<hp:tbl rowCnt="2" colCnt="64">' + row(0, edges.filter(e => e % 2 === 0))
    + row(1, edges.filter(e => e % 2 === 1 || e === 64)) + '</hp:tbl>';
}

test('A10 compress only the nearest compatible edges and verify every projected span', async () => {
  const { document, entries, lost, before, after } = await roundTrip(hwpx(paragraph(wideGrid())));
  const columns = parseXml(document).getElementsByTagNameNS('*', 'gridCol');
  assert.equal(columns.length, 63);
  assert.equal(after.content[0].cells.length, 65);
  assert.ok(lost.some(entry => !entry.text && entry.what.includes('63')));
  assert.ok(+columns[31].getAttribute('w:w') >= 160 && +columns[31].getAttribute('w:w') <= 164);
  assert.deepEqual(compareContent(after, before), { equal: true, differences: [] });
  put(entries, main, document.replace('w:gridSpan w:val="2"', 'w:gridSpan w:val="1"'));
  assert.equal(compareContent(before, await readDocxContent(writeZip(entries))).equal, false);
});

test('A10 a row with 64 actual cells cannot fit Word without erasing a cell', async () => {
  const input = hwpx(paragraph(table([Array(64).fill('해든군')])));
  await assert.rejects(hwpxToDocx(input), /63.*열|열.*63/);
});

test('A10 tab positions stay within the signed Word limit', async () => {
  const input = hwpx(label, entries => {
    const stops = [-180000, -1110, 2500, 180000].map(pos => '<hh:tabItem type="LEFT" pos="' + pos + '"/>');
    put(entries, header, text(entries, header).replace(/<hh:tabPr id="0"[^>]*\/>/,
      '<hh:tabPr id="0">' + stops.join('') + '</hh:tabPr>'));
  });
  const { document } = await roundTrip(input);
  const tabs = Array.from(document.matchAll(/w:pos="(-?\d+)"/g), m => +m[1]);
  assert.ok(tabs.includes(-222) && tabs.includes(500));
  assert.ok(tabs.every(position => Math.abs(position) <= 31680));
});

test('A10 many coloured runs require no long custom property', async () => {
  const input = hwpx(Array.from({ length: 25 }, (_, i) =>
    label.replace('charPrIDRef="0"', 'charPrIDRef="' + (i % 2 ? '0' : '98') + '"')).join(''), entries => {
    put(entries, header, text(entries, header).replace('</hh:charProperties>',
      '<hh:charPr id="98" height="1200" textColor="#FFFFFF"/></hh:charProperties>'));
  });
  const { entries, before } = await roundTrip(input);
  const custom = 'docProps/custom.xml';
  if (entries.has(custom)) {
    const properties = parseXml(text(entries, custom)).getElementsByTagNameNS('*', 'property');
    for (const item of properties) assert.ok(item.textContent.length <= 255);
    entries.delete(custom);
  }
  assert.equal(compareContent(before, await readDocxContent(writeZip(entries))).equal, true);
});

async function compareChange(input, edit) {
  const { bytes } = await hwpxToDocx(input);
  const before = await readHwpxContent(input);
  const entries = readZip(bytes);
  assert.equal(compareContent(before, await readDocxContent(bytes)).equal, true);
  const doc = text(entries, main);
  const changed = edit(doc, entries);
  assert.notEqual(changed, doc);
  put(entries, main, changed);
  return compareContent(before, await readDocxContent(writeZip(entries)));
}

test('A11 a faulty black fill cannot certify itself with a matching custom property', async () => {
  const input = hwpx(paragraph(table([['가온시']])), entries => {
    put(entries, header, text(entries, header).replace('</hh:borderFills>',
      '<hh:borderFill id="98"><hc:fillBrush><hc:winBrush faceColor="#FF000000"/></hc:fillBrush></hh:borderFill></hh:borderFills>'));
    const section = 'Contents/section0.xml';
    put(entries, section, text(entries, section).replace('borderFillIDRef="1"', 'borderFillIDRef="98"'));
  });
  const result = await compareChange(input, (doc, entries) => {
    put(entries, 'docProps/custom.xml', '<Properties><property name="HWPX 원본 색과 문단">'
      + '{"ink":{"body":[[0,3,"000000","000000"]]}}</property></Properties>');
    return doc.replace('<w:tcPr>', '<w:tcPr><w:shd w:fill="000000"/>');
  });
  assert.ok(result.differences.some(item => item.path.startsWith('visibility.') && item.b.what));
});

const inRun = mark => doc => doc.replace('<w:rPr>', '<w:rPr>' + mark);
const inParagraph = mark => doc => doc.replace('<w:pPr>', '<w:pPr>' + mark);
for (const [name, edit, input] of [
  ['web hidden', inRun('<w:webHidden/>')],
  ['95 percent black shading', inRun('<w:shd w:val="pct95" w:color="000000" w:fill="FFFFFF"/>')],
  ['one point font', doc => doc.replace(/w:sz w:val="\d+"/, 'w:sz w:val="2"')],
  ['compressed width', inRun('<w:w w:val="1"/>')],
  ['overlapping letters', doc => doc.replace(/<w:spacing w:val="[^"]+"\/>/g, '')
    .replace('<w:rPr>', '<w:rPr><w:spacing w:val="-400"/>')],
  ['shift outside exact line', inRun('<w:position w:val="400"/>')],
  ['one point line', doc => doc.replace(/w:line="\d+"/, 'w:line="20"')],
  ['one point row', doc => doc.replace(/<w:trHeight [^>]+>/, '<w:trHeight w:val="20" w:hRule="exact"/>'),
    () => hwpx(paragraph(table([['가온시']])))],
  ['off-page indent', doc => doc.replace('w:left="0"', 'w:left="20000"')],
  ['off-page frame', inParagraph('<w:framePr w:w="2000" w:hAnchor="page" w:vAnchor="page" w:x="30000" w:y="30000"/>')],
  ['foreground overlay', doc => doc.replace(/behindDoc="(?:1|true)"/, 'behindDoc="0"'), () => withImage(picture)],
]) {
  test('A11 detect ' + name + ' with unchanged underlying letters', async () => {
    const result = await compareChange(input ? input() : hwpx(label), edit);
    assert.equal(result.equal, false);
    assert.ok(result.differences.some(d => d.path.startsWith('visibility.') && d.b.what));
  });
}

test('A11 automatic ink on black is legible', async () => {
  const result = await compareChange(hwpx(label), doc => doc.replace('<w:rPr>',
    '<w:rPr><w:shd w:fill="000000"/>').replace('w:color w:val="000000"', 'w:color w:val="auto"'));
  assert.deepEqual(result, { equal: true, differences: [] });
});

test('A10 the fixed HwpUnitChar margin matches the line position on the page', async () => {
  const input = hwpx(label.replace('</hp:p>', '<hp:linesegarray><hp:lineseg horzpos="36648"/></hp:linesegarray></hp:p>'),
    entries => {
      const alternate = '<hp:switch><hp:case hp:required-namespace="http://www.hancom.co.kr/hwpml/2016/HwpUnitChar">'
        + '<hh:margin><hc:left unit="HWPUNIT" value="36648"/></hh:margin></hp:case>'
        + '<hp:default><hh:margin><hc:left unit="HWPUNIT" value="73296"/></hh:margin></hp:default></hp:switch>';
      put(entries, header, text(entries, header).replace(/<hh:margin>.*?<\/hh:margin>/, alternate));
    });
  const { document, before, after } = await roundTrip(input);
  assert.match(document, /<w:ind w:left="7330"/);
  assert.equal(compareContent(before, after).equal, true);
});

test('A11 original one-point text is disclosed and has a bounded exception', async () => {
  const input = hwpx(label + label.replace('charPrIDRef="0"', 'charPrIDRef="98"'), entries => {
    put(entries, header, text(entries, header).replace('</hh:charProperties>',
      '<hh:charPr id="98" height="100" textColor="#000000"/></hh:charProperties>'));
  });
  const { lost, before, after, document, entries } = await roundTrip(input);
  assert.ok(lost.some(entry => !entry.text && entry.what.includes('1포인트')));
  assert.equal(compareContent(before, after).equal, true);
  put(entries, main, document.replace(/w:sz w:val="\d+"/, 'w:sz w:val="2"'));
  assert.equal(compareContent(before, await readDocxContent(writeZip(entries))).equal, false);
});

test('A10 an estimated full raster keeps its outer pixel, an explicit cut does not', async () => {
  function cut(dimensions) {
    const area = '<hp:imgDim ' + dimensions + '/><hp:imgClip left="0" top="0" right="1425" bottom="1425"/>';
    return picture.replace('<hc:img', area + '<hc:img');
  }
  const data = Buffer.alloc(54 + 20 * 20 * 3);
  data.write('BM');
  data.writeUInt32LE(data.length, 2);
  data.writeUInt32LE(54, 10);
  data.writeUInt16LE(1, 26);
  data.writeUInt16LE(24, 28);
  data.writeUInt32LE(40, 14);
  data.writeInt32LE(20, 18);
  data.writeInt32LE(20, 22);
  const input = hwpx(paragraph(cut('dimwidth="0" dimheight="0"')
    + cut('dimwidth="1500" dimheight="1500"')) + label, entries => entries.set('BinData/dot.bmp', data));
  const { bytes } = await hwpxToDocx(input);
  const doc = text(readZip(bytes), main);
  const clips = parseXml(doc).getElementsByTagNameNS('*', 'srcRect');
  const cuts = Array.from(clips).filter(clip => Number(clip.getAttribute('r')) > 0);
  assert.equal(cuts.length, 1);
  assert.equal(cuts[0].getAttribute('r'), '5000');
  assert.equal(cuts[0].getAttribute('b'), '5000');
});

test('A10 row heights are capped at 31680 twips and can grow with their contents', async () => {
  const heights = [300, 31679, 31680, 31681, 51132];
  let index = 0;
  const grid = table(heights.map(() => ['가온시'])).replaceAll('height="1500"',
    () => 'height="' + heights[index++] * 5 + '"');
  const { document, before, after } = await roundTrip(hwpx(paragraph(grid)));
  const rows = Array.from(parseXml(document).getElementsByTagNameNS('*', 'trHeight'));
  assert.deepEqual(rows.map(row => Number(row.getAttribute('w:val'))), [300, 31679, 31680, 31680, 31680]);
  assert.ok(rows.every(row => row.getAttribute('w:hRule') === 'atLeast'));
  assert.equal(compareContent(before, after).equal, true);
});
