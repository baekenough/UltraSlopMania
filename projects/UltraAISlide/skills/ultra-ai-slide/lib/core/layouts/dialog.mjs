import { bottom, count, end, levels, margin, rhythm, standardHead, uniform, visible, width } from './shared.mjs';
import { measureText } from '../measure.mjs';

// Keep the contour of the head unbroken. A bun and a pair of round
// glasses distinguish the two speakers even at the smallest avatar size.
function portrait(c, x, y, r, right) {
  const face = right ? c.p.onAccent : c.p.bg;
  const coat = right ? c.p.accent : c.p.ink;
  const at = (dx,dy) => [x+r*dx,y+r*dy];
  c.ellipse('avatar',x,y,r,r,coat);
  c.path('collar',['M',...at(-0.62,0.56),'C',...at(-0.44,0.2),...at(0.44,0.2),...at(0.62,0.56),
    'C',...at(0.34,0.92),...at(-0.34,0.92),...at(-0.62,0.56),'Z'],face);
  if (right) c.ellipse('bun',...at(0.29,-0.56),r*0.22,r*0.22,face);
  c.ellipse('face',...at(0,-0.2),r*0.475,r*0.47,face);
  const direction = right ? -1 : 1;
  for (const side of [-1,1]) {
    const ex = 0.055*direction+side*0.18;
    if (!right) c.ellipse('lens-'+side,...at(ex,-0.24),r*0.124,r*0.124,null,coat,r*0.06);
    else c.ellipse('eye-'+side,...at(ex,-0.24),r*0.053,r*0.067,coat);
  }
  if (!right) c.line('bridge',...at(0,-0.24),...at(0.11,-0.24),coat,r*0.064);
  const dx = direction*0.05;
  c.path('smile',['M',...at(dx-0.12,-0.015),'C',...at(dx-0.07,0.08),...at(dx+0.07,0.08),...at(dx+0.12,-0.015)],
    null,coat,r*0.065);
}

/** @param {import('./shared.mjs').Canvas} c @param {import('../types.mjs').SlideSpec} slide */
export function dialog(c, slide) {
  const n = count(c,slide);
  const items = visible(c,slide);
  const inset = slide.variant%2;
  const top = standardHead(c,slide);
  const row = (bottom-top)/n;
  const style = { size:levels(c,n<=2 ? 48 : n===3 ? 44 : n===4 ? 36 : 30).title, weight:700, leading:1.18, lines:2 };
  const nameSize = n<=3 ? 24 : n===4 ? 21 : 18;
  const r = Math.min(n<=3 ? 37 : 29,(row-nameSize*1.2-10)/2);
  const pad = n<=3 ? 26 : 22;
  const slots = items.map(item => {
    const nameW = measureText(item.who,{size:nameSize,weight:700});
    const who = Math.ceil(Math.max(2*r+8,nameW+4));
    const max = width-who-34-pad*2;
    const h = row-(n<=3 ? 46 : 24);
    const preferred = Math.min(Math.floor(rhythm.bubble*1280)-pad*2,max);
    const w = c.fit(item.text,preferred,h,style).truncated ? max : preferred;
    return { who,w,h,fit:c.fit(item.text,w,h,style) };
  });
  const size = uniform(c,slots.map(s=>s.fit)) ?? style.size;
  items.forEach((item,i) => {
    const {who,w,h} = slots[i];
    const right = item.side==='right';
    const fill = right ? c.p.onAccent : c.p.cardInk;
    const body = c.fit(item.text,w,h,{...style,size,fill});
    const bw = Math.min(w,Math.max(0,...body.lines.map(l=>l.w)))+pad*2;
    const bh = Math.min(row-10,Math.max(Math.min(row*0.74,124),body.height+row*0.22));
    const offset = slide.headingAlign==='left' ? (right && inset ? Math.min(48,Math.max(0,width-who-34-bw)) : 0) : Math.min(inset ? 138 : n<=3 ? 41 : 8,Math.max(0,width-who-34-bw));
    const avatarX = right ? end-offset-who/2 : margin+offset+who/2;
    const x = right ? end-offset-who-34-bw : margin+offset+who+34;
    const cy = top+row*(i+0.5);
    const y = cy-bh/2;
    const color = right ? c.p.accent : c.p.card;
    const dir = right ? 1 : -1;
    const edge = right ? x+bw : x;
    c.item(i,right ? 'from-right' : 'from-left');
    const ay = cy-(item.who ? nameSize*0.65 : 0);
    portrait(c,avatarX,ay,r,right);
    if (item.who) c.text('who',item.who,avatarX-who/2,ay+r+2,who,nameSize*1.2,{
      size:nameSize,min:18,weight:700,align:'center',leading:1.18
    });
    const a = Math.min(16,bh/4);
    c.path('tail',['M',edge-dir*6,cy-a,'L',edge+dir*19,cy+a*0.5,'L',edge-dir*6,cy+a,'Z'],color);
    const container = c.rect('bubble',x,y,bw,bh,color,Math.min(26,bh/3));
    c.put('text',body,x+pad,y,bw-pad*2,bh,{container});
  });
}
