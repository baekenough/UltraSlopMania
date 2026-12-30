export const APP_ID = 'ultra-ai-doc-maker';

export const LIMITS = Object.freeze({
  blocks: 400,
  cols: 60,
  rows: 500,
  text: 4000,
  attachments: 20,
  lineBytes: 16 * 1024,
  modelBytes: 2 * 1024 * 1024,
});

export const DOC_TYPES = Object.freeze({
  letter: '시행문',
  internal: '내부결재',
  report: '보고서',
  plan: '계획서',
  announcement: '공고문',
  minutes: '회의록',
  press: '보도자료',
  form: '별지 서식',
});

export const INSTITUTION_KINDS = Object.freeze({
  central: '중앙행정기관',
  local: '지방자치단체',
  education: '교육청',
  military: '군',
  election: '선거관리위원회',
  court: '법원',
  constitutional: '헌법재판소',
  assembly: '국회',
  public: '공공기관',
  private: '민간',
});

export const EXIT_CODES = Object.freeze({
  internal: 1,
  usage: 2,
  'file-exists': 2,
  'model-invalid': 2,
  'human-only': 2,
  'not-set-up': 3,
  'consent-needed': 3,
  'npm-missing': 3,
  'engine-missing': 3,
  'not-logged-in': 3,
  'engine-isolation': 3,
  limit: 3,
  denied: 4,
  'docx-lost-text': 5,
  'not-equal': 5,
  'hwpx-invalid': 5,
  'no-server': 6,
  'bad-code': 6,
  busy: 6,
  'host-mode': 6,
  'not-ready': 6,
  'edit-done': 6,
  'check-slow': 6,
  'confirm-needed': 6,
  'doc-mismatch': 6,
  'form-unknown': 7,
  'form-changed': 7,
  'form-unavailable': 7,
  'map-mismatch': 7,
  'map-missing': 7,
  'form-damaged': 7,
  'too-large': 8,
  'bad-file': 8,
});

export const ERROR_MESSAGES = Object.freeze({
  'check-slow': '설치한 패키지를 확인하는 데 시간이 너무 오래 걸렸습니다. 패키지가 없다는 뜻은 아닙니다. 잠시 뒤 다시 시도하십시오.',
  'confirm-needed': '원문과 수정안을 비교해 어떤 문장을 쓸지 확인해 주십시오.',
});
