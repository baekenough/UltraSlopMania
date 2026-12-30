import assert from 'node:assert/strict';
import test from 'node:test';
import { INSTITUTION_KINDS } from '../../skills/ultra-ai-doc-maker/lib/core/constants.mjs';
import { createModelBuilder, parseModel, serializeModel } from '../../skills/ultra-ai-doc-maker/lib/core/parse.mjs';
import { validateModel } from '../../skills/ultra-ai-doc-maker/lib/core/model.mjs';
import { normaliseModel } from '../../skills/ultra-ai-doc-maker/lib/core/normalise.mjs';
import { doc, input, para, read } from './fixtures.mjs';

function question(id) {
  return { t: 'question', id, label: '제출처', ask: '어디로 제출합니까?' };
}

function answer(id, value) {
  return { t: 'answer', id, value };
}

function verify(model) {
  assert.deepEqual(validateModel(model), []);
  assert.deepEqual(parseModel(serializeModel(model)), { model, refused: [] });
}

test('A1 a literal answer replaces every occurrence across fields and tables, leaving unrelated questions intact', () => {
  const id = 'a.+$';
  const mark = '[[q:' + id + ']]';
  const value = '안전과 $& $1 \\ "가온시"';
  const initial = read(
    { ...doc(), institution: mark, title: mark },
    { t: 'head', to: [mark], via: mark },
    { t: 'heading', id: 'h', text: mark, level: 1 },
    para(mark + ' / ' + mark + ' [[q:other]]'),
    { t: 'table', id: 't', caption: mark, head: [mark], rows: [[mark]] },
    { t: 'rows', id: 't', rows: [[mark]] },
    { t: 'attach', title: mark, count: 2, unit: '부' },
    { t: 'foot', sender: mark, cooperators: [mark], address: mark },
    { t: 'meta', summary: mark, keywords: [mark] },
    { t: 'info', dept: mark },
    question(id), question('other'), { t: 'end' },
  );
  const builder = createModelBuilder(initial);
  assert.deepEqual(builder.push(input(answer(id, value))), { type: 'accepted', id });
  assert.deepEqual(builder.problems(), []);
  const model = builder.model();
  assert.equal(model.questions.length, 1);
  assert.equal(model.questions[0].id, 'other');
  assert.equal(model.body[1].text, value + ' / ' + value + ' [[q:other]]');
  assert.deepEqual(model.body[2].rows, [[value], [value]]);
  assert.equal(model.foot.sender, value);
  assert.equal(model.institution.name, value);
  assert.equal(JSON.stringify(model).includes(mark), false);
  assert.equal(initial.questions.length, 2);
  assert.equal(initial.title, mark);
  verify(model);
});

test('A1 answers and deletion cover scalar and list form fields, without changing flags or keys', () => {
  const model = read(doc('form'),
    { t: 'value', key: 'budget', value: '[[q:budget]]' },
    { t: 'value', key: 'items', value: ['예산 [[q:budget]]', '[[q:note]]', '비고 [[q:note]]'] },
    { t: 'value', key: 'agree', value: false },
    question('budget'), question('note'), { t: 'end' },
    answer('budget', '35,000원'), { t: 'del', id: 'note' }, { t: 'end' });
  assert.deepEqual(model.form.values, { budget: '35,000원', items: ['예산 35,000원', '', '비고 '], agree: false });
  assert.deepEqual(model.questions, []);
  verify(model);
});

test('A1 one correction can replace a paragraph, delete its orphan question and answer the sender', () => {
  const model = read(doc(), para('제출처 [[q:where]]', 'b4'), { t: 'foot', sender: '[[q:sender]]' },
    question('where'), question('sender'));
  const builder = createModelBuilder(model);
  const rows = [
    para('안전과에 제출해 주십시오.', 'b4'),
    answer('sender', '가온시장'),
    { t: 'del', id: 'where' },
    { t: 'end' },
  ];
  for (const row of rows) assert.equal(builder.push(input(row)).type, 'accepted');
  const saved = builder.model();
  assert.equal(saved.foot.sender, '가온시장');
  assert.equal(saved.body[0].text, rows[0].text);
  assert.deepEqual(saved.questions, []);
  assert.deepEqual(builder.problems(), []);
  verify(saved);
  assert.deepEqual(parseModel(serializeModel(model) + input(...rows)), { model: saved, refused: [] });
});

test('A1 question deletion preserves surrounding text and requires a target for colliding ids', () => {
  const original = read(doc(), para('앞[[q:a]]뒤[[q:a]]', 'a'), question('a'));
  const builder = createModelBuilder(original);
  assert.deepEqual(builder.push(input({ t: 'del', id: 'a' })), { type: 'refused', reason: 'ambiguous-id', field: 'id' });
  assert.deepEqual(builder.model(), original);
  assert.equal(builder.push(input({ t: 'del', id: 'a', target: 'question' })).type, 'accepted');
  assert.deepEqual(builder.model().body, [para('앞뒤', 'a')]);
  assert.deepEqual(builder.model().questions, []);
  verify(builder.model());
  const second = createModelBuilder(original);
  assert.equal(second.push(input({ t: 'del', id: 'a', target: 'block' })).type, 'accepted');
  assert.equal(second.model().body.length, 0);
  assert.equal(second.push(input(answer('a', '답변'))).reason, 'question-marker-missing');
  assert.equal(second.push(input({ t: 'del', id: 'a' })).type, 'accepted');
  verify(second.model());
});

test('A1 rejected answers give specific safe reasons and never consume a question', () => {
  const original = read(doc(), para('[[q:x]]'), question('x'));
  const builder = createModelBuilder(original);
  for (const [row, reason] of [
    [answer('없는질문', '비공개값'), 'question-not-found'],
    [{ t: 'del', id: '없는질문', target: 'question' }, 'question-not-found'],
    [answer('x', '   '), 'invalid-answer'],
    [answer('x', null), 'invalid-answer'],
    [answer('x', undefined), 'invalid-answer'],
    [answer('x', 123), 'invalid-answer'],
    [answer('x', '비공개값\u0000'), 'invalid-answer'],
    [answer('x', '비공개값 [[q:y]]'), 'invalid-answer'],
    [{ ...answer('x', '비공개값'), approval: true }, 'human-only'],
    [answer('x', '한'.repeat(4001)), 'too-large'],
  ]) {
    const result = builder.push(input(row));
    assert.equal(result.reason, reason);
    assert.doesNotMatch(JSON.stringify(result), /비공개값|없는질문/u);
    assert.deepEqual(builder.model(), original);
  }
  assert.equal(builder.push(input(answer('x', '일반 값'))).type, 'accepted');
  assert.equal(builder.push(input(answer('x', '다시'))).reason, 'question-not-found');
  assert.equal(builder.model().body[0].text, '일반 값');
});

test('A1 a later overflow rolls back all occurrences including earlier fields and preserves the saved revision', () => {
  const token = '[[q:x]]';
  const saved = read({ ...doc(), title: token }, para('가'.repeat(3993) + token), question('x'));
  const edit = createModelBuilder(saved);
  edit.push(input({ t: 'info', dept: '안전과' }));
  const before = edit.model();
  assert.equal(edit.push(input(answer('x', '나'.repeat(8)))).reason, 'too-large');
  assert.deepEqual(edit.model(), before);
  assert.equal(saved.info.dept, '');
  assert.equal(edit.push(input(answer('x', '나'.repeat(7)))).type, 'accepted');
  verify(edit.model());
  const table = read(doc(), para(token), { t: 'table', id: 't', head: ['가', '나'], rows: [[token, token]] }, question('x'));
  const next = createModelBuilder(table);
  assert.equal(next.push(input(answer('x', '다'.repeat(4000)))).reason, 'too-large');
  assert.deepEqual(next.model(), table);
  const large = createModelBuilder(read(doc(), ...Array.from({ length: 180 }, (_, i) => para(token, 'p' + i)), question('x')));
  assert.equal(large.push(input(answer('x', '다'.repeat(4000)))).reason, 'too-large');
  assert.equal(large.model().questions.length, 1);
  assert.equal(large.model().body[0].text, token);
});

test('P1-10 joining fragments cannot create a marker during an answer or deletion', () => {
  for (const [text, value] of [
    ['[[[[q:x]]y]]', 'q:'],
    ['[[[[q:x]]', 'q:injected]]'],
    ['[[q:x]]q:y]]', '[['],
    ['[[[[q:x]]other]]', 'q:'],
    ['[[[[q:x]]', 'q:'],
    ['[[[[q:x]]q:y]]', undefined],
  ]) {
    const model = read({ ...doc(), title: '답 [[q:x]]' }, para(text + ' [[q:other]]'), question('x'), question('other'));
    verify(model);
    const edit = createModelBuilder(model);
    assert.equal(edit.push(input({ t: 'info', dept: '안전과' })).type, 'accepted');
    const before = edit.model();
    if (value === undefined) {
      assert.deepEqual(edit.push(input({ t: 'del', id: 'x' })),
        { type: 'refused', reason: 'model-invalid', field: 'id' });
    } else {
      assert.deepEqual(edit.push(input(answer('x', value))),
        { type: 'refused', reason: 'invalid-answer', field: 'value' });
    }
    assert.deepEqual(edit.model(), before);
    assert.equal(edit.push(input(answer('x', '답변'))).type, 'accepted');
    verify(edit.model());
  }
});

test('P1-11 question prompts never create an answer target and survive orphan removal', () => {
  const other = { ...question('q2'), label: '제출처 [[q:q1]]', ask: '[[q:q1]]' };
  const model = read(doc(), para('본문 [[q:q2]]'), question('q1'), other);
  const edit = createModelBuilder(model);
  assert.equal(edit.problems()[0].path, 'questions[0].id');
  assert.deepEqual(edit.push(input(answer('q1', '안전과'))),
    { type: 'refused', reason: 'question-marker-missing', field: 'id' });
  assert.deepEqual(edit.model(), model);
  assert.equal(edit.push(input({ t: 'del', id: 'q1' })).type, 'accepted');
  assert.deepEqual(edit.model().questions, [model.questions[1]]);
  verify(edit.model());

  const valid = read(doc(), para('[[q:q1]] [[q:q2]]'), question('q1'), other, answer('q1', '안전과'));
  assert.deepEqual(valid.questions, [model.questions[1]]);
  assert.equal(valid.body[0].text, '안전과 [[q:q2]]');
  verify(valid);
});

const notation = Array.from({ length: 7 }, (_, index) => ({
  id: 'R0' + (index + 12), group: 'rule', scope: ['central', 'local', 'education', 'military'],
  types: ['announcement'], institutions: [], severity: 'error', fix: index < 5,
  source: { name: '가온시 작성 기준', place: '제1조', effective: '2026-01-01', url: '' },
}));

test('A1 doc kind shorthand works on initial and later lines, serialises canonically and rejects conflicts', () => {
  const start = { ...doc('announcement'), institution: '가온시' };
  for (const kind of Object.keys(INSTITUTION_KINDS)) {
    const model = read({ ...start, kind });
    assert.deepEqual(model.institution, { name: '가온시', id: null, kind });
    assert.equal(Object.hasOwn(model, 'kind'), false);
    verify(model);
  }
  const original = read({ ...doc(), institution: { name: '해든군', id: 'org1', kind: null } });
  const builder = createModelBuilder(original);
  assert.equal(builder.push(input({ t: 'doc', kind: 'local' })).type, 'accepted');
  assert.deepEqual(builder.model().institution, { name: '해든군', id: 'org1', kind: 'local' });
  const before = builder.model();
  assert.equal(builder.push(input({ ...doc(), kind: 'court' })).reason, 'kind-conflict');
  assert.equal(builder.push(input({ t: 'doc', kind: 'unknown' })).reason, 'model-invalid');
  assert.deepEqual(builder.model(), before);
  assert.equal(builder.push(input({ t: 'doc', institution: '가온시' })).type, 'accepted');
  assert.deepEqual(builder.model().institution, { name: '가온시', id: null, kind: null });
});

test('A2 missing kind gives actionable Korean choices and sourced, non-blocking notation warnings', () => {
  const model = read({ ...doc('announcement'), institution: '가온시' },
    para('신청 기간: 2027.1.11(월) 9:00 ~ 2027.1.29(금) 18:00'),
    para('지급액 금35,000원, 사업비 금32,500천원(금삼천이백오십만원)', 'money'),
    para('2027-02-01 오후 3시 20분', 'extra'));
  const result = normaliseModel(model, notation);
  assert.deepEqual(result.model, model);
  assert.deepEqual(result.fixes, []);
  assert.deepEqual(validateModel(result.model), []);
  const [kind, ...warnings] = result.issues;
  assert.equal(kind.rule, 'institution-kind');
  assert.equal(kind.group, 'help');
  assert.deepEqual(kind.where, { field: 'institution.kind', path: 'doc.kind' });
  assert.equal(kind.message, '기관 종류를 골라 주십시오(중앙행정기관, 지방자치단체, 교육청, 군, 선거관리위원회, 법원, 헌법재판소, 국회, 공공기관, 민간).');
  assert.doesNotMatch(kind.message, /[a-zA-Z]|코드|괄호 안 값/u);
  assert.equal(Object.keys(INSTITUTION_KINDS).length, 10);
  assert.deepEqual(kind.choices, Object.entries(INSTITUTION_KINDS).map(([code, label]) => ({ code, label })));
  assert.deepEqual(warnings.map(w => w.rule).sort(), notation.map(rule => rule.id));
  for (const issue of warnings) {
    assert.equal(Object.hasOwn(issue, 'choices'), false);
    assert.doesNotMatch(issue.message, /[a-zA-Z]/u);
    assert.equal(issue.severity, 'warning');
    assert.equal(issue.group, 'rule');
    assert.ok(issue.where.path);
    assert.deepEqual(issue.source, notation[0].source);
    assert.equal(issue.text, '');
    assert.equal(issue.suggest, null);
  }
  assert.doesNotMatch(JSON.stringify(result.issues), /35,000|신청 기간|2027\.1\.11/u);
  const corrected = normaliseModel(read({ ...doc('announcement'), institution: '가온시', kind: 'local' },
    para('2027.1.11(월) 9:00')), notation);
  assert.equal(corrected.model.body[0].text, '2027. 1. 11.(월) 09:00');
  assert.equal(corrected.issues, undefined);
});

test('A2 an agent can use each serialised choice without parsing the message', () => {
  const model = read({ ...doc('announcement'), institution: '가온시' });
  const [finding] = JSON.parse(JSON.stringify(normaliseModel(model, []).issues));
  assert.equal(finding.choices.length, 10);
  for (const { code, label } of finding.choices) {
    assert.equal(INSTITUTION_KINDS[code], label);
    const builder = createModelBuilder(model);
    assert.equal(builder.push(input({ t: 'doc', kind: code })).type, 'accepted');
    assert.equal(builder.model().institution.kind, code);
    assert.deepEqual(normaliseModel(builder.model(), notation).issues ?? [], []);
  }
});

test('A2 notation warnings ignore good text, protected spans and institution-specific rules', () => {
  const model = read({ ...doc('announcement'), institution: '해든군' },
    para('2027. 1. 11.(월) 09:00 지급액 금35,000원(금삼만오천원)'),
    para('안전과-2027-02-01 [[q:9:00]] https://example.invalid/2027.01.01', 'protected'), question('9:00'));
  assert.deepEqual(normaliseModel(model, notation).issues.map(i => i.rule), ['institution-kind']);
  const rules = notation.map(rule => ({ ...rule, institutions: ['해든군'] }));
  const unconfirmed = read({ ...doc('announcement'), institution: '해든군' }, para('2027.1.11(월) 9:00'));
  assert.deepEqual(normaliseModel(unconfirmed, rules).issues.map(i => i.rule), ['institution-kind']);
  assert.deepEqual(normaliseModel(unconfirmed, []).issues.map(i => i.rule), ['institution-kind']);
  const form = read({ ...doc('form'), institution: '가온시' }, { t: 'value', key: 'amount', value: '금35,000원' });
  const result = normaliseModel(form, notation.map(rule => ({ ...rule, types: ['form'] })));
  assert.deepEqual(result.issues.map(i => i.rule), ['institution-kind', 'R017']);
  assert.deepEqual(result.model, form);
});

test('A2 only unknown kinds receive fallback notation warnings in reports', () => {
  const rules = notation.map(rule => ({ ...rule, types: ['report'] }));
  function report(kind) {
    const institution = { name: '가온시 독서회', id: null, kind };
    return read({ ...doc('report'), institution }, para('사업비 금35,000원'),
      para('2027.1.11(월) 9:00, 2027-02-01 오후 3시 20분, 금32,500천원', 'details'));
  }

  const amount = rules.filter(rule => rule.id === 'R017');
  assert.deepEqual(normaliseModel(report('private'), amount).issues ?? [], []);
  const unknown = normaliseModel(report(null), rules);
  assert.deepEqual(unknown.issues.map(issue => issue.rule).sort(),
    [...rules.filter(rule => rule.id !== 'R017').map(rule => rule.id), 'institution-kind'].sort());
  assert.deepEqual(unknown.fixes, []);

  for (const kind of Object.keys(INSTITUTION_KINDS)) {
    const model = report(kind);
    const result = normaliseModel(model, rules);
    assert.deepEqual(result.issues ?? [], [], kind);
    if (rules[0].scope.includes(kind)) {
      assert.ok(result.fixes.some(fix => fix.rule === 'R016'), kind);
    } else {
      assert.deepEqual(result.fixes, [], kind);
      assert.deepEqual(result.model, model, kind);
    }
  }
});
