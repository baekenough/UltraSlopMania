import assert from 'node:assert/strict';
import test from 'node:test';
import { parseXml } from '../../skills/ultra-ai-doc-maker/lib/adapters/xml.mjs';
import { readZip } from '../../skills/ultra-ai-doc-maker/lib/adapters/zip.mjs';
import { parseModel } from '../../skills/ultra-ai-doc-maker/lib/core/parse.mjs';
import { composeHwpx } from '../../skills/ultra-ai-doc-maker/lib/hwpx/compose.mjs';
import { fixture, roundTrip, text } from './helpers.mjs';

const all = (node, name) => Array.from(node.getElementsByTagNameNS('*', name));
const direct = (node, name) => Array.from(node.childNodes).filter(n => n.localName === name);
const part = (node, name) => direct(node, name)[0];
const value = (node, name = 'val') => node.getAttribute('w:' + name);
const width = node => Number(value(node, 'w'));
const sum = numbers => numbers.reduce((a, b) => a + b, 0);
const printed = node => all(node, 't').map(t => t.textContent).join('').trim();

async function letter() {
  const { document } = await roundTrip(fixture('sihaeng'));
  return all(parseXml(document), 'tbl');
}

test('A10 a newly composed letter explicitly keeps Korean words together', async () => {
  const body = '가온시 교육 일정에 맞춰 회신하여 주시기 바랍니다.';
  const lines = [
    { t: 'doc', type: 'letter', title: '교육 일정 안내', institution: '가온시' },
    { t: 'head', to: ['해든군수'], via: '' },
    { t: 'para', id: 'request', text: body },
    { t: 'foot', sender: '가온시장' },
    { t: 'meta', summary: '가온시 교육 일정', keywords: ['교육', '일정'] }, { t: 'end' },
  ];
  const { model } = parseModel(lines.map(line => JSON.stringify(line)).join('\n'));
  const { bytes } = await composeHwpx(model);
  const { document } = await roundTrip(bytes);
  const request = all(parseXml(document), 'p').find(p => printed(p).includes(body));
  assert.ok(request);
  const wrap = part(part(request, 'pPr'), 'wordWrap');
  assert.ok(wrap && !wrap.hasAttribute('w:val'));
  assert.equal(all(request, 'br').length, 0);
});

for (const [setting, inside] of [['KEEP_WORD', true], ['BREAK_WORD', false]]) {
  test('A10 external paragraphs follow breakNonLatinWord=' + setting, async () => {
    const input = fixture('a');
    const entries = readZip(input);
    const source = parseXml(text(entries, 'Contents/section0.xml'));
    const header = parseXml(text(entries, 'Contents/header.xml'));
    const styles = new Map(all(header, 'paraPr').map(style =>
      [style.getAttribute('id'), part(style, 'breakSetting')?.getAttribute('breakNonLatinWord')]));
    const { document } = await roundTrip(input);
    const output = all(parseXml(document), 'p');
    let checked = 0;
    for (const p of all(source, 'p')) {
      if (styles.get(p.getAttribute('paraPrIDRef')) !== setting || all(p, 'tbl').length) continue;
      const label = printed(p);
      if (!/[가-힣]/u.test(label)) continue;
      const matches = output.filter(q => printed(q) === label);
      if (matches.length !== 1) continue;
      const wrap = part(part(matches[0], 'pPr'), 'wordWrap');
      assert.ok(wrap);
      if (inside) assert.equal(value(wrap), '0');
      else assert.equal(wrap.hasAttribute('w:val'), false);
      checked++;
    }
    assert.ok(checked > 0);
  });
}

for (const [index, expected] of [[0, 9848], [2, 9904]]) {
  test('A10 letter table ' + index + ' has consistent grid, merged cells and total width', async () => {
    const table = (await letter())[index];
    const props = part(table, 'tblPr');
    const total = part(props, 'tblW');
    assert.equal(value(total, 'type'), 'dxa');
    assert.equal(width(total), expected);
    assert.equal(value(part(props, 'tblLayout'), 'type'), 'fixed');
    const grid = direct(part(table, 'tblGrid'), 'gridCol').map(width);
    assert.equal(sum(grid), expected);
    assert.ok(grid.every(n => n > 1));
    for (const row of direct(table, 'tr')) {
      let column = 0;
      for (const cell of direct(row, 'tc')) {
        const properties = part(cell, 'tcPr');
        const span = Number(value(part(properties, 'gridSpan')));
        const preferred = part(properties, 'tcW');
        assert.equal(value(preferred, 'type'), 'dxa');
        assert.equal(width(preferred), sum(grid.slice(column, column + span)));
        column += span;
      }
      assert.equal(column, grid.length);
    }
  });
}

test('A10 data table defaults repeat visible lines and retain the double header rule', async () => {
  const [head, data, foot] = await letter();
  const borders = table => part(part(table, 'tblPr'), 'tblBorders');
  const expected = { top: 9, bottom: 9, left: 9, right: 9, insideH: 3, insideV: 3 };
  for (const [name, size] of Object.entries(expected)) {
    const line = part(borders(data), name);
    assert.equal(value(line), 'single');
    assert.equal(value(line, 'color'), '000000');
    assert.equal(Number(value(line, 'sz')), size);
  }
  for (const tc of direct(part(data, 'tr'), 'tc')) {
    const separator = part(part(part(tc, 'tcPr'), 'tcBorders'), 'bottom');
    assert.equal(value(separator), 'double');
    assert.equal(value(separator, 'sz'), '11');
  }
  for (const name of Object.keys(expected)) {
    assert.equal(value(part(borders(foot), name)), 'nil');
    assert.equal(value(part(borders(head), name)), name === 'bottom' ? 'single' : 'nil');
  }
});
