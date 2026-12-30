import test from 'node:test';
import assert from 'node:assert/strict';
import { analyseForm } from '../../skills/ultra-ai-doc-maker/lib/forms/analyse.mjs';
import { validateMap } from '../../skills/ultra-ai-doc-maker/lib/forms/map.mjs';
import { fillForm } from '../../skills/ultra-ai-doc-maker/lib/forms/fill.mjs';
import { assertPreserved, research, source } from './helpers.mjs';

// Independently read from the four printed annexes. Each entry names a
// table, row, column and, for paragraphs after the first, a paragraph index.
const expected = {
  18010101: {
    human: ['관인'],
    inputs: 111, unclear: 29,
    none: '2:0:1',
    put: '7:3:0 7:3:2 7:9:3 7:9:4',
  },
  18201177: {
    human: ['결재'],
    inputs: 116, unclear: 246,
    none: '0:2:19 0:2:19:1 0:3:23 0:3:28 0:3:33 0:3:39',
    put: '0:32:35 1:9:1 1:9:4 1:9:9 1:9:16 1:9:26 1:9:31 1:9:36 1:9:43',
  },
  18269889: {
    human: ['접수번호', '접수일', '서명'],
    // The reverse is a process diagram, including the margins between arrows.
    inputs: 9, unclear: 6,
    none: '0:3:0 0:3:1 0:3:3 0:3:5 0:19:15 1:7:6 1:7:9',
    put: '0:8:4 0:9:4 0:13:4 0:14:4 0:15:4 0:17:0',
  },
  18380135: {
    human: ['접수번호', '접수일', '서명'],
    // The applicant's blank directly precedes the printed signature mark.
    inputs: 27, unclear: 2,
    none: '0:3:0 0:3:1 0:3:5 0:3:11 0:36:18 0:36:25 1:7:1:1',
    put: '0:16:24 0:17:24 0:35:0',
    check: '0:8:2:1 0:29:6 0:29:24 0:30:6 0:30:24 0:31:6 0:31:12 0:31:16 0:31:24 0:32:6 0:32:12 0:32:16 0:32:24',
  },
};

function key({ table, row, col, p }) {
  return [table, row, col, ...(p ? [p] : [])].join(':');
}

function allCellParagraphs(content) {
  const result = new Map();
  let count = 0;
  function visit(list, at) {
    let p = 0;
    for (const block of list) {
      if (block.kind === 'table') {
        const table = count++;
        for (const cell of block.cells) visit(cell.content, { table, row: cell.r, col: cell.c });
      } else if (at) {
        result.set(key({ ...at, p: p++ }), block.text);
      }
    }
  }
  visit(content);
  return result;
}

for (const id of research) {
  test('A9 proposed addresses, ambiguous blanks and protected fields ' + id, async () => {
    const src = await source(id);
    const { map, human, unclear } = analyseForm(src.content, src);
    const printed = allCellParagraphs(src.content);
    const checked = new Set();
    assert.deepEqual(human, expected[id].human);
    assert.deepEqual(validateMap(map, src.content), []);
    for (const action of ['put', 'append', 'check', 'none', 'swap']) {
      const actual = map.fields.filter(f => f.action === action).map(f => key(f.at));
      const required = expected[id][action]?.split(' ') ?? [];
      if (action === 'put') {
        for (const address of required) assert.ok(actual.includes(address), address);
        assert.equal(actual.length, expected[id].inputs);
      } else assert.deepEqual(actual.sort(), required.sort());
    }
    for (const field of map.fields) {
      const address = key(field.at);
      assert.equal(field.expect, printed.get(address));
      if (field.action === 'put' && !field.slots) assert.equal(field.expect.trim(), '');
      if (field.action === 'none') assert.equal(field.kind, 'human');
      checked.add(address);
    }
    for (const item of unclear) {
      assert.equal(item.text, printed.get(key(item.at)));
      assert.ok(item.reason);
      assert.ok(!checked.has(key(item.at)));
      checked.add(key(item.at));
    }
    assert.equal(unclear.length, expected[id].unclear);
    const labels = [...printed.values()].map(text => text.replace(/\s/gu, '')).join('');
    for (const field of map.fields.filter(f => f.action === 'put' && !f.slots)) {
      assert.equal(field.at.p, 0);
      assert.ok(labels.includes(field.label.replace('국가기술자격 ', '')), field.label);
    }
    const blank = await fillForm({ hwpx: src.hwpx, map, values: {} });
    assert.deepEqual(blank.changes, []);
    assertPreserved(src.hwpx, blank.bytes);
  });
}

test('A9 suggested placeholders are narrow and source binding is required', () => {
  const lines = ['행 정 기 관 명', '○○○', '0000', '(본문 15 point)', '기술등급', '특별관서명',
    '전문분야', '제목', '수신자', '주소', '210mm×297mm', '(서명 또는 인)', '직인'];
  const content = lines.map(text => ({ kind: 'p', text, where: 'body' }));
  const { map, human } = analyseForm(content);
  assert.deepEqual(map.fields.filter(f => f.action === 'swap').map(f => f.find), []);
  assert.deepEqual(human, ['서명', '관인']);
  assert.ok(map.fields.every(f => f.action !== 'put'));
  assert.equal(validateMap(map, content)[0].code, 'map-mismatch');
});
