import { bottom, count, end, indexLabel, margin, rowType, standardHead, visible, width } from './shared.mjs';

/** @param {import('./shared.mjs').Canvas} c @param {import('../types.mjs').SlideSpec} slide */
export function steps(c,slide) {
  const n = count(c,slide);
  const alternate = slide.variant%2;
  const top = standardHead(c,slide,alternate ? 'center' : 'left');
  const items = visible(c,slide);
  const row = (bottom-top)/n;
  const indent = alternate ? 0 : Math.floor(90/Math.max(n-1,1));
  const numberW = Math.min(n<=3 ? 150 : 110,Math.floor(row*1.2));
  const padding = n<=3 ? 28 : 22;
  const icon = Math.min(72,row*0.56);
  const inset = (alternate ? padding/2 : numberW+padding) + icon + padding;
  const tw = width-inset-indent*(n-1)-padding-(alternate ? numberW : 0);
  const write = rowType(c,items,tw,row,n,{tracking:-0.04,phrase:true});
  const tileGap = Math.min(20,row*0.15);
  const number = Math.min(92,Math.floor(row*0.62),Math.floor((numberW-12)/1.34));
  items.forEach((item,i)=>{
    const y = top+i*row;
    const cy = y+row/2;
    const x = margin+indent*i;
    const last = i===n-1;
    c.item(i,last ? 'grow' : 'fade');
    const panel = last && !alternate ? c.rect('back',x,y+3,end-x,row-6,c.p.accent,20) : null;
    const ink = panel ? c.p.onAccent : c.p.ink;
    const muted = panel ? ink : c.p.muted;
    // A ruled row starts at the centre of its stroke. The highlighted
    // card already has equal insets on both sides of the row centre.
    const ruleY = y+2;
    if (!panel) c.line('rule',x,ruleY,end,ruleY,c.p.line,2);
    const numberX = alternate ? end-numberW : x;
    const numberPanel = alternate ?
      c.rect('index',numberX+4,y+tileGap,numberW-8,row-2*tileGap,last ? c.p.accent : c.p.card,13) : panel;
    const fill = alternate ? last ? c.p.onAccent : c.p.cardInk : panel ? ink : c.p.accent;
    c.text('number',indexLabel(i+1),numberX+5,y+tileGap,numberW-10,row-2*tileGap,{
      size:number,min:32,weight:800,fill,leading:1.08,align:'center',container:numberPanel
    });
    c.icon('icon',item.icon,x+inset-padding-icon/2,cy,icon,ink,panel,'draw');
    // Stay within two units of the icon even after rounding both boxes.
    const textY = panel ? cy : ruleY+row/2-0.02;
    write(i,x+inset,textY,ink,muted,panel);
  });
}
