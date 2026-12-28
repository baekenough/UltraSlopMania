import { bottom, count, margin, standardHead, visible } from './shared.mjs';

/** @param {import('./shared.mjs').Canvas} c @param {import('../types.mjs').SlideSpec} slide */
export function timeline(c, slide) {
  const n = count(c,slide);
  const items = visible(c,slide);
  // A surplus item can reduce the pitch but must not rotate the timeline.
  const horizontal = !(slide.variant%2) && slide.plannedItems<=4;
  const top = standardHead(c,slide,horizontal ? 'center' : 'left',true);
  const h = bottom-top;
  const row = h/n;
  const step = Math.min(514,(n===5 ? 1220 : 1160)/n);
  const r = Math.min(n<=3 ? 108 : 88,(h-202)/2);
  const axis = Math.min(top+h/2-68,bottom-r-186);
  const label = { size:n<=3 ? 44 : 36,weight:800,lines:2,leading:1.16,tracking:n===5 ? -0.04 : -0.02 };
  const desc = { size:n<=3 ? 33 : 28,leading:1.19,lines:2 };
  const slots = items.map((item,i) => {
    const x = horizontal ? 640+(i-(n-1)/2)*step : margin+46;
    const y = horizontal ? axis : top+row*(i+0.5);
    const labelW = horizontal ? step-24.1 : 269;
    const labelH = horizontal ? 54 : row-8;
    const headSize = c.fit(item.label,labelW,labelH,label).size;
    const w = horizontal ? labelW : 673;
    const descRoom = horizontal ? 76 : row-8;
    const normal = c.fit(item.desc,w,descRoom,desc);
    // A very long indivisible word can use half the stage. Reserve separate
    // baselines for neighbours so a later arrival cannot move existing text.
    const wide = horizontal && normal.truncated;
    const descW = wide ? 600 : w;
    const descH = wide ? 25 : descRoom;
    const cx = wide && x!==640 ? (x<640 ? 318 : 962) : x;
    const offset = wide && n>2 ? 78+26*Math.min(i,n-1-i) : 0;
    const body = wide ? { ...desc,tracking:-0.09 } : desc;
    const bodySize = wide ? c.fit(item.desc,descW,descH,body).size : normal.size;
    return {x,y,cx,labelW,labelH,descW,descH,body,headSize,bodySize,offset};
  });
  const heading = Math.min(label.size,...slots.map(s=>s.headSize));
  const detail = Math.min(heading,desc.size,...slots.map(s=>s.bodySize));
  items.forEach((item,i) => {
    const {x,y,cx,labelW,labelH,descW,descH,body,headSize,bodySize,offset} = slots[i];
    const key = item.accent;
    const titleSize = c.complete ? heading : headSize;
    const textSize = c.complete ? detail : Math.min(headSize,bodySize);
    c.item(i,'fade');
    const mark = horizontal ? r : Math.min(row*0.32,56);
    // Leave three units of paper between the round cap and the outer rim.
    const linkStroke = 5, rim = 3;
    const d = mark+(linkStroke+rim)/2+3;
    if (i) c.line('link',horizontal ? x-step+d : x,horizontal ? y : y-row+d,
      horizontal ? x-d : x,horizontal ? y : y-d,c.p.line,linkStroke);
    const node = c.ellipse('mark',x,y,mark,mark,key ? c.p.accent : c.p.card,
      key ? c.p.accent : c.p.line,rim,'grow');
    c.icon('icon',item.icon,x,y,mark*1.17,key ? c.p.onAccent : c.p.cardInk,node,'draw');
    const fill = key && titleSize>=32 ? c.p.accent : c.p.ink;
    if (horizontal) {
      const paragraph = c.fit(item.desc,descW,descH,{...body,size:textSize,fill:c.p.muted});
      const base = y+r+22;
      c.text('label',item.label,x-labelW/2,base,labelW,labelH,{...label,size:titleSize,fill,align:'center'});
      c.put('desc',paragraph,cx-descW/2,base+labelH+9+offset,descW,paragraph.height,{align:'center'});
    } else {
      c.text('label',item.label,x+92,y-labelH/2,labelW,labelH,{...label,size:titleSize,fill});
      c.text('desc',item.desc,x+405,y-descH/2,descW,descH,{...body,size:textSize,fill:c.p.muted});
    }
  });
}
