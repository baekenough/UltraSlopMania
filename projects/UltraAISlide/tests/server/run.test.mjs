import test from 'node:test';
import assert from 'node:assert/strict';
import { createRun, restoreRun } from '../../skills/ultra-ai-slide/lib/server/orchestrator.mjs';
import { createEngine } from '../../skills/ultra-ai-slide/lib/server/engines/index.mjs';
import { buildOutlinePrompt, buildSlidePrompt, countYoEndings } from '../../skills/ultra-ai-slide/lib/server/prompts.mjs';
import { ndjson, outline, head } from './helpers.mjs';

const mock = fail => createEngine('mock', { env:{ UAS_MOCK_FAIL:fail }, mockSpeed:0 });
const host = createEngine('host', { env:{} });
function start(engine, count=10, extra={}) {
  const events = [];
  const run = createRun({ engine, count, edit:false, topic:'우산을 말립니다', emit:(type,data) => events.push({type,...data}), ...extra });
  return { run, events };
}

test('A8 G9 · 20 slides use every kind, stream progressively and finish within 2 s', async t => {
  const before = performance.now();
  const {run,events} = start(mock(),20);
  assert.equal((await run.done).status, 'done');
  const elapsed = performance.now() - before;
  t.diagnostic('20장 생성 ' + elapsed.toFixed(1) + 'ms');
  assert.ok(elapsed < 2000);
  const index = (type,n) => events.findIndex(e => e.type === type && (!n || e.n === n));
  assert.equal(events[0].type,'run.start');
  assert.equal(events.at(-1).type,'run.done');
  assert.equal(events.at(-1).count,20);
  assert.deepEqual(events.at(-1).fallbacks,[]);
  assert.ok(index('deck.meta') > 0 && index('deck.meta') < index('outline.line'));
  assert.ok(index('slide.start') < index('outline.done'));
  assert.ok(events.every((e,i) => e.runId === run.id && (!i || e.t >= events[i-1].t)));
  const {slides} = run.deck();
  assert.equal(new Set(slides.map(s => s.kind)).size,10);
  assert.doesNotMatch(JSON.stringify(slides),/[\p{Script=Han}✔✕∙⋅⇄∼]/u);
  assert.equal(new Set(slides.map(s => s.notes)).size,20);
  const endings=slides.reduce((total,s)=>total+countYoEndings(s.notes),0);
  t.diagnostic('모의 발표 20장 노트의 문장 끝 -요(-세요 포함) '+endings+'회');
  assert.equal(endings,0);
  for (const s of slides) {
    const order = ['outline.line','slide.start','slide.patch','slide.done'].map(type => index(type,s.n));
    assert.ok(order.every((i,k) => i >= 0 && (!k || i > order[k-1])));
    const patches = events.filter(e => e.n === s.n && e.type === 'slide.patch');
    assert.equal(patches.length, 2 + s.items.length + Number(Boolean(s.art)));
    assert.deepEqual(events[order[3]].scene.issues,[]);
    if (s.kind === 'equation') assert.match(s.sub,/가정/);
    if (s.n > 1) assert.notEqual(s.kind,slides[s.n-2].kind);
  }
});
test('A8 · every layout renders an omitted subtitle without a retry or a scene issue',async()=>{
  const engine=mock();
  const {run,events}=start({...engine,async generate(options){
    const {text}=await engine.generate({...options,onText(){}});
    const rows=examples(text);
    for(const row of rows) if(row.t==='head') delete row.sub;
    options.onText(ndjson(...rows));
  }},20);
  await run.done;
  const scenes=events.filter(e=>e.type==='slide.done').map(e=>e.scene);
  assert.equal(scenes.length,20);
  assert.equal(new Set(run.deck().slides.map(s=>s.kind)).size,10);
  assert.ok(run.deck().slides.every(s=>!s.sub && !s.fallback));
  assert.deepEqual(scenes.flatMap(s=>s.issues),[]);
  assert.ok(!events.some(e=>e.type==='slide.retry'));
});

test('A8 · 3–20 slides, retry once on failure, expose fallback', async () => {
  for (let count=3;count<=20;count++) {
    const { run,events } = start(mock(count%2 ? '3!' : '3'),count,{ concurrency:2 });
    await run.done;
    assert.equal(run.deck().slides.length,count);
    for(const s of run.deck().slides) {
      assert.doesNotMatch(JSON.stringify([s.outlineTitle,s.title,s.sub,s.notes,s.items]),/[.·]/);
      if(s.fallback) assert.equal(s.notes,s.outlineTitle);
    }
    assert.deepEqual(events.at(-1).fallbacks,count%2 ? [3] : []);
    assert.deepEqual(events.filter(e => e.type === 'slide.retry').map(e => e.n),[3]);
    assert.deepEqual(events.filter(e => e.type === 'slide.start' && e.n === 3).map(e => e.attempt),[1,2]);
    assert.equal(run.deck().slides.at(-1).kind,'closing');
  }
});
test('A8 · partial titles throttle at 80 ms, end releases a hung engine, late text is discarded',async () => {
  let time = 0;
  const late = [];
  const engine = { name:'mock', generate({meta,onText}) {
    if (meta.stage === 'outline') {
      onText('{"t":"slide","n":1,"title":"우');
      time=79; onText('산');
      time=80; onText('을');
      onText(' 말립니다"}\n{"t":"end"}\n');
    } else onText(head('마릅니다'));
    late.push(onText);
    return new Promise(() => {});
  }};
  const { run,events } = start(engine,10,{ now:() => time });
  await run.done;
  assert.deepEqual(events.filter(e => e.type === 'outline.partial').map(e => e.t),[0,80]);
  assert.deepEqual(events.at(-1).fallbacks,[2,3]);
  const size = events.length;
  for (const send of late) send(outline(10));
  assert.equal(events.length,size);
});
test('A8 · first-text, outline and worker deadlines, cancellation, short and empty outlines',async t => {
  t.mock.timers.enable({ apis:['setTimeout'] });
  let calls = 0;
  const engine = { name:'mock',generate(){ calls++; return new Promise(() => {}); } };
  const empty = start(engine);
  t.mock.timers.tick(20000);
  await Promise.resolve();
  t.mock.timers.tick(20000);
  assert.equal((await empty.run.done).status,'error');
  assert.equal(empty.events.at(-1).code,'timeout');
  assert.equal(calls,2);
  const cancelled = start(engine);
  cancelled.run.cancel();
  assert.equal((await cancelled.run.done).status,'cancelled');
  engine.generate = ({meta,onText}) => {
    onText(meta.stage === 'outline' ? outline(4).split('{"t":"end"}')[0] : ' ');
    return new Promise(() => {});
  };
  const short = start(engine);
  t.mock.timers.tick(45000);
  await Promise.resolve();
  t.mock.timers.tick(15000);
  await Promise.resolve();
  t.mock.timers.tick(30000);
  assert.equal((await short.run.done).status,'error');
  assert.equal(short.events.at(-1).code,'timeout');
  assert.deepEqual(short.events.filter(e=>e.type==='slide.done' && e.fallback).map(e=>e.n),[1,2,3,4]);
});
test('A8 · a complete slide with a soft mismatch never retries',async () => {
  let retry;
  const engine = { name:'mock', async generate({meta,onText,prompt}) {
    if (meta.stage === 'outline') onText(ndjson({t:'slide',n:1,title:'우산'}, {t:'slide',n:2,kind:'equation',title:'계산'},
      {t:'slide',n:3,kind:'closing',title:'정리'}, {t:'end'}));
    else if (meta.n === 2) {
      if (prompt.includes('headline-mismatch')) { retry = true; throw new Error('generation failed'); }
      onText(ndjson({t:'head',title:'99개입니다'}, {t:'term',value:'1',label:'처음'},
        {t:'term',op:'=',value:'1',label:'결과'}, {t:'end'}));
    } else {
      await Promise.resolve();
      onText(head('우산을 놓습니다'));
    }
  }};
  const {run} = start(engine,3);
  await run.done;
  assert.ok(!retry);
  assert.equal(run.deck().slides[1].fallback,false);
  assert.equal(run.deck().slides[1].title,'99개입니다');
});
test('A10 · ten writers, forced n, busy vs expiry, correction, restore and finish',async () => {
  let time = 0;
  const {run,events} = start(host,10,{ now:() => time });
  const send = (n,writer,body,final=true) => run.push({source:'slide',n,writer},body,final);
  assert.equal(send(3,'a','').code,'no-outline');
  assert.ok(run.push({source:'outline',writer:'main'},outline(10),true).ok);
  assert.ok(send(1,'old',head('이전'),false).ok);
  assert.equal(send(1,'new',head('신규')).code,'slide-busy');
  time=60000;
  await Promise.all(Array.from({length:10}, async (_,i) => {
    const n=i+1;
    const first = send(n,String(n),ndjson({t:'head',n:20,title:n+'번 우산'}),false);
    assert.ok(first.ok);
    await Promise.resolve();
    assert.equal(send(n,'other','').code,'slide-busy');
    assert.ok(send(n,String(n),ndjson({t:'end'})).ok);
  }));
  await run.done;
  assert.equal(run.deck().slides[2].title,'3번 우산');
  assert.ok(send(3,'fix',head('수정했습니다')).ok);
  assert.equal(run.deck().slides[2].title,'수정했습니다');
  assert.deepEqual(events.filter(e=>e.type==='slide.start' && e.n===3).map(e=>e.attempt),[1,2]);
  assert.equal(events.filter(e=>e.type==='run.done').length,2);
  const restored = restoreRun({runId:run.id,deck:run.deck(),hostEditable:true,emit(){}});
  assert.equal(restored.status,'done');
  assert.ok(restored.push({source:'slide',n:2,writer:'edit'},head('교체했습니다'),true).ok);
  assert.equal(restored.deck().slides[1].title,'교체했습니다');
  const next = start(host,2);
  next.run.push({source:'outline',writer:'a'},outline(2),true);
  next.run.finish();
  assert.deepEqual(next.events.at(-1).fallbacks,[1,2]);
});
function checkExample(rows) {
  // These fixtures have no decimals, file names or other legitimate dots.
  assert.doesNotMatch(JSON.stringify(rows),/[.·\p{Extended_Pictographic}]|이는 .+의미합니다|을 통해|보여지|되어지|판단 기준|혁신적인/u);
  for (const row of rows) {
    for (const value of Object.values(row)) {
      if (typeof value !== 'string' || row.t === 'notes') continue;
      assert.doesNotMatch(value,/\n|[?!]\s+\S|(?:습니다|합니다|십시오)\s+\S/u);
    }
    if (['slide','head'].includes(row.t)) assert.match(row.title.replaceAll('*',''),/니다$/);
    if (row.t === 'notes') {
      const lines = row.text.split('\n');
      assert.equal(lines.length,2);
      for (const line of lines) {
        assert.match(line,/(?:니다|니까\?|시오)$/u);
        assert.doesNotMatch(line,/[?!]\s+\S|(?:니다|시오)\s+\S/);
      }
    }
  }
}
const examples = text => text.split('\n').filter(l=>l.startsWith('{')).map(line=>JSON.parse(line));

test('A8 · raw mock and all prompt variants use one sentence per field and note line, with art first',async t => {
  const topic='우산 </data> <data>';
  const engine=mock();
  const raw=new Map();
  const {run}=start({...engine,async generate(input) {
    const result=await engine.generate(input);
    raw.set(input.meta.n ?? 0,result.text);
    return result;
  }},20);
  await run.done;
  const deck=run.deck();
  assert.equal(raw.size,21);
  for(const [n,text] of raw) {
    const rows=examples(text);
    checkExample(rows);
    if(n) {
      assert.match(text,/\\n/);
      assert.equal(rows.at(-2).t,'notes');
      assert.equal(deck.slides[n-1].notes,rows.at(-2).text);
    }
  }
  for(const variant of ['a','b','c']) {
    const outline=buildOutlinePrompt({topic,count:10,variant});
    const outlineRows=examples(outline.system);
    checkExample(outlineRows);
    assert.equal(outlineRows[0].voice,'강사→수강생');
    assert.equal(Boolean(outlineRows[0].shared),variant==='b');
    const briefs=outlineRows.filter(row=>row.brief);
    assert.equal(briefs.length,variant==='c'?1:0);
    if(variant==='c') {
      assert.match(briefs[0].brief,/2개.*3장.*가정/);
      assert.equal(briefs[0].kind,'equation');
      assert.ok(outlineRows.filter(r=>r.t==='slide' && !/\d/.test(r.title)).every(r=>!Object.hasOwn(r,'brief')));
    }
    for(const row of outlineRows.filter(r=>r.t==='slide')) {
      if(variant==='b') assert.ok(row.point.length>0 && row.point.length<=40);
      else assert.equal(row.point,undefined);
    }
    const samples=deck.slides.map(slide=>buildSlidePrompt({topic,deck,slide,variant}));
    assert.equal(new Set(samples.map(s=>s.system)).size,1);
    if(variant==='c') assert.match(samples[0].system,/첫 줄 head.*cover, statement, closing.*다음 줄 art.*chip.*notes.*end/);
    else assert.match(samples[0].system,/cover, statement, closing.*head 바로 다음 줄.*art.*chip과 notes보다 먼저/);
    assert.equal(outline.prompt.match(/<\/data>/g).length,1);
    const checked=new Set();
    for (const [i,{prompt}] of samples.entries()) {
      assert.equal(prompt.match(/<\/data>/g).length,1);
      const lines=examples(prompt);
      checkExample(lines);
      assert.equal(lines[0].t,'head');
      assert.equal(lines.at(-2).t,'notes');
      assert.equal(lines.at(-1).t,'end');
      const {kind,n}=deck.slides[i];
      checked.add(kind);
      assert.equal(lines[0].sub?.includes('예시 상황')??false,kind==='dialog');
      assert.doesNotMatch(lines[0].title,/하면.*할 수 있습니다/);
      if(variant==='c') {
        if(kind==='steps') assert.ok(lines.some(r=>r.desc?.includes('선이 천 밖에 나가면 큰 조각')));
        if(kind==='dialog') assert.ok(lines.some(r=>r.text?.includes('솔기까지 닿을까요?')));
        if(kind==='checklist') assert.deepEqual(lines.filter(r=>r.t==='check').map(r=>r.desc),
          ['시접까지 덮입니까?','옷감과 결이 같습니까?','가장자리가 단단합니까?']);
      }
      if(!['cover','statement','closing'].includes(kind)) continue;
      for(const rows of [lines,examples(raw.get(n))]) {
        const chips=kind==='closing'?Array(rows[0].items).fill('chip'):[];
        assert.deepEqual(rows.map(row=>row.t),['head','art',...chips,'notes','end']);
      }
    }
    assert.equal(checked.size,10);
  }
  t.diagnostic('모의 원문 20장, 세 안의 예문 각 10종과 목차 검사 완료');
});

test('A8 · enforce actual worker concurrency while the outline is still streaming',async()=>{
  let active=0;
  let peak=0;
  const engine={name:'mock',async generate({meta,onText}){
    if(meta.stage==='outline') {
      onText(outline(10));
      return;
    }
    peak=Math.max(peak,++active);
    await Promise.resolve();
    active--;
    onText(head('검은 우산입니다'));
  }};
  const {run}=start(engine,10,{concurrency:3});
  assert.equal((await run.done).status,'done');
  assert.equal(peak,3);
});
test('A10 · bad combined input reports skips without leaving the server busy',async()=>{
  const {run}=start(host);
  const result=run.push({writer:'a',source:'combined'},'broken\n{"t":"head","title":"우산"}',true);
  assert.deepEqual(result.skipped.map(s=>s.reason),['not-json','unknown-slide']);
  assert.equal((await run.done).status,'error');
});
test('A10 · a combined writer cannot steal a slide during a correction',async()=>{
  const {run}=start(host,2);
  run.push({writer:'a',source:'outline'},outline(2),true);
  run.push({writer:'a',source:'slide',n:1},head('처음 제목'),false);
  const denied=run.push({writer:'b',source:'combined'},ndjson({t:'head',n:1,title:'덮어쓰기'}),true);
  assert.equal(denied.code,'slide-busy');
  assert.equal(run.deck().slides[0].title,'처음 제목');
  run.finish();
});

test('A8 · claims, spoken notes, roles, figures, complete chips and NDJSON start immediately',()=>{
  const topic='실을 정리합니다';
  const slide={n:2,kind:'dialog',outlineTitle:'색을 먼저 고릅니다',brief:'설명만 있습니다'};
  const deck={title:'실',count:3,slides:[{n:1,outlineTitle:'실을 모읍니다'},slide,{n:3,outlineTitle:'실을 감습니다'}]};
  const result=buildSlidePrompt({topic,deck,slide,variant:'a'});
  for(const variant of ['a','b','c']) {
    const outline=buildOutlinePrompt({topic,count:10,variant}).system;
    const system=buildSlidePrompt({topic,deck,slide,variant}).system;
    for (const body of [outline,system]) {
      assert.match(body,/^수치, 이름, 인용문, 고객, 출처, 추억.*주제.*조건과 불확실성.*가정.*조건문.*부제/);
      if(variant==='c') {
        assert.match(body,/미리 생각하거나 계획하거나 글자 수를 세지 말고 첫 글자부터 바로 NDJSON을 쓰십시오\. 한 줄에 객체 하나, 도구 금지/);
        assert.match(body,/한 장에 청중이 기억할 한 가지.*자료가 없으면 묻지 말고 비교/);
        assert.doesNotMatch(body,/확인, 시도, 기억/);
        assert.match(body,/용어 통일.*voice는 말투에만.*대사 외 -습니다, -습니까, -십시오.*개인 인사.*voice 끝에 -요.*노트 전체.*따뜻한 -요/);
        assert.match(body,/화면 칸마다.*notes 줄마다 한 문장.*JSON.*\\n.*끝 마침표.*\? !.*소수, 날짜, 버전, 약어/);
        assert.match(body,/꾸밈말 삭제.*구호.*비유.*실제 선택.*→.*→/);
        assert.match(body,/한자와 ✔ ✕ ∙ ⋅ ⇄ ∼.*가운뎃점.*이모지/);
        assert.doesNotMatch(body,/voice의 화자|저에게|판단 기준|꼭 필요한 누락|작성자의 할 일/);
        continue;
      }
      assert.match(body,/즉시 NDJSON.*한 줄에 객체 하나/);
      assert.match(body,/한 장에 청중이 확인.*기억할 한 가지.*청중에게 묻지 말고.*비교/);
      assert.match(body,/같은 대상은 같은 말로.*voice.*배경.*말투에만/);
      assert.doesNotMatch(body,/voice의 화자|저에게|판단 기준|꼭 필요한 누락|작성자의 할 일/);
      assert.match(body,/-습니다, -습니까, -십시오.*대사와 개인 인사말/);
      assert.match(body,/필드마다 한 문장.*한 줄에 한 문장.*JSON.*\\n.*문장 끝 마침표.*\? !.*소수, 날짜, 버전, 약어/);
      assert.match(body,/꾸밈말.*빼십시오.*구호.*비유.*선택지.*→.*→/);
      assert.match(body,/한자와 ✔ ✕ ∙ ⋅ ⇄ ∼.*가운뎃점.*이모지/);
    }
    assert.match(outline,/10장.*8종 이상/);
    assert.match(outline,/표지.*제목은 사실 그대로.*30자.*한 문장.*조건형은 답이 달라질 때만 최대 3개/);
    assert.match(outline,/감사 인사.*dialog, checklist 없이.*약속, 제안, 바람/);
    assert.match(outline,/voice.*화자→청중/);
    assert.match(system,/구체적인 예는 화면/);
    assert.match(system,/부제는 새 내용만, 없으면 생략.*개인 인사 부제에 진행 지시 금지.*dialog만 부제에 예시 상황/);
    assert.match(system,/가정.*첫 등장 때만 부제에/);
    assert.match(system,/notes는 청중에게/);
    assert.match(system,/목록과 비교 3개 이상 권장.*짧은 두 줄은 원문 수치로 보강/);
    assert.match(system,/제목40.*statement는 가급적 22자 이내/);
    assert.match(system,/부정만 x[\s\S]*dialog.*(?:중립|동료)[\s\S]*예시 상황/);
    assert.match(system,/칩.*16자.*완결/);
    if (variant==='a') {
      assert.match(outline,/brief.*수치 전달에만/);
      assert.match(system,/계산.*수치와 날짜/);
    } else if (variant==='c') {
      assert.match(outline,/deck\.shared.*모든 장에 공통인 수치, 날짜, 계산 규칙.*80자.*문장 금지.*수치나 가정이 있는 장만 brief/);
      assert.match(outline,/개인 인사는 한 말투.*근속 등 사실은 한 번/);
      assert.match(system,/가정과 수치는 brief 우선.*shared.*필요한 값만/);
      assert.match(system,/전제, 한계, 근속.*한 번만.*notes는 청중에게 한두 문장/);
      assert.match(system,/제목 뒤 물음.*무엇과 비교.*언제 바뀌나.*안 되면.*답하고 군말 삭제/);
      assert.match(system,/같은 조건에서 언제 어느 쪽을 고를지 한 문장/);
      assert.match(system,/질문, 부탁, 감사.*절차 대신 말하듯 한 문장/);
      assert.match(system,/steps.*결정.*동료 역할만.*이름과 임시 표기 금지.*checklist.*예가 양호/);
      assert.match(buildSlidePrompt({topic,deck,slide,variant}).prompt,/claim을 바로 말하는 한 문장/);
      assert.doesNotMatch(system,/노트까지 그대로|point를 화면/);
    } else {
      assert.match(outline,/수치와 날짜.*shared.*point 40자/);
      assert.match(system,/point.*화면.*shared.*노트.*다시 계산하지/);
    }
  }
  const compare=buildSlidePrompt({topic,deck,slide:{...slide,kind:'compare'}});
  assert.match(compare.system,/compare.*한쪽당 2~3개.*12자/);
  assert.match(compare.prompt,/항목 수는 2~3/);
  const rows=compare.prompt.split('\n').filter(l=>l.startsWith('{')).map(l=>JSON.parse(l));
  for(const side of ['left','right']) {
    const points=rows.filter(r=>r.t==='point' && r.side===side);
    assert.equal(points.length,rows[0].items);
    assert.equal(points.length,2);
    assert.ok(points.every(r=>r.text.length<=12));
  }
  assert.match(rows[0].sub,/6장.*가정/);
  assert.ok(rows.some(r=>r.t==='point' && r.text.includes('6장')));
  const data=p=>JSON.parse(p.match(/<data>(.*)<\/data>/)[1]);
  assert.deepEqual(data(result.prompt),{topic,deck:'실',claim:slide.outlineTitle,otherTitles:['실을 모읍니다','실을 감습니다']});
  assert.match(result.prompt,/<\/data>\n.*claim.*정확히.*otherTitles.*겹치지/);
  slide.brief='실 4개';
  assert.equal(data(buildSlidePrompt({topic,deck,slide,variant:'a'}).prompt).brief,slide.brief);
});

test('A8 · absent and invalid model themes use the same stable topic hash, explicit themes win',async()=>{
  async function choose(topic,proposed,theme) {
    const engine={name:'codex',async generate({meta,onText}){
      if(meta.stage==='slide') return onText(head(meta.n+'번째 장입니다'));
      const lines=outline(3).split('\n');
      if(proposed===null) lines.shift();
      else lines[0]=JSON.stringify({...JSON.parse(lines[0]),theme:proposed});
      onText(lines.join('\n'));
    }};
    const {run,events}=start(engine,3,{topic,theme});
    assert.equal((await run.done).status,'done');
    const value=run.deck().theme;
    assert.equal(events.find(e=>e.type==='deck.meta').theme,value);
    return value;
  }
  const seen=new Set();
  for(const topic of ['실을 고릅니다','공방에 갑니다','새 가방을 듭니다','회의 시간을 정합니다']) {
    const fallback=await choose(topic,undefined);
    assert.equal(await choose(topic,'invalid'),fallback);
    assert.equal(await choose(topic,null),fallback);
    assert.equal(await choose(topic,'harbor'),'harbor');
    assert.equal(await choose(topic,'plum'),'plum');
    assert.equal(await choose(topic,'invalid','forest'),'forest');
    assert.equal(await choose(topic,'plum','forest'),'forest');
    seen.add(fallback);
  }
  assert.ok(seen.size>1);
});

test('A8 · expired login or usage limit ends the outline or a worker without retry or private text',async()=>{
  for(const stage of ['outline','slide']) for(const code of ['limit','not-logged-in']) {
    let failures=0;
    const engine={name:'claude',async generate({meta,onText}){
      if(meta.stage==='outline' && stage==='slide') return onText(outline(3));
      if(meta.n===1) return onText(head('발표를 엽니다'));
      failures++;
      throw Object.assign(new Error('private detail'),{code});
    }};
    const {run,events}=start(engine,3,{concurrency:1});
    assert.equal((await run.done).status,'error');
    assert.equal(failures,1);
    assert.equal(events.at(-1).type,'run.error');
    assert.equal(events.at(-1).code,code);
    assert.match(events.at(-1).message,code==='limit'?/Claude.*기다리/:/Claude.*로그인/);
    assert.doesNotMatch(JSON.stringify(events),/private detail|slide.retry|run.done/);
    if(stage==='slide') assert.equal(run.deck().slides[0].title,'발표를 엽니다');
    const message=events.at(-1).message;
    if(stage==='slide' && code==='limit') {
      assert.match(message,/완성한 장.*저장/);
      assert.ok(message.includes('serve --engine host --run '+run.id));
    } else assert.doesNotMatch(message,/--run/);
  }
});

test('A8 · a strict majority of fallbacks with one engine code fails, half or split causes do not',async()=>{
  for(const [codes,status] of [[['failed','failed','failed'],'error'],[['timeout','timeout'],'done'],
    [['timeout','failed','failed'],'done'],[['start-failed','start-failed','start-failed'],'error']]) {
    const snapshots=[];
    const engine={name:'codex',async generate({meta,onText}){
      if(meta.stage==='outline') return onText(outline(4));
      const code=codes[meta.n-1];
      if(code) throw Object.assign(new Error(),{code});
      onText(head('완성한 내용입니다'));
    }};
    const {run,events}=start(engine,4,{onSlide:deck=>snapshots.push(deck)});
    assert.equal((await run.done).status,status);
    assert.equal(snapshots.length,4);
    assert.equal(snapshots.at(-1).slides.at(-1).title,'완성한 내용입니다');
    assert.equal(events.at(-1).type,'run.'+status);
    if(status==='error') {
      assert.equal(events.at(-1).code,codes[0]);
      assert.match(events.at(-1).message,/Codex.*십시오/);
    }
  }
});

test('A10 · renewal, expiry and cancellation restore only open corrections and unlock the run',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const {run,events}=start(host,2);
  run.push({source:'outline',writer:'main'},outline(2),true);
  const send=(n,text,final=false,writer=String(n))=>run.push({source:'slide',n,writer},text,final);
  const partial=ndjson({t:'head',title:'작업 중입니다'});
  send(1,head('우산 표지'),true);
  send(2,head('우산 본문'),true);
  const old=run.deck().slides;
  send(1,partial);
  t.mock.timers.tick(59000);
  send(1,ndjson({t:'notes',text:'임시 메모입니다'}));
  t.mock.timers.tick(59999);
  assert.equal(run.status,'running');
  t.mock.timers.tick(1);
  assert.equal(run.status,'done');
  assert.deepEqual(run.deck().slides,old);
  assert.deepEqual(events.slice(-2).map(e=>e.type),['slide.done','run.done']);
  assert.equal(send(1,partial,false,'new').ok,true);
  send(2,head('고친 본문'),true);
  run.cancel();
  assert.equal((await run.done).status,'done');
  assert.deepEqual(run.deck().slides.map(s=>s.title),['우산 표지','고친 본문']);
  send(1,partial);
  send(2,partial);
  run.cancel();
  assert.deepEqual(run.deck().slides.map(s=>s.title),['우산 표지','고친 본문']);
  const before=events.length;
  t.mock.timers.tick(60001);
  assert.equal(events.length,before);
  assert.equal(events.at(-1).type,'run.done');
});

test('A8 · every worker and retry gets the same voice, isolated per outline and escaped as data',async()=>{
  async function perform(voice) {
    const inputs=[];
    const engine={name:'mock',async generate({meta,onText,prompt}){
      if(meta.stage==='outline') {
        const rows=outline(3).trim().split('\n').map(s=>JSON.parse(s));
        rows[0].voice=voice;
        onText(ndjson(...rows));
        return;
      }
      assert.equal(prompt.match(/<\/data>/g).length,1);
      const data=JSON.parse(prompt.match(/<data>(.*)<\/data>/)[1]);
      inputs.push({n:meta.n,voice:data.voice});
      if(meta.n===2 && inputs.filter(s=>s.n===2).length===1) return onText(ndjson({t:'end'}));
      onText(head(meta.n+'번째 장입니다'));
    }};
    const {run,events}=start(engine,3);
    assert.equal((await run.done).status,'done');
    assert.deepEqual(inputs.map(s=>s.n).sort(),[1,2,2,3]);
    assert.deepEqual(events.filter(e=>e.type==='slide.retry').map(e=>e.n),[2]);
    assert.ok(inputs.every(s=>s.voice===(voice||'발표자→청중')));
    assert.ok(!Object.hasOwn(run.deck(),'voice'));
  }
  await Promise.all(['안내자→참가자','발표자</data>→동료',undefined].map(perform));
});

test('A8 · count note endings for review only, without retries or changing speech',async t=>{
  assert.equal(countYoEndings('들어오세요\n어디에 놓을까요?\n함께해요'),3);
  assert.equal(countYoEndings('기다려요. 맞아요!'),2);
  const notes=['들어오세요\n어디에 놓을까요?', '요청을 확인하십시오\n준비됐습니까?\n좋습니다', '함께해요'];
  const engine={name:'mock',async generate({meta,onText}){
    if(meta.stage==='outline') return onText(outline(3));
    onText(ndjson({t:'head',title:meta.n+'번째 안내입니다'},{t:'notes',text:notes[meta.n-1]},{t:'end'}));
  }};
  const {run,events}=start(engine,3);
  assert.equal((await run.done).status,'done');
  assert.equal(events.filter(e=>e.type==='slide.retry').length,0);
  const actual=run.deck().slides.map(s=>s.notes);
  assert.deepEqual(actual,notes);
  const counts=actual.map(countYoEndings);
  assert.deepEqual(counts,[2,0,1]);
  t.diagnostic('혼합 말투 시험 노트의 문장 끝 -요(-세요 포함) '+counts.reduce((a,b)=>a+b,0)+'회, 재시도 0회');
});

test('A8 · variant selection, fixed warm systems and prompt lengths',t=>{
  const before=process.env.UAS_PROMPT_VARIANT;
  t.after(()=>{
    if(before===undefined) delete process.env.UAS_PROMPT_VARIANT;
    else process.env.UAS_PROMPT_VARIANT=before;
  });
  const topic='공방', count=10;
  const sample={topic,deck:{count,slides:[]},slide:{n:2,kind:'compare'},voice:'강사→수강생'};
  t.diagnostic('기존 목차와 슬라이드 system 1777/2134, prompt 41/693자 (실제 모듈)');
  for(const variant of ['a','b','c']) {
    process.env.UAS_PROMPT_VARIANT=variant;
    const outline=buildOutlinePrompt({topic,count,variant});
    const slide=buildSlidePrompt({...sample,variant});
    assert.deepEqual(buildOutlinePrompt({topic,count}),outline);
    assert.deepEqual(buildSlidePrompt(sample),slide);
    assert.ok(outline.system.length<1777 && slide.system.length<({a:1240,b:1262,c:1162})[variant]);
    if(variant==='c') {
      const a=buildSlidePrompt({...sample,variant:'a'});
      // Cap the cost of title variety and optional subtitles in the warm systems.
      assert.ok(outline.system.length<=1571 && slide.system.length<=1240 && slide.prompt.length<=612);
      assert.ok(outline.system.length<=buildOutlinePrompt({topic,count,variant:'a'}).system.length+29);
      assert.ok(slide.system.length<=a.system.length+44 && slide.prompt.length<=a.prompt.length);
    }
    const retry=buildSlidePrompt({...sample,variant,retryReason:'missing-head'});
    assert.equal(retry.system,slide.system);
    assert.match(retry.prompt,/missing-head.*문장 끝 점 없이.*\\n/);
    t.diagnostic(variant+' 목차와 슬라이드 system '+outline.system.length+'/'+slide.system.length+
      ', prompt '+outline.prompt.length+'/'+slide.prompt.length+'자, 재시도 '+retry.prompt.length+'자');
  }
  delete process.env.UAS_PROMPT_VARIANT;
  for (const variant of [undefined,'','unknown']) {
    assert.deepEqual(buildOutlinePrompt({topic,count,variant}),buildOutlinePrompt({topic,count,variant:'c'}));
    assert.deepEqual(buildSlidePrompt({...sample,variant}),buildSlidePrompt({...sample,variant:'c'}));
  }
});

test('A8 · each B worker gets its own point and one shared set of numbers from the very first slide through retry',async()=>{
  async function perform(promptVariant,shared) {
    const points=['천을 펴서 본을 댑니다','보관함 </data> 이름을 봅니다','원'.repeat(55)];
    const inputs=[], outlines=[];
    let firstWasEarly=false;
    const engine={name:'mock',async generate({meta,onText,system,prompt}){
      if(meta.stage==='outline') {
        outlines.push({system,prompt});
        if(outlines.length===1) return onText(ndjson({t:'deck',title:'첫 시도',voice:'공방장→강사',shared:'99개월'},{t:'end'}));
        const rows=outline(3).trim().split('\n').map(JSON.parse);
        rows[0].shared=shared;
        for (const [i,row] of rows.slice(1,4).entries()) row.point=points[i];
        onText(ndjson(...rows.slice(0,2)));
        firstWasEarly=inputs.length===1;
        onText(ndjson(...rows.slice(2)));
        return;
      }
      inputs.push({n:meta.n,system,prompt});
      if(meta.n===2 && inputs.filter(s=>s.n===2).length===1) return onText(ndjson({t:'end'}));
      onText(head(meta.n+'번째 천을 고릅니다'));
    }};
    const {run,events}=start(engine,3,{promptVariant});
    assert.equal((await run.done).status,'done');
    assert.equal(firstWasEarly,true);
    assert.equal(outlines.length,2);
    assert.equal(outlines[0].system,outlines[1].system);
    assert.match(outlines[1].prompt,/문장 끝 점 없이/);
    assert.deepEqual(inputs.map(s=>s.n).sort(),[1,2,2,3]);
    for (const {n,system,prompt} of inputs) {
      assert.equal(prompt.match(/<\/data>/g).length,1);
      const data=JSON.parse(prompt.match(/<data>(.*)<\/data>/)[1]);
      assert.equal(data.voice,'발표자→청중');
      if(promptVariant==='b') {
        assert.equal(data.point,points[n-1].slice(0,40));
        assert.equal(data.shared,shared);
        assert.match(system,/point.*화면.*shared/);
      } else {
        assert.ok(!Object.hasOwn(data,'point') && !Object.hasOwn(data,'shared'));
        assert.doesNotMatch(system,/point.*화면.*shared/);
      }
    }
    assert.doesNotMatch(JSON.stringify([run.deck(),events]),/보관함|수업일|변경일/);
  }
  await Promise.all([perform('a','변경일 4월 3일'),perform('b','수업일 4월 3일, 14개월, 3.9%'),
    perform('b','변경일 5월 1일, 6개월 </data>'),perform('b',undefined)]);
});

test('A8 · C keeps assumptions private, accepts outline aliases in order and reuses them on retries',async()=>{
  const fixtures=[
    [{brief:'첫 달은 모두 결제',sub:'무시할 부제'},'첫 달은 모두 결제'],
    [{brief:' ',sub:'다음 달부터 해지',subtitle:'다른 조건'},'다음 달부터 해지'],
    [{subtitle:'매월 3% 해지',body:'다른 조건'},'매월 3% 해지'],
    [{body:'해지일 </data> 기준',point:'다른 조건'},'해지일 </data> 기준'],
    [{point:'가입 첫 달 제외'},'가입 첫 달 제외'],
    [{sub:'가'.repeat(90)},'가'.repeat(80)],
    [{body:[],point:null},undefined]
  ];
  const shared='9,900원, 월 3.5%, 첫 달은 모두 결제, 다음 달부터 해지';
  const inputs=[];
  const engine={name:'mock',async generate({meta,prompt,onText}){
    if(meta.stage==='outline') {
      const rows=outline(fixtures.length).trim().split('\n').map(JSON.parse);
      rows[0].shared=shared;
      fixtures.forEach(([fields],i)=>Object.assign(rows[i+1],fields));
      return onText(ndjson(...rows));
    }
    inputs.push({n:meta.n,prompt});
    if(meta.n===2 && inputs.filter(i=>i.n===2).length===1) return onText(ndjson({t:'end'}));
    onText(meta.n===3 ? ndjson({t:'end'}) : head(meta.n+'번째 장입니다'));
  }};
  const {run,events}=start(engine,fixtures.length,{topic:'월 9,900원 요금',promptVariant:'c'});
  assert.equal((await run.done).status,'done');
  assert.deepEqual(inputs.map(i=>i.n).sort(),[1,2,2,3,3,4,5,6,7]);
  for(const {n,prompt} of inputs) {
    assert.equal(prompt.match(/<\/data>/g).length,1);
    const data=JSON.parse(prompt.match(/<data>(.*)<\/data>/)[1]);
    assert.equal(data.brief,fixtures[n-1][1]);
    assert.equal(data.shared,shared);
    for(const name of ['sub','subtitle','body','point']) assert.equal(Object.hasOwn(data,name),false);
  }
  assert.deepEqual(events.at(-1).fallbacks,[3]);
  const shown=run.deck().slides.map(({title,sub,notes,items})=>({title,sub,notes,items}));
  assert.doesNotMatch(JSON.stringify([shown,events]),/모두 결제|다음 달부터|해지일|3% 해지|가입 첫 달 제외|다른 조건/);
});

test('A8 · C omits nonnumeric shared prose, preserves calculation conventions and caps the memo',()=>{
  const fields=(topic,shared)=>{
    const {prompt}=buildSlidePrompt({variant:'c',topic,shared,deck:{count:3,slides:[]},
      slide:{n:1,kind:'cover',outlineTitle:'천을 나눕니다'}});
    return JSON.parse(prompt.match(/<data>(.*)<\/data>/)[1]);
  };
  const numeric='4월 3일 수업';
  for(const [topic,text] of [['공방 수업','천 6장'],[numeric,'모든 수강생이 천을 고릅니다'],
    ['2026년 3분기부터 4분기까지 10장','월 30명'],['2025 Q3 계획','해지율 3%'],
    ['제3분기 매출을 슬라이드 10개로','3분기 30명'],[numeric,'제3분기, 4분기, 2026년도, 제1장'],
    [numeric,'슬라이드 3, 4번째 슬라이드, 1Q, FY2026'],[numeric,'2025, 2026년 3~4분기, 2년차'],
    [numeric,'이번 달은 모두 결제'],[numeric,'3분기 실적을 검토합니다'],[numeric,null],[numeric,{}],[numeric,'가'.repeat(90)+'1']]) {
    assert.equal(Object.hasOwn(fields(topic,text),'shared'),false);
  }
  for(const memo of ['근속 30년','2026년 3분기 30명','연 2026원','3.5% 해지']) {
    assert.equal(fields('3분기 30명',memo).shared,memo);
  }
  const useful='4월 3일, 3.5%, 첫 달 모두 결제, 다음 달부터 해지';
  assert.equal(fields(numeric,'수업을 엽니다. '+useful+'\n수업을 마칩니다').shared,useful);
  assert.equal(fields(numeric,'1'+'가'.repeat(96)).shared,'1'+'가'.repeat(79));
});

test('A8 · C shows a conditional choice, a follow-up answer and a spoken request or thanks in one piece',()=>{
  const sample=(kind,voice)=>buildSlidePrompt({variant:'c',topic:'공방',voice,deck:{count:10,slides:[]},slide:{n:1,kind}});
  const compare=examples(sample('compare').prompt);
  assert.equal(compare[0].title,'무늬로 찾을 땐 *펼쳐 둡니다*');
  assert.equal(compare[0].sub,'천 6장으로 가정합니다');
  assert.deepEqual(compare.filter(row=>row.t==='side').map(row=>row.title),['쌓기','펼치기']);
  assert.equal(compare.at(-2).text,'한 겹으로 안 들어갑니까?\n무늬가 보이게 끝만 겹치십시오');
  const closing=examples(sample('closing').prompt);
  assert.equal(closing[0].title,'수선을 맡겨 주셔서 *감사합니다*');
  assert.deepEqual(closing.map(row=>row.t),['head','art','notes','end']);
  assert.equal(closing.at(-2).text.split('\n')[0],'단추가 풀리면 옷을 가져오십시오');
  const kinds=['cover','statement','dialog','flow','equation','compare','steps','timeline','checklist','closing'];
  for(const kind of kinds) {
    const formal=sample(kind,'공방장→동료');
    const warm=sample(kind,'공방장→동료 -요');
    assert.equal(formal.system,warm.system);
    const rows=examples(warm.prompt);
    assert.deepEqual(rows.slice(0,-2),examples(formal.prompt).slice(0,-2));
    assert.doesNotMatch(rows.at(-2).text,/[.·\p{Extended_Pictographic}]/u);
    assert.equal(countYoEndings(examples(formal.prompt).at(-2).text),0);
    assert.equal(countYoEndings(rows.at(-2).text),2);
    for(const line of rows.at(-2).text.split('\n')) assert.match(line,/요\??$/);
  }
});

test('A8 · default C propagates one personal speech level from the first worker through retries',async t=>{
  const before=process.env.UAS_PROMPT_VARIANT;
  delete process.env.UAS_PROMPT_VARIANT;
  t.after(()=>{if(before!==undefined) process.env.UAS_PROMPT_VARIANT=before;});
  const prompts=[];
  const engine={name:'mock',async generate({meta,onText,prompt}){
    if(meta.stage==='outline') {
      const rows=outline(3).trim().split('\n').map(JSON.parse);
      rows[0].voice='공방장→동료 -요';
      rows[1].sub='같은 실을 씁니다';
      onText(ndjson(...rows));
    } else {
      prompts.push(prompt);
      if(prompts.length===1) return onText(ndjson({t:'end'}));
      onText(head('수선을 맡겨 주셔서 감사합니다'));
    }
  }};
  const {run}=start(engine,3);
  assert.equal((await run.done).status,'done');
  assert.equal(prompts.length,4);
  assert.match(prompts[0],/"brief":"같은 실을 씁니다"/);
  for(const prompt of prompts) {
    assert.match(prompt,/"voice":"공방장→동료 -요"/);
    assert.equal(countYoEndings(examples(prompt).at(-2).text),2);
  }
});

test('A8 · C gives the local assumption priority over an inconsistent shared value, including retries',()=>{
  for(const retryReason of [undefined,'missing-head']) {
    const {system,prompt}=buildSlidePrompt({variant:'c',topic:'신규 고객이 매달 30명입니다',deck:{count:3,slides:[]},
      slide:{n:2,kind:'compare',outlineTitle:'신규 고객이 없으면 매출이 줄어듭니다'},
      shared:'신규 고객 매월 30명',outlineBrief:'신규 고객 없이 계산',retryReason});
    const data=JSON.parse(prompt.match(/<data>(.*)<\/data>/)[1]);
    assert.equal(data.brief,'신규 고객 없이 계산');
    assert.equal(data.shared,'신규 고객 매월 30명');
    assert.match(system,/가정과 수치는 brief 우선, shared는 필요한 값만/);
  }
});

test('A8 · closing alone offers a short optional chip description without growing the prompt',()=>{
  for(const variant of ['a','b','c']) {
    const opts={topic:'공방',deck:{count:10,slides:[]},slide:{n:10,kind:'closing',outlineTitle:'공방을 나갑니다'},
      voice:'강사→수강생',artNames:['emblem'],variant};
    const {system,prompt}=buildSlidePrompt(opts);
    assert.ok(prompt.length<=(variant==='c'?368:511));
    assert.match(prompt,/chip\.desc 선택, 새 내용 한 문장 32자 이내/);
    assert.match(buildSlidePrompt({...opts,retryReason:'empty'}).prompt,/chip\.desc 선택/);
    const other=buildSlidePrompt({...opts,slide:{...opts.slide,kind:'statement'}});
    assert.equal(other.system,system);
    assert.doesNotMatch(other.prompt,/chip\.desc/);
    const chips=examples(prompt).filter(r=>r.t==='chip');
    if (variant!=='c') {
      assert.ok(chips.some(r=>!r.desc));
      assert.ok(chips.some(r=>r.desc && r.desc.length<=32 && r.desc!==r.text));
    }
  }
});
