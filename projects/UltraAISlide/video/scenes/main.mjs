import {fps,duration,cues} from '../cues.mjs';
import {timecode,sourceTime} from './timeline.mjs';

async function read(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error('영상 자료를 불러오지 못했습니다 '+url.pathname);
  return response.text();
}

async function load() {
  const [{replay},{assets},{frame}] = await Promise.all([
    import('../replay.mjs'), import('./sources.mjs'), import('./film.mjs')
  ]);
  return {replay,assets,frame};
}

async function prepare(document,loader,readText) {
  const camera = document.getElementById('camera');
  const view = document.getElementById('view');
  const picture = document.getElementById('picture');
  const {replay,assets,frame}=await loader();
  camera.append(replay.element);
  const [src] = await Promise.all([
    assets(readText,replay.run), replay.ready,
    ...[500,700,800].map(w=>document.fonts.load(w+' 80px "Pretendard Variable"','발표 UltraAISlide'))
  ]);
  await document.fonts.ready;
  const paint = async seconds => {
    const t=timecode(seconds);
    await replay.seek(sourceTime(t,src));
    const boxes=src.made.map((_,i)=>replay.box(i+1));
    // Completion can include one more UI paint after the last engine token.
    // Magnify the time shown in the actual board, including that paint.
    const board=replay.element.contentDocument;
    const durationLabel=board.getElementById('timer').textContent;
    const status=board.getElementById('status').textContent;
    const shot=frame(t,{...src,boxes,durationLabel,status});
    view.style.cssText=shot.view;
    camera.style.transform=shot.transform;
    picture.innerHTML=shot.html;
  };
  await paint(0);
  return paint;
}

// Install the API synchronously, before any import or resource can finish.
export function createVideo(doc,loader=load,readText=read) {
  const prepared=prepare(doc,loader,readText);
  const ready=prepared.then(()=>undefined);
  let pending=ready;
  function seek(seconds) {
    const paint=pending.then(async()=> (await prepared)(seconds));
    pending=paint.catch(()=>{}); // Surface this rejection to the caller but keep later seeks usable.
    return paint;
  }
  return Object.freeze({fps,duration,cues,ready,seek});
}
if (typeof window!=='undefined') window.VIDEO=createVideo(document);
