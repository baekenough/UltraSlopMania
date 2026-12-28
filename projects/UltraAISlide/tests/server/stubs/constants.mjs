export const APP_ID = 'ultra-ai-slide', APP_NAME = 'UltraAISlide', VERSION = '0.1.0';
export const MIN_SLIDES = 3, DEFAULT_SLIDES = 10, MAX_SLIDES = 20;
export const LIMITS = { topic: 200, title: 60, brief: 80, lineBytes: 8192 };
export const KINDS = 'cover statement dialog flow equation compare steps timeline checklist closing'.split(' ');
export const TONES = ['dark','accent','light','tint'];
export const WORKER_COLORS = ['#D73C2E', '#2774D4'];
export const KIND_INFO = Object.fromEntries(KINDS.map((k,i) => [k, {
  art: ['cover','statement','closing'].includes(k),
  label: k, min: [0,0,2,2,2,1,2,2,2,0][i], max: [0,0,5,5,4,4,5,5,5,3][i], tone: TONES[i%4]
}]));
