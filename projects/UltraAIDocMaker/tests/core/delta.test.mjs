import test from 'node:test';
import assert from 'node:assert/strict';
import { LIMITS } from '../../skills/ultra-ai-doc-maker/lib/core/constants.mjs';
import { createModelBuilder, parseModel, serializeModel } from '../../skills/ultra-ai-doc-maker/lib/core/parse.mjs';
import { validateModel } from '../../skills/ultra-ai-doc-maker/lib/core/model.mjs';
import { normaliseModel } from '../../skills/ultra-ai-doc-maker/lib/core/normalise.mjs';
import { safeFileName, cleanText } from '../../skills/ultra-ai-doc-maker/lib/core/text.mjs';
import { doc, input, para, read } from './fixtures.mjs';

function table(rows = []) {
  return { t: 'table', id: 'b3', head: ['구분', '대상'], rows, caption: '점검표', align: ['left', 'right'] };
}

function append(rows, id = 'b3') {
  return { t: 'rows', id, rows };
}

function roundTrip(model) {
  assert.deepEqual(validateModel(model), []);
  const encoded = serializeModel(model);
  const lines = encoded.trimEnd().split('\n');
  for (const line of lines) assert.ok(Buffer.byteLength(line) <= LIMITS.lineBytes);
  assert.deepEqual(parseModel(encoded), { model, refused: [] });
  return lines.map(line => JSON.parse(line));
}

test('A1 unknown institution kind is distinct from private, is serialised explicitly and limits fixes', () => {
  const model = read({ ...doc(), institution: '가온시' }, para('일시 :2027.02.01 9:00'));
  assert.deepEqual(model.institution, { name: '가온시', id: null, kind: null });
  assert.deepEqual(roundTrip(model)[0].institution, model.institution);
  const base = { fix: true, types: ['letter'], institutions: [] };
  const rules = [
    { ...base, id: 'R013', scope: ['private', 'local'] },
    { ...base, id: 'R016', scope: [], institutions: ['가온시'] },
    { ...base, id: 'R019', scope: [] },
  ];
  const result = normaliseModel(model, rules);
  assert.equal(result.model.body[0].text, '일시: 2027.02.01 9:00');
  assert.deepEqual(result.fixes.map(fix => fix.rule), ['R019']);
  model.institution.kind = 'private';
  assert.deepEqual(roundTrip(model)[0].institution, model.institution);
  assert.equal(normaliseModel(model, rules).model.body[0].text, '일시: 2027. 2. 1. 09:00');
  model.institution.name = '해든군';
  assert.equal(normaliseModel(model, rules).model.body[0].text, '일시: 2027. 2. 1. 9:00');
});

test('A1 catalogue and own form ids follow the path component grammar', () => {
  for (const id of ['F0001', 'own-12abcde34567']) roundTrip(read({ ...doc('form'), form: id }));
  for (const id of ['../F0001', 'F0001/..', 'f0001', 'F001', 'F00010', 'own-12abcde3456Z', 'own-123']) {
    for (const form of [id, { id, values: {} }]) {
      const result = parseModel(input({ ...doc('form'), form }));
      assert.equal(result.refused.length, 1);
      assert.equal(result.model.form, null);
    }
    const model = read(doc('form'));
    model.form.id = id;
    assert.equal(validateModel(model)[0].path, 'form.id');
  }
});

test('A1 repeated attachment id updates its slot without changing the persisted shape or count', () => {
  const item = { t: 'attach', title: '점검표', count: 1, unit: '부' };
  const builder = createModelBuilder(read(doc()));
  builder.push(input({ ...item, id: 'a' }));
  for (let i = 1; i < LIMITS.attachments; i++) builder.push(input(item));
  assert.equal(builder.push(input({ ...item, id: 'b' })).reason, 'too-large');
  assert.deepEqual(builder.push(input({ ...item, id: 'a', count: 3 })), { type: 'accepted', id: 'a' });
  const model = builder.model();
  assert.equal(model.attachments.length, 20);
  assert.deepEqual(model.attachments[0], { title: '점검표', count: 3, unit: '부' });
  roundTrip(model);
});

test('A1 a full 60 by 500 table and a 4,000-syllable paragraph round trip without truncation', () => {
  const model = read(doc(), para('한'.repeat(4000)));
  const head = Array.from({ length: 60 }, (_, col) => '열' + col);
  const rows = Array.from({ length: 500 }, (_, row) => head.map(label => label + ' "' + row + '"\n'));
  const align = head.map((_, i) => ['left', 'center', 'right'][i % 3]);
  model.body.push({ ...table(rows), head, align });
  const records = roundTrip(model);
  assert.equal(records.filter(line => line.t === 'table').length, 1);
  const batches = records.filter(line => line.t === 'rows');
  assert.ok(batches.length > 1);
  assert.ok(batches.every(line => line.id === 'b3' && line.rows.length > 0));
  assert.deepEqual(records.filter(line => line.id === 'b3').flatMap(line => line.rows), rows);
  assert.equal(records.find(line => line.t === 'para').text, '한'.repeat(4000));
  assert.equal(roundTrip(read(doc(), table([['가', '나']]))).some(line => line.t === 'rows'), false);
});

test('A1 rows append only to a live table and are atomic across shape, width, height and content errors', () => {
  const builder = createModelBuilder(read(doc(), table(), para('내용')));
  const push = line => builder.push(input(line));
  assert.deepEqual(push(append([['가', '나'], ['다', '라']])), { type: 'accepted', id: 'b3' });
  const snapshot = builder.model();
  const bad = [
    append([['가', '나']], 'missing'), append([['가', '나']], 'p'),
    append([['하나']]), append([['하나', '둘'], ['셋']]), append([['하나', '둘', '셋']]),
    append([['가', false]]), append(['행']), append([['가', '나'.repeat(4001)]]),
    append([Array(61).fill('')]), append(Array(499).fill(['', ''])),
    { ...append([['가', '나']]), after: 'p' }, { t: 'rows', id: 'b3' },
  ];
  for (const row of bad) {
    assert.equal(push(row).type, 'refused');
    assert.deepEqual(builder.model(), snapshot);
  }
  assert.equal(push(append(Array(498).fill(['', '']))).type, 'accepted');
  assert.equal(push(append([['가', '나']])).reason, 'too-large');
  assert.equal(builder.model().body[0].rows.length, 500);
  assert.deepEqual(builder.problems(), []);
  push({ t: 'del', id: 'b3' });
  assert.equal(push(append([['가', '나']])).type, 'refused');
  push(table());
  push(para('변경', 'b3'));
  assert.equal(push(append([['가', '나']])).type, 'refused');
});

test('A1 a rows line fits at exactly 16 KiB with quotes, UTF-8 and CRLF, not one byte beyond', () => {
  const first = '가'.repeat(3998) + '"\\';
  const budget = LIMITS.lineBytes - Buffer.byteLength(input(append([[first, '']])));
  const second = '나'.repeat(Math.floor(budget / 3)) + 'x'.repeat(budget % 3);
  const row = [first, second];
  const exact = input(append([row]));
  assert.equal(Buffer.byteLength(exact), 16384);
  const raw = input(doc(), table()) + '\r\n' + exact + '\r\n' + exact + ' \r\n' + exact;
  const { model, refused } = parseModel([raw.slice(0, 55), raw.slice(55)]);
  assert.deepEqual(refused, [{ line: 4, reason: 'too-large', field: null }]);
  assert.deepEqual(model.body[0].rows, [row, row]);
  const records = roundTrip(model);
  assert.equal(records.filter(line => line.t === 'rows').length, 2);
  model.body[0].rows[0][1] += 'x';
  assert.deepEqual(validateModel(model).map(issue => [issue.code, issue.path]), [['too-large', 'body[0].rows[0]']]);
});

test('A1 row appends enforce the model byte limit including separators', () => {
  const model = read(doc(), table());
  const rows = model.body[0].rows;
  for (let i = 0; i < 174; i++) rows.push(['가'.repeat(4000), '']);
  const remaining = LIMITS.modelBytes - Buffer.byteLength(JSON.stringify(model)) - Buffer.byteLength(input(['', ''])) - 1;
  assert.ok(remaining > 0 && remaining < 12000);
  const last = '나'.repeat(Math.floor(remaining / 3)) + 'x'.repeat(remaining % 3);
  const builder = createModelBuilder(model);
  assert.equal(builder.push(input(append([[last + 'x', '']]))).reason, 'too-large');
  assert.equal(builder.model().body[0].rows.length, 174);
  assert.equal(builder.push(input(append([[last, '']]))).type, 'accepted');
  assert.equal(Buffer.byteLength(JSON.stringify(builder.model())), LIMITS.modelBytes);
  assert.equal(builder.push(input(append([['', '']]))).reason, 'too-large');
  roundTrip(builder.model());
});

test('A1 safeFileName strips path components, hidden prefixes, controls and device names, including fallbacks', () => {
  assert.equal(safeFileName('C:\\상위/경로\\ ..가온시\u202e\u0000<>:"|?*\u200b.hwpx. '), '가온시.hwpx');
  assert.equal(safeFileName('../../. . .문서.docx.. '), '문서.docx');
  assert.equal(safeFileName('상위/..', '..\\폴더\\...점검?.hwpx'), '점검.hwpx');
  assert.equal(safeFileName('\u0000./...', '...'), '문서');
  assert.equal(safeFileName(null, '../NUL.txt'), '_NUL.txt');
  for (const name of ['CON', 'nul', 'AuX.hwpx', 'prn.1.docx', 'LPT9 .txt', 'COM1', 'COM¹.xml', 'conout$']) {
    assert.equal(safeFileName(name), '_' + name);
  }
  assert.equal(safeFileName('COM10.hwpx'), 'COM10.hwpx');
  assert.equal(safeFileName('가온시.안전 점검.hwpx'), '가온시.안전 점검.hwpx');
});

test('A1 safeFileName preserves the extension at the 80-character limit and remains safe on a second pass', () => {
  const source = '𠀀'.repeat(95) + '.hwpx';
  const name = safeFileName(source);
  assert.equal(name, '𠀀'.repeat(75) + '.hwpx');
  for (const candidate of [name, '가'.repeat(79) + '. 나', '가.' + '나'.repeat(100), 'CON.' + '나'.repeat(100)]) {
    const clean = safeFileName(candidate);
    assert.ok(Array.from(clean).length <= 80);
    assert.doesNotMatch(clean, /^[.\s]|[.\s]$/u);
    assert.equal(safeFileName(clean), clean);
  }
});

test('A1 cleanText removes controls, directional marks and invisible characters while keeping line boundaries', () => {
  const raw = '가\r\n온\n시\r해\u0085든\u2028군\u2029끝\u0000\u001f\u007f\u009f\u061c\u200b\u200c\u200d\u200e\u200f\u202e\u2060\u2066\u2069\ufeff';
  assert.equal(cleanText(raw), '가 온 시 해 든 군 끝');
  assert.equal(cleanText('가\u0000나\u202e다', 3), '가나다');
  assert.equal(cleanText('이미 짧습니다.'), '이미 짧습니다.');
  assert.equal(cleanText(null), '');
});

test('A1 cleanText counts the ellipsis within the limit and keeps whole characters', () => {
  assert.equal(cleanText('가'.repeat(300)), '가'.repeat(300));
  assert.equal(cleanText('가'.repeat(301)), '가'.repeat(299) + '…');
  assert.equal(cleanText('𠀀가나', 2), '𠀀…');
  assert.equal(cleanText('가온시', 2), '가…');
  assert.equal(cleanText('e\u0301가', 2), 'e\u0301가');
  assert.equal(cleanText('가나', 1), '…');
  assert.equal(cleanText('가나', 0), '');
});
