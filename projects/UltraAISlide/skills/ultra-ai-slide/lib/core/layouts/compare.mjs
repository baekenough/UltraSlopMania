import { bottom, end, headFit, margin, putHead, standardHead, width } from './shared.mjs';

/** @param {import('./shared.mjs').Canvas} c @param {import('../types.mjs').SlideSpec} slide */
export function compare(c,slide) {
  const across = slide.variant%2===1;
  const pad = 24.5;
  const n = Math.max(1,slide.plannedItems,...(c.complete ? ['left','right'].map(side =>
    slide.items.filter(item=>item.t==='point' && item.side===side).length) : []));
  // Reserve room for four lines and a wide heading even with two lines of
  // headline and subtitle. Give both faces the same inset on all four edges.
  const top = across && n===4 ?
    Math.max(204,putHead(c,headFit(c,slide,width,56,116,2,54),margin,88,width,'center')+16) :
    standardHead(c,slide,across ? 'center' : 'left',true);
  // Fixed slots keep both cards still while points arrive. Centre the
  // pair as a whole rather than stretching two lines to a full-height slab.
  const target = across ? [0,312,414,470,504][n] : [0,318,372,408,470][n];
  const available = Math.min(bottom-top,target);
  const start = top+(bottom-top-available)/2;
  const accented = slide.items.find(item=>item.t==='side' && item.accent)?.side;
  const label = {phrase:true,size:n<=2 ? 48 : n===3 ? 44 : 36,weight:800,lines:2,leading:1.15};
  const desc = {size:n<=2 ? 40 : n===3 ? 38 : 31,weight:700,tracking:-0.03,lines:2,leading:1.16};
  const columns = ['left','right'].map((side,i) => {
    const group = slide.items.filter(item=>item.side===side);
    const title = group.find(item=>item.t==='side');
    const points = group.filter(item=>item.t==='point').slice(0,n);
    const w = across ? width : i ? 584 : 520;
    const x = across || !i ? margin : end-w;
    const h = across ? (available-16)/2+(i ? 3 : -3) : available;
    const y = across && i ? start+available-h : start;
    const key = accented===side;
    const headH = across ? h-2*pad : 74;
    const headW = across ? 272 : w-114;
    const main = c.fit(title?.title ?? '',headW,headH,label);
    const long = main.truncated;
    // The shoulders above and below the normal heading line accommodate
    // exceptionally long titles without moving either side's points.
    const band = across ? 0 : 124;
    const labelH = long ? across ? 30 : (band-headH)/2-1 : headH;
    const labelW = long ? width-132 : headW;
    // A full-width heading above the points gets one row of its own.
    // Keep their outer baselines balanced even on a single-point card.
    const bandH = across && long ? Math.max(labelH+3,(h-2*pad)/(n+1)) : 0;
    const labelY = long ? across ? y+pad+(bandH-labelH-3)/2 : y+(i ? band-labelH : 0) : y+((across ? h : band)-labelH)/2;
    const labelX = long ? margin+92 : x+pad+76;
    const px = across && !long ? x+424 : x+pad;
    const py = across ? y+pad+bandH : y+band+pad;
    const pw = x+w-px-48-pad;
    const row = (y+h-py-pad)/n;
    const size = long ? c.fit(title?.title ?? '',labelW,labelH,label).size : main.size;
    const pointStyle = text=>c.fit(text,pw,row-1,desc).truncated ? {...desc,tracking:-0.06} : desc;
    const styles = points.map(p=>pointStyle(p.text));
    const pointSize = Math.min(desc.size,...points.map((p,j)=>c.fit(p.text,pw,row-1,styles[j]).size));
    return {title,points,w,x,h,y,key,labelW,labelH,labelX,labelY,band,long,px,py,pw,row,size,pointSize,styles};
  });
  const titleSize = Math.min(...columns.map(col=>col.size));
  const bodySize = Math.min(titleSize,...columns.map(col=>col.pointSize));
  columns.forEach((col,i) => {
    const {title,points,w,x,h,y,key,labelW,labelH,labelX,labelY,band,long,px,py,pw,row} = col;
    if (!title && (!c.complete || !points.length)) return;
    c.item(i,i ? 'from-right' : 'from-left');
    const ink = key ? c.p.onAccent : c.p.cardInk;
    const panel = c.rect('panel',x,across ? y : y+band,w,across ? h : h-band,key ? c.p.accent : c.p.card,22);
    const heading = c.complete ? titleSize : col.size;
    if (title) {
      const color = across ? ink : key && heading>=32 ? c.p.accent : c.p.ink;
      const parent = across ? panel : null;
      c.icon('icon',title.icon,labelX-47,labelY+labelH/2,long ? 26 : 50,color,parent,'draw');
      c.text('title',title.title,labelX,labelY,labelW,labelH,{...label,size:heading,fill:color,container:parent});
    }
    if (across && !long) c.line('rule',x+385,y+pad+1,x+385,y+h-pad-1,ink,1.5);
    points.forEach(({text},j) => {
      const mid=py+row*(j+0.5);
      const mark=title?.mark ?? 'dot';
      if (mark==='dot') c.ellipse('mark-'+j,px+18,mid,6,6,ink);
      else c.icon('mark-'+j,mark,px+18,mid,Math.min(31,row*0.71),ink,panel,'draw',2.4);
      const textSize = c.complete ? bodySize : Math.min(col.size,desc.size);
      c.text('point-'+j,text,px+48,mid-(row-1)/2,pw,row-1,{...col.styles[j],size:textSize,fill:ink,container:panel});
    });
  });
}
