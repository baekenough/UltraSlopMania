import test from 'node:test';
import assert from 'node:assert/strict';
import { readHwpxContent } from '../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs';
import { guardForm } from '../../skills/ultra-ai-doc-maker/lib/forms/guard.mjs';
import { fillForm } from '../../skills/ultra-ai-doc-maker/lib/forms/fill.mjs';
import { placesOf, publicInput } from '../../skills/ultra-ai-doc-maker/lib/forms/map.mjs';
import { field, mapFor, research, source, synthetic, xmlParagraph as p } from './helpers.mjs';

function random(seed) {
  return max => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor(seed * max / 0x100000000);
  };
}

function printed(content) {
  for (const b of content) {
    if (b.kind === 'p' && /[가-힣]/u.test(b.text)) return b;
    if (b.kind === 'table') {
      for (const cell of b.cells) {
        const result = printed(cell.content);
        if (result) return result;
      }
    }
  }
}

for (const id of research) {
  test('A7 random empty cells, values and a one-character fault in ' + id, async () => {
    const src = await source(id);
    const next = random(Number(id));
    const candidates = [...placesOf(src.content).values()].filter(place =>
      place.at.table !== undefined && publicInput(place) && place.text === '');
    const chars = Array.from('가온시해든군 가나다1234567890<>#$&_*|\\');
    if (id === '18269889') {
      // The reverse side is a flowchart, not a second set of input cells.
      assert.deepEqual(candidates.map(p => [p.at.table, p.at.row, p.at.col]), [
        [0, 3, 10], [0, 8, 4], [0, 9, 4], [0, 12, 4], [0, 14, 4], [0, 15, 4],
      ]);
    } else assert.ok(candidates.length >= 8);
    for (let trial = 0; trial < 7; trial++) {
      const pool = candidates.slice();
      const fields = [];
      const values = {};
      const count = trial === 6 ? Math.min(15, pool.length) : 1 + next(Math.min(15, pool.length));
      for (let i = 0; i < count; i++) {
        const [{ at }] = pool.splice(next(pool.length), 1);
        const key = 'test' + i;
        fields.push(field(key, at));
        values[key] = '가' + Array.from({ length: 1 + next(30) }, () => chars[next(chars.length)]).join('');
      }
      const { bytes, changes } = await fillForm({ hwpx: src.hwpx, map: mapFor(src, fields), values });
      const { content: after } = await readHwpxContent(bytes);
      const before = src.content;
      assert.equal(changes.length, count);
      for (const change of changes) assert.equal(change.text, values[change.key]);
      const intact = structuredClone(after);
      assert.deepEqual(guardForm({ before, after, changes }), { ok: true, violations: [] });
      assert.deepEqual(after, intact);
      const line = printed(after);
      line.text = line.text.replace(/[가-힣]/u, c => c === '가' ? '나' : '가');
      const damaged = guardForm({ before, after, changes });
      assert.equal(damaged.ok, false);
      assert.equal(damaged.violations.length, 1);
    }
  });
}

test('A7 guard checks structure, header, footer, nested cells and whitespace without a map', () => {
  const paragraph = (text, where = 'body') => ({ kind: 'p', text, where });
  const table = content => ({ kind: 'table', where: 'body', rows: 2, cols: 2,
    cells: [{ r: 0, c: 0, rs: 2, cs: 2, content }] });
  const before = [paragraph('머리', 'header'), table([table([paragraph('항목:')])]), paragraph('꼬리', 'footer')];
  const changes = [{ at: { table: 1, row: 0, col: 0 }, action: 'append', key: 'value', before: '항목:', text: '항목: 가온시' }];
  const after = structuredClone(before);
  const inner = content => content[1].cells[0].content[0].cells[0];
  inner(after).content[0].text = '항목: 가온시';
  assert.equal(guardForm({ before, after, changes }).ok, true);
  for (const mutate of [
    c => { c[0].where = 'body'; },
    c => { c[0].text += ' '; },
    c => { c.pop(); },
    c => { c[1].cols++; },
    c => { c[1].cells[0].rs--; },
    c => { inner(c).cs--; },
    c => { inner(c).r++; },
    c => { inner(c).content[0].text = '제목 가온시'; },
    c => { inner(c).content.push(paragraph('')); },
  ]) {
    const changed = structuredClone(after);
    mutate(changed);
    assert.equal(guardForm({ before, after: changed, changes }).ok, false);
  }
  assert.equal(guardForm({ before, after, changes: [] }).ok, false);
  assert.equal(guardForm({ before, after, changes: [...changes, ...changes] }).ok, false);
  const forged = [{ ...changes[0], before: '제목' }];
  assert.equal(guardForm({ before, after, changes: forged }).ok, false);
});

test('A7 recorded body and separate additions cannot hide other edits', async () => {
  const src = await synthetic(p('주소:') + p('목록:') + p('마지막'));
  const before = src.content;
  const map = mapFor(src, [
    field('org', { paragraph: 0 }, before[0].text, { action: 'append' }),
    field('body', { paragraph: 1 }, '목록:', { kind: 'body', action: 'append' }),
  ]);
  const { bytes, changes } = await fillForm({ hwpx: src.hwpx, map, values: { org: '가온시' },
    body: [{ t: 'para', text: '첫째' }, { t: 'para', text: '둘째' }] });
  const { content: after } = await readHwpxContent(bytes);
  assert.deepEqual(after.map(b => b.text), ['주소: 가온시', '목록:', '첫째', '둘째', '마지막']);
  assert.equal(guardForm({ before, after, changes }).ok, true);
  for (let i = 0; i < after.length; i++) {
    const copy = structuredClone(after);
    copy[i].text += '가';
    assert.equal(guardForm({ before, after: copy, changes }).ok, false);
  }
});

test('A7 forged omission of a label and swap outside the placeholder are rejected', () => {
  const para = text => [{ where: 'body', kind: 'p', text }];
  for (const [before, action, find, text] of [
    ['전문분야', 'omit', '전문분야', ''],
    ['※ (본문 15 point)', 'omit', '(본문 15 point)', '※ '],
    ['기관 ○○○', 'swap', '○○○', '가온시'],
    ['성명', 'swap', '성명', '이가온'],
  ]) {
    const changes = [{ key: 'x', at: { paragraph: 0 }, action, before, text, find }];
    assert.equal(guardForm({ before: para(before), after: para(text), changes }).ok, false);
  }
});
