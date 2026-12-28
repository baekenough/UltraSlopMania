import { resolveIcon } from '../icons.mjs';
import { artDecided } from '../art.mjs';
import { hero } from './cover.mjs';
import { blockTop, count, inkWidth, levels, margin, visible, width } from './shared.mjs';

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
  const box = hero(c,slide,{size:actions ? 110 : 102,leftArt:mirror,start,stop:518,image:actions ? 330 : 320});
  // A head reserves the box. The next line fills it once, never by swapping.
  if (!slide.art && (c.complete || artDecided(slide))) flourish(c,box,mirror,actions);
  const gap = 18;
  const slot = (width-gap*(n-1))/n;
  const left = slide.headingAlign==='left';
  // A lone action sits under the title, including a left-hand picture.
  const head = c.elements.find(e=>e.id==='head.title');
  let cursor = n===1 && head?.align==='left' ? head.x : margin;
  let nextRow = 524;
  let rows = false;
  items.forEach((item,i)=>{
    const hasIcon = resolveIcon(item.icon).name!=='circle';
    // Fit each card independently. A short action does not inherit the
    // width of a neighbour, including when that neighbour arrives later.
    const card = rows ? null : actionCard(c,item,n,slot,hasIcon);
    c.group('item-'+(i+1),0,'fade');
    if (!card) {
      // Long unbreakable words need more than a column. Use a separate
      // baseline under any cards already drawn, without moving them.
      rows = true;
      const pitch = (720-nextRow)/(n-i);
      actionRow(c,item,hasIcon,left,nextRow,pitch-5);
      nextRow += pitch;
      return;
    }
    const {w,h,y,title,description,start,offset} = card;
    const x = n===1 ? Math.min(cursor,margin+width-w) : left ? cursor : n===2 ? (i ? 640+gap/2 : 640-gap/2-w) :
      margin+i*(slot+gap)+(slot-w)/2;
    const cy = y+h/2;
    const container = c.rect('card',x,y,w,h,c.p.accent,22);
    const ink = c.p.onAccent;
    if (hasIcon) c.icon('icon',item.icon,x+43,cy,42,ink,container,'draw');
    const top = description ? blockTop(cy,title,description,offset) : blockTop(cy,title);
    c.put('text',title,x+start,top,w-start-54,title.height,{container});
    if (description) c.put('desc',description,x+start,top+offset,w-start-54,description.height,{container});
    c.line('next',x+w-47,cy,x+w-20,cy,ink,3.8,'end');
    cursor += w+gap;
    nextRow = Math.max(nextRow,y+h+4);
  });
}

function actionCard(c,item,n,slot,hasIcon) {
  const start = hasIcon ? 82 : 24;
  const room = slot-start-54;
  const fill = c.p.onAccent;
  const size = levels(c,item.desc ? (n===1 ? 40 : 35) : n===3 ? 31 : 35).title;
  const title = c.fit(item.text,room,98,{phrase:true,size,weight:800,lines:2,leading:1.15,fill});
  if (title.truncated && Array.from(item.text).length<=16) return null;
  const h = n===3 ? 102 : 122;
  const y = n===3 ? 526 : 539;
  const offset = title.height+5;
  let description;
  if (item.desc) {
    const detail = Math.min(n===1 ? 30 : 27,Math.floor(title.size/1.25));
    if (detail<26 || title.truncated) return null;
    description = c.fit(item.desc,room,h-offset-13,{size:detail,min:26,weight:500,lines:2,leading:1.08,fill});
    if (description.truncated) return null;
  }
  const content = Math.max(inkWidth(title),description ? inkWidth(description) : 0);
  const w = Math.min(slot,Math.ceil(start+content+54+Math.min(24,content*0.1)));
  return {w,h,y,title,description,start,offset};
}

// In a compact row, give the caption the width left by the actual heading.
// Reserve space for a full 32-character description even with an icon.
function actionRow(c,item,hasIcon,left,y,h) {
  const start = hasIcon ? 50 : 16;
  const room = width-start-40;
  const fill = c.p.onAccent;
  const gap = item.desc ? 16 : 0;
  const height = Math.min(h-1,Math.max(26,(h-20)*1.36));
  const size = levels(c,Math.min(36,Math.floor(height))).title;
  const style = {phrase:true,size,weight:800,lines:1,leading:1,fill};
  const caption = {size:26,min:26,weight:500,lines:1,leading:1,fill};
  let title, description;
  for (const tracking of [-0.02,-0.08,-0.14,-0.19]) {
    const reserve = item.desc ? inkWidth(c.fit(item.desc,room-50,30,{...caption,tracking})) : 0;
    title = c.fit(item.text,Math.max(48,room-gap-reserve),height,{...style,tracking});
    if (!item.desc) break;
    description = c.fit(item.desc,room-inkWidth(title)-gap,30,{...caption,tracking});
    if (!description.truncated && !title.truncated && title.size>=Math.min(33,size)) break;
  }
  const nameW = inkWidth(title);
  const w = Math.min(width,start+nameW+gap+(description ? inkWidth(description) : 0)+40);
  const x = left ? margin : 640-w/2;
  const cy = y+h/2;
  const container = c.rect('card',x,y,w,h,c.p.accent,Math.min(h/3,18));
  if (hasIcon) c.icon('icon',item.icon,x+24,cy,26,fill,container,'draw');
  c.put('text',title,x+start,blockTop(cy,title),nameW,title.height,{container});
  if (description) c.put('desc',description,x+start+nameW+gap,blockTop(cy,description),
    inkWidth(description),description.height,{container});
  c.line('next',x+w-30,cy,x+w-12,cy,fill,3,'end');
}
