import { Canvas } from './layouts/shared.mjs';

/** @typedef {import('./types.mjs').Art} Art */
/** @typedef {import('./types.mjs').SceneElement} SceneElement */
/** @typedef {import('./themes.mjs').Palette} Palette */

export const ART_NAMES = ['emblem', 'people', 'desk', 'document', 'phone', 'storefront',
  'board', 'path', 'balance', 'clock', 'stack', 'calendar'];

// The first accepted line after the heading fixes the picture. A chip cut
// down to nothing still counts. Derive this from snapshots so reset, copies
// and the live renderer all agree without a second, mutable state machine.
/** @param {import('./types.mjs').SlideSpec} slide @returns {boolean} */
export function artDecided(slide) {
  return Boolean(slide.art || slide.items.length || slide.notes || slide.complete ||
    slide.warnings.includes('truncated:chip.text'));
}

/** @param {Art} art @param {{x:number,y:number,w:number,h:number}} box @param {Palette} palette @returns {SceneElement[]} */
export function buildArt(art, box, palette) {
  const c = new Canvas(palette);
  c.group('art', 0, 'grow');
  const { ink, accent, onAccent, decor, bg, card, cardInk, line } = palette;
  const scale = Math.min(box.w, box.h) / 400;
  const X = x => box.x + box.w/2 + (x-200)*scale;
  const Y = y => box.y + box.h/2 + (y-200)*scale;
  const rect = (id,x,y,w,h,color,r=18,edge=null) =>
    c.rect(id,X(x),Y(y),w*scale,h*scale,color,r*scale,edge,edge ? 4*scale : 0);
  const oval = (id,x,y,w,h,color,edge=null) =>
    c.ellipse(id,X(x),Y(y),w*scale,h*scale,color,edge,edge ? 4*scale : 0);
  const stroke = (id,x,y,u,v,color=ink,width=4) => c.line(id,X(x),Y(y),X(u),Y(v),color,width*scale);
  const path = (id,points,fill,edge=null,weight=4) => {
    let i = 0;
    c.path(id, points.map(v => typeof v !== 'number' ? v : (i++ % 2 ? Y(v) : X(v))),
      fill,edge,edge ? weight*scale : 0);
  };
  const sign = (x,y,size,color) => c.icon('subject', art.icon, X(x), Y(y), size*scale, color, null, 'draw', 1.55);
  const detail = (n,x,y,size,color) => {
    const name = art.extras?.[n];
    if (name) c.icon('extra-' + n, name, X(x), Y(y), size*scale, color);
    else {
      const d = size*0.28;
      stroke('dash-' + n,x-d,y-4,x+d,y-4,color,4);
      stroke('short-' + n,x-d,y+5,x+d*0.4,y+5,color,4);
    }
  };
  const glint = (id,x,y,r,color) => path(id, ['M',x,y-r,'L',x+r*0.24,y-r*0.24,'L',x+r,y,
    'L',x+r*0.24,y+r*0.24,'L',x,y+r,'L',x-r*0.24,y+r*0.24,'L',x-r,y,'L',x-r*0.24,y-r*0.24,'Z'],color);
  const foot = (x,y,w) => oval('shadow',x,y,w,14,decor);

  switch (art.name) {
    case 'people': {
      foot(199,349,174);
      path('coat-a',['M',26,342,'C',28,218,166,218,170,342,'Z'],ink);
      oval('head-a',98,206,40,42,card,ink);
      path('hair-a',['M',55,203,'C',53,151,121,148,137,183,'L',89,181,'L',82,202,'Z'],ink);
      oval('eye-a',121,205,3.8,3.8,ink);
      path('coat-b',['M',223,342,'C',226,201,370,201,374,342,'Z'],accent);
      oval('head-b',300,193,39,42,card,ink);
      path('hair-b',['M',261,180,'C',264,134,353,133,344,218,'L',317,215,'L',305,178,'Z'],ink);
      oval('eye-b',278,194,3.8,3.8,ink);
      detail(0,98,298,42,bg);
      detail(1,300,291,42,onAccent);
      path('bubble',['M',137,30,'L',256,30,'C',272,30,280,38,280,54,'L',280,114,
        'C',280,130,272,138,256,138,'L',212,138,'L',175,169,'L',179,138,'L',137,138,
        'C',121,138,113,130,113,114,'L',113,54,'C',113,38,121,30,137,30,'Z'],accent);
      sign(196,83,73,onAccent);
      break;
    }
    case 'desk': {
      foot(200,339,173);
      rect('monitor',35,64,308,221,ink,22);
      rect('glass',46,75,286,185,card,12);
      rect('stand',156,281,67,43,ink,2);
      rect('base',123,317,133,12,ink,6);
      oval('led',189,272,4,4,bg);
      stroke('desk',16,330,382,330,ink,5);
      rect('dock',57,86,54,162,decor,8);
      detail(0,84,120,32,ink);
      detail(1,84,170,32,ink);
      stroke('slot',72,224,95,224,line,5);
      sign(216,165,113,cardInk);
      oval('handle',358,281,23,23,null,accent);
      rect('mug',286,240,73,86,accent,15);
      path('steam',['M',315,220,'C',330,203,305,195,319,181],null,accent,5);
      break;
    }
    case 'document': {
      path('back',['M',112,30,'L',361,81,'L',301,368,'L',53,320,'Z'],decor,ink);
      rect('paper',54,46,249,311,card,18,ink);
      path('fold',['M',221,47,'L',303,129,'L',240,129,'C',227,129,221,123,221,110,'Z'],accent,ink);
      sign(140,136,102,cardInk);
      stroke('title',93,212,244,212,cardInk,9);
      stroke('body',93,240,210,240,line,6);
      stroke('base',93,260,177,260,line,6);
      detail(0,119,308,45,cardInk);
      oval('seal',287,290,65,65,accent);
      oval('rim',287,290,54,54,null,onAccent);
      detail(1,287,290,61,onAccent);
      break;
    }
    case 'phone': {
      rect('cast',113,38,203,342,decor,36);
      rect('shell',88,20,206,346,ink,34);
      rect('screen',98,30,186,326,card,25);
      rect('speaker',158,41,66,10,cardInk,5);
      sign(191,147,112,cardInk);
      stroke('home',159,340,223,340,cardInk,6);
      rect('reply',32,222,144,80,accent,17);
      detail(0,104,262,49,onAccent);
      rect('prompt',214,249,143,67,ink,17);
      detail(1,285,282,43,bg);
      glint('ring',335,87,24,accent);
      glint('spark',363,57,10,ink);
      break;
    }
    case 'storefront': {
      foot(200,350,184);
      rect('house',49,128,302,215,card,4,ink);
      rect('door',245,184,76,158,ink,4);
      oval('knob',261,265,4,4,bg);
      sign(147,239,116,cardInk);
      stroke('sill',85,314,210,314,cardInk,6);
      rect('fascia',51,51,298,56,ink,12);
      detail(0,113,78,34,bg);
      detail(1,286,78,34,bg);
      for (let i = 0; i < 6; i++) {
        const x = 26 + 58*i;
        path('awning-' + i,['M',50+i*50,105,'L',100+i*50,105,'L',x+58,145,
          'C',x+58,183,x,183,x,145,'Z'],i%2 ? bg : accent,ink,3);
      }
      stroke('street',18,345,382,345,ink,5);
      break;
    }
    case 'board': {
      foot(200,354,151);
      stroke('leg-a',152,229,83,350,ink,11);
      stroke('leg-b',246,229,315,350,ink,11);
      stroke('brace',115,295,283,295,ink,7);
      rect('tab',166,38,68,41,accent,9);
      rect('board',33,56,334,206,card,15,ink);
      stroke('divide',229,82,229,232,line,3);
      sign(131,154,126,cardInk);
      detail(0,295,118,50,cardInk);
      detail(1,295,194,50,cardInk);
      rect('tray',75,253,244,15,ink,5);
      rect('marker',90,240,69,12,accent,6);
      break;
    }
    case 'path': {
      path('trail',['M',52,319,'L',288,319,'C',370,319,370,211,288,211,'L',111,211,
        'C',32,211,32,99,111,99,'L',260,99],null,decor,49);
      path('track',['M',52,319,'L',288,319,'C',370,319,370,211,288,211,'L',111,211,
        'C',32,211,32,99,111,99,'L',260,99],null,ink,4);
      oval('start',52,319,27,27,ink);
      oval('origin',52,319,10,10,bg);
      oval('stop-a',230,319,44,44,card,ink);
      detail(0,230,319,49,cardInk);
      oval('stop-b',150,211,44,44,card,ink);
      detail(1,150,211,49,cardInk);
      path('pin',['M',293,200,'C',277,155,225,142,225,92,'C',225,6,361,6,361,92,
        'C',361,142,309,155,293,200,'Z'],accent);
      sign(293,92,81,onAccent);
      glint('spark',188,45,14,ink);
      break;
    }
    case 'balance': {
      foot(200,348,132);
      stroke('axis',200,97,200,333,ink,12);
      rect('base',116,319,168,25,ink,12);
      stroke('beam',66,162,335,111,ink,9);
      for (let i=0; i<2; i++) {
        const x = i ? 307 : 93, y = i ? 116 : 157;
        path('chains-' + i,['M',x-71,y+108,'L',x,y,'L',x+71,y+108],null,ink,4);
        path('pan-' + i,['M',x-76,y+108,'C',x-64,y+177,x+64,y+177,x+76,y+108,'Z'],i ? accent : ink);
        detail(i,x,y+74,45,ink);
      }
      oval('pivot',200,94,66,66,accent);
      sign(200,94,83,onAccent);
      break;
    }
    case 'clock': {
      foot(195,355,132);
      oval('case',187,194,156,156,ink);
      oval('face',187,194,144,144,card);
      for (let i=0; i<12; i++) {
        const dx = Math.cos(i*Math.PI/6), dy = Math.sin(i*Math.PI/6);
        const r = i%3 ? 123 : 113;
        stroke('tick-' + i,187+dx*r,194+dy*r,187+dx*132,194+dy*132,cardInk,i%3 ? 3 : 7);
      }
      detail(0,121,195,40,cardInk);
      detail(1,187,268,40,cardInk);
      stroke('minute',187,194,187,98,cardInk,9);
      stroke('hour',187,194,239,157,cardInk,11);
      oval('hub',187,194,11,11,cardInk);
      oval('dial',304,281,72,72,accent);
      sign(304,281,91,onAccent);
      break;
    }
    case 'stack': {
      foot(201,358,158);
      // Three offset binders expose the entire spine of the two lower volumes.
      for (let i=0;i<3;i++) {
        const x = [39,64,30][i], y = [269,185,63][i], h = i===2 ? 113 : 75;
        const color = [card,ink,accent][i];
        const mark = [cardInk,bg,onAccent][i];
        path('lip-'+i,['M',x+13,y,'L',x+51,y-23,'L',x+306,y-23,'L',x+269,y,'Z'],decor,ink,3);
        path('end-'+i,['M',x+257,y,'L',x+306,y-23,'L',x+306,y+h-24,'L',x+257,y+h,'Z'],card,ink,3);
        rect('spine-'+i,x,y,270,h,color,13,ink);
        if (i<2) detail(i,x+52,y+h/2,45,mark);
        else sign(x+70,y+h/2,84,mark);
        stroke('title-'+i,x+127,y+h/2-7,x+222,y+h/2-7,mark,6);
        stroke('sub-'+i,x+127,y+h/2+10,x+193,y+h/2+10,mark,4);
      }
      break;
    }
    case 'calendar': {
      rect('back',53,85,312,273,decor,20);
      rect('page',38,66,316,275,card,18,ink);
      rect('bar',39,67,314,74,ink,15);
      rect('edge',39,116,314,24,ink,0);
      for (let i=0; i<3; i++) {
        const x = 102 + i*94;
        oval('hole-' + i,x,101,12,12,bg);
        rect('ring-' + i,x-7,39,14,66,accent,7);
      }
      detail(0,102,195,43,cardInk);
      detail(1,102,278,43,cardInk);
      stroke('divide',159,164,159,316,line,3);
      sign(252,240,125,cardInk);
      break;
    }
    default: {
      // Folded ribbon with a central seal and two inset wing marks.
      path('left',['M',12,133,'L',174,172,'L',151,320,'L',12,278,'L',35,211,'Z'],ink);
      path('right',['M',388,133,'L',226,172,'L',249,320,'L',388,278,'L',365,211,'Z'],ink);
      detail(0,62,245,42,bg);
      detail(1,338,245,42,bg);
      path('fold-a',['M',102,279,'L',151,312,'L',151,260,'Z'],line);
      path('fold-b',['M',298,279,'L',249,312,'L',249,260,'Z'],line);
      oval('mount',200,180,115,115,bg);
      oval('seal',200,180,106,106,accent);
      oval('rim',200,180,91,91,null,onAccent);
      sign(200,180,119,onAccent);
      glint('shine',317,77,26,accent);
      glint('spark',82,97,15,ink);
    }
  }
  return c.elements;
}
