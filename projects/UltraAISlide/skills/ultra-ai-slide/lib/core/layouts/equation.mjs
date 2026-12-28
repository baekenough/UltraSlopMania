import { blockTop, bottom, count, end, margin, standardHead, uniform, visible, width } from './shared.mjs';

/** @param {import('./shared.mjs').Canvas} c @param {import('../types.mjs').SlideSpec} slide */
export function equation(c, slide) {
  const n = count(c, slide);
  const items = visible(c,slide);
  const asymmetric = slide.variant % 2 === 1;
  const top = standardHead(c,slide,asymmetric ? 'center' : 'left');
  const gap = n === 4 ? 60 : 84;
  const total = width-gap*(n-1);
  const extra = asymmetric && n > 1 ? Math.min(68,Math.max(0,(total/n-222)*(n-1))) : 0;
  const regular = (total-extra)/n;
  const boxes = items.map((item,i) => {
    const key = item.accent || item.op === '=' || item.op === '≈' || i === n-1;
    const x = margin+i*(regular+gap);
    const w = i === n-1 ? end-x : regular;
    const inner = w-24;
    const valueStyle = { size:n===2 ? 118 : n===4 ? 62 : 94,weight:800,leading:1.1 };
    const unitStyle = { size:30,weight:700 };
    const unit = item.unit ? c.fit(item.unit,inner,40,unitStyle) : null;
    const full = c.fit(item.value,inner,132,valueStyle);
    const spacing = unit ? 7 : 0;
    const reserve = unit ? Math.ceil(unit.lines[0]?.w ?? 0) + spacing : 0;
    const inline = c.fit(item.value,inner-reserve,132,valueStyle);
    const stack = unit && (inline.truncated || inline.size < full.size*0.72 || inline.size < 40);
    const labelStyle = { size:n<=3 ? 36 : 30,lines:2,leading:1.22,weight:700 };
    let label = c.fit(item.label,inner,62,labelStyle);
    const lw = label.truncated ? w-10 : inner;
    if (label.truncated) {
      labelStyle.tracking = -0.07;
      label = c.fit(item.label,lw,62,labelStyle);
    }
    const value = stack ? full : inline;
    const content = value.height + (stack ? unit.height+4 : 0) + label.height + 20;
    const target = n===4 ? (key ? 218 : 196) : (key ? 330 : 294);
    const h = Math.min(bottom-top-16,Math.max(target,content+32));
    const y = (bottom+top-h)/2;
    return { item,x,y,w,h,inner,key,valueStyle,stack,unit,gap:spacing,labelStyle,label,lw,value };
  });
  const size = uniform(c, boxes.map(b => b.value));
  const labelSize = uniform(c, boxes.map(b => b.label));
  boxes.forEach((b,i) => {
    const { item,x,y,w,h,inner,key,unit,stack } = b;
    c.item(i,key ? 'grow' : 'fade');
    if (i) c.text('operator',item.op,x-gap+2,y+h/2-47,gap-4,94,{
      size:n===4 ? 46 : 58, weight:700,align:'center',fill:c.p.muted,anim:'fade'
    });
    const container = c.rect('tile',x,y,w,h,key ? c.p.accent : c.p.card,22);
    const fill = key ? c.p.onAccent : c.p.cardInk;
    const muted = key ? fill : c.p.cardMuted;
    const uw = unit?.lines[0]?.w ?? 0;
    const row = c.fit(item.value,inner-(stack ? 0 : uw+b.gap),132,{ ...b.valueStyle,fill,size:size ?? b.value.size });
    const vw = row.lines[0]?.w ?? inner;
    const block = row.height + (stack ? unit.height+4 : 0);
    const center = x+w/2;
    const valueX = center-(vw+(stack ? 0 : uw+b.gap))/2;
    const caption = c.fit(item.label,b.lw,62,{...b.labelStyle,size:labelSize ?? b.label.size,fill:muted});
    const space = caption.height ? Math.min(20,Math.max(10,row.size*0.17)) : 0;
    const valueY = caption.lines.length ? blockTop(y+h/2,row,caption,block+space) :
      stack ? blockTop(y+h/2,row,unit,row.height+4) : blockTop(y+h/2,row);
    c.put('value',row,valueX,valueY,vw,row.height,{container});
    if (unit) {
      const ux = stack ? center-uw/2 : valueX+vw+b.gap;
      const uy = stack ? valueY+row.height+4 : valueY+row.lines[0].baseline-unit.lines[0].baseline;
      c.text('unit',item.unit,ux,uy,uw+0.01,unit.height,{size:unit.size,weight:700,fill,container});
    }
    c.put('label',caption,x+(w-b.lw)/2,valueY+block+space,b.lw,caption.height,{align:'center',container});
  });
}
