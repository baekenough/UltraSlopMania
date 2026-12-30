import { checkModel } from '../rules/engine.mjs';
import { lookupInstitution } from '../rules/institutions.mjs';
import { redact } from '../rules/privacy.mjs';
import { cleanText } from '../core/text.mjs';

const labels = {
  zip: '우편번호', address: '주소', phone: '전화', fax: '팩스', email: '전자우편', site: '누리집', disclosure: '공개구분',
};
const kinds = new Set(['central', 'local', 'education', 'military']);
const requiredLetter = model => model.type === 'letter' && kinds.has(model.institution.kind);
const fields = Object.keys(labels);
const departmentAsk = "받는 기관에서 이 일을 처리할 부서장의 직위를 적으십시오(예: 안전총괄과장). 모르면 업무 이름을 넣어 '교통안전업무담당과장'처럼 적을 수 있습니다.";

export function isDepartmentQuestion({ id, ask }) {
  return /^contact\.dept(?:\.\d+)?$/.test(id) && ask === departmentAsk;
}

function receiverName(value) {
  return value.trim().replace(/\(\s*\)$/u, '').trimEnd();
}

// R032 reports masked text rather than an array index. Count all addressees
// so answering an earlier one cannot move a later answer to a different slot.
function departments(model, findings, used) {
  const reported = new Set(findings.filter(f => f.rule === 'R032' && f.severity === 'error' &&
    f.where.field === 'head.to').map(f => f.text));
  const result = new Map();
  if (!reported.size) return result;
  const { to } = model.head;
  let spare = to.length + 1;
  for (const [i, value] of to.entries()) {
    const masked = redact(value);
    if (!reported.has(masked)) continue;
    let id = i ? 'contact.dept.' + (i + 1) : 'contact.dept';
    while (used.has(id)) id = 'contact.dept.' + spare++;
    const prefix = to.length > 1 ? '수신자 ' + (i + 1) + ' ' : '';
    const label = prefix + cleanText(receiverName(masked), 80) + ' 처리 부서장 직위';
    result.set(id, { index: i, question: { id, label, ask: departmentAsk } });
  }
  return result;
}

function applyDepartment(builder, model, row, findings, used) {
  const target = departments(model, findings, used).get(row.id);
  if (!target) return;
  const value = row.value.trim();
  if (!value || value === '없음' || /[\p{Ps}\p{Pe}\p{Cc}\p{Cf}\p{Zl}\p{Zp}<>＜＞]/u.test(row.value)) {
    return { type: 'refused', reason: 'invalid-department', field: 'head.to' };
  }
  const to = [...model.head.to];
  let name = receiverName(to[target.index]);
  // R032 also flags a title separated by a space instead of parentheses.
  if (name.endsWith(' ' + value)) name = name.slice(0, -value.length).trimEnd();
  to[target.index] = name + '(' + value + ')';
  return builder.push(JSON.stringify({ t: 'head', to }));
}

export function isContactQuestion({ id, label }) {
  const [, key] = /^contact\.([a-z]+)(?:\.\d+)?$/.exec(id) ?? [];
  return Object.hasOwn(labels, key) && label === labels[key];
}

export function canonicalContacts(model) {
  if (!requiredLetter(model)) return model;
  const foot = { ...model.foot };
  for (const key of fields) {
    if (key === 'disclosure') continue;
    const value = foot[key].trim();
    if (!value || value === '없음') foot[key] = value;
  }
  return { ...model, foot };
}

/** Existing author questions remain in the model. Derived questions need no body marker. */
export function contactQuestions(model, findings, reserved) {
  if (!requiredLetter(model)) return [];
  const missing = new Set(findings.filter(f => f.rule === 'R043' && f.severity === 'error').map(f => f.where.field));
  const used = reserved ?? new Set(model.questions.map(q => q.id));
  const result = Array.from(departments(model, findings, used).values(), item => item.question);
  for (const key of fields) {
    if (!missing.has('foot.' + key)) continue;
    const base = 'contact.' + key;
    let id = base;
    for (let n = 2; used.has(id); n++) id = base + '.' + n;
    const label = labels[key];
    const ask = key === 'disclosure' ? '공개, 부분공개(6), 비공개(1, 6) 형식으로 입력하십시오.'
      : '기관의 ' + label + ' 항목을 입력하십시오. 해당 사항이 없으면 ‘없음’으로 답하십시오.';
    result.push({ id, label, ask });
  }
  return result;
}

function disclosure(value) {
  if (value === '공개') return { level: 'public', reasons: [] };
  const match = /^(부분공개|비공개)\s*\(\s*([1-8](?:\s*[,·]\s*[1-8]){0,7})\s*\)$/u.exec(value);
  if (!match) return null;
  const reasons = match[2].split(/[,·]/u).map(Number);
  if (new Set(reasons).size !== reasons.length) return null;
  return { level: match[1] === '부분공개' ? 'partial' : 'closed', reasons };
}

// P1 has already checked the line and found no question with this id.
// Recheck the live field, including earlier changes of institution in this batch.
export function applyContact(builder, row, rules, reserved) {
  const key = row.id.split('.')[1];
  if (key !== 'dept' && !Object.hasOwn(labels, key)) return;
  const model = builder.model();
  if (model.type !== 'letter') return;
  if (model.institution.kind === null && model.institution.id === null) {
    model.institution = lookupInstitution(model.institution.name) ?? model.institution;
  }
  if (!requiredLetter(model)) return;
  const rule = key === 'dept' ? 'R032' : 'R043';
  const findings = checkModel(canonicalContacts(model), { rules: rules.filter(r => r.id === rule) });
  if (key === 'dept') return applyDepartment(builder, model, row, findings, reserved);
  if (!contactQuestions(model, findings, reserved).some(q => q.id === row.id)) return;
  let value = row.value.trim();
  // Accept the former label only on an explicit fax answer, never in body text.
  if (key === 'fax') value = value.replace(/^(?:팩스|전송)(?:\s*번호)?(?:\s*[:：]\s*|\s+)(?=없음$|[+\d(])/u, '');
  const field = key === 'disclosure' ? disclosure(value) : value;
  if (!field) return { type: 'refused', reason: 'invalid-disclosure', field: 'disclosure' };
  return builder.push(JSON.stringify({ t: 'foot', [key]: field }));
}

/** Only the rendering copy loses the explicit absence. Keep evidence for R043 and later edits. */
export function printableLetter(model) {
  if (!requiredLetter(model)) return model;
  const foot = { ...model.foot };
  for (const key of fields) {
    if (key !== 'disclosure' && foot[key].trim() === '없음') foot[key] = '';
  }
  return { ...model, foot };
}

// R043 may already report an explicit omission. For fields absent only from
// the printed copy, keep the rule's actual scope, location and source.
export function includeOmissions(model, rules, findings) {
  if (!requiredLetter(model)) return;
  const reported = new Set(findings.filter(f => f.rule === 'R043').map(f => f.where.field));
  const absent = fields.filter(key => model.foot[key] === '없음' && !reported.has('foot.' + key));
  if (!absent.length) return;
  const printed = checkModel(printableLetter(model), { rules: rules.filter(rule => rule.id === 'R043') });
  for (const key of absent) {
    const hit = printed.find(f => f.rule === 'R043' && f.where.field === 'foot.' + key);
    if (!hit) continue;
    findings.push({ ...hit, severity: 'info', message: labels[key] + ' 항목은 없다고 확인해 생략했습니다.' });
  }
}
