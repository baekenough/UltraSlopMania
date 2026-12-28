import { artDecided } from '../art.mjs';
import { hero } from './cover.mjs';
import { count, margin, uniform, visible, width } from './shared.mjs';

// A single broad turn carries the eye from the last sentence to the actions.
// It occupies the same reserved space as a subject illustration.
function flourish(c,box,mirror,actions) {
  c.group('art',0,'draw');
  const scale = Math.min(box.w,box.h)/400;
  const at = (x,y) => [box.x+box.w/2+(mirror ? 200-x : x-200)*scale,box.y+box.h/2+(y-200)*scale];
  if (!actions) {
    c.path('check',['M',...at(54,203),'L',...at(155,305),'L',...at(350,87)],null,c.p.accent,40*scale);
    return;
  }
  c.path('turn',['M',...at(42,109),'C',...at(175,52),...at(354,121),...at(248,337)],
    null,c.p.accent,34*scale);
  c.path('tip',['M',...at(194,218),'L',...at(248,337),'L',...at(365,284)],null,c.p.accent,34*scale);
  c.line('stroke',...at(117,39),...at(114,17),c.p.accent,10*scale);
  c.line('echo',...at(67,50),...at(52,26),c.p.accent,10*scale);
}

/** @param {import('./shared.mjs').Canvas} c @param {import('../types.mjs').SlideSpec} slide */
export function closing(c,slide) {
  const mirror = slide.variant%2===1;
  const items = visible(c,slide);
  const n = count(c,slide);
  const actions = slide.plannedItems>0;
  // Keep the chip row clear even if an unannounced chip arrives. Without
  // planned actions, lower the block towards the centre of the full slide.
  const start = actions ? 90 : 170;
  const box = hero(c,slide,{size:102,leftArt:mirror,start,stop:518,image:actions ? 394 : 320});
  // A head reserves the box. The next line fills it once, never by swapping.
  if (!slide.art && (c.complete || artDecided(slide))) flourish(c,box,mirror,actions);
  const gap = 18;
  const w = (width-gap*(n-1))/n;
  const style = {phrase:true,size:n<=2 ? 35 : 31,weight:800,lines:2,leading:1.18,fill:c.p.onAccent};
  const size = uniform(c,items.map(item=>c.fit(item.text,w-136,98,style))) ?? style.size;
  items.forEach(({icon,text},i)=>{
    const x = margin+i*(w+gap);
    c.group('item-'+(i+1),0,'fade');
    const container = c.rect('card',x,539,w,122,c.p.accent,22);
    c.icon('icon',icon,x+45,600,42,c.p.onAccent,container,'draw');
    c.text('text',text,x+82,551,w-136,98,{...style,size,container});
    c.line('next',x+w-47,600,x+w-20,600,c.p.onAccent,3.8,'end');
  });
}
