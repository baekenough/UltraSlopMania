import { resolveIcon } from './icons.mjs';
import { Canvas } from './layouts/shared.mjs';

/** @typedef {import('./types.mjs').Art & {cast?:'family'|'team', parent?:'father'|'mother'|'both', child?:'neutral'|'daughter'|'son'}} Art */
/** @typedef {import('./types.mjs').SceneElement} SceneElement */
/** @typedef {import('./themes.mjs').Palette} Palette */

const illustrations = { emblem, people, desk, document:documentPage, phone, storefront,
  board, path:route, balance, clock, stack, calendar, chart, target, coins, handshake };
export const ART_NAMES = Object.keys(illustrations);

// The first accepted line after the heading fixes the picture. A chip cut
// down to nothing still counts. Derive this from snapshots so reset, copies
// and the live renderer all agree without a second, mutable state machine.
/** @param {import('./types.mjs').SlideSpec} slide @returns {boolean} */
export function artDecided(slide) {
  return Boolean(slide.art || slide.items.length || slide.notes || slide.complete ||
    slide.warnings.includes('truncated:chip.text'));
}

// Work in a 400-unit square. Mix only the inks of the current theme, including
// for cut edges and shaded paper, so a dark page doesn't invert facial features.
function mix(a, b, fraction) {
  const channel = (color, i) => parseInt(color.slice(i, i+2), 16);
  return '#' + [1,3,5].map(i => Math.round(channel(a,i)*(1-fraction) + channel(b,i)*fraction)
    .toString(16).padStart(2,'0')).join('').toUpperCase();
}

function studio(c, art, box) {
  const { ink, accent, onAccent } = c.p;
  const light = color => {
    const [r,g,b] = color.slice(1).match(/../g).map(channel => parseInt(channel,16));
    return .299*r + .587*g + .114*b > 140;
  };
  const paper = light(ink) ? ink : onAccent;
  const pen = light(ink) ? onAccent : ink;
  const shade = mix(paper,pen,.17);
  const mid = mix(paper,pen,.42);
  const fold = mix(accent,light(accent) ? pen : paper,.28);
  const scale = Math.min(box.w,box.h)/400;
  const X = x => box.x + box.w/2 + (x-200)*scale;
  const Y = y => box.y + box.h/2 + (y-200)*scale;
  const rect = (id,x,y,w,h,color,r=0,edge=null,width=5) =>
    c.rect(id,X(x),Y(y),w*scale,h*scale,color,r*scale,edge,edge ? width*scale : 0);
  const oval = (id,x,y,rx,ry,color,edge=null,width=5) =>
    c.ellipse(id,X(x),Y(y),rx*scale,ry*scale,color,edge,edge ? width*scale : 0);
  const stroke = (id,x,y,u,v,color=pen,width=5) => c.line(id,X(x),Y(y),X(u),Y(v),color,width*scale);
  const path = (id,d,fill,edge=null,width=5,dx=0,dy=0,direction=1) => {
    let i = 0;
    const points = d.trim().split(/\s+/).map(token =>
      /^[MLCZ]$/.test(token) ? token : (i++ % 2 ? Y(dy+Number(token)) : X(dx+direction*Number(token))));
    c.path(id,points,fill,edge,edge ? width*scale : 0,fill ? 'grow' : 'draw');
  };
  const sign = (x,y,size,color,name=art.icon) => c.icon('subject',name,X(x),Y(y),size*scale,color,null,'draw',1.65);
  const detail = (n,x,y,size,color) => {
    const name = art.extras?.[n];
    if (name) c.icon('extra-'+n,name,X(x),Y(y),size*scale,color,null,'draw',1.9);
  };
  const foot = (x,y,w) => oval('shadow',x,y,w,12,c.p.decor);
  return { ...c.p, art, extras:art.extras?.length ?? 0, paper, pen, shade, mid, fold, rect, oval, stroke, path, sign, detail, foot };
}

// Draw the same parent on either side of the table, facing inwards.
function parentPortrait(s, x, y, mother, direction = 1) {
  const {paper,pen,mid,path} = s;
  const suffix = direction===1 ? '-a' : '-b';
  const parent = (id,d,fill,edge=pen,width=4) => path(id+suffix,d,fill,edge,width,x,y,direction);
  parent('collar',mother
    ? 'M -29 46 C -43 83 20 84 18 50 Z'
    : 'M -32 43 L 20 48 L 30 67 L 6 65 L -10 76 L -45 63 Z',paper);
  parent('head','M -56 -3 C -55 -69 41 -79 54 -23 L 58 -3 L 68 9 L 59 14 C 56 68 -16 76 -35 33 C -67 37 -76 6 -56 4 Z',paper);
  parent('hair',mother
    ? 'M -54 4 C -83 13 -87 -20 -71 -36 C -76 -62 -49 -79 -28 -75 C -10 -96 18 -87 25 -78 C 57 -82 77 -40 53 -24 C 30 -24 8 -34 1 -53 C 0 -23 -31 -37 -34 9 Z'
    : 'M -55 6 C -82 -37 -49 -77 -21 -69 C 6 -86 39 -64 51 -75 C 65 -45 42 -36 24 -38 C -2 -41 -17 -56 -23 -24 L -33 11 Z',mid);
  parent('silver',mother
    ? 'M -60 -36 C -64 -49 -48 -63 -37 -60 M -19 -65 C -11 -74 3 -73 11 -65'
    : 'M -47 -34 C -41 -59 -20 -66 6 -56 M -58 -24 L -55 -12',null,paper,5);
  parent('glasses','M -18 0 C -21 -23 12 -25 15 -4 C 19 19 -15 22 -18 0 Z M 23 -5 C 20 -27 50 -29 53 -9 C 57 12 26 14 23 -5 Z M -18 -4 L -44 5 M 15 -5 L 23 -6',null,pen,3.5);
  parent('eyes','M -2 -2 L -2 1 M 39 -8 L 39 -5',null,pen,7);
  parent('smile','M 9 30 C 16 40 35 39 42 24 M -20 16 L -26 22',null,pen,4);
}

function parents(s, tea) {
  const {paper,pen,ink,shade,accent,onAccent,path,sign,detail,stroke,foot} = s;
  const [ax,ay,bx,by] = tea ? [89,178,306,188] : [126,180,277,198];
  foot(200,363,178);
  if (tea) {
    path('coat-a','M 14 350 C 20 269 40 231 90 231 C 144 231 166 268 173 350 Z',shade,pen);
    path('coat-b','M 225 350 C 237 268 252 241 305 241 C 358 241 376 273 386 350 Z',accent,pen);
  } else {
    path('coat-a','M 16 352 C 21 265 59 226 123 230 C 203 235 243 247 309 246 C 344 245 348 262 350 300 L 189 352 Z',shade,pen);
    path('coat-b','M 175 352 C 188 274 217 249 277 248 C 349 247 374 285 380 352 Z',accent,pen);
  }
  parentPortrait(s,ax,ay,false);
  parentPortrait(s,bx,by,true,-1);
  sign(198,56,94,accent);
  if (tea) {
    path('sleeves','M 42 306 C 53 319 70 320 87 315 L 94 350 M 358 306 C 347 319 330 320 313 315 L 306 350',null,pen,4);
    path('handles','M 130 307 C 98 296 97 330 133 331 M 270 307 C 302 296 303 330 267 331',null,pen,7);
    path('cups','M 124 293 L 182 293 L 179 335 C 178 353 128 353 127 335 Z M 218 293 L 276 293 L 273 335 C 272 353 222 353 221 335 Z',paper,pen,4);
    path('steam','M 167 281 C 160 265 187 253 175 231 M 233 281 C 240 265 213 253 225 231',null,ink,5);
    stroke('table',10,350,390,350,ink,8);
    detail(0,153,319,39,pen);
    detail(1,247,319,39,pen);
  } else {
    path('shoulder','M 313 254 C 315 239 343 237 361 255 C 378 274 366 290 347 283 C 337 281 332 277 332 271 C 323 269 313 265 313 254 Z',paper,pen,4);
    path('fingers','M 332 271 L 344 273',null,pen,3);
    path('sleeve-a','M 54 317 C 67 333 100 335 119 328',null,pen,4);
    path('sleeve-b','M 330 320 C 311 337 280 339 260 333',null,onAccent,4);
    detail(0,114,299,41,pen);
    detail(1,273,302,41,onAccent);
  }
}

// Only the title and heading can affect the cast, never a later line of dialogue.
function family(s, tea) {
  if (s.art.parent !== 'father' && s.art.parent !== 'mother') return parents(s,tea);
  const {ink,accent,onAccent,pen,paper,shade,path,stroke,sign,detail,foot} = s;
  const mother = s.art.parent === 'mother';
  const son = s.art.child === 'son';
  const daughter = s.art.child === 'daughter';
  const [ax,ay] = tea ? [91,185] : [142,194];
  const [bx,by] = tea ? [300,146] : [271,114];
  const child = (id,d,fill,edge=pen,width=4) => path(id+'-b',d,fill,edge,width,bx,by);
  foot(201,tea ? 359 : 362,178);
  if (daughter) child('tail','M 40 -35 C 94 -52 62 29 91 46 C 79 74 28 64 32 10 Z',pen,ink);
  path('coat-b',tea
    ? 'M 217 350 C 235 250 222 211 302 200 C 366 190 379 254 385 350 Z'
    : 'M 39 273 C 36 222 122 217 174 197 C 214 182 240 160 287 168 C 341 180 364 246 377 352 L 83 352 Z',accent,pen);
  if (son) child('collar','M -26 34 L 29 21 L 42 64 L 21 83 L 8 67 L -7 83 L -29 66 Z',shade);
  else if (daughter) child('collar','M -21 34 L 29 21 L 36 59 C 34 88 -12 94 -17 64 Z',shade);
  else {
    child('nape','M 22 7 L 63 -17 C 64 16 77 20 68 40 L 60 36 C 58 46 40 54 28 51 Z',pen,ink);
    child('neck','M -23 34 L 30 23 L 34 60 C 24 75 -10 77 -21 62 Z',shade);
  }
  child('head','M -54 -17 C -47 -72 51 -73 52 -4 L 48 6 C 75 15 57 43 33 35 C 20 68 -51 76 -55 23 L -65 17 L -58 4 Z',paper);
  child('hair',son
    ? 'M -59 -19 C -76 -29 -76 -49 -70 -62 C -43 -50 -20 -91 15 -71 C 38 -76 47 -63 48 -50 C 71 -41 65 -6 53 6 L 43 6 L 33 15 L 25 -17 C 17 -20 9 -26 4 -35 C -7 -18 -27 -17 -37 -18 L -29 -29 C -41 -22 -50 -19 -59 -19 Z'
    : daughter
      ? 'M -58 -12 C -83 -68 12 -104 49 -52 C 65 -32 61 -7 48 8 L 34 13 C 20 -4 20 -25 0 -36 C -7 -20 -30 -10 -58 -12 Z'
      : 'M -59 -10 C -70 -38 -53 -69 -21 -72 C -12 -74 -1 -71 5 -68 C 39 -78 72 -41 63 -5 L 51 6 L 36 12 C 25 0 10 -6 4 -30 C -3 -16 -21 -12 -33 -13 L -24 -25 C -35 -17 -47 -11 -59 -10 Z',pen,ink);
  child('eyes','M -49 5 C -46 -1 -41 -2 -37 3 M -15 -1 C -12 -7 -6 -8 -2 -3',null,pen,5);
  child('smile','M -40 31 C -30 42 -17 37 -12 25',null,pen,5);
  path('coat-a',tea
    ? 'M 14 350 C 16 274 36 242 91 239 C 156 236 153 272 170 350 Z'
    : 'M 20 352 C 24 283 42 245 126 243 C 193 240 216 271 219 352 Z',shade,pen);
  parentPortrait(s,ax,ay,mother);
  if (tea) {
    // Leave the hands on the table, with a small cup between them.
    path('sleeves','M 42 307 C 54 318 78 319 103 312 L 110 350 M 350 286 C 335 307 317 313 304 312 L 295 350',null,pen);
    path('hands','M 104 313 C 123 304 143 310 154 327 C 164 342 156 350 143 350 L 110 350 Z M 304 313 C 281 303 257 323 251 336 C 248 343 252 350 262 350 L 295 350 Z ' +
      'M 126 326 C 135 328 143 337 143 349 M 279 327 C 271 331 265 339 265 349',paper,pen,4);
    path('steam','M 186 275 C 169 256 203 245 189 220 M 208 276 C 199 264 222 255 215 240',null,ink,5);
    path('handle','M 220 305 C 256 287 260 331 219 333',null,pen,7);
    path('cup','M 166 291 L 226 291 L 223 332 C 222 354 171 354 169 332 Z',accent,pen,4);
    stroke('table',10,350,390,350,ink,8);
    sign(176,55,95,accent);
    detail(0,75,285,38,pen);
    detail(1,303,262,44,onAccent);
  } else {
    path('shoulder','M 31 277 C 20 258 56 226 77 238 C 87 242 84 254 76 258 C 82 265 74 276 66 276 C 61 294 35 291 31 277 Z',paper,pen,4);
    path('hand','M 185 325 C 152 335 115 320 104 302 C 99 294 106 285 117 290 C 118 276 134 283 151 290 C 139 271 156 265 169 279 L 197 293 Z',paper,pen,4);
    path('fingers','M 76 258 L 58 267 M 66 276 L 53 281 M 117 290 L 136 298 M 106 305 L 127 314',null,pen,3);
    path('sleeve','M 333 255 C 326 299 249 296 184 278 L 163 331 C 237 367 380 359 367 290',accent,pen);
    path('cuff','M 184 279 L 210 285 L 191 342 L 163 331 Z',paper,pen,4);
    sign(70,57,102,accent);
    detail(0,68,320,40,pen);
    detail(1,282,235,44,onAccent);
  }
}

// The same two speakers turn towards one another or hold a message together.
function people(s, shared) {
  if (s.art.cast === 'family') return family(s,shared);
  const {ink,bg,accent,onAccent,pen,paper,shade,fold,path,sign,detail,foot} = s;
  foot(201,355,180);
  const a = shared ? [127,138] : [102,199];
  const b = shared ? [271,122] : [303,206];
  for (const [i,[x,y]] of [a,b].entries()) {
    const side = i ? -1 : 1;
    const suffix = i ? '-b' : '-a';
    const cut = (id,d,fill,edge,width) => path(id+suffix,d,fill,edge,width,x,y,side);
    const jacket = i ? accent : ink;
    const seam = i ? onAccent : bg;
    const hem = 350-y;
    cut('coat','M '+(i ? x-382 : 18-x)+' '+hem+
      ' C -86 73 -48 52 -10 51 C 42 46 78 86 86 '+hem+' Z',jacket,pen,4);
    cut('collar','M -26 31 L 18 32 L 18 56 C 14 79 -18 80 -26 57 Z',shade,pen,4);
    if (i) cut('bun','M -24 -43 C -25 -91 -86 -80 -74 -35 C -69 -16 -34 -20 -24 -43 Z',pen,ink,4);
    cut('head','M -43 -10 C -39 -65 32 -68 44 -25 L 48 0 L 55 11 L 46 15 C 45 44 25 53 5 52 C -15 51 -26 39 -29 29 C -57 31 -60 4 -44 1 Z',
      paper,pen,4);
    cut('hair',i
      ? 'M -41 3 C -78 -57 7 -91 39 -48 C 47 -38 48 -31 45 -25 C 22 -20 14 -25 2 -39 C 0 -20 -17 -16 -24 6 L -29 12 Z'
      : 'M -43 3 C -63 -17 -52 -52 -32 -54 C -12 -75 10 -55 24 -65 C 52 -73 61 -38 39 -28 C 20 -19 0 -26 -13 -26 C -13 -8 -25 -7 -26 10 Z',
      pen,ink,4);
    // Two pupils, a curved mouth, and small glasses on the short-haired speaker.
    cut('eyes','M 0 -5 L 0 -1 M 31 -8 L 31 -4',null,pen,7);
    cut('smile','M 12 22 C 17 29 27 29 32 21',null,pen,4);
    if (!i) cut('glasses','M -15 -2 C -16 -21 13 -22 14 -4 C 15 15 -13 17 -15 -2 Z M 19 -6 C 18 -24 44 -26 45 -7 C 46 10 21 13 19 -6 Z M 14 -6 L 19 -7 M -16 -5 L -33 0',null,pen,3);
    if (!shared) {
      cut('sleeve',i ? 'M -52 105 C -47 123 -23 131 3 133' : 'M -52 101 C -43 133 -10 138 41 129',null,seam,5);
      detail(i,x+side*20,y+101,38,seam);
    }
  }
  if (shared) {
    path('bubble','M 76 214 C 149 230 213 220 328 200 L 322 336 C 230 357 136 361 80 350 Z',paper,pen);
    path('fold','M 80 350 L 110 322 L 110 354 Z',shade,pen,3);
    path('hands','M 77 257 C 39 251 43 308 78 302 C 106 299 99 284 91 279 C 110 268 97 252 77 257 Z M 325 236 C 366 233 358 285 327 284 C 305 285 301 270 311 263 C 292 252 304 235 325 236 Z',paper,pen,5);
    path('fingers','M 91 279 L 76 279 M 311 263 L 326 262',null,pen,4);
    sign(201,285,s.extras ? 92 : 102,pen);
    detail(0,126,287,37,pen);
    detail(1,276,273,37,pen);
  } else {
    path('bubble','M 119 89 C 111 4 282 6 282 77 C 282 126 234 141 207 138 L 171 162 L 177 134 C 142 127 122 110 119 89 Z',accent,pen,4);
    sign(201,80,94,onAccent);
    path('gesture','M 132 346 L 164 299 C 170 285 170 264 180 264 C 190 265 186 286 192 284 L 211 273 C 228 265 231 280 220 289 C 233 299 201 317 187 321 L 172 346 Z',paper,pen,5);
    path('fingers','M 220 289 L 204 298',null,pen,4);
    path('cuff','M 121 350 L 151 305 L 190 327 L 180 350 Z',fold,pen,4);
  }
}

function desk(s, laptop) {
  const {ink,accent,pen,paper,shade,mid,fold,rect,path,oval,stroke,sign,detail,foot} = s;
  foot(200,345,176);
  if (laptop) {
    path('leaves','M 44 255 C 44 216 7 214 8 159 C 32 162 41 178 44 193 C 40 154 58 127 83 117 C 93 157 71 181 60 214 C 69 200 83 194 94 195 C 91 236 61 224 55 255 Z',accent,pen);
    path('vein','M 49 248 C 45 203 60 164 70 147 M 49 228 L 27 187',null,pen,4);
    path('pot','M 12 244 L 88 244 L 78 315 L 24 315 Z',paper,pen);
    path('glaze','M 18 261 L 83 261 L 76 312 L 26 312 Z',fold);
    rect('monitor',106,65,269,215,pen,19,ink);
    rect('glass',118,78,245,184,paper,9);
    path('deck','M 106 278 L 375 278 L 392 320 L 89 320 Z',shade,pen,5);
    path('lip','M 89 320 L 392 320 C 391 331 387 335 376 335 L 105 335 C 94 335 90 330 89 320 Z',pen,ink,3);
    path('keys','M 135 287 L 345 287 L 349 300 L 131 300 Z',mid);
    rect('pad',209,305,63,10,mid,4);
    oval('camera',240,72,3,3,paper);
    sign(240,170,s.extras ? 124 : 146,pen);
    detail(0,148,112,39,pen);
    detail(1,333,227,39,pen);
  } else {
    path('stand','M 140 238 L 220 238 L 232 318 L 126 318 Z',mid,pen);
    rect('base',95,310,168,17,paper,8,pen);
    rect('monitor',24,55,319,221,pen,21,ink);
    rect('glass',36,67,295,180,paper,10);
    oval('led',184,262,4,4,paper);
    if (s.extras) path('dock','M 36 78 C 36 70 40 67 48 67 L 103 67 L 103 247 L 47 247 C 40 247 36 244 36 236 Z',shade);
    path('controls','M 54 87 L 55 87 M 69 87 L 70 87 M 84 87 L 85 87',null,pen,7);
    detail(0,69,138,40,pen);
    detail(1,69,200,40,pen);
    sign(s.extras ? 217 : 183,155,142,pen);
    stroke('desk',13,330,386,330,ink,6);
    path('handle','M 342 257 C 393 240 392 310 345 301',null,accent,11);
    path('mug','M 268 243 L 352 243 L 348 304 C 346 332 276 332 273 304 Z',accent,pen,4);
    oval('coffee',310,244,41,8,pen);
  }
}

function documentPage(s, clipboard) {
  const {ink,accent,pen,paper,shade,mid,fold,rect,path,oval,stroke,sign,detail} = s;
  const icon = resolveIcon(s.art.icon).name;
  const writing = ['pencil','signature'].includes(s.art.icon) || ['pencil','signature'].includes(icon);
  // Use the writing tool if the installed icon set lacks a signature glyph.
  const subject = writing && icon==='circle' ? 'pencil' : s.art.icon;
  if (clipboard) {
    rect('back',74,42,267,323,accent,25,pen);
    rect('paper',89,62,236,282,paper,9,pen,4);
    path('fold','M 143 88 L 143 48 L 179 48 C 179 7 238 7 238 48 L 272 48 L 272 88 Z',mid,pen);
    oval('hole',208,44,9,9,paper,pen,4);
    path('binding','M 161 75 L 254 75',null,pen,5);
    sign(207,169,s.extras ? 110 : 124,pen,subject);
    detail(0,120,132,37,pen);
    detail(1,293,132,37,pen);
  } else {
    path('back','M 108 48 L 358 88 L 312 375 L 63 334 Z',accent,pen);
    path('paper','M 56 27 L 223 27 L 299 103 L 299 349 L 46 349 L 46 37 C 46 30 50 27 56 27 Z',paper,pen);
    path('fold','M 223 28 L 223 102 L 299 102 Z',shade,pen);
    path('hole','M 76 98 L 76 99 M 76 177 L 76 178 M 76 256 L 76 257',null,mid,10);
    stroke('binding',94,31,94,345,shade,4);
    sign(171,166,116,pen,subject);
    detail(0,130,73,38,pen);
    detail(1,259,145,38,pen);
  }
  if (clipboard || writing) {
    const x = clipboard ? 0 : -10;
    path('signature',`M ${125+x} 280 C ${174+x} 273 ${198+x} 208 ${157+x} 243 C ${128+x} 270 ${148+x} 301 176 270 C 192 251 180 285 197 277 C 204 273 212 262 221 268`,null,pen,5);
  } else {
    path('lines','M 119 248 L 220 248 M 119 274 L 201 274 M 119 300 L 168 300',null,mid,7);
  }
  if (writing) {
    // Turn the corner instead of adding another writing tool.
    const x = clipboard ? 325 : 299;
    const y = clipboard ? 344 : 349;
    stroke('baseline',113,297,230,297,mid,3);
    path('curl','M 0 -56 L 0 0 L -56 0 Z',clipboard ? accent : fold,pen,4,x,y);
    path('turn','M 0 -56 C -6 -42 -26 -40 -44 -42 C -41 -24 -45 -9 -56 0 C -28 -6 -7 -27 0 -56 Z',shade,pen,4,x,y);
  } else if (clipboard) {
    path('pencil','M 31 100 L 63 96 L 84 283 L 52 287 Z',paper,pen);
    path('facet','M 51 99 L 62 98 L 82 280 L 68 284 Z',mid);
    path('tip','M 52 287 L 84 283 L 72 326 Z',shade,pen);
    path('lead','M 65 309 L 76 307 L 72 326 Z',pen);
    path('cap','M 31 100 L 29 86 C 26 64 59 60 61 82 L 63 96 Z',fold,pen);
  } else {
    path('pencil','M 244 250 L 338 122 L 373 147 L 279 276 Z',pen,ink,3);
    path('facet','M 259 247 L 334 145',null,paper,4);
    path('tip','M 224 293 L 244 250 L 279 276 Z',shade,pen);
    path('lead','M 224 293 L 238 287 L 230 279 Z',pen,pen,3);
    path('cap','M 331 133 L 348 111 C 364 91 397 116 381 136 L 365 158 Z',accent,pen);
  }
}

function phone(s, wide) {
  const {ink,accent,onAccent,pen,paper,shade,rect,path,oval,stroke,sign,detail} = s;
  if (wide) {
    rect('cast',24,82,367,223,s.decor,37);
    rect('shell',12,66,375,223,pen,36,ink);
    rect('screen',24,78,351,199,shade,25);
    rect('speaker',35,152,9,49,pen,5);
    path('volume','M 92 61 L 129 61 M 148 61 L 185 61',null,ink,8);
    path('message','M 96 91 L 180 91 C 202 91 215 104 215 126 L 215 197 C 215 219 202 232 180 232 L 115 232 L 66 257 L 75 225 C 65 218 61 210 61 195 L 61 126 C 61 104 74 91 96 91 Z',paper,pen,4);
    sign(138,161,125,pen);
    path('reply','M 258 177 L 315 177 C 359 177 363 236 332 240 L 340 261 L 298 243 L 258 243 C 217 243 217 177 258 177 Z',accent,pen,4);
    path('typing','M 262 210 L 263 210 M 287 210 L 288 210 M 312 210 L 313 210',null,onAccent,11);
    path('finger','M 265 362 L 221 326 C 209 315 220 301 233 308 L 253 319 L 265 256 C 269 241 288 246 286 261 L 280 299 C 286 289 297 294 300 303 C 307 294 317 301 318 310 C 331 302 338 318 333 336 L 326 362 Z',paper,pen,4);
    path('cuff','M 250 382 L 255 347 L 334 359 L 331 389 Z',accent,pen,4);
    oval('button',270,365,5,5,onAccent);
    detail(0,s.extras===2 ? 258 : 287,130,46,pen);
    detail(1,317,130,46,pen);
  } else {
    rect('cast',104,37,204,343,s.decor,37);
    rect('shell',89,19,207,350,pen,38,ink);
    rect('screen',101,30,183,328,paper,28);
    rect('speaker',162,41,60,11,pen,6);
    stroke('home',164,345,221,345,pen,6);
    sign(192,138,130,pen);
    path('sound','M 314 72 C 330 89 330 108 314 125 M 336 55 C 363 81 363 116 336 144',null,ink,6);
    path('reply','M 58 212 L 177 212 C 210 212 210 281 177 281 L 94 281 L 58 305 L 61 281 C 16 281 16 212 58 212 Z',accent,pen);
    path('voice','M 56 243 L 56 250 M 71 234 L 71 257 M 86 226 L 86 266 M 101 238 L 101 254 M 116 233 L 116 260 M 131 242 L 131 250',null,onAccent,6,s.extras ? 0 : 21);
    detail(0,166,246,42,onAccent);
    path('prompt','M 246 247 L 328 247 C 372 247 372 311 333 311 L 340 334 L 303 311 L 246 311 C 205 311 205 247 246 247 Z',pen,ink,4);
    path('read','M 237 278 L 249 291 L 274 266 M 264 288 L 269 292 L 292 266',null,paper,5,s.extras === 2 ? 0 : 23);
    detail(1,323,279,39,paper);
  }
}

function storefront(s, cart) {
  const {ink,accent,onAccent,pen,paper,shade,rect,path,oval,stroke,sign,detail,foot} = s;
  foot(198,354,182);
  if (cart) {
    path('frame','M 65 247 L 65 110 M 327 247 L 327 110',null,ink,12);
    path('handle','M 319 241 L 360 209 L 386 209',null,ink,9);
    rect('house',48,217,298,101,paper,14,pen);
    rect('counter',34,207,324,21,accent,7,pen);
    for (const [i,x] of [104,291].entries()) {
      oval('wheel-'+i,x,319,36,36,pen,ink,4);
      oval('hub-'+i,x,319,19,19,shade,accent,6);
    }
    oval('panel',198,260,65,65,paper,pen);
    sign(198,260,94,pen);
    detail(0,113,174,51,ink);
    detail(1,275,174,51,ink);
    path('flag','M 195 78 L 195 14 L 276 30 L 195 53 Z',accent,ink,4);
  } else {
    rect('house',43,117,314,226,paper,9,pen);
    rect('door',242,172,90,171,pen,5);
    rect('glass',253,184,68,96,shade,3);
    stroke('knob',258,298,277,298,paper,5);
    rect('window',67,172,152,126,shade,3,pen);
    sign(143,235,108,pen);
    rect('sill',57,298,171,13,accent,4,pen,4);
    rect('fascia',47,48,308,41,accent,12,pen);
    detail(0,109,67,30,onAccent);
    detail(1,287,224,46,pen);
    path('leaves','M 50 320 C 44 291 2 305 11 255 C 28 256 42 273 46 284 C 45 269 49 242 66 234 C 77 271 69 282 61 294 C 68 287 78 283 91 289 C 82 310 67 317 50 320 Z',accent,pen,4);
    path('pot','M 21 305 L 80 305 L 72 353 L 29 353 Z',paper,pen);
    stroke('street',87,345,380,345,ink,6);
  }
  // One continuous canopy, with alternating fabric panels and a scalloped hem.
  const top = cart ? 68 : 86;
  const lip = cart ? 104 : 131;
  for (let i=0;i<7;i++) {
    const x=18+52*i, left=53+42*i;
    path('awning-'+i,`M ${left} ${top} L ${left+42} ${top} L ${x+52} ${lip} C ${x+52} ${lip+34} ${x} ${lip+34} ${x} ${lip} Z`,
      i%2 ? paper : accent,pen,4);
  }
}

function board(s, easel) {
  const {ink,accent,onAccent,pen,paper,shade,mid,rect,path,oval,stroke,sign,detail,foot} = s;
  foot(201,361,151);
  const h = easel ? 296 : 258;
  path('legs','M 153 212 L 84 356 M 247 212 L 316 356 M 200 209 L 200 335',null,ink,12);
  stroke('brace',110,304,291,304,ink,6);
  if (easel) {
    rect('frame',84,36,245,261,mid,11,pen);
    path('board','M 70 43 L 316 43 L 316 209 C 316 245 291 287 254 287 L 70 287 Z',paper,pen);
    path('curl','M 316 213 C 304 249 262 235 245 229 C 267 264 247 286 225 287 L 258 287 C 292 286 316 253 316 213 Z',shade,pen,4);
    rect('tab',149,21,85,44,accent,10,pen);
    oval('pin',192,42,7,7,onAccent);
    sign(185,147,130,pen);
    detail(0,113,247,46,pen);
    detail(1,188,247,46,pen);
    path('marker','M 322 248 L 360 96 L 378 101 L 341 253 L 324 268 Z',accent,pen);
    path('cap','M 352 128 L 360 96 L 378 101 L 370 133 Z',paper,pen);
  } else {
    rect('frame',18,55,365,202,ink,12,pen);
    rect('board',30,67,341,177,pen,4);
    if (s.extras) {
      path('note','M 254 85 L 345 97 L 327 227 L 236 215 Z',paper);
      oval('pin',300,100,8,8,accent,pen,3);
      detail(0,294,s.extras===1 ? 160 : 135,47,pen);
      detail(1,283,192,47,pen);
    }
    const x = s.extras ? 133 : 195;
    sign(x,142,128,paper);
    path('chalk',`M ${x-72} 222 C ${x-48} 213 ${x+46} 206 ${x+72} 215`,null,lightChalk(s),6);
    rect('marker',250,231,44,12,paper,5);
    rect('eraser',302,218,51,24,lightChalk(s),7);
    rect('grip',302,231,51,9,accent,2);
  }
  rect('tray',64,h-7,272,14,ink,5,pen,3);
}

function lightChalk(s) {
  return s.onAccent === s.pen ? s.accent : mix(s.accent,s.paper,.65);
}

function route(s, map) {
  const {accent,onAccent,pen,paper,shade,mid,path,oval,sign,detail} = s;
  let track, start, stops;
  if (map) {
    path('shadow','M 20 157 L 141 126 L 258 168 L 375 134 L 394 337 L 258 381 L 139 339 L 25 370 Z',s.decor);
    path('sheet','M 14 144 L 140 105 L 254 151 L 372 106 L 385 310 L 257 357 L 140 315 L 18 352 Z',paper,pen);
    path('fold','M 140 108 L 254 153 L 257 354 L 140 313 Z',shade);
    path('water','M 17 215 C 111 149 190 316 254 251 C 289 215 325 179 375 181 L 377 207 C 298 205 295 287 252 288 C 155 320 112 198 18 258 Z',mid);
    path('crease','M 140 108 L 140 312 M 254 153 L 257 353',null,pen,3);
    track='M 336 276 C 284 279 321 205 255 212 C 188 219 202 266 128 266 C 55 266 74 206 99 182';
    start=[336,276];
    stops=[[262,213],[137,266]];
  } else {
    // Keep the original layer ids for the shadow, arrows and starting marker.
    track='M 60 332 L 292 332 C 374 332 374 239 292 239 L 131 239 C 26 239 28 77 116 77 C 187 77 181 178 292 178';
    start=[60,332];
    stops=[[270,332],[116,77]];
    path('hill',track,null,s.decor,39,1,8);
  }
  path('trail',track,null,map ? paper : pen,map ? 18 : 40);
  path('track',track,null,map ? pen : accent,map ? 5 : 30);
  if (!map) {
    path('ridge','M 168 325 L 176 332 L 168 339 M 220 232 L 212 239 L 220 246',null,onAccent,5);
    oval('sun',...start,43,43,paper,pen,5);
    path('start','M 39 308 L 87 332 L 39 356 L 48 332 Z',pen,pen,4);
    path('snow','M 45 350 L 50 332 L 78 332 Z',accent);
  } else oval('start',...start,13,13,accent,pen,5);
  stops.forEach(([x,y],i) => {
    if (map && s.extras<=i) return;
    const r = s.extras>i ? 31 : 23;
    oval('stop-'+i,x,y,r,r,paper,pen,5);
    detail(i,x,y,40,pen);
  });
  const x = map ? 100 : 292;
  if (map) oval('cast',x,183,42,7,mid);
  else oval('cast',x,181,31,16,paper,pen,4);
  path('pin',`M ${x} 185 C ${x-19} 153 ${x-72} 131 ${x-72} 83 C ${x-72} 2 ${x+72} 2 ${x+72} 83 C ${x+72} 131 ${x+19} 153 ${x} 185 Z`,accent,pen,4);
  sign(x,85,100,onAccent);
}

function balance(s, dial) {
  const {ink,bg,accent,onAccent,pen,paper,shade,mid,rect,path,oval,stroke,sign,detail,foot} = s;
  foot(200,dial ? 373 : 353,153);
  if (dial) {
    path('body','M 120 155 L 280 155 L 335 357 L 65 357 Z',accent,pen);
    rect('base',47,348,306,23,ink,10,pen,4);
    rect('stem',173,133,54,54,mid,5,pen);
    oval('case',200,254,105,105,pen,ink,4);
    oval('face',200,254,94,94,paper);
    path('ticks','M 123 244 L 135 244 M 146 200 L 154 208 M 200 173 L 200 184 M 254 200 L 246 208 M 277 244 L 265 244',null,pen,5);
    path('needle','M 193 228 L 230 185 L 206 235 Z',accent,pen,3);
    oval('hub',200,230,9,9,pen);
    sign(200,286,94,pen);
    path('tray','M 38 129 L 362 129 L 333 158 L 67 158 Z',shade,pen);
    // The raised, solid knobs sit on the top ellipses of two calibration masses.
    path('weights','M 87 75 L 87 121 C 87 135 176 135 176 121 L 176 75 Z M 196 51 L 196 119 C 196 136 313 136 313 119 L 313 51 Z',paper,pen);
    path('facets','M 90 76 L 107 81 L 107 126 C 98 125 90 123 90 120 Z M 199 51 L 221 58 L 221 127 C 208 125 199 123 199 119 Z',shade);
    oval('lid-0',131.5,75,44.5,10,mid,pen,4);
    oval('lid-1',254.5,51,58.5,12,mid,pen,4);
    path('grips','M 122 74 L 122 58 L 115 56 L 115 44 C 120 40 142 40 148 44 L 148 56 L 141 58 L 141 74 Z M 243 50 L 243 32 L 233 29 L 233 13 C 241 8 268 8 276 13 L 276 29 L 266 32 L 266 50 Z',shade,pen,4);
    path('knurls','M 123 57 L 140 57 M 244 31 L 265 31',null,pen,4);
    detail(0,136,106,38,pen);
    detail(1,260,96,53,pen);
  } else {
    path('column','M 192 117 L 208 117 L 219 318 L 181 318 Z',ink,pen,4);
    path('base','M 96 347 C 96 298 177 344 187 287 L 213 287 C 223 344 304 298 304 347 Z',ink,pen);
    stroke('trim',116,335,284,335,bg,4);
    stroke('beam',58,162,343,90,ink,10);
    for (let i=0;i<2;i++) {
      const x=i ? 312 : 88, y=i ? 98 : 154, rim=y+106;
      path('chains-'+i,`M ${x-69} ${rim} L ${x} ${y} L ${x+69} ${rim}`,null,ink,5);
      path('pan-'+i,`M ${x-76} ${rim} C ${x-68} ${rim+63} ${x+68} ${rim+63} ${x+76} ${rim} Z`,i ? accent : ink,pen,4);
      path('glaze-'+i,`M ${x-49} ${rim+15} C ${x-43} ${rim+23} ${x-32} ${rim+29} ${x-18} ${rim+30}`,null,i ? onAccent : bg,4);
      oval('joint-'+i,x,y,10,10,accent,ink,4);
      detail(i,x,y+71,51,ink);
    }
    oval('pivot',200,105,74,74,accent,pen,5);
    oval('rim',200,105,65,65,null,onAccent,3);
    sign(200,105,95,onAccent);
  }
}

function clock(s, watch) {
  const {ink,accent,onAccent,pen,paper,shade,fold,path,oval,stroke,sign,detail,foot} = s;
  const x = watch ? 232 : 159, y = watch ? 220 : 192, radius = watch ? 132 : 127;
  if (watch) {
    path('stem','M 187 105 L 171 55 L 210 42 L 227 94 Z M 292 121 L 311 85 L 334 99 L 313 136 Z',shade,pen);
    path('button','M 143 41 L 214 18 L 226 47 L 153 70 Z M 307 71 L 346 95 L 337 110 L 298 86 Z',accent,pen);
    path('grooves','M 162 42 L 167 56 M 178 37 L 183 51 M 194 32 L 199 46 M 210 27 L 215 41',null,onAccent,4);
    path('motion','M 48 143 C 59 114 82 88 112 72 M 26 125 C 36 102 50 84 69 69',null,ink,6);
  } else {
    foot(180,353,152);
    path('feet','M 96 290 L 69 346 M 215 290 L 236 346 M 80 60 L 99 96 M 238 60 L 219 96',null,ink,13);
    path('bell','M 12 107 C 5 40 61 11 112 42 Z M 206 42 C 257 11 313 40 306 107 Z',accent,pen,5);
    path('hammer','M 159 78 L 159 42 M 139 42 L 179 42',null,ink,10);
  }
  oval('case',x,y,radius+6,radius+6,pen,ink,5);
  oval('face',x,y,radius-7,radius-7,paper);
  if (watch) path('sector','M 232 220 L 201 104 C 252 90 310 120 335 159 Z',fold);
  const ticks = [];
  for (let i=0;i<12;i++) {
    const dx=Math.cos(i*Math.PI/6), dy=Math.sin(i*Math.PI/6);
    const r=radius-21, tip=r-(i%3 ? 6 : 16);
    ticks.push('M',x+dx*r,y+dy*r,'L',x+dx*tip,y+dy*tip);
  }
  path('ticks',ticks.join(' '),null,pen,5);
  if (watch) {
    stroke('minute',x-12,y+7,312,173,pen,7);
    stroke('origin',x,y,208,130,pen,4);
    detail(0,175,185,41,pen);
    detail(1,274,274,45,pen);
  } else {
    stroke('hour',x,y,109,158,pen,12);
    stroke('minute',x,y,225,138,pen,9);
    stroke('seconds',x-10,y-16,198,258,fold,5);
    detail(0,98,216,37,pen);
    detail(1,143,254,37,pen);
  }
  oval('hub',x,y,12,12,accent,pen);
  const sx=watch ? 68 : 314, sy=watch ? 328 : 305;
  oval('dial',sx,sy,63,63,accent,pen,5);
  sign(sx,sy,92,onAccent);
}

function stack(s, shelf) {
  const {ink,accent,onAccent,pen,paper,shade,mid,fold,rect,path,oval,sign,detail,foot} = s;
  foot(198,354,176);
  if (shelf) {
    rect('ledge',14,330,372,19,ink,6,pen,4);
    for (let i=0;i<2;i++) {
      const x=26+i*83, y=i ? 48 : 95;
      rect('spine-'+i,x,y,80,328-y,i ? shade : paper,8,pen);
      rect('tab-'+i,x+13,y+16,54,10,i ? pen : accent,5);
      oval('pull-'+i,x+40,285,18,18,pen);
      oval('rivets-'+i,x+40,285,10,10,mid);
      detail(i,x+40,171,50,pen);
    }
    path('spine-2','M 194 62 L 318 31 L 387 301 L 263 331 Z',accent,pen);
    path('binding','M 200 86 L 323 55 M 255 299 L 379 268',null,onAccent,6);
    oval('pull-2',314,249,18,18,onAccent);
    oval('rivets-2',314,249,11,11,fold);
    sign(281,147,94,onAccent);
  } else {
    // Offset books show both the labelled spines and the unbound page edges.
    for (let i=0;i<3;i++) {
      const x=[38,16,51][i], y=[258,173,61][i], h=[81,81,108][i];
      const front=[paper,shade,accent][i], marks=i===2 ? onAccent : pen;
      const end=x+261;
      path('lip-'+i,`M ${x+11} ${y} L ${x+65} ${y-24} L ${end+53} ${y-24} L ${end} ${y} Z`,i===2 ? fold : mid,pen,4);
      path('end-'+i,`M ${end} ${y} L ${end+53} ${y-24} C ${end+44} ${y-16} ${end+44} ${y+h-32} ${end+53} ${y+h-24} L ${end} ${y+h} Z`,paper,pen,4);
      rect('spine-'+i,x,y,261,h,front,11,pen,4);
      path('bands-'+i,`M ${x+27} ${y+4} L ${x+27} ${y+h-4} M ${end-27} ${y+4} L ${end-27} ${y+h-4}`,null,marks,5);
      if (i===2) sign(x+133,y+h/2,94,marks);
      else {
        oval('pull-'+i,x+208,y+h/2,13,13,pen);
        oval('rivets-'+i,x+208,y+h/2,7,7,mid);
        detail(i,x+78,y+h/2,51,marks);
      }
    }
    path('bookmark','M 158 168 L 199 168 L 199 233 L 178 216 L 158 233 Z',fold,pen,4);
  }
}

function calendar(s, hanging) {
  const {ink,accent,onAccent,pen,paper,shade,mid,fold,rect,path,oval,sign,detail,foot} = s;
  if (hanging) {
    path('wire','M 98 114 L 200 24 L 299 114',null,ink,5);
    oval('peg',200,28,13,13,accent,ink,4);
    rect('back',67,107,283,255,mid,15,pen);
    rect('page',52,96,287,253,paper,15,pen);
    rect('bar',52,85,287,56,accent,10,pen);
    path('holes','M 105 107 L 105 108 M 284 107 L 284 108',null,onAccent,21);
    path('rings','M 105 71 L 105 107 M 284 71 L 284 107',null,ink,12);
    path('fold','M 55 324 C 144 330 266 328 336 253 C 334 311 307 348 276 348 L 55 347 Z',shade,pen,4);
    path('curl','M 236 307 C 264 296 299 282 336 253 C 332 302 307 340 271 349 C 278 328 257 313 236 307 Z',fold,pen);
    sign(192,222,s.extras ? 128 : 145,pen);
    detail(0,94,185,44,pen);
    detail(1,293,185,44,pen);
  } else {
    foot(202,349,181);
    path('back','M 304 79 L 342 79 L 386 339 L 266 339 Z',fold,pen);
    path('page','M 52 70 L 343 70 L 306 337 L 14 337 Z',paper,pen);
    path('bar','M 52 70 L 343 70 L 334 134 L 43 134 Z',accent,pen);
    for (const [i,x] of [91,193,295].entries()) {
      oval('hole-'+i,x,101,13,13,onAccent);
      rect('ring-'+i,x-7,37,14,66,paper,7,pen,4);
    }
    for (let j=0;j<3;j++) {
      const d=[];
      for (let i=0;i<3;i++) {
        const x=71+i*38-j*5,y=177+j*52;
        if (i===1 && j===1) continue;
        d.push('M',x,y,'L',x-1,y+7);
      }
      path('week-'+j,d.join(' '),null,mid,15);
    }
    oval('day',104,232,17,17,accent);
    path('check','M 96 232 L 102 238 L 114 225',null,onAccent,4);
    sign(234,224,126,pen);
    detail(0,131,102,37,onAccent);
    detail(1,244,102,37,onAccent);
  }
}

// An unlabelled diagram on a pull-down chart or on a sheet of graph paper.
function chart(s, sheet) {
  const {ink,accent,onAccent,pen,paper,shade,mid,fold,rect,path,oval,stroke,sign,detail,foot} = s;
  if (sheet) {
    foot(202,367,158);
    path('back','M 14 86 L 304 36 L 353 317 L 62 366 Z',fold,pen);
    path('page','M 64 21 L 299 21 L 372 94 L 372 350 L 64 350 Z',paper,pen);
    path('fold','M 299 21 L 299 94 L 372 94 Z',shade,pen,4);
    path('grid','M 90 95 L 270 95 M 90 145 L 346 145 M 90 195 L 346 195 M 111 57 L 111 195 M 170 57 L 170 195 M 229 57 L 229 195 M 288 113 L 288 195',null,shade,3);
    path('area','M 90 195 L 90 151 L 170 83 L 229 146 L 288 119 L 346 161 L 346 195 Z',shade);
    path('line','M 90 151 L 170 83 L 229 146 L 288 119 L 346 161',null,pen,7);
    for (const [i,[x,y]] of [[90,151],[170,83],[229,146],[288,119],[346,161]].entries()) {
      oval('point-'+i,x,y,i===1?16:10,i===1?16:10,i===1?accent:paper,pen,4);
    }
    rect('band',66,211,304,137,accent);
    sign(218,279,116,onAccent);
    detail(0,115,279,45,onAccent);
    detail(1,321,279,45,onAccent);
  } else {
    foot(200,362,159);
    path('legs','M 118 278 L 79 361 M 200 273 L 200 344 M 282 278 L 321 361',null,ink,13);
    rect('sheet',36,51,328,236,paper,3,pen);
    rect('roll',16,33,368,27,ink,13,pen,4);
    rect('rail',25,280,350,15,mid,7,pen,4);
    for (const [i,y] of [191,213,143,99].entries()) {
      rect('bar-'+i,71+i*68,y,49,254-y,i===3?accent:i===1?shade:mid,5,pen,4);
    }
    stroke('axis',57,254,342,254,pen,6);
    sign(112,124,108,pen);
    detail(0,195,101,39,pen);
    detail(1,246,101,39,pen);
  }
}

// The second target lies flat. Keep the entire diagonal shaft exposed.
function target(s, flat) {
  const {ink,accent,pen,paper,mid,fold,path,rect,oval,stroke,sign,detail,foot} = s;
  if (flat) {
    foot(198,354,178);
    path('rim','M 16 225 L 380 225 L 380 262 C 380 388 16 388 16 262 Z',mid,pen);
    oval('edge',198,225,182,103,paper,pen);
    oval('ring',198,225,144,79,accent,pen,4);
    oval('inner',198,225,100,55,paper,pen,4);
    oval('bull',198,225,53,30,accent,pen,4);
    // Both vanes have a notch at the nock and a sloping shoulder.
    path('fletching','M 117 121 L 36 96 L 9 30 L 52 43 L 58 6 L 121 53 Z',accent,pen);
    path('vanes','M 31 61 L 85 78 L 86 35 M 44 82 L 101 99 L 103 52',null,pen,3);
    stroke('arrow',39,26,180,202,pen,22);
    stroke('shaft',39,26,180,202,paper,11);
    path('point','M 198 225 L 138 195 L 162 183 L 178 158 Z',pen,paper,4);
    path('facet','M 193 219 L 162 183 L 177 165 Z',accent);
    oval('score',306,305,78,78,paper,pen,5);
    sign(306,305,112,pen);
    for (let i=0;i<Math.min(2,s.extras);i++) {
      const [x,y] = i ? [133,326]:[58,288];
      oval('marker-'+i,x,y,32,32,paper,pen,4);
      detail(i,x,y,41,pen);
    }
  } else {
    foot(181,367,162);
    path('stand','M 96 247 L 57 358 M 185 249 L 189 345 M 246 243 L 294 350',null,ink,16);
    oval('back',173,168,145,145,mid,pen);
    oval('edge',160,168,145,145,paper,pen);
    oval('ring',160,168,112,112,accent,pen,4);
    oval('inner',160,168,78,78,paper,pen,4);
    oval('bull',160,168,39,39,accent,pen,4);
    path('fletching','M 284 84 L 315 22 L 368 8 L 353 41 L 391 47 L 341 82 Z',accent,pen);
    stroke('arrow',179,156,362,35,pen,15);
    stroke('shaft',179,156,362,35,paper,6);
    path('point','M 160 168 L 181 129 L 203 162 Z',pen,paper,3);
    rect('card',231,216,147,152,paper,15,pen);
    rect('clip',279,205,51,24,fold,7,pen,4);
    sign(304,296,116,pen);
    if (s.extras) {
      rect('base',45,322,164,48,paper,10,pen,4);
      detail(0,s.extras===1?127:96,346,38,pen);
      detail(1,158,346,38,pen);
    }
  }
}

// The same die appears on the note in the first view and a standing coin in the second.
function coins(s, standing) {
  const {accent,onAccent,pen,paper,shade,mid,fold,path,oval,sign,detail,foot} = s;
  const pile = (x,y,count) => {
    const bottom = y+(count-1)*27;
    path('edge','M -79 0 L 79 0 L 79 27 C 79 56 -79 56 -79 27 Z',fold,pen,4,x,bottom);
    for (let i=count-1;i>0;i--) {
      path('coin-'+i,'M -79 -27 L 79 -27 L 79 0 C 79 27 -79 27 -79 0 Z',accent,pen,4,x,y+i*27);
    }
    oval('top',x,y,79,21,accent,pen,4);
    oval('die',x,y,56,12,null,onAccent,3);
    const ridges = [];
    for (let i=0;i<count;i++) for (let j=0;j<3;j++) {
      const h=i*27+j*3;
      ridges.push('M',-63+j*8,h+16,'L',-63+j*8,h+32);
    }
    path('milling',ridges.join(' '),null,onAccent,3,x,y);
  };
  foot(199,355,181);
  if (standing) {
    path('back','M 56 83 L 201 14 L 342 259 L 197 337 Z',shade,pen);
    path('bill','M 205 21 L 378 53 L 329 316 L 148 297 Z',paper,pen);
    path('border','M 245 46 L 331 62 C 328 79 340 92 356 95 L 317 306 L 171 279 L 210 68 C 229 72 240 64 245 46 Z',shade,pen,4);
    oval('stamp',279,137,45,54,paper,pen,4);
    detail(0,279,126,51,pen);
    detail(1,133,96,46,pen);
    pile(99,154,7);
    oval('depth',250,260,96,96,fold,pen);
    oval('face',264,260,96,96,accent,pen);
    oval('rim',264,260,81,81,null,onAccent,4);
    sign(264,260,118,onAccent);
  } else {
    path('back','M 51 41 L 360 74 L 339 272 L 31 239 Z',mid,pen);
    path('bill','M 11 99 L 322 36 L 362 233 L 51 296 Z',paper,pen);
    path('border','M 66 105 L 267 64 C 271 84 287 89 312 86 L 332 189 C 308 194 300 209 303 225 L 100 267 C 96 244 78 238 61 241 L 39 140 C 61 135 69 124 66 105 Z',shade,pen,4);
    oval('stamp',164,167,72,73,paper,pen,4);
    sign(164,167,104,pen);
    detail(0,71,170,34,pen);
    detail(1,281,142,43,pen);
    pile(307,198,5);
    path('loose','M 39 316 L 192 316 L 192 337 C 192 365 39 365 39 337 Z',fold,pen,4);
    oval('single',115.5,316,76.5,21,accent,pen,4);
    oval('die-front',115.5,316,53,11,null,onAccent,3);
  }
}

// The nearer thumb crosses the far palm. Each set of curled fingers shares
// one silhouette, with short creases ending inside the hand at the knuckles.
function handshake(s, signed) {
  const {ink,accent,onAccent,pen,paper,shade,decor,line,fold,path,oval,sign,detail,foot} = s;
  const lift = signed ? 34 : 0;
  const cut = (id,d,fill,edge=pen,width=5) => path(id,d,fill,edge,width,0,lift);
  if (signed) {
    path('agreement','M 95 236 L 95 24 C 95 18 99 14 105 14 L 254 14 L 304 64 L 304 236 Z',decor,line,4);
    path('fold','M 254 15 L 254 64 L 303 64 Z',line);
    sign(191,87,114,ink);
    path('rule','M 123 157 L 276 157',null,line,5);
  } else {
    path('word','M 121 30 C 121 18 129 10 142 10 L 258 10 C 271 10 279 18 279 30 L 279 104 C 279 117 271 124 258 124 L 226 124 L 197 144 L 201 124 L 142 124 C 129 124 121 117 121 104 Z',paper,pen);
    sign(200,67,98,pen);
  }
  foot(201,351+lift,140);
  cut('palm-l','M 65 210 C 112 201 128 175 157 163 C 173 157 192 161 207 174 L 284 235 C 305 253 299 274 278 272 ' +
    'C 282 287 269 301 252 296 C 248 311 238 319 222 315 C 209 338 191 328 175 319 L 108 277 L 58 261 Z',paper);
  cut('knuckles','M 278 272 C 264 266 246 248 234 242 M 252 296 C 239 291 222 275 211 269 M 222 315 C 213 312 203 304 193 297',null,pen,4);
  cut('thumb','M 336 153 C 295 175 282 177 250 167 C 214 154 200 154 175 180 L 142 207 C 130 216 145 234 165 232 ' +
    'C 184 231 197 212 213 207 C 235 215 261 233 287 250 L 335 225 Z',shade);
  cut('crease','M 213 207 C 226 209 240 203 246 191 M 144 207 C 153 204 162 211 163 219 L 152 226',null,pen,3);
  cut('fingers','M 100 249 L 112 238 C 122 228 139 234 139 248 C 152 234 169 244 168 259 C 180 252 197 261 194 278 ' +
    'C 206 275 216 286 211 299 L 198 318 C 189 332 174 332 163 321 L 139 309 C 128 302 122 297 115 288 L 98 271 C 92 264 93 255 100 249 Z',shade);
  cut('joints','M 139 248 C 128 258 118 269 115 280 M 168 259 C 154 271 143 284 139 296 M 194 278 C 181 289 171 304 169 313',null,pen,4);

  // A ribbed knit sleeve on the left and a shirt cuff under a jacket on the right.
  cut('sleeve-l','M 9 199 L 45 181 L 84 283 L 9 319 Z',accent);
  cut('cuff-l','M 40 184 L 67 171 L 105 267 L 78 280 Z',fold,pen,4);
  cut('ribbing','M 47 197 L 71 186 M 54 213 L 78 202 M 60 229 L 84 218 M 66 245 L 90 234 M 73 261 L 97 250',null,pen,3);
  cut('cuff-r','M 284 166 L 338 144 L 370 229 L 313 260 Z',paper,pen,4);
  cut('sleeve-r','M 308 145 L 391 115 L 391 243 L 347 263 Z',pen,ink,4);
  cut('seam-r','M 386 228 L 356 240 L 348 218',null,paper,3);
  oval('stud-r',322,235+lift,6,6,pen);
  detail(0,35,249+lift,38,onAccent);
  detail(1,359,175+lift,39,paper);
}

function emblem(s, banner) {
  const {ink,bg,accent,onAccent,pen,paper,mid,fold,rect,path,oval,sign,detail} = s;
  if (banner) {
    // A presentation pennant, with a cord, a turned hem and laurel branches.
    path('cord','M 54 79 L 200 17 L 346 79',null,ink,5);
    oval('hook',200,20,10,10,accent,ink,4);
    rect('rod',31,67,338,17,paper,7,pen,4);
    path('finials','M 9 75 L 26 58 L 43 75 L 26 92 Z M 391 75 L 374 58 L 357 75 L 374 92 Z',accent,pen,4);
    path('cloth','M 57 72 C 57 63 61 58 70 58 L 330 58 C 339 58 343 63 343 72 L 343 380 L 200 313 L 57 380 Z',accent,pen);
    rect('fold',59,74,282,25,fold);
    path('hem','M 59 97 L 341 97 M 73 99 L 73 354 L 200 296 L 327 354 L 327 99',null,onAccent,4);
    oval('mount',200,190,76,76,paper,pen);
    const branch = 'M 32 284 C 59 274 94 246 98 217 C 84 223 80 238 81 250 C 97 247 114 236 118 222 C 119 240 103 253 77 255 C 64 277 44 281 32 284 Z ' +
      'M 100 211 C 85 199 89 182 91 172 C 102 181 104 191 100 211 Z M 104 211 C 104 193 111 183 119 181 C 121 194 116 204 104 211 Z ' +
      'M 70 260 C 58 269 45 272 32 269 C 40 260 56 257 70 260 Z M 64 269 C 71 263 86 263 98 266 C 83 275 72 276 64 269 Z';
    path('laurel-l',branch,onAccent,null,0,200,0,-1);
    path('laurel-r',branch,onAccent,null,0,200,0,1);
    sign(200,190,112,pen);
    detail(0,104,304,37,onAccent);
    detail(1,296,304,37,onAccent);
  } else {
    path('left','M 37 137 L 178 204 L 139 347 L 84 288 L 9 293 L 69 231 Z',ink,pen,4);
    path('right','M 363 137 L 222 204 L 261 347 L 316 288 L 391 293 L 331 231 Z',ink,pen,4);
    path('crease','M 87 158 L 142 288 L 164 221 Z M 313 158 L 258 288 L 236 221 Z',mid);
    oval('mount',200,166,127,127,fold,pen,5);
    oval('seal',200,160,114,114,accent,pen,4);
    oval('rim',200,160,95,95,null,onAccent,4);
    path('gloss','M 122 101 C 143 75 174 61 208 61',null,onAccent,5);
    path('pin','M 147 282 L 174 332 L 200 311 L 226 332 L 253 282 C 220 298 180 298 147 282 Z',fold,pen,4);
    sign(200,161,132,onAccent);
    path('stitch','M 94 282 L 127 308 M 306 282 L 273 308',null,bg,4);
    detail(0,76,261,34,bg);
    detail(1,324,261,34,bg);
  }
}

/** @param {Art} art @param {{x:number,y:number,w:number,h:number}} box
 * @param {Palette} palette @param {number} [variant] @returns {SceneElement[]} */
export function buildArt(art, box, palette, variant = 0) {
  const c = new Canvas(palette);
  c.group('art',0,'grow');
  const picture = Object.hasOwn(illustrations,art.name) ? illustrations[art.name] : emblem;
  picture(studio(c,art,box),variant % 2 === 1);
  return c.elements;
}
