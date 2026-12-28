import {cuts, fps} from '../cues.mjs';

// The shipped player exposes its pure functions outside a window. Evaluate
// the two actual Next presses in that realm, without booting its DOM or timers.
let player;
async function loadPlayer() {
  if (!player) {
    globalThis.__UAS_PLAYER_TEST__ = api => { player=api; };
    try {
      const path = typeof self==='undefined'
        ? '../../skills/ultra-ai-slide/lib/deck/player.client.js'
        : '/lib/deck/player.client.js';
      await import(new URL(path,import.meta.url).href);
    } finally {
      delete globalThis.__UAS_PLAYER_TEST__;
    }
  }
  return player;
}

async function sequence(steps) {
  const api=await loadPlayer();
  // Use the shipped whole-slide playback option in both windows.
  const data={clickSteps:false,slides:steps.map(steps=>({steps}))};
  let state=api.initial(data,cuts.offline*1000);
  const frames=[];
  for(let k=cuts.offline*fps;k<cuts.brand*fps;k++) {
    const t=k/fps;
    if (t===cuts.next || t===cuts.advance) state=api.dispatch(state,{cmd:'next'},t*1000).state;
    frames.push({current:state.slide-1,next:api.destination(state,{cmd:'next'}).slide-1,
      timer:api.duration(api.clock(state,t*1000).elapsedMs)});
  }
  return frames;
}

if (typeof self!=='undefined' && typeof window==='undefined') {
  self.onmessage=async ({data})=>{
    try { self.postMessage(await sequence(data)); }
    catch (e) { self.postMessage({error:e.message}); }
  };
}

export async function presenterSequence(slides) {
  const steps=slides.map(s=>s.steps);
  if (typeof window==='undefined') return sequence(steps);
  const worker=new Worker(new URL('./player.mjs',import.meta.url),{type:'module'});
  try {
    return await new Promise((resolve,reject)=>{
      worker.onmessage=({data})=>data.error ? reject(new Error(data.error)) : resolve(data);
      worker.onerror=e=>reject(new Error(e.message));
      worker.postMessage(steps);
    });
  } finally {
    worker.terminate();
  }
}
