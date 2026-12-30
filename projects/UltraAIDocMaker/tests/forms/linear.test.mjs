import assert from 'node:assert/strict';
import test from 'node:test';
import { analyseForm } from '../../skills/ultra-ai-doc-maker/lib/forms/analyse.mjs';
import { addressKey, hasManualValue } from '../../skills/ultra-ai-doc-maker/lib/forms/map.mjs';
import { rawOffset, unknown, unknownKey, matrix, cellOverflows, alignmentProblem, neighboringRuns,
  clearChangedLines } from '../../skills/ultra-ai-doc-maker/lib/forms/fill.mjs';
import { oneTick } from '../../skills/ultra-ai-doc-maker/lib/forms/guard.mjs';
import { openOwnForm } from '../../skills/ultra-ai-doc-maker/lib/forms/fetch.mjs';
import { parseXml } from '../../skills/ultra-ai-doc-maker/lib/adapters/xml.mjs';
import { readZip, writeZip } from '../../skills/ultra-ai-doc-maker/lib/adapters/zip.mjs';
import { fixture } from './helpers.mjs';

const seq = (length, fn) => Array.from({ length }, (_, i) => fn(i));
const p = text => ({ kind: 'p', where: 'body', text });
const n = 256;

// Count work on the actual arguments. Restore built-ins before the next assertion.
function countCalls(target, key, count, run) {
  const original = target[key];
  let steps = 0;
  try {
    target[key] = function (...args) {
      steps += count(this, args);
      return original.apply(this, args);
    };
    run();
  } finally {
    target[key] = original;
  }
  return steps;
}

test('SEC-13 field suffix and open gap consume one run at a time', () => {
  const fields = text => analyseForm([p(text)]).map.fields;
  // Fail before the native engine tries ambiguous repetitions. Count
  // each input unit handed to a repeated, overlapping token boundary.
  const long = ['_'.repeat(22) + '가', ' '.repeat(64) + '가!', '1.' + ' '.repeat(n) + '가\u2028가:'];
  const steps = countCalls(RegExp.prototype, 'exec', (re, [arg]) => {
    if (!long.includes(arg)) return 0;
    const source = re.source;
    const repeated = source.includes('_{2,}') && source.includes(')+$');
    const whitespace = source.startsWith('^\\s*') && source.split('\\s*').length > 3 && source.includes('_{2,}');
    return repeated || whitespace || source.includes('\\s*(.+)$') ? arg.length : 0;
  }, () => long.forEach(fields));
  assert.equal(steps, 0);
  assert.equal(fields('결재 : ___ () []')[0]?.kind, 'human');
  assert.equal(fields('장소 :  [   ]')[0].label, '장소');
  assert.equal(fields('장소 : ' + '_'.repeat(50000))[0].slots[0].length, 50000);
  assert.equal(fields('1. 장소 :')[0].action, 'append');
  assert.equal(fields('1. ' + ' '.repeat(50000) + '가\u2028가:').length, 0);
});

test('SEC-13 avoid rescanning incomplete questions, numeric keys and incomplete transforms', () => {
  const question = '[[q:'.repeat(n);
  const key = '목록' + '9'.repeat(n) + 'X';
  const svg = 'translate('.repeat(n);
  const steps = countCalls(RegExp.prototype, 'exec', (re, [arg]) =>
    [question, key, svg].includes(arg) && (re.source.includes('[^\\]]+') ||
      re.source.includes('\\d+') || re.source.includes('\\w+')) ? arg.length : 0, () => {
    assert.equal(unknown(question), false);
    assert.throws(() => unknownKey({ fields: [] }, key), { code: 'model-invalid' });
    assert.deepEqual(matrix([1, 0, 0, 1, 0, 0], svg), [1, 0, 0, 1, 0, 0]);
  });
  assert.equal(steps, 0);
  assert.equal(unknown('[[q:] [[q:주소]]'), true);
  assert.equal(unknown('[[q:]]'), false);
  assert.deepEqual(matrix([1, 0, 0, 1, 0, 0], 'translate(3,4) scale(2)'), [2, 0, 0, 2, 3, 4]);
});

test('SEC-13 manual values split numbers and white space only once', () => {
  const input = ['시행 가-' + '1'.repeat(n) + '!', '서명' + ' '.repeat(n) + '!', '1'.repeat(n) + '가'];
  const steps = countCalls(RegExp.prototype, 'exec', (re, [arg]) =>
    input.includes(arg) && ['\\d*[1-9]\\d*', '\\s*[:：]?\\s+', '\\d+[.\\d'].some(x => re.source.includes(x))
      ? arg.length : 0, () => input.forEach(text => assert.equal(hasManualValue(p(text), false), false)));
  assert.equal(steps, 0);
  assert.equal(hasManualValue(p('시행 회계과-0001'), false), true);
  assert.equal(hasManualValue(p('서명 : 한가온'), false), true);
});

test('SEC-13 wide tables do not restart heading searches for each column', () => {
  const cells = seq(n * 2, i => ({ r: Math.floor(i / n), c: i % n, rs: 1, cs: 1, content: [p('결재')] }));
  const steps = countCalls(Array.prototype, 'find', list => list.length, () => {
    analyseForm([{ kind: 'table', where: 'body', rows: 2, cols: n, cells: cells.reverse() }]);
  });
  assert.ok(steps < 32 * n, String(steps));
});

test('SEC-13 source offsets and box verification slice a bounded number of prefixes', () => {
  const raw = '가'.repeat(n) + '\uf09f글';
  const value = '가'.repeat(n) + '•글';
  const tick = '□가'.repeat(n);
  const steps = countCalls(String.prototype, 'slice', (s, [a, b]) => (b ?? s.length) - a, () => {
    assert.equal(rawOffset({ raw, value }, n + 1), n + 1);
    assert.ok(oneTick(tick, tick.slice(0, -2) + '■가'));
    assert.ok(oneTick('[ ]가 [  ]나', '[ ]가 [√]나'));
    assert.ok(!oneTick('[ ]가 [  ]나', '[√]가 [√]나'));
  });
  assert.ok(steps < n * 8, String(steps));
  assert.equal(rawOffset({ raw: '\u{f02ba}\u{f02c3}글', value: '[10]글' }, 4), 4);
});

test('SEC-13 cell matching reads text linearly and tests every copy', () => {
  let reads = 0;
  const changes = seq(n, i => ({ key: String(i), text: '가' + i, at: { table: 0, row: i, col: 0 } }));
  const cells = changes.map(({ text }) => ({
    get text() { reads++; return '앞' + text + '뒤'; },
    x: 0, y: 0, w: 20, h: 20, parts: [{ start: 0, end: 10, x: 0, y: 0, w: 10, h: 7 }],
  }));
  assert.deepEqual(cellOverflows(cells, changes, 0), []);
  assert.ok(reads < 12 * n, String(reads));
  const duplicate = { ...cells[0], w: 5 };
  const result = cellOverflows([cells[0], duplicate], [changes[0], { ...changes[0], key: '두번째' }], 0);
  assert.deepEqual(result.map(hit => hit.field), ['두번째']);
});

test('SEC-13 align one pair of columns in source order', () => {
  let reads = 0;
  const changes = seq(n, i => ({ text: '가', get key() { reads++; return String(i); } }));
  const fields = seq(n, i => ({ approved: [{ kind: 'text', key: String(i) }], at: { p: i } }));
  const parts = seq(n, i => ({ get start() { reads++; return i; }, end: i + 1, x: 0, y: i * 12, h: 10 }));
  const pages = [[{ text: '나'.repeat(n), x: 0, y: 0, w: 10, parts },
    { text: '가'.repeat(n), x: 10, y: 0, w: 10, parts }]];
  const pair = { fields, labels: Array(n).fill('나'), original: Array(n).fill('가') };
  assert.equal(alignmentProblem(pair, pages, pages, changes), undefined);
  assert.ok(reads < 16 * n, String(reads));
});

test('SEC-13 adjacent font lookup keeps first-on-tie order without a cross product', () => {
  let reads = 0;
  const header = parseXml('<header><charPr height="1200" id="0"/><charPr height="700" id="1"/></header>');
  const pkg = { names: () => ['Contents/header.xml'], xml: () => header };
  const unit = ref => ({ p: parseXml('<p><run charPrIDRef="' + ref + '"><t/></run></p>').documentElement });
  const a = unit(0), b = unit(1);
  const places = seq(n, i => ({ unit: a, at: { table: 0, get row() { reads++; return i; }, col: 0, p: 0 }, text: '명칭' }));
  const tasks = seq(n, i => ({ field: { key: 'b' + i, kind: 'text', action: 'put' },
    place: { at: { table: 0, row: i, col: 1, p: 0 }, text: '', unit: b } }));
  assert.equal(neighboringRuns(pkg, places, tasks).size, n);
  assert.ok(reads < 16 * n, String(reads));
});

test('SEC-13 reject repeated layout caches before any sibling reindexing', () => {
  const doc = parseXml('<sec><p><run/>' + '<linesegarray/>'.repeat(n) + '</p></sec>');
  const p = doc.documentElement.firstChild;
  const at = { paragraph: 0 };
  const index = { nodes: new Map([[addressKey(at), { p }]]) };
  const steps = countCalls(p, 'removeChild', () => p.childNodes.length, () => {
    assert.throws(() => clearChangedLines([{ field: { at } }], index), { code: 'too-large' });
  });
  assert.equal(steps, 0);
});

test('SEC-13 decline over-dense sections before any DOM expansion', async () => {
  const entries = readZip(await fixture('18269889'));
  const name = 'Contents/section0.xml';
  const xml = '<sec>' + '<p/>'.repeat(12001) + '</sec>';
  entries.set(name, Buffer.from(xml));
  await assert.rejects(openOwnForm(writeZip(entries), '가온시.hwpx'), { code: 'too-large' });
});
