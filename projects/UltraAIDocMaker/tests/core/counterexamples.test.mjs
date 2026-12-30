import assert from 'node:assert/strict';
import test from 'node:test';
import { normaliseModel } from '../../skills/ultra-ai-doc-maker/lib/core/normalise.mjs';
import { createModelBuilder, parseModel } from '../../skills/ultra-ai-doc-maker/lib/core/parse.mjs';
import { cleanText, safeFileName } from '../../skills/ultra-ai-doc-maker/lib/core/text.mjs';
import { doc, input, para, read } from './fixtures.mjs';

const rules = ['R012', 'R013', 'R014', 'R015', 'R016', 'R017', 'R018', 'R019', 'R039', 'R042', 'R063']
  .map(id => ({ id, scope: ['local'], fix: true }));

function line(text, expected = text, warnings = [], kind = 'local') {
  return () => {
    const model = read({ ...doc('report'), institution: '가온시', kind }, para(text));
    const result = normaliseModel(model, rules);
    assert.equal(result.model.body[0].text, expected);
    if (text === expected) assert.deepEqual(result.fixes, []);
    const issues = result.issues ?? [];
    assert.deepEqual(issues.map(issue => issue.rule), warnings);
    assert.ok(issues.every(issue => issue.severity === 'warning' && issue.text === ''));
    assert.deepEqual(normaliseModel(result.model, rules), { ...result, fixes: [] });
  };
}

function unchanged(id, samples, ...warnings) {
  return samples.map(text => [id, text, line(text, text, warnings)]);
}

function column(label, value, warning) {
  return () => {
    const model = read(doc(), { t: 'table', id: 't', head: [label], rows: [[value]] });
    const result = normaliseModel(model, rules);
    assert.deepEqual(result.model, model);
    assert.deepEqual(result.issues.map(issue => issue.rule), [warning]);
  };
}

function longInput(unit, prefix = '') {
  return () => {
    const model = read({ ...doc(), institution: '가온시', kind: prefix ? null : 'local' }, para('문단'));
    model.body[0].text = prefix + unit.repeat(Math.floor(100000 / unit.length)) + 'x';
    const start = performance.now();
    const result = normaliseModel(model, rules);
    assert.ok(performance.now() - start < 1000);
    assert.deepEqual(result.model, model);
    if (prefix) assert.equal(result.issues.at(-1).rule, 'R017');
  };
}

function question(id) {
  return { t: 'question', id, label: '확인', ask: '확인해 주십시오.' };
}

function boundary(text, value) {
  return () => {
    const model = read(doc(), para(text + ' [[q:other]]'), question('x'), question('other'));
    const edit = createModelBuilder(model);
    const change = value == null ? { t: 'del', id: 'x' } : { t: 'answer', id: 'x', value };
    assert.equal(edit.push(input(change)).reason, value == null ? 'model-invalid' : 'invalid-answer');
    assert.deepEqual(edit.model(), model);
  };
}

function prompt(t) {
  return () => {
    const model = read(doc(), para('본문 [[q:q2]]'), question('q1'), { ...question('q2'), ask: '[[q:q1]]' });
    const edit = createModelBuilder(model);
    const result = edit.push(input(t === 'del' ? { t, id: 'q1' } : { t, id: 'q1', value: '답1' }));
    if (t === 'del') assert.equal(result.type, 'accepted');
    else assert.equal(result.reason, 'question-marker-missing');
    assert.deepEqual(edit.model().questions.at(-1), model.questions[1]);
  };
}

// The review identifiers stay attached to every input, including those
// that must change, those that must not, and non-text parser failures.
test('P1-01 through P1-15 review counterexamples in one table', t => {
  const cases = [
    [1, 'end mark', longInput('끝. ')],
    [1, 'page number', longInput('\n- 1 -')],
    ...unchanged(2, ['항목 1: 30명', '문항 2: 15점', '1: 20명', '2: 50원']),
    ...unchanged(2, ['경쟁률 5:10', '축척은 1:50입니다.', '1:20 비율로 배분', '9 : 00'], 'R016'),
    [3, 'ratio', longInput('비율 9:00 ')],
    ...unchanged(4, ['1544-01-02', '1588-01-02 문의', '0505-12-31', '도로명주소 1234-05-06', '0001-02-03'], 'R013'),
    [5, 'attachment', () => {
      const model = read(doc(), { t: 'attach', title: '붙임  끝.', count: 1, unit: '부' });
      const result = normaliseModel(model, rules);
      assert.deepEqual(result.model, model);
      assert.equal(result.issues[0].where.path, 'attachments[0].title');
    }],
    ...unchanged(5, ['이 사업의 끝.'], 'R042'),
    [5, 'repeated ending', line('이 사업의 끝.  끝.', '이 사업의 끝.', ['R042'])],
    ...unchanged(6, ['기간: ~2027. 2. 5.']),
    [6, 'duration', line('9시 30분간 대기, 1시 30분경 도착', '9시 30분간 대기, 01:30경 도착')],
    [6, 'written date', line('2027년 02월 01일', '2027. 2. 1.')],
    [7, 'after', () => {
      const result = parseModel(input(doc(), para('문단', 'b1'), { ...para('대체', 'b1'), after: 'no-such-id' }));
      assert.equal(result.refused[0].field, 'after');
    }],
    [7, 'extension', () => assert.equal(safeFileName('a'.repeat(74) + '.' + 'b'.repeat(20) + '.hwpx'), 'a'.repeat(74) + '.hwpx')],
    [7, 'grapheme', () => assert.match(safeFileName('가\u0301'.repeat(50) + '.hwpx'), /^(?:가\u0301)+\.hwpx$/u)],
    [7, 'NaN', () => assert.equal(cleanText('가나다', NaN), '')],
    [7, 'decimal', () => assert.equal(cleanText('가나다', 1.5), '…')],
    ...['결재란', '관인생략', '부서코드', 'send-orgcode', 'sendOrgCode', 'sendid', 'receiveid',
      'ＳＥＡＬ', '결\u200b재', '관 인', '시행 일자'].map(key => [8, key, () => {
      const result = parseModel(input(doc('form'), { t: 'value', key, value: 'BAD' }));
      assert.equal(result.refused[0].reason, 'human-only');
    }]),
    [9, 'amount', longInput(' ', '지급액 1원 (')],
    [10, 'both edges', boundary('값: [[[[q:x]]y]]', 'q:')],
    [10, 'left edge', boundary('값: [[[[q:x]]', 'q:injected]]')],
    [10, 'left bracket', boundary('[[[q:x]]y]]', '[q:')],
    [10, 'right edge', boundary('[[q:x]]q:y]]', '[[')],
    [10, 'right bracket', boundary('[[q:x]][q:y]]', '[')],
    [10, 'existing question', boundary('A: [[[[q:x]]other]], B:', 'q:')],
    [10, 'deletion', boundary('[[[[q:x]]q:other]]', null)],
    [11, 'answer', prompt('answer')],
    [11, 'delete', prompt('del')],
    ...unchanged(12, ['2020-01-02번지', '2020-01-02번', '문의(안전과): 2020-01-02', '전화번호(주간): 2020-01-02'], 'R013'),
    ...unchanged(12, ['성비 1:10', '남녀비 1:20', '찬반 3:10', '득표 2:10', '1:20으로 축소',
      '1:50 지도', '1:20 ㎡', '1:20kg', '3:20의 비중'], 'R016'),
    ...unchanged(12, ['9:00 ~ 18:00', '9:00'], 'R016'),
    ...unchanged(12, ['2027.01.05', '일시: 2027.1.5로 변경', '2027.1.5은 공휴일입니다.'], 'R013'),
    ...['개최일', '일정', '시작일', '종료일'].map(label => [12, label, column(label, '2027.01.05', 'R013')]),
    [12, 'time heading', column('회의시간(시작)', '9:00', 'R016')],
    [13, 'private', line('2027년 02월 01일 9:00 금35,000원', undefined, [], 'private')],
    [13, 'unknown', line('2027년 02월 01일 9:00 금35,000원', undefined, ['institution-kind', 'R012', 'R016'], null)],
    ...unchanged(13, ['https://example.invalid ~ https://example.invalid/2', 'https://a.invalid ~ https://b.invalid']),
    ...unchanged(14, ['문의 1544-01-02 9:00~18:00', '전화 1588-01-02 9:00부터'], 'R013', 'R016'),
    ...unchanged(14, ['1544-01-02까지 문의', '0505-12-31부터 적용', '0001-02-03까지 접수'], 'R013'),
    ...unchanged(14, ['1:20부터 1:50까지 비율 조정', '성비 1:10부터 단계적 완화', '항목 1:20까지 제출'], 'R016'),
    [15, 'time range', line('일시: 2027. 1. 5. 9:00 ~ 9:30', '일시: 2027. 1. 5. 09:00~09:30')],
    [15, 'date range', line('기간: 2027.1.5(화) ~ 2027.1.10', '기간: 2027. 1. 5.(화)~2027. 1. 10.')],
  ];

  for (const [id, name, check] of cases) {
    try {
      check();
    } catch (cause) {
      throw new Error('P1-' + String(id).padStart(2, '0') + ' ' + name, { cause });
    }
  }
  t.diagnostic(cases.length + ' review cases');
});
