import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { administrativeBasis } from './catalogue.mjs';

/** @typedef {{id:string, source:string, ref:string, url:string, effective:string, checkable:string}} Citation */
/** @typedef {{id:string, usable:'yes', institution:string, category:string, form_name:string,
 * document_type:string, legal_basis:string, date:string, date_kind:string, url:string,
 * format:string, sha256:string, originalSha256?:string, size:number, shipping:string, licence:string, first_map:boolean}} FormSource */
/** @typedef {{id:string, usable:'no'}} Excluded */
/** @typedef {{checked:string, rules:Citation[], forms:(FormSource|Excluded)[]}} Research */

export const snapshot = new URL('./sources.ndjson', import.meta.url);

/** @param {string} file @param {number} size @param {string} digest */
function verifyFile(file, size, digest) {
  const original = readFileSync(file);
  const hash = createHash('sha256').update(original).digest('hex');
  if (original.length !== size || hash !== digest) {
    throw new Error('Source size or SHA-256 mismatch: ' + file);
  }
}

/** @param {string} directory */
function verifyPublications(directory) {
  const manifest = readFileSync(join(directory, 'MANIFEST.tsv'), 'utf8');
  const files = new Map();
  for (const row of manifest.trim().split(/\r?\n/)) {
    const [name, size, hash] = row.split('\t');
    files.set(name, { size: Number(size), hash });
  }
  const publications = [
    'mois_2025_handbook.pdf',
    'mois_2025_handbook_errata_20261222.pdf',
    'press_20260512_open_format.pdf',
    'press_20260824_ai_friendly_full.pdf',
    'goe_official_document_writing_2024.pdf',
    'nikl_press_release_guide.pdf',
    'nis_public_ai_security_guidebook_2025.pdf',
  ];
  for (const name of publications) {
    const { size, hash } = files.get(name);
    verifyFile(join(directory, name), size, hash);
  }
}

// These are the research download names. Neither html nor extracted text ships in the skill.
const statutes = {
  290525: 'la', 252189: 'lb', 289825: 'L15', 1106061000: 'A4', 289235: 'L1',
  234495: 'L6', 2100000289288: 'A1', 285635: 'L10', 293527: 'L11',
  285693: 'L18', 290185: 'L19', 283839: 'L22', 282791: 'L21',
};

/** @param {string} directory @param {string} number */
function readStatute(directory, number) {
  const file = statutes[number];
  if (!file) throw new Error('Unknown statutory source: ' + number);
  const path = join(directory, 'work', file);
  const html = readFileSync(path + '.html', 'utf8');
  if (!html.includes(number)) throw new Error('Edition mismatch: ' + file);
  return readFileSync(path + '.txt', 'utf8');
}

/** @param {string} directory @param {Citation[]} rules @param {object[]} forms */
function verifyCitations(directory, rules, forms) {
  const texts = new Map();
  const annexes = { R079: 'F0887', R081: 'F0900' };
  for (const rule of rules) {
    const url = new URL(rule.url);
    if (url.hostname !== 'www.law.go.kr') continue;
    const number = url.searchParams.get('lsiSeq') ?? url.searchParams.get('admRulSeq');
    if (annexes[rule.id]) {
      const form = forms.find(row => row.id === annexes[rule.id]);
      if (!form || form.date !== rule.effective ||
          new URL(form.page_url).searchParams.get('admRulSeq') !== number) {
        throw new Error('Annex mismatch: ' + rule.id);
      }
      continue;
    }
    if (!texts.has(number)) texts.set(number, readStatute(directory, number));
    const text = texts.get(number);
    const date = rule.effective.split('-').map(Number).join('. ') + '.';
    const articles = rule.ref.match(/제\d+조(?:의\d+)?/g);
    if (!text.slice(0, 100).includes('[시행 ' + date + ']') ||
        !articles?.every(article => text.includes('\n' + article + '('))) {
      throw new Error('Article or effective date mismatch: ' + rule.id);
    }
    if (rule.id === 'R001' && !/제21조\(업무관리시스템\).*\n② .*지방교육행정기관/.test(text)) {
      throw new Error('Missing education provision');
    }
  }
  const regulation = texts.get('252189');
  const annexesInText = regulation.split(/\r?\n/).filter(line => line.startsWith('[별지 제'));
  const annexesInData = forms.filter(form => form.usable === 'yes' && form.legal_basis === administrativeBasis);
  if (!regulation.startsWith(administrativeBasis) || annexesInText.length !== annexesInData.length ||
      !annexesInData.every(form => annexesInText.includes(form.form_name))) {
    throw new Error('Administrative annexes differ from the reviewed regulation');
  }
}

// The research edition stays as it was collected. Its errors are corrected here, with the reason.
const corrections = {
  // A rule of the city itself (서울특별시 도로굴착ㆍ복구업무 처리규칙), listed below a district of the same name.
  F0124: { wrong: '서울특별시 서울특별시', institution: '서울특별시', category: 'metro' },
  // Its own regulation writes the name with middle dots (U+00B7).
  F0499: {
    wrong: '여수.순천10.19사건진상규명및희생자명예회복위원회',
    institution: '여수·순천10·19사건진상규명및희생자명예회복위원회', category: 'central',
  },
};

/** @param {FormSource} form */
function issuer({ id, institution, category }) {
  const correction = corrections[id];
  if (!correction) return { institution, category };
  if (institution !== correction.wrong) throw new Error('Outdated correction: ' + id);
  return { institution: correction.institution, category: correction.category };
}

/** @param {string} directory @param {(FormSource|Excluded) & {path:string}} form */
function formMetadata(directory, form) {
  const { id, usable } = form;
  if (usable === 'no') return { id, usable };
  const file = resolve(directory, form.path);
  if (usable !== 'yes' || !file.startsWith(resolve(directory, 'files/forms') + sep)) {
    throw new Error('Unexpected form source: ' + id);
  }
  verifyFile(file, form.size, form.sha256);
  const { institution, category } = issuer(form);
  const { form_name, document_type, legal_basis, date, date_kind,
    url, format, shipping, licence, first_map } = form;
  const published = { sha256: form.sha256, size: form.size };
  const data = new URL('../../skills/ultra-ai-doc-maker/data/', import.meta.url);
  const shipped = new URL('files/' + id + '.' + format, data);
  if (existsSync(shipped)) {
    const bytes = readFileSync(shipped);
    const digest = createHash('sha256').update(bytes).digest('hex');
    const map = JSON.parse(readFileSync(new URL('maps/' + id + '.json', data), 'utf8'));
    if (map.form !== id || map.sha256 !== digest) throw new Error('Map hash mismatch: ' + id);
    if (digest !== form.sha256) {
      published.originalSha256 = form.sha256;
      published.sha256 = digest;
      published.size = bytes.length;
    }
  }
  return { id, usable, institution, category, form_name, document_type, legal_basis,
    date, date_kind, url, format, ...published, shipping, licence, first_map };
}

// Keep only the public metadata needed to rebuild offline. No document excerpts or paths.
/** @param {string} directory */
export function readResearch(directory) {
  const citations = JSON.parse(readFileSync(join(directory, 'rules.json'), 'utf8'));
  const catalogue = JSON.parse(readFileSync(join(directory, 'forms.json'), 'utf8'));
  if (citations.generated !== catalogue.generated || citations.rules.length !== 96 ||
      catalogue.forms.length !== 1199) {
    throw new Error('The research edition has changed');
  }
  verifyPublications(join(directory, 'files/rules'));
  const rules = citations.rules.map(({ id, source, ref, url, effective, checkable }) =>
    ({ id, source, ref, url, effective, checkable }));
  verifyCitations(directory, rules, catalogue.forms);
  const forms = catalogue.forms.map(form => formMetadata(directory, form));
  return { checked: catalogue.generated, rules, forms };
}

/** @param {Research} research */
export function serializeResearch({ checked, rules, forms }) {
  return [{ checked }, ...rules, ...forms].map(row => JSON.stringify(row)).join('\n') + '\n';
}

/** @returns {Research} */
export function readSnapshot() {
  const lines = readFileSync(snapshot, 'utf8').trimEnd().split('\n');
  const [{ checked }, ...rows] = lines.map(line => JSON.parse(line));
  const rules = rows.filter(row => row.id.startsWith('R'));
  const forms = rows.filter(row => row.id.startsWith('F'));
  return { checked, rules, forms };
}
