import { buildArt } from '../art.mjs';
import { end, headFit, margin, putHead, wash, width } from './shared.mjs';

// Reserve the same area even if no art line ever arrives. A long, indivisible
// headline gets the whole measure with the illustration on a separate row.
export function hero(c, slide, { size, leftArt, start = 90, stop = 666, image = 444 }) {
  const room = stop - start;
  const heroArt = slide.kind!=='closing';
  const outset = slide.kind==='cover' ? 22 : 0;
  const textWidth = width + outset - image - 50;
  const titleRoom = room - (slide.sub ? 132 : 0);
  let primary = headFit(c, slide, textWidth, size, titleRoom, 4, 110);
  if (!heroArt && slide.sub && primary.title.size<72 && !primary.sub.truncated) {
    primary = headFit(c,slide,textWidth,size,room-primary.sub.height-primary.gap,4,110);
  }
  // A small adjustment in size often buys a substantially wider two-line
  // block. Preserve explicit breaks and keep long titles on the larger scale.
  if (slide.kind==='cover' && primary.title.lines.length>2 && !slide.title.includes('\n')) {
    const pair = headFit(c,slide,textWidth,size,titleRoom,2,110);
    if (!pair.truncated && pair.title.size>=size*0.8) primary=pair;
  }
  let box;
  if (primary.truncated) {
    const fit = headFit(c, slide, width, Math.min(size, 78), 186, 3, 75);
    const y = putHead(c, fit, margin, 88, width, 'center');
    box = { x: margin, y: y+50, w: width, h: stop - y - 50 };
  } else {
    const x = leftArt ? end + outset - textWidth : margin-outset;
    const cy = start+room/2;
    putHead(c, primary, x, cy-primary.height/2, textWidth);
    const bleed = heroArt ? 74 : Math.min(28,Math.max(0,room-image));
    box = { x:leftArt ? margin-bleed : end-image,y:start,w:image+bleed,h:room };
  }
  if (slide.art) {
    let art = buildArt(slide.art,box,c.p,slide.variant);
    if (heroArt && !primary.truncated) {
      // Centre the visible ink instead of the invisible square of the artwork.
      const top = Math.min(...art.map(e=>e.y));
      const base = Math.max(...art.map(e=>e.y+e.h));
      box.y += (2*box.y+box.h-top-base)/2;
      art = buildArt(slide.art,box,c.p,slide.variant);
    }
    c.elements.push(...art);
  }
  return box;
}

/** @param {import('./shared.mjs').Canvas} c @param {import('../types.mjs').SlideSpec} slide */
export function cover(c, slide) {
  const composition = slide.variant%3;
  if (composition!==2) {
    hero(c, slide, { size:116, leftArt:composition===1, image:450 });
    return;
  }

  // A centred opening with the drawing above a broad title band. Size the
  // band with the head alone, before it is known which picture will arrive.
  const fit = headFit(c,slide,width,100,174,2,75);
  const band = Math.min(464,720-fit.height-92);
  const y = band+(720-band-fit.height)/2-5;
  c.group('bg',0,'none');
  c.path('cut-0',['M',0,band,'L',1280,band,'L',1280,720,'L',0,720,'Z'],
    wash(c.p,slide.tone,slide.tone==='dark' ? 0.32 : 0.14));
  c.path('cut-1',['M',122,band,'C',315,band*0.25,965,band*0.25,1158,band,'Z'],
    wash(c.p,slide.tone,slide.tone==='dark' ? 0.18 : 0.066));
  putHead(c,fit,margin,y,width,'center');
  const box={x:margin,y:48,w:width,h:y-98};
  if (slide.art) c.elements.push(...buildArt(slide.art,box,c.p,slide.variant));
}
