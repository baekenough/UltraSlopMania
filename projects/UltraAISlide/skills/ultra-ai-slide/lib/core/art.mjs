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
  const sign = (x,y,size,color) => c.icon('subject',art.icon,X(x),Y(y),size*scale,color,null,'draw',1.65);
  const detail = (n,x,y,size,color) => {
    const name = art.extras?.[n];
    if (name) c.icon('extra-'+n,name,X(x),Y(y),size*scale,color,null,'draw',1.9);
  };
  const foot = (x,y,w) => oval('shadow',x,y,w,12,c.p.decor);
  return { ...c.p, extras:art.extras?.length ?? 0, paper, pen, shade, mid, fold, rect, oval, stroke, path, sign, detail, foot };
}

// The same two speakers turn towards one another or hold a message together.
function people(s, shared) {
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
    path('bubble','M 128 90 C 115 10 266 5 274 70 C 282 120 233 137 207 132 L 169 158 L 176 128 C 150 121 133 106 128 90 Z',accent,pen,4);
    sign(201,78,81,onAccent);
    path('gesture','M 132 346 L 164 299 C 170 285 170 264 180 264 C 190 265 186 286 192 284 L 211 273 C 228 265 231 280 220 289 C 233 299 201 317 187 321 L 172 346 Z',paper,pen,5);
    path('fingers','M 220 289 L 204 298',null,pen,4);
    path('cuff','M 121 350 L 151 305 L 190 327 L 180 350 Z',fold,pen,4);
  }
}

function desk(s, laptop) {
  const {ink,accent,onAccent,pen,paper,shade,mid,fold,rect,path,oval,stroke,sign,detail,foot} = s;
  foot(200,345,176);
  if (laptop) {
    rect('monitor',58,67,309,224,pen,19,ink);
    rect('glass',70,79,285,193,paper,9);
    path('deck','M 58 289 L 366 289 L 387 329 L 34 329 Z',shade,pen,5);
    path('lip','M 34 329 L 387 329 C 386 339 382 343 371 343 L 51 343 C 40 343 35 337 34 329 Z',pen,ink,3);
    path('keys','M 101 298 L 330 298 L 335 309 L 96 309 Z',mid);
    rect('pad',180,314,64,10,mid,4);
    oval('camera',211,73,3,3,paper);
    sign(212,175,131,pen);
    detail(0,107,132,41,pen);
    detail(1,316,222,41,pen);
    path('leaves','M 62 280 C 58 232 14 253 10 192 C 59 198 56 218 62 236 C 56 190 89 175 100 170 C 108 211 84 226 76 246 C 88 232 110 233 119 239 C 104 271 84 258 73 280 Z',accent,pen);
    path('vein','M 65 285 C 62 248 76 221 86 205 M 60 255 L 37 228',null,pen,4);
    path('pot','M 21 275 L 111 275 L 100 336 L 34 336 Z',paper,pen);
    path('glaze','M 26 290 L 106 290 L 99 334 L 35 334 Z',fold);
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
    sign(s.extras ? 199 : 183,155,131,pen);
    path('cursor','M 250 195 L 296 216 L 276 223 L 269 243 Z',accent,pen,4);
    stroke('desk',13,330,386,330,ink,6);
    path('handle','M 342 257 C 393 240 392 310 345 301',null,accent,11);
    path('mug','M 268 243 L 352 243 L 348 304 C 346 332 276 332 273 304 Z',accent,pen,4);
    oval('coffee',310,244,41,8,onAccent);
    path('steam','M 309 218 C 289 199 329 189 311 165',null,pen,5);
  }
}

function documentPage(s, clipboard) {
  const {ink,accent,pen,paper,shade,mid,fold,rect,path,oval,stroke,sign,detail} = s;
  if (clipboard) {
    rect('back',74,42,267,323,accent,25,pen);
    rect('paper',89,62,236,282,paper,9,pen,4);
    path('fold','M 143 88 L 143 48 L 179 48 C 179 7 238 7 238 48 L 272 48 L 272 88 Z',mid,pen);
    oval('hole',208,44,9,9,paper,pen,4);
    path('binding','M 161 75 L 254 75',null,pen,5);
    sign(207,169,s.extras ? 110 : 124,pen);
    detail(0,120,132,37,pen);
    detail(1,293,132,37,pen);
  } else {
    path('back','M 108 48 L 358 88 L 312 375 L 63 334 Z',accent,pen);
    path('paper','M 56 27 L 223 27 L 299 103 L 299 349 L 46 349 L 46 37 C 46 30 50 27 56 27 Z',paper,pen);
    path('fold','M 223 28 L 223 102 L 299 102 Z',shade,pen);
    path('hole','M 76 98 L 76 99 M 76 177 L 76 178 M 76 256 L 76 257',null,mid,10);
    stroke('binding',94,31,94,345,shade,4);
    sign(171,166,116,pen);
    detail(0,130,73,38,pen);
    detail(1,259,145,38,pen);
  }
  const x = clipboard ? 0 : -10;
  path('signature',`M ${125+x} 280 C ${174+x} 273 ${198+x} 208 ${157+x} 243 C ${128+x} 270 ${148+x} 301 176 270 C 192 251 180 285 197 277 C 204 273 212 262 221 268`,null,pen,5);
  if (clipboard) {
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
  const {ink,accent,onAccent,pen,paper,shade,mid,rect,path,oval,stroke,sign,detail} = s;
  if (wide) {
    rect('cast',28,116,356,194,s.decor,33);
    rect('shell',19,97,359,198,pen,34,ink);
    rect('screen',31,109,335,174,paper,23);
    rect('speaker',40,171,9,49,pen,5);
    sign(197,183,107,pen);
    path('play','M 70 233 L 70 255 L 86 244 Z',pen);
    stroke('track',102,244,328,244,mid,6);
    stroke('played',102,244,222,244,pen,6);
    oval('knob',222,244,11,11,accent,pen,4);
    path('finger','M 256 378 L 220 339 L 180 320 C 157 307 169 288 190 294 L 221 303 L 207 265 C 201 241 227 236 235 256 L 254 296 C 255 281 270 278 278 289 C 279 274 296 273 304 285 C 316 268 329 284 335 301 C 348 330 335 349 337 378 Z',shade,pen);
    path('cuff','M 245 383 L 241 358 L 344 335 L 354 383 Z',accent,pen);
    oval('button',321,362,6,6,onAccent);
    detail(0,95,164,51,pen);
    detail(1,307,164,51,pen);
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
    oval('panel',198,263,58,58,paper,pen);
    sign(198,262,88,pen);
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
    detail(0,109,66,31,onAccent);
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
    sign(x,149,135,paper);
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
  const {accent,onAccent,pen,paper,shade,mid,fold,path,oval,sign,detail} = s;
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
    oval('sun',98,114,61,61,fold);
    path('ridge','M 15 232 L 105 90 L 172 164 L 194 133 L 306 240 Z',mid);
    path('snow','M 68 148 L 105 90 L 153 143 L 119 128 L 106 148 L 90 134 Z',paper);
    path('hill','M 14 235 C 94 229 152 175 215 167 C 283 156 336 163 385 180 L 385 340 C 323 369 69 364 14 340 Z',shade,pen,4);
    track='M 106 337 C 146 295 333 338 324 271 C 317 214 95 303 96 247 C 97 206 219 222 292 181';
    start=[106,337];
    stops=[[284,304],[157,253]];
  }
  path('trail',track,null,paper,map ? 18 : 30);
  path('track',track,null,pen,5);
  oval('start',...start,13,13,accent,pen,5);
  stops.forEach(([x,y],i) => {
    if (s.extras<=i) return;
    oval('stop-'+i,x,y,31,31,paper,pen,4);
    detail(i,x,y,40,pen);
  });
  const x = map ? 100 : 292;
  oval('cast',x,183,42,7,mid);
  path('pin',`M ${x} 185 C ${x-19} 153 ${x-72} 131 ${x-72} 83 C ${x-72} 2 ${x+72} 2 ${x+72} 83 C ${x+72} 131 ${x+19} 153 ${x} 185 Z`,accent,pen,4);
  sign(x,85,92,onAccent);
}

function balance(s, dial) {
  const {ink,bg,accent,onAccent,pen,paper,shade,mid,rect,path,oval,stroke,sign,detail,foot} = s;
  foot(200,353,153);
  if (dial) {
    path('body','M 126 135 L 273 135 L 322 340 L 79 340 Z',accent,pen);
    rect('base',61,325,280,23,ink,10,pen,4);
    rect('stem',173,118,54,54,mid,5,pen);
    oval('case',200,235,99,99,pen,ink,4);
    oval('face',200,235,87,87,paper);
    path('ticks','M 134 228 L 145 228 M 149 195 L 156 202 M 200 166 L 200 176 M 250 195 L 243 202 M 266 228 L 255 228',null,pen,5);
    path('needle','M 194 222 L 228 175 L 205 230 Z',accent,pen,3);
    oval('hub',200,225,9,9,pen);
    sign(200,273,75,pen);
    path('weights','M 80 101 L 91 44 L 159 44 L 172 101 Z M 190 101 L 202 19 L 298 19 L 314 101 Z',paper,pen);
    path('grips','M 113 44 L 113 29 L 137 29 L 137 44 M 232 19 L 232 7 L 266 7 L 266 19',null,ink,7);
    path('facets','M 94 47 L 108 47 L 102 99 L 83 99 Z M 204 22 L 221 22 L 211 99 L 193 99 Z',shade);
    detail(0,126,72,40,pen);
    detail(1,249,59,57,pen);
    path('tray','M 39 101 L 360 101 L 324 142 L 76 142 Z',shade,pen);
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
    oval('rim',200,105,61,61,null,onAccent,3);
    sign(200,104,95,onAccent);
  }
}

function clock(s, watch) {
  const {ink,accent,onAccent,pen,paper,shade,fold,path,oval,stroke,sign,detail,foot} = s;
  const x = watch ? 219 : 179, y = watch ? 228 : 207, radius = watch ? 134 : 140;
  if (watch) {
    path('stem','M 174 105 L 158 55 L 197 42 L 214 94 Z M 279 121 L 298 85 L 321 99 L 300 136 Z',shade,pen);
    path('button','M 130 41 L 201 18 L 213 47 L 140 70 Z M 294 71 L 333 95 L 324 110 L 285 86 Z',accent,pen);
    path('grooves','M 149 42 L 154 56 M 165 37 L 170 51 M 181 32 L 186 46 M 197 27 L 202 41',null,onAccent,4);
    path('motion','M 48 143 C 59 114 82 88 112 72 M 26 125 C 36 102 50 84 69 69',null,ink,6);
  } else {
    foot(187,363,155);
    path('feet','M 103 304 L 76 355 M 257 304 L 284 355 M 91 60 L 110 96 M 270 60 L 247 96',null,ink,13);
    path('bell','M 15 112 C 6 37 71 7 127 43 Z M 232 43 C 288 7 353 37 344 112 Z',accent,pen,5);
    path('hammer','M 179 82 L 179 44 M 157 44 L 201 44',null,ink,10);
  }
  oval('case',x,y,radius+6,radius+6,pen,ink,5);
  oval('face',x,y,radius-7,radius-7,paper);
  if (watch) path('sector','M 219 228 L 188 110 C 239 96 299 126 324 166 Z',fold);
  const ticks = [];
  for (let i=0;i<12;i++) {
    const dx=Math.cos(i*Math.PI/6), dy=Math.sin(i*Math.PI/6);
    const r=radius-21, tip=r-(i%3 ? 6 : 16);
    ticks.push('M',x+dx*r,y+dy*r,'L',x+dx*tip,y+dy*tip);
  }
  path('ticks',ticks.join(' '),null,pen,5);
  if (watch) {
    stroke('minute',x-12,y+7,303,180,pen,7);
    stroke('origin',x,y,195,137,pen,4);
    detail(0,162,193,41,pen);
    detail(1,261,282,45,pen);
  } else {
    stroke('hour',x,y,123,169,pen,12);
    stroke('minute',x,y,251,148,pen,9);
    stroke('seconds',x-10,y-16,221,279,fold,5);
    detail(0,111,233,37,pen);
    detail(1,161,276,37,pen);
  }
  oval('hub',x,y,12,12,accent,pen);
  const sx=watch ? 91 : 305, sy=watch ? 293 : 283;
  oval('dial',sx,sy,70,70,accent,pen,5);
  sign(sx,sy,94,onAccent);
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
    path('spine-2','M 194 62 L 310 33 L 379 303 L 263 331 Z',accent,pen);
    path('binding','M 200 86 L 315 57 M 255 299 L 371 270',null,onAccent,6);
    oval('pull-2',314,249,18,18,onAccent);
    oval('rivets-2',314,249,11,11,fold);
    sign(277,147,83,onAccent);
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
      if (i===2) sign(x+133,y+h/2,89,marks);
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

function emblem(s, banner) {
  const {ink,bg,accent,onAccent,pen,paper,mid,fold,rect,path,oval,sign,detail} = s;
  if (banner) {
    path('cord','M 74 93 L 200 19 L 324 93',null,ink,5);
    oval('hook',200,22,12,12,accent,ink,4);
    path('cloth','M 62 83 L 337 83 L 337 285 L 200 372 L 62 285 Z',accent,pen);
    path('hem','M 79 101 L 79 275 L 200 352 L 320 275 L 320 101',null,onAccent,4);
    rect('rod',30,72,340,17,paper,8,pen,4);
    path('loops','M 91 66 L 121 66 L 121 106 L 91 106 Z M 279 66 L 309 66 L 309 106 L 279 106 Z',fold,pen,4);
    oval('mount',200,198,85,85,paper,pen);
    path('fringe','M 167 355 L 167 370 M 183 365 L 183 381 M 200 374 L 200 391 M 217 365 L 217 381 M 233 355 L 233 370',null,ink,6);
    path('stitch','M 178 305 L 200 319 L 222 305',null,onAccent,5);
    sign(200,198,117,pen);
    detail(0,111,261,39,onAccent);
    detail(1,289,261,39,onAccent);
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
    detail(0,66,260,39,bg);
    detail(1,334,260,39,bg);
  }
}

const illustrations = { emblem, people, desk, document:documentPage, phone, storefront,
  board, path:route, balance, clock, stack, calendar };

/** @param {Art} art @param {{x:number,y:number,w:number,h:number}} box
 * @param {Palette} palette @param {number} [variant] @returns {SceneElement[]} */
export function buildArt(art, box, palette, variant = 0) {
  const c = new Canvas(palette);
  c.group('art',0,'grow');
  const picture = Object.hasOwn(illustrations,art.name) ? illustrations[art.name] : emblem;
  picture(studio(c,art,box),variant % 2 === 1);
  return c.elements;
}
