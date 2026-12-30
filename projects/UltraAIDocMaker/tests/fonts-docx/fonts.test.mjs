import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { packDocx } from '../../skills/ultra-ai-doc-maker/lib/adapters/docx.mjs';
import { readZip } from '../../skills/ultra-ai-doc-maker/lib/adapters/zip.mjs';
import { readDocxContent } from '../../skills/ultra-ai-doc-maker/lib/docx/content.mjs';
import { hwpxToDocx } from '../../skills/ultra-ai-doc-maker/lib/docx/convert.mjs';
import { compareContent } from '../../skills/ultra-ai-doc-maker/lib/docx/parity.mjs';
import { replacement } from '../../skills/ultra-ai-doc-maker/lib/fonts/table.mjs';
import { readHwpxContent } from '../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs';
import { checkDocx, paragraph, part, table, text } from '../docx/helpers.mjs';
import { declarations, elements, main, rel, runNames, sfnt, source, styled, tablePath, tableRels, word } from './helpers.mjs';

const special = '가온 & "새봄" <빛> \'별\'';
const regular = 'NanumMyeongjo-Regular.ttf';
const bold = 'NanumMyeongjo-Bold.ttf';
const gothic = 'NanumGothic-Regular.ttf';
const gothicBold = 'NanumGothic-Bold.ttf';
const headline = replacement('HY헤드라인M');
const heavy = headline.regular;
const settings = 'word/settings.xml';
const types = '[Content_Types].xml';
const children = node => Array.from(node.childNodes).filter(child => child.nodeType === 1);
const binaries = entries => [...entries.keys()].filter(path => path.startsWith('word/fonts/'));

function checkProperties(font, alt, panose, family, ...weights) {
  assert.deepEqual(children(font).map(node => [node.localName, node.getAttributeNS(word, 'val')]), [
    ['altName', alt], ['panose1', panose], ['charset', '81'], ['family', family], ['pitch', 'variable'],
    ...weights.map(tag => [tag, null]),
  ]);
}

function checkUnknown(font) {
  assert.deepEqual(children(font).map(node => [node.localName, node.getAttributeNS(word, 'val')]), [['charset', '81']]);
}

function checkNoFiles(entries) {
  assert.deepEqual(binaries(entries), []);
  assert.doesNotMatch(text(entries, tablePath), /w:embed|w:fontKey/);
  assert.equal(elements(entries, tableRels, 'Relationship', '*').length, 0);
  assert.doesNotMatch(text(entries, settings), /w:embedTrueTypeFonts|w:saveSubsetFonts/);
}

const mixed = source([['휴먼명조', 'Dotum'], [special, 'Batang'], ['바탕', '새별체'], ['HY견고딕']],
  paragraph('<hp:t>휴먼명조<hp:tab/>ABC</hp:t>') + styled(1, paragraph('<hp:t>두 번째</hp:t>'))
  + styled(2, paragraph('<hp:t>세 번째</hp:t>')));

test('declarations include defaults, escape names and omit unused HWPX styles without loading files', async () => {
  const { bytes, lost } = await hwpxToDocx(mixed, { loadFont: async () => assert.fail('unexpected font load') });
  assert.deepEqual(lost, []);
  const entries = readZip(bytes);
  const fonts = declarations(entries);
  assert.deepEqual(new Set(fonts.keys()), new Set(['맑은 고딕', '휴먼명조', 'Dotum', special, 'Batang', '바탕', '새별체']));
  checkProperties(fonts.get('휴먼명조'), '나눔명조,NanumMyeongjo', '02020603020101020101', 'roman');
  checkProperties(fonts.get('맑은 고딕'), '나눔고딕,NanumGothic', '020D0604000000000000', 'swiss');
  checkUnknown(fonts.get(special));
  checkUnknown(fonts.get('새별체'));
  assert.deepEqual(runNames(entries, main)[0], ['Dotum', 'Dotum', '휴먼명조', '휴먼명조']);
  assert.match(text(entries, tablePath), /가온 &amp; &quot;새봄&quot; &lt;빛&gt;/);
  assert.equal(elements(entries, 'word/_rels/document.xml.rels', 'Relationship', '*')
    .filter(node => node.getAttribute('Type') === rel + '/fontTable' && node.getAttribute('Target') === 'fontTable.xml').length, 1);
  assert.equal(elements(entries, types, 'Override', '*').filter(node => node.getAttribute('PartName') === '/' + tablePath
    && node.getAttribute('ContentType') === 'application/vnd.openxmlformats-officedocument.wordprocessingml.fontTable+xml').length, 1);
  checkNoFiles(entries);
});

async function embedded(input, expected) {
  const originals = new Map();
  const loadFont = async file => {
    assert.ok(expected.includes(file), file);
    assert.ok(!originals.has(file), 'loaded twice: ' + file);
    const bytes = sfnt(file);
    originals.set(file, bytes);
    return bytes;
  };
  const result = await hwpxToDocx(input, { embedFonts: true, loadFont });
  assert.deepEqual(new Set(originals.keys()), new Set(expected));
  for (const [file, bytes] of originals) assert.deepEqual(bytes, sfnt(file));
  const entries = readZip(result.bytes);
  return { ...result, entries, fonts: declarations(entries) };
}

function checkFiles(entries, fonts, expected) {
  const links = elements(entries, tableRels, 'Relationship', 'http://schemas.openxmlformats.org/package/2006/relationships');
  assert.equal(links.length, expected.length);
  assert.equal(binaries(entries).length, expected.length);
  assert.equal(elements(entries, types, 'Default', '*').filter(node => node.getAttribute('Extension') === 'odttf'
    && node.getAttribute('ContentType') === 'application/vnd.openxmlformats-officedocument.obfuscatedFont').length, 1);
  assert.equal(elements(entries, settings, 'embedTrueTypeFonts').length, 1);
  assert.equal(elements(entries, settings, 'saveSubsetFonts').length, 0);
  const seen = new Set();
  for (const [face, tag, file] of expected) {
    const embeds = Array.from(fonts.get(face).getElementsByTagNameNS(word, tag));
    assert.equal(embeds.length, 1);
    const id = embeds[0].getAttributeNS(rel, 'id');
    const link = links.find(node => node.getAttribute('Id') === id);
    assert.equal(link.getAttribute('Type'), rel + '/font');
    const target = link.getAttribute('Target');
    assert.match(target, /^fonts\/font[1-9]\d*\.odttf$/);
    assert.ok(!seen.has(target));
    seen.add(target);
    const guid = embeds[0].getAttributeNS(word, 'fontKey');
    assert.match(guid, /^\{[0-9A-F]{8}(?:-[0-9A-F]{4}){3}-[0-9A-F]{12}\}$/);
    const hex = guid.replace(/[{}-]/g, '').toLowerCase();
    const original = sfnt(file);
    const weight = tag === 'embedRegular' ? 'regular' : 'bold';
    assert.equal(hex, createHash('sha256').update(original).update(weight).digest('hex').slice(0, 32));
    const copy = Buffer.from(entries.get('word/' + target));
    assert.notDeepEqual(copy.subarray(0, 32), original.subarray(0, 32));
    const key = Buffer.from(hex, 'hex').reverse();
    for (let i = 0; i < 32; i++) copy[i] ^= key[i % 16];
    assert.deepEqual(copy, original);
  }
}

test('embedding maps each script independently, keeps unknown fonts and coalesces aliases and tabs', async () => {
  const { entries, fonts } = await embedded(mixed, [regular, gothic]);
  assert.deepEqual(runNames(entries, main), [
    ...Array(3).fill(['나눔고딕', '나눔고딕', '나눔명조', '나눔명조']),
    ['나눔명조', '나눔명조', special, special], ['새별체', '새별체', '나눔명조', '나눔명조'],
  ]);
  assert.match(text(entries, main), /<w:t[^>]*>휴먼명조<\/w:t>/);
  assert.deepEqual(new Set(fonts.keys()), new Set(['나눔고딕', '나눔명조', special, '새별체']));
  checkProperties(fonts.get('나눔명조'), 'NanumMyeongjo', '02020603020101020101', 'roman', 'embedRegular');
  checkProperties(fonts.get('나눔고딕'), 'NanumGothic', '020D0604000000000000', 'swiss', 'embedRegular');
  checkUnknown(fonts.get(special));
  checkFiles(entries, fonts, [['나눔명조', 'embedRegular', regular], ['나눔고딕', 'embedRegular', gothic]]);
});

test('the adapter preserves all four script choices even when none of them match', async () => {
  const font = { ascii: 'Batang', hAnsi: special, eastAsia: '돋움', cs: 'HY견고딕' };
  const runs = [{ kind: 'text', text: '새봄', style: { font } }];
  const section = { blocks: [{ kind: 'p', props: {}, runs }], props: {}, headers: {}, footers: {} };
  const bytes = await packDocx({ sections: [section], metadata: {}, embedFonts: true, loadFont: async file => sfnt(file) });
  const entries = readZip(bytes);
  assert.deepEqual(runNames(entries, main), [['나눔명조', special, '나눔고딕', headline.face]]);
  checkFiles(entries, declarations(entries), [
    ['나눔명조', 'embedRegular', regular], ['나눔고딕', 'embedRegular', gothic], [headline.face, 'embedRegular', heavy],
  ]);
});

test('bold alone uses only the bold slot, including a single-weight face', async () => {
  assert.equal(headline.bold, null);
  const input = source([['HY헤드라인M', 'Batang', true]], paragraph('<hp:t>새봄</hp:t>'));
  const { entries, fonts } = await embedded(input, [bold, heavy]);
  checkProperties(fonts.get(headline.face), headline.latin, headline.panose, 'swiss', 'embedBold');
  checkProperties(fonts.get('나눔명조'), 'NanumMyeongjo', '02020603020101020101', 'roman', 'embedBold');
  checkProperties(fonts.get('나눔고딕'), 'NanumGothic', '020D0604000000000000', 'swiss');
  checkFiles(entries, fonts, [['나눔명조', 'embedBold', bold], [headline.face, 'embedBold', heavy]]);
});

test('only a text run that inherits the document font needs its file', async () => {
  const unknown = source([[special]], paragraph('<hp:t>본문</hp:t>'));
  checkNoFiles((await embedded(unknown, [])).entries);
  const inherited = source([[special]], styled(99, paragraph('<hp:t>본문</hp:t>')));
  const { entries, fonts } = await embedded(inherited, [gothic]);
  checkFiles(entries, fonts, [['나눔고딕', 'embedRegular', gothic]]);
});

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const picture = '<hp:pic><hp:sz width="7200" height="3600"/><hp:pos treatAsChar="1"/>'
  + '<hc:img binaryItemIDRef="dot"/></hp:pic>';
const styles = [['새별체'], ['HY헤드라인M'], ['굴림', '굴림', true], ['바탕'],
  ['HY견고딕', 'HY견고딕', true], ['함초롬바탕', '함초롬바탕', true]];
const body = paragraph(styled(1, part('header', '가온시')) + styled(2, part('footer', '해든군'))
  + '<hp:t>안내</hp:t>' + styled(3, part('footNote', '근거')) + '<hp:t>본문</hp:t>'
  + styled(4, part('endNote', '설명')) + picture)
  + paragraph(styled(5, table([['하나', '둘']])));
const stories = source(styles, body, entries => entries.set('BinData/dot.png', png));

test('headers, footers, footnotes, endnotes and cells each contribute distinct weights', async () => {
  const off = readZip((await hwpxToDocx(stories)).bytes);
  checkNoFiles(off);
  assert.deepEqual(new Set(declarations(off).keys()),
    new Set(['맑은 고딕', '새별체', 'HY헤드라인M', '굴림', '바탕', 'HY견고딕', '함초롬바탕']));
  const { entries, fonts } = await embedded(stories, [regular, bold, gothicBold, heavy]);
  for (const [path, face] of [['header1', headline.face], ['footer1', '나눔고딕'],
    ['footnotes', '나눔명조'], ['endnotes', headline.face]]) {
    assert.deepEqual(runNames(entries, 'word/' + path + '.xml'), [Array(4).fill(face)]);
  }
  checkProperties(fonts.get('나눔명조'), 'NanumMyeongjo', '02020603020101020101', 'roman', 'embedRegular', 'embedBold');
  checkProperties(fonts.get(headline.face), headline.latin, headline.panose, 'swiss',
    'embedRegular', 'embedBold');
  checkFiles(entries, fonts, [
    ['나눔명조', 'embedRegular', regular], ['나눔명조', 'embedBold', bold], ['나눔고딕', 'embedBold', gothicBold],
    [headline.face, 'embedRegular', heavy], [headline.face, 'embedBold', heavy],
  ]);
});

test('whole DOCX bytes repeat and embedding preserves text, table cells, notes and the picture', async () => {
  const options = { embedFonts: true, loadFont: async file => sfnt(file) };
  const off = await hwpxToDocx(stories);
  const on = await hwpxToDocx(stories, options);
  const again = await hwpxToDocx(stories, options);
  assert.deepEqual(on, again);
  assert.deepEqual(on.lost, off.lost);
  const before = await readHwpxContent(stories);
  const plain = await readDocxContent(off.bytes);
  const embedded = await readDocxContent(on.bytes);
  assert.deepEqual(compareContent(before, { ...plain, lost: off.lost }), { equal: true, differences: [] });
  assert.deepEqual(compareContent(before, { ...embedded, lost: on.lost }), { equal: true, differences: [] });
  assert.deepEqual(compareContent(plain, embedded), { equal: true, differences: [] });
  assert.equal(embedded.content.find(block => block.kind === 'table').cells.length, 2);
  assert.equal(embedded.pictures, 1);
  const { entries } = await checkDocx(on.bytes);
  const media = [...entries.keys()].find(path => path.startsWith('word/media/'));
  assert.deepEqual(Buffer.from(entries.get(media)), png);
  assert.deepEqual(entries.get(media), readZip(off.bytes).get(media));
});
