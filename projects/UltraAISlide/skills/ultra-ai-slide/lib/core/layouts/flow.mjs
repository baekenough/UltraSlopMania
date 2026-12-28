import { bottom, captionSlot, count, dominant, end, inkWidth, sideTitle, levels, margin, putHead, standardHead, uniform, visible, width } from './shared.mjs';

/** @param {import('./shared.mjs').Canvas} c @param {import('../types.mjs').SlideSpec} slide */
export function flow(c, slide) {
  const n = count(c, slide);
  const items = visible(c,slide);
  const left = slide.headingAlign==='left';
  const column = n===5 ? 240 : width/n;
  const vertical = slide.variant % 2 === 1;
  const sideHead = vertical && sideTitle(c,slide,482);
  const split = !!sideHead;
  const top = split ? 91 : standardHead(c,slide,true);
  if (split) putHead(c,sideHead,margin,margin,482);
  const row = (bottom-top)/n;
  const style = { phrase:true,weight:800, size:levels(c,n<=3 ? 46 : n===4 ? 40 : 34).title, lines:2, leading:1.18, tracking:n===5 ? -0.05 : -0.02 };
  const radius = vertical ? Math.min(68,row*0.343) :
    Math.min(154,column*0.375,(bottom-top-126)/2);
  const spine = split ? 731 : left ? margin+radius+1 : 339;
  const w = vertical ? end-spine-88 : column-24.1;
  const h = vertical ? row-8 : 96;
  const fits = items.map(i => c.fit(i.label,w,h,style));
  const commonSize = uniform(c,fits);
  const pitch = left && n>1 ? (width-2*radius-2)/(n-1) : column;
  // Anchor the axis using one-and-a-half lines of label space. Even a
  // two-line caption on a tall heading ends above the 40-unit safe area.
  const mid = (top+bottom-96)/2;
  const at = i => vertical ? [spine,top+row*(i+0.5)] : [640+pitch*(i-(n-1)/2),mid];
  items.forEach((item,i) => {
    const [x,y] = at(i);
    const key = dominant(items,i,n);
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
    const tx = vertical ? spine+88 : 640+column*(i-(n-1)/2)-w/2;
    const ty = vertical ? y-h/2 : mid+radius+25;
    const size = commonSize ?? fits[i].size;
    const label = c.fit(item.label,w,h,{...style,size,fill:key && size>=32 ? c.p.accent : c.p.ink});
    const slot = left && !vertical ? captionSlot(x,tx+w/2,w,inkWidth(label)) : {x:tx,span:w};
    c.put('label',label,slot.x,ty,slot.span,h,{
      vertical:vertical ? 'middle' : 'top',align:vertical ? 'left' : 'center'
    });
  });
}
