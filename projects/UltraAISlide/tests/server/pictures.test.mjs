import test from 'node:test';
import assert from 'node:assert/strict';
import { createRun } from '../../skills/ultra-ai-slide/lib/server/orchestrator.mjs';
import { buildSlidePrompt, createArtPicker } from '../../skills/ultra-ai-slide/lib/server/prompts.mjs';
import { createEngine } from '../../skills/ultra-ai-slide/lib/server/engines/index.mjs';
import { ART_NAMES } from '../../skills/ultra-ai-slide/lib/core/art.mjs';
import { ndjson, until } from './helpers.mjs';

const menu = prompt => prompt.match(/^art\.name=([a-z,]+) /m)?.[1].split(',') ?? [];
const example = prompt => prompt.split('\n').filter(s => s.startsWith('{')).map(JSON.parse);
const thanks = '30년 일하고 퇴직하는 아버지께 딸이 드리는 감사 인사';
const kinds = ['cover','statement','timeline','statement','compare','closing'];
const makeSlides = types => types.map((kind,i) => ({n:i+1,kind,outlineTitle:(i+1)+'번째 장입니다'}));
const header = s => ({t:'slide',n:s.n,kind:s.kind,title:s.outlineTitle});
const end = {t:'end'};
const notes = {t:'notes',text:'다음 모임은 함께 정합니다'};
const picture = name => ({t:'art',name,icon:'heart',extras:['house','calendar']});

test('A8 · only this worker’s allocated art names appear in instructions and example, with one accent side',()=>{
  const slides=makeSlides(kinds);
  const deck={count:slides.length,slides};
  for(const variant of ['a','b','c']) {
    const used=new Set(),systems=new Set();
    for(const slide of slides) {
      const input={topic:'공방',slide,deck,variant};
      const {system,prompt}=buildSlidePrompt(input);
      assert.doesNotMatch(system,/art\.name=/);
      systems.add(system);
      const names=menu(prompt),rows=example(prompt);
      if(['cover','statement','closing'].includes(slide.kind)) {
        assert.ok(names.length);
        for(const name of names) {
          assert.ok(ART_NAMES.includes(name) && !used.has(name));
          used.add(name);
        }
        assert.deepEqual(menu(buildSlidePrompt({...input,retryReason:'failed'}).prompt),names);
        assert.equal(rows[1].t,'art');
        assert.equal(rows[1].name,names[0]);
      } else {
        assert.deepEqual(names,[]);
        assert.ok(!rows.some(r=>r.t==='art'));
      }
      if(slide.kind==='compare') {
        assert.match(system,/compare.*accent:true는 한쪽만/);
        assert.equal(rows.filter(r=>r.t==='side' && r.accent).length,1);
      }
    }
    assert.equal(systems.size,1);
  }
});

test('A8 · topic, kind and number break ties, specific subjects win, names cycle only after all twelve',()=>{
  const pick=(topic,kind='cover',n=1)=>createArtPicker(topic,10)({kind,n,outlineTitle:'첫 소식입니다'});
  assert.deepEqual(pick('수선'),pick('수선'));
  for(const vary of [i=>pick('수선'+i),i=>pick('수선','statement',i+1),
    i=>pick('수선',['cover','statement','closing'][i%3])]) {
    assert.ok(new Set(Array.from({length:10},(_,i)=>vary(i).join())).size>1);
  }
  for(const [topic,name] of [[thanks,'people'],['데이터베이스 인덱스','stack'],['매장 입구','storefront'],
    ['전화로 안부를 묻습니다','phone'],['손익 비교','balance'],['업무 장비','desk'],['회의 실적','board'],
    ['걸리는 시간','clock'],['내일 일정','calendar'],['서류 작성','document'],['여행 경로','path'],['축하','emblem']]) {
    const names=createArtPicker(topic,10)({n:1,kind:'cover',outlineTitle:topic});
    assert.equal(names[0],name,topic);
  }
  for(let count=3;count<=20;count++) {
    const allocate=createArtPicker('공방',count);
    const group=new Set();
    for(let i=0;i<count;i++) {
      if(i && !(i%ART_NAMES.length)) group.clear();
      const names=allocate({n:i+1,kind:i%2?'statement':'cover',outlineTitle:'천을 모읍니다'});
      assert.ok(names.length);
      for(const name of names) {
        assert.ok(!group.has(name),count+'/'+(i+1)+' '+name);
        group.add(name);
      }
      if(i===11) assert.equal(group.size,12);
    }
  }
});

test('A8 A19 · reserve on outline, stream corrected names once, retry with the same choices, keep them through editing',async()=>{
  const calls=[],events=[];
  const slides=makeSlides(['cover','statement','closing','statement','closing']);
  const engine={name:'codex',async generate(options){
    const {meta,onText}=options;
    if(meta.stage==='outline') {
      onText(ndjson({t:'deck',title:'공방'},header(slides[0])));
      assert.equal(calls.length,1);
      for(const s of slides.slice(1)) onText(ndjson(header(s)));
      onText(ndjson(end));
    } else if(meta.stage==='edit') {
      assert.doesNotMatch(options.prompt,/"t":"art"/);
      onText(ndjson({t:'fix',n:1,why:'filler'},{t:'head',title:'단추를 달아 드립니다',items:0},
        picture('not-a-picture'),notes,end,{t:'done'}));
    } else {
      calls.push(options);
      await new Promise(resolve=>options.signal.addEventListener('abort',resolve,{once:true}));
    }
  }};
  const run=createRun({engine,topic:'공방',count:5,emit:(type,data)=>events.push({type,...data})});
  await until(()=>calls.length===5);
  const names=calls.map(c=>menu(c.prompt));
  assert.equal(new Set(names.flat()).size,names.flat().length);
  assert.equal(names[0].length,2);
  const current=()=>run.deck().slides;
  const deliver=(call,name)=>{
    const {n}=call.meta;
    call.onText(ndjson({t:'head',title:slides[n-1].outlineTitle,items:0}));
    const row=ndjson(picture(name));
    call.onText(row.trimEnd());
    assert.ok(!current()[n-1].art);
    call.onText('\n');
    const expected=names[n-1].includes(name)?name:names[n-1][0];
    const {t,...art}=picture(expected);
    assert.deepEqual(current()[n-1].art.name,art.name);
    assert.deepEqual(current()[n-1].art.extras,art.extras);
    assert.equal(current()[n-1].art.icon,'heart');
    const patches=()=>events.filter(e=>e.type==='slide.patch' && e.n===n);
    const drawn=patches().length;
    assert.equal(drawn,2);
    call.onText(ndjson(notes,end));
    assert.equal(patches().length,3);
    assert.equal(current()[n-1].art.name,art.name);
  };
  calls[1].onText(ndjson(end));
  await until(()=>calls.length===6);
  assert.deepEqual(menu(calls[5].prompt),names[1]);
  deliver(calls[4],names[0][0]);
  deliver(calls[3],'unknown');
  deliver(calls[2],undefined);
  deliver(calls[5],names[0][1]);
  deliver(calls[0],names[0][1]);
  const before=current().map(s=>s.art);
  assert.equal(new Set(before.map(a=>a.name)).size,5);
  assert.equal((await run.done).status,'done');
  await until(()=>!run.editing);
  assert.deepEqual(current().map(s=>s.art),before);
  assert.equal(current()[0].title,'단추를 달아 드립니다');
  assert.equal(events.filter(e=>e.type==='slide.retry').length,1);
  assert.equal(events.at(-1).type,'edit.done');
});

test('A8 · gratitude speeches replace forbidden kinds before the outline event and worker, including repeated kinds',async()=>{
  for(const [topic,title,gratitude,voice] of [[thanks,'퇴직',true],['선생님께 전하는 감사의 말씀','모임',true],
    ['어머니 생신','고마운 마음을 전합니다',true],['내부 감사 보고서','정기 감사 결과',false],
    ['회계 감사 인사 부문','내부 감사 결과',false,'감사인→인사팀'],
    ['가족 모임','함께한 시간',true,'딸이 아버지께 감사를 전합니다'],
    ['부모님 노고에 감사하는 발표','저녁 모임',true],
    ['신입사원 첫날','안내',false]]) {
    const events=[],workers=[];
    const types=['cover','dialog','checklist','checklist','dialog','statement','statement','closing'];
    const slides=makeSlides(types);
    slides[2].outlineTitle='지나온 시간을 돌아봅니다';
    const engine={name:'claude',async generate({meta,onText,prompt}){
      if(meta.stage==='outline') {
        onText(ndjson({t:'deck',title,voice},...slides.map(header),end));
      } else {
        workers.push([meta.n,meta.kind]);
        assert.match(prompt,new RegExp('장 '+meta.kind+' '));
        const rows=example(prompt);
        rows[0].title=slides[meta.n-1].outlineTitle;
        onText(ndjson(...rows));
      }
    }};
    const run=createRun({engine,edit:false,topic,count:slides.length,emit:(type,data)=>events.push({type,...data})});
    await run.done;
    const outline=events.filter(e=>e.type==='outline.line').map(e=>[e.n,e.kind]);
    assert.deepEqual(workers,outline);
    assert.deepEqual(run.deck().slides.map(s=>[s.n,s.kind]),outline);
    assert.ok(!run.deck().slides.some(s=>s.fallback));
    assert.equal(events.filter(e=>e.type==='slide.retry').length,0);
    if(gratitude) {
      const choices=outline.slice(1,-1).map(s=>s[1]);
      assert.ok(choices.every((k,i)=>['statement','steps','timeline'].includes(k) && (!i || choices[i-1]!==k)));
      assert.deepEqual(new Set(choices),new Set(['statement','steps','timeline']));
    } else assert.deepEqual(outline.slice(1,3),[[2,'dialog'],[3,'checklist']]);
  }
});

test('A8 · mock respects the replacement kinds and uses different pictures for all lengths',async()=>{
  for(const topic of [thanks,'우산 반납']) for(const count of [3,10,20]) {
    const engine=createEngine('mock',{env:{},mockSpeed:0});
    const run=createRun({engine,topic,count,edit:false,emit(){}});
    assert.equal((await run.done).status,'done');
    const {slides}=run.deck();
    const names=slides.flatMap(s=>s.art?[s.art.name]:[]);
    assert.equal(names.length,new Set(names).size);
    assert.ok(!slides.some(s=>s.fallback));
    if(topic===thanks) {
      assert.ok(!slides.some(s=>['dialog','checklist'].includes(s.kind)));
      assert.ok(slides.filter(s=>s.kind==='steps').every(s=>s.items.every(i=>i.t==='step')));
    }
  }
});

test('A8 · saturated parallel writers cannot repeat art until all twelve names are allocated',async()=>{
  for(const name of ['people','unknown',undefined]) {
    const slides=makeSlides(Array.from({length:20},(_,i)=>i===0?'cover':i%2?'closing':'statement'));
    const engine={name:'mock',async generate({meta,onText,prompt}){
      if(meta.stage==='outline') return onText(ndjson({t:'deck',title:'모임'},...slides.map(header),end));
      const rows=example(prompt);
      rows[0].title=slides[meta.n-1].outlineTitle;
      rows[1]=picture(name);
      onText(ndjson(...rows));
    }};
    const run=createRun({engine,edit:false,topic:'모임',count:20,concurrency:3,emit(){}});
    assert.equal((await run.done).status,'done');
    const assigned=run.deck().slides.map(s=>s.art.name);
    assert.deepEqual(new Set(assigned.slice(0,12)),new Set(ART_NAMES));
    assert.equal(new Set(assigned.slice(12)).size,8);
  }
});
