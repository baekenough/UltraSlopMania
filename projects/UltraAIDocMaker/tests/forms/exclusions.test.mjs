import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { analyseForm } from '../../skills/ultra-ai-doc-maker/lib/forms/analyse.mjs';
import { readCatalogue } from '../../skills/ultra-ai-doc-maker/lib/forms/catalog.mjs';
import { guardForm } from '../../skills/ultra-ai-doc-maker/lib/forms/guard.mjs';
import { fillForm } from '../../skills/ultra-ai-doc-maker/lib/forms/fill.mjs';
import { addressKey, validateMap } from '../../skills/ultra-ai-doc-maker/lib/forms/map.mjs';
import { cell, field, mapFor, synthetic, xmlParagraph } from './helpers.mjs';

const file = new URL('../../skills/ultra-ai-doc-maker/data/form-exclusions.json', import.meta.url);
const tc = (r, c, text, w, h, line = 0) =>
  '<hp:tc><hp:subList>' + xmlParagraph(text).replace('<hp:lineseg/>', '<hp:lineseg vertsize="' + line + '"/>') +
  '</hp:subList><hp:cellAddr rowAddr="' + r + '" colAddr="' + c + '"/>' +
  '<hp:cellSz width="' + w + '" height="' + h + '"/></hp:tc>';

function grid(rows) {
  return '<hp:p><hp:run><hp:tbl rowCnt="' + rows.length + '" colCnt="2">' +
    rows.map(([label, w, h, line], r) => '<hp:tr>' + tc(r, 0, label, 3000, h) +
      tc(r, 1, '', w, h, line) + '</hp:tr>').join('') + '</hp:tbl></hp:run></hp:p>';
}

function attack(src, r) {
  const at = cell(r, 1);
  const map = mapFor(src, [field('name', at)]);
  assert.ok(validateMap(map, src.content).length);
  const after = structuredClone(src.content);
  after[0].cells[2 * r + 1].content[0].text = '1';
  const changes = [{ key: 'name', at, action: 'put', before: '', text: '1' }];
  assert.equal(guardForm({ before: src.content, after, changes }).ok, false);
  return assert.rejects(fillForm({ hwpx: src.hwpx, map, values: { name: '1' } }),
    error => ['human-only', 'map-mismatch'].includes(error.code));
}

test('fix9.1 a spaced or compound job title above the signing box is manual', async () => {
  for (const label of ['세입주무', '재 무 주 무']) {
    const src = await synthetic('<hp:p><hp:run><hp:tbl rowCnt="2" colCnt="2">' +
      '<hp:tr>' + tc(0, 0, '결재', 3000, 1500) + tc(0, 1, label, 3000, 1500) + '</hp:tr>' +
      '<hp:tr>' + tc(1, 0, '', 3000, 1500) + tc(1, 1, '', 3000, 1500) + '</hp:tr>' +
      '</hp:tbl></hp:run></hp:p>');
    const { fields } = analyseForm(src.content, src).map;
    assert.equal(fields.find(f => f.at.row === 1 && f.at.col === 1)?.kind, 'human');
    await attack(src, 1);
  }
});

test('fix9.2 actual line height protects a date or single digit and excludes the narrow gutters', async () => {
  const src = await synthetic(grid([
    ['장소', 1133, 1600], ['신청인', 283, 2409], ['주소', 3500, 850, 100],
    ['인원', 1134, 851], ['일자', 3000, 282, 1100], ['연번', 1300, 0, 1200],
  ]));
  const { fields } = analyseForm(src.content, src).map;
  assert.deepEqual(fields.filter(f => f.kind !== 'human').map(f => f.at.row), [3, 4, 5]);
  for (const r of [0, 1, 2]) await attack(src, r);
  const map = mapFor(src, [field('digit', cell(3, 1))]);
  assert.equal((await fillForm({ hwpx: src.hwpx, map, values: { digit: '1' } })).changes.length, 1);
});

test('fix9.2 direct filling without a proposal also checks the actual cell size', async () => {
  const src = await synthetic(grid([['장소', 280, 1400]]));
  await assert.rejects(fillForm({ hwpx: src.hwpx, map: mapFor(src, [field('x', cell(0, 1))]),
    values: { x: '가온시' } }), { code: 'map-mismatch' });
});

test('fix9.3 the exception list pins the current form and label and grants no editing rights', async () => {
  const rows = JSON.parse(await readFile(file));
  const catalogue = new Map((await readCatalogue()).map(row => [row.id, row]));
  for (const row of rows) {
    const entry = catalogue.get(row.form);
    assert.equal(entry.sha256, row.sha256);
    assert.notEqual(entry.status, 'mapped');
    assert.match(row.printSha256, /^[a-f0-9]{64}$/);
    const keys = new Set();
    for (const rule of row.places) {
      const key = addressKey(rule.at);
      assert.ok(key && !keys.has(key) && rule.label && rule.reason);
      keys.add(key);
      assert.ok(!rule.action && !rule.kind);
    }
  }
  const src = await synthetic(grid([['협조기간', 3000, 1500]]));
  const label = analyseForm(src.content, src).map.fields[0]?.label;
  assert.equal(label, '협조기간');
  const other = rows.find(row => row.form === 'F1020');
  assert.ok(other.places.some(p => p.label === label && p.human));
  assert.equal(analyseForm(src.content, { id: other.form, sha256: other.sha256 }).map.fields[0]?.label, label);
});
