import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough, Readable } from 'node:stream';
import { setImmediate as immediate } from 'node:timers/promises';
import { main } from '../../skills/ultra-ai-slide/lib/server/cli.mjs';
import { createApp } from '../../skills/ultra-ai-slide/lib/server/http.mjs';
import { createEngine } from '../../skills/ultra-ai-slide/lib/server/engines/index.mjs';
import { writeState } from '../../skills/ultra-ai-slide/lib/server/state.mjs';
import { appOptions, call, head, io, ndjson, outline, spec, temp, token, transport } from './helpers.mjs';

async function setup(t) {
  const dir = await temp(t);
  const env = io(dir).env;
  let shutdowns = 0;
  const app = createApp({ ...appOptions, engine:createEngine('host',{env}),
    onShutdown:()=>{shutdowns++;} });
  t.after(()=>app.close());
  await writeState({
    url:'http://127.0.0.1:4210/', port:4210, token, instanceId:appOptions.instanceId,
    pid:process.pid, startedAt:1, dataDir:null
  },env);
  const send = transport(app.handler);
  const posts = [];
  async function request(opts) {
    if (!opts.token) return send(opts);
    const entry = { path:opts.path, expected:opts.expectedRun, writer:opts.writer };
    posts.push(entry);
    try {
      return await send(opts);
    } catch (error) {
      entry.status = error.status;
      entry.code = error.code;
      throw error;
    }
  }
  async function cli(args, input='', code=0, overrides={}) {
    const ctx = Object.assign(io(dir,input),{request,sleep:async()=>assert.fail('unexpected retry')},overrides);
    assert.equal(await main(args,ctx),code,args.join(' '));
    return ctx;
  }
  function start(count) {
    const run = app.startRun({topic:'공용 우산',count});
    run.push({source:'outline',writer:'owner'},outline(count),true);
    return run;
  }
  return { app, posts, cli, start, shutdowns:()=>shutdowns };
}

const actions = [
  ['push','--slide','1','-'], ['push','--finish'], ['stop']
];
async function rejectStale(ctx,id) {
  for (const action of actions) {
    const count = ctx.posts.length;
    const response = await ctx.cli([...action,'--run',id],head('수정 금지'),6);
    assert.equal(ctx.posts.length,count+1);
    const entry = ctx.posts.at(-1);
    assert.equal(entry.expected,id);
    assert.equal(entry.status,409);
    assert.equal(entry.code,'run-mismatch');
    assert.equal(response.stdout.text,'');
    assert.match(response.stderr.text,/실행 ID/);
  }
  await immediate();
  assert.equal(ctx.shutdowns(),0);
}

test('A10 · guard against stale slide, finish and stop when no run exists or B replaced A',async t=>{
  const ctx=await setup(t);
  await rejectStale(ctx,'absent');
  const a=ctx.start(1);
  a.finish();
  const b=ctx.start(2);
  const snapshot=b.deck();
  const stream=await call(ctx.app.handler,'/api/events');
  const events=stream.events().length;
  await rejectStale(ctx,a.id);
  assert.deepEqual(b.deck(),snapshot);
  assert.equal(b.status,'running');
  assert.equal(stream.events().length,events);
  await ctx.cli(['push','--run',b.id,'--slide','1','-'],head('올바른 수정입니다'));
  await ctx.cli(['push','--run',b.id,'--finish']);
  assert.equal(b.status,'done');
  assert.equal(b.deck().slides[0].title,'올바른 수정입니다');
  await ctx.cli(['stop','--run',b.id]);
  assert.ok(ctx.posts.slice(-4).every(p=>p.expected===b.id));
  await immediate();
  assert.equal(ctx.shutdowns(),1);
});

test('A10 · recheck current ID after receiving all POST bytes, before any side effects',async t=>{
  const ctx=await setup(t);
  const a=ctx.start(1);
  a.finish();
  const base='/api/runs/'+a.id+'/';
  const pending=[base+'lines?source=slide&n=1&final=1',base+'finish','/api/shutdown'].map(path=>{
    const body=new PassThrough();
    const response=call(ctx.app.handler,path,{method:'POST',headers:{
      'x-uas-token':token,'x-uas-run':a.id,'x-uas-writer':'late'
    },body});
    body.write(' ');
    return {body,response};
  });
  const b=ctx.start(1);
  const saved=b.deck();
  for(const {body,response} of pending) {
    body.end();
    const result=await response;
    assert.equal(result.status,409);
    assert.equal(result.data().error.code,'run-mismatch');
  }
  const wrong=await call(ctx.app.handler,'/api/runs/'+b.id+'/lines?source=slide&n=2',{
    method:'POST',headers:{'x-uas-token':token,'x-uas-run':a.id}
  });
  assert.equal(wrong.data().error.code,'run-mismatch');
  await immediate();
  assert.deepEqual(b.deck(),saved);
  assert.equal(b.status,'running');
  assert.equal(ctx.shutdowns(),0);
});

test('A10 · no-outline retry never follows a new current run',async t=>{
  const ctx=await setup(t);
  const a=ctx.app.startRun({topic:'기존 자료',count:1});
  let b;
  let retries=0;
  const result=await ctx.cli(['push','--run',a.id,'--slide','1','-'],head('기존 장'),6,{
    sleep:async ms=>{
      assert.equal(ms,500);
      assert.equal(++retries,1);
      a.push({source:'combined',writer:'lead'},spec,true);
      b=ctx.start(1);
    }
  });
  assert.deepEqual(ctx.posts.map(p=>p.code),['no-outline','run-mismatch']);
  assert.ok(ctx.posts.every(p=>p.expected===a.id && p.path.includes('/'+a.id+'/')));
  assert.match(result.stderr.text,/실행 ID/);
  assert.equal(b.status,'running');
  assert.equal(b.deck().slides[0].hasHead,false);
});

test('A10 · ten parallel CLI writers select the same ID, including final requests',async t=>{
  const ctx=await setup(t);
  const run=ctx.start(10);
  await Promise.all(Array.from({length:10},async (_,i)=>{
    const n=i+1;
    const result=await ctx.cli(['push','--slide',String(n),'--run',run.id,'--json','-'],head(n+'번 우산'));
    assert.deepEqual(JSON.parse(result.stdout.text),{accepted:3,skipped:0,runId:run.id,issues:[]});
  }));
  assert.equal(run.status,'done');
  assert.equal(ctx.posts.length,20);
  assert.equal(new Set(ctx.posts.map(p=>p.writer)).size,10);
  assert.ok(ctx.posts.every(p=>p.expected===run.id));
  assert.deepEqual(run.deck().slides.map(s=>s.title),Array.from({length:10},(_,i)=>(i+1)+'번 우산'));
});

test('A10 · --run never starts a combined or outline run, including file plus --finish',async t=>{
  const ctx=await setup(t);
  for(const args of [[],['-'],['--outline','-'],['--outline','--finish'],['--finish','-']]) {
    await ctx.cli(['push','--run','existing',...args],spec,2);
  }
  await ctx.cli(['stop','--run','../x'],'',2);
  assert.equal(ctx.posts.length,0);
});

test('A10 · issues use input-wide 1-based line numbers, keep the first 20 and count all skips',async t=>{
  const ctx=await setup(t);
  const run=ctx.start(1);
  const chunks=[
    ndjson({t:'head',title:'우산을 말립니다'})+'bad\r\nbro',
    'ken\n'+ndjson({t:'notes',text:'위치를 짚습니다.'}),
    'x\n'.repeat(23),
    '{"t":"end"}'
  ];
  const args=['push','--slide','1','--run',run.id,'-'];
  const result=await ctx.cli([...args,'--json'],'',0,{stdin:Readable.from(chunks)});
  const data=JSON.parse(result.stdout.text);
  assert.equal(data.accepted,3);
  assert.equal(data.skipped,25);
  assert.deepEqual(data.issues,[2,3,...Array.from({length:18},(_,i)=>i+5)].map(line=>({line,reason:'not-json'})));
  assert.equal(result.stderr.text,'');
  assert.ok(ctx.posts.length>=4);
  const plain=await ctx.cli(args,'bad\n'+head('검은 우산'));
  assert.equal(plain.stdout.text,'accepted 3, skipped 1, runId '+run.id+'\n');
  assert.match(plain.stderr.text,/1번째 줄.*JSON 형식/);
  const combined=await ctx.cli(['push','--json','-'],'bad\n'+spec);
  assert.deepEqual(JSON.parse(combined.stdout.text).issues,[{line:1,reason:'not-json'}]);
});

test('A10 · push merges skipped and unused fields by input line across requests, accepting unused text',async t=>{
  const ctx=await setup(t);
  const run=ctx.start(3);
  const args=['push','--slide','3','--run',run.id,'-'];
  const first=ndjson({t:'head',title:'우산을 나눕니다',items:2});
  const one=ndjson({t:'chip',text:'말리기',desc:'그늘에 둡니다',extra:'보이지 않을 글',memo:'따로 둔 말'});
  const two=ndjson({t:'chip',text:'접기',extra:'두 번째 글'});
  const end=ndjson({t:'notes',text:'마른 우산부터 접습니다'},{t:'end'});
  const input=[first+'bad\r\n'+one,'bad\n'+two+'x\n'.repeat(24),end];
  const result=await ctx.cli([...args,'--json'],'',0,{stdin:Readable.from(input)});
  const data=JSON.parse(result.stdout.text);
  assert.equal(data.accepted,5);
  assert.equal(data.skipped,26);
  assert.equal(data.issues.length,20);
  assert.deepEqual(data.issues,[
    {line:2,reason:'not-json'},
    {line:3,reason:'unused-text',detail:'chip.extra'},
    {line:3,reason:'unused-text',detail:'chip.memo'},
    {line:4,reason:'not-json'},
    {line:5,reason:'unused-text',detail:'chip.extra'},
    ...Array.from({length:15},(_,i)=>({line:i+6,reason:'not-json'}))
  ]);
  assert.equal(result.stderr.text,'');
  assert.ok(ctx.posts.length>=4);
  const slide=run.deck().slides[2];
  assert.equal(slide.fallback,false);
  assert.equal(slide.items[0].desc,'그늘에 둡니다');
  assert.ok(slide.warnings.includes('unused-text:chip.extra'));
  const plain=await ctx.cli(args,first+one+two+end);
  assert.equal(plain.stdout.text,'accepted 5, skipped 0, runId '+run.id+'\n');
  assert.match(plain.stderr.text,/2번째 줄.*chip\.memo/);
  assert.match(plain.stderr.text,/3번째 줄.*chip\.extra/);
  assert.doesNotMatch(plain.stderr.text+result.stdout.text,/건너뛰|보이지 않을 글|따로 둔 말|두 번째 글/);
});

test('A10 · combined push reports node.desc once on each affected line',async t=>{
  const ctx=await setup(t);
  const input=spec.replace('"count":1','"count":2')+ndjson(
    {t:'slide',n:2,kind:'flow',title:'실을 고릅니다'},
    {t:'head',title:'실을 고릅니다',items:2},
    {t:'node',label:'색 고르기',desc:'빨강'},
    {t:'node',label:'굵기 고르기',desc:'굵은 실'},
    {t:'notes',text:'천 위에 실을 놓습니다'},{t:'end'});
  const result=await ctx.cli(['push','--json','-'],input);
  const {accepted,skipped,issues}=JSON.parse(result.stdout.text);
  assert.equal(accepted,11);
  assert.equal(skipped,0);
  assert.deepEqual(issues,[8,9].map(line=>({line,reason:'unused-text',detail:'node.desc'})));
});

test('A10 A11 · push and build aggregate omitted unused fields, once per command',async t=>{
  const ctx=await setup(t);
  for (const [slides,fields,parserOmitted] of [[1,10,0],[1,12,6],[7,10,10],[7,12,52]]) {
    // Each slide is a separate request. Three items per request, unique field names.
    const chunks=[spec.replace('"count":1','"count":'+(slides+1))];
    for(let n=2;n<=slides+1;n++) {
      const items=['재단','바느질','다림질'].map((label,i)=>({
        t:'node',label,...Object.fromEntries(Array.from({length:fields},(_,k)=>['extra'+i+'_'+k,'숨긴 값']))
      }));
      const title=n+'번 옷을 수선합니다';
      chunks.push(ndjson({t:'slide',kind:'flow',n,title},{t:'head',title,items:3},...items,
        {t:'notes',text:'옷감을 펼쳐 봅니다'},{t:'end'}));
    }
    for(const command of ['push','build']) {
      // Push also counts what its own 20 entries leave out.
      const omitted=command==='push'?3*slides*fields-20:parserOmitted;
      const posts=ctx.posts.length;
      const args=command==='push'?['push','-']:['build','-','--out',slides+'-'+fields+'.html'];
      const result=await ctx.cli([...args,'--json'],'',0,{stdin:Readable.from(chunks)});
      const data=JSON.parse(result.stdout.text);
      assert.equal(Object.hasOwn(data,'unusedOmitted'),omitted>0);
      if (omitted) assert.equal(data.unusedOmitted,omitted);
      const summaries=result.stderr.text.split('\n').filter(s=>s.includes('생략'));
      assert.equal(summaries.length,omitted?1:0);
      if (omitted) assert.match(summaries[0],new RegExp('\\b'+omitted+'건'));
      assert.doesNotMatch(result.stderr.text+result.stdout.text,/숨긴 값/);
      if(command==='push') {
        assert.ok(ctx.posts.length-posts>=chunks.length+2);
        assert.equal(data.skipped,0);
        assert.equal(data.accepted,5+7*slides);
        assert.equal(data.issues.length,20);
        assert.equal(result.stderr.text.trim(),summaries.join(''));
      } else {
        assert.deepEqual(data.skipped,[]);
        assert.equal(data.issues.filter(i=>i.code==='unused-text').length,3*slides*fields-omitted);
      }
    }
  }
  const run=ctx.start(3);
  const extras=Object.fromEntries(Array.from({length:11},(_,i)=>['field'+i,'값']));
  const input=ndjson({t:'head',title:'실을 고릅니다',items:1},{t:'chip',text:'색 고르기',...extras},
    {t:'notes',text:'실을 옷에 대 봅니다'},{t:'end'});
  const plain=await ctx.cli(['push','--slide','3','--run',run.id,'-'],input);
  assert.equal(plain.stdout.text,'accepted 4, skipped 0, runId '+run.id+'\n');
  assert.equal(plain.stderr.text.split('\n').filter(s=>s.includes('1건') && s.includes('생략')).length,1);
});

// A complete slide with one chip per entry of `fields`, each with that many unused fields.
const chips=fields=>ndjson({t:'head',title:'실을 고릅니다',items:3},...fields.map((count,i)=>({t:'chip',text:'색 고르기 '+i,
  ...Object.fromEntries(Array.from({length:count},(_,k)=>['extra'+i+'_'+k,'값']))})),
{t:'notes',text:'실을 옷에 대 봅니다'},{t:'end'});
const unusedIn=data=>data.issues.filter(i=>i.reason==='unused-text').length;

test('A10 · unused texts beyond the 20 issues are counted, in one request and over several',async t=>{
  const ctx=await setup(t);
  const run=ctx.start(3);
  const args=['push','--slide','3','--run',run.id,'-','--json'];
  const rows=chips([9,9,7]).trimEnd().split('\n');
  const bad='bad\n'.repeat(4);
  const cases=[
    ['one request',[rows.join('\n')+'\n'],20,5,0],
    ['one request per line',rows.map(row=>row+'\n'),20,5,0],
    ['skipped lines first',[bad+rows.join('\n')+'\n'],16,9,4],
    ['skipped lines in between, over several requests',[rows[0]+'\n',rows[1]+'\n'+bad,rows.slice(2).join('\n')+'\n'],16,9,4],
    ['skipped lines after a full list',[rows.join('\n')+'\n','bad\n'],20,5,1],
    ['parser limit and full list',[chips([12,12,3])],20,7,0]
  ];
  for(const [name,chunks,listed,omitted,skipped] of cases) {
    const result=await ctx.cli(args,'',0,{stdin:Readable.from(chunks)});
    const data=JSON.parse(result.stdout.text);
    assert.equal(data.accepted,6,name);
    assert.equal(data.skipped,skipped,name);
    assert.equal(data.issues.length,20,name);
    assert.equal(unusedIn(data),listed,name);
    assert.equal(data.unusedOmitted,omitted,name);
    assert.match(result.stderr.text,new RegExp('^[^\\n]*\\b'+omitted+'건[^\\n]*생략[^\\n]*\\n$'),name);
  }
});

test('A10 · exactly 20 unused texts leave unusedOmitted out',async t=>{
  const ctx=await setup(t);
  const run=ctx.start(3);
  const args=['push','--slide','3','--run',run.id,'-','--json'];
  for(const [fields,omitted] of [[[7,7,6],undefined],[[7,7,7],1]]) {
    const result=await ctx.cli(args,chips(fields));
    const data=JSON.parse(result.stdout.text);
    assert.equal(unusedIn(data),20);
    assert.equal(Object.hasOwn(data,'unusedOmitted'),omitted!==undefined);
    assert.equal(data.unusedOmitted,omitted);
    assert.equal(result.stderr.text==='',omitted===undefined);
  }
});

const entry={line:1,reason:'unused-text',detail:'chip.extra'};
const wrong=['1',-1,1.5,1e300,null];
const malformed={
  counts:[...[...wrong,undefined].map(accepted=>({accepted})),...wrong.map(unusedOmitted=>({unusedOmitted}))],
  lists:[...['x',{length:1},null].flatMap(value=>[{unused:value},{skipped:value}]),{skipped:undefined},
    {unused:[entry,3]},{unused:[null]},{skipped:[null]}],
  'line numbers':[...wrong,undefined].flatMap(line=>[{unused:[{...entry,line}]},{skipped:[{line,reason:'not-json'}]}])
};
for(const [name,parts] of Object.entries(malformed)) {
  test('A10 · push refuses a lines reply with malformed '+name+', without a retry',async t=>{
    const ctx=await setup(t);
    const run=ctx.start(1);
    const health=(await call(ctx.app.handler,'/api/health')).data();
    async function push(reply,code) {
      // As over HTTP: undefined properties disappear.
      const body=JSON.stringify(reply);
      let sent=0;
      const request=async opts=>opts.token ? (sent++,JSON.parse(body)) : health;
      const result=await ctx.cli(['push','--slide','1','--run',run.id,'-','--json'],head('우산을 폅니다'),code,{request});
      return {body,sent,stdout:result.stdout.text,stderr:result.stderr.text};
    }
    const good={accepted:1,skipped:[]};
    assert.equal((await push(good,0)).sent,2);
    for(const reply of [null,...parts.map(part=>({...good,...part}))]) {
      const {body,sent,stdout,stderr}=await push(reply,6);
      assert.equal(sent,1,body);
      assert.equal(stdout,'',body);
      assert.match(stderr,/요청이 거절되었습니다/,body);
    }
  });
}
