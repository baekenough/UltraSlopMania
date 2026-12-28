import { bottom, count, end, headFit, margin, putHead, standardHead, uniform, visible, width } from './shared.mjs';

/** @param {import('./shared.mjs').Canvas} c @param {import('../types.mjs').SlideSpec} slide */
export function flow(c, slide) {
  const n = count(c, slide);
  const items = visible(c,slide);
  const column = n===5 ? 240 : width/n;
  const vertical = slide.variant % 2 === 1;
  const sideHead = vertical && headFit(c,slide,482,62,359,5,147);
  const split = vertical && !sideHead.truncated;
  const top = split ? 91 : standardHead(c,slide,vertical ? 'left' : 'center',true);
  if (split) putHead(c,sideHead,margin,372-sideHead.height/2,482);
  const row = (bottom-top)/n;
  const style = { phrase:true,weight:800, size:n <= 3 ? 44 : n === 4 ? 38 : 32, lines:2, leading:1.18, tracking:n===5 ? -0.05 : -0.02 };
  const spine = split ? 731 : 339;
  const w = vertical ? end-spine-88 : column-24.1;
  const h = vertical ? row-8 : 96;
  const fits = items.map(i => c.fit(i.label,w,h,style));
  const commonSize = uniform(c,fits);
  const radius = vertical ? Math.min(68,row*0.343) :
    Math.min(154,column*0.375,(bottom-top-126)/2);
  // Anchor the axis using one-and-a-half lines of label space. Even a
  // two-line caption on a tall heading ends above the 40-unit safe area.
  const mid = (top+bottom-96)/2;
  const at = i => vertical ? [spine,top+row*(i+0.5)] : [640+column*(i-(n-1)/2),mid];
  items.forEach((item,i) => {
    const [x,y] = at(i);
    const key = item.accent || (i === n-1 && !items.slice(0,i).some(it => it.accent));
    c.item(i,key ? 'grow' : 'fade');
    if (i > 0) {
      const [px,py] = at(i-1);
      // Allow for both round caps and the one-unit outline on plain nodes.
      const stroke = vertical ? 3 : 6;
      const d = radius + stroke/2 + 3.5;
      if (vertical) c.line('link',px,py+d,x,y-d,c.p.muted,stroke,'end');
      else c.line('link',px+d,py,x-d,y,c.p.ink,stroke,'end');
    }
    const ring = c.ellipse('node',x,y,radius,radius,key ? c.p.accent : c.p.card,
      key ? null : c.p.line,key ? 0 : 2);
    c.icon('icon',item.icon,x,y,radius*1.15,key ? c.p.onAccent : c.p.cardInk,ring,key ? 'grow' : 'draw');
    const tx = vertical ? spine+88 : x-w/2;
    const ty = vertical ? y-h/2 : mid+radius+25;
    const size = commonSize ?? fits[i].size;
    c.text('label',item.label,tx,ty,w,h,{ ...style, size, vertical:vertical ? 'middle' : 'top',
      align:vertical ? 'left' : 'center', fill:key && size >= 32 ? c.p.accent : c.p.ink });
  });
}
