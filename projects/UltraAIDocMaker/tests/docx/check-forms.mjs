// Offline verification. Pass the folder containing the original forms.
// The index (all.json) and converted HWP files (<id>.hwpx) can be supplied
// separately. By default both are read from the same folder as the originals.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { readZip } from '../../skills/ultra-ai-doc-maker/lib/adapters/zip.mjs';
import { parseXml } from '../../skills/ultra-ai-doc-maker/lib/adapters/xml.mjs';
import { readHwpxContent } from '../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs';
import { hwpxToDocx } from '../../skills/ultra-ai-doc-maker/lib/docx/convert.mjs';
import { readDocxContent } from '../../skills/ultra-ai-doc-maker/lib/docx/content.mjs';
import { compareContent } from '../../skills/ultra-ai-doc-maker/lib/docx/parity.mjs';
import { inspectVisibility, visibility } from './check-visibility.mjs';

const [forms, index, converted = forms] = process.argv.slice(2);
if (!forms) {
  console.error('사용법: node tests/docx/check-forms.mjs <원본 폴더> [목록 파일] [변환본 폴더]');
  process.exit(1);
}
const manifest = index ?? join(forms, 'all.json');
const rows = JSON.parse(readFileSync(manifest, 'utf8')).filter(row => row.usable === 'yes');
assert.equal(rows.length, 1054);
const stats = {
  total: 0, accepted: 0, refused: 0, unexplained: 0, oldRefusals: 0, recovered: 0,
  xmlParts: 0, images: 0, clipped: 0, widthWarnings: 0, generated: 0, changedProperties: 0,
  marks: 0, boxForms: 0, captionForms: 0, combinedForms: 0, automaticForms: 0,
  baselineShifts: 0, diagonals: 0, losses: {}, warnings: {},
  footnotes: 0, noteForms: 0, equations: 0, equationForms: 0,
  originalCharacters: 0, outputCharacters: 0, masterPages: 0,
  crops: 0, croppedForms: 0, widest: 0, compressed: 0, maxProperty: 0, maxTab: 0,
  widths: 0, widthsOff: 0, symbols: 0, missingPictures: 0,
};
const decoder = new TextDecoder();

function cellWidths(input, document) {
  const requested = [];
  for (const [path, bytes] of readZip(input)) {
    if (!/^Contents\/section\d+\.xml$/.test(path)) continue;
    const source = decoder.decode(bytes);
    for (const match of source.matchAll(/<hp:cellSz\b[^>]*\bwidth="(\d+)"/g)) {
      requested.push(+match[1]);
    }
  }
  const actual = [];
  for (const props of document.getElementsByTagNameNS('*', 'tcPr')) {
    const merge = props.getElementsByTagNameNS('*', 'vMerge')[0];
    if (merge && merge.getAttribute('w:val') !== 'restart') continue;
    const size = props.getElementsByTagNameNS('*', 'tcW')[0];
    actual.push(Number(size?.getAttribute('w:w')));
  }
  // Compare as a multiset because a floating table can move to the next line.
  requested.sort((a, b) => a - b);
  actual.sort((a, b) => a - b);
  stats.widths += requested.length;
  // Two independently rounded endpoints differ from their exact distance
  // by strictly less than one twip (five HWPUNIT). Integral widths stay exact.
  const mismatches = requested.filter((size, i) => size > 0 && Math.abs(actual[i] * 5 - size) >= 5).length;
  if (mismatches || requested.length !== actual.length) {
    stats.widthsOff++;
    console.log('widths', requested.length, actual.length, mismatches);
  }
}

async function inspect(input, bytes, before, accepted, lost) {
  const entries = readZip(bytes);
  let main;
  let crops = 0;
  for (const [path, data] of entries) {
    if (!/\.(xml|rels)$/.test(path)) continue;
    const doc = parseXml(decoder.decode(data));
    for (const grid of doc.getElementsByTagNameNS('*', 'tblGrid')) {
      stats.widest = Math.max(stats.widest, grid.getElementsByTagNameNS('*', 'gridCol').length);
    }
    for (const stop of doc.getElementsByTagNameNS('*', 'tab')) {
      stats.maxTab = Math.max(stats.maxTab, Math.abs(Number(stop.getAttribute('w:pos'))));
    }
    if (path === 'docProps/custom.xml') {
      for (const property of doc.getElementsByTagNameNS('*', 'property')) {
        stats.maxProperty = Math.max(stats.maxProperty, property.textContent.length);
      }
    }
    for (const rect of doc.getElementsByTagNameNS('*', 'srcRect')) {
      const [l, t, r, b] = ['l', 't', 'r', 'b'].map(name => Number(rect.getAttribute(name)));
      assert.ok(l + r < 100000 && t + b < 100000);
      if (Math.max(l, t, r, b) > 0) crops++;
    }
    stats.xmlParts++;
    if (path === 'word/document.xml') main = doc;
  }
  for (const inline of main.getElementsByTagNameNS('*', 'inline')) {
    let p = inline;
    while (p && p.localName !== 'p') p = p.parentNode;
    const spacing = p?.getElementsByTagNameNS('*', 'spacing')[0];
    const height = Number(inline.getElementsByTagNameNS('*', 'extent')[0]?.getAttribute('cy'));
    if (spacing?.getAttribute('w:lineRule') === 'exact' && height / 635 > +spacing.getAttribute('w:line')) {
      stats.clipped++;
    }
  }
  stats.crops += crops;
  if (crops) stats.croppedForms++;
  if (lost.some(item => item.what.includes('63열'))) stats.compressed++;
  stats.diagonals += main.getElementsByTagNameNS('*', 'tr2bl').length + main.getElementsByTagNameNS('*', 'tl2br').length;
  stats.baselineShifts += main.getElementsByTagNameNS('*', 'vertAlign').length;
  stats.symbols += (main.documentElement.textContent.match(/[\uf0e8\uf0a7\uf09f]/giu) ?? []).length;
  cellWidths(input, main);
  await inspectVisibility(entries, main, before, accepted, lost);
}

function generated(content) {
  let count = 0;
  for (const block of content) {
    if (block.generated) count++;
    if (block.kind === 'table') for (const cell of block.cells) count += generated(cell.content);
  }
  return count;
}

function characters(blocks) {
  let count = 0;
  for (const block of blocks) {
    if (block.kind === 'p') count += Array.from(block.text.replace(/\s/gu, '')).length;
    else for (const cell of block.cells) count += characters(cell.content);
  }
  return count;
}

function noteTexts(content) {
  const texts = [];
  for (const block of content) {
    if (block.kind === 'table') {
      for (const cell of block.cells) texts.push(...noteTexts(cell.content));
    } else if (block.note === 'footNote') texts.push(block.text);
  }
  return texts;
}

function inspectNotesAndEquations(input, output, after, tags) {
  if (!tags.footNote && !tags.equation) return;
  const texts = [];
  const scripts = [];
  for (const [name, data] of readZip(input)) {
    if (!/^Contents\/section\d+\.xml$/.test(name)) continue;
    const section = parseXml(decoder.decode(data));
    for (const note of section.getElementsByTagNameNS('*', 'footNote')) {
      texts.push(Array.from(note.getElementsByTagNameNS('*', 't'), t => t.textContent).join(''));
    }
    for (const equation of section.getElementsByTagNameNS('*', 'equation')) {
      scripts.push(equation.getElementsByTagNameNS('*', 'script')[0].textContent.trim());
    }
  }
  if (texts.length) {
    const main = parseXml(decoder.decode(readZip(output.bytes).get('word/document.xml')));
    assert.equal(main.getElementsByTagNameNS('*', 'footnoteReference').length, texts.length);
    assert.deepEqual(noteTexts(after.content), texts);
    stats.noteForms++;
    stats.footnotes += texts.length;
  }
  if (scripts.length) {
    const lost = output.lost.filter(item => item.text);
    assert.equal(lost.reduce((n, item) => n + item.count, 0), scripts.length);
    for (const script of new Set(scripts)) {
      const item = lost.find(entry => entry.what.includes('수식') && entry.what.includes(script));
      assert.equal(item?.count, scripts.filter(s => s === script).length);
    }
    stats.equationForms++;
    stats.equations += scripts.length;
  }
}

async function verify(row) {
  const original = readFileSync(join(forms, row.file));
  assert.equal(original.length, row.inSize);
  // The DOCX converter accepts HWPX only. Use the supplied conversion for HWP.
  const input = row.format === 'hwp' ? readFileSync(join(converted, row.id + '.hwpx')) : original;
  const before = await readHwpxContent(input);
  const output = await hwpxToDocx(input);
  const after = await readDocxContent(output.bytes);
  const result = compareContent(before, { ...after, lost: output.lost });
  stats.originalCharacters += characters(before.content);
  stats.outputCharacters += characters(after.content);
  const masters = before.content.filter(b => b.masterPage);
  if (masters.length) {
    assert.deepEqual(after.content.filter(b => b.masterPage), masters);
    stats.masterPages++;
  }
  await inspect(input, output.bytes, before, result.equal, output.lost);
  inspectNotesAndEquations(input, output, after, row.raw.tags);
  stats.images += after.pictures;
  if ((row.raw.tags.pic ?? 0) !== after.pictures) stats.missingPictures++;
  stats.generated += generated(before.content);
  if (row.raw.tags.drawText) stats.boxForms++;
  if (row.raw.tags.caption) stats.captionForms++;
  if (row.raw.tags.compose) stats.combinedForms++;
  if (Object.keys(row.raw.autoHeads).length) stats.automaticForms++;
  if (row.raw.tags.markpenBegin || row.raw.tags.titleMark) stats.marks++;
  if (!row.ok) stats.oldRefusals++;
  if (result.differences.some(d => d.path.startsWith('properties'))) stats.changedProperties++;
  if (output.lost.some(item => item.what.includes('셀 너비'))) stats.widthWarnings++;
  for (const item of output.lost) {
    const counts = item.text ? stats.losses : stats.warnings;
    counts[item.what] = (counts[item.what] || 0) + item.count;
  }
  if (result.equal) {
    stats.accepted++;
    if (!row.ok) stats.recovered++;
  } else {
    const lost = output.lost.filter(item => item.text);
    if (!lost.length) stats.unexplained++;
    stats.refused++;
    console.log(row.id, row.file, lost, before.unread, after.unread, result.differences.slice(0, 2).map(d => d.path));
  }
}

for (const row of rows) {
  stats.total++;
  try {
    await verify(row);
  } catch (error) {
    stats.unexplained++;
    console.log(row.id, row.file, error.code || error.name, 'verification failed');
  }
}
console.log(process.version, JSON.stringify({ ...stats, visibility }));
assert.equal(stats.accepted + stats.refused, rows.length);
assert.equal(stats.crops, 6);
assert.equal(stats.croppedForms, 5);
assert.equal(stats.widest, 63);
assert.equal(stats.compressed, 1);
assert.ok(stats.maxProperty <= 255);
assert.ok(stats.maxTab <= 31680);
assert.equal(stats.clipped, 0);
assert.equal(stats.missingPictures, 0);
assert.equal(stats.symbols, 0);
assert.equal(stats.unexplained, 0);
assert.equal(stats.noteForms, 2);
assert.equal(stats.footnotes, 7);
assert.equal(stats.equationForms, 1);
assert.equal(stats.equations, 4);
assert.equal(stats.refused, stats.equationForms);
assert.equal(stats.changedProperties, 0);
assert.equal(stats.widthsOff, 0);
assert.equal(stats.masterPages, 1);
assert.equal(stats.originalCharacters, stats.outputCharacters);
assert.equal(visibility.shortLines, 0);
assert.equal(visibility.whiteTests, stats.accepted);
assert.equal(visibility.whiteDetected, visibility.whiteTests);
assert.equal(visibility.mergeDetected, visibility.mergeTests);
