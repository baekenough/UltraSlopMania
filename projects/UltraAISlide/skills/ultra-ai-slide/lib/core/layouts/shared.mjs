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
    // Keep the deck's left anchor even when one long word needs
    // most of the outer margin. Centred headings can use both margins.
    const broad = slide.headingAlign==='center' || ['cover','statement','closing'].includes(slide.kind) ? 1256 : 1196;
    for (const tracking of [-0.02,-0.05,-0.16,-0.2]) {
      const wide = c.fit(slide.title, broad, h, { ...style, tracking, lines: Math.max(lines, 3) });
      if (!wide.truncated) {
        title = wide;
        measure = broad;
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
  c.put('title', fit.title, align==='left' ? x : x-(fit.measure-w)/2, y, fit.measure, fit.title.height, { align, anim: 'rise' });
  c.put('sub', fit.sub, x, y + fit.title.height + fit.gap, w, fit.sub.height, { align });
  return y + fit.height;
}

// All content kinds share one top edge and alignment. Permit a sidebar
// only on a left-aligned deck, without a staircase of single-word lines.
export function sideTitle(c,slide,w) {
  if (slide.headingAlign==='center' || slide.title.split('\n').length>3) return null;
  const fit = headFit(c,slide,w,64,323,3,137);
  if (fit.truncated || fit.title.size<54 || fit.title.lines.some(line=>
    line.runs.map(r=>r.text).join('').trim().split(/\s+/u).length<2)) return null;
  return fit;
}

export function standardHead(c,slide,open=false) {
  const dense = slide.plannedItems>=5 && ['timeline','steps','checklist'].includes(slide.kind);
  const compare = slide.kind==='compare';
  const compact = compare && slide.plannedItems>=3;
  const fit = dense ? headFit(c,slide,width,66,105,2,51) :
    compact ? headFit(c,slide,width,68,112,2,54) : headFit(c,slide,width,compare ? 68 : 66,compare ? 142 : 150);
  const gap = dense ? 10 : compact ? 10 : compare ? 16 : slide.plannedItems>=4 ? 17 : 26;
  const base = putHead(c,fit,margin,margin,width,slide.headingAlign ?? 'left');
  return Math.max(dense || (open && !slide.sub) ? 178 : 204,base+gap);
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

// One scale for every layout. Resolve it after the head has been fitted,
// before measuring any item. Extreme unbreakable tokens still use S6.
export const rhythm = Object.freeze({
  headline:1.35, label:1.25, description:26, fill:0.7, gap:32, bubble:0.62
});

export function levels(c, preferred=48, detail=38) {
  const head = c.elements.find(e=>e.id==='head.title');
  const title = Math.max(20,Math.min(preferred,Math.floor((head?.size ?? 64)/rhythm.headline)));
  return { title, desc:detailSize(title,detail) };
}

export function detailSize(title, preferred) {
  return Math.max(20,Math.min(preferred,Math.floor(title/rhythm.label)));
}

// An explicit choice takes precedence over the last item. Inspect only
// preceding siblings: another accent arriving later cannot repaint this one.
export function dominant(items,i,n) {
  return (items[i].accent || i===n-1) && !items.slice(0,i).some(item=>item.accent);
}

export const inkWidth = fit => Math.max(0,...fit.lines.map(line=>line.w));

// Keep a caption under its own station, within its allotted column. Outer
// stations may sit nearer the margin than the centre of their text column.
export function captionSlot(pin,center,room,ink) {
  const span = Math.min(room,ink);
  const x = Math.max(center-room/2,Math.min(pin-span/2,center+room/2-span));
  return {x,span};
}

// Prefer a shared edge. Shorten the measure when more than 30% would
// remain empty, and expand for a wide indivisible word before shrinking.
export function claim(ink, preferred, padding, limit=width) {
  return Math.min(limit,Math.max(ink+padding,Math.min(preferred,Math.floor(ink/rhythm.fill))));
}

export function rowType(c,items,w,row,n,options={}) {
  const scale = levels(c,n<=3 ? 48 : n===4 ? 42 : 38,n<=2 ? 38 : n===3 ? 36 : 32);
  const title = { size:scale.title,weight:800,lines:2,tracking:-0.04,...options };
  const desc = { size:Math.max(rhythm.description,scale.desc),min:rhythm.description,lines:2,tracking:-0.03 };
  const preferred = Math.min(17,Math.max(4,Math.floor((row-61)*0.19)));
  // Reserve 10 visible units plus the four-unit card inset. Try a more
  // compact leading before sacrificing a line, its hierarchy or its words.
  function fitRow(item,lines,details,leading) {
    const room = row-28.1+(leading-capHeight(1))*20;
    const spare = room-20*leading*(lines+details);
    if (spare < 0) return;
    const minimum = Math.ceil(rhythm.description*rhythm.label);
    const gap = details ? Math.min(preferred,Math.max(0,spare-(minimum-20)*lines*leading-
      (rhythm.description-20)*details*leading)) : 0;
    let maxSize = Math.ceil((room-gap)/leading/(lines+details/rhythm.label));
    if ((lines*maxSize+details*detailSize(maxSize,desc.size))*leading>room-gap+0.001) maxSize--;
    const space = room-gap-details*desc.min*leading;
    if (space<lines*20*leading) return;
    const size = Math.max(20,Math.min(title.size,maxSize,Math.floor(space/(lines*leading))));
    const height = Math.min(space,lines*size*leading+0.01);
    const name = item.title ?? item.label;
    let head = c.fit(name,w,height,{...title,size,leading,lines});
    if (head.truncated || head.size<rhythm.description*rhythm.label) {
      const tight = c.fit(name,w,height,{...title,size,leading,lines,tracking:head.truncated || head.size<desc.min ? -0.16 : -0.1});
      if (!tight.truncated && (head.truncated || tight.size>head.size)) head = tight;
    }
    if (head.size<desc.min && size>=desc.min && details) {
      const packed = c.fit(name,w,height,{...title,size:desc.min,leading,lines,tracking:-0.2});
      if (!packed.truncated && packed.size>head.size) head=packed;
    }
    const bodySize = Math.max(desc.min,detailSize(head.size,desc.size));
    const bodyHeight = room-gap-head.height;
    if (details && bodyHeight+0.001<desc.min*leading) return;
    const style = {...desc,size:bodySize,leading,lines:Math.max(1,details)};
    let body = c.fit(item.desc,w,bodyHeight,style);
    if (body.truncated) {
      // An indivisible word has to share the row with its leading mark.
      // Try the normal letter spacing first, then the compact measures.
      for (const tracking of [-0.09,-0.16,-0.2]) {
        body = c.fit(item.desc,w,bodyHeight,{...style,tracking});
        if (!body.truncated) break;
      }
    }
    const loss = Number(head.truncated)+Number(body.truncated);
    const joined = Number(name.includes('\n') && head.lines.length<2) +
      Number(item.desc.includes('\n') && body.lines.length<2);
    const tight = head.tracking < -0.1 || body.tracking < -0.1;
    const score = head.size + body.size*2 + gap*0.15 - loss*1000 - joined*100 -
      (tight ? 5 : 0) - (details && head.size<body.size ? 15 : 0);
    return {head,body,offset:head.height+gap,score,joined};
  }
  const rows = items.map(item=>{
    let best;
    const counts = item.desc ? [[1,1],[1,2],[2,1],[2,2]] : [[1,0],[2,0]];
    for (const [a,b] of counts) {
      for (const leading of [1.14,1.04]) {
        const fit = fitRow(item,a,b,leading);
        if (!fit) continue;
        if (!best || best.score<fit.score) best=fit;
        if (!fit.joined && fit.score>=0 && fit.head.size===title.size && fit.body.size===desc.size) return fit;
      }
    }
    // In a densely packed list, a shorter leading recovers the space
    // required by the caption without reducing its type below 26.
    if (item.desc && (!best || best.joined || best.body.truncated || best.head.truncated || best.head.tracking < -0.1 || best.head.size<best.body.size)) {
      for (const [a,b] of counts) {
        const compact = fitRow(item,a,b,0.94);
        if (compact && (!best || compact.score>best.score)) best = compact;
      }
    }
    return best;
  });
  const heading = uniform(c,rows.map(r=>r.head));
  const detail = uniform(c,rows.map(r=>r.body));
  function write(i,x,cy,ink,muted,container=null,span=write.width(i)) {
    const {head,body,offset} = rows[i];
    const y = round(blockTop(cy,head,body,offset));
    const a = rowText(head,heading ?? head.size,ink,body.lines.length ? 1 : 0.5);
    const b = rowText(body,detail ?? body.size,muted,0);
    c.put(items[i].label==null ? 'title':'label',a,x,y,span,a.height,{container});
    c.put('desc',b,x,y+offset,span,b.height,{container});
  }
  // Reserve roughly one short sentence of Korean at the planned scale.
  // Use fewer ems in a dense row, where the actual type will also shrink.
  write.measure = (row<100 ? 16 : 18)*Math.min(scale.desc,Math.floor(row/3.2));
  write.width = i=>Math.max(inkWidth(rows[i].head),inkWidth(rows[i].body));
  write.legible = i=>{
    const {head,body} = rows[i];
    return !head.truncated && !body.truncated && (!body.lines.length || head.size>=rhythm.label*body.size);
  };
  return write;
}

export function uniform(c, fits) {
  return c.complete && fits.length ? Math.min(...fits.map(f => f.size)) : undefined;
}
