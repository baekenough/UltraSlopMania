import { plainText } from './text.mjs';
export function layout({ n, kind, title, tone, notes, items }) {
  const elements = [title, ...items.map(i => i.title || i.text || i.label)].map((text,index) => ({
    type:'text', id:String(index), lines:[{ runs:[{ text }] }]
  }));
  return { n, kind, title:plainText(title), tone, notes, elements, bg:'#FFFFFF', issues:[], steps:0, v:1 };
}
export const layoutDeck = deck => ({ ...deck, scenes:deck.slides.map(layout) });
