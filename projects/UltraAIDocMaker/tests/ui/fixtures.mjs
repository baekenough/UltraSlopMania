export const source = {
  name: '가온시 문서 규칙', place: '제2조', effective: '2026-01-12',
  url: 'https://example.invalid/rule',
};

export const rule = {
  rule: 'R013', severity: 'warning', group: 'rule', source, where: { block: 'b1' },
  text: '점검', message: '날짜를 확인하십시오.', suggest: null,
};

export const style = {
  rule: 'S01', severity: 'warning', group: 'style', source: { name: '문체 지침', place: 'K5' },
  where: { block: 'b2' }, text: '혁신적인', message: '꾸미는 말을 빼십시오.', suggest: '',
};

export const help = {
  rule: 'unsupported-fact', severity: 'info', group: 'help', source: null,
  where: { field: 'dept' }, text: '해든군', message: '입력한 내용과 대조하십시오.', suggest: null,
};

export const entry = {
  id: 'F0123', institution: '가온시', name: '시설 점검 신청서', basis: '가온시 점검 규칙',
  effective: '2026-01-01', status: 'mapped', kind: 'local',
};

export const hello = { engine: 'codex', ready: true, notice: null, doc: null };
const header = { id: 'd1', type: 'letter', title: '시설 점검', institution: '가온시', form: null };
const line = { id: 'b1', change: 'added', block: { id: 'b1', t: 'para', text: '시설 점검을 요청합니다.' } };

export function checked(rev = 1) {
  return {
    rev, findings: [rule, style, help], fixes: [], places: [], questions: [],
    human: [{ key: 'sign', label: '서명' }, { key: 'approval', label: '결재' }],
  };
}

export function done(rev = 1) {
  return {
    rev, final: true, reasons: [],
    urls: {
      hwpx: '/api/docs/d1/document.hwpx', docx: '/api/docs/d1/document.docx',
      model: '/api/docs/d1/model.ndjson',
    },
  };
}

const begin = [['doc.start', header], ['line', line], ['preview', { rev: 1 }]];
const complete = [['checks', checked()], ['doc.done', done()]];
export const letter = [...begin, ...complete];
export const form = [
  ['doc.start', { ...header, type: 'form', form: entry }],
  ['line', { id: 'name', field: 'name', change: 'added' }], ['preview', { rev: 1 }],
  ...complete,
];
export const draft = [
  ...begin,
  ['checks', { ...checked(), questions: [{ id: 'due', label: '기간', ask: '언제까지입니까?' }] }],
  ['doc.done', { ...done(), final: false, reasons: ['questions'] }],
];
export const edited = [
  ...begin, ['checks', checked()], ['edit.start', { places: 2 }],
  ['edit.done', {
    edited: [{ at: 'b1', before: '검토를 진행합니다.', after: '검토합니다.' }],
    kept: [{ at: 'b2', why: 'term' }], rejected: [{ at: 'b5', reason: 'fact' }],
  }],
  ['preview', { rev: 2 }], ['checks', checked(2)], ['doc.done', done(2)],
];
export const skip = [
  ...begin, ['edit.start', { places: 1 }], ['edit.done', { edited: [], kept: [], rejected: [] }],
  ...complete,
];
export const unchanged = [
  ...begin, ['checks', { ...checked(), findings: [] }], ['doc.done', done()],
];
export const correction = [
  ['line', { ...line, change: 'replaced' }], ['preview', { rev: 2 }],
  ['checks', checked(2)], ['doc.done', done(2)],
];
export const error = [
  ...begin, ['doc.error', { code: 'model-invalid', message: '본문 형식을 확인하십시오.' }],
];
export const reconnect = [
  ['hello', { ...hello, doc: { id: 'd1', status: 'done', seq: 5 } }], ...letter,
];

export const content = [
  { kind: 'p', where: 'header', text: '가온시' },
  { kind: 'p', where: 'body', text: '시설 점검을 요청합니다.' },
  {
    kind: 'table', where: 'body', rows: 2, cols: 2,
    cells: [
      { r: 0, c: 0, rs: 1, cs: 2, content: [{ kind: 'p', where: 'body', text: '점검표' }] },
      { r: 1, c: 0, rs: 1, cs: 1, content: [{
        kind: 'table', where: 'body', rows: 1, cols: 1,
        cells: [{ r: 0, c: 0, rs: 1, cs: 1, content: [{ kind: 'p', where: 'body', text: '해든군' }] }],
      }] },
      { r: 1, c: 1, rs: 1, cs: 1, content: [] },
    ],
  },
  { kind: 'p', where: 'footer', text: '전화 000-0000-0000' },
];
export const model = [
  { t: 'doc', type: 'letter', title: '점검', institution: '가온시' },
  { t: 'para', id: 'b1', text: '모델 문장' },
  { t: 'meta', summary: '해든군 점검 계획', keywords: ['시설', '점검'] },
  { t: 'foot', disclosure: { level: 'partial', reasons: [1] } },
  { t: 'end' },
].map(item => JSON.stringify(item)).join('\n');
