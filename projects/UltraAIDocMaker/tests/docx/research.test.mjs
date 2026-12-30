import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { parseXml } from '../../skills/ultra-ai-doc-maker/lib/adapters/xml.mjs';
import { readZip } from '../../skills/ultra-ai-doc-maker/lib/adapters/zip.mjs';
import { compareContent } from '../../skills/ultra-ai-doc-maker/lib/docx/parity.mjs';
import { readHwpxContent as readStub } from './stubs/content.mjs';
import { parseWithKordoc } from './stubs/lib/adapters/kordoc.mjs';
import { allText, fixture, roundTrip, text } from './helpers.mjs';

// Character counts include the report cover and bands. Test phone numbers are
// 000-0000-0000, one character longer in notice, report and the registration form.
const samples = [
  ['sihaeng', 559, 3], ['notice', 287, 1], ['report', 481, 9],
  ['a', 728, 2], ['b', 1756, 2], ['e', 347, 1], ['d', 1058, 2], ['licbyl-18010101', 1676, 8],
];
// By default use the repository fixtures. For a comparison with the original
// samples, supply one directory of matching <name>.hwpx and <name>.docx pairs.
const research = process.env.UADM_DOCX_RESEARCH_DIR;

const children = (node, tag) => Array.from(node.childNodes).filter(item => item.localName === tag);
const elements = (node, tag) => Array.from(node.getElementsByTagNameNS('*', tag));

function gridWidths(document) {
  return elements(parseXml(document), 'tblGrid')
    .map(grid => children(grid, 'gridCol').map(column => Number(column.getAttribute('w:w'))));
}

// Test the original cell boundaries, not the prototype's rounding errors
// or the fictitious one-twip columns it inserted inside large merged cells.
function checkWidths(name, input, document) {
  const source = parseXml(text(readZip(input), 'Contents/section0.xml'));
  const originals = elements(source, 'tbl');
  const actual = gridWidths(document);
  const previous = research && gridWidths(text(
    readZip(readFileSync(join(research, name + '.docx'))), 'word/document.xml'));
  assert.equal(actual.length, originals.length);
  for (const [i, table] of originals.entries()) {
    const grid = actual[i];
    const positions = new Map([[0, 0]]);
    let conflicting = false;
    for (const row of children(table, 'tr')) {
      for (const cell of children(row, 'tc')) {
        const start = Number(children(cell, 'cellAddr')[0].getAttribute('colAddr'));
        const end = start + Number(children(cell, 'cellSpan')[0].getAttribute('colSpan'));
        const width = Number(children(cell, 'cellSz')[0].getAttribute('width'));
        assert.ok(positions.has(start));
        const right = positions.get(start) + width;
        if (positions.has(end) && positions.get(end) !== right) conflicting = true;
        positions.set(end, right);
      }
    }
    assert.equal(grid.length, Number(table.getAttribute('colCnt')));
    if (conflicting) {
      // For conflicting originals preserve the measured fallback, including
      // the correction of the span that was over 10 mm too wide in form a.
      if (name === 'a') assert.equal(grid.at(-1), 1342);
      else if (previous) assert.deepEqual(grid, previous[i]);
      continue;
    }
    for (const [edge, position] of positions) {
      assert.equal(grid.slice(0, edge).reduce((a, b) => a + b, 0), Math.round(position / 5));
    }
  }
}

function* tables(content) {
  for (const block of content) {
    if (block.kind !== 'table') continue;
    yield block;
    for (const cell of block.cells) yield* tables(cell.content);
  }
}

function cover(document, entries) {
  assert.match(document, /<w:titlePg\/>/);
  assert.match(document, /<w:pageBreakBefore\/>/);
  assert.match(document, /<w:pgNumType w:start="0"/);
  const rels = text(entries, 'word/_rels/document.xml.rels');
  function footer(type) {
    const id = document.match(new RegExp('<w:footerReference w:type="' + type + '" r:id="([^"]+)"'))[1];
    const path = rels.match(new RegExp('<Relationship [^>]*Id="' + id + '"[^>]*Target="([^"]+)"'))[1];
    return text(entries, 'word/' + path);
  }
  assert.match(footer('default'), /\bPAGE\b/);
  assert.doesNotMatch(footer('first'), /\bPAGE\b/);
}

function letter(document, entries) {
  assert.match(document, /<w:pgSz w:w="11906" w:h="16838"/);
  assert.match(document, /<w:pgMar w:top="1134" w:right="850" w:bottom="850" w:left="1134"/);
  assert.match(document, /w:eastAsia="굴림체"/);
  assert.match(document, /<w:sz w:val="28"/);
  assert.match(document, /<w:w w:val="95"/);
  assert.match(document, /<w:ind w:left="720" w:right="0" w:hanging="480"/);
  assert.match(document, /<w:tab w:val="left" w:pos="720"/);
  assert.match(document, /<w:spacing [^>]*w:line="448" w:lineRule="exact"/);
  assert.match(document, /<w:top w:val="single" w:color="000000" w:sz="9"/);
  assert.match(document, /<w:shd w:fill="DFE6F7"/);
  assert.deepEqual(gridWidths(document)[0], [1390, 7013, 1445]);
  assert.match(document, /<w:vMerge w:val="restart"/);
  assert.match(document, /<w:vMerge w:val="continue"/);
  assert.equal([...entries.keys()].some(key => key.startsWith('word/fonts/')), false);
}

async function boundarySurvey(input, before, after) {
  // kordoc's flattened HWPX cell text joins the cells with " / ". The two
  // original cells are distinct and neither contains a slash.
  const parsed = await parseWithKordoc(input);
  const cells = parsed.blocks.flatMap(block => block.table?.cells.flat() ?? []);
  const joined = cells.find(cell => cell.text === '지방자치단체의 / 장 직인');
  assert.ok(joined);
  assert.deepEqual(joined.blocks[0].table.cells[0].map(cell => cell.text), ['지방자치단체의', '장 직인']);
  for (const { content } of [before, after]) {
    const seal = [...tables(content)].find(item => item.rows === 1 && item.cols === 2);
    assert.deepEqual(seal.cells.map(cell => allText(cell.content)), ['지방자치단체의', '장직인']);
    assert.equal(allText(content).match(/\//g).length, 11);
  }
}

for (const [name, characters, count] of samples) {
  test('A10 research, XML, kordoc, stub and P2 readers: ' + name, async () => {
    const input = research ? readFileSync(join(research, name + '.hwpx')) : fixture(name);
    const { entries, before, after, document, lost } = await roundTrip(input);
    const oracle = await readStub(input);
    assert.deepEqual(compareContent(oracle, after), { equal: true, differences: [] });
    const phoneDelta = research && ['notice', 'report', 'b'].includes(name) ? 1 : 0;
    assert.equal(Array.from(allText(after.content)).length, characters - phoneDelta);
    assert.equal([...tables(after.content)].length, count);
    checkWidths(name, input, document);
    if (['sihaeng', 'notice', 'report'].includes(name)) {
      assert.deepEqual(lost, [{ what: '표의 떠 있는 위치', count: 1, text: false }]);
    } else if (name === 'a') {
      assert.deepEqual(lost, [{ what: '표 격자와 5mm 넘게 다른 셀 너비', count: 3, text: false }]);
    } else if (name === 'licbyl-18010101') {
      assert.match(allText(after.content), /►\(갈색\)/);
      assert.deepEqual(lost, []);
    } else {
      assert.deepEqual(lost, []);
    }
    if (name === 'report') cover(document, entries);
    if (name === 'sihaeng') letter(document, entries);
    if (name === 'licbyl-18010101') await boundarySurvey(input, before, after);
  });
}
