import assert from 'node:assert/strict';
import test from 'node:test';
import { normaliseModel } from '../../skills/ultra-ai-doc-maker/lib/core/normalise.mjs';
import { validateModel } from '../../skills/ultra-ai-doc-maker/lib/core/model.mjs';
import { parseModel } from '../../skills/ultra-ai-doc-maker/lib/core/parse.mjs';
import { cleanText, safeFileName } from '../../skills/ultra-ai-doc-maker/lib/core/text.mjs';
import { doc, input, para, read } from './fixtures.mjs';

function normal(model, ...ids) {
  const rules = ids.map(id => ({ id, scope: ['local'], types: ['letter'], fix: true }));
  return normaliseModel(model, rules);
}

function checkText(text, expected, ...rules) {
  const result = normal(read(doc(), para(text)), ...rules);
  assert.equal(result.model.body[0].text, expected);
  assert.deepEqual(normal(result.model, ...rules).fixes, []);
  return result;
}

function timed(model, id) {
  const start = performance.now();
  const result = normal(model, id);
  const elapsed = performance.now() - start;
  assert.ok(elapsed < 1000, id + ' took ' + Math.round(elapsed) + ' ms');
  assert.deepEqual(result.fixes, []);
}

for (const [rule, pattern, count] of [['R042', '끝. ', 290], ['R063', '\n- 1 -', 400]]) {
  test('P1-01 ' + rule + ' rejects a false suffix in under one second at 100,000 characters', () => {
    const model = read(doc(), para('문단'));
    model.body[0].text = pattern.repeat(Math.floor(100000 / pattern.length)) + 'x';
    timed(model, rule);
  });

  test('P1-01 ' + rule + ' handles a full valid model in under one second', () => {
    const model = read(doc());
    const text = pattern.repeat(Math.floor(3996 / pattern.length)) + 'x';
    model.body = Array.from({ length: count }, (_, i) => para(text, 'p' + i));
    assert.deepEqual(validateModel(model), []);
    timed(model, rule);
  });
}

test('P1-02 counts, item labels and ratios do not acquire clock digits', () => {
  const samples = [
    '항목 1: 30명', '문항 2: 15점', '1: 20명', '2: 50원', '경쟁률 5:10',
    '축척은 1:50입니다.', '1:20 비율로 배분', '항목 2:30', '1:20명', '2:50원',
    '3:30개', '3:30건', '3:30호', '3:30층', '3:30회', '3:30%', '비율은 3:20',
  ];
  const result = normal(read(doc(), ...samples.map((text, i) => para(text, 'p' + i))), 'R016', 'R019');
  assert.deepEqual(result.model.body.map(b => b.text), samples);
  assert.deepEqual(result.fixes, []);
  checkText('일시: 9:00 회의, 7:09부터 9:30까지', '일시: 09:00 회의, 07:09부터 09:30까지', 'R016');
});

test('P1-03 ratio context scanning stays below one second for 100,000 characters', () => {
  const model = read(doc(), para('문단'));
  model.body[0].text = '비율 9:00 '.repeat(12500);
  timed(model, 'R016');
});

test('P1-02 a spaced numeric colon without context is preserved for review', () => {
  const result = checkText('9 : 00', '9 : 00', 'R016');
  assert.equal(result.issues?.[0].severity, 'warning');
});

test('P1-04 date-shaped phone, address and serial numbers survive even when the date rules are combined', () => {
  const samples = ['1544-01-02', '1588-01-02 문의', '0505-12-31', '도로명주소 1234-05-06',
    '0001-02-03', '번호 2027-01-02', '주소 2027-11-22', '0505.12.31', '1588/01/02'];
  const result = normal(read(doc(), ...samples.map((text, i) => para(text, 'p' + i))), 'R013', 'R014');
  assert.deepEqual(result.model.body.map(b => b.text), samples);
  assert.deepEqual(result.fixes, []);
  assert.ok(result.issues?.some(issue => issue.severity === 'warning'));
  assert.doesNotMatch(JSON.stringify(result.issues), /1544|0505|1588/u);
  checkText('점검일 2027-01-02', '점검일 2027. 1. 2.', 'R013');
});

test('P1-05 an attachment title consisting only of markers is preserved with a warning', () => {
  const model = read(doc(), { t: 'attach', title: '붙임  끝.', count: 1, unit: '부' });
  assert.deepEqual(validateModel(model), []);
  const result = normal(model, 'R039', 'R042');
  assert.deepEqual(result.model, model);
  assert.deepEqual(validateModel(result.model), []);
  assert.deepEqual(result.fixes, []);
  assert.equal(result.issues[0].where.path, 'attachments[0].title');
  assert.equal(result.issues[0].severity, 'warning');
});

test('P1-05 a final noun is preserved while unambiguous repeated footers are removed', () => {
  const result = checkText('이 사업의 끝.', '이 사업의 끝.', 'R042');
  assert.ok(result.issues?.some(issue => issue.severity === 'warning'));
  checkText('이 사업의 끝.  끝.', '이 사업의 끝.', 'R042');
  checkText('안내합니다. 끝.  끝.\r\n- 1 -\n- 2 -', '안내합니다.', 'R042', 'R063');
  checkText('자료\n끝.', '자료', 'R042');
});

test('P1-05 a date expansion cannot turn a valid paragraph into an oversized record', () => {
  const model = read(doc(), para('가'.repeat(3986) + ' 일시 2027.02.01'));
  assert.deepEqual(validateModel(model), []);
  const result = normal(model, 'R013');
  assert.deepEqual(validateModel(result.model), []);
  assert.deepEqual(result.model, model);
  assert.deepEqual(result.fixes, []);
  assert.equal(result.issues[0].rule, 'normalisation-limit');
  assert.equal(result.issues[0].severity, 'warning');
});

test('P1-06 colon spacing takes precedence before the start of an open range', () => {
  checkText('기간: ~2027. 2. 5.', '기간: ~2027. 2. 5.', 'R019');
  checkText('기간 :~ 2027. 2. 5.', '기간: ~2027. 2. 5.', 'R019');
});

test('P1-06 a duration is not a time of day', () => {
  checkText('9시 30분간 대기, 1시 30분경 도착', '9시 30분간 대기, 01:30경 도착', 'R015', 'R016');
});

test('P1-06 R012 alone removes redundant zeros in a Korean date', () => {
  checkText('2027년 02월 01일', '2027. 2. 1.', 'R012');
});

test('P1-07 an after anchor is never ignored on replacement', () => {
  const original = para('원문', 'b1');
  for (const after of ['no-such-id', 'b2']) {
    const result = parseModel(input(doc(), original, para('문단', 'b2'), { ...para('대체', 'b1'), after }));
    assert.equal(result.refused[0]?.field, 'after');
    assert.deepEqual(result.model.body[0], original);
  }
});

test('P1-07 file name clipping keeps whole graphemes and no trailing dot on the stem', () => {
  assert.equal(safeFileName('a'.repeat(74) + '.' + 'b'.repeat(20) + '.hwpx'), 'a'.repeat(74) + '.hwpx');
  const name = safeFileName('가\u0301'.repeat(50) + '.hwpx');
  assert.match(name, /^(?:가\u0301)+\.hwpx$/u);
  assert.ok(Array.from(name).length <= 80);
  assert.equal(safeFileName(name), name);
});

test('P1-07 cleanText rejects non-finite limits and rounds finite limits down', () => {
  assert.equal(cleanText('가나다', NaN), '');
  assert.equal(cleanText('가나다', Infinity), '');
  assert.equal(cleanText('가나다', 1.5), '…');
  assert.equal(cleanText('가나다', 2.5), '가…');
});

test('P1-08 approval, seal and routing codes are never accepted as form values', () => {
  const keys = ['결재란', '관인생략', '부서코드', 'send-orgcode', 'sendOrgCode', 'sendid', 'receiveid',
    'receive-orgcode', 'ＳＥＡＬ', '결\u200b재', '관 인', '시행 일자'];
  const rows = keys.map(key => ({ t: 'value', key, value: 'BAD' }));
  const result = parseModel(input(doc('form'), ...rows));
  assert.deepEqual(result.refused.map(line => line.reason), keys.map(() => 'human-only'));
  assert.deepEqual(result.model.form.values, {});
  assert.doesNotMatch(JSON.stringify(result.refused), /BAD/u);
});

test('P1-13 a range keeps the boundaries of both links and leaves marker spacing to R019', () => {
  const links = 'https://example.invalid ~ https://example.invalid/2';
  checkText(links, links, 'R019');
  checkText('가 ~ https://example.invalid', '가~ https://example.invalid', 'R019');
  checkText('[[q:start]] ~ [[q:end]]', '[[q:start]]~[[q:end]]', 'R019');
});
