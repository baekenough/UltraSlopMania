import {cuts, duration, fps} from '../cues.mjs';

export const clamp = n => Math.max(0,Math.min(1,n));
export const mix = (a,b,t) => a+(b-a)*t;
export const phase = (t,a,b) => clamp((t-a)/(b-a));
export const out = u => 1-(1-u)**3;
export const ease = u => u*u*u*(10+u*(6*u-15));
export const ramp = (t,a,b) => ease(phase(t,a,b));
export const f = n => Math.round(n*1000)/1000;

export function timecode(seconds) {
  if (!Number.isFinite(seconds)) throw new TypeError('재생 시간을 확인하십시오');
  return Math.min(duration,Math.max(0,Math.floor(fps*seconds+1e-7)/fps));
}

// The compressed wait uses exactly the same UI clock as the board.
// Replay ticks continue across the cut, including the frames between samples.
export function sourceTime(t,src) {
  if (t<cuts.board) return src.start*phase(t,cuts.enter,cuts.board);
  const drawing=Math.max(0,Math.min(t,cuts.realtime)-cuts.slow);
  const normal=t-cuts.board-drawing;
  return Math.min(src.seconds+1.8,src.start+normal*src.normalRate+drawing*src.rate);
}

export const stage = {x:0,y:148,w:1920,h:932};

export function camera(t,src) {
  const cards=src.boxes;
  if (!cards.every(Boolean)) return {x:0,y:0,zoom:1,crop:[0,0,0,0]};
  const left=Math.min(...cards.map(b=>b.x)), right=Math.max(...cards.map(b=>b.x+b.w));
  const top=Math.min(...cards.map(b=>b.y)), bottom=Math.max(...cards.map(b=>b.y+b.h));
  const midX=(left+right)/2, midY=(top+bottom)/2;
  const card=cards[src.hero-1];
  const dx=(right-left-card.w)/3, dy=(bottom-top-card.h)/2;
  const wide=Math.min((stage.w-88)/(right-left),(stage.h-86)/(bottom-top));
  const medium=Math.min((stage.w-60)/(3*dx),(stage.h-70)/(card.h+dy));
  const close=(stage.h-106)/card.h;
  // Crop the source in its empty gutters, never through another card.
  // Leave space for the check, active outline and labels outside the card.
  function shot(x,y,zoom,isolate=false) {
    const crop=isolate ? [card.y-12,1920-card.x-card.w-12,1080-card.y-card.h-12,card.x-12]
      : [top-30,0,1080-bottom-30,0];
    return {x:stage.w/2-x*zoom,y:stage.h/2-y*zoom,zoom,crop:crop.map(v=>Math.max(0,v))};
  }
  if (t<cuts.detail) {
    const [one,two]=cards;
    const reveal=ramp(t,cuts.board+.22,cuts.push+.24);
    const pair=(stage.w-72)/(two.x+two.w-one.x);
    const zoom=mix(close*.94,pair,reveal);
    const x=one.x+one.w/2+(two.x-one.x)*reveal/2;
    // Keep the margins around the drafts open for the travelling outline tag.
    return shot(x,one.y+one.h/2+40*reveal,zoom);
  }
  if (t<cuts.parallel) {
    const zoom=close*(.97+.03*ramp(t,cuts.detail,cuts.pull)-.045*ramp(t,cuts.pull,cuts.parallel));
    return shot(card.x+card.w/2,card.y+card.h/2,zoom,true);
  }
  // Cut on the beat: the cream neighbour enters fully lit and whole.
  const travel=ramp(t,cuts.parallel+.25,cuts.wide-.12);
  const all=ramp(t,cuts.wide,cuts.wide+.9);
  return shot(midX+dx*.5*travel*(1-all),midY-dy*.5*(1-all),mix(medium,wide,all));
}

export function project(box,lens) {
  return {cx:stage.x+lens.x+(box.x+box.w/2)*lens.zoom,
    cy:stage.y+lens.y+(box.y+box.h/2)*lens.zoom,w:box.w*lens.zoom};
}

export function chapter(t) {
  if (t<cuts.board) return 'topic';
  if (t<cuts.flight) return 'board';
  if (t<cuts.gallery) return 'flight';
  if (t<cuts.offline) return 'gallery';
  if (t<cuts.presenter) return 'offline';
  if (t<cuts.brand) return 'presenter';
  return 'brand';
}
