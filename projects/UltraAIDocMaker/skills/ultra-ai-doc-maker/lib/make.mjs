import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DocError } from './core/types.mjs';
import { cleanText } from './core/text.mjs';
import { humanPlaces, validateModel } from './core/model.mjs';
import { normaliseModel } from './core/normalise.mjs';
import { composeHwpx } from './hwpx/compose.mjs';
import { openHwpx } from './hwpx/package.mjs';
import { readHwpxContent } from './hwpx/content.mjs';
import { checkHwpx } from './hwpx/validate.mjs';
import { loadForm, loadMap } from './forms/catalog.mjs';
import { fillForm } from './forms/fill.mjs';
import { guardForm } from './forms/guard.mjs';
import { checkContent, checkModel, loadRules } from './rules/engine.mjs';
import { institutionKey, lookupInstitution } from './rules/institutions.mjs';
import { applyEdits, checkEdits, editPlaces, parseVerdicts, prosePortions } from './rules/edit.mjs';
import { hwpxToDocx } from './docx/convert.mjs';
import { readDocxContent } from './docx/content.mjs';
import { compareContent } from './docx/parity.mjs';
import { loadLogo } from './logo/store.mjs';
import { proveLogo } from './logo/proof.mjs';
import { canonicalContacts, contactQuestions, includeOmissions, printableLetter } from './server/contact.mjs';

/** @typedef {import('./core/types.mjs').DocModel} DocModel */
/** @typedef {{model:DocModel, given?:string, network?:boolean, allowOtherInstitution?:boolean,
 * env?:NodeJS.ProcessEnv, rules?:object[], answers?:string[], logo?:boolean, embedFonts?:boolean}} Input */
/** @typedef {ReturnType<typeof prosePortions>} Prose */
/** @typedef {{prose?:Prose, read?:number[], judged?:number[], unjudged?:Set<string>,
 * reason?:'chat'|'off'|'skipped'|'engine'|'time'|'judge'|'confirm'}} Pass */
const data = fileURLToPath(new URL('../data/', import.meta.url));
const mismatch = () => new DocError('map-mismatch', '서식과 입력 위치가 맞지 않습니다.');
const logoFault = '등록한 기관 로고를 넣지 못해 로고 없이 만들었습니다. 로고를 다시 등록해 주십시오.';
const placementFault = '로고를 문서에 정확히 넣지 못해 로고 없이 만들었습니다.';
const fault = '도구 오류로 두 파일의 내용을 일치시키지 못했습니다. HWPX 초안만 제공합니다.';

// Only diagnostics assembled from public labels and validated paths may cross the server boundary.
export class InputError extends DocError {
  constructor(code, message, detail) {
    super(code, cleanText(message, 600), detail);
  }
}

export function checkFormInstitution(entry, institution, allowOtherInstitution) {
  if (allowOtherInstitution === true) return;
  const name = typeof institution === 'string' ? institution : institution?.name;
  if (entry.sharedKinds !== undefined) {
    const kind = typeof institution === 'string' ? lookupInstitution(name)?.kind : institution?.kind;
    if (kind && Array.isArray(entry.sharedKinds) && entry.sharedKinds.includes(kind)) return;
    const why = kind ? '해당 기관 유형은 이 서식의 공통 사용 대상에 없습니다.'
      : '기관 종류를 확인할 수 없습니다. doc 줄에 kind를 지정하십시오.';
    throw new InputError('map-mismatch',
      '문서 기관은 ‘' + (cleanText(name, 120) || '미지정') + '’, 서식 제공 기관은 ‘' + cleanText(entry.institution, 120) +
      '’입니다. ' + why + ' 사용을 확인했다면 --allow-other-institution 또는 allowOtherInstitution=true를 지정하십시오.');
  }
  if (entry.kind === 'shared' || !entry.institution || !institutionKey(name) ||
      institutionKey(name) === institutionKey(entry.institution)) return;
  throw new InputError('map-mismatch',
    '문서 기관은 ‘' + cleanText(name, 120) + '’, 서식 기관은 ‘' + cleanText(entry.institution, 120) +
    '’입니다. 다른 기관의 서식을 사용하려면 확인 후 --allow-other-institution 또는 allowOtherInstitution=true를 지정하십시오.');
}

const refusalMessages = {
  'human-only': '사람이 직접 채울 곳입니다.',
  'too-large': '허용 크기를 넘었습니다.',
  'doc-first': '첫 줄에 doc을 보내십시오.',
  'unknown-field': '정의되지 않은 항목입니다.',
  'invalid-json': '빈 줄을 빼고 한 줄에 JSON 객체 하나를 보내십시오.',
  'question-not-found': '해당 질문이 없습니다. 질문 번호를 확인하십시오.',
  'question-marker-missing': '문서에 이 질문의 확인 표시가 없습니다.',
  'ambiguous-id': '삭제할 대상의 target에 question 또는 block을 지정하십시오.',
  'invalid-answer': '답변을 비우거나 새 확인 표시를 넣을 수 없습니다.',
  'invalid-disclosure': '공개, 부분공개(6), 비공개(1, 6) 형식으로 답하십시오. 공개구분은 생략할 수 없습니다.',
  'invalid-department': '처리 부서장의 직위를 괄호 없이 한 줄로 적으십시오. ‘없음’으로 답할 수 없습니다.',
  'kind-conflict': '기관 종류를 한 가지로 지정하십시오.',
};

export function refusedError(refused) {
  const issue = refused.find(item => item.reason === 'human-only')
    ?? refused.find(item => item.reason === 'too-large') ?? refused[0];
  const code = ['human-only', 'too-large'].includes(issue.reason) ? issue.reason : 'model-invalid';
  const where = issue.line + '번째 줄' + (issue.field ? ' ‘' + cleanText(issue.field, 80) + '’ 항목' : '');
  const why = refusalMessages[issue.reason] ?? '입력 형식을 확인하십시오.';
  return new InputError(code, where + '을 반영하지 못했습니다. ' + why, { refused });
}

export function documentRules() {
  const read = name => JSON.parse(readFileSync(join(data, name), 'utf8'));
  return loadRules(read('rules.json'), read('style.json'));
}

export function validFormId(id) {
  return typeof id === 'string' && /^(F\d{4}|own-[a-f0-9]{12})$/.test(id);
}

export async function readMap(id, env = process.env) {
  if (!validFormId(id)) throw new DocError('form-unknown', '서식 번호를 확인하십시오.');
  const map = await loadMap(id, env);
  if (!map) throw new DocError('map-missing', '서식에 입력할 위치를 먼저 확인하십시오.');
  if (map.form !== id) throw mismatch();
  return map;
}

// Moving or removing a child makes xmldom reindex every sibling. Copy the
// retained nodes once, even when both title and form properties change.
function replaceProperties(metadata, title, fields) {
  const copy = metadata.cloneNode(false);
  const names = new Set(fields ? ['description', 'summary', 'keyword', 'keywords'] : []);
  if (title !== null) {
    names.add('title');
    const name = metadata.prefix ? metadata.prefix + ':title' : 'title';
    const property = metadata.ownerDocument.createElementNS(metadata.namespaceURI, name);
    property.textContent = title;
    copy.appendChild(property);
  }
  let removed = false;
  for (let node = metadata.firstChild; node; node = node.nextSibling) {
    if (node.nodeType === 1) {
      const name = node.getAttribute('name') || node.localName;
      if (names.has(name.toLowerCase())) {
        removed = true;
        continue;
      }
    }
    copy.appendChild(node.cloneNode(true));
  }
  if (!removed && title === null && !fields?.length) return false;
  for (const field of fields ?? []) copy.appendChild(field);
  metadata.parentNode.replaceChild(copy, metadata);
  return true;
}

/** Unanswered fields stay empty until a correction supplies their values. */
function formProperties(document, { summary, keywords }) {
  const root = document.documentElement;
  const name = root.prefix ? root.prefix + ':meta' : 'meta';
  const known = text => !text.includes('[[q:');
  const fields = [];
  function add(key, value) {
    if (!value) return;
    const field = document.createElementNS(root.namespaceURI, name);
    field.setAttribute('name', key);
    field.setAttribute('content', 'text');
    field.textContent = value;
    fields.push(field);
  }
  add('description', known(summary) ? summary : '');
  add('keyword', keywords.filter(known).join(', '));
  return fields;
}

function updateManifest(pkg, meta, title) {
  const file = 'Contents/content.hpf';
  const supplied = meta && (meta.summary || meta.keywords.length);
  if (!pkg.names().includes(file)) {
    if (!supplied) return false;
    throw new DocError('hwpx-invalid', '서식에 문서 속성을 기록할 수 없습니다.');
  }
  const document = pkg.xml(file);
  let metadata = document.getElementsByTagNameNS('*', 'metadata')[0];
  if (!metadata) {
    if (!supplied) return false;
    const root = document.documentElement;
    const name = root.prefix ? root.prefix + ':metadata' : 'metadata';
    metadata = document.createElementNS(root.namespaceURI, name);
    root.insertBefore(metadata, root.firstChild);
  }
  const fields = meta ? formProperties(document, meta) : null;
  if (!replaceProperties(metadata, title, fields)) return false;
  pkg.setXml(file, document);
  return true;
}

async function fill(model, input) {
  const { id, values } = model.form;
  if (!validFormId(id)) throw new DocError('form-unknown', '서식 번호를 확인하십시오.');
  const source = await loadForm({ id, network: input.network === true, env: input.env });
  checkFormInstitution(source.entry, model.institution, input.allowOtherInstitution);
  const map = await readMap(id, input.env);
  const { content: before } = await readHwpxContent(source.hwpx);
  let filled;
  try {
    filled = await fillForm({ hwpx: source.hwpx, map, values, body: model.body });
  } catch (error) {
    if (error.code !== 'model-invalid') throw error;
    const fields = new Map(map.fields.map(field => [field.key, field]));
    const missing = Object.keys(values).find(key => !fields.has(key));
    if (missing) throw new InputError('model-invalid', '서식에 ‘' + cleanText(missing, 80) + '’ 항목이 없습니다.');
    if (model.body.length && !map.fields.some(field => field.kind === 'body')) {
      throw new InputError('model-invalid', '이 서식에는 본문(body)을 넣을 자리가 없습니다.');
    }
    const keys = Object.keys(values);
    if (keys.length === 1) {
      const field = fields.get(keys[0]);
      throw new InputError('model-invalid', '서식의 ‘' + field.label + '’(' + field.key + ') 항목을 확인하십시오.');
    }
    throw error;
  }
  const bytes = await outputProperties(filled.bytes, model, model);
  const { content: after } = await readHwpxContent(bytes);
  if (!guardForm({ before, after, changes: filled.changes }).ok) {
    throw new DocError('form-damaged', '서식의 인쇄 문구나 표가 바뀌어 파일을 만들지 않았습니다.');
  }
  return { ...filled, bytes, map };
}

/** Shared prefix for a preview and a completed version. @param {Input} input */
function prepare(input) {
  const problems = validateModel(input.model);
  if (problems.length) {
    const problem = problems.find(p => p.code === 'human-only') ?? problems[0];
    const code = ['human-only', 'too-large'].includes(problem.code) ? problem.code : 'model-invalid';
    const path = cleanText(problem.path, 150) || '$';
    const match = /^(body|questions)\[(\d+)\]/.exec(path);
    const id = match && input.model[match[1]]?.[match[2]]?.id;
    const item = id ? ' (‘' + cleanText(id, 80) + '’)' : '';
    throw new InputError(code, path + item + ' 항목을 확인하십시오. ' + problem.message, problems);
  }
  const rules = input.rules ?? documentRules();
  const { institution } = input.model;
  const match = institution.kind === null && institution.id === null && institution.name
    ? lookupInstitution(institution.name) : null;
  const model = match ? { ...input.model, institution: match } : input.model;
  return { ...normaliseModel(canonicalContacts(model), rules), rules };
}

/** @param {Input} input */
export async function prepareEdits(input) {
  const { model, rules, fixes, issues = [] } = prepare(input);
  const map = model.form ? await readMap(model.form.id, input.env) : null;
  const findings = withIssues(await checkModel(model, { rules, map, given: input.given }), issues, model);
  const places = editPlaces(model, findings, { map });
  const prose = prosePortions(model, findings, { map, rules, answers: input.answers ?? [], given: input.given });
  return { model, rules, map, prose, result: { places, fixes } };
}

export function portionOf(version, number = '1') {
  return /^[1-8]$/.test(number) ? version.prose.portions[Number(number) - 1] : undefined;
}

/** The visible document retains its question, but a filename or property never needs the marker. */
export function documentTitle(title) {
  if (!title.includes('[[q:')) return title;
  return title.replace(/\[\[q:[^\s[\]]+\]\]/gu, '').replace(/\s+/gu, ' ').trim();
}

// Only the generated official letter has these two fixed footer rows. Leave
// every user-authored cell and the table geometry alone.
function omitLabels(document, omitted) {
  const nodes = (parent, name) => Array.from(parent.getElementsByTagNameNS('*', name));
  const footer = nodes(document, 'tbl').at(-1);
  if (!footer || footer.getAttribute('colCnt') !== '48') return;
  const rows = nodes(footer, 'tr');
  if (rows.length < 3) return;
  const address = nodes(rows.at(-3), 'tc');
  const contact = nodes(rows.at(-2), 'tc');
  function label(cell, expected, replacement = '') {
    if (!cell) return;
    const text = nodes(cell, 't');
    if (text.length === 1 && text[0].textContent === expected) text[0].textContent = replacement;
  }
  if (omitted.has('zip')) label(address[0], '우');
  if (omitted.has('site') || (omitted.has('zip') && omitted.has('address'))) label(address[3], '/');
  if (omitted.has('phone')) label(contact[0], '전화');
  if (omitted.has('fax')) label(contact[2], '팩스');
  const neither = omitted.has('phone') && omitted.has('fax');
  if (omitted.has('email') || neither) label(contact[4], '/');
  if (omitted.has('email') && neither) label(contact[6], '/');
}

async function outputProperties(bytes, model, printable) {
  const clean = documentTitle(model.title);
  const title = clean === model.title ? null : clean;
  const meta = model.form ? model.meta : null;
  const omitted = new Set(Object.keys(model.foot).filter(key => model.foot[key] !== printable.foot[key]));
  if (!meta && title === null && !omitted.size) return bytes;
  const pkg = await openHwpx(bytes);
  const changed = (meta || title !== null) && updateManifest(pkg, meta, title);
  if (omitted.size) {
    const file = 'Contents/section0.xml';
    const section = pkg.xml(file);
    omitLabels(section, omitted);
    pkg.setXml(file, section);
  }
  return changed || omitted.size ? pkg.save() : bytes;
}

/** Find the registered mark. A stored file that cannot be used is no error of the document.
 * @param {DocModel} model @param {Input} input */
async function markFor(model, input) {
  const institution = model.institution.name;
  if (!['letter', 'internal'].includes(model.type)) return unmarked(institution, 'type');
  if (input.logo === false) return unmarked(institution, 'left-out');
  try {
    const picture = institution ? await loadLogo(institution, input.env ?? process.env) : null;
    if (picture) return { picture, logo: { used: true, institution, reason: null } };
  } catch (error) {
    if (error.code === 'denied') return { ...unmarked(institution, 'denied'), refusal: error.message };
    return unmarked(institution, error.code === 'bad-file' ? 'damaged' : 'not-placed');
  }
  return unmarked(institution, 'none');
}

function unmarked(institution, reason) {
  return { picture: null, logo: { used: false, institution, reason } };
}

/** @param {Input} input */
export async function makePreview(input) {
  const prepared = prepare(input);
  const mark = await markFor(prepared.model, input);
  if (!mark.picture) return preview(prepared, input, mark);
  try {
    return await preview(prepared, input, mark);
  } catch {
    // If the document itself is at fault, the same error comes back from here.
    return preview(prepared, input, unmarked(mark.logo.institution, 'not-placed'));
  }
}

async function preview({ model, rules, fixes, issues = [] }, input, { picture, logo, refusal }) {
  const printable = printableLetter(model);
  const built = model.form ? await fill(model, input)
    : await (picture ? composeHwpx(printable, { logo: picture }) : composeHwpx(printable));
  // The place in the head may be missing or taken. The composer then warns and leaves the mark out.
  if (picture && !built.logo) ({ picture, logo } = unmarked(logo.institution, 'place'));
  const hwpx = model.form ? built.bytes : await outputProperties(built.bytes, model, printable);
  if (!(await checkHwpx(hwpx)).ok) {
    throw new DocError('hwpx-invalid', 'HWPX 구조를 확인하지 못했습니다. 파일을 만들지 않았습니다.');
  }
  const reading = await readHwpxContent(hwpx);
  const { map = null, open = [], findings = [], warnings = [] } = built;
  const pages = model.form ? built.pages : null;
  return {
    model, rules, fixes, issues, map, hwpx, reading, content: reading.content, open, findings, warnings, pages, picture, logo, refusal,
  };
}

/** Only HWPX bytes enter the converter. Unread objects cannot prove equality.
 * The readers do not compare pictures, so a mark needs a proof of its own. */
export async function convertChecked(hwpx, reading, picture = null, embedFonts = false) {
  try {
    const { bytes, lost } = await hwpxToDocx(hwpx, { embedFonts });
    const other = await readDocxContent(bytes);
    if (lost.some(item => item.text) || reading.unread.length || other.unread.length) {
      return { docx: null, lost, equal: false, code: 'docx-lost-text' };
    }
    if (!compareContent(reading, other).equal || (picture && !(await proveLogo(hwpx, bytes, picture)).equal)) {
      return { docx: null, lost, equal: false, code: 'not-equal' };
    }
    return { docx: bytes, lost, equal: true };
  } catch (error) {
    if (['not-set-up', 'denied', 'EPERM', 'EACCES'].includes(error.code)) throw error;
    if (error instanceof DocError && error.code === 'bad-file') {
      return { docx: null, lost: [], equal: false, code: error.code, message: cleanText(error.message) };
    }
    if (error.code === 'too-large') {
      const message = error instanceof DocError ? cleanText(error.message) : 'DOCX 변환 한도를 넘었습니다.';
      return { docx: null, lost: [], equal: false, code: error.code, message };
    }
    return { docx: null, lost: [], equal: false, code: error.code === 'docx-lost-text' ? error.code : 'not-equal' };
  }
}

function warning(rule, message) {
  return { rule, group: 'help', severity: 'warning', where: {}, text: '', message, suggest: null, source: null };
}

function unique(items) {
  return [...new Map(items.map(item => [JSON.stringify(item), item])).values()];
}

// The normaliser uses array indexes, whereas checkModel addresses text blocks by id.
function withIssues(findings, issues, model) {
  if (!issues.length) return findings;
  const blocks = new Map(model.body.map((block, i) => [block.id, 'body.' + i + '.text']));
  const fields = Object.keys(model.form?.values ?? {});
  function key({ rule, where }) {
    const path = where.field ?? where.path ?? blocks.get(where.block) ?? '';
    const place = path.replace(/^form\.values\[(\d+)\]/, (_, i) => 'form.values.' + fields[i])
      .replace(/\[(\d+)\]/g, '.$1');
    return JSON.stringify([rule, place]);
  }
  const severity = { error: 3, warning: 2, info: 1 };
  // Other checks can have separate matches in one block, e.g. two unsupported facts.
  const merging = new Set(issues.map(key));
  const positions = new Map();
  const combined = [];
  for (const item of [...findings, ...issues]) {
    const id = key(item);
    const position = positions.get(id);
    if (position === undefined) {
      if (merging.has(id)) positions.set(id, combined.length);
      combined.push(item);
      continue;
    }
    const previous = combined[position];
    const priority = severity[item.severity] - severity[previous.severity];
    if (priority < 0 || (priority === 0 && item.rule !== 'institution-kind')) continue;
    // Keep the checker's block address and masked excerpt when the normaliser has only a path.
    combined[position] = item.text || !previous.text ? item : {
      ...item, where: previous.where, text: previous.text, source: item.source ?? previous.source,
    };
  }
  return combined;
}

/** Count original places even when an edit removes a whole paragraph.
 * @param {Prose} prose @param {object[]} findings @param {Pass} pass */
export function wordingFor(prose, findings, pass = {}) {
  const { places, portions } = pass.prose ?? prose;
  const judged = new Set(pass.judged);
  const completed = new Set(pass.read);
  let read = 0;
  for (const part of portions) {
    if (!completed.has(part.portion)) continue;
    if (judged.has(part.portion)) read += part.places.length;
    else if (pass.unjudged?.size) {
      // A missing verdict affects only the original place that needed it.
      for (const place of part.places) if (!pass.unjudged.has(place.at)) read++;
    }
  }
  if (pass.read && read === places) return { state: 'checked', reason: null, read, places };
  const state = read ? 'partly' : 'unchecked';
  const capped = pass.read && portions.every(p => completed.has(p.portion) && judged.has(p.portion)) && read < places;
  const reason = capped ? 'size' : pass.reason ?? 'chat';
  findings.push(warning('wording-unchecked', read ? '문체를 일부만 확인했습니다.' : '문체를 확인하지 못했습니다.'));
  return { state, reason, read, places };
}

/** A mark must not cost the user the second file. Try once without it. @param {Input} input */
async function makePair(input) {
  const marked = await makePreview(input);
  const converted = await convertChecked(marked.hwpx, marked.reading, marked.picture, input.embedFonts);
  if (converted.docx || !marked.picture) return { preview: marked, converted };
  const plain = await makePreview({ ...input, logo: false });
  const other = await convertChecked(plain.hwpx, plain.reading, null, input.embedFonts);
  if (!other.docx) return { preview: marked, converted: other.code === 'bad-file' ? other : converted };
  return { preview: { ...plain, logo: { ...plain.logo, reason: 'not-placed' } }, converted: other };
}

/** @param {Input} input @param {Pass} [pass] */
export async function buildVersion(input, pass) {
  const { preview, converted } = await makePair(input);
  if (converted.code === 'bad-file') throw new InputError('bad-file', converted.message);
  const { model, rules, fixes, map, hwpx, content, reading, open, pages, logo } = preview;
  const findings = withIssues(unique([
    ...preview.findings,
    ...await checkModel(model, { rules, map, given: input.given }),
    ...await checkContent(reading, { rules, model, map, given: input.given }),
  ]), preview.issues, model);
  includeOmissions(model, rules, findings);
  const places = editPlaces(model, findings, { map });
  const prose = prosePortions(model, findings, { map, rules, answers: input.answers ?? [], given: input.given });
  const wording = wordingFor(prose, findings, pass);
  const { docx, lost, code, message } = converted;
  if (logo.reason === 'damaged') findings.push(warning('logo', logoFault));
  if (logo.reason === 'not-placed') findings.push(warning('logo', placementFault));
  if (logo.reason === 'denied') findings.push(warning('logo', preview.refusal + ' 기관 로고 없이 만들었습니다.'));
  for (const message of preview.warnings) findings.push(warning('hwpx', message));
  for (const item of lost.filter(item => !item.text)) {
    findings.push(warning('docx', 'DOCX에서 일부 모양이 달라졌습니다. ' + item.what + ' ' + item.count + '건'));
  }
  const reasons = [...new Set([
    ...model.questions.map(q => q.label),
    ...open.map(key => map.fields.find(field => field.key === key)?.label ?? key),
    ...(pages && !pages.ok ? pages.reasons : []),
    ...findings.filter(f => f.severity === 'error').map(f => f.message),
    ...(!docx ? [message ?? fault] : []),
  ])];
  const human = humanPlaces(model, map);
  const questions = [...model.questions, ...contactQuestions(model, findings)];
  const result = {
    hwpx, docx, content, findings, places, wording, fixes, human, questions, logo,
    final: reasons.length === 0 && (!pages || pages.ok), reasons,
  };
  if (code === 'too-large') result.docxError = { code, message };
  // Only the in-memory revision needs the digest for an alternate font export.
  return {
    result, model, rules, map, prose, code, edited: [], kept: [], rejected: [],
    embedFonts: input.embedFonts === true, markDigest: preview.picture?.sha256,
  };
}

/** Change only the DOCX font choice. Never reload a mark or rebuild the model at download time. */
export async function exportDocx(version, embedFonts) {
  const { hwpx, docx, logo } = version.result;
  if (!docx || embedFonts === undefined || embedFonts === version.embedFonts) return docx;
  const reading = await readHwpxContent(hwpx);
  const picture = logo.used ? { sha256: version.markDigest } : null;
  const converted = await convertChecked(hwpx, reading, picture, embedFonts);
  if (!converted.docx) throw new InputError(converted.code, converted.message ?? fault);
  return converted.docx;
}

/** Only conversion diagnostics assembled by this pipeline can be forwarded. */
export function conversionErrorInfo(error) {
  if (error instanceof InputError && error.code === 'bad-file') return { code: error.code, message: error.message };
}

/** @param {Input} input */
export async function makeDocument(input) {
  return (await buildVersion(input)).result;
}

/** Run the first gate on the same original model for one portion or for all of them. */
export function inspectEdits(version, ndjson, portions = version.prose.portions, given) {
  const { model, rules, map } = version;
  return checkEdits(model, ndjson, { rules, map, portions, given });
}

/** A valid closing line proves which set of pairs was reviewed, not the verdict on any pair. */
export function reviewsClosed(reviews, verdicts = '') {
  return reviewVerdicts(reviews, verdicts) !== null;
}

/** Check the closing lines against the original reviews using the rules' parser. */
export function reviewVerdicts(reviews, verdicts) {
  const { keys, verdicts: decisions } = parseVerdicts(verdicts);
  if (keys.length !== reviews.length) return null;

  // P5 supplies valid keys in closing order, but omits the portion and pair count.
  const pending = new Map(reviews.map(review => [review.portion, review]));
  let index = 0;
  for (const line of verdicts.split('\n')) {
    if (!line.includes('"done"') && !line.includes('\\u')) continue;
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    if (row?.t !== 'done') continue;
    const review = pending.get(row.portion);
    if (!review || review.pairs.length !== row.pairs || review.key !== keys[index]) return null;
    index++;
    pending.delete(row.portion);
  }
  return pending.size === 0 ? decisions : null;
}

// Replace only the returned key. Reserializing the whole line would conceal
// duplicate fields from parseVerdicts, including escaped spellings of a name.
function bindJudgeKey(line, done, key) {
  const member = '"key":' + JSON.stringify(key);
  if (!Object.hasOwn(done, 'key')) return line.trimEnd().slice(0, -1) + ',' + member + '}';
  const scalar = /("(?:[^"\\]|\\.)*")\s*:\s*(?:"(?:[^"\\]|\\.)*"|[-+.\w]+)/gu;
  return line.replace(scalar, (field, name) => JSON.parse(name) === 'key' ? member : field);
}

/** Only a direct engine call has a server-owned group. Chat confirmations never enter here. */
export function judgeVerdicts(group, text) {
  const lines = text.split('\n').filter(line => line.trim());
  if (lines.length !== group.pairs.length + 1) return null;
  const last = lines.pop();
  let done;
  try {
    done = JSON.parse(last);
  } catch {
    return null;
  }
  if (done?.t !== 'done') return null;
  lines.push(bindJudgeKey(last, done, group.key));
  const decisions = reviewVerdicts([group], lines.join('\n'));
  if (!decisions || decisions.length !== group.pairs.length) return null;
  const expected = new Set(group.pairs.map(item => item.pair));
  return decisions.every(item => expected.delete(item.pair)) ? decisions : null;
}

export function confirmationNeeded({ reviews, rejected }, id, withGiven = false) {
  const source = withGiven ? ' --given <원문 파일>' : '';
  const command = id ? 'push --doc ' + id + ' --confirm <판정파일>'
    : 'build <문서> --out <폴더>' + source + ' --edit <교정파일> --confirm <판정파일>';
  const message = '원문과 수정안을 비교하십시오. 각 쌍의 판정과 부분별 키를 담은 done 줄을 ' + command + '로 보내십시오.';
  return new InputError('confirm-needed', message, { reviews, rejected });
}

/** Both chat commands and the automatic pass apply only the decisions returned by P5. */
export async function editVersion(version, checked, options, verdicts = '', reason = 'chat') {
  const { rules, map, result, prose } = version;
  if (reason === 'chat' && checked.reviews.length && !reviewsClosed(checked.reviews, verdicts)) {
    throw confirmationNeeded(checked, null, options.given !== undefined);
  }
  const changes = applyEdits(structuredClone(version.model), checked, verdicts, { rules, map, given: options.given });
  const { read, judged } = changes;
  const unjudged = new Set(changes.rejected.filter(item => item.reason === 'not-judged').map(item => item.at));
  if (checked.reviews.some(item => !judged.includes(item.portion))) reason = 'judge';
  const next = await buildVersion({ ...options, model: changes.model, rules }, { prose, read, judged, unjudged, reason });
  next.result.fixes = [...result.fixes, ...next.result.fixes];
  return { ...next, edited: changes.edited, kept: changes.kept, rejected: changes.rejected };
}

export function checksOf(version) {
  const { findings, places, wording, fixes, human, questions, logo } = version.result;
  return { findings, places, wording, fixes, human, questions, logo, ...docxIssue(version.result) };
}

/** Include a conversion limit only on the affected draft. */
export function docxIssue(result) {
  return result?.docxError ? { docxError: result.docxError } : {};
}

export function editsOf({ edited, kept, rejected, result }) {
  return { edited, kept, rejected, wording: result.wording };
}
