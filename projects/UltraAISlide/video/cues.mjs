// One beat = 30 frames at 120 BPM. All cuts and actions share this clock.
export const fps = 60;
export const duration = 33;
export const cuts = Object.freeze({
  topic: 0, ten: .5, spread: 1, typing: 1.5, enter: 3, board: 3.5,
  push: 4.5, slow: 5, detail: 5.5, draw: 6.25, pull: 8, parallel: 8.5, realtime: 11.25,
  wide: 12, finish: 14.5, flight: 16.5, reveal: 17, gallery: 17.5,
  timeline: 19.25, equation: 21, offline: 22.5, fold: 23, file: 23.5,
  disconnect: 24, talk: 24.5, next: 25.75, presenter: 27, advance: 28.5,
  brand: 30, signoff: 30.5
});

const sounds = {
  topic:'hit', ten:'pop', spread:'whoosh', typing:'click', enter:'click',
  board:'hit', push:'whoosh', slow:'tick', detail:'click', draw:'tick', pull:'whoosh',
  parallel:'hit', realtime:'tick', wide:'whoosh', finish:'chime',
  flight:'whoosh', reveal:'pop', gallery:'hit', timeline:'hit', equation:'hit',
  offline:'whoosh', fold:'whoosh', file:'pop', disconnect:'click', talk:'pop',
  next:'click', presenter:'hit', advance:'click', brand:'hit', signoff:'chime'
};
export const keystrokes = Object.freeze(Array.from({length:10},(_,i)=>(96+i*6)/fps));
export const cues = Object.freeze([
  ...Object.entries(cuts).map(([id,time])=>({id,time,kind:sounds[id]})),
  ...keystrokes.map((time,i)=>({id:'type-'+(i+1),time,kind:'key'})),
  {id:'cursors',time:4,kind:'tick'}, {id:'art',time:7,kind:'tick'},
  {id:'workers',time:10.5,kind:'tick'}
].sort((a,b)=>a.time-b.time).map(Object.freeze));
export default cues;
