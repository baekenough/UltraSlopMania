import { DOC_TYPES, INSTITUTION_KINDS, LIMITS } from './constants.mjs';

/** @typedef {import('./types.mjs').Problem} Problem */
/** @typedef {import('./types.mjs').DocModel} DocModel */

const human = Object.freeze({
  approval: '결재',
  signature: '서명',
  seal: '관인',
  regnumber: '등록번호',
  docNumber: '시행번호',
  enforcedate: '시행일',
  receipt: '접수번호',
  receiptDate: '접수일',
  institutionCode: '기관코드',
});

const reserved = Object.freeze([
  ...Object.keys(human).map(key => key.toLowerCase()), ...Object.values(human),
  'approvalinfo', 'approver', 'approvaldate', 'approvalline', 'approvedby', 'approvedate', 'approvalnumber',
  'sign', 'signedby', 'signer', 'signdate', 'digitalsignature', 'stamp', 'officialseal',
  'regno', 'regdate', 'regnumbercode', 'registrationnumber', 'registrationno', 'registrationdate',
  'docid', 'docno', 'documentnumber', 'documentno', 'enforcenumber', 'enforceno', 'enforcementnumber',
  'enforcementdate', 'enforcementno', 'issuedate', 'issuenumber', 'dispatchnumber', 'dispatchdate',
  'receiptnumber', 'receiptno', 'receivenumber', 'receivedate', 'receiptinfo', 'receiptregnumber',
  'orgcode', 'organcode', 'agencycode', 'organizationcode', 'sendercode', 'recipientcode', 'instcode', 'institutioncodes',
  'sendorgcode', 'receiveorgcode', 'sendid', 'receiveid', 'deptcode', 'departmentcode',
  '결재란', '관인생략', '부서코드',
  '결재자', '결재선', '결재권자', '결재일', '결재일자', '서명자', '직인', '인장', '전자서명', '문서번호',
  '생산등록번호', '생산문서등록번호', '등록일', '시행일자', '접수등록번호', '접수일자', '행정기관코드',
]);

function placeContext({ key, group, at }) {
  if (key === 'drafter') return '기안자';
  if (key === 'reviewer') return '검토자';
  if (key === 'approver') return '결재권자';
  if (group === 'cooperators' || /^cooperator\d*$/u.test(key)) return '협조자';
  if (at?.table != null) return '표 ' + (at.table + 1) + '의 ' + (at.row + 1) + '행 ' + (at.col + 1) + '열';
  if (at?.paragraph != null) return (at.paragraph + 1) + '번째 문단';
  return '';
}

function formPlaces(fields) {
  const places = new Map();
  for (const field of fields) {
    if (field.kind !== 'human') continue;
    // A map can put the role in the label itself or use the same short
    // label in several cells. Keep the first field as the group's anchor.
    const role = /^(기안자|검토자|결재권자|협조자)의? (직위와 서명|서명)$/u.exec(field.label);
    const numbered = /^([가-힣]+) \d+번?의 (.+)$/u.exec(field.label);
    const label = role?.[2] ?? numbered?.[2] ?? field.label;
    const context = role?.[1] ?? numbered?.[1] ?? placeContext(field);
    if (!places.has(label)) places.set(label, { first: field, contexts: new Map(), count: 0 });
    const place = places.get(label);
    place.count++;
    place.contexts.set(context, (place.contexts.get(context) ?? 0) + 1);
  }
  return Array.from(places, ([label, { first, contexts, count }]) => {
    if (count === 1) return { key: first.key, label: first.label };
    const details = Array.from(contexts, ([name, n]) => {
      if (!name) return n + '곳';
      return n > 1 ? name + ' ' + n + '곳' : name;
    });
    return { key: first.key, label: label + '(' + details.join(', ') + ')' };
  });
}

/** @param {DocModel} model @param {{fields:object[]}|null} [map] */
export function humanPlaces(model, map) {
  if (model.type === 'form') return formPlaces(map?.fields ?? []);
  if (model.type === 'announcement') return [{ key: 'noticeNumber', label: '공고번호' }];
  if (model.type !== 'letter' && model.type !== 'internal') return [];

  // Only official layouts have the approval, dispatch and receipt rows.
  // The internal layout omits the sender and its seal.
  const keys = ['approval', 'signature'];
  if (model.type === 'letter') keys.push('seal');
  keys.push('docNumber', 'enforcedate', 'receipt', 'receiptDate');
  return keys.map(key => ({ key, label: human[key] }));
}

function record(value) {
  if (!value || typeof value !== 'object') return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function clean(key) {
  return Array.from(key.replace(/[^\p{L}\p{N}_-]/gu, '')).slice(0, 40).join('') || '_';
}

function child(path, key) {
  return path ? path + '.' + clean(key) : clean(key);
}

function humanKey(key) {
  const name = key.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  return reserved.includes(name);
}

function problem(path, code = 'model-invalid', message = '항목의 형식이 올바르지 않습니다.') {
  return { path: path || '$', code, message };
}

function tooLarge(path) {
  return problem(path, 'too-large', '허용 크기를 넘었습니다.');
}

function unknown(path, key) {
  if (humanKey(key)) return problem(path, 'human-only', '사람이 직접 채울 항목입니다.');
  return problem(path, 'unknown-field', '이 문서에서 사용할 수 없는 항목입니다.');
}

function text(value, path) {
  if (typeof value !== 'string') return problem(path);
  if (value.length > 2 * LIMITS.text) return tooLarge(path);
  if (value.length > LIMITS.text && Array.from(value).length > LIMITS.text) return tooLarge(path);
  // XML 1.0 cannot carry control characters or unpaired surrogates.
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/u.test(value)) return problem(path);
}

function required(value, path) {
  return text(value, path) || (!value.trim() && problem(path, 'model-invalid', '빈칸을 채워 주십시오.'));
}

function identifier(value, path) {
  return required(value, path) || (/[\s[\]]/u.test(value) && problem(path));
}

function formId(value, path) {
  return identifier(value, path) || (!/^(?:F\d{4}|own-[0-9a-f]{12})$/u.test(value) && problem(path));
}

function valueKey(value, path) {
  const invalid = required(value, path);
  if (invalid) return invalid;
  if (humanKey(value)) return unknown(path, value);
  if (['__proto__', 'constructor', 'prototype'].includes(value)) return problem(path);
}

function choice(...values) {
  return (value, path) => values.includes(value) ? null : problem(path);
}

function integer(max) {
  return (value, path) => Number.isSafeInteger(value) && value >= 1 && value <= max ? null : problem(path);
}

function list(check, max = Infinity) {
  return (values, path) => {
    if (!Array.isArray(values)) return problem(path);
    if (values.length > max) return tooLarge(path);
    for (let i = 0; i < values.length; i++) {
      const issue = check(values[i], path + '[' + i + ']');
      if (issue) return issue;
    }
  };
}

function shape(value, path, fields, optional = []) {
  if (!record(value)) return problem(path);
  let extra;
  for (const key of Object.keys(value)) {
    if (Object.hasOwn(fields, key)) continue;
    const issue = unknown(child(path, key), key);
    if (issue.code === 'human-only') return issue;
    extra ??= issue;
  }
  if (extra) return extra;
  for (const [key, check] of Object.entries(fields)) {
    if (!Object.hasOwn(value, key)) {
      if (optional.includes(key)) continue;
      return problem(child(path, key));
    }
    const issue = check(value[key], child(path, key));
    if (issue) return issue;
  }
}

const institutionKind = choice(null, ...Object.keys(INSTITUTION_KINDS));

function institution(value, path) {
  return shape(value, path, {
    name: text,
    id: (id, at) => id === null ? null : identifier(id, at),
    kind: institutionKind,
  });
}

function formValue(value, path) {
  if (typeof value === 'boolean') return;
  return Array.isArray(value) ? list(text)(value, path) : text(value, path);
}

function values(data, path) {
  if (!record(data)) return problem(path);
  for (const [key, value] of Object.entries(data)) {
    const at = child(path, key);
    const issue = valueKey(key, at) || formValue(value, at);
    if (issue) return issue;
  }
}

function form(value, path) {
  if (value !== null) return shape(value, path, { id: formId, values });
}

function disclosure(value, path) {
  if (value === null) return;
  return shape(value, path, {
    level: choice('public', 'partial', 'closed'),
    reasons: list(integer(8), 8),
  });
}

const sections = {
  head: { to: list(text), via: text },
  foot: {
    sender: text, zip: text, address: text, site: text, phone: text, fax: text, email: text,
    cooperators: list(text), disclosure,
  },
  meta: { summary: text, keywords: list(text) },
  info: { date: text, dept: text, contact: text },
};

const attachment = { title: required, count: integer(Number.MAX_SAFE_INTEGER), unit: required };
const question = { id: identifier, label: required, ask: required };

function answerText(value, path) {
  const issue = required(value, path);
  if (issue?.code === 'too-large') return issue;
  if (issue || value.includes('[[q:')) {
    return problem(path, 'invalid-answer', '답변에 확인 표시를 넣거나 답변을 비울 수 없습니다.');
  }
}

const docType = choice(...Object.keys(DOC_TYPES));
const blocks = {
  heading: { level: integer(2), text },
  item: { level: integer(8), text },
  para: { text },
  note: { text },
  table: {
    caption: text,
    head: list(text, LIMITS.cols),
    rows: list(list(text, LIMITS.cols), LIMITS.rows),
    align: list(choice('left', 'center', 'right'), LIMITS.cols),
  },
};

function block(value, path, line = false) {
  if (!record(value) || !Object.hasOwn(blocks, value.t)) return problem(child(path, 't'));
  const fields = { t: text, id: identifier, ...blocks[value.t] };
  if (line) fields.after = identifier;
  const issue = shape(value, path, fields, line ? ['after', 'caption', 'align'] : []);
  if (issue || value.t !== 'table') return issue;
  const width = value.head.length;
  if (!width) return problem(child(path, 'head'));
  if (value.align && value.align.length !== width) return problem(child(path, 'align'));
  const row = value.rows.findIndex(cells => cells.length !== width);
  if (row !== -1) return problem(child(path, 'rows') + '[' + row + ']');
}

// A line is a patch. Only a completed document must have every field and paired questions.
function checkLine(line) {
  if (!record(line)) return problem('$');
  const { t } = line;
  if (typeof t !== 'string') return problem('t');
  if (Object.hasOwn(blocks, t)) return block(line, '', true);
  if (Object.hasOwn(sections, t)) {
    const fields = sections[t];
    return shape(line, '', { t: text, ...fields }, Object.keys(fields));
  }
  switch (t) {
    case 'doc':
      return shape(line, '', {
        t: text, v: choice(1), type: docType, title: text, kind: institutionKind,
        institution: (value, path) => typeof value === 'string' ? text(value, path) : institution(value, path),
        form: (value, path) => typeof value === 'string' ? formId(value, path) : form(value, path),
      }, ['v', 'type', 'title', 'institution', 'kind', 'form']);
    case 'rows':
      return shape(line, '', { t: text, id: identifier, rows: blocks.table.rows });
    case 'attach':
      return shape(line, '', { t: text, id: identifier, ...attachment }, ['id']);
    case 'question':
      return shape(line, '', { t: text, ...question });
    case 'answer': {
      const issue = shape(line, '', { t: text, id: identifier, value: answerText }, ['value']);
      return issue || (!Object.hasOwn(line, 'value') && answerText(undefined, 'value'));
    }
    case 'value':
      return shape(line, '', { t: text, key: valueKey, value: formValue });
    case 'del':
      return shape(line, '', { t: text, id: identifier, target: choice('block', 'question') }, ['target']);
    case 'end':
      return shape(line, '', { t: text });
    default:
      return problem('t', 'unknown-type', '이 항목을 문서에 넣을 수 없습니다.');
  }
}

// A malformed wrapper must not hide a human-only field behind a generic type error.
function reservedIn(line) {
  const stack = [line];
  const seen = new Set();
  while (stack.length) {
    const node = stack.pop();
    if (!node || typeof node !== 'object' || seen.has(node)) continue;
    seen.add(node);
    if (Array.isArray(node)) {
      for (const item of node) stack.push(item);
      continue;
    }
    for (const [key, value] of Object.entries(node)) {
      if (humanKey(key)) return unknown(clean(key), key);
      if (value && typeof value === 'object') stack.push(value);
    }
  }
}

function duplicateIds(items, path, problems) {
  const seen = new Set();
  items.forEach(({ id }, index) => {
    if (seen.has(id)) {
      problems.push(problem(path + '[' + index + '].id', 'model-invalid', '여러 항목에 같은 구분 표시가 붙어 있습니다.'));
    }
    seen.add(id);
  });
  return seen;
}

function checkQuestions(model, problems) {
  const ids = duplicateIds(model.questions, 'questions', problems);
  const used = new Set();
  function visit(value, path) {
    if (typeof value === 'string') {
      const remainder = value.replace(/\[\[q:([^\s[\]]+)\]\]/gu, (_, id) => {
        if (ids.has(id)) used.add(id);
        else problems.push(problem(path, 'model-invalid', '확인 표시에 해당하는 질문이 없습니다.'));
        // Keep adjacent fragments separate during validation.
        return ' ';
      });
      if (remainder.includes('[[q:')) problems.push(problem(path, 'model-invalid', '확인 표시가 잘못되었습니다.'));
    } else if (Array.isArray(value)) {
      value.forEach((part, i) => visit(part, path + '[' + i + ']'));
    } else if (record(value)) {
      for (const [key, part] of Object.entries(value)) visit(part, child(path, key));
    }
  }
  for (const key of ['title', 'body', 'head', 'foot', 'attachments', 'meta', 'info']) visit(model[key], key);
  visit(model.institution.name, 'institution.name');
  if (model.form) visit(model.form.values, 'form.values');
  model.questions.forEach(({ id }, i) => {
    if (!used.has(id)) {
      problems.push(problem('questions[' + i + '].id', 'model-invalid', '질문에 해당하는 확인 표시가 없습니다.'));
    }
  });
}

// A directly constructed model must fit the same indivisible records as streamed input.
// A table can be split between rows, never between cells of a row.
function lineLimit(model, encoder) {
  const exceeds = row => encoder.encode(JSON.stringify(row)).length > LIMITS.lineBytes;
  if (exceeds({ t: 'doc', institution: model.institution })) return tooLarge('institution');
  for (const t of Object.keys(sections)) {
    for (const [key, value] of Object.entries(model[t])) {
      if (exceeds({ t, [key]: value })) return tooLarge(child(t, key));
    }
  }
  for (const [key, value] of Object.entries(model.form?.values ?? {})) {
    if (exceeds({ t: 'value', key, value })) return tooLarge(child('form.values', key));
  }
  for (const [t, key] of [['attach', 'attachments'], ['question', 'questions']]) {
    const at = model[key].findIndex(item => exceeds({ t, ...item }));
    if (at >= 0) return tooLarge(key + '[' + at + ']');
  }
  for (const [i, block] of model.body.entries()) {
    if (!exceeds(block)) continue;
    const path = 'body[' + i + ']';
    if (block.t !== 'table') return tooLarge(path);
    const header = { ...block, rows: [] };
    if (!header.caption) delete header.caption;
    if (header.align.every(value => value === 'left')) delete header.align;
    if (exceeds(header)) return tooLarge(path);
    const at = block.rows.findIndex(row => exceeds({ t: 'rows', id: block.id, rows: [row] }));
    if (at >= 0) return tooLarge(path + '.rows[' + at + ']');
  }
}

function checkDocument(model, pending) {
  const issue = shape(model, '', {
    v: choice(1), type: docType, title: text, institution, form,
    head: (value, path) => shape(value, path, sections.head),
    body: list(block, LIMITS.blocks),
    attachments: list((value, path) => shape(value, path, attachment), LIMITS.attachments),
    foot: (value, path) => shape(value, path, sections.foot),
    meta: (value, path) => shape(value, path, sections.meta),
    info: (value, path) => shape(value, path, sections.info),
    questions: list((value, path) => shape(value, path, question)),
  });
  if (issue) return [issue];
  if ((model.type === 'form') !== (model.form !== null)) return [problem('form')];
  const encoder = new TextEncoder();
  const size = encoder.encode(JSON.stringify(model)).length;
  if (size > LIMITS.modelBytes) return [tooLarge('$')];
  if (size > LIMITS.lineBytes) {
    const limit = lineLimit(model, encoder);
    if (limit) return [limit];
  }
  const problems = [];
  duplicateIds(model.body, 'body', problems);
  // Other lines in the same correction can still supply or remove a question.
  if (!pending) checkQuestions(model, problems);
  return problems;
}

/**
 * @param {unknown} model
 * @param {{line?:boolean,pending?:boolean}} [options] Internal parser modes for uncommitted records.
 * @returns {Problem[]}
 */
export function validateModel(model, options = {}) {
  try {
    if (options?.line !== true) return checkDocument(model, options?.pending === true);
    const issue = checkLine(model);
    if (!issue) return [];
    return [issue.code === 'human-only' ? issue : reservedIn(model) ?? issue];
  } catch {
    return [problem('$')];
  }
}
