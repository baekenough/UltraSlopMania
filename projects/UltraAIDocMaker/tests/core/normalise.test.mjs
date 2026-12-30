import assert from 'node:assert/strict';
import test from 'node:test';
import { normaliseModel } from '../../skills/ultra-ai-doc-maker/lib/core/normalise.mjs';
import { validateModel } from '../../skills/ultra-ai-doc-maker/lib/core/model.mjs';
import { doc, para, read } from './fixtures.mjs';

function rule(id, fields = {}) {
  return {
    id, group: 'rule', title: '표기', severity: 'warning',
    source: { name: '가온시 작성 기준', place: '제1조', url: '', effective: '2026-01-01' },
    scope: ['local'], types: ['letter'], check: null, params: {}, kordoc: [],
    bad: '', good: '', fix: true, ...fields,
  };
}

const rules = [
  'R012', 'R013', 'R014', 'R015', 'R016', 'R019', 'R022', 'R026', 'R033',
  'R038', 'R039', 'R040', 'R041', 'R042', 'R063',
].map(id => rule(id));

function normal(model, entries = rules) {
  const original = structuredClone(model);
  const result = normaliseModel(model, entries);
  assert.deepEqual(model, original);
  const again = normaliseModel(result.model, entries);
  assert.deepEqual(again, { ...result, fixes: [] });
  assert.deepEqual(validateModel(result.model), []);
  return result;
}

function one(before, expected, id, block = para(before)) {
  const model = read(doc(), block);
  const result = normal(model, [rule(id)]);
  assert.equal(result.model.body[0].text, expected);
  assert.deepEqual(result.fixes, [{ rule: id, path: 'body[0].text', before, after: expected }]);
}

test('A2 each date and time rule can act alone and leaves a precise trace', () => {
  one('2027년 2월 1일', '2027. 2. 1.', 'R012');
  one('2027년 2월 1일.', '2027. 2. 1.', 'R012');
  one('시행 2027.02.01', '시행 2027. 2. 1.', 'R013');
  one('기간 2027. 02. 01 .', '기간 2027. 2. 1.', 'R013');
  one('2027. 2. 1 (월)', '2027. 2. 1.(월)', 'R014');
  one('오후 2시 05분', '14:05', 'R015');
  one('일시: 9:00', '일시: 09:00', 'R016');
  one('기간 :가 ~ 나', '기간: 가~나', 'R019');
});

test('A2 fixes compose without inventing a weekday or changing a date or time', () => {
  const source = '일시 :2027.02.01 (월) 9:00 ~ 오후 2시 5분, 2028-02-29 07:09';
  const result = normal(read(doc(), para(source)));
  assert.equal(result.model.body[0].text, '일시: 2027. 2. 1.(월) 09:00~14:05, 2028. 2. 29. 07:09');
  let before = source;
  for (const fix of result.fixes) {
    assert.equal(fix.before, before);
    assert.equal(fix.path, 'body[0].text');
    assert.ok(rules.some(rule => rule.id === fix.rule));
    before = fix.after;
  }
  assert.equal(before, result.model.body[0].text);
  const times = normal(read(doc(), para('오전 12시 00분, 오후 12시 30분, 오후 11시 59분, 오후 3:00')));
  assert.equal(times.model.body[0].text, '00:00, 12:30, 23:59, 15:00');
});

test('A2 punctuation handles questions, colon spacing, ranges, ratios, links and times together', () => {
  const text = '대상  :  [[q:x]] 기간 :9:00 ~ 18:30 구분:가 ~ 나 1:2 https://example.invalid/a:b~c';
  const model = read(doc(), para(text), { t: 'question', id: 'x', label: '대상', ask: '대상은 누구입니까?' });
  const result = normal(model);
  assert.equal(result.model.body[0].text, '대상: [[q:x]] 기간: 09:00~18:30 구분: 가~나 1:2 https://example.invalid/a:b~c');
  assert.deepEqual(result.model.questions, model.questions);
});

test('A2 dates respect the calendar, identifiers and literal numbers stay intact', () => {
  const samples = [
    '2027.02.29, 1900.02.29, 2027.00.01, 2027.04.31, 2027.01.00, 25:01, 9:75',
    '관련: 가온시 안전과-0007, 해든군-2027-02-01, 안전과-2027.02.01-02, 제2027-002호, 제2027-02-01호',
    '비율 1:10, 축척 1:50',
    '금113,560원(금일십일만삼천오백육십원) 3.14% 00123개 000-0000-0000',
    '1:2, 09:00:10, 2027.02.01.3, v2027.02.01, 2027.02.01.txt',
    '다음과 같이 실시하고자 합니다. 회신하여 주시기 바랍니다.',
  ];
  const model = read(doc(), ...samples.map((text, i) => para(text, String(i))));
  const checked = normal(model);
  assert.deepEqual(checked.model, model);
  assert.deepEqual(checked.fixes, []);
  assert.deepEqual(checked.issues.map(issue => [issue.rule, issue.where.path]), [['R016', 'body[2].text']]);
  const leap = normal(read(doc(), para('날짜 2000.02.29 2024년 2월 29일')));
  assert.equal(leap.model.body[0].text, '날짜 2000. 2. 29. 2024. 2. 29.');
});

test('P1-12 digits without local date or clock evidence are left for review, once per path and rule', () => {
  const dates = [
    '2020-01-02번지', '2020-01-02번', '문의(안전과): 2020-01-02', '전화번호(주간): 2020-01-02',
    '2027.02.01', '2027. 2. 1', '2027-02-01', '2027/02/01', '시행번호: 2027-02-01',
    '2027.02.01  .1. ', '2027.02.01  .2027.02.01',
  ];
  const times = [
    '성비 1:10', '남녀비 1:20', '찬반 3:10', '득표 2:10', '1:20으로 축소', '1:50 지도', '1:20 ㎡',
    '1:20kg', '3:20의 비중', '9:00', '임의 1:20, 1:25', '일시: 미정, 1:10', '1:20~2:30',
  ];
  const model = read(doc(), ...[...dates, ...times].map((text, i) => para(text, 'p' + i)));
  const result = normal(model);
  assert.deepEqual(result.model, model);
  assert.deepEqual(result.fixes, []);
  assert.deepEqual(result.issues.map(issue => [issue.rule, issue.where.path, issue.severity]),
    model.body.map((_, i) => [i < dates.length ? 'R013' : 'R016', 'body[' + i + '].text', 'warning']));
  assert.doesNotMatch(JSON.stringify(result.issues), /2020|1:20|성비|전화번호/u);
});

test('P1-12 temporal labels, ranges and table columns only apply to adjacent values', () => {
  const model = read(doc(), para('2020-01-02(목) 9:10에 시작합니다. 성비 1:10입니다. 2020-01-03부터 2020-01-04까지'),
    para('기간: 2027.02.01 ~ 2027.02.03, 시간: 8:00 ~ 9:00', 'range'),
    { t: 'table', id: 't', head: ['점검일', '시간', '식별값', '비율'], rows: [['2027.02.01', '8:10', '2027.02.01', '1:10']] });
  const result = normal(model);
  assert.equal(result.model.body[0].text, '2020. 1. 2.(목) 09:10에 시작합니다. 성비 1:10입니다. 2020. 1. 3.부터 2020. 1. 4.까지');
  assert.equal(result.model.body[1].text, '기간: 2027. 2. 1.~2027. 2. 3., 시간: 08:00~09:00');
  assert.deepEqual(result.model.body[2].rows, [['2027. 2. 1.', '08:10', '2027.02.01', '1:10']]);
  assert.deepEqual(result.issues.map(issue => issue.where.path),
    ['body[0].text', 'body[2].rows[0][2]', 'body[2].rows[0][3]']);
});

test('P1-14 year bounds, contact information and ratio words veto even explicit temporal evidence', () => {
  const examples = [
    '시행 1899-01-02', '기간: 2200.1.2(목)', '시행 0001년 02월 03일',
    '전화번호(주간): 2020-01-02(목) 9:00', '문의 2027. 1. 5 (화)', '2020-01-02까지 팩스',
    '연락처 2027/1/2 9:00', '주소 2020-01-02부터', '시행번호 2020-01-02까지',
    '1500-0000 일시: 9:00', '시간: 9:00 1600-0000', '1800-0000 운영시간 9:30',
    '담당자 전화 오전 9시 5분', '배합비 1:20 ~ 1:30까지', '시간: 1:20 ㎡', '문항 1:20부터',
    '2020-01-02(목) 9:10, 성비 1:10, 2020-01-03부터 2020-01-04까지',
    '1:20부터 1:50까지 ' + '가'.repeat(200) + ' 비율 조정',
    '축척 ' + '가'.repeat(200) + ' [[q:x]] 1:10부터',
  ];
  const model = read(doc(), ...examples.map((text, i) => para(text, 'p' + i)),
    { t: 'question', id: 'x', label: '확인', ask: '확인해 주십시오.' });
  const result = normal(model);
  assert.deepEqual(result.model, model);
  assert.deepEqual(result.fixes, []);
  assert.deepEqual(new Set(result.issues.map(issue => issue.where.path)),
    new Set(examples.map((_, i) => 'body[' + i + '].text')));
  assert.ok(result.issues.every(issue => issue.severity === 'warning' && !issue.text));
  one('기간: 1900-01-01 ~ 2199-12-31', '기간: 1900. 1. 1. ~ 2199. 12. 31.', 'R013');
});

test('P1-15 both endpoints share evidence and a veto even when the first one is already correct', () => {
  const examples = [
    '기간: 2027.02.30 ~ 2027.03.01', '기간: 2027-01-01 ~ 2027-03-03번지',
    '기간: 2027-01-01 ~ 2200-03-03', '기간: 1899.1.2(목) ~ 2027.1.5',
    '기간: 2027.1.5(화) ~ 미정', '일시: 9:00 ~ 9:30kg', '시간: 8:00 ~ 9:80',
    '시간: 09:00 ~ 1:20 ㎡', '일시: 8:10 ~ 9 : 10', '9:00 ~ 18:00', '시간: 09:00 ~ 9:80',
    '시간: 9시 5분오후 2시 30분',
    '시간: 1:20 ~ 1:50 비율', '기간: 2027년 1월 2일 ~ 2200년 1월 3일',
  ];
  const model = read(doc(), ...examples.map((text, i) => para(text, 'b' + i)));
  const result = normal(model);
  assert.deepEqual(result.model, model);
  assert.deepEqual(result.fixes, []);
  assert.equal(result.issues.length, examples.length);
  one('2027.1.5 ~ 2027.1.10(일)', '2027. 1. 5. ~ 2027. 1. 10.(일)', 'R013');
  one('일시: 2027. 1. 5. 9:00~9:30', '일시: 2027. 1. 5. 09:00~09:30', 'R016');
  one('7:30 ~ 9:00까지', '07:30 ~ 09:00까지', 'R016');
});

test('P1-15 mixed range formats require permission for both conversions', () => {
  for (const [id, source, expected] of [
    ['R016', '일시: 오전 8시 30분 ~ 9:30', '일시: 08:30~09:30'],
    ['R013', '기간: 2027년 2월 1일 ~ 2027-02-02', '기간: 2027. 2. 1.~2027. 2. 2.'],
  ]) {
    const model = read(doc(), para(source));
    const partial = normal(model, [rule(id), rule('R019')]);
    assert.deepEqual(partial.model, model);
    assert.deepEqual(partial.fixes, []);
    assert.deepEqual(partial.issues.map(issue => issue.rule), [id]);
    const complete = normal(model);
    assert.equal(complete.model.body[0].text, expected);
    assert.equal(complete.issues, undefined);
  }
});

test('P1-15 independent sentences and protected spans do not share vetoes or tilde positions', () => {
  const model = read(doc(), para('일시: 2027.1.5(화) 9:00 ~ 2027.1.10(일) 9:30. 성비 1:10 ~ 1:20까지'),
    para('문의 1588-01-02입니다. https://example.invalid/a~b 시간: 8:00 ~ 9:00. 1:10 ~ 1:20 비율', 'second'));
  const result = normal(model);
  assert.deepEqual(result.model.body.map(block => block.text), [
    '일시: 2027. 1. 5.(화) 09:00~2027. 1. 10.(일) 09:30. 성비 1:10 ~ 1:20까지',
    '문의 1588-01-02입니다. https://example.invalid/a~b 시간: 08:00~09:00. 1:10 ~ 1:20 비율',
  ]);
  assert.deepEqual(result.issues.map(issue => issue.rule), ['R016', 'R013', 'R016']);
});

test('A2 only explicit fix permissions in the right scope and type have an effect', () => {
  const model = read(doc(), para('일시 :2027.02.01 (월) 9:00 ~ 16:00'));
  const disabled = [
    rule('R013', { fix: false, edit: true }),
    rule('R014', { fix: 'true' }),
    rule('R016', { types: ['press'] }),
    rule('R019', { scope: ['central'] }),
    rule('S01', { group: 'style', edit: true, fix: false }),
  ];
  for (const entries of [[], undefined, disabled, { rules: disabled }]) {
    assert.deepEqual(normaliseModel(model, entries), { model, fixes: [] });
  }
  const result = normal(model, { rules: [rule('R019')] });
  assert.equal(result.model.body[0].text, '일시: 2027.02.01 (월) 9:00~16:00');
  assert.deepEqual(result.fixes.map(fix => fix.rule), ['R019']);
});

test('A2 NFC requires an explicit rule and does not rename a question or a person', () => {
  const source = '가온시 [[q:가]]';
  const model = read(doc(), para(source), { t: 'foot', sender: '가온시장' },
    { t: 'question', id: '가', label: '기간', ask: '기간은 언제입니까?' });
  assert.deepEqual(normal(model), { model, fixes: [] });
  const result = normal(model, [rule('NFC', { check: 'nfc' })]);
  assert.equal(result.model.body[0].text, '가온시 [[q:가]]');
  assert.deepEqual(result.model.foot, model.foot);
  assert.deepEqual(result.fixes.map(fix => fix.rule), ['NFC']);
});

test('A2 surplus symbols including all eight item levels are removed only with their rules', () => {
  for (const [i, symbol] of ['1.', '가.', '1)', '가)', '(1)', '(가)', '①', '㉮', '□', '○', '-', 'ㆍ'].entries()) {
    const text = symbol + ' 점검 대상';
    one(text, '점검 대상', 'R022', { t: 'item', id: 'a', level: 1 + i % 8, text });
  }
  one('1. 점검 대상', '점검 대상', 'R026', { t: 'item', id: 'a', level: 1, text: '1. 점검 대상' });
  one('안내합니다.  끝.', '안내합니다.', 'R040');
  one('안내합니다.  끝.', '안내합니다.', 'R042');
  one('안내합니다.\n- 1 -', '안내합니다.', 'R063');
  const model = read(doc(), { t: 'attach', title: '붙임: 안전점검표  끝.', count: 2, unit: '부' });
  const result = normal(model);
  assert.equal(result.model.attachments[0].title, '안전점검표');
  assert.equal(result.model.attachments[0].count, 2);
  assert.deepEqual(result.fixes.map(fix => [fix.rule, fix.path]), [
    ['R039', 'attachments[0].title'], ['R042', 'attachments[0].title'],
  ]);
});

test('A2 single items are counted under their own parent and recipient names remain available', () => {
  const model = read(doc(), { t: 'head', to: ['가온시장', '해든군수'] },
    { t: 'item', level: 1, id: 'a', text: '1. 첫째' }, { t: 'item', level: 2, id: 'b', text: '가. 대상' },
    { t: 'item', level: 1, id: 'c', text: '2. 둘째' }, { t: 'item', level: 2, id: 'd', text: '가. 기간' });
  const result = normal(model, [rule('R026'), rule('R033')]);
  assert.deepEqual(result.model.body.map(b => b.text), ['1. 첫째', '대상', '2. 둘째', '기간']);
  assert.deepEqual(result.model.head, model.head);
  assert.deepEqual(result.model.body.map(b => b.level), [1, 2, 1, 2]);
});

test('A2 tables, title, summary and cover date carry exact paths; names and contact data stay untouched', () => {
  const model = read({ ...doc(), title: '점검 :결과' },
    { t: 'meta', summary: '점검 :안전과' }, { t: 'info', date: '2027.02.01', dept: '안전과', contact: '나가온' },
    { t: 'foot', sender: '가온시장', site: 'https://example.invalid:443/', phone: '000-0000-0000' },
    { t: 'table', id: 't', caption: '표 :시간', head: ['시작 :종료 시간'], rows: [['9:00 ~ 14:00']] });
  const result = normal(model);
  assert.deepEqual(result.model.institution, model.institution);
  assert.deepEqual(result.model.foot, model.foot);
  assert.equal(result.model.info.contact, model.info.contact);
  assert.equal(result.model.body[0].rows[0][0], '09:00~14:00');
  assert.deepEqual(new Set(result.fixes.map(fix => fix.path)), new Set([
    'title', 'meta.summary', 'info.date', 'body[0].caption', 'body[0].head[0]', 'body[0].rows[0][0]',
  ]));
});

test('A2 form values and printed text are never rewritten', () => {
  const model = read(doc('form'), { t: 'value', key: 'date', value: '2027.02.01' },
    { t: 'value', key: 'rows', value: ['점검 :대상'] }, para('일시 :9:00 ~ 18:00'));
  assert.deepEqual(normal(model, rules.map(entry => ({ ...entry, types: ['form'] }))), { model, fixes: [] });
});

test('A2 8,000 combinations of adjacent marks, dates and protected spans converge in one pass', () => {
  const parts = [
    '9:00', '9시 5분', '9 : 00', ' ', ':', ' ~ ', '끝.', '  끝.', '일시 :', '[[q:x]]',
    'https://example.invalid/', '2027.02.01', ' (월)', '2027년 2월 1일', '1. ', '가. ', '- 1 -', '\n- 1 -', '안내', ' 2',
  ];
  for (const first of parts) {
    const blocks = parts.flatMap(second => parts.map(third => first + second + third));
    const model = read(doc(), ...blocks.map((text, i) => para(text, 'p' + i)));
    const once = normaliseModel(model, rules);
    const twice = normaliseModel(once.model, rules);
    assert.deepEqual(twice, { ...once, fixes: [] });
  }
});
