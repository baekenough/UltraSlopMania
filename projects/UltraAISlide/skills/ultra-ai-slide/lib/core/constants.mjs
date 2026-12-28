export const APP_ID = 'ultra-ai-slide';
export const APP_NAME = 'UltraAISlide';
export const VERSION = '0.1.0';
export const STAGE_W = 1280;
export const STAGE_H = 720;
export const MIN_SLIDES = 3;
export const MAX_SLIDES = 20;
export const DEFAULT_SLIDES = 10;
export const FONT_FAMILY = 'Pretendard Variable';
export const FONT_WEIGHTS = [500, 700, 800];
export const OUTLINE_LABEL = '목차';
export const WORKER_COLORS = ['#D73C2E','#2774D4','#1A8658','#A6660F','#8A4FD8','#108186','#CF3883','#5A811A','#5A5FDC','#B3562F'];
export const LIMITS = {
  topic: 200, deckTitle: 60, footer: 24, title: 60, sub: 90, say: 60, who: 10,
  label: 16, desc: 48, point: 32, value: 10, unit: 8, chip: 16, brief: 80,
  notes: 800, lineBytes: 8192
};

/** @typedef {import('./types.mjs').Kind} Kind */
/** @typedef {import('./types.mjs').Tone} Tone */
/** @type {Tone[]} */
export const TONES = ['dark', 'accent', 'light', 'tint'];

function info(label, itemType, min, defaultItems, max, tone, art = false) {
  return { label, itemType, min, defaultItems, max, tone, art };
}

/** @type {Record<Kind, {label:string, itemType:string|null, min:number, defaultItems:number, max:number, tone:Tone, art:boolean}>} */
export const KIND_INFO = {
  cover: info('표지', null, 0, 0, 0, 'dark', true),
  statement: info('한마디', null, 0, 0, 0, 'accent', true),
  dialog: info('대화', 'say', 2, 4, 5, 'light'),
  flow: info('그림', 'node', 2, 4, 5, 'tint'),
  equation: info('계산', 'term', 2, 3, 4, 'dark'),
  compare: info('비교', 'point', 1, 3, 4, 'light'),
  steps: info('순서', 'step', 2, 4, 5, 'tint'),
  timeline: info('시간표', 'moment', 2, 4, 5, 'light'),
  checklist: info('확인표', 'check', 2, 4, 5, 'dark'),
  closing: info('마무리', 'chip', 0, 3, 3, 'accent', true)
};
/** @type {Kind[]} */
export const KINDS = /** @type {Kind[]} */ (Object.keys(KIND_INFO));
