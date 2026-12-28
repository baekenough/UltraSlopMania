import { getTheme } from './themes.mjs';
import { familyContext, headingAlignment, plainText } from './text.mjs';
import { Canvas, header } from './layouts/shared.mjs';
import { cover } from './layouts/cover.mjs';
import { statement } from './layouts/statement.mjs';
import { closing } from './layouts/closing.mjs';
import { dialog } from './layouts/dialog.mjs';
import { flow } from './layouts/flow.mjs';
import { equation } from './layouts/equation.mjs';
import { compare } from './layouts/compare.mjs';
import { steps } from './layouts/steps.mjs';
import { timeline } from './layouts/timeline.mjs';
import { checklist } from './layouts/checklist.mjs';

/** @typedef {import('./types.mjs').SlideSpec} SlideSpec */
/** @typedef {import('./types.mjs').DeckSpec} DeckSpec */
/** @typedef {import('./types.mjs').Scene} Scene */
/** @typedef {import('./types.mjs').DeckScene} DeckScene */
/** @typedef {import('./themes.mjs').Theme} Theme */
const layouts = { cover, statement, dialog, flow, equation, compare, steps, timeline, checklist, closing };

/** @param {SlideSpec} slide @param {Theme} theme @param {{footer?:string,count?:number,complete?:boolean}} [ctx] @returns {Scene} */
export function layout(slide, theme, ctx = {}) {
  const c = new Canvas(theme.tones[slide.tone], ctx.complete ?? slide.complete);
  header(c, slide, ctx);
  layouts[slide.kind](c, slide);
  return { v: 1, n: slide.n, kind: slide.kind, tone: slide.tone, bg: c.p.bg,
    title: plainText(slide.title), notes: slide.notes, steps: Math.max(0,...c.elements.map(el => el.step)),
    elements: c.elements, issues: c.issues };
}

/** @param {DeckSpec} deck @returns {DeckScene} */
export function layoutDeck(deck) {
  const { title, topic, footer, lang } = deck;
  const theme = getTheme(deck.theme);
  const { accent, onAccent } = theme.tones.light;
  const family = familyContext(title);
  const headingAlign = headingAlignment(title);
  const scenes = deck.slides.map(slide => layout({ ...slide, family, headingAlign }, theme, { footer, count: deck.count, complete: true }));
  return { v: 1, title, topic, footer, lang, theme: theme.id, accent, onAccent, scenes };
}
