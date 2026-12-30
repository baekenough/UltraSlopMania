import { definitions } from './definitions.mjs';

export const administrative = ['central', 'local', 'education', 'military'];
const publicKinds = [...administrative, 'election', 'court', 'constitutional', 'assembly', 'public'];
const allKinds = [...publicKinds, 'private'];
const allTypes = ['letter', 'internal', 'report', 'plan', 'announcement', 'minutes', 'press', 'form'];
const letters = ['letter', 'internal'];
const drafts = [...letters, 'form'];
const press = ['press', 'form'];

const named = {
  R007: ['행정안전부'],
  R008: ['행정안전부'],
  R077: ['헌법재판소'],
  R081: ['방위사업청'],
  R082: ['경기도교육청'],
};

/** @param {number} n */
function scopeOf(n) {
  if (n === 2) return ['public'];
  if (n === 4) return ['central', 'local'];
  if (n === 7 || n === 8) return ['central'];
  if (n === 49 || n === 96 || (n >= 86 && n <= 88)) return publicKinds;
  if (n >= 69 && n <= 74) return ['election'];
  if (n === 75 || n === 76) return ['court'];
  if (n === 77) return ['constitutional'];
  if (n >= 78 && n <= 81) return ['military'];
  if (n === 82) return ['education'];
  if (n >= 83) return allKinds;
  return administrative;
}

/** @param {number} n */
function typesOf(n) {
  if (n === 7) return ['report'];
  if (n === 8) return ['report', 'plan'];
  // The type validator must also run on an unrecognised model type.
  if (n === 56) return [];
  if (n === 31) return ['internal'];
  if ((n >= 32 && n <= 35) || [47, 48, 55, 61, 62].includes(n)) return ['letter'];
  if (n >= 28 && n <= 46 && n !== 41) return letters;
  if ([41, 49].includes(n)) return drafts;
  if (n === 50 || n === 73) return ['letter'];
  if (n === 51 || n === 78) return letters;
  if ((n >= 52 && n <= 54) || [59, 72, 76, 80, 82].includes(n)) return letters;
  if (n === 57 || n === 60) return ['announcement'];
  if (n >= 64 && n <= 66) return ['form'];
  if (n === 79) return ['report', 'form'];
  if (n === 81) return press;
  if (n >= 83 && n <= 85) return ['press'];
  return allTypes;
}

const fixes = new Set([12, 13, 14, 15, 16, 19, 22, 26, 38, 39, 40, 42, 63, 71]);
const edits = new Set([9, 10, 86, 88]);

const lint = {
  R009: ['FOREIGN_FIRST'],
  R010: ['PLAIN_LANGUAGE'],
  R012: ['DATE_HYPHEN'],
  R013: ['DATE_NO_SPACE', 'DATE_ZERO_PAD'],
  R014: ['DATE_NO_END_DOT'],
  R015: ['TIME_AMPM', 'TIME_24H', 'TIME_COLON_SP'],
  R017: ['MONEY_GEUM_SP', 'MONEY_NO_HANGUL', 'MONEY_HANGUL_MISMATCH'],
  R018: ['MONEY_CHEONWON'],
  R019: ['COLON_SPACE', 'TILDE_SPACE'],
  R039: ['BUNIM_COLON', 'BUNIM_SPACE'],
  R040: ['END_MARK_MISSING'],
  R042: ['END_MARK_SPACE'],
  R086: ['SPELLING_ERROR', 'DUEUM_ERROR', 'LOANWORD_ERROR'],
};

const military = { excludeInstitutions: ['병무청', '방위사업청'] };
const paper = { width: 210, height: 297, tolerance: 0.5 };
const draftNumbers = ['1', '2', '3', '4'];
const parameters = {
  R003: { since: '2026-05-19', otherSource: '편람 32쪽과 2026. 12. 22. 수정표의 해당 항목' },
  R004: { system: 'onnara', extensions: ['hwp'] },
  R005: { extensions: ['hwp'] },
  R008: { report: true, otherSource: '행정업무규정 시행규칙 제2조 제1항' },
  R010: { words: ['허가를 득', '금번', '적의 조치'] },
  R013: { otherSource: '2026. 12. 22. 수정표의 49쪽 항목' },
  R017: { space: false },
  R019: { otherSource: '편람 79쪽 예시와 44쪽 표기 원칙' },
  R021: paper,
  R022: { report: false, otherSource: '행정안전부 2026. 8. 24. 보도자료 2쪽과 편람 51쪽' },
  R024: { spaces: 2 },
  R034: { civil: false },
  R039: { otherSource: '편람 72쪽 예시와 59~60쪽' },
  R040: { dot: false },
  R041: { otherSource: '경기도교육청 공문서 작성법 [3]의 표 작성 항목' },
  R042: { dot: true },
  R043: { required: ['zip', 'address', 'site', 'phone', 'fax', 'email', 'disclosure'] },
  R049: { otherSource: '편람 72쪽의 공개 구분 예시 항목' },
  R050: { denied: [2, 4] },
  R051: { allowed: draftNumbers },
  R054: { otherSource: '법원사무관리규칙 제14조 제3항' },
  R056: { types: allTypes },
  R065: { largePrint: true, margins: { top: 20, left: 15, right: 15, bottom: 10 }, tolerance: 0.5 },
  R069: { margins: { top: 30, left: 20, right: 15, bottom: 15 }, tolerance: 0.5 },
  R071: { report: false },
  R073: { allowed: ['3', '3-2'] },
  R074: { space: true },
  R075: paper,
  R078: { ...military, allowed: draftNumbers },
  R079: military,
  R080: military,
  R081: { max: 20 },
  R083: { margins: { left: 20, right: 20, top: 15, bottom: 15, header: 10, footer: 10 }, tolerance: 0.5 },
  R085: { max: 2 },
  R086: { words: ['익일', '금일 중', '당해 연도'] },
};

const places = {
  R001: '제2조, 제21조 제2항(지방교육행정기관)',
  R003: '제5조 제2항 제1호(2026. 5. 19. 개정)',
  R064: 'p.143, 149 (시행규칙 별표 4)',
  R065: 'p.144, 147 (시행규칙 제24조 제2항, 별표 5)',
  R075: '제10조, 제14조 제2항',
  R077: '제2조, 제11조, 제16조 제2항',
  R082: '[3] (PDF 5, 7쪽)',
};

// Preserve the citation of the competing example without changing the governing source.
const alternatives = {
  R003: '편람 32쪽의 종전 표현은 2026. 12. 22. 수정표에서 고쳤습니다.',
  R008: '일반 공문은 행정업무규정 시행규칙 제2조 제1항을 따릅니다.',
  R013: '부호 명칭은 2026. 12. 22. 수정표 49쪽 항목을 따릅니다.',
  R019: '편람 79쪽 예시보다 44쪽 표기 원칙을 우선합니다.',
  R022: '행정안전부 보고서는 2026. 8. 24. 보도자료 2쪽을 참고합니다. 기호는 편람 51쪽을 따릅니다.',
  R039: '편람 72쪽 예시보다 59~60쪽의 붙임 예시를 우선합니다.',
  R041: '경기도교육청 안내 [3]의 다음 줄 예시보다 시행규칙의 다음 칸을 우선합니다.',
  R049: '편람 72쪽의 대국민공개 대신 시행규칙의 공개를 씁니다.',
  R054: '법원사무관리규칙 제14조 제3항은 사법행정 문서에 한합니다.',
  R076: '행정기관에 관한 편람 76쪽과 적용 기관이 다릅니다.',
  R082: '표의 이하 빈칸 위치는 행정업무규정 시행규칙 제4조 제5항 제2호를 따릅니다.',
};

/** @param {import('./source.mjs').Citation} citation */
function sourceOf({ id, source, ref, url, effective }) {
  const name = source.replace(/^같은 규정/, '행정업무의 운영 및 혁신에 관한 규정');
  const place = places[id] ?? ref;
  const result = { name, place, url, effective };
  if (alternatives[id]) result.note = alternatives[id];
  return result;
}

/** @param {string} source */
function severityOf(source) {
  const binding = /행정업무의 운영 및 혁신에 관한 규정|시행규칙|선거관리위원회훈령|대법원규칙|헌법재판소규칙|국방부훈령|방위사업청훈령/;
  return binding.test(source) ? 'error' : 'warning';
}

/** @param {import('./source.mjs').Citation} citation */
export function makeRule(citation) {
  const { id } = citation;
  const n = Number(id.slice(1));
  const { title, text, check, bad, good } = definitions[id];
  if (citation.checkable === 'no' && check !== null) {
    throw new Error('Manual rule cannot have a check: ' + id);
  }
  return {
    id, group: 'rule', title, text, severity: severityOf(citation.source),
    source: sourceOf(citation), scope: scopeOf(n), institutions: named[id] ?? [],
    types: typesOf(n), check, params: parameters[id] ?? {}, kordoc: lint[id] ?? [],
    bad, good, fix: fixes.has(n), edit: edits.has(n),
  };
}
