import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {fixture,playRecording} from '../record.mjs';
import {frameNumber,ticks} from '../replay.mjs';
import {initialState,reduce} from '../../skills/ultra-ai-slide/ui/state.mjs';
import {frameAt} from '../../skills/ultra-ai-slide/ui/pacing.mjs';
import {chooseGrid} from '../../skills/ultra-ai-slide/ui/geometry.mjs';
import {renderElement} from '../../skills/ultra-ai-slide/lib/core/render.mjs';
import {fps,duration,cues,cuts,keystrokes} from '../cues.mjs';
import {assets,direction,measureText,uncoveredChars} from './sources.mjs';
import {createVideo} from './main.mjs';
import {frame,SHOW_REPO} from './film.mjs';
import {camera,project,sourceTime,stage} from './timeline.mjs';

const read=url=>readFile(url,'utf8');
const run=await playRecording(JSON.parse(await read(fixture)));
const src=await assets(read,run);
const boxes=chooseGrid(10,1848,914).boxes.map(b=>({...b,x:b.x+36,y:b.y+80}));
const shotData={...src,boxes,standIn:false,durationLabel:'0:12.3',status:'10장 완성'};
const nFrames=duration*fps;
const repo='github.com/baekenough/UltraSlopMania';
const countWords=s=>s.trim().split(/\s+/).length;
function readable(text,seconds) {
  assert.ok(seconds>=.5+countWords(text)/4,text+' '+seconds+'s');
}

// Run the same local UI reducer and the real time buckets without opening a
// port. The stand-in document only implements the surface touched by main.mjs.
function surface() {
  const buckets=ticks(run.events);
  const nodes={view:{style:{}},camera:{style:{},append(child){this.child=child;}},picture:{},timer:{},status:{}};
  const doc={getElementById:id=>nodes[id],fonts:{load:async()=>{},ready:Promise.resolve()}};
  const replay={run,element:{contentDocument:doc},box:n=>boxes[n-1],ready:Promise.resolve()};
  let cursor=-1,state=initialState();
  replay.seek=async seconds=>{
    const target=frameNumber(seconds);
    if (target<cursor) { cursor=-1;state=initialState(); }
    while (cursor<target) {
      cursor++;
      for(const {type,ms,seq,data} of buckets[cursor]??[]) state=reduce(state,{...data,type,seq},ms);
      if (state.result && state.frozen===null && frameAt(state,cursor*1000/fps).finished) {
        state=reduce(state,{type:'painted'},cursor*1000/fps);
      }
    }
    const live=frameAt(state,cursor*1000/fps);
    nodes.timer.textContent=live.timer;
    nodes.status.textContent=live.status;
    replay.element.tree=live.slides.map(s=>s.text||s.elements.map(renderElement).join(''));
  };
  const film=createVideo(doc,async()=>({replay,frame,assets}),read);
  return {film,snapshot:()=>[nodes.view.style.cssText,nodes.camera.style.transform,
    nodes.picture.innerHTML,nodes.timer.textContent,...nodes.camera.child.tree]};
}

test('seek reproduces the picture, live SVG tree and camera across cuts in either direction',async()=>{
  const {film,snapshot}=surface();
  await film.ready;
  assert.deepEqual([film.fps,film.duration,film.cues],[60,33,cues]);
  const times=[...Object.values(cuts),1.6,3.25,3.48,src.arrival,8.8,11.333,15.5,16.51,17.4,17.89,
    18.5,20,21.95,22.75,23.6,25.1,26.5,29.1,31.49,duration-1/fps].sort((a,b)=>a-b);
  const states=new Map();
  for(const t of times) { await film.seek(t);states.set(t,snapshot()); }
  for(const t of times.reverse()) {
    await film.seek(t);
    assert.deepEqual(snapshot(),states.get(t));
    await film.seek(t);
    assert.deepEqual(snapshot(),states.get(t));
  }
  await Promise.all([film.seek(32),film.seek(7),film.seek(20)]);
  assert.deepEqual(snapshot(),states.get(20));
});

test('all full-rate frames keep editorial text inside the safe area for its reading time',()=>{
  const lines=new Map();
  const a=shotData;
  let last=0;
  for(let i=0;i<nFrames;i++){
    const shot=frame(i/fps,a,true);
    assert.equal(Math.round(shot.t*fps),i);
    assert.ok(shot.source>=last);
    last=shot.source;
    assert.doesNotMatch(shot.html+shot.view+shot.transform,/NaN|Infinity|undefined/);
    for(const l of shot.log) {
      assert.ok(l.size>=44 && l.x>=96 && l.x+l.w<=1824 && l.y>=54 && l.y+l.h<=1026,l.id+' '+i);
      assert.deepEqual(uncoveredChars(l.text),[]);
      assert.doesNotMatch(l.text,/·|\.$/);
      if (l.alpha<.99 || (l.id==='topic' && l.text!==src.topic)) continue;
      const id=l.id==='run-topic'?'topic':l.id;
      const r=lines.get(id)??{text:l.text,count:0};
      r.count++;
      lines.set(id,r);
    }
  }
  for(const {text,count} of lines.values()) readable(text,count/fps);
  assert.ok(lines.get('url').count>=2.5*fps);
  assert.equal(duration-cuts.signoff,2.5);
  assert.equal(duration-cuts.brand,3);
  assert.equal(lines.get('url').text,repo);
  assert.equal(frame(32,a).html.includes(repo),SHOW_REPO);
  assert.ok(!frame(32,a,false).html.includes(repo));
  assert.ok(frame(32,a).html.includes('Ultra<b>AI</b>Slide'));
  assert.equal(new Set(cues.map(c=>c.id)).size,cues.length);
  for(const [i,c] of cues.entries()){
    assert.ok(c.time>=0 && c.time<duration && (!i || cues[i-1].time<c.time));
    assert.ok(Math.abs(c.time*fps-Math.round(c.time*fps))<1e-6);
  }
});

test('all cuts, all ten typing clicks and the first-frame thumbnail agree with the cue sheet',()=>{
  for (const [id,time] of Object.entries(cuts)) {
    const c=cues.filter(c=>c.time===time);
    assert.equal(c.length,1,id);
    assert.equal(c[0].id,id);
    assert.ok(['hit','whoosh','click','chime','pop','tick'].includes(c[0].kind),id);
  }
  const first=frame(0,shotData);
  assert.equal(first.html.match(/class="uas-slide"/g).length,10);
  assert.doesNotMatch(first.html,/opacity:0/);
  const ten=t=>frame(t,shotData).log.find(l=>l.id==='ten');
  assert.equal(ten(0).text,'10장');
  assert.equal(ten(0).alpha,1);
  assert.ok(ten(.5).y<ten(0).y && ten(.5).y<ten(.8).y);
  assert.equal(ten(0).y-ten(.5).y,10);
  const lead=first.log.find(l=>l.id==='lead');
  assert.ok(ten(.5).y>=lead.y+lead.size);
  const typed=t=>frame(t,shotData).log.find(l=>l.id==='topic')?.text??'';
  assert.deepEqual(cues.filter(c=>c.kind==='key').map(c=>c.time),keystrokes);
  for (const t of keystrokes) assert.ok(typed(t).length>typed(t-1/fps).length);
  assert.equal(typed(cuts.enter),src.topic);
});

test('the product clock runs visibly across the compressed wait and its label survives the cut',async()=>{
  const {film,snapshot}=surface();
  await film.ready;
  const values=[];
  for(let k=cuts.enter*fps;k<cuts.push*fps;k++){
    const t=k/fps;
    await film.seek(t);
    const [,,html,timer]=snapshot();
    const lines=frame(t,{...shotData,durationLabel:timer}).log;
    const skip=lines.find(l=>l.id==='skip');
    assert.ok(skip && html.includes(skip.text));
    if (!run.standIn) assert.equal(html.split(timer).length-1,1);
    const label=lines.find(l=>l.id==='timer');
    assert.ok(skip.x+skip.w<label.x-30);
    if (t>=cuts.board) {
      const topic=lines.find(l=>l.id==='run-topic');
      assert.ok(topic.x+topic.w<skip.x-24);
    }
    if (t<=cuts.board) values.push(timer);
  }
  readable('대기 시간을 건너뜁니다',cuts.push-cuts.enter);
  assert.equal(values[0],'0:00.0');
  if(!run.standIn && run.doneMs===9540) {
    assert.equal(values.at(-1),'0:03.1');
    assert.ok(new Set(values).size>=29);
  }
  assert.ok(!frame(cuts.push,shotData).log.some(l=>l.id==='skip'));
});

test('real status, playback rates and the single completion time come from the replay',async()=>{
  const {film,snapshot}=surface();
  await film.ready;
  const first=run.events.find(e=>e.type==='outline.line');
  assert.equal(src.start,Math.ceil(first.ms*fps/1000)/fps);
  assert.ok(src.hero>=1 && src.hero<=10);
  const positions=['0:01.1','0:03.8','0:09.9'].map(durationLabel=>
    frame(cuts.slow,{...shotData,durationLabel}).log.filter(l=>['timer','rate'].includes(l.id)).map(l=>l.x));
  for (const x of positions) assert.deepEqual(x,positions[0]);
  if (!run.standIn && run.doneMs===9540) {
    assert.equal(src.hero,1);
    assert.ok(Math.abs(src.arrival-cuts.draw)<1/fps);
    assert.equal(src.rate,.4);
    assert.equal(src.normalRate,1);
    assert.equal(cuts.detail-cuts.board,2);
    assert.equal(sourceTime(cuts.slow,src)-src.start,cuts.slow-cuts.board);
  }
  for (const t of [cuts.board,cuts.slow,cuts.detail,7.5,8.5,9.5,10.9,11,cuts.realtime,12,13,14.5,16.45]) {
    await film.seek(t);
    const [,,html,timer,...tree]=snapshot();
    assert.equal(html.split(timer).length-1,run.standIn?0:1);
    if (t===cuts.board) assert.ok(tree[0].length>0);
    if (t>=cuts.slow && t<cuts.finish) assert.ok(html.includes((t<cuts.realtime?src.rate:src.normalRate)+'배속'));
    if (t>=cuts.parallel && t<cuts.wide) assert.match(html,/여러 장을 동시에 그립니다/);
    else assert.doesNotMatch(html,/여러 장을 동시에 그립니다/);
    if (t<cuts.finish) assert.doesNotMatch(html,/슬라이드 10장/);
    if (t>=cuts.finish) {
      assert.ok(html.includes('10장 완성'));
      if (!run.standIn && run.doneMs===9540) assert.equal(timer,'0:09.9');
    }
  }
  for(const seconds of [7.1,10.5,11.01,22,37.4,78.1]){
    const a={...shotData,...direction(run.events,seconds),durationLabel:'1:18.4'};
    assert.ok(sourceTime(cuts.finish,a)>=seconds+.49);
    assert.equal(sourceTime(cuts.board,a),a.start);
    assert.ok(frame(5,a).html.includes(a.rate+'배속'));
    assert.ok(frame(15.5,a).html.includes('1:18.4'));
    assert.ok(!frame(15.5,{...a,standIn:true}).html.includes('1:18.4'));
  }
});

test('the lens keeps the laptop check intact, then holds four to six full cards while workers draw',()=>{
  const a=shotData;
  const buckets=ticks(run.events);
  let state=initialState(),cursor=-1,parallel=0;
  for (let k=cuts.board*fps;k<cuts.flight*fps;k++) {
    const t=k/fps, lens=camera(t,a);
    const shot=frame(t,a);
    assert.match(shot.view,/left:0px;top:148px;width:1920px/);
    assert.doesNotMatch(shot.view,/clip-path/);
    const shown=boxes.map((b,i)=>({...project(b,lens),i}));
    const visible=shown.filter(({cx,cy,w})=>cx-w/2>=0 && cx+w/2<=1920 &&
      cy-w*9/32>=stage.y && cy+w*9/32<=1080);
    assert.doesNotMatch(shot.html,/class="edge"/);
    if (t===cuts.board) assert.ok(shown[0].w>1350);
    if (t>=cuts.slow && t<cuts.detail) assert.ok(shown[0].w>890 && shown[1].w>890);
    if (t>=cuts.detail && t<cuts.parallel) {
      const {cx,cy,w}=shown[a.hero-1];
      const clearance=9*lens.zoom;
      assert.ok(cx+w/2+clearance<1920 && cy+w*9/32+clearance<1080);
      const [top,right,bottom,left]=lens.crop;
      const b=boxes[a.hero-1];
      assert.ok(b.x-left>=9 && b.y-top>=9);
      assert.ok(b.x+b.w+9<=1920-right && b.y+b.h+9<=1080-bottom);
      for (const other of boxes.filter(box=>box!==b)) {
        assert.ok(other.x>=1920-right || other.x+other.w<=left ||
          other.y>=1080-bottom || other.y+other.h<=top);
      }
      if (t<=cuts.pull) assert.ok(Math.abs(cx-960)<1 && w>1350);
    }
    if (t>=cuts.parallel && t<cuts.wide) {
      assert.ok(visible.length>=4 && visible.length<=6,t+' '+visible.length);
      assert.ok(visible.some(v=>v.i===1));
      assert.ok(lens.zoom*16>=21 && lens.zoom*22>=29);
      const target=frameNumber(shot.source);
      while(cursor<target) {
        for(const e of buckets[++cursor]??[]) state=reduce(state,{...e.data,type:e.type,seq:e.seq},e.ms);
      }
      const live=frameAt(state,target*1000/fps);
      const busy=visible.filter(({i})=>!live.slides[i].final && live.slides[i].elements.length);
      if (busy.length>=2) parallel++;
    }
    if (t>=cuts.finish) {
      assert.equal(visible.length,10);
      const span=shown[6].cx-shown[3].cx+shown[3].w;
      assert.ok(span>1920*.94);
    }
  }
  if (!run.standIn && run.doneMs===9540) assert.ok(parallel>=fps*3,parallel+' frames');
});

test('opaque flight grows out of the actual grid at three times raster size, with only the central slide behind',()=>{
  for(let k=cuts.flight*fps;k<cuts.gallery*fps;k++) {
    const t=k/fps,{html}=frame(t,shotData);
    assert.equal(html.match(/scale\(0\.33333333\)/g).length,10);
    assert.doesNotMatch(html,/opacity:0|class="scene/);
    assert.equal(html.match(/class="uas-slide"/g).length,t>cuts.reveal?11:10);
    if(t>cuts.reveal) assert.ok(html.includes(src.gallery[0].svg));
  }
  const initial=frame(cuts.flight,shotData).html;
  const lens=camera(cuts.flight,shotData);
  const starts=Array.from(initial.matchAll(/airborne" style="left:([\d.-]+)px;top:([\d.-]+)px;width:([\d.]+)px/g));
  assert.equal(starts.length,10);
  for (const [i,[,x,y,w]] of starts.reverse().entries()) {
    const p=project(boxes[i],lens);
    assert.ok(Math.abs(x*1+w/2-p.cx)<.01 && Math.abs(y*1+w*9/32-p.cy)<.01 && Math.abs(w/3-p.w)<.01);
  }
});

test('the three examples retain their finished layouts, reading times and verified numbers',()=>{
  const times=[cuts.gallery,cuts.timeline,cuts.equation,cuts.offline];
  assert.equal(cuts.gallery,17.5);
  for(let k=cuts.gallery*fps;k<cuts.timeline*fps;k++){
    const shot=frame(k/fps,shotData);
    const line=shot.log.find(l=>l.id==='examples');
    const top=Number(shot.html.match(/class="slide hero" style="[^"]*top:([\d.]+)px/)[1]);
    assert.equal(line.text,'다른 주제로 만든 발표');
    assert.ok(line.y+line.h+20<=top);
  }
  assert.ok(!frame(cuts.timeline,shotData).log.some(l=>l.id==='examples'));
  assert.equal(new Set(src.gallery.map(s=>s.bg)).size,3);
  for(const [i,s] of src.gallery.entries()) {
    readable(s.title,times[i+1]-times[i]);
    assert.equal(times[i+1]-times[i]-(i===2?.25:.5),1.25);
    assert.ok(frame(times[i],shotData).html.includes(s.svg));
    assert.ok(frame(times[i+1]-1/fps,shotData).html.includes(s.svg));
    assert.doesNotMatch(s.title,/·|\.$|다면|라면|수 있습니다/);
  }
  const text=src.gallery[1].svg.replace(/<[^>]+>/g,'');
  let monthly=0,total=0,old=0,raised=0;
  for(let month=1;month<=35;month++) {
    const a=9900*.97**(month-1),b=12900*.95**(month-1);
    old+=a;
    raised+=b;
    if (b<a && !monthly) monthly=month;
    if (raised<old && !total) total=month;
    if (month===13 || month===14) {
      for (const amount of [b,a]) assert.ok(text.includes(Math.round(amount).toLocaleString('ko-KR')+'원'));
    }
  }
  assert.deepEqual([monthly,total],[14,35]);
  for (const n of [monthly,total]) assert.ok(text.includes(n+'개월째'));
  assert.ok(src.gallery[2].title.includes(30*12+'개월'));
});

test('ten pages fold into one file before the network goes off and the deck advances',()=>{
  const at=t=>frame(t,shotData);
  const bundle=at(cuts.fold).html;
  assert.equal(bundle.match(/class="uas-slide"/g).length,10);
  for(const page of src.family) assert.ok(bundle.includes(page.svg));
  assert.equal(at(cuts.offline).html.includes(src.gallery[2].svg),true);
  const file=at(cuts.disconnect);
  assert.equal(file.html.match(/class="uas-slide"/g).length,1);
  assert.ok(file.html.includes(src.family[0].svg) && file.html.includes('.html'));
  assert.ok(file.html.includes('HTML 파일 하나로'));
  assert.ok(at(cuts.talk-1/fps).html.includes('stroke-dashoffset="0"'));
  assert.equal(at(cuts.talk-1/fps).log.find(l=>l.id==='talk').alpha,0);
  assert.equal(at(cuts.talk+.25).log.find(l=>l.id==='talk').alpha,1);
  assert.ok(at(cuts.next+.25).html.includes(src.family[1].svg));
  assert.equal(cuts.presenter-(cuts.next+.25),1);
  readable(src.family[0].title,cuts.next-(cuts.file+.3));
  readable(src.family[1].title,cuts.advance-(cuts.next+.25));
});

test('both previews, timer and verbatim note excerpt follow the same player command on the beat',()=>{
  assert.equal(cuts.brand-cuts.presenter,3);
  for(let k=cuts.presenter*fps;k<cuts.brand*fps;k++){
    const t=k/fps,n=t<cuts.advance?1:2;
    const sheet=frame(t,shotData).html;
    assert.ok(sheet.includes(src.family[n].svg) && sheet.includes(src.family[n+1].svg));
    assert.ok(sheet.includes(src.excerpts[n-1]));
    assert.ok(sheet.includes('id="timer">00:00:0'+Math.floor(t-cuts.next)+'</time>'));
    assert.doesNotMatch(sheet,/<aside[^>]+hidden|class="scene" style="[^"]*transform/);
  }
  for (const [i,line] of src.excerpts.entries()){
    assert.ok(src.family[i+1].notes.includes(line));
    readable(line,i?cuts.brand-cuts.advance:cuts.advance-cuts.presenter);
    assert.ok(measureText(line,{size:64,weight:700,tracking:-.035})<1680);
  }
  assert.ok(795+54+23+20+64*1.2<1026);
});
