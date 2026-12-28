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

const subjects = [
  ['새 출발을 축하합니다','emblem'],
  ['이웃과 함께 돌봄 모임을 엽니다','people'],
  ['재택근무 장비를 먼저 점검합니다','desk'],
  ['동의서는 서명 뒤 제출합니다','document'],
  ['분실 신고는 전화로 받습니다','phone'],
  ['골목 빵집이 문을 엽니다','storefront'],
  ['회의에서 운영 방침을 정합니다','board'],
  ['해안 산책로는 두 갈래로 나뉩니다','path'],
  ['속도와 정확성 사이의 균형을 잡습니다','balance'],
  ['대기 시간을 15분 줄입니다','clock'],
  ['연구 기록을 파일로 보관합니다','stack'],
  ['교육 일정은 다음 달에 정합니다','calendar'],
  ['지역별 방문자 수가 꾸준히 늘었습니다','chart'],
  ['올해 목표는 완주입니다','target'],
  ['택배비는 한 상자당 3천 원입니다','coins'],
  ['두 기관이 협약을 맺습니다','handshake']
];

test('A8 · topic, kind and number break ties, specific subjects win, all pictures are reachable',()=>{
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
  assert.deepEqual(new Set(subjects.map(([,name])=>name)),new Set(ART_NAMES));
  for (const [title,name] of subjects) {
    for (const key of ['title','outlineTitle','claim','brief','point']) {
      const pick = createArtPicker(name==='phone'?'여행 경로':'전화로 안부를 묻습니다',10);
      assert.equal(pick({n:1,kind:'cover',[key]:title})[0],name,key+' '+title);
    }
  }
  assert.equal(pick('오래된 식당')[0],'storefront');
  assert.equal(pick('여행 경로')[0],'path');
  assert.equal(pick('월별 그래프')[0],'chart');
  assert.equal(pick('구독료 인상')[0],'coins');
});

test('A8 · no unrelated picture even when a tempting word is present or the deck runs out of generic choices',()=>{
  const general = new Set(['people','desk','phone','emblem','board']);
  for (const [topic, title, allowed] of [
    ['협약 체결과 목표','함께 일해 성공했습니다',[]],
    ['대기 시간','누구나 함께할 수 있습니다',[]],
    ['마감 시간','당분간 이대로 갑니다',[]],
    ['판매량 비교','전년 매출을 계획과 비교합니다',['chart']],
    ['건강','집에 가게 됐습니다',[]],
    ['3분기 매출과 4분기 계획','매출 목표에 못 미친 부문을 찾습니다',['chart','target']],
    ['손익분기점','구독 가격은 월 6천 원입니다',['coins']],
    ['대출 금리','금리 추이를 살핍니다',['chart','coins']],
    ['주문 관리','스마트폰 앱에서 주문 내역을 봅니다',[]],
    ['입구 안내','우산을 빌리고 반납합니다',[]],
    ['협업','우리 조합의 성과입니다',[]],
    ['계약서와 목록을 승인합니다','새 항목을 추가합니다',[]],
    ['입학 안내','진행 순서를 설명합니다',[]],
    ['데이터베이스','상품 인덱스를 검색합니다',['stack']],
    ['시간과 시각화','인구 분포를 시각화합니다',[]]
  ]) {
    const pick = createArtPicker(topic,20);
    const eligible = new Set([...general,...allowed]);
    const seen = new Set();
    for (let i=0; i<20; i++) {
      const names=pick({n:i+1,kind:'statement',outlineTitle:title});
      assert.ok(names.length);
      for(const name of names) {
        assert.ok(eligible.has(name),title+' '+name);
        if(seen.size<eligible.size) assert.ok(!seen.has(name),title+' '+name);
        seen.add(name);
      }
    }
    assert.deepEqual(seen,eligible,title);
  }
});

test('A8 · all lengths reserve disjoint choices until all fitting subjects are spent',()=>{
  for(let count=3;count<=20;count++) {
    const allocate=createArtPicker('공방',count);
    const group=new Set();
    for(let i=0;i<count;i++) {
      if(i && !(i%ART_NAMES.length)) group.clear();
      const [outlineTitle]=subjects[i%subjects.length];
      const names=allocate({n:i+1,kind:i%2?'statement':'cover',outlineTitle});
      assert.ok(names.length);
      for(const name of names) {
        assert.ok(!group.has(name),count+'/'+(i+1)+' '+name);
        group.add(name);
      }
      if(i+1===ART_NAMES.length) assert.equal(group.size,ART_NAMES.length);
    }
  }
});

test('A8 A19 · reserve on outline, stream corrected names once, retry with the same choices, keep them through editing',async()=>{
  const calls=[],events=[];
  const slides=makeSlides(['cover','statement','closing','statement']);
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
  const run=createRun({engine,topic:'공방',count:slides.length,emit:(type,data)=>events.push({type,...data})});
  await until(()=>calls.length===slides.length);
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
  await until(()=>calls.length===slides.length+1);
  assert.deepEqual(menu(calls.at(-1).prompt),names[1]);
  deliver(calls[3],'unknown');
  deliver(calls[2],undefined);
  deliver(calls.at(-1),names[0][1]);
  deliver(calls[0],names[0][1]);
  const before=current().map(s=>s.art);
  assert.equal(new Set(before.map(a=>a.name)).size,slides.length);
  assert.equal((await run.done).status,'done');
  await until(()=>!run.editing);
  assert.deepEqual(current().map(s=>s.art),before);
  assert.equal(current()[0].title,'단추를 달아 드립니다');
  assert.equal(events.filter(e=>e.type==='slide.retry').length,1);
  assert.equal(events.at(-1).type,'edit.done');
});

test('A8 · gratitude speeches replace forbidden kinds before the outline event and worker, including repeated kinds',async()=>{
  const personal=[
    '졸업식 감사 인사','아버지 퇴직 감사 인사','부모님께 드리는 감사 편지','감사드립니다','함께해 주셔서 감사합니다',
    '동료에게 전하고 싶은 고마움','선생님 고맙습니다','감사의 말씀','선배님께 감사','동료에게 전하는 감사',
    '감사인사','가족에게 감사하는 마음','도와주셔서 고마워요','함께해 준 분들께 감사드립니다',
    '어머니께 보내는 감사의 편지','결혼식 감사 인사말'
  ];
  const audits=[
    '상반기 감사 발표 자료','감사 발표 준비 방법','감사팀에게 필요한 감사 대응 절차','내부 감사 결과 보고','외부 감사 발표',
    '인사팀에게 감사 자료 요청','회계 감사 인사 부문','감사팀에게 감사 결과를 보고합니다','감사 인사 부문 지적 사항',
    '감사위원회에게 감사 발표','담당자에게 감사 절차 소개','팀장에게 감사 계획 공유','상반기 감사 인사 업무',
    '감사팀에게 전할 말','감사 대응을 도와주셔서 감사합니다','외부 회계 감사의 말뜻',
    '내부 감사에 참여해 주셔서 고맙습니다','감사 결과와 협조에 대한 고마움'
  ];
  for(const [topic,title,gratitude,voice] of [
    ...personal.map(title=>['모임',title,true]),...audits.map(title=>['발표',title,false]),
    ['아버지 퇴직','아버지 퇴직',false],['감사팀에게 필요한 감사 대응 절차','감사합니다',false],
    [thanks,'퇴직',true],['선생님께 전하는 감사의 말씀','모임',true],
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
    } else assert.deepEqual(outline.slice(1,3),[[2,'dialog'],[3,'checklist']],title);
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

test('A8 · saturated parallel writers cannot repeat art until all fitting names are allocated',async()=>{
  for(const name of ['people','unknown',undefined]) {
    const slides=makeSlides(Array.from({length:20},(_,i)=>i===0?'cover':i%2?'closing':'statement'));
    for (const [i,s] of slides.entries()) s.outlineTitle=subjects[i%subjects.length][0]+' ('+(i+1)+')';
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
    assert.deepEqual(new Set(assigned.slice(0,ART_NAMES.length)),new Set(ART_NAMES));
    assert.equal(new Set(assigned.slice(ART_NAMES.length)).size,20-ART_NAMES.length);
  }
});

test('A8 · a personal wish stays personal after the menu runs out, documents require a local object',()=>{
  const allowed=new Set(['people','emblem','calendar']);
  const pick=createArtPicker('목표와 매출을 담은 보고서',20);
  const seen=new Set();
  for (const [i,title] of [
    '고맙습니다','함께해 주셔서 감사합니다','선배님께 감사드립니다',
    '아버지, 늘 건강하시길 바라요','어머니의 행복을 빕니다','모두에게 고마움을 전합니다',
    '여러분의 앞날을 응원합니다','평안한 날이 이어지길 바랍니다',
    '감사의 마음을 전합니다','선생님께 전하는 감사','어머니의 건강을 빌겠습니다'
  ].entries()) {
    const choices=pick({n:i+1,kind:'closing',outlineTitle:title,brief:'목표와 매출 보고서'});
    assert.ok(choices.length);
    for(const name of choices) {
      assert.ok(allowed.has(name),title+' '+name);
      if(i<3) assert.ok(!seen.has(name));
      seen.add(name);
    }
  }
  assert.deepEqual(seen,allowed);
  for(const title of ['휴가 승인','납품 계약','현황 보고서','준비물 목록','동료에게 편지를 씁니다']) {
    const first=createArtPicker('주제',10)({n:1,kind:'statement',title});
    assert.equal(first[0],'document',title);
  }
  const technical=createArtPicker('데이터베이스 인덱스',10);
  const pictures=['인덱스는 조회를 돕습니다','인덱스로 검색합니다','주문을 삭제하면 인덱스 항목도 정리합니다']
    .map((title,i)=>technical({n:[1,2,8][i],kind:i?'statement':'cover',outlineTitle:title})[0]);
  assert.deepEqual(new Set(pictures),new Set(['stack','desk','board']));
});

test('A8 · affection stays personal after parents and the award banner have both appeared',()=>{
  for (const title of ['어머니, 아버지, 사랑합니다','선생님을 존경합니다','두 분의 건강을','우리 가족의 행복']) {
    const pick=createArtPicker('부모님과의 통화',10);
    const next=(n,outlineTitle)=>pick({n,kind:n===1?'cover':'closing',outlineTitle});
    assert.deepEqual(next(1,'어머니와 아버지'),['people']);
    assert.deepEqual(next(2,'감사드립니다'),['emblem']);
    for(let n=3;n<=10;n++) {
      const allowed=next(n,title);
      assert.ok(allowed.length && allowed.every(name=>['people','calendar','emblem'].includes(name)),title+' '+allowed);
    }
  }
});

test('A8 · business closings prefer local subjects and reserve a generic award banner for last',()=>{
  for (const [title,allowed] of [
    ['일부 고객에게 먼저 시험하기',['people','board']],
    ['다음 목표를 정합니다',['target']],
    ['계약서를 제출합니다',['document']],
    ['결과를 검토합니다',['board']],
    ['담당자를 뽑습니다',['people']],
    ['함께해 주셔서 감사합니다',['emblem']],
    ['수상을 축하합니다',['emblem']],
    ['우수상을 받았습니다',['emblem']]
  ]) {
    for(const topic of ['기억과 마음','시상식','요금 인상','다음 분기 실적','감사 인사']) {
      const choices=createArtPicker(topic,10)({kind:'closing',n:10,outlineTitle:title});
      assert.ok(choices.length && choices.every(name=>allowed.includes(name)),title+' '+choices);
    }
  }
  const pick=createArtPicker('시상식',10);
  const order=Array.from({length:5},(_,i)=>pick({kind:'closing',n:i+1,outlineTitle:'다음 내용을 살핍니다'}));
  assert.ok(!order.slice(0,4).flat().includes('emblem'));
  assert.deepEqual(order[4],['emblem']);
});
