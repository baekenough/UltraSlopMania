import { bottom, count, end, headFit, margin, putHead, rowType, standardHead, visible } from './shared.mjs';

/** @param {import('./shared.mjs').Canvas} c @param {import('../types.mjs').SlideSpec} slide */
export function checklist(c,slide) {
  const items = visible(c,slide);
  const n = count(c,slide);
  // Avoid a tall stack of one-word lines when the heading can balance
  // across four lines with a small reduction in size.
  const short = headFit(c,slide,294,58,392,4,135);
  const sideHead = short.truncated ? headFit(c,slide,294,58,392,6,135) : short;
  const alternate = slide.variant%2;
  const split = alternate && !sideHead.truncated;
  const top = split ? 86 : standardHead(c,slide);
  if (split) putHead(c,sideHead,margin,374-sideHead.height/2,294);
  const x = split ? 396 : margin;
  const edge = split ? 1252 : end;
  const w = edge-x;
  const row = (bottom-top)/n;
  const d = Math.min(split ? 42 : n<=3 ? 54 : 43,row*0.55);
  const icon = Math.min(split ? 54 : 74,row*0.58);
  const pad = split ? 3 : n<=3 ? 34 : 25;
  const inset = pad+icon+(split ? 18 : 28);
  const textWidth = w-inset-d-(split ? 20 : 2*pad);
  const write = rowType(c,items,textWidth,row,n);
  items.forEach((item,i)=>{
    const y = top+i*row;
    const cy = y+row/2;
    c.item(i,'fade');
    const container = !alternate ? c.rect('row',x,y+4,w,row-8,c.p.card,18) : null;
    const ink = alternate ? c.p.ink : c.p.cardInk;
    const muted = alternate ? c.p.muted : c.p.cardMuted;
    if (alternate) c.line('rule',x,y+1,edge,y+1,c.p.line,2);
    const checkX = edge-pad-d/2;
    const box = c.rect('box',checkX-d/2,cy-d/2,d,d,alternate ? c.p.accent : null,10,
      alternate ? null : ink,alternate ? 0 : 2.8,'grow');
    c.icon('tick','check',checkX,cy,d*0.73,alternate ? c.p.onAccent : ink,box,'draw',2.5);
    const iconX = x+pad+icon/2;
    c.icon('icon',item.icon,iconX,cy,icon,ink,container,'draw');
    write(i,x+inset,cy,ink,muted,container);
  });
}
