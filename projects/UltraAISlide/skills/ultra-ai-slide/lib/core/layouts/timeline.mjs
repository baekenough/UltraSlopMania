import { blockTop, bottom, captionSlot, count, detailSize, end, inkWidth, levels, margin, rhythm, rowType, standardHead, visible } from './shared.mjs';

/** @param {import('./shared.mjs').Canvas} c @param {import('../types.mjs').SlideSpec} slide */
export function timeline(c, slide) {
  const left = slide.headingAlign==='left';
  const n = count(c,slide);
  const items = visible(c,slide);
  // A surplus item can reduce the pitch but must not rotate the timeline.
  const horizontal = !(slide.variant%2) && slide.plannedItems<=4;
  const top = standardHead(c,slide,true);
  const h = bottom-top;
  const row = h/n;
  const step = Math.min(514,(n===5 ? 1220 : 1160)/n);
  // Reserve one separate baseline per column for words too wide even at
  // the minimum description size. Existing captions never need to move.
  const tail = Math.max(186,121+n*rhythm.description);
  const r = Math.min(n<=3 ? 108 : 88,(h-Math.max(202,tail))/2);
  const axis = Math.min(top+h/2-68,bottom-r-tail);
  if (!items.length) return;
  const requested = items.findIndex(item=>item.accent);
  const scale = levels(c,n<=3 ? 48 : 38,n<=3 ? 36 : 30);
  const mark = horizontal ? r : Math.min(row*(left ? 0.4 : 0.34),left ? 82 : 86);
  if (!horizontal) {
    // The longest row sets the final span. Use the first row as the
    // live anchor, with space for another indivisible word on the right.
    const inset = mark+rhythm.gap;
    if (left) {
      const x = margin+mark+1.5;
      const write = inlineMoments(c,items,x+inset,row,n);
      items.forEach((item,i)=>{
        const y = top+row*(i+0.5);
        station(c,item,i,x,y,mark,i===requested,0,row);
        write(i,y,i===requested ? c.p.accent : c.p.ink);
      });
      return;
    }
    const measured = rowType(c,items,900,row,n);
    const longest = c.complete ? Math.max(...items.map((_,i)=>measured.width(i))) : measured.width(0);
    const x = Math.min(end-inset-696,640+(mark-inset-longest)/2);
    const measure = end-x-inset;
    const write = rowType(c,items,measure,row,n);
    items.forEach((item,i)=>{
      const y = top+row*(i+0.5);
      const key = i===requested;
      station(c,item,i,x,y,mark,key,0,row);
      write(i,x+inset,y,key ? c.p.accent : c.p.ink,c.p.muted,null,measure);
    });
    return;
  }
  const label = { size:scale.title,weight:800,lines:2,leading:1.16,tracking:n===5 ? -0.04 : -0.02 };
  const desc = { size:Math.max(rhythm.description,scale.desc),min:rhythm.description,leading:1.15,lines:2 };
  const pitch = left && n>1 ? (end-margin-2*r-3)/(n-1) : step;
  const slots = items.map((item,i) => {
    const x = 640+(i-(n-1)/2)*pitch;
    const y = axis;
    const labelW = left ? (n===5 ? 1220 : 1128)/n-24.1 : step-24.1;
    const anchor = left ? 640+(i-(n-1)/2)*(labelW+24.1) : x;
    const labelH = 56;
    const initialHead = c.fit(item.label,labelW,labelH,label);
    const name = initialHead.size<rhythm.description ? {...label,tracking:left ? -0.16 : -0.12,leading:1.06} : label;
    const headSize = c.fit(item.label,labelW,labelH,name).size;
    const w = labelW;
    const descRoom = 84;
    const initial = c.fit(item.desc,w,descRoom,desc);
    const regular = initial.truncated ?
      {...desc,tracking:-0.06,lines:3,leading:1.06} : desc;
    const normal = c.fit(item.desc,w,descRoom,regular);
    const wide = normal.truncated;
    const descW = wide ? 864 : w;
    const descH = wide ? rhythm.description : descRoom;
    const cx = wide ? Math.min(1204-descW/2,Math.max(76+descW/2,x)) : anchor;
    const offset = wide ? 86+rhythm.description*i : 0;
    const body = wide ? { ...desc,leading:1,lines:1 } : regular;
    const bodySize = wide ? c.fit(item.desc,descW,descH,body).size : normal.size;
    return {x,y,cx,anchor,labelW,labelH,name,descW,descH,body,headSize,bodySize,offset};
  });
  const heading = Math.min(label.size,...slots.map(s=>s.headSize));
  const detail = Math.max(rhythm.description,detailSize(heading,Math.min(desc.size,...slots.map(s=>s.bodySize))));
  items.forEach((item,i) => {
    const {x,y,cx,anchor,labelW,labelH,name,descW,descH,body,headSize,bodySize,offset} = slots[i];
    const key = i===requested;
    const titleSize = c.complete ? heading : headSize;
    const textSize = c.complete ? detail : Math.max(rhythm.description,detailSize(headSize,bodySize));
    station(c,item,i,x,y,mark,key,pitch,0);
    const fill = key && titleSize>=32 ? c.p.accent : c.p.ink;
    const paragraph = c.fit(item.desc,descW,descH,{...body,size:textSize,fill:c.p.muted});
    const base = y+r+22;
    const title = c.fit(item.label,labelW,labelH,{...name,size:titleSize,fill});
    const ink = Math.max(inkWidth(title),offset ? 0 : inkWidth(paragraph));
    const slot = left ? captionSlot(x,anchor,labelW,ink) : {x:anchor-labelW/2,span:labelW};
    c.put('label',title,slot.x,base,slot.span,labelH,{align:'center'});
    c.put('desc',paragraph,offset ? cx-descW/2 : slot.x,base+labelH+9+offset,
      offset ? descW : slot.span,paragraph.height,{align:'center'});
  });
}

function station(c,item,i,x,y,mark,key,dx,dy) {
  c.item(i,key ? 'grow' : 'fade');
  const linkStroke = 5, rim = 3;
  const d = mark+(linkStroke+rim)/2+3;
  if (i) c.line('link',x-dx+(dx ? d : 0),y-dy+(dy ? d : 0),
    x-(dx ? d : 0),y-(dy ? d : 0),c.p.line,linkStroke);
  const node = c.ellipse('mark',x,y,mark,mark,key ? c.p.accent : c.p.card,
    key ? c.p.accent : c.p.line,rim,'grow');
  c.icon('icon',item.icon,x,y,mark*1.17,key ? c.p.onAccent : c.p.cardInk,node,'draw');
}

// One fixed time column and one description column. Reserve an eleven-letter
// label at the minimum even before the later stations have arrived.
function inlineMoments(c,items,x,row,n) {
  const scale = levels(c,n<=3 ? 50 : 42,40);
  const label = {size:scale.title,weight:800,lines:2,leading:1.08};
  const detail = {size:Math.max(26,scale.desc),min:26,lines:2,leading:1.1,fill:c.p.muted};
  const limit = Math.min(260,end-x-32-656);
  const height = row-20;
  const first = c.fit(items[0].label,limit,height,label);
  const span = first.lines.length>1 || first.truncated || first.size<scale.title ?
    limit : Math.max(184,inkWidth(first));
  const dx = span+32, space = end-x-dx;
  const rows = items.map(item=>{
    let name = c.fit(item.label,span,height,label);
    if (name.size<33 || name.truncated) name=c.fit(item.label,span,height,{...label,tracking:-0.16});
    if (name.size<26 || name.truncated) name=c.fit(item.label,span,height,{...label,tracking:-0.2});
    const style = {...detail,size:Math.max(26,detailSize(name.size,detail.size))};
    let desc = c.fit(item.desc,space,height,style);
    if (desc.truncated) desc=c.fit(item.desc,space,height,{...style,tracking:-0.16});
    return {item,name,desc};
  });
  const titleSize = Math.min(...rows.map(r=>r.name.size));
  const descSize = Math.min(...rows.map(r=>r.desc.size));
  return (i,y,ink)=>{
    const {item,name,desc} = rows[i];
    const title = c.fit(item.label,span,height,{...label,tracking:name.tracking,size:c.complete ? titleSize : name.size,fill:ink});
    const body = c.fit(item.desc,space,height,{...detail,tracking:desc.tracking,size:c.complete ? descSize : desc.size});
    c.put('label',title,x,blockTop(y,title),span,title.height,{align:'right'});
    c.put('desc',body,x+dx,blockTop(y,body),space,body.height);
  };
}
