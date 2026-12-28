import {presenterSequence} from './player.mjs';
import {cuts,fps} from '../cues.mjs';

// Browser uses the same skill root as the live app; node tests use its directory.
const root = new URL(typeof document === 'undefined' ? '../../skills/ultra-ai-slide/' : '/', import.meta.url);
const moduleAt = path => import(new URL(path,root).href);
const [spec, layout, render, scene, measure, text, constants] = await Promise.all([
  'lib/core/spec.mjs','lib/core/layout.mjs','lib/core/render.mjs','lib/core/scene.mjs',
  'lib/core/measure.mjs','lib/core/text.mjs','lib/core/constants.mjs'
].map(moduleAt));

export const {measureText,uncoveredChars} = measure;
export const {escapeXml} = text;
export const {APP_NAME} = constants;

function frames(deck) {
  const {scenes} = layout.layoutDeck(deck);
  if (scenes.length!==10) throw new Error('발표 자료의 장수를 확인하십시오');
  return scenes.map(s => {
    const issues = scene.validateScene(s);
    if (issues.length) throw new Error(s.n+'장 배치를 확인하십시오 '+issues.join(' '));
    return {svg:render.renderSceneSvg(s),
      title:s.title, notes:s.notes, steps:s.steps, bg:s.bg};
  });
}

function examples(source) {
  const {deck,skipped} = spec.parseDeckText(source);
  if (skipped.length || deck.slides.some(slide=>slide.fallback)) throw new Error('예시 자료를 확인하십시오');
  return frames(deck);
}

// Pick a shot from actual incoming patches, not from an assumed worker order.
export function direction(events, seconds) {
  if (!Number.isFinite(seconds) || seconds<=0) throw new Error('녹화 시간을 확인하십시오');
  // Play the outline and the final checks at normal speed when possible.
  // Only the drawing needs more screen time. Reserve the last UI paint.
  const title=events.find(e=>e.type==='outline.line');
  const start=Math.ceil((title?.ms??0)*fps/1000)/fps;
  const early=cuts.slow-cuts.board, slow=cuts.realtime-cuts.slow;
  const normal=early+cuts.finish-cuts.realtime;
  const needed=seconds-start+.5;
  const rate=needed<=slow+normal
    ? Math.max(.4,Math.ceil((needed-normal)*10/slow)/10)
    : Math.ceil(needed*10/(slow+normal))/10;
  const normalRate=Math.max(1,rate);
  const beats = [];
  for (const {type,ms,data} of events) {
    if (type!=='slide.patch') continue;
    const parts = data.patch.upsert.map(({el})=>el);
    const art = parts.some(el=>el.group==='art');
    const item = parts.some(el=>el.group.startsWith('item-'));
    if (!art && !item) continue;
    const delta = ms/1000-start;
    const drawing = delta-early*normalRate;
    const time = drawing<=0 ? cuts.board+delta/normalRate :
      cuts.slow+Math.min(slow,drawing/rate)+Math.max(0,drawing-slow*rate)/normalRate;
    const score = (art ? 5 : 0)-Math.abs(time-cuts.draw)-3*Math.max(0,time-cuts.pull,cuts.detail-time);
    beats.push({n:data.n,time,score});
  }
  const best = beats.sort((a,b)=>b.score-a.score)[0];
  if (!best) throw new Error('그리는 장면을 찾지 못했습니다');
  return {start,rate,normalRate,seconds,hero:best.n,arrival:best.time};
}

export async function assets(read, run) {
  const [subscription, index, family, logo, template] = await Promise.all([
    ...['subscription','indexing','thanks'].map(id=>read(new URL('../fixtures/'+id+'.ndjson',import.meta.url))),
    read(new URL('ui/logo.svg',root)), read(new URL('lib/deck/build-html.mjs',root))
  ]);
  const presenter = template.match(/<aside id="presenter"[^>]*>[\s\S]*?<\/aside>/)?.[0];
  if (!presenter || !presenter.includes('id="notes"') || !presenter.includes('id="next"')) {
    throw new Error('발표자 보기 구성을 확인하십시오');
  }
  const topic = run.topic.trim();
  if (!topic || uncoveredChars(topic).length) throw new Error('발표 주제의 글자를 확인하십시오');
  const thanks=examples(family);
  const gallery=[examples(index)[1],examples(subscription)[4],thanks[2]];
  // Zoom in on an uninterrupted excerpt of each actual speaker note.
  const excerpts=['먼저 고맙다는 말씀부터 드릴게요','일해 주셔서 고마워요'];
  for (const [i,line] of excerpts.entries()) {
    if (!thanks[i+1].notes.includes(line)) throw new Error('발표자 노트의 발췌 부분을 확인하십시오');
  }
  return {
    gallery,family:thanks,excerpts,playback:await presenterSequence(thanks),
    made:frames(run.deck), logo, presenter, topic, standIn:run.standIn,
    ...direction(run.events, run.doneMs/1000)
  };
}
