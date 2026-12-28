import { bottom, claim, count, end, sideTitle, indexLabel, margin, putHead, rowType, standardHead, visible } from './shared.mjs';

// A centred stack with the leading mark inside each card, or a title
// column facing an open index and ruled entries. Long headings move above
// the index on the first frame, never in response to a later item.
export function list(c,slide) {
  const steps = slide.kind==='steps';
  const alternate = slide.variant%2===1;
  const n = count(c,slide);
  const items = visible(c,slide);
  const side = alternate && sideTitle(c,slide,318);
  const split = !!side;
  const top = split ? 86 : standardHead(c,slide);
  if (split) putHead(c,side,margin,margin,318);
  const row = (bottom-top)/n;
  const icon = Math.min(split ? 42 : n<=3 ? (steps ? 68 : 80) : 58,row*(steps ? 0.55 : 0.61));
  const badge = Math.min(split ? 42 : 52,row*0.49);
  const mark = steps ? (split ? 58 : Math.min(104,row*0.83)) : badge;
  const pad = split ? 14 : 24;
  const gap = split ? 18 : 22;
  const inset = pad + mark + (split ? 10 : 18) + icon + gap;
  const edge = split ? 414 : margin;
  const room = (split ? 1266 : end)-edge;
  if (!items.length) return;
  // The longest visible line sets one pair of edges, including the
  // highlighted card. While streaming, size the common column once and
  // reserve enough space for a later indivisible word at the S6 minimum.
  const available = room-inset-pad;
  // Limit reflow to one inset per edge for prose. An indivisible word
  // can still claim the full width before we condense or cut it.
  const limit = Math.min(available,696+2*pad);
  const measured = rowType(c,items,available,row,n,{phrase:steps});
  const longest = c.complete ? Math.max(...items.map((_,i)=>measured.width(i))) : measured.width(0);
  const reserve = Math.min(available,696);
  const desired = claim(inset+longest-pad,inset+measured.measure+pad,2*pad,room);
  const compact = longest>limit && rowType(c,items,limit,row,n,{phrase:steps});
  const needsSpace = compact && items.slice(0,c.complete ? items.length : 1)
    .some((_,i)=>measured.width(i)>limit && !compact.legible(i));
  const w = Math.max(inset+reserve+pad,Math.min(needsSpace ? room : limit+inset+pad,desired));
  const x = split || slide.headingAlign==='left' ? edge : (1280-w)/2;
  const narrow = compact && !needsSpace ? compact :
    items.some((_,i)=>measured.width(i)>w-inset-pad+0.01) && rowType(c,items,w-inset-pad,row,n,{phrase:steps});
  const requested = items.findIndex(item=>item.accent===true);
  items.forEach((item,i)=>{
    // A final action is not automatically a result. A stated preference,
    // including an explicit false on the outcome, always wins.
    const result = steps && i===n-1 && item.accent!==false &&
      /(?:^|\s)(?:결과|완료|완성|확정|결정|판단|달성|승인|합의|해결|최종안|결론)(?:하기|됩니다|합니다|했습니다|입니다)?[!]?$/u.test(item.title);
    const key = requested>=0 ? i===requested : result;
    const y = top+i*row, cy = y+row/2;
    const fill = key ? c.p.accent : c.p.card;
    const ink = key ? c.p.onAccent : alternate ? c.p.ink : c.p.cardInk;
    const muted = key ? ink : alternate ? c.p.muted : c.p.cardMuted;
    c.item(i,key ? 'grow' : 'fade');
    let panel = null;
    if (alternate && !key) c.line('rule',x+1,y+2,x+w-1,y+2,c.p.line,2);
    else panel = c.rect(steps ? 'back' : 'row',x,y+4,w,row-8,fill,18);
    const mx = steps ? x+inset-gap-mark/2 : x+w-pad-mark/2;
    const iconX = x+pad+icon/2;
    c.icon('icon',item.icon,iconX,cy,icon,ink,panel,'draw');
    if (steps) {
      c.text('number',indexLabel(i+1),mx-mark/2,y,mark,row,{
        size:Math.min(86,Math.floor(row*0.62)),container:panel,min:32,weight:800,leading:1.06,
        fill:key || !alternate ? ink : c.p.accent,align:'right'
      });
    } else {
      const box = c.rect('box',mx-badge/2,cy-badge/2,badge,badge,key ? ink : null,10,
        ink,2.5,'grow');
      c.icon('tick','check',mx,cy,badge*0.73,key ? fill : ink,box,'draw',2.5);
    }
    const write = narrow && (c.complete || measured.width(i)>w-inset-pad+0.01) ? narrow : measured;
    write(i,steps ? x+inset : iconX+icon/2+gap,steps && !panel ? cy+1.98 : cy,ink,muted,panel);
  });
}
