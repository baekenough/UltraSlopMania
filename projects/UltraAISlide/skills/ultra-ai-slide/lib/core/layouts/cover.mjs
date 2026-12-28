import { buildArt } from '../art.mjs';
import { end, headFit, margin, putHead, width } from './shared.mjs';

// Reserve the same area even if no art line ever arrives. A long, indivisible
// headline gets the whole measure with the illustration on a separate row.
export function hero(c, slide, { size, leftArt, start = 90, stop = 666, image = 444 }) {
  const room = stop - start;
  const heroArt = slide.kind!=='closing';
  const textWidth = width - image - (heroArt ? 24 : 30);
  const titleRoom = room - (slide.sub ? 132 : 0);
  let primary = headFit(c, slide, textWidth, size, titleRoom, 4, 110);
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
    box = { x: margin, y: y+14, w: width, h: stop - y - 14 };
  } else {
    const x = leftArt ? end - textWidth : margin;
    const cy = start+room/2;
    putHead(c, primary, x, cy-primary.height/2, textWidth);
    const bleed = heroArt ? 74 : 0;
    box = { x:leftArt ? margin-bleed : end-image,y:start,w:image+bleed,h:room };
  }
  if (slide.art) {
    let art = buildArt(slide.art,box,c.p);
    if (heroArt && !primary.truncated) {
      // Centre the visible ink instead of the invisible square of the artwork.
      const top = Math.min(...art.map(e=>e.y));
      const base = Math.max(...art.map(e=>e.y+e.h));
      box.y += (2*box.y+box.h-top-base)/2;
      art = buildArt(slide.art,box,c.p);
    }
    c.elements.push(...art);
  }
  return box;
}

/** @param {import('./shared.mjs').Canvas} c @param {import('../types.mjs').SlideSpec} slide */
export function cover(c, slide) {
  const mirror = slide.variant % 2 === 1;
  hero(c, slide, { size: 116, leftArt: mirror, image: 450 });
}
