import assert from 'node:assert/strict';
import test from 'node:test';
import { normaliseModel } from '../../skills/ultra-ai-doc-maker/lib/core/normalise.mjs';
import { doc, para, read } from './fixtures.mjs';

const rules = ['R017', 'R018'].map(id => ({
  id, scope: ['central', 'local', 'education', 'military'], fix: false,
  source: { name: '금액 표기' },
}));

function review(type, blocks, kind = null) {
  const institution = { name: '가온시', id: null, kind };
  const model = read({ ...doc(type), institution }, ...blocks);
  const result = normaliseModel(model, rules);
  assert.deepEqual(result.model, model);
  assert.deepEqual(result.fixes, []);
  assert.deepEqual(normaliseModel(result.model, rules), result);
  const issues = result.issues ?? [];
  for (const issue of issues) {
    assert.equal(issue.text, '');
    assert.equal(issue.suggest, null);
    if (issue.rule === 'institution-kind') continue;
    assert.equal(issue.severity, 'warning');
    assert.deepEqual(issue.source, rules[0].source);
  }
  return issues.filter(issue => issue.rule !== 'institution-kind');
}

function paths(type, blocks) {
  return review(type, blocks).map(issue => [issue.rule, issue.where.path]);
}

const formal = ['letter', 'internal', 'announcement'];
const narrative = ['press', 'plan', 'report', 'minutes'];

test('A2 narrative documents keep both plain and explicitly paired amounts without bracket advice', () => {
  for (const type of narrative) {
    const blocks = [
      para('지급액 780,000,000원'), para('7억 8천만 원', 'units'),
      para('계약 금액 금780,000,000원(금칠억팔천만원)', 'paired'),
      para('900,000원(구십만 원)', 'own'),
    ];
    assert.deepEqual(paths(type, blocks), [], type);
  }
});

test('A2 only definite payments and contract prices in the body get a single optional reminder', () => {
  for (const type of formal) {
    const blocks = [
      para('사업비 780,000,000원'), para('계약 금액: 780,000,000원', 'contract'),
      para('지급액은 금780000000원', 'same'), para('수당 26,000원을 지급합니다.', 'pay'),
      para('지급액 12,000원 이내', 'limit'), para('예상 계약금액 50,000원', 'estimate'),
      para('지급액 12,000원~18,000원', 'range'), para('지급액 4,000원 지급 예정', 'future'),
      para('계약금액 5,000원부터', 'from'), para('계약 금액은 약 610,000원', 'about'),
      para('약 2,300원을 지급합니다.', 'rough'), para('지급액 1,000원을 지급할 예정입니다.', 'planned'),
      para('지급액 1,200원에서 1,400원 사이', 'between'),
    ];
    const issues = review(type, blocks);
    assert.deepEqual(issues.map(i => i.where.path), ['body[1].text', 'body[3].text'], type);
    assert.ok(issues.every(i => i.rule === 'R017' && i.message.includes('한 번')));
  }
});

test('A2 mixed units never turn a final group of digits into a separate amount', () => {
  const amounts = ['200만 원', '9,800만 원', '7억 8천만 원', '4만 500원', '4만500원',
    '1억 2,000원', '1억 2천 원', '1억 2만 5,000원', '3.5만 원', '200만 원(이백만 원)'];
  for (const type of formal) {
    const blocks = amounts.map((amount, i) => para('지급액 ' + amount, 'p' + i));
    blocks.push(para('8만 600원을 지급한다.', 'tail'));
    assert.deepEqual(paths(type, blocks), [], type);
  }
});

test('A2 a paired amount covers the same payment before or after it without changing the wording', () => {
  const raw = para('계약액 780000000원');
  const written = para('계약 금액 금780,000,000원(금칠억팔천만원)', 'full');
  for (const blocks of [[raw, written], [written, raw]]) {
    assert.deepEqual(paths('internal', blocks), []);
  }
  const paired = para('지급액 300,000원 (삼십만 원)');
  assert.deepEqual(paths('letter', [paired]), []);
});

test('A2 the payment label may belong to the row or column but not to the title or caption', () => {
  const blocks = [
    { t: 'heading', id: 'h', text: '계약금액 400,000원', level: 1 },
    { t: 'table', id: 't', caption: '지급액 600,000원', head: ['항목', '지급액', '예상 지급액'],
      rows: [['원고료', '45,000원', '55,000원'], ['검토비', '2만 300원', '3,100원']] },
    { t: 'table', id: 'u', head: ['구분', '금액'], rows: [['계약 금액', '650,000원']] },
  ];
  assert.deepEqual(paths('announcement', blocks),
    [['R017', 'body[1].rows[0][1]'], ['R017', 'body[2].rows[0][1]']]);
});

test('A2 thousands advice is separate from bracket advice and leaves readable amounts intact', () => {
  for (const type of formal.concat(narrative)) {
    const blocks = [para('지급액 17,500천 원'), para('1,750만 원', 'units'),
      para('6만 3천 원', 'mixed'), para('8천 원', 'simple')];
    assert.deepEqual(paths(type, blocks), [['R018', 'body[0].text']]);
  }
});

test('A2 form values retain their spelling and an amount in mixed units needs no brackets', () => {
  const blocks = [
    { t: 'value', key: 'amount', value: ['금75,000원', '1만 200원', '7억 8천만 원'] },
    { t: 'value', key: 'other', value: '금75,000원' },
    { t: 'value', key: 'paid', value: true },
  ];
  assert.deepEqual(paths('form', blocks), [['R017', 'form.values[0][0]']]);
});

test('A2 an explicit amount remains byte-for-byte intact, even outside safe integer precision', () => {
  const blocks = [
    para('지급액 9007199254740992원'), para('지급액 9007199254740993원', 'next'),
    para('지급액 금 35,000원(금삼만오천원)', 'spaces'), para('지급액 000012만 원', 'zero'),
  ];
  for (const type of formal.concat(narrative)) {
    for (const kind of ['local', 'election', 'private']) assert.deepEqual(review(type, blocks, kind), []);
  }
  assert.deepEqual(paths('letter', blocks), [['R017', 'body[0].text'], ['R017', 'body[1].text']]);
});
