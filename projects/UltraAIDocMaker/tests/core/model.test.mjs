import test from 'node:test';
import assert from 'node:assert/strict';
import { APP_ID, DOC_TYPES, ERROR_MESSAGES, EXIT_CODES, LIMITS } from '../../skills/ultra-ai-doc-maker/lib/core/constants.mjs';
import { DocError } from '../../skills/ultra-ai-doc-maker/lib/core/types.mjs';
import { escapeXml } from '../../skills/ultra-ai-doc-maker/lib/core/text.mjs';
import { createModelBuilder, parseModel } from '../../skills/ultra-ai-doc-maker/lib/core/parse.mjs';
import { humanPlaces, validateModel } from '../../skills/ultra-ai-doc-maker/lib/core/model.mjs';
import { doc, input, para, read } from './fixtures.mjs';

test('A1 shared names, limits, section 12 codes and XML escaping', () => {
  assert.equal(APP_ID, 'ultra-ai-doc-maker');
  assert.deepEqual(Object.values(DOC_TYPES), ['시행문', '내부결재', '보고서', '계획서', '공고문', '회의록', '보도자료', '별지 서식']);
  assert.deepEqual(LIMITS, { blocks: 400, cols: 60, rows: 500, text: 4000, attachments: 20, lineBytes: 16384, modelBytes: 2097152 });
  const groups = [
    'internal',
    'usage file-exists model-invalid human-only',
    'not-set-up consent-needed npm-missing engine-missing not-logged-in engine-isolation limit',
    'denied',
    'docx-lost-text not-equal hwpx-invalid',
    'no-server bad-code busy host-mode not-ready edit-done check-slow confirm-needed doc-mismatch',
    'form-unknown form-changed form-unavailable map-mismatch map-missing form-damaged',
    'too-large bad-file',
  ];
  const expected = {};
  for (const [i, group] of groups.entries()) {
    for (const code of group.split(' ')) expected[code] = i + 1;
  }
  assert.deepEqual(EXIT_CODES, expected);
  const error = new DocError('model-invalid', '형식을 확인해 주십시오.', { path: 'body' });
  assert.ok(error instanceof Error);
  assert.equal(error.code, 'model-invalid');
  assert.equal(error.message, '형식을 확인해 주십시오.');
  assert.deepEqual(error.detail, { path: 'body' });
  assert.equal(escapeXml('가&<>"\''), '가&amp;&lt;&gt;&quot;&apos;');
});

test('A1 confirm-needed uses exit 6 and asks the writer to review the proposed wording in Korean', () => {
  const error = new DocError('confirm-needed', ERROR_MESSAGES['confirm-needed']);
  assert.equal(EXIT_CODES[error.code], 6);
  assert.equal(error.message, '원문과 수정안을 비교해 어떤 문장을 쓸지 확인해 주십시오.');
});

test('A1 reserved fields never become text, including nested, Korean and separated spellings', () => {
  const keys = [
    'approval', 'approver', 'approvalDate', 'sign', 'signature', 'seal', 'officialSeal', 'stamp',
    'docNumber', 'documentNumber', 'regnumber', 'regnumbercode', 'registrationNumber', 'enforceNumber',
    'enforcedate', 'enforceDate', 'enforcementDate', 'receipt', 'receiptNumber', 'receiptDate',
    'institutionCode', 'orgCode', 'organCode', 'agencyCode', 'doc-id', 'senderCode', 'reg_no',
    '결재', '서명', '관인', '문서번호', '등록번호', '시행번호', '시행일', '접수번호', '접수일', '기관 코드',
  ];
  const content = '유출금지문구';
  for (const key of keys) {
    const { model, refused } = parseModel(input(
      { ...doc(), [key]: content },
      doc('form'),
      { t: 'value', key, value: content },
      { t: 'foot', [key]: content },
      { t: 'foot', disclosure: { level: 'public', reasons: [], [key]: content } },
      { t: 'doc', institution: { ...doc().institution, [key]: content } },
      { ...para(content), [key]: true },
      { t: 'doc', form: { id: 'F0001', values: { [key]: content } } },
    ));
    assert.deepEqual(refused.map(x => x.reason), Array(7).fill('human-only'), key);
    const invalid = structuredClone(model);
    invalid.form.values[key] = content;
    const problems = validateModel(invalid);
    assert.equal(problems[0].code, 'human-only', key);
    assert.equal(JSON.stringify({ problems, refused, model }).includes(content), false);
  }
  const cited = '관련: 안전과-1234(2027. 2. 1.)';
  assert.equal(read(doc(), para(cited)).body[0].text, cited);
  const malformed = parseModel(input(doc(), { t: 'foot', extra: [{ seal: content }] },
    { t: 'unknown', approval: content }, { docNumber: content }));
  assert.deepEqual(malformed.refused.map(issue => issue.reason), Array(3).fill('human-only'));
  assert.equal(JSON.stringify(malformed).includes(content), false);
});

test('A1 only cleaned field names and fixed diagnostics escape a refusal', () => {
  const field = '\r\n<항목>«»\u202e' + '가'.repeat(80);
  const content = '노출되면안되는값';
  const { model, refused } = parseModel(input(doc(), { t: 'head', [field]: content },
    { t: 'foot', disclosure: { level: 'closed', reasons: [], [field]: content } },
    { t: content }, { t: 'para', id: content, text: [content] }) + '\n{"t":"' + content);
  assert.equal(refused.length, 5);
  assert.equal(refused[0].field, '항목' + '가'.repeat(38));
  assert.equal(refused[1].field, refused[0].field);
  const problems = validateModel({ ...model, [field]: content });
  assert.equal(problems[0].path, refused[0].field);
  assert.doesNotMatch(JSON.stringify({ refused, problems }), /노출되면안되는값|[<>«»\u202e]/u);
  for (const key of ['__proto__', 'constructor', 'prototype']) {
    const result = parseModel(input(doc('form'), { t: 'value', key, value: content }, { t: 'head', [key]: { polluted: true } }));
    assert.equal(result.refused.length, 2);
    assert.deepEqual(result.model.form.values, {});
    assert.equal({}.polluted, undefined);
  }
});

test('A1 writer messages keep technical names and line types in diagnostic fields only', () => {
  const model = read(doc(), para('문단'));
  const duplicate = { ...model, body: [model.body[0], model.body[0]] };
  const cases = [
    [validateModel({ ...model, extra: true }), 'unknown-field', 'extra', '이 문서에서 사용할 수 없는 항목입니다.'],
    [validateModel({ t: 'unknown' }, { line: true }), 'unknown-type', 't', '이 항목을 문서에 넣을 수 없습니다.'],
    [validateModel(duplicate), 'model-invalid', 'body[1].id', '여러 항목에 같은 구분 표시가 붙어 있습니다.'],
    [validateModel({ t: 'question', id: 'a', label: '', ask: '질문' }, { line: true }),
      'model-invalid', 'label', '빈칸을 채워 주십시오.'],
  ];
  for (const [issues, code, path, message] of cases) {
    assert.deepEqual(issues, [{ code, path, message }]);
    assert.doesNotMatch(message, /[A-Za-z]|식별자|줄 종류|정의되지/u);
  }
});

test('A1 table width, row count, alignment, rectangularity and text limits', () => {
  const table = (width, height) => ({
    t: 'table', id: 't', caption: '',
    head: Array(width).fill('칸'),
    align: Array(width).fill('center'),
    rows: Array.from({ length: height }, () => Array(width).fill('')),
  });
  const model = read(doc());
  const problems = block => validateModel({ ...model, body: [block] });
  assert.deepEqual(problems(table(60, 500)), []);
  assert.equal(problems(table(61, 1))[0].code, 'too-large');
  assert.equal(problems(table(1, 501))[0].code, 'too-large');
  assert.equal(problems(para('𠀀'.repeat(4001)))[0].code, 'too-large');
  const bad = [
    table(0, 1), table(61, 1), table(1, 501), { ...table(2, 1), rows: [['칸']] },
    { ...table(2, 1), align: ['left'] }, { ...table(1, 1), align: ['middle'] },
    { ...table(1, 1), rows: [[2]] }, { ...table(1, 1), head: ['\u0000'] },
  ];
  for (const block of bad) {
    assert.ok(problems(block).length > 0);
    assert.equal(parseModel(input(doc(), block)).refused.length, 1);
  }
  assert.equal(read(doc(), table(60, 1)).body[0].head.length, 60);
  assert.equal(read(doc(), table(1, 500)).body[0].rows.length, 500);
  const full = parseModel(input(doc(), table(60, 500)));
  assert.deepEqual(full.refused, [{ line: 2, reason: 'too-large', field: null }]);
});

test('A1 strict model shapes, versions, duplicate ids and independent bounds', () => {
  const model = read(doc(), para('내용'));
  const invalid = [
    undefined, null, 1, [], {}, { ...model, v: 2 }, { ...model, type: 'memo' },
    { ...model, institution: { name: '가온시', kind: 'shared', id: null } },
    { ...model, type: 'form' }, { ...model, form: { id: 'F0001', values: {} } },
    { ...model, body: [para('하나'), para('둘')] },
    { ...model, body: Array(401).fill(para('문단')) },
    { ...model, body: Array.from({ length: 200 }, (_, i) => para('가'.repeat(4000), String(i))) },
    { ...model, attachments: Array(21).fill({ title: '계획', count: 1, unit: '부' }) },
    { ...model, head: { to: '해든군수', via: '' } },
    { ...model, foot: { ...model.foot, disclosure: { level: 'partial', reasons: [9] } } },
  ];
  for (const value of invalid) assert.ok(validateModel(value).length > 0);
  for (const [t, max] of [['item', 8], ['heading', 2]]) {
    for (const level of [0, 1.5, max + 1, '1']) {
      const row = { t, level, id: 'i', text: '항목' };
      assert.equal(parseModel(input(doc(), row)).refused.length, 1);
      assert.ok(validateModel({ ...model, body: [row] }).length);
    }
  }
});

test('A1 questions must match tokens in either direction, without echoing ids', () => {
  const question = { t: 'question', id: '확인대상', label: '장소', ask: '어디입니까?' };
  const token = '[[q:확인대상]]';
  const builder = createModelBuilder(read(doc()));
  builder.push(input(para(token + token)));
  assert.equal(builder.problems().length, 2);
  assert.ok(!JSON.stringify(builder.problems()).includes('확인대상'));
  builder.push(input(question));
  assert.deepEqual(builder.problems(), []);
  builder.push(input({ t: 'del', id: 'p' }));
  assert.equal(builder.problems()[0].path, 'questions[0].id');
  assert.ok(!JSON.stringify(builder.problems()).includes('확인대상'));
  builder.push(input({ t: 'table', id: 't', head: ['장소'], rows: [[token]] }));
  assert.deepEqual(builder.problems(), []);
  const duplicate = builder.model();
  duplicate.questions.push(duplicate.questions[0]);
  assert.ok(validateModel(duplicate).length);
  for (const bad of ['[[q:]]', '[[q:끊김', '[[q:두 단어]]']) {
    assert.ok(validateModel(read(doc(), para(bad))).length);
  }
  const form = read(doc('form'), { t: 'value', key: 'where', value: [token] }, question);
  assert.deepEqual(validateModel(form), []);
  assert.deepEqual(validateModel(read({ ...doc(), title: token }, question)), []);
});

test('A1 human places only list slots in the selected layout without relaxing reserved fields', () => {
  const labels = type => humanPlaces(read(doc(type))).map(item => item.label);
  assert.deepEqual(labels('letter'), ['결재', '서명', '관인', '시행번호', '시행일', '접수번호', '접수일']);
  assert.deepEqual(labels('internal'), ['결재', '서명', '시행번호', '시행일', '접수번호', '접수일']);
  assert.deepEqual(labels('announcement'), ['공고번호']);
  for (const type of ['report', 'plan', 'minutes', 'press']) {
    assert.deepEqual(labels(type), []);
    for (const key of ['regnumber', 'institutionCode', 'approval', 'receipt']) {
      const result = parseModel(input({ ...doc(type), [key]: '입력' }));
      assert.equal(result.refused[0].reason, 'human-only');
    }
  }
});

test('A1 unique form labels keep their order, equal labels carry their printed locations', () => {
  const fields = [
    { key: 'org', label: '기관명', kind: 'text' },
    { key: 'confirm', label: '확인 서명', kind: 'human' },
    { key: 'seal', label: '관인', kind: 'human' },
  ];
  assert.deepEqual(humanPlaces(read(doc('form')), { fields }), [
    { key: 'confirm', label: '확인 서명' }, { key: 'seal', label: '관인' },
  ]);
  fields.push(
    { key: 'a', label: '날인', kind: 'human', at: { table: 0, row: 2, col: 1 } },
    { key: 'b', label: '날인', kind: 'human', at: { paragraph: 4 } },
  );
  assert.deepEqual(humanPlaces(read(doc('form')), { fields }).at(-1),
    { key: 'a', label: '날인(표 1의 3행 2열, 5번째 문단)' });
  assert.deepEqual(humanPlaces(read(doc('form'))), []);
});

test('A1 ten human signature slots retain their roles in both short and expanded form labels', () => {
  const model = read({ ...doc('form'), form: 'F0088' });
  for (const label of ['서명', '직위와 서명']) {
    const slots = [
      ['drafter', '기안자'], ['reviewer', '검토자'], ['approver', '결재권자'],
      ...Array.from({ length: 7 }, (_, i) => ['cooperator' + (i + 1), '협조자 ' + (i + 1) + '의']),
    ];
    const fields = [
      { kind: 'human', key: 'seal', label: '발신 기관의 직인' },
      ...slots.map(([key, role]) => ({ kind: 'human', key, label: label === '서명' ? label : role + ' ' + label })),
      { kind: 'human', key: 'dispatch', label: '시행번호와 시행일' },
      { kind: 'human', key: 'receipt', label: '접수번호와 접수일' },
    ];
    const original = structuredClone(fields);
    assert.deepEqual(humanPlaces(model, { fields }), [
      { key: 'seal', label: '발신 기관의 직인' },
      { key: 'drafter', label: label + '(기안자, 검토자, 결재권자, 협조자 7곳)' },
      { key: 'dispatch', label: '시행번호와 시행일' },
      { key: 'receipt', label: '접수번호와 접수일' },
    ]);
    assert.deepEqual(fields, original);
  }
});
