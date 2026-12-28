import { resolveIcon } from '../icons.mjs';
import { capHeight, fitText, uncoveredChars } from '../measure.mjs';
import { parseEmphasis } from '../text.mjs';

export const round = value => Math.round(value * 100) / 100;
export const margin = 76;
export const width = 1128;
export const end = margin + width;
export const bottom = 666;
export const indexLabel = n => String(n).padStart(2, '0');

function bounds(xs, ys, pad) {
  const x = Math.min(...xs) - pad;
  const y = Math.min(...ys) - pad;
  return { x, y, w: Math.max(...xs) + pad - x, h: Math.max(...ys) + pad - y };
}

/** Drawing primitives shared by the layouts and the illustrations. */
export class Canvas {
  constructor(palette, complete = true) {
    this.p = palette;
    this.complete = complete;
    this.elements = [];
    this.issues = [];
    this.group('head', 0);
  }

  group(name, step, anim = 'fade') {
    this.name = name;
    this.step = step;
    this.anim = anim;
  }

  // Group names stay one-based. The first item needs no click.
  item(index, anim) {
    this.group('item-'+(index+1),index,anim);
  }

  add(part, data, anim = this.anim, container = null) {
    const id = this.name + '.' + part;
    const el = { id, group: this.name, container, step: this.step, anim, opacity: 1, ...data };
    for (const key of Object.keys(el)) if (typeof el[key] === 'number') el[key] = round(el[key]);
    this.elements.push(el);
    return id;
  }

  rect(part, x, y, w, h, fill, radius = 18, stroke = null, strokeWidth = 0, anim) {
    return this.add(part, { type: 'rect', ...bounds([x,x+w],[y,y+h],strokeWidth/2),
      rx:x, ry:y, rw:w, rh:h, fill, radius, stroke, strokeWidth }, anim);
  }

  ellipse(part, cx, cy, radiusX, radiusY, fill, stroke = null, strokeWidth = 0, anim) {
    return this.add(part, { type: 'ellipse', ...bounds([cx-radiusX,cx+radiusX],[cy-radiusY,cy+radiusY],strokeWidth/2),
      cx, cy, radiusX, radiusY, fill, stroke, strokeWidth }, anim);
  }

  line(part, x1, y1, x2, y2, stroke, strokeWidth = 2, arrow = 'none', dash = false) {
    const xs = [x1,x2], ys = [y1,y2];
    const length = Math.hypot(x2 - x1, y2 - y1);
    if (arrow === 'end' && length) {
      const scale = Math.min(2 * strokeWidth / length, 1/3);
      const dx = (x2 - x1) * scale, dy = (y2 - y1) * scale;
      xs.push(x2 - 1.25*dx - dy, x2 - 1.25*dx + dy);
      ys.push(y2 - 1.25*dy + dx, y2 - 1.25*dy - dx);
    }
    return this.add(part, { type:'line', ...bounds(xs,ys,strokeWidth/2),
      x1, y1, x2, y2, stroke, strokeWidth, dash, arrow }, 'draw');
  }

  path(part, data, fill, stroke = null, strokeWidth = 0, anim = stroke ? 'draw' : this.anim) {
    const numbers = data.filter(v => typeof v === 'number');
    const xs = numbers.filter((_, i) => i % 2 === 0);
    const ys = numbers.filter((_, i) => i % 2 === 1);
    const d = data.map(v => typeof v === 'number' ? round(v) : v).join(' ');
    return this.add(part, { type:'path', ...bounds(xs,ys,strokeWidth/2), d, fill, stroke, strokeWidth }, anim);
  }

  icon(part, name, cx, cy, size, stroke, container = null, anim, strokeWidth = 1.8) {
    const ix = cx - size/2, iy = cy - size/2;
    return this.add(part, { type:'icon', ...bounds([ix,ix+size],[iy,iy+size],size*strokeWidth/48),
      ...resolveIcon(name), ix, iy, size, stroke, strokeWidth }, anim, container);
  }

  fit(text, w, h, style = {}) {
    const { size = 24, min = 20, weight = 500, fill = this.p.ink, accent = fill,
      lines = 1, leading = 1.25, tracking = -0.02 } = style;
    const runs = parseEmphasis(text).map(r => ({ text: r.text, fill: r.em ? accent : fill, weight, em: r.em }));
    const fit = fitText({ runs, phrase:style.phrase, maxWidth: w, maxHeight: h, maxLines: lines, size, minSize: min,
      lineHeight: leading, tracking });
    return { ...fit, tracking, text };
  }

  put(part, fit, x, y, w, h, style = {}) {
    const { align = 'left', vertical = 'middle', anim, container } = style;
    const top = round(y + (vertical === 'top' ? 0 : vertical === 'bottom' ? h - fit.height : (h - fit.height)/2));
    const id = this.name + '.' + part;
    if (fit.truncated) this.issues.push({ code: 'truncated', id, detail: fit.text });
    if (!fit.lines.length) return;
    const missing = uncoveredChars(fit.lines.flatMap(l => l.runs.map(r => r.text)).join(''));
    if (missing.length) this.issues.push({ code: 'uncovered', id, detail: missing.join('') });
    this.add(part, { type: 'text', x, y: top, w, h: fit.height, align, size: fit.size,
      lineHeight: fit.lineHeight, tracking: fit.tracking,
      lines: fit.lines.map(l => ({ y: round(top + l.baseline), w: l.w, runs: l.runs })) }, anim, container);
  }

  text(part, text, x, y, w, h, style = {}) {
    if (!text) return;
    const fit = this.fit(text, w, h, style);
    this.put(part, fit, x, y, w, h, style);
    return fit;
  }
}


// Keep every possible backdrop safe for the three foreground colours. This
// also holds when a long heading reaches the edge of a clipped shape.
export function wash(p,tone,strength) {
  const rgb = hex => hex.slice(1).match(/../g).map(channel=>parseInt(channel,16));
  const light = channels => channels.map(v=>v/255)
    .map(v=>v<=0.04045 ? v/12.92 : ((v+0.055)/1.055)**2.4)
    .reduce((sum,v,i)=>sum+v*[0.2126,0.7152,0.0722][i],0.05);
  const start = rgb(p.bg);
  const foregrounds = [p.ink,p.muted,p.accent].map(color=>light(rgb(color)));
  const target = tone==='accent' ? (foregrounds[0]>light(start) ? '#000000' : '#FFFFFF') :
    tone==='tint' ? '#FFFFFF' : p.accent;
  const end = rgb(target);
  for (let i=0;i<8;i++) {
    // Scale all three dark channels together to keep the paper's hue.
    const shade = start.map((v,j)=>Math.round(tone==='dark' ? v*(1+strength) : v+(end[j]-v)*strength));
    const luminance = light(shade);
    if (foregrounds.every(fg=>Math.max(fg/luminance,luminance/fg)>=4.5)) {
      return '#'+shade.map(v=>v.toString(16).padStart(2,'0')).join('').toUpperCase();
    }
    strength*=0.75;
  }
  return p.bg;
}

// Coordinates describe just the visible part of the paper or curve. In
// particular the control points stay inside the stage, including at a fold.
const cuts = {
  cover: [
    ['M',1088,0,'C',775,188,1040,541,652,720,'L',1280,720,'L',1280,0,'Z'],
    ['M',1280,360,'C',1204,585,1073,652,887,720,'L',1280,720,'Z']
  ],
  statement: [['M',0,0,'L',597,0,'C',320,225,750,533,382,720,'L',0,720,'Z']],
  dialog: [
    ['M',0,404,'C',162,451,238,573,245,720,'L',0,720,'Z'],
    ['M',1280,0,'L',916,0,'C',970,157,1078,221,1280,248,'Z']
  ],
  flow: [['M',0,636,'C',462,636,865,584,1280,215,'L',1280,720,'L',0,720,'Z']],
  equation: [['M',1280,0,'L',1182,0,'L',618,720,'L',1280,720,'Z']],
  compare: [
    ['M',924,0,'L',1280,0,'L',1280,360,'Z'],
    ['M',1050,0,'L',1280,0,'L',1280,230,'Z']
  ],
  steps: [['M',1280,54,'C',1037,167,1154,552,565,720,'L',1280,720,'Z']],
  timeline: [['M',0,720,'L',0,405,'C',341,650,787,702,1280,461,'L',1280,720,'Z']],
  checklist: [['M',1128,0,'L',1280,0,'L',1280,720,'L',592,720,'Z']],
  closing: [
    ['M',1280,0,'L',1280,720,'L',348,720,'C',877,619,838,113,1196,0,'Z'],
    ['M',1280,251,'L',1280,720,'L',741,720,'C',1052,655,1219,481,1280,251,'Z']
  ]
};

function backdrop(c,slide) {
  c.group('bg',0,'none');
  const factor = {light:0.056,tint:0.38,dark:0.21,accent:0.105}[slide.tone];
  // The centred cover draws a full-width band based on its heading height.
  if (slide.kind==='cover' && slide.variant%3===2) return;
  const mirror = slide.kind==='cover' ? slide.variant%3===1 :
    slide.kind==='statement' ? slide.variant%2===0 : slide.variant%2;
  cuts[slide.kind].forEach((path,i)=>{
    let x=true;
    const data = path.map(v=>{
      if (typeof v!=='number') return v;
      const out = x && mirror ? 1280-v : v;
      x = !x;
      return out;
    });
    c.path('cut-'+i,data,wash(c.p,slide.tone,factor*(i ? 1.55 : 1)));
  });
}

export function header(c, slide, { footer }) {
  backdrop(c,slide);
  c.group('header', 0);
  const style = { size: 18, min: 18, weight: 700, fill: c.p.muted, tracking: 0 };
  c.text('footer', footer, margin, 31, 850, 26, style);
  c.text('number', indexLabel(slide.n), end-64, 31, 64, 26, { ...style, align: 'right' });
}

export function headFit(c, slide, w, size = 60, h = 142, lines = 2, subHeight = 68) {
  const style = { size, min: 36, weight: 800, accent: c.p.accent, leading: 1.16, lines };
  let title = c.fit(slide.title, w, h, style);
  let measure = w;
  if (title.truncated && w >= width) {
    for (const tracking of [-0.02,-0.05,-0.16]) {
      const wide = c.fit(slide.title, 1256, h, { ...style, tracking, lines: Math.max(lines, 3) });
      if (!wide.truncated) {
        title = wide;
        measure = 1256;
        break;
      }
    }
  }
  const subStyle = { size: 27, fill: c.p.muted, leading: 1.24, lines: Math.floor(subHeight/25) };
  let sub = c.fit(slide.sub, w, subHeight, subStyle);
  if (sub.truncated && w >= width) sub = c.fit(slide.sub, w, subHeight, { ...subStyle, tracking: -0.08 });
  const gap = slide.sub ? (size > 72 ? 24 : 12) : 0;
  return { title, sub, gap, measure, height: title.height + gap + sub.height, truncated: title.truncated || sub.truncated };
}

export function putHead(c, fit, x, y, w, align = 'left') {
  c.group('head', 0);
  c.put('title', fit.title, x-(fit.measure-w)/2, y, fit.measure, fit.title.height, { align, anim: 'rise' });
  c.put('sub', fit.sub, x, y + fit.title.height + fit.gap, w, fit.sub.height, { align });
  return y + fit.height;
}

export function standardHead(c, slide, align = 'left', open = false) {
  const fit = headFit(c, slide, width);
  return Math.max(open && !slide.sub ? 178 : 204, putHead(c, fit, margin, 88, width, align) + 28);
}

export function count(c, slide) {
  return Math.max(1,slide.plannedItems,c.complete ? slide.items.length : 0);
}

// A worker may send more items than announced. Reserve the announced geometry
// throughout streaming and include surplus items on the final reflow.
export function visible(c, slide) {
  return c.complete ? slide.items : slide.items.slice(0, slide.plannedItems);
}

// Centre visible type from the first cap to the last baseline. The two
// outer half-leadings need not be equal, especially with different sizes.
export function blockTop(cy, first, last = first, lastOffset = 0) {
  if (!first.lines.length) return cy;
  const top = first.lines[0].baseline - capHeight(first.size);
  const base = last.lines.length ? lastOffset + last.lines.at(-1).baseline : first.lines.at(-1).baseline;
  return cy - (top + base)/2;
}

// Keep the original line boxes and breaks when the final pass harmonises
// sizes. Anchor the first cap and last baseline, or centre a lone title.
function rowText(fit, size, fill, anchor) {
  const shift = capHeight(fit.size-size)*anchor;
  const lines = fit.lines.map(line=>({
    baseline:line.baseline-shift, w:round(line.w*size/fit.size),
    runs:line.runs.map(run=>({...run,fill}))
  }));
  return {...fit,size,lines};
}

export function rowType(c,items,w,row,n,options={}) {
  const title = { size:n<=3 ? 46 : n===4 ? 42 : 32, weight:800, leading:1.15, lines:2, ...options };
  const desc = { size:n<=3 ? 34 : n===4 ? 28 : 25, leading:1.18,lines:2,...options,phrase:false };
  // Allow four units for the card inset and ten for visible padding on
  // both edges. Credit only the outer leading of the smallest legal type.
  function fitRow(item, compact) {
    const a = compact ? {...title,leading:1.04} : title;
    const b = compact ? {...desc,leading:1.04} : desc;
    const minTitle = 20*a.leading, minDesc = 20*b.leading;
    const leading = (minTitle+minDesc)/2-capHeight(20);
    const room = row-28.1+leading;
    const spare = room-minTitle-minDesc*(compact ? 2 : 1);
    if (compact && spare<0) return null;
    const gap = Math.min(16,Math.max(3,Math.floor((row-62)*0.17)),Math.max(0,spare));
    // Give a four-row heading the larger share of the spare height.
    // Keep enough for a whole detail line and retry compactly if it wraps.
    const share = compact ? 1 : n===4 ? 0.68 : 0.5;
    const height = minTitle+Math.max(0,spare-gap)*share;
    let head = c.fit(item.title,w,height,a);
    const expanded = a.phrase && head.truncated ?
      Math.max(height,room-(item.desc ? gap+minDesc : 0)) : height;
    if (expanded>height) head = c.fit(item.title,w,expanded,a);
    if (head.truncated && (w<800 || a.phrase)) {
      const tight = c.fit(item.title,w,expanded,{...a,tracking:-0.13});
      if (!tight.truncated) head = tight;
    }
    const detailH = Math.max(minDesc,room-gap-head.height);
    const size = n===4 ? Math.max(20,Math.floor(head.size*0.74)) : head.size;
    const body = c.fit(item.desc,w,detailH,{...b,size:Math.min(size,b.size)});
    return {head,body,offset:head.height+gap};
  }
  const rows = items.map(item=>{
    const normal = fitRow(item,false);
    const needsTitle = title.phrase && normal.head.truncated;
    if (needsTitle || normal.body.truncated || (item.desc?.includes('\n') && normal.body.lines.length<2)) {
      const compact = fitRow(item,true);
      if (compact && !compact.head.truncated && !compact.body.truncated &&
          (needsTitle || compact.body.lines.length===2)) return compact;
    }
    return normal;
  });
  const heading = uniform(c,rows.map(r=>r.head));
  const detail = uniform(c,rows.map(r=>r.body));
  return (i,x,cy,ink,muted,container=null)=>{
    const {head,body,offset} = rows[i];
    const y = blockTop(cy,head,body,offset);
    const a = rowText(head,heading ?? head.size,ink,body.lines.length ? 1 : 0.5);
    const b = rowText(body,detail ?? body.size,muted,0);
    c.put('title',a,x,y,w,a.height,{container});
    c.put('desc',b,x,y+offset,w,b.height,{container});
  };
}

export function uniform(c, fits) {
  return c.complete && fits.length ? Math.min(...fits.map(f => f.size)) : undefined;
}
