import { RequestError } from './api.mjs';
import { composition } from './request.mjs';
import { address, blockFor, displayText, fieldNames, node, webLink, withoutFieldNames } from './content.mjs';

const verdicts = { warning: '주의', error: '오류', info: '참고' };
const protectedTerms = { name: '이름', quote: '인용', term: '용어', fact: '사실' };
const contactLabels = {
  zip: '우편번호', address: '주소', phone: '전화', fax: '팩스', email: '전자우편', site: '누리집',
};

// The server may append a number if a document already has a question with this id.
function contactField(question) {
  const key = /^contact\.(zip|address|phone|fax|email|site|disclosure)(?:\.\d+)?$/.exec(question.id)?.[1];
  if (key === 'disclosure') return question.label === '공개구분' ? key : null;
  return key && contactLabels[key] === question.label ? key : null;
}

function departmentRecipient(question) {
  if (!/^contact\.dept(?:\.\d+)*$/.test(question.id)) return null;
  return /^(?:수신자 \d+ )?(.+) 처리 부서장 직위$/u.exec(question.label)?.[1] ?? null;
}

const departmentHint = '받는 기관의 처리 부서장 직위를 괄호 없이 한 줄로 적으십시오. ‘없음’은 입력할 수 없습니다.';

const rejectionReasons = {
  number: '수치나 금액이 달라집니다.',
  date: '날짜나 시간이 달라집니다.',
  name: '이름이나 기관명이 달라집니다.',
  citation: '인용한 법령이나 문서 번호가 달라집니다.',
  quote: '인용한 문구가 달라집니다.',
  question: '아직 확인하지 않은 내용이 바뀝니다.',
  binding: '요청이나 의무가 달라집니다.',
  'not-judged': '다시 확인하지 못해 원문을 유지했습니다.',
  negation: '긍정과 부정의 뜻이 바뀝니다.',
  certainty: '계획이나 의무 등 원문의 뜻이 달라집니다.',
  scope: '적용 범위나 조건이 달라집니다.',
  fact: '원문의 사실관계가 달라집니다.',
  'new-word': '원문에 없던 단어를 추가해 반영하지 않았습니다.',
  order: '단어의 순서나 사용 횟수가 달라집니다.',
  rule: '어떤 문체 기준에 따른 수정인지 확인할 수 없습니다.',
  place: '수정할 수 없는 부분이나 그대로 두어야 하는 문구가 포함됐습니다.',
  twice: '같은 곳을 두 번 고치는 제안입니다.',
  'too-long': '수정한 문장이 길이 제한을 넘습니다.',
  'no-change': '수정안이 원문과 같습니다.',
  'new-finding': '수정하면 다른 검사 기준에 어긋납니다.',
};

function rejectionReason(item) {
  if (item.reason === 'lost' && typeof item.message === 'string' && item.message) return item.message;
  if (item.reason === 'new-finding' && item.message) {
    const detail = item.message.match(/^\S+ 지적이 생겼습니다\.\s*(.+)$/u)?.[1];
    if (detail) return rejectionReasons[item.reason] + ' ' + explanation(detail).text;
  }
  if (Object.hasOwn(rejectionReasons, item.reason)) return rejectionReasons[item.reason];
  return /[가-힣]/.test(item.message) ? item.message : '수정 내용을 확인할 수 없어 원문을 유지했습니다.';
}

function originalText(at, state, context) {
  const earlier = state.edits?.edited.find(item => item.at === at);
  if (earlier) return earlier.before;
  const place = state.checks?.places?.find(item => item.at === at);
  const known = place?.text || context.model?.blocks.get(at) || state.blocks.get(at);
  if (known) return known;
  // A body cell is addressed by block id and zero-based row and column.
  const cell = /^(.*):(\d+):(\d+)$/.exec(at);
  if (cell) {
    const text = context.model?.tables.get(cell[1])?.rows[cell[2]]?.[cell[3]];
    return text || '표의 ' + (Number(cell[2]) + 1) + '행 ' + (Number(cell[3]) + 1) + '열';
  }
  if (at === 'title') return state.header.title || '제목';
  if (at === 'summary') return '문서요지';
  if (at?.startsWith('value:')) return '서식 입력 내용';
  return '';
}

const reasons = {
  'not-equal': '두 파일의 내용이 다릅니다.',
  'docx-lost-text': 'DOCX에서 빠진 내용이 있습니다.',
  'hwpx-invalid': 'HWPX 파일을 확인하십시오.',
  questions: '확인할 내용이 남아 있습니다.',
  errors: '검사에서 확인한 오류를 고쳐야 합니다.',
};

const logoResults = {
  used: '기관 로고를 넣었습니다.',
  'left-out': '기관 로고를 넣지 않았습니다.',
  damaged: '기관 로고를 넣지 못했습니다. 로고를 다시 등록하십시오.',
  'not-placed': '기관 로고를 넣지 못해 로고 없이 만들었습니다.',
  denied: '다른 사람이 로고를 저장한 폴더나 파일을 열 수 있어 로고 없이 만들었습니다.',
  place: '문서에 로고를 넣을 자리가 없어 로고 없이 만들었습니다.',
};

export function citation(source) {
  if (!source) return '';
  const date = source.effective && '시행 ' + source.effective;
  return [source.name, source.place, date].filter(Boolean).join(' · ');
}

/** @param {Document} document @param {object} source */
export function sourceLink(document, source) {
  const label = citation(source) || '근거 위치를 확인하십시오.';
  // Some guides have a bibliographical reference but no public address.
  const link = webLink(document, label, source?.url);
  if (link) return link;
  return node(document, 'p', label, 'sub');
}

function proposal(suggest) {
  if (suggest == null) return '';
  return suggest === '' ? '제안 · 삭제' : '제안 · ' + suggest;
}

function explanation(message) {
  const reference = /(?:^|\s)다른 기준은 ([^\n]*?)(?:을|를)? 참고(?:하십시오|하세요)?\.?(?=\s|$)/u;
  const match = reference.exec(message);
  if (!match) return { text: message };
  return {
    text: message.replace(reference, '').trim() || '적용 기준을 확인하십시오.',
    supplement: '관련 자료 · ' + match[1],
  };
}

const reviewNotes = {
  checked: '문체를 확인했습니다.',
  partly: '문체를 일부만 확인했습니다.',
  unchecked: '문체를 확인하지 못했습니다.',
};

const reviewReasons = {
  off: '문장 다듬기가 꺼져 있습니다.',
  skipped: '문장 다듬기를 건너뛰었습니다.',
  time: '확인 시간이 지났습니다.',
  engine: '문장 다듬기 도중 오류가 발생했습니다.',
  size: '문서가 길어 일부만 확인할 수 있었습니다.',
  chat: '채팅창에서 문장 다듬기를 요청할 수 있습니다.',
  judge: '고친 문장을 다시 확인하지 못해 원문을 유지했습니다.',
  confirm: '채팅창에서 고친 문장을 확인하고 있습니다.',
};

const segmenter = typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter('ko', { granularity: 'sentence' }) : null;

// Only attribute a whole sentence to deletion when the retained sentences
// match in order. A rewritten sentence is shown with its exact before and after.
function removedSentences(edit) {
  if (!edit.after.trim()) return [edit.before];
  if (!segmenter) return [];
  const split = text => Array.from(segmenter.segment(text), item => item.segment.trim()).filter(Boolean);
  const before = split(edit.before);
  const after = split(edit.after);
  const removed = [];
  let next = 0;
  for (const sentence of before) {
    if (sentence === after[next]) next++;
    else removed.push(sentence);
  }
  return next === after.length ? removed : [];
}

// Keep names in document order, but place the most recently updated notice first.
function groupFindings(findings) {
  const rows = new Map();
  for (const finding of findings) {
    const key = JSON.stringify([finding.group, finding.rule, finding.message]);
    const row = rows.get(key) ?? [];
    row.push(finding);
    rows.delete(key);
    rows.set(key, row);
  }
  return [...rows.values()].reverse();
}

function findingDetail(finding, state, context) {
  const { rule, message, text, severity, source, suggest, group } = finding;
  const at = address(finding);
  const kept = state.edits?.kept.find(item => item.at === at);
  const reason = protectedTerms[kept?.why];
  const title = group === 'help' ? '도움말' : group === 'style' ? '문체' : '';
  const heading = [verdicts[severity] || '참고', title].filter(Boolean).join(' · ');
  const verdict = /^[RS]\d+$/.test(rule) ? heading + ' · ' + rule : heading;
  const names = fieldNames(state, context);
  const info = explanation(withoutFieldNames(message, names));
  const block = withoutFieldNames(blockFor(finding, state, context), names);
  return {
    heading, verdict, message: info.text, supplement: info.supplement, source,
    block: block === withoutFieldNames(message, names) ? info.text : block, query: text || block,
    notes: [proposal(suggest), reason && '유지한 이유 · ' + reason].filter(Boolean),
  };
}

// Match the rule and field, never just a word in the message. The same field
// can also have a separate warning or a confirmation that it was left blank.
function questionFindings(checks, contacts, recipients) {
  const covered = new Set();
  for (const finding of checks?.findings ?? []) {
    if (finding.severity !== 'error') continue;
    const field = finding.where?.field;
    if (finding.rule === 'R043' && field?.startsWith('foot.') && contacts.has(field.slice(5))) {
      covered.add(finding);
    }
    if (finding.rule === 'R032' && field === 'head.to' && recipients.size) {
      const name = finding.text?.trim().replace(/\(\s*\)$/u, '').trim();
      if (!name || recipients.has(name)) covered.add(finding);
    }
  }
  return covered;
}

function reasonText(reason) {
  return (reason.message || (/[가-힣]/.test(reason) ? reason : reasons[reason]) || '검사 기록을 확인하십시오.').trim();
}

// make.mjs puts the fault of the DOCX behind all other reasons. It belongs to its button instead.
function docxFault(result) {
  if (result.urls?.docx) return null;
  const known = result.docxError?.message;
  return (result.reasons ?? []).findLast(reason => reason === known || ['not-equal', 'docx-lost-text'].includes(reason) ||
    /DOCX|두 파일의 내용/.test(reasonText(reason))) ?? known ?? null;
}

function openPoints(checks, result, covered, names) {
  const points = new Set();
  const labels = new Set(Array.from(covered, item => item.message.trim()));
  for (const question of checks?.questions ?? []) {
    const label = question.label.trim();
    const ask = question.ask.trim();
    labels.add(label);
    labels.add(ask);
  }
  const fault = docxFault(result);
  for (const reason of result.reasons ?? []) {
    if (reason === fault) continue;
    if (reason === 'questions' && labels.size) continue;
    const label = reasonText(reason);
    if (label && !labels.has(label)) points.add(explanation(withoutFieldNames(label, names)).text);
  }
  return [...points];
}

function download(button, state, format) {
  const draft = !state.result.final;
  button.textContent = format.toUpperCase() + '로 받기' + (draft ? ' (초안)' : '');
  button.disabled = state.result.rev !== state.rev || !state.result.urls?.[format];
}

/** @param {Document} document @param {Function} inspect @param {Function} manual @param {Function} answer */
export function createPanels(document, inspect, manual, answer) {
  const get = id => document.getElementById(id);
  const make = (tag, label, style) => node(document, tag, label, style);

  function record(detail, style = '', resolve = () => detail) {
    const button = make('button', '', 'record ' + style);
    button.type = 'button';
    button.setAttribute('aria-haspopup', 'dialog');
    button.append(make('strong', detail.heading ?? detail.verdict));
    if (detail.message) button.append(make('span', detail.summary ?? detail.message, 'reason'));
    for (const note of detail.notes ?? []) button.append(make('span', note));
    button.addEventListener('click', () => inspect(resolve()));
    return button;
  }

  function section(id, heading, children) {
    const parent = get(id);
    parent.replaceChildren();
    parent.hidden = !children.length;
    if (!children.length) return;
    if (heading) parent.append(make('h3', heading));
    parent.append(...children);
  }

  let answers = new Map();
  let covered = new Set();
  const unverified = new Set();
  let pending = null;
  let connected = false;

  function enableAnswers() {
    for (const { button, input, none } of answers.values()) {
      button.disabled = !connected || Boolean(pending);
      if (none) none.disabled = button.disabled;
      input.readOnly = input === pending?.input;
    }
  }

  async function applyAnswer(state, question, field, value = field.input.value.trim()) {
    const { input, button, notice } = field;
    if (button.disabled || pending || answers.get(question.id) !== field) return;
    const disclosure = field.contact === 'disclosure';
    const department = field.contact === 'dept';
    if (department && (!value || value === '없음' || /[()（）\r\n\u2028\u2029]/u.test(input.value))) {
      input.setCustomValidity(departmentHint);
      input.reportValidity();
      return;
    }
    if (value === '없음' && disclosure) {
      input.setCustomValidity('공개구분을 입력하십시오. 부분공개와 비공개는 사유 번호도 적으십시오.');
      input.reportValidity();
      return;
    }
    if (!value || value.includes('[[q:')) {
      input.setCustomValidity(value ? '질문 표시를 빼고 입력하십시오.' : '답변을 입력하십시오.');
      input.reportValidity();
      return;
    }
    input.setCustomValidity('');
    pending = field;
    // The next revision may remove this input before the POST proof arrives.
    unverified.add(field);
    enableAnswers();
    notice.textContent = '답변을 문서에 반영하고 있습니다.';
    try {
      await answer(state.id, state.rev, { t: 'answer', id: question.id, value });
      // Only a new checks event can remove the question or replace the downloads.
    } catch (error) {
      if (pending !== field) return;
      pending = null;
      enableAnswers();
      if (department && error?.status === 400) {
        notice.textContent = departmentHint;
      } else if (disclosure && error?.code === 'invalid-answer') {
        notice.textContent = '공개, 부분공개(6), 비공개(1, 6)처럼 입력하십시오. 사유 번호는 1부터 8까지입니다.';
      } else if (error?.status === 404) {
        notice.textContent = '이 화면에서 답변을 보낼 수 없습니다. 채팅창에서 이 질문과 답변을 알려 주십시오.';
      } else {
        notice.textContent = error instanceof RequestError ? error.message : '답변을 보내지 못했습니다. 다시 시도하십시오.';
      }
      input.focus();
    } finally {
      unverified.delete(field);
    }
  }

  function questionForm(state, question, previous, contact) {
    const form = make('form', '', 'answer');
    form.autocomplete = 'off';
    const text = [...new Set([question.label.trim(), question.ask.trim()])].filter(Boolean).join(' · ');
    const label = make('label', text);
    const input = make('input');
    input.type = 'text';
    input.placeholder = '문서에 넣을 답변';
    input.value = previous?.input.value ?? '';
    const button = make('button', '답변 반영', 'btn');
    button.type = 'submit';
    const notice = make('p', '', 'sub');
    notice.setAttribute('role', 'status');
    const field = { id: question.id, rev: state.rev, form, input, button, notice, contact };
    if (contact === 'disclosure') input.placeholder = '예) 공개, 부분공개(6), 비공개(1, 6)';
    label.append(input);
    form.append(label, button);
    if (Object.hasOwn(contactLabels, contact)) {
      const none = make('button', '없음', 'btn');
      none.type = 'button';
      none.setAttribute('aria-label', question.label + ' 없음');
      none.addEventListener('click', () => applyAnswer(state, question, field, '없음'));
      field.none = none;
      form.classList.add('contact');
      form.append(none);
    }
    form.append(notice);
    input.addEventListener('input', () => {
      input.setCustomValidity('');
      notice.textContent = '';
    });
    composition(form, [input], () => applyAnswer(state, question, field));
    return field;
  }

  function openItems(state, context) {
    // Keep the current fields during preview/checks. The commit may arrive before the POST returns.
    if (state.status !== 'done' || (pending && (state.error || state.rev === pending.rev))) return;
    const previousIds = [...answers.keys()];
    const submitted = pending?.id;
    const fields = new Map();
    const items = [];
    const questions = state.checks?.questions ?? [];
    // Derived contacts follow ordinary questions, even when id and label overlap.
    const contacts = new Map();
    for (const question of questions) {
      const key = contactField(question);
      if (key) contacts.set(key, question);
    }
    const recipients = new Set();
    for (const question of questions) {
      const recipient = departmentRecipient(question);
      if (recipient) recipients.add(recipient);
      const key = contactField(question);
      const contact = recipient ? 'dept' : contacts.get(key) === question ? key : null;
      const field = questionForm(state, question, answers.get(question.id), contact);
      fields.set(question.id, field);
      items.push(field.form);
    }
    answers = fields;
    pending = null;
    covered = questionFindings(state.checks, contacts, recipients);
    for (const text of openPoints(state.checks, state.result, covered, fieldNames(state, context))) items.push(make('p', text));
    section('open', '확인할 내용', items);
    if (!submitted) return;
    const following = previousIds.slice(previousIds.indexOf(submitted) + 1).find(id => fields.has(id));
    const next = fields.get(submitted) ?? fields.get(following) ?? fields.values().next().value;
    if (next) {
      next.input.focus();
    } else {
      const summary = get('summary');
      summary.textContent = '답변을 반영했습니다. ' + summary.textContent;
      summary.focus();
    }
  }

  function finished(state, context) {
    const { result } = state;
    get('finished').hidden = !result;
    if (!result) {
      answers.clear();
      covered.clear();
      unverified.clear();
      pending = null;
      get('open').replaceChildren();
      get('human').replaceChildren();
      get('missing').textContent = get('logo-used').textContent = get('font-note').textContent = '';
      get('hwpx').disabled = get('docx').disabled = true;
      return;
    }
    get('complete-mark').toggleAttribute('hidden', !result.final);
    get('outcome').textContent = result.final ? '작성 완료' : '초안';
    get('summary').textContent = result.rev !== state.rev ? '수정한 파일을 준비하고 있습니다.' :
      result.final ? '발송 전에 내용을 확인하십시오.' : '아래에서 확인할 내용을 살펴보십시오.';
    download(get('hwpx'), state, 'hwpx');
    download(get('docx'), state, 'docx');
    const fault = docxFault(result);
    get('missing').textContent = result.urls?.docx ? '' :
      'DOCX를 만들지 못했습니다. ' + (fault ? explanation(reasonText(fault)).text : 'HWPX 초안을 확인하십시오.');
    get('docx-options').hidden = !result.urls?.docx;
    get('logo-used').textContent = logoResults[result.logo?.used ? 'used' : result.logo?.reason] ?? '';
    // The note on fonts concerns the whole document and calls for no action, so it is no finding.
    get('font-note').textContent = state.checks?.findings?.find(finding => finding.rule === 'font-note')?.message ?? '';
    openItems(state, context);
  }

  function humanPlaces(state, context, formId) {
    const places = state.checks?.human ?? [];
    const details = manual(places, context.closing, formId);
    section('human', '사람이 채울 곳', details.map(detail => record(detail)));
  }

  function findingRow(items, state, context) {
    const main = items.find(item => item.severity === 'error') ??
      items.find(item => item.severity === 'warning') ?? items[0];
    const style = main.severity === 'error' ? 'problem' : '';
    const detail = findingDetail(main, state, context);
    if (items.length === 1) return record(detail, style, () => findingDetail(main, state, context));

    // One instruction can apply to several places. Keep each location actionable.
    const group = make('div', '', 'revision finding-group ' + style);
    group.append(make('strong', detail.heading), make('p', detail.message, 'reason'));
    const seen = new Set();
    for (const item of items) {
      const key = JSON.stringify([item.where, item.text, item.suggest]);
      if (seen.has(key)) continue;
      seen.add(key);
      const name = item.text.trim() || '위치 ' + seen.size;
      const button = make('button', name, 'textlink');
      button.type = 'button';
      button.setAttribute('aria-haspopup', 'dialog');
      button.addEventListener('click', () => inspect(findingDetail(item, state, context)));
      const row = make('div');
      row.append(button);
      for (const note of findingDetail(item, state, context).notes) row.append(make('span', ' · ' + note));
      group.append(row);
    }
    return group;
  }

  function findings(state, context) {
    const groups = { rule: [], style: [], help: [] };
    const list = (state.checks?.findings ?? []).filter(finding =>
      !covered.has(finding) && finding.rule !== 'font-note' && (!state.wording || finding.rule !== 'wording-unchecked'));
    const rows = groupFindings(list);
    for (const items of rows) groups[items[0].group]?.push(findingRow(items, state, context));
    const waiting = !state.checks && !state.result;
    get('count').textContent = waiting ? '' : rows.length + '건';
    if (!list.length) {
      const message = waiting ? '검사 결과를 기다리고 있습니다.' :
        covered.size ? '위 질문 외에 다른 지적은 없습니다.' : '받은 지적이 없습니다.';
      groups.rule.push(make('p', message, 'sub'));
    }
    section('findings', '', groups.rule);
    const fixes = (state.checks?.fixes ?? []).map(fix => {
      const item = make('div', '', 'revision');
      const details = make('details', '', 'sub');
      details.append(make('summary', '수정 근거'), make('p', '검사 기준 ' + fix.rule));
      item.append(make('p', '수정 전 · ' + fix.before), make('p', '수정 후 · ' + fix.after));
      const basis = fix.source || list.find(finding => finding.rule === fix.rule)?.source;
      if (basis) details.append(sourceLink(document, basis));
      item.append(details);
      return item;
    });
    section('fixes', '자동 수정', fixes);
    section('style-notes', '남은 문체 지적', groups.style);
    section('help', '도움말', groups.help);
  }

  function wording(status) {
    const items = [];
    if (status) {
      items.push(make('strong', reviewNotes[status.state]));
      const reason = reviewReasons[status.reason] ?? '';
      const count = status.places ? status.places + '곳 중 ' + status.read + '곳 확인' : '';
      const detail = [count, reason].filter(Boolean).join(' · ');
      if (detail) items.push(make('p', detail, 'sub'));
    }
    section('wording', '', items);
  }

  function changes(state) {
    const entries = [];
    const deletions = [];
    for (const edit of state.edits?.edited ?? []) {
      for (const sentence of removedSentences(edit)) {
        deletions.push(make('p', sentence, 'revision'));
      }
      if (!edit.after.trim()) continue;
      const item = make('div', '', 'revision');
      item.append(make('p', '수정 전 · ' + edit.before), make('p', '수정 후 · ' + edit.after));
      entries.push(item);
    }
    section('changes', '고친 문장', entries);
    section('deletions', '삭제한 문장', deletions);
    const others = [];
    for (const kept of state.edits?.kept ?? []) {
      const matched = state.checks?.findings?.some(finding => address(finding) === kept.at);
      if (matched || !protectedTerms[kept.why]) continue;
      const original = state.checks?.places?.find(place => place.at === kept.at)?.text;
      const item = make('div', '', 'revision');
      if (original) item.append(make('p', original));
      item.append(make('p', '유지한 이유 · ' + protectedTerms[kept.why]));
      others.push(item);
    }
    section('kept', '유지한 문장', others);
  }

  function rejections(state, context, reset) {
    const items = state.edits?.rejected ?? [];
    const details = get('rejected');
    if (reset) details.open = false;
    details.hidden = !items.length;
    get('rejected-title').textContent = items.length ? '반영하지 않은 수정안 ' + items.length + '건' : '';
    get('rejected-list').replaceChildren(...items.map(item => {
      const row = make('div', '', 'revision');
      const original = originalText(item.at, state, context);
      if (original) row.append(make('p', '원문 · ' + original));
      row.append(make('p', rejectionReason(item)));
      return row;
    }));
  }

  function metadata(context) {
    const info = context.model;
    const fields = [];
    if (info?.restricted) {
      const privacy = make('details');
      privacy.append(make('summary', '공개할 수 있는 자료만 입력하십시오.'), make('p', get('privacy').textContent.trim(), 'sub'));
      fields.push(privacy);
    }
    if (info?.summary) fields.push(make('p', '문서요지 · ' + info.summary));
    if (info?.keywords.length) fields.push(make('p', '키워드 · ' + info.keywords.join(', ')));
    section('metadata', '문서 정보', fields);
  }

  function typedAnswers() {
    const fields = new Set([...answers.values(), ...unverified]);
    return Array.from(fields, field => field.input.value).filter(Boolean);
  }

  let previous = {};
  function update(state, context) {
    const changed = previous.result !== state.result || previous.checks !== state.checks || previous.rev !== state.rev;
    if (changed) finished(state, context);
    connected = state.connection === 'online' && state.status === 'done' && state.result?.rev === state.rev;
    if (pending && state.error && state.seq !== previous.seq) {
      pending.notice.textContent = displayText(state.error);
      pending.input.focus();
      pending = null;
    }
    enableAnswers();
    const form = state.header.form ?? context.model?.header?.form;
    const formId = form?.id ?? form;
    if (state.result && (changed || previous.frame !== context.frame || previous.closing !== context.closing ||
        previous.formId !== formId)) {
      humanPlaces(state, context, formId);
    }
    if (previous.model !== context.model) metadata(context);
    if (previous.edits !== state.edits || previous.checks !== state.checks || previous.model !== context.model) {
      rejections(state, context, previous.edits !== state.edits);
    }
    if (previous.wording !== state.wording) wording(state.wording);
    if (previous.edits !== state.edits || previous.checks !== state.checks) changes(state);
    if (previous.checks !== state.checks || previous.edits !== state.edits ||
        previous.wording !== state.wording || previous.result !== state.result) {
      findings(state, context);
    }
    previous = {
      checks: state.checks, result: state.result, edits: state.edits, wording: state.wording,
      model: context.model, rev: state.rev, frame: context.frame, closing: context.closing, seq: state.seq, formId,
    };
  }

  return { update, typedAnswers };
}
