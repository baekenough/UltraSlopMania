import { buildArt } from '../art.mjs';
import { pictureCast } from '../text.mjs';
import { end, headFit, margin, putHead, wash, width } from './shared.mjs';

// Pass a fresh descriptor so neither the saved art nor an earlier frame
// acquires the cast. Fit the actual viewable paths, including stroke widths.
function picture(c,slide,box,band=false) {
  if (!slide.art) return;
  const art = {...slide.art,...pictureCast(slide)};
  const draw = frame => buildArt(art,frame,c.p,slide.variant);
  const paths = draw(box);
  const x = Math.min(...paths.map(e=>e.x)), y = Math.min(...paths.map(e=>e.y));
  const w = Math.max(...paths.map(e=>e.x+e.w))-x;
  const h = Math.max(...paths.map(e=>e.y+e.h))-y;
  // The band has generous horizontal room. Recover whitespace above and
  // below a wide picture without intruding on the headline or the header.
  const scale = Math.min(band ? 1.6 : 1.08,(box.w-1)/w,(box.h-1)/h);
  c.elements.push(...draw({
    x:box.x+box.w/2-(x+w/2-box.x)*scale, y:box.y+box.h/2-(y+h/2-box.y)*scale,
    w:box.w*scale, h:box.h*scale
  }));
}

// Reserve the same area even if no art line ever arrives. A long, indivisible
// headline gets the whole measure with the illustration on a separate row.
export function hero(c, slide, { size, leftArt, start = 90, stop = 666, image = 444 }) {
  const room = stop - start;
  const heroArt = slide.kind!=='closing';
  let textWidth = width - image - 50;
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
  // Give the heading the smallest useful share of the drawing's space.
  // Score complete lines higher than an isolated short token. All inputs
  // come from the head, before the illustration is known.
  const score = fit=>{
    const lines = fit.title.lines;
    const singles = lines.filter(l=>/^[가-힣0-9]{1,4}[.,!?…]*$/u.test(l.runs.map(r=>r.text).join(''))).length;
    return fit.truncated ? -Infinity : fit.title.size - Math.max(0,lines.length-2)*16 - singles*16;
  };
  const original = image;
  if (primary.truncated || primary.title.lines.length>2 || primary.title.size<size*0.82) {
    let best = score(primary);
    for (const take of [0,36,72,108]) {
      if (original-take<(heroArt ? 334 : 270)) break;
      const w = width-original+take-50;
      const candidate = headFit(c,slide,w,size,titleRoom,3,110);
      const rating = score(candidate)-take/9;
      if (rating>best) {
        primary=candidate;
        textWidth=w;
        image=original-take;
        best=rating;
      }
    }
  }
  let box;
  if (primary.truncated) {
    const fit = headFit(c, slide, width, Math.min(size, 78), 186, 3, 75);
    const y = putHead(c, fit, margin, 88, width, 'center');
    box = { x: margin, y: y+50, w: width, h: stop - y - 50 };
  } else {
    const x = leftArt ? end-textWidth : margin;
    const cy = start+room/2;
    putHead(c, primary, x, cy-primary.height/2, textWidth);
    box = { x:leftArt ? margin : end-image,y:start,w:image,h:room };
  }
  picture(c,slide,box);
  return box;
}

/** @param {import('./shared.mjs').Canvas} c @param {import('../types.mjs').SlideSpec} slide */
export function cover(c, slide) {
  const composition = slide.variant%3;
  if (composition!==2) {
    hero(c, slide, { size:116, leftArt:composition===1, image:428 });
    return;
  }

  // A centred opening with the drawing above a broad title band. Size the
  // band with the head alone, before it is known which picture will arrive.
  const fit = headFit(c,slide,width,100,174,2,75);
  // A shared baseline for band covers leaves most of the page to the art.
  if (fit.gap) {
    fit.height -= fit.gap-12;
    fit.gap=12;
  }
  const y = 720-fit.height-32;
  const band = y-34;
  c.group('bg',0,'none');
  c.path('cut-0',['M',0,band,'L',1280,band,'L',1280,720,'L',0,720,'Z'],
    wash(c.p,slide.tone,slide.tone==='dark' ? 0.32 : 0.14));
  putHead(c,fit,margin,y,width,'center');
  picture(c,slide,{x:margin,y:margin,w:width,h:y-margin-50},true);
}
