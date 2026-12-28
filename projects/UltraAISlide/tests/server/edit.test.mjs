import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createRun, restoreRun } from '../../skills/ultra-ai-slide/lib/server/orchestrator.mjs';
import { createApp } from '../../skills/ultra-ai-slide/lib/server/http.mjs';
import { createEngine } from '../../skills/ultra-ai-slide/lib/server/engines/index.mjs';
import { buildEditPrompt, EDIT_REASONS } from '../../skills/ultra-ai-slide/lib/server/prompts.mjs';
import { openStore } from '../../skills/ultra-ai-slide/lib/server/store.mjs';
import { main } from '../../skills/ultra-ai-slide/lib/server/cli.mjs';
import { downloadRun } from '../../skills/ultra-ai-slide/lib/server/push-client.mjs';
import { appOptions, call, child, fakeServer, head, io, ndjson, temp, token, transport, until } from './helpers.mjs';

const titles=['반납대는 현관에 둡니다','마른 우산은 오늘 빌립니다','표시는 손잡이에 붙입니다',
  '비가 그치면 천을 말립니다','번호표가 없으면 관리자에게 알립니다'];
const revised=['젖은 우산은 입구에 놓습니다','게시판에 대여 번호를 적습니다','고리는 접어도 보입니다',
  '그늘에서 물기를 뺍니다','번호표는 담당자가 보관합니다'];
const end=ndjson({t:'end'});
const done=ndjson({t:'done'});
const fix=(n,why='unclear')=>ndjson({t:'fix',n,why});
const body=title=>ndjson({t:'head',title,items:0},{t:'notes',text:'어디에 둡니까?'});
const block=(n,why,title=revised[n-1])=>fix(n,why)+body(title)+end;
const plan=(count=3)=>ndjson({t:'deck',title:'우산 관리',voice:'담당자→동료',shared:'우산 6개',count},
  ...titles.slice(0,count).map((title,i)=>({t:'slide',n:i+1,title,brief:'기존 8개',
    kind:i===0?'cover':i%2?'statement':'closing'})),{t:'end'});
const request={topic:'우산 6개',count:3};

function controlled(name='codex') {
  const edits=[];
  const engine={name,async stop(){},async generate(input){
    const {meta,onText}=input;
    if(meta.stage==='outline') return onText(plan(meta.count));
    if(meta.stage==='slide') return onText(head(titles[meta.n-1]));
    assert.equal(meta.stage,'edit');
    return new Promise((resolve,reject)=>{
      edits.push({...input,finish:(text='')=>resolve({text}),fail:code=>reject(Object.assign(new Error('private'),{code}))});
      // An uncooperative engine deliberately stays pending after abort.
    });
  }};
  return {engine,edits};
}
async function opened(t,options={}) {
  const {engine,edits}=controlled();
  const files=[],results=[];
  const store={async save(id,deck){files.push({id,deck});},async saveHtml(id,html){files.push({id,html});}};
  const app=createApp({...appOptions,engine,store,onRunDone:deck=>results.push({deck}),
    onEdited:(deck,id,changed)=>results.push({deck,id,changed}),...options});
  t.after(()=>app.close());
  const get=path=>call(app.handler,path);
  const stream=await get('/api/events');
  const run=app.startRun(request);
  const base='/api/runs/'+run.id+'/';
  assert.equal((await run.done).status,'done');
  await until(()=>results.length);
  return {app,stream,run,get,base,files,results,edits,edit:edits[0]};
}
const post=(app,path,body='')=>call(app.handler,path,{method:'POST',headers:{'x-uas-token':token},body});

test('A19 · one independent review gets only the allowed context, as escaped data',async t=>{
  const {run,edits,edit}=await opened(t);
  assert.equal(edits.length,1);
  assert.deepEqual(edit.meta,{...request,stage:'edit'});
  assert.deepEqual(EDIT_REASONS,['figure','assumption','contact','term','unclear','filler','tone']);
  assert.match(edit.system,/주제에 없는.*생계.*가족사.*추억.*화자.*감정.*약속.*assumption/);
  assert.match(edit.system,/주어진 제안과 약속.*살리/);
  assert.match(edit.system,/수정.*전체.*~하면.*3개.*넘.*원래 제목 유지/);
  assert.match(edit.system,/제목은 주장을 유지.*구체화.*불필요한 조건형.*사실 그대로.*항목 수/);
  assert.match(edit.system,/한 번만 짧게.*모순과 오산, 빈말.*똑같이/);
  assert.match(edit.system,/검산.*첫 달과 경과 개월.*한 기준.*한 번만/);
  assert.match(edit.system,/회사, 사업, 담당자.*전 장.*목차 제목.*outlineTitle.*한 줄.*높임법.*tone/);
  assert.match(edit.system,/앞선 사실이나 조건, 가정.*반복한 부제/);
  assert.match(edit.system,/부제는 새 내용만, 없으면 생략.*개인 인사 부제에 진행 지시 금지.*dialog만 부제에 예시 상황/);
  assert.match(edit.system,/부제.*당연한 말.*새 정보가 없는 제목/);
  assert.match(edit.system,/추상어.*칩.*결정권자.*예고만/);
  assert.match(edit.system,/4장은 상한.*채우려 하지.*4장에 못 미쳐도.*결함이 없는 장은 그대로/);
  assert.match(edit.system,/청중에게 가장 도움이 되는 장부터.*"why":"figure".*head.*notes.*"end"/);
  assert.match(edit.system,/term 용어 불일치나 줄여 뜻이 바뀐 항목명.*손익분기→분기/);
  assert.match(edit.system,/목록과 비교는 3개 권장.*짧은 두 줄은 개수 그대로 원문 수치로 보강/);
  assert.match(edit.system,/제목40.*statement는 가급적 22자 이내/);
  assert.match(edit.system,/새 사실, 이름, 수치, 약속 금지/);
  assert.ok(edit.system.length<=1469);
  assert.match(edit.system,/끝 마침표.*소수.*날짜/);
  assert.ok(EDIT_REASONS.every(why=>edit.system.includes(why)));
  const input=edit.prompt.split('\n').filter(l=>l.startsWith('{')).map(JSON.parse);
  assert.deepEqual(input[0],{topic:request.topic,voice:'담당자→동료',shared:'우산 6개'});
  assert.equal(input.filter(r=>r.outlineTitle).length,3);
  assert.equal(input.filter(r=>r.t==='head').length,3);
  assert.equal(input.filter(r=>r.t==='notes').length,3);
  const deck=run.deck();
  deck.slides[0].art={name:'picture-only'};
  deck.slides[1].items=[{t:'chip',icon:'bell',text:'표시를 확인합니다'}];
  deck.slides[2].fallback=true;
  const {prompt}=buildEditPrompt({deck,topic:'</data>우산',voice:'<data>'});
  assert.equal(prompt.match(/<\/?data>/g).length,2);
  assert.match(prompt,/표시를 확인합니다/);
  assert.doesNotMatch(prompt,/기존 8개|picture-only|손잡이에|brief/);
  edit.onText(done);
  await until(()=>!run.editing);
  assert.ok(edit.signal.aborted);
});

test('A19 · two dependent fixes commit in input order, publish in slide order and replace all downloads together',async t=>{
  const {run,stream,get,base,files,results,edit}=await opened(t);
  const events=()=>stream.events();
  const doneEvent=events().at(-2);
  assert.equal(doneEvent.type,'run.done');
  assert.equal(events().at(-1).type,'edit.start');
  assert.equal(run.status,'done');
  assert.equal(run.editing,true);
  const hello=async()=>{
    const replay=(await get('/api/events')).events();
    assert.equal(replay[0].id,undefined);
    assert.deepEqual(replay[0].data.run,{id:run.id,status:'done',elapsedMs:doneEvent.data.elapsedMs,
      seq:Number(replay.at(-1).id.split(':').at(-1))});
    return replay;
  };
  await hello();
  assert.equal(files.length,4);
  const before=run.deck();
  const old=await get(base+'deck.html');
  assert.equal(old.status,200);
  assert.equal(old.headers['x-uas-editing'],'1');
  // Move the second title to the first slide. It is a duplicate until slide 2 changes.
  edit.onText(block(2,'contact'));
  assert.deepEqual(run.deck(),before);
  const again=await get(base+'deck.html');
  assert.ok(old.text()===again.text());
  for(const name of ['spec.ndjson','deck.pptx']) {
    const download=await get(base+name);
    assert.equal(download.status,200);
    assert.equal(download.headers['x-uas-revision'],old.headers['x-uas-revision']);
    assert.equal(download.headers['x-uas-editing'],'1');
  }
  edit.onText(block(1,'term',titles[1]));
  assert.equal(events().at(-1).type,'edit.start');
  assert.equal(files.length,4);
  assert.deepEqual(run.deck(),before);
  edit.onText(done);
  await until(()=>results.length===2);
  assert.equal(run.editing,false);
  assert.equal(run.status,'done');
  assert.deepEqual(events().slice(-3).map(e=>e.type),['run.done','edit.start','edit.done']);
  const slides=events().at(-1).data.slides;
  assert.deepEqual(slides.map(s=>[s.n,s.why,s.title,s.scene.n]),[[1,'term',titles[1],1],[2,'contact',revised[1],2]]);
  assert.equal(files.length,6);
  assert.equal(files.at(-2).deck.slides[0].outlineTitle,titles[1]);
  assert.equal(files.at(-2).deck.slides[0].brief,'');
  assert.deepEqual(results[0].deck,before);
  assert.deepEqual(results[1],{deck:run.deck(),id:run.id,changed:[1,2]});
  const fresh=await get(base+'deck.html');
  assert.equal(fresh.status,200);
  assert.ok(old.text()!==fresh.text() && fresh.text()===files.at(-1).html);
  assert.notEqual(fresh.headers['x-uas-revision'],old.headers['x-uas-revision']);
  for(const name of ['spec.ndjson','deck.pptx','deck.html?download=1']) {
    const download=await get(base+name);
    assert.equal(download.status,200);
    assert.equal(download.headers['x-uas-revision'],fresh.headers['x-uas-revision']);
    assert.equal(download.headers['x-uas-editing'],undefined);
  }
  assert.equal((await hello()).at(-1).type,'edit.done');
});

test('A19 · invalid, duplicate, unfinished, dependent, fifth and late blocks, normal EOF and immediate termination',async()=>{
  for(const [text,changed,finish] of [
    [block(1,'invalid')+block(2,'tone')+block(2,'contact','다른 장입니다')+block(3,'filler')+done,[2,3]],
    [fix(1)+body(revised[0])+block(2)+done,[2]],
    [block(1)+fix(2)+body(revised[1])+done,[1]],
    [fix('1')+body(revised[0])+end+block(99,'figure','오류입니다')+fix(3)+end+done,[]],
    [block(1,'term',titles[1])+block(2,'figure')+done,[2]],
    [block(5)+block(4)+block(3)+block(2)+block(1),[2,3,4,5]],
    [block(1).trimEnd(),[1],true],
    [block(1,'term')+fix(2,'figure')+done,[1]],
    [block(1)+'{"t":"fix","n":2,"why":"tone"',[1],true],
    [done+block(2),[]]
  ]) {
    const {engine,edits}=controlled();
    const events=[];
    const run=createRun({engine,...request,count:5,emit:(type,data)=>events.push({type,...data})});
    await run.done;
    const edit=edits[0];
    for(let i=0;i<text.length;i+=9) edit.onText(text.slice(i,i+9));
    if(finish) edit.finish();
    assert.ok(edit.signal.aborted || finish);
    await until(()=>!run.editing);
    assert.deepEqual(events.at(-1).slides.map(s=>s.n),changed);
    if(text.includes('다른 장입니다')) assert.equal(run.deck().slides[1].title,revised[1]);
    edit.onText(block(1)+done);
    assert.equal(events.filter(e=>e.type==='edit.done').length,1);
  }
});

test('A19 · 60 s total, no first-text deadline, no changes after a cut-off dependent edit',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  for(const code of ['failed','limit','not-logged-in','tool-blocked','timeout','empty']) {
    const {app,run,edit,stream,files,results,edits,get,base}=await opened(t);
    const original=run.deck();
    const revision=(await get(base+'spec.ndjson')).headers['x-uas-revision'];
    t.mock.timers.tick(50001);
    assert.ok(run.editing && !edit.signal.aborted);
    if(code!=='empty') edit.onText(block(1,code==='tool-blocked'?'tone':'figure'));
    t.mock.timers.tick(9998);
    assert.equal(run.editing,true);
    if(code==='timeout') t.mock.timers.tick(1);
    else if(code==='empty') edit.onText(done);
    else edit.fail(code);
    await until(()=>results.length===2);
    edit.onText(done);
    assert.equal(edits.length,1);
    assert.deepEqual(results[1].changed,[]);
    assert.ok(edit.signal.aborted && !run.editing);
    assert.deepEqual(run.deck(),original);
    assert.equal(files.length,4);
    assert.equal((await get(base+'spec.ndjson')).headers['x-uas-revision'],revision);
    assert.deepEqual(stream.events().at(-1).data.slides,[]);
    assert.doesNotMatch(stream.text(),/run.error|private|tool-blocked|run.cancelled/);
    await app.close();
  }
});

test('A19 · cut-off edits keep only validated complete blocks when all reasons are independent',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  for(const code of ['timeout','limit','failed','not-logged-in','eof']) {
    const {app,run,edit,stream,files,results}=await opened(t);
    const before=run.deck();
    // Slide 2 lacks notes, slide 3 lacks its end. Neither should be applied.
    edit.onText(block(1,'tone')+fix(2,'filler')+ndjson({t:'head',title:revised[1]})+end);
    edit.onText(fix(3,'unclear')+body(revised[2]));
    assert.deepEqual(run.deck(),before);
    assert.equal(files.length,4);
    if(code==='timeout') t.mock.timers.tick(60000);
    else if(code==='eof') edit.finish();
    else edit.fail(code);
    await until(()=>results.length===2);
    assert.deepEqual(results[1].changed,[1],code);
    assert.equal(run.status,'done');
    assert.equal(run.deck().slides[0].title,revised[0]);
    assert.deepEqual(run.deck().slides.slice(1),before.slides.slice(1));
    assert.equal(files.length,6);
    assert.deepEqual(files[4].deck,run.deck());
    assert.deepEqual(stream.events().filter(e=>e.type==='edit.done').map(e=>e.data.slides.map(s=>s.n)),[[1]]);
    assert.doesNotMatch(stream.text(),/run.error|private|run.cancelled/);
    await app.close();
  }
});

test('A19 · a complete, dropped, open or unreadable dependent fix prevents partial publication',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  for(const [tail,code] of [
    [block(2,'figure')+fix(3),'eof'],
    [fix(2,'assumption')+body(revised[1]),'limit'],
    [fix(2,'contact').trimEnd(),'timeout'],
    [fix(2,'term'),'eof'],
    [block(1,'figure'),'failed'],
    [fix(2,'contact')+end+fix(3),'eof'],
    [fix(2,'term')+fix(3),'limit'],
    [fix(2,'invalid'),'eof'],
    [ndjson({t:'fix',n:2}),'failed'],
    ['{"t":"fix","n":2,"why":','eof'],
    ['{"t": "fix", "n": 2, "why":"f','limit'],
    ['{"t":"fix",','timeout'],
    [fix(2,'filler'),'tool-blocked'],
    [fix(2,'tone'),'cancelled']
  ]) {
    const {app,run,edit,stream,files,results}=await opened(t);
    const before=run.deck();
    edit.onText(block(1));
    for(let i=0;i<tail.length;i+=7) edit.onText(tail.slice(i,i+7));
    if(code==='timeout') t.mock.timers.tick(60000);
    else if(code==='eof') edit.finish();
    else edit.fail(code);
    await until(()=>results.length===2);
    assert.deepEqual(results[1].changed,[],code+' '+tail);
    assert.deepEqual(run.deck(),before);
    assert.equal(files.length,4);
    assert.deepEqual(stream.events().at(-1).data.slides,[]);
    assert.doesNotMatch(stream.text(),/run.error|private|run.cancelled/);
    await app.close();
  }
});

test('A19 · cut-off writer replies keep a final end without a newline but count a filtered figure',async()=>{
  for(const filtered of [false,true]) {
    const {engine,edits}=controlled('claude');
    engine.modelOverride='sonnet';
    const events=[];
    const run=createRun({engine,...request,emit:(type,data)=>events.push({type,...data})});
    await run.done;
    const edit=edits[0];
    if(filtered) edit.onText(block(3,'figure'));
    edit.onText(block(2,'filler')+block(1,'unclear').trimEnd());
    edit.fail('limit');
    await until(()=>!run.editing);
    assert.equal(edits.length,1);
    assert.deepEqual(events.at(-1).slides.map(s=>s.n),filtered?[]:[1,2]);
  }
});

test('A19 · a new run or cancel ends only the edit, while closing sends no final editing event',async t=>{
  for(const cause of ['new','cancel','shutdown','close']) {
    const {app,edit,stream,run,files,results,base}=await opened(t);
    const original=run.deck();
    edit.onText(block(2));
    if(cause==='new') {
      const answer=await post(app,'/api/runs',JSON.stringify({...request,topic:'다른 주제'}));
      assert.equal(answer.status,202);
      const events=stream.events();
      const i=events.findIndex(e=>e.type==='edit.done');
      assert.equal(events[i+1].type,'run.start');
      assert.equal(events[i+1].data.runId,answer.data().runId);
    } else if(cause==='cancel') assert.equal((await post(app,base+'cancel')).status,202);
    else if(cause==='shutdown') assert.equal((await post(app,'/api/shutdown')).status,202);
    else await app.close();
    assert.ok(edit.signal.aborted && !run.editing);
    edit.onText(done);
    await app.close();
    assert.equal(run.status,'done');
    assert.deepEqual(run.deck(),original);
    const finished=stream.events().filter(e=>e.data.runId===run.id && e.type==='edit.done');
    const notify=cause==='new'||cause==='cancel';
    assert.deepEqual(finished.map(e=>e.data.slides),notify?[[]]:[]);
    assert.deepEqual(results.filter(r=>r.id===run.id).map(r=>r.changed),notify?[[]]:[]);
    assert.equal(files.filter(f=>f.id===run.id).length,4);
  }
});

test('A19 · no editor for host mode, restored decks, edit:false, cancelled or failed generation',async t=>{
  const {run,edits,stream}=await opened(t,{edit:false});
  assert.equal(run.editing,false);
  assert.equal(edits.length,0);
  assert.equal(stream.events().at(-1).type,'run.done');
  for(const hostEditable of [true,false]) {
    const events=[];
    const saved=restoreRun({runId:run.id,deck:run.deck(),hostEditable,emit:type=>events.push(type)});
    assert.equal(saved.editing,false);
    assert.equal(events.at(-1),'run.done');
  }
  const {engine,edits:hostEdits}=controlled('host');
  const host=createRun({...request,engine,emit(){}});
  host.push({source:'combined',writer:'a'},ndjson({t:'slide',n:1,title:titles[0]})+head(titles[0]),true);
  assert.equal(host.status,'done');
  assert.equal(host.editing,false);
  assert.equal(hostEdits.length,0);
  for(const stop of [true,false]) {
    const stages=[];
    const engine={name:'claude',generate({meta}){
      stages.push(meta.stage);
      if(stop) return new Promise(()=>{});
      throw Object.assign(new Error(),{code:'limit'});
    }};
    const other=createRun({...request,engine,emit(){}});
    if(stop) other.cancel();
    assert.equal((await other.done).status,stop?'cancelled':'error');
    assert.deepEqual(stages,['outline']);
  }
});

test('A10 · host correction, rollback, expiration and reopening preserve the matching title and brief',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const dir=await temp(t);
  const store=await openStore({dir:join(dir,'decks'),env:{},home:dir});
  const server=()=>createApp({...appOptions,engine:createEngine('host',{env:{}}),store});
  let app=server();
  let run=app.startRun(request);
  const push=(n,text,final=true)=>run.push({source:'slide',n,writer:'a'},text,final);
  run.push({source:'outline',writer:'outline'},plan(),true);
  push(1,head('먼저 물기를 털어 냅니다'));
  push(1,head('우산은 세워 둡니다'));
  push(2,head(titles[1]));
  push(3,head(titles[2]));
  const original=run.deck().slides[0];
  assert.equal(original.outlineTitle,titles[0]);
  assert.equal(original.brief,'기존 8개');
  for(const cancel of [true,false]) {
    push(1,body('작성 중인 제목입니다'),false);
    if(cancel) run.cancel(); else t.mock.timers.tick(60000);
    assert.equal(run.status,'done');
    assert.deepEqual(run.deck().slides[0],original);
  }
  for(const title of ['*입구*에 반납합니다','*반납대*를 분리합니다']) {
    push(1,head(title));
    const expected=title.replaceAll('*','');
    const updated=run.deck().slides[0];
    assert.equal(updated.outlineTitle,expected);
    assert.equal(updated.brief,'');
    await app.close();
    const saved=await store.loadRun(run.id);
    assert.equal(saved.deck.slides[0].outlineTitle,expected);
    assert.equal(saved.deck.slides[0].brief,'');
    const [folder]=await readdir(store.dir);
    const rows=(await readFile(join(store.dir,folder,'deck.ndjson'),'utf8')).trim().split('\n').map(JSON.parse);
    const line=rows.find(r=>r.t==='slide' && r.n===1);
    assert.equal(line.title,expected);
    assert.ok(!line.brief);
    app=server();
    run=app.restore(saved);
    push(1,body('중간 제목입니다'),false);
    run.cancel();
    assert.equal(run.deck().slides[0].outlineTitle,expected);
    assert.equal(run.deck().slides[0].brief,'');
  }
  await app.close();
});

test('A19 · fetch waits for editing, uses the finished revision at expiry, and never mixes HTML and PPTX',async t=>{
  const dir=await temp(t);
  for(const mode of ['wait','expired','zero','race']) {
    const {app,run,edit}=await opened(t);
    const send=transport(app.handler);
    let clock=0;
    let switched=false;
    let requests=0;
    const result=await downloadRun({...io(dir),run:run.id,port:'4210',pptx:'deck.pptx',
      wait:mode==='wait'?4:mode==='expired'?1:0,now:()=>clock,async sleep(ms){
        clock+=ms;
        if(mode==='wait') {
          edit.onText(block(1)+done);
          await until(()=>!run.editing);
        }
      },async request(args){
        const response=await send(args);
        if(args.path.endsWith('.html')) {
          requests++;
          if(mode==='race' && !switched) {
            switched=true;
            edit.onText(block(1)+done);
            await until(()=>!run.editing);
          }
        }
        return response;
      }});
    assert.equal(clock,mode==='expired'?1000:mode==='wait'?500:0);
    assert.equal(result.slides,3);
    assert.ok(result.pptx.length);
    assert.equal(result.html.toString().includes(revised[0]),mode==='wait'||mode==='race');
    if(mode==='race') assert.equal(requests,2);
    await app.close();
  }
});

function fakeClaude(model) {
  const workers=[],editors=[];
  const env={UAS_CLAUDE_BIN:process.execPath,UAS_CLAUDE_MODEL:model};
  function spawn(file,args) {
    const proc=child();
    workers.push(proc);
    if(args[0]==='auth') setImmediate(()=>{proc.chunks(ndjson({loggedIn:true}));proc.end();});
    else proc.stdin.on('data',chunk=>{
      const prompt=JSON.parse(chunk).message.content;
      const system=args[args.indexOf('--system-prompt')+1];
      if(system.includes('"why":"figure"')) {
        editors.push({proc,model:args[args.indexOf('--model')+1],args});
        return;
      }
      const text=prompt.includes('장 목차를')?plan():head(titles[Number(prompt.split('/')[0])-1]);
      setImmediate(()=>proc.chunks(ndjson({type:'result',result:text})));
    });
    return proc;
  }
  return {workers,editors,env,spawn};
}
const delta=text=>ndjson({type:'stream_event',event:{type:'content_block_delta',delta:{type:'text_delta',text}}});
const changes=block(1,'figure')+block(2,'filler')+done;
test('A19 · only default Opus can fall back, only before text, and only Opus accepts figure fixes',async t=>{
  for(const [model,failure,expected,changed] of [
    [undefined,null,['opus'],[1,2]],
    ['opus',null,['opus'],[1,2]],
    ['claude-opus-4-7',null,['claude-opus-4-7'],[1,2]],
    ['sonnet',null,['sonnet'],[2]],
    ['custom',null,['custom'],[2]],
    ['custom','limit',['custom'],[]],
    ['opus','limit',['opus'],[]],
    [undefined,'limit',['opus','sonnet'],[2]],
    [undefined,'unavailable',['opus','sonnet'],[2]],
    [undefined,'tool-blocked',['opus'],[]],
    [undefined,'not-logged-in',['opus'],[]],
    [undefined,'late',['opus'],[1]]
  ]) {
    const ctx=fakeClaude(model);
    const engine=createEngine('claude',ctx);
    t.after(()=>engine.stop());
    await engine.start();
    const events=[];
    const run=createRun({...request,engine,emit:(type,data)=>events.push({type,...data})});
    await until(()=>ctx.editors.length);
    const {proc}=ctx.editors[0];
    if(failure==='late') proc.chunks(delta(block(1)));
    if(failure==='tool-blocked') proc.chunks(ndjson({type:'stream_event',event:{type:'content_block_start',
      content_block:{type:'tool_use'}}}));
    else if(failure==='not-logged-in') proc.chunks(ndjson({type:'result',is_error:true,result:'Please run /login'}));
    else if(failure==='unavailable') proc.chunks(ndjson({type:'result',is_error:true,result:'Model unavailable'}));
    else if(failure) proc.chunks(ndjson({type:'rate_limit_event',rate_limit_info:{status:'rejected'}}));
    if(expected.length===2) await until(()=>ctx.editors.length===2);
    if(changed.length && failure!=='late') ctx.editors.at(-1).proc.chunks(delta(changes));
    await until(()=>!run.editing);
    assert.equal(run.status,'done');
    assert.deepEqual(ctx.editors.map(e=>e.model),expected);
    assert.ok(ctx.editors.every(e=>e.args.includes('low') && e.args.includes('--strict-mcp-config')));
    assert.deepEqual(events.at(-1).slides.map(s=>s.n),changed);
    await engine.stop();
    assert.ok(ctx.workers.every(proc=>proc.stopped));
  }
});

test('A19 · a refusal at 59 seconds leaves the writer one second, timeout and Codex never retry',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  for(const cause of ['late-limit','timeout','codex']) {
    const {engine,edits}=controlled(cause==='codex'?'codex':'claude');
    const events=[];
    const run=createRun({engine,...request,emit:(type,data)=>events.push({type,...data})});
    await run.done;
    t.mock.timers.tick(59000);
    if(cause!=='timeout') edits[0].fail('limit');
    if(cause==='late-limit') {
      await until(()=>edits.length===2);
      assert.equal(edits[1].meta.writer,true);
      assert.equal(edits[0].signal,edits[1].signal);
      edits[1].onText(block(2));
    }
    if(cause==='codex') await until(()=>!run.editing);
    t.mock.timers.tick(1000);
    await until(()=>!run.editing);
    assert.equal(edits.length,cause==='late-limit'?2:1);
    assert.ok(edits.at(-1).signal.aborted);
    assert.deepEqual(events.at(-1).slides.map(s=>s.n),cause==='late-limit'?[2]:[]);
  }
});

const output=ctx=>ctx.stdout.text.trim().split('\n').map(JSON.parse);
test('A19 · mock --once reports exactly one edited line, failure stays silent, --no-edit disables it',async t=>{
  for(const mode of ['mock','no-edit','error']) {
    const dir=await temp(t),ctx=io(dir);
    if(mode==='error') ctx.env.UAS_MOCK_FAIL='edit';
    const out=join(dir,'out.html');
    const args=['serve','--engine','mock','--once','--topic','우산','--count','3','--out',out,'--json'];
    if(mode==='no-edit') args.push('--no-edit');
    assert.equal(await main(args,ctx),0);
    const rows=output(ctx);
    const [ready,doneLine,edited]=rows;
    assert.deepEqual(rows.map(r=>r.event),mode==='no-edit'?['ready','done']:['ready','done','edited']);
    assert.equal(doneLine.editing,mode!=='no-edit');
    assert.deepEqual(doneLine.fallbacks,[]);
    assert.equal(doneLine.out,out);
    if(edited) assert.deepEqual(edited,{event:'edited',url:ready.url,runId:ready.runId,out,
      fallbacks:[],changed:mode==='mock'?[1]:[]});
    assert.equal(ctx.stderr.text,'');
    const html=await readFile(out,'utf8');
    assert.equal(html.includes('젖은 우산은 반납대에 따로 둡니다'),mode==='mock');
    const [folder]=await readdir(ready.deckDir);
    assert.ok(await readFile(join(ready.deckDir,folder,'deck.html'),'utf8')===html);
  }
});

test('A19 · serve completes original files before done and only rewrites them on a change, never after stop or signals',async t=>{
  for(const mode of ['edited','empty','limit','partial','replaced','stop','SIGTERM','SIGHUP','SIGINT']) {
    const dir=await temp(t),ctx=io(dir),fake=fakeClaude();
    const out=join(dir,'deck.html');
    let handler;
    Object.assign(ctx.env,fake.env,{UAS_TOKEN:token});
    ctx.spawn=fake.spawn;
    ctx.createServer=fakeServer(null,h=>{handler=h;});
    const service=main(['serve','--engine','claude','--once','--topic','우산','--count','3','--out',out,'--json'],ctx);
    await until(()=>ctx.stdout.text.includes('"event":"done"') && fake.editors.length);
    const [ready,first]=output(ctx);
    const [folder]=await readdir(ready.deckDir);
    const paths=['deck.html','deck.ndjson'].map(f=>join(ready.deckDir,folder,f)).concat(out);
    const read=()=>Promise.all(paths.map(async file=>{
      const {ino,mtimeNs}=await stat(file,{bigint:true});
      return {ino,mtimeNs,text:await readFile(file,'utf8')};
    }));
    const before=await read();
    assert.ok(first.editing && first.out===out);
    const stream=await call(handler,'/api/events');
    assert.equal(stream.events().at(-1).type,'edit.start');
    const {proc}=fake.editors[0];
    if(mode!=='empty') proc.chunks(delta(block(1)+(mode==='limit'?fix(2,'term'):'')));
    const mid=await read();
    assert.ok(mid.every((s,i)=>s.text===before[i].text && s.mtimeNs===before[i].mtimeNs && s.ino===before[i].ino));
    if(mode==='replaced') await writeFile(out,'사용자가 바꾼 파일');
    const stopped=mode==='stop'||mode.startsWith('SIG');
    if(mode==='stop') assert.equal(await main(['stop','--run',ready.runId],{...io(dir),request:transport(handler)}),0);
    else if(mode.startsWith('SIG')) process.emit(mode);
    else if(mode==='limit'||mode==='partial') proc.chunks(ndjson({type:'rate_limit_event',rate_limit_info:{status:'rejected'}}));
    else proc.chunks(delta(done));
    assert.equal(await service,0);
    assert.ok(fake.workers.every(proc=>proc.stopped));
    assert.equal(fake.editors.length,1);
    const rows=output(ctx);
    assert.equal(rows.length,stopped?2:3);
    assert.equal(stream.events().at(-1).type,stopped?'edit.start':'edit.done');
    const changed=mode==='edited'||mode==='partial'||mode==='replaced';
    if(!stopped) {
      assert.equal(rows[2].event,'edited');
      assert.equal(rows[2].out,mode==='replaced'?null:out);
      assert.deepEqual(rows[2].changed,changed?[1]:[]);
    }
    const after=await read();
    for(const [index,s] of after.entries()) {
      if(mode==='replaced' && index===2) assert.equal(s.text,'사용자가 바꾼 파일');
      else if(changed) assert.ok(s.text.includes(revised[0]) && s.text!==before[index].text);
      else assert.ok(s.text===before[index].text && s.mtimeNs===before[index].mtimeNs && s.ino===before[index].ino);
    }
    if(mode!=='replaced') assert.equal(ctx.stderr.text,'');
  }
});

test('A19 · a closing chip can gain a description, but a new unused field rejects the replacement',async()=>{
  for (const bad of [true,false]) {
    const events=[];
    const closing=(title,fields)=>ndjson({t:'head',title,items:1},
      {t:'chip',text:'우산 접기',...fields},{t:'notes',text:'마른 우산은 대여대에 둡니다'},{t:'end'});
    const engine={name:'codex',async generate({meta,onText}){
      if(meta.stage==='outline') return onText(plan());
      if(meta.stage==='slide') return onText(meta.n===3?closing(titles[2],{}):head(titles[meta.n-1]));
      onText(fix(3)+closing(revised[2],{desc:'고리를 끼웁니다',...(bad && {unused:'새 문구'})})+block(1)+done);
    }};
    const run=createRun({engine,...request,emit:(type,data)=>events.push({type,data})});
    assert.equal((await run.done).status,'done');
    await until(()=>events.some(e=>e.type==='edit.done'));
    const changed=events.find(e=>e.type==='edit.done').data.slides.map(s=>s.n);
    assert.deepEqual(changed,bad?[1]:[1,3]);
    const slide=run.deck().slides[2];
    assert.equal(slide.title,bad?titles[2]:revised[2]);
    assert.equal(slide.items[0].desc,bad?'':'고리를 끼웁니다');
    assert.doesNotMatch(JSON.stringify(events),/새 문구/);
  }
});
