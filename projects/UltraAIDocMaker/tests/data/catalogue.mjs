import { createHash } from 'node:crypto';
import { administrative } from './rules.mjs';

/** @typedef {import('./source.mjs').FormSource} FormSource */
/** @typedef {{id:string, scope:string[], institutions:string[], params:Record<string, any>}} ScopedRule */

const kinds = {
  basic: 'local',
  metro: 'local',
  central: 'central',
  constitutional_court: 'constitutional',
  court: 'court',
  education: 'education',
  election: 'election',
  military: 'military',
  public_corp: 'public',
  shared: 'shared',
};

// The issuing ministry is still the source. Only this exact regulation shares R001's scope.
export const administrativeBasis = '행정업무의 운영 및 혁신에 관한 규정 시행규칙';

/** @param {FormSource} form */
function sharing(form) {
  if (form.category !== 'central' || form.institution !== '행정안전부' ||
      form.legal_basis !== administrativeBasis || form.shipping !== 'SHIP') return {};
  return { sharedKinds: [...administrative] };
}

/** @param {FormSource} form */
function licenceOf(form) {
  if (form.shipping === 'SHIP' && form.licence.startsWith('저작권법 제7조:')) {
    return { id: 'copyright-act-7', ship: true };
  }
  if (form.shipping === 'LINK') {
    if (form.licence.startsWith('공공누리 제4유형:')) return { id: 'kogl-4', ship: false };
    if (form.licence.startsWith('표시 없음:')) return { id: 'unknown', ship: false };
  }
  throw new Error('Unreviewed licence: ' + form.id);
}

/** @param {FormSource} form @param {string} checked */
function entry(form, checked) {
  const { id, institution, category, format, url, sha256 } = form;
  const kind = kinds[category];
  const licence = licenceOf(form);
  if (!kind || (kind === 'public' && licence.ship)) {
    throw new Error('Invalid institution or shipping policy: ' + id);
  }
  // The runtime resolves maps against installed files, independently of this index.
  const status = licence.ship ? (id === 'F0619' ? 'built' : 'listed') : 'link';
  return {
    id, institution, kind, ...sharing(form), name: form.form_name, type: form.document_type,
    basis: form.legal_basis, effective: form.date, url, format, sha256,
    ...(form.originalSha256 ? { originalSha256: form.originalSha256 } : {}),
    bytes: form.size, licence, status,
    checked,
  };
}

/** @param {import('./source.mjs').Research} research */
export function catalogue({ forms, checked }) {
  return forms.filter(form => form.usable === 'yes')
    .map(form => entry(form, checked))
    .sort((a, b) => a.id.localeCompare(b.id, 'en'));
}

const notes = {
  central: '행정업무규정과 시행규칙을 따릅니다. 업무별 별지가 있는지 확인하십시오.',
  local: '행정업무규정과 시행규칙을 따릅니다. 공인과 업무별 서식은 자치법규를 확인하십시오.',
  education: '행정업무규정 제21조 제2항의 지방교육행정기관입니다. 학교용 서식은 따로 확인하십시오.',
  military: '행정업무규정과 시행규칙을 따릅니다. 소관 훈령의 별지를 먼저 확인하십시오.',
  election: '선거관리위원회 사무관리규칙 시행규정을 따릅니다. 전자문서와 내부결재 서식을 구분하십시오.',
  court: '사법행정에는 법원사무관리규칙을 따릅니다. 일반 기안문 서식을 찾지 못했습니다. 인사발령용 기안지는 해당 업무에만 씁니다.',
  constitutional: '헌법재판소 사무관리 규칙을 따릅니다. 기안문 서식을 찾지 못했습니다. 심판사무는 적용 조항을 확인하십시오.',
  assembly: '현행 국회사무관리규정과 기안문 서식을 찾지 못했습니다. 소속 기관의 서식을 요청하십시오.',
  public: '행정업무규정의 직접 적용 대상이 아닙니다. 내부 규정을 확인하고 사용자가 가진 서식 파일을 먼저 요청하십시오.',
};

const specificNotes = {
  '행정안전부': '일반기안문은 시행규칙 별지 제1호를 씁니다. 보고서에는 부처 작성 원칙도 확인하십시오.',
  '경기도교육청': '행정업무규정 제21조 제2항의 지방교육행정기관입니다. 교육청 안내와 다르면 시행규칙을 우선합니다.',
  '금융감독원': '조사 목록의 분류는 중앙이지만 국가기관으로 보지 않습니다. 내부 규정과 자체 서식을 확인하십시오.',
  '국방부': '국방부훈령을 따릅니다. 기안문과 훈령에서 정하지 않은 서식은 행정업무규정과 시행규칙에 따릅니다.',
  '방위사업청': '행정업무규정과 시행규칙을 따릅니다. 보도자료는 방위사업에 관한 홍보 규정 별지 제1호를 확인하십시오.',
  '서울특별시 서울특별시': '조사 목록에 기관명이 중복돼 있습니다. 사용 전에 관할 기관을 확인하십시오.',
};

/** @param {string} name */
function localId(name) {
  const key = name.normalize('NFC').replace(/\s/g, '');
  return 'org-' + createHash('sha256').update(key).digest('hex').slice(0, 12);
}

/** @param {{institution:string, kind:string}[]} forms @param {ScopedRule[]} rules */
export function institutions(forms, rules) {
  const registry = new Map();
  for (const { institution, kind } of forms) {
    if (kind === 'shared') continue;
    // The form category follows the catalogue. F0345's licence identifies a non-state issuer.
    const issuerKind = institution === '금융감독원' ? 'public' : kind;
    if (registry.has(institution) && registry.get(institution) !== issuerKind) {
      throw new Error('Multiple kinds: ' + institution);
    }
    registry.set(institution, issuerKind);
  }
  registry.set('국회', 'assembly');
  registry.set('법원', 'court');
  return [...registry.keys()].sort().map(name => {
    const kind = registry.get(name);
    const ids = rules.filter(rule => rule.scope.includes(kind) &&
      (!rule.institutions.length || rule.institutions.includes(name)) &&
      !rule.params.excludeInstitutions?.includes(name)).map(rule => rule.id);
    return { id: localId(name), name, kind, rules: ids, note: specificNotes[name] ?? notes[kind] };
  });
}
