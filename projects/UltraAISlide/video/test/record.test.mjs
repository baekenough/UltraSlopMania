import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {capture,playRecording,standIn,validateRecording,fixture} from '../record.mjs';
import {frameNumber,ticks,virtualClock} from '../replay.mjs';
import {duration,fps} from '../cues.mjs';
import {initialState,reduce} from '../../skills/ultra-ai-slide/ui/state.mjs';
import {frameAt} from '../../skills/ultra-ai-slide/ui/pacing.mjs';
import {validateScene} from '../../skills/ultra-ai-slide/lib/core/scene.mjs';

const source=await readFile(new URL('../fixtures/first-day.ndjson',import.meta.url),'utf8');
const sample=standIn(source);

test('stand-in is explicit, reproducible and streams real partials before the outline ends',async()=>{
  assert.deepEqual(sample,standIn(source));
  assert.equal(sample.standIn,true);
  assert.equal(sample.engine,'stand-in');
  assert.equal(sample.date,null);
  const first=await playRecording(sample);
  const again=await playRecording(sample);
  assert.deepEqual(first,again);
  const order=first.events.map(e=>e.type);
  assert.ok(order.includes('outline.partial'));
  assert.ok(order.indexOf('slide.patch')<order.indexOf('outline.done'));
  assert.equal(order.at(-1),'run.done');
  assert.equal(first.events.at(-1).data.elapsedMs,sample.doneMs);
  assert.equal(first.deck.slides.length,10);
  assert.ok(first.deck.slides.every(s=>s.complete && !s.fallback));
  assert.equal(first.events.filter(e=>e.type==='slide.done').length,10);
});

test('current fixture replays through production UI state at 60 Hz, with a frozen final timer',async()=>{
  const tape=JSON.parse(await readFile(fixture,'utf8'));
  const stream=await playRecording(tape);
  const frames=ticks(stream.events);
  let state=initialState(),active=0;
  for(let f=0;f<=frames.length+90;f++) {
    for(const e of frames[f]??[]) {
      state=reduce(state,{type:e.type,...e.data,seq:e.seq},e.ms);
      if(e.type==='slide.done') assert.deepEqual(validateScene(e.data.scene),[]);
      if(e.type==='slide.start') active++;
    }
    const now=f*1000/60;
    const view=frameAt(state,now,false);
    if(view.finished && state.frozen===null) state=reduce(state,{type:'painted'},now);
  }
  assert.ok(active>=10);
  const last=frameAt(state,tape.doneMs+2000);
  assert.equal(last.finished,true);
  assert.equal(last.done,10);
  assert.ok(last.elapsed>=tape.doneMs && last.elapsed-tape.doneMs<1000);
  assert.equal(frameAt(state,tape.doneMs+3000).timer,last.timer);
});

test('recording preserves engine text, split times and run.done, never provider fields or prompts',async()=>{
  const calls=new Map();
  for(const p of sample.pieces) {
    if(!calls.has(p.n)) calls.set(p.n,[]);
    calls.get(p.n).push(p);
  }
  let ms=0,stops=0;
  const engine={name:'claude',account:'private-account',async start({warm}){assert.equal(warm[1].count,10);},
    async stop(){stops++;},async generate({meta,onText,system,prompt}){
      assert.ok(system && prompt);
      const chunks=calls.get(meta.n??0);
      for(const {text} of chunks) { ms+=7;onText(text); }
      return {text:'private-result',logs:'private-logs'};
    }};
  const tape=await capture(engine,sample.topic,{clock:()=>ms});
  assert.equal(stops,1);
  assert.equal(tape.standIn,false);
  assert.equal(tape.engine,'claude');
  assert.equal(tape.doneMs,ms);
  assert.equal(tape.pieces.length,sample.pieces.length);
  assert.ok(tape.pieces.every((p,i)=>p.ms===(i+1)*7));
  assert.doesNotMatch(JSON.stringify(tape),/private-|system|prompt|<data>|account|\/Users\//);
  assert.deepEqual((await playRecording(tape)).deck,(await playRecording(sample)).deck);
});

test('unknown recording and delta fields are rejected before playback, including end markers',async()=>{
  for (const name of ['extra','message','__proto__','constructor']) {
    const run={...sample,[name]:'unrecorded'};
    assert.throws(()=>validateRecording(run),/필드/);
    await assert.rejects(playRecording(run),/필드/);
    const piece=structuredClone(sample);
    piece.pieces[0]={...piece.pieces[0],[name]:{data:'unrecorded'}};
    assert.throws(()=>validateRecording(piece),/필드/);
  }
  const real=JSON.parse(await readFile(fixture,'utf8'));
  const end=real.pieces.find(p=>p.end)??real.pieces.at(-1);
  end.extra=true;
  assert.throws(()=>validateRecording(real),/필드/);
  for (const name of ['end','failed']) {
    const tape=structuredClone(sample);
    tape.pieces[0][name]={extra:'unrecorded'};
    assert.throws(()=>validateRecording(tape));
  }
});

test('broken input, privacy-sensitive split strings and interrupted runs fail without publishing',async()=>{
  for(const text of ['/Users/test/file','unit@example.invalid']) {
    const bad=structuredClone(sample);
    bad.pieces[0].text=text.slice(0,4);
    bad.pieces[1].text=text.slice(4);
    assert.throws(()=>validateRecording(bad));
  }
  const bad=structuredClone(sample);
  bad.pieces[0].ms=bad.doneMs;
  assert.throws(()=>validateRecording(bad));
  await assert.rejects(playRecording({...sample,pieces:sample.pieces.slice(0,-1)}));
  let stopped=false;
  const controller=new AbortController();
  const engine={name:'codex',async start(){controller.abort();},async stop(){stopped=true;}};
  await assert.rejects(capture(engine,sample.topic,{signal:controller.signal}));
  assert.ok(stopped);
});

test('clock orders timers, cancels callbacks and queues nested frame requests one frame later',()=>{
  const clock=virtualClock(),seen=[];
  const note=n=>seen.push([n,clock.now()]);
  const timer=clock.setInterval(()=>note('interval'),5);
  clock.setTimeout(()=>clock.clearInterval(timer),11);
  const skipped=clock.setTimeout(()=>note('skipped'),3);
  clock.clearTimeout(skipped);
  clock.requestAnimationFrame(()=>{note('first');clock.requestAnimationFrame(()=>note('second'));});
  clock.cancelAnimationFrame(clock.requestAnimationFrame(()=>note('skipped')));
  clock.advance(16);
  clock.paint();
  clock.advance(32);
  clock.paint();
  assert.deepEqual(seen,[['interval',5],['interval',10],['first',16],['second',32]]);
  assert.throws(()=>clock.advance(1));
  for(let i=0;i<duration*fps;i++) assert.equal(frameNumber(i/fps),i);
  assert.equal(ticks([{ms:0},{ms:16},{ms:17}])[2][0].ms,17);
});

test('a failed attempt and an unterminated last line replay on their original clock',async()=>{
  let now=0;
  const fake={name:'codex',async start(){},async stop(){},
    async generate({meta,onText,prompt}){
      const n=meta.n??0;
      if(n===1 && !prompt.includes('재시도')) {
        now+=15;
        onText('{"t":"head","title":"첫 시도"}\n');
        throw new Error('hidden error');
      }
      const raw=sample.pieces.filter(p=>p.n===n).map(p=>p.text).join('').trimEnd();
      now+=32;
      onText(raw);
      return {text:raw};
    }};
  const tape=await capture(fake,sample.topic,{clock:()=>now});
  assert.ok(tape.pieces.some(p=>p.n===1 && p.failed));
  assert.ok(tape.pieces.some(p=>p.n===1 && p.attempt===2));
  assert.ok(!JSON.stringify(tape).includes('hidden error'));
  const replay=await playRecording(tape);
  assert.equal(replay.events.filter(e=>e.type==='slide.retry').length,1);
  assert.equal(replay.events.at(-1).ms,tape.doneMs);
  assert.ok(!JSON.stringify(replay.deck).includes('첫 시도'));
});
