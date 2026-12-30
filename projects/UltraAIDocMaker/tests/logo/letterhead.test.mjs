import assert from 'node:assert/strict';
import test from 'node:test';
import { parseXml, writeXml } from '../../skills/ultra-ai-doc-maker/lib/adapters/xml.mjs';
import { placeLogo } from '../../skills/ultra-ai-doc-maker/lib/hwpx/logo.mjs';

const ns = 'xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph"';
const logo = { type: 'png', width: 100, height: 100, bytes: new Uint8Array(1) };

function cell(row, column, inner, width = 6949) {
  return '<hp:tc><hp:subList><hp:p paraPrIDRef="8"><hp:run>' + inner + '</hp:run></hp:p></hp:subList>' +
    `<hp:cellAddr colAddr="${column}" rowAddr="${row}"/><hp:cellSz width="${width}" height="5608"/>` +
    '<hp:cellMargin left="141" right="141" top="141" bottom="141"/></hp:tc>';
}

function place(left, name = '<hp:t>가온시</hp:t>') {
  const section = parseXml(`<hp:sec ${ns}><hp:tbl id="4">${left}${cell(1, 1, name)}</hp:tbl></hp:sec>`);
  const manifest = parseXml('<opf:package xmlns:opf="http://www.idpf.org/2007/opf/"><opf:manifest><opf:item id="logo"/></opf:manifest></opf:package>');
  const entries = new Map([['BinData/logo2.jpg', new Uint8Array(1)]]);
  const before = [writeXml(section), writeXml(manifest), entries.size];
  const run = () => placeLogo({ entries, section, manifest, institution: '가온시', logo, paragraph: () => '99' });
  return { run, entries, section, before, state: () => [writeXml(section), writeXml(manifest), entries.size] };
}

test('L3 a letterhead that is not as expected is left alone', () => {
  const wrong = {
    'no cell': [''], 'text in the cell': [cell(1, 0, '<hp:t>바코드</hp:t>')], 'picture in the cell': [cell(1, 0, '<hp:pic/>')],
    'too narrow': [cell(1, 0, '<hp:t/>', 2000)], 'other name': [cell(1, 0, '<hp:t/>'), '<hp:t>해든군</hp:t>'],
    'other row': [cell(2, 0, '<hp:t/>')],
  };
  for (const [label, parts] of Object.entries(wrong)) {
    const { run, before, state } = place(...parts);
    assert.throws(run, error => error.code === 'hwpx-invalid', label);
    assert.deepEqual(state(), before, label);
  }
});

test('L3 names that are taken are not used again', () => {
  const { run, entries, section } = place(cell(1, 0, '<hp:t/>'));
  run();
  assert.ok(entries.has('BinData/logo3.png'));
  assert.match(writeXml(section), /binaryItemIDRef="logo3"/);
  assert.match(writeXml(section), /<hp:pic id="5"/);
});
