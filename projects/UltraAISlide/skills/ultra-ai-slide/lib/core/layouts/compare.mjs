import { bottom, detailSize, inkWidth, levels, margin, rhythm, standardHead, width } from './shared.mjs';

/** @param {import('./shared.mjs').Canvas} c @param {import('../types.mjs').SlideSpec} slide */
export function compare(c,slide) {
  const left = slide.headingAlign==='left';
  const across = slide.variant%2===1;
  const pad = 24.5;
  const n = Math.max(1,slide.plannedItems,...(c.complete ? ['left','right'].map(side =>
    slide.items.filter(item=>item.t==='point' && item.side===side).length) : []));
  const top = standardHead(c,slide,true);
  // Fixed slots keep both cards still while points arrive. Centre the
  // pair as a whole rather than stretching two lines to a full-height slab.
  const target = across ? [0,312,450,450,504][n] : [0,318,372,408,470][n];
  const available = Math.min(bottom-top,target);
  const start = top+(bottom-top-available)/2;
  const accented = slide.items.find(item=>item.t==='side' && item.accent)?.side;
  const scale = levels(c,n<=2 ? 50 : n===3 ? 46 : 41,n<=2 ? 40 : n===3 ? 36 : 32);
  const label = {phrase:true,size:scale.title,weight:800,lines:2,leading:1.12};
  const desc = {size:scale.desc,weight:700,tracking:across ? -0.03 : 0,lines:2,leading:1.12};
  const columns = ['left','right'].map((side,i) => {
    const group = slide.items.filter(item=>item.side===side);
    const title = group.find(item=>item.t==='side');
    const points = group.filter(item=>item.t==='point').slice(0,n);
    const name = title?.title ?? '';
    const h = across ? (available-16)/2+(i ? 3 : -3) : available;
    const y = across && i ? start+available-h : start;
    const key = accented===side;
    // Reserve extra width for a long side name as soon as that side
    // arrives. Neither the opposite panel nor an earlier point moves.
    const sideWidth = left ? 285 : 220;
    const initial = c.fit(name,across ? sideWidth : 336,across ? h-2*pad : 74,label);
    const expand = initial.truncated || initial.size<Math.ceil(rhythm.description*rhythm.label);
    const w = across ? (expand || left ? width : 848) : (expand || left ? 550 : 450);
    const x = across ? (1280-w)/2 : i ? 654 : 626-w;
    const headH = across ? h-2*pad : expand ? 112 : 74;
    const headW = across ? sideWidth : w-(expand ? 102 : 114);
    const mainStyle = expand && !across ? {...label,lines:2,tracking:-0.13} : label;
    const main = expand ? c.fit(name,headW,headH,mainStyle) : initial;
    const long = main.truncated || (across && expand);
    // The shoulders above and below the normal heading line accommodate
    // exceptionally long titles without moving either side's points.
    const band = across ? 0 : 124;
    const labelH = long ? across ? Math.min(36,h-2*pad-24*n-3) : 24 : headH;
    const labelW = long ? (across ? w-120 : width-132) : headW;
    // A full-width heading above the points gets one row of its own.
    // Keep their outer baselines balanced even on a single-point card.
    const bandH = across && long ? Math.max(labelH+3,(h-2*pad)/(n+1)) : 0;
    const labelY = long ? across ? y+pad+(bandH-labelH)/2 : y+(i ? band-labelH : 0) : y+((across ? h : band)-labelH)/2;
    const labelX = long ? (across ? x : margin)+92 : x+pad+76;
    const split = left ? 410 : 327;
    const px = across && !long ? x+split+17 : x+pad;
    const pw = x+w-px-pad;
    // Two and three points share their panel edges. A late third point
    // requires only half a line of movement when the slide is completed.
    const room = h-band-2*pad-bandH;
    const row = across && !long && n===2 ? Math.min(64,room/n) : room/n;
    const py = y+band+pad+bandH+(room-row*n)/2;
    const titleStyle = long && across ? {...label,leading:1.05,tracking:-0.04} : mainStyle;
    const size = long ? c.fit(title?.title ?? '',labelW,labelH,titleStyle).size : main.size;
    const styles = points.map(({text})=>{
      let style=expand ? {...desc,leading:1.04} : desc, gutter=across ? 48 : 54;
      let fit=c.fit(text,pw-gutter,row-1,style);
      if (!across && fit.lines.length>1 && !text.includes('\n')) {
        const single=c.fit(text,pw-gutter,row-1,{...desc,tracking:-0.06,lines:1});
        if (!single.truncated && single.size>=fit.size) {
          style={...desc,tracking:-0.06};
          fit=single;
        }
      }
      if (fit.truncated) {
        gutter=across ? 48 : 30;
        style={...style,tracking:across ? -0.12 : -0.16};
        fit=c.fit(text,pw-gutter,row-1,style);
      }
      return {style,gutter,fit};
    });
    const pointSize = Math.min(desc.size,...styles.map(p=>p.fit.size));
    return {title,points,w,x,h,y,key,labelW,labelH,labelX,labelY,band,long,split,px,py,pw,row,size,pointSize,styles,titleStyle};
  });
  const titleSize = Math.min(...columns.map(col=>col.size));
  const bodySize = detailSize(titleSize,Math.min(...columns.map(col=>col.pointSize)));
  columns.forEach((col,i) => {
    const {title,points,w,x,h,y,key,labelW,labelH,labelX,labelY,band,long,split,px,py,pw,row} = col;
    if (!title && (!c.complete || !points.length)) return;
    c.item(i,i ? 'from-right' : 'from-left');
    const ink = key ? c.p.onAccent : c.p.cardInk;
    const panel = c.rect('panel',x,across ? y : y+band,w,across ? h : h-band,key ? c.p.accent : c.p.card,22);
    const heading = c.complete ? titleSize : col.size;
    if (title) {
      const color = across ? ink : key && heading>=32 ? c.p.accent : c.p.ink;
      const parent = across ? panel : null;
      c.icon('icon',title.icon,labelX-47,labelY+labelH/2,long ? 26 : 50,color,parent,'draw');
      c.text('title',title.title,labelX,labelY,labelW,labelH,{...col.titleStyle,size:heading,fill:color,container:parent});
    }
    if (across && !long) c.line('rule',x+split,y+pad+1,x+split,y+h-pad-1,ink,1.5);
    // A very short point column sits closer to the centre of its half.
    // Reserve an inset for short text and return it to longer lines.
    points.forEach(({text},j) => {
      const {style,gutter,fit} = col.styles[j];
      const spare = pw-gutter-inkWidth(fit);
      const inset = w*(1-rhythm.fill)/3;
      const extra = left ? (across && !long ? 24 : 0) : !long && across ? (spare>275 ? 2*inset+20 : inset)
        : !across && spare>pw/2 ? (spare-gutter)/2 : 0;
      const shift = Math.max(0,Math.min(extra,spare-0.1));
      const markX = px+shift+(gutter<48 ? 12 : !across && title?.mark==='dot' ? 14 : 18);
      const mid=py+row*(j+0.5);
      const mark=title?.mark ?? 'dot';
      if (mark==='dot') c.ellipse('mark-'+j,markX,mid,6,6,ink);
      else c.icon('mark-'+j,mark,markX,mid,Math.min(gutter>=48 ? 31 : 20,row*0.71),ink,panel,'draw',2.4);
      const textSize = c.complete ? bodySize : detailSize(col.size,desc.size);
      c.text('point-'+j,text,px+shift+gutter,mid-(row-1)/2,pw-gutter-shift,row-1,{...style,size:textSize,fill:ink,container:panel});
    });
  });
}
