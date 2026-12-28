import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, readFile, readdir, stat, symlink, unlink, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { createDeckAssembler, parseDeckText } from '../../skills/ultra-ai-slide/lib/core/spec.mjs';
import { main, parserIssues } from '../../skills/ultra-ai-slide/lib/server/cli.mjs';
import { resolvePort, listen } from '../../skills/ultra-ai-slide/lib/server/listen.mjs';
import { writeState, removeState, readStates } from '../../skills/ultra-ai-slide/lib/server/state.mjs';
import { APP_ID, VERSION } from '../../skills/ultra-ai-slide/lib/core/constants.mjs';
import { io, temp, fakeServer, token, ndjson, spec, transport, until, call, child, outline, head } from './helpers.mjs';

const info = {app:APP_ID,version:VERSION,instanceId:'other',engine:'mock',run:null};
const lines = ctx => ctx.stdout.text.trim().split('\n').map(s=>JSON.parse(s));
async function state(env,dir) {
  await writeState({url:'http://127.0.0.1:4210/',port:4210,token,instanceId:'other',pid:process.pid,startedAt:1,dataDir:dir},env);
}
test('A11 · build stdin ignores all environment access, explains rejected lines, emits HTML and PPTX',async t=>{
  const dir=await temp(t);
  const ctx=io(dir,'bad line\n'+spec);
  ctx.env=new Proxy({}, { get(){ throw new Error('accessed environment'); } });
  const code=await main(['build','-','--out','제안.html','--pptx','발표.pptx','--no-steps','--transition','push','--theme','forest','--json'],ctx);
  assert.equal(code,0);
  assert.match(ctx.stderr.text,/1번째 줄/);
  const [result]=lines(ctx);
  assert.equal(result.slides,1);
  assert.equal(result.skipped.length,1);
  assert.ok((await readFile(result.html,'utf8')).includes('우산을 펼칩니다'));
  assert.equal((await readFile(result.pptx)).subarray(0,2).toString(),'PK');
  assert.deepEqual((await readdir(dir)).sort(),['발표.pptx','제안.html']);
});
test('A11 · real entry via a symlink from another directory, unusable HOME, PATH and state',async t=>{
  const dir=await temp(t);
  const sub=join(dir,'readonly');
  const input=join(dir,'입력.ndjson');
  await writeFile(input,spec);
  await mkdir(sub);
  await symlink(resolve('skills/ultra-ai-slide'),join(sub,'linked'));
  await chmod(sub,0o555);
  const args=process.execArgv.includes('--import') ? ['--import',resolve('tests/server/stubs/register.mjs')] : [];
  const result=spawnSync(process.execPath,[...args,'readonly/linked/scripts/ultra-ai-slide.mjs','build','입력.ndjson','--out','완료.html'],
    {cwd:dir,env:{PATH:input,HOME:input,UAS_STATE_DIR:input,UAS_DATA_DIR:input}, encoding:'utf8'});
  await chmod(sub,0o700);
  assert.equal(result.status,0);
  assert.ok((await readFile(join(dir,'완료.html'),'utf8')).includes('우산을 펼칩니다'));
});
test('A11 · all exit codes 0..9, denied client calls and listen',async t=>{
  const dir=await temp(t);
  const cases=[
    [0,['--version']], [0,['--help']], [1,['serve','--engine','mock'],{createServer:fakeServer('EIO')}],
    [2,['build','-']], [2,['serve','--port','0']], [2,['serve','--engine','mock','--data-dir',join(dir,'.agents')]],
    [3,['serve','--engine','claude','--strict-engine']], [3,['doctor','--engine','claude']],
    [4,['serve','--engine','host'],{createServer:fakeServer('EPERM')}],
    [4,['serve','--engine','mock'],{createServer:fakeServer('EACCES')}],
    [4,['doctor','--engine','mock'],{createServer:fakeServer('EACCES')}],
    [5,['build','-','--out','bad.html']], [6,['stop']],
    [7,['build','-','--out','missing/out.html'],{},spec],
    [7,['serve','--engine','mock','--once','--topic','우산','--out','missing/out.html']],
    [9,['serve','--engine','host'],{createServer:fakeServer('EADDRINUSE')}]
  ];
  for(const [expected,args,overrides,stdin] of cases){
    const ctx=Object.assign(io(dir,stdin),overrides);
    assert.equal(await main(args,ctx),expected,args.join(' '));
    if(expected===4) assert.match(ctx.stderr.text+ctx.stdout.text,/승인.*build/);
  }
  await state(io(dir).env,dir);
  for(const code of ['EPERM','EACCES']) {
    for (const args of [['stop'],['push','--finish'],['serve','--engine','mock']]) {
      const ctx=io(dir);
      ctx.createServer=fakeServer('EADDRINUSE');
      ctx.request=async()=>{ throw Object.assign(new Error(),{code}); };
      assert.equal(await main(args,ctx),4);
      assert.match(ctx.stderr.text,/승인.*build/);
    }
  }
  const folder=join(dir,'.claude');
  await mkdir(folder);
  await writeFile(join(folder,'launch.json'),'// comment\n{}');
  assert.equal(await main(['launch-config','--project',dir],io(dir)),8);
});
test('A12 · launch-config created, merged, idempotent, print, comment, invalid array and link',async t=>{
  const dir=await temp(t);
  const path=join(dir,'.claude/launch.json');
  const args=['launch-config','--project',dir,'--engine','mock','--json'];
  const running=await stat(process.execPath);
  let expectedNode=process.execPath;
  for(const entry of ['/opt/homebrew/bin/node','/usr/local/bin/node']) {
    const file=await stat(entry).catch(()=>null);
    if(file && file.dev===running.dev && file.ino===running.ino) {
      expectedNode=entry;
      break;
    }
  }
  t.diagnostic('PATH가 비었을 때 선택한 Node 경로 '+expectedNode);
  const run=async (expected,extra=[])=>{
    const ctx=io(dir);
    assert.equal(await main([...args,...extra],ctx),expected==='manual' ? 8 : 0);
    const [data]=lines(ctx);
    assert.equal(data.status,expected);
    const [config]=JSON.parse(data.snippet).configurations;
    assert.equal(config.runtimeExecutable,expectedNode);
    assert.equal(config.port,4210);
    assert.deepEqual(config.runtimeArgs.slice(1),['serve','--fresh','--engine','mock']);
  };
  await run('printed',['--print']);
  assert.deepEqual(await readdir(dir),[]);
  await run('created');
  await run('unchanged');
  const original={first:3,configurations:[{name:'before'},{name:APP_ID,other:true,port:1},{name:'after'}],end:1};
  await writeFile(path,JSON.stringify(original));
  await run('merged');
  const saved=await readFile(path,'utf8');
  const updated=JSON.parse(saved);
  assert.deepEqual(Object.keys(updated),Object.keys(original));
  assert.equal(updated.configurations[1].other,true);
  assert.deepEqual(updated.configurations.map(c=>c.name),['before',APP_ID,'after']);
  await run('unchanged');
  assert.equal(await readFile(path,'utf8'),saved);
  for (const text of ['// hello\n{}','{"configurations":true}']) {
    await writeFile(path,text);
    await run('manual');
    assert.equal(await readFile(path,'utf8'),text);
  }
  const project=await temp(t);
  await mkdir(join(project,'.claude'));
  await symlink(path,join(project,'.claude/launch.json'));
  args[2]=project;
  await run('manual');
  assert.equal(await readFile(path,'utf8'),'{"configurations":true}');
});
test('A11 · port order, loopback only, 21 attempts, mismatches advance the port',async()=>{
  assert.deepEqual(resolvePort({flag:'8100',env:'8101'}),{port:8100,source:'flag'});
  assert.deepEqual(resolvePort({env:'8101'}),{port:8101,source:'env'});
  assert.equal(resolvePort({}).port,4210);
  assert.throws(()=>resolvePort({flag:'65536'}));
  const hosts=[];
  const opts={port:4210,allowReuse:true,handler(){},probe:async()=>null,
    createServer:fakeServer('EADDRINUSE',(_,port,host)=>hosts.push([port,host]))};
  await assert.rejects(listen(opts),{code:'no-free-port'});
  assert.equal(hosts.length,21);
  assert.ok(hosts.every(([p,h],i)=>p===4210+i && h==='127.0.0.1'));
  assert.equal((await listen({...opts,createServer:fakeServer(p=>p===4210?'EADDRINUSE':null)})).port,4211);
});
test('A11 · reuse reports the real deckDir, ignores --out, starts topic, waits only when supervised', async t=>{
  const dir=await temp(t);
  await state(io(dir).env,dir);
  for (const supervised of [false,true]) {
    const ctx=io(dir);
    let posted=0,waits=0;
    if (supervised) ctx.env.PORT='4210';
    ctx.sleep=async()=>{waits++;};
    ctx.createServer=fakeServer('EADDRINUSE');
    ctx.request=async req=>{
      if(req.path==='/api/health') return waits ? null : info;
      assert.ok(req.token===token);
      assert.equal(req.path,'/api/runs');
      assert.equal(JSON.parse(req.body).topic,'공용 우산');
      posted++;
      return {runId:'new'};
    };
    assert.equal(await main(['serve','--engine','mock','--out','out.html','--topic','공용 우산','--json'],ctx),0);
    assert.equal(posted,1);
    assert.equal(waits,Number(supervised));
    assert.deepEqual(lines(ctx),[{event:'ready',url:'http://127.0.0.1:4210/',port:4210,engine:'mock',reused:true,
      notice:null,topic:'공용 우산',out:null,deckDir:dir,runId:'new'}]);
  }
});
test('A11 · mismatch never sends token, explicit URL still checks health, wrong engine is not reused',async t=>{
  const dir=await temp(t);
  const ctx=io(dir);
  await state(ctx.env,dir);
  let posts=0;
  ctx.env.UAS_TOKEN=token;
  ctx.request=async req=>{
    if(req.token) { posts++; return {}; }
    return {...info,instanceId:'different',engine:'host'};
  };
  for(const args of [['stop'],['push','--finish'],['stop','--url','http://127.0.0.1:4210/']]) {
    assert.equal(await main(args,ctx),6);
  }
  assert.equal(posts,0);
  assert.equal(await main(['stop','--url','http://example.test:4210/'],ctx),2);
  await removeState('other',ctx.env);
  assert.equal(await main(['stop','--url','http://localhost:4210/'],ctx),0);
  assert.equal(posts,1);
  ctx.stdout.text='';
  ctx.createServer=fakeServer(p=>p===4210?'EADDRINUSE':null);
  assert.equal(await main(['serve','--engine','mock','--once','--topic','우산','--json'],ctx),0);
  assert.equal(lines(ctx)[0].port,4211);
});
test('A10 · automatic and explicit host ready never start a topic, clean fallback and safe output',async t=>{
  for(const requested of ['host','claude']) {
    const dir=await temp(t);
    const ctx=io(dir);
    ctx.env.UAS_TOKEN=token;
    ctx.env.UAS_CLAUDE_BIN=process.execPath;
    const account=String(Math.random()).slice(2)+'@test.invalid';
    ctx.spawn=()=>{
      const proc=child();
      setImmediate(()=>{proc.chunks(JSON.stringify({loggedIn:false,email:account})+'\n');proc.end(1);});
      return proc;
    };
    let handler;
    ctx.createServer=fakeServer(null,h=>{handler=h;});
    const service=main(['serve','--topic','공용 우산','--engine',requested,'--json'],ctx);
    await until(()=>ctx.stdout.text);
    const ready=lines(ctx)[0];
    assert.equal(ready.engine,'host');
    assert.equal(ready.topic,'공용 우산');
    assert.equal(ready.notice?.code,requested==='host'?undefined:'not-logged-in');
    const sse=await call(handler,'/api/events');
    assert.equal(sse.events()[0].data.run,null);
    assert.deepEqual(sse.events()[0].data.notice,ready.notice);
    const outputs=[];
    const send=async(args,body='',code=0)=>{
      const other=io(dir,body);
      other.request=transport(handler);
      assert.equal(await main(args,other),code,args.join(' '));
      outputs.push(other.stdout.text,other.stderr.text);
    };
    await send(['push','--finish'],'',6);
    await send(['push','--outline','--count','1','-'],outline(1));
    await send(['push','--outline','-'],outline(1),6);
    await send(['push','-'],spec,6);
    await send(['push','--slide','1','-'],head('수정했습니다'));
    await send(['push','-'],spec);
    await send(['push','--outline','-'],outline(1));
    await send(['push','--finish']);
    assert.equal(sse.events().filter(e=>e.type==='run.start').length,3);
    assert.equal(sse.events().filter(e=>e.type==='run.done').length,3);
    const health=await call(handler,'/api/health');
    const base='/api/runs/'+health.data().run.id+'/';
    outputs.push(health.text(),(await call(handler,base+'spec.ndjson')).text(),
      (await call(handler,base+'deck.html')).text(),(await call(handler,base+'deck.pptx')).text());
    await send(['stop']);
    assert.equal(await service,0);
    outputs.push(ctx.stdout.text,ctx.stderr.text,sse.text());
    const all=outputs.join('');
    assert.ok(!all.includes(account) && !all.includes(token));
  }
});
test('A10 · client waits for run then missing outline at 500 ms intervals with one writer',async t=>{
  const dir=await temp(t);
  const ctx=io(dir,head('새 우산'));
  await state(ctx.env,dir);
  let clock=0;
  const writers=new Set();
  ctx.now=()=>clock;
  ctx.sleep=async ms=>{assert.equal(ms,500);clock+=ms;};
  ctx.request=async req=>{
    if(!req.token) return {...info,engine:'host',run:clock ? {id:'next'}:null};
    writers.add(req.writer);
    if(clock<1000) throw Object.assign(new Error(),{code:'no-outline'});
    return {accepted:req.body ? 3:0,skipped:[]};
  };
  assert.equal(await main(['push','--slide','1','--wait','2','-'],ctx),0);
  assert.equal(clock,1000);
  assert.equal(writers.size,1);
  assert.equal(ctx.stdout.text.trim(),'accepted 3, skipped 0, runId next');
});

test('A11 · build surfaces parser cuts, late art and deck duplicates separately from scene issues',async t=>{
  const dir=await temp(t);
  const title='우산을 펼칩니다';
  const input=spec.replace('"count":1','"count":2') + [
    {t:'slide',n:2,kind:'closing',title:'실천합니다'},{t:'head',title,items:1},
    // Overflow even a full-width single chip so the parser actually emits a cut.
    {t:'chip',text:'남은 색실을 바구니에 종류별로 나누어 담습니다 '.repeat(6),icon:'eye'},
    {t:'notes',text:'작은 바구니부터 채웁니다.'},{t:'art',name:'desk',icon:'eye'},{t:'end'}
  ].map(row=>JSON.stringify(row)).join('\n');
  const ctx=io(dir,input);
  assert.equal(await main(['build','-','--out','result.html','--json'],ctx),0);
  const issues=lines(ctx)[0].issues.filter(i=>i.id===null);
  assert.ok(issues.some(i=>i.n===2 && i.code==='truncated' && i.detail==='chip.text'));
  assert.ok(issues.some(i=>i.n===2 && i.code==='duplicate-title' && i.detail));
  // File input can use an out-of-order picture. A live stream has already
  // chosen its picture, so exercise the CLI's warning mapper on that deck.
  assert.equal(parseDeckText(input).deck.slides[1].art.name,'desk');
  assert.ok(!issues.some(i=>i.code==='late-art'));
  const live=createDeckAssembler();
  for(const line of input.trim().split('\n')) live.push(line,{source:'combined'});
  const messages=[];
  const late=parserIssues(live.deck(),s=>messages.push(s)).filter(i=>i.code==='late-art');
  assert.equal(late.length,1);
  assert.equal(late[0].n,2);
  assert.match(late[0].detail,/head 바로 다음 줄/);
  assert.equal(late[0].id,null);
  assert.ok(messages.some(s=>s.includes(late[0].detail)));
  assert.match(ctx.stderr.text,/chip\.text/);
});

test('A12 · launch-config keeps the PATH symlink with --fresh, empty PORT is not supervision',async t=>{
  const dir=await temp(t);
  const ctx=io(dir);
  const node=join(dir,'node');
  await symlink(process.execPath,node);
  ctx.env.PATH=dir;
  assert.equal(await main(['launch-config','--project',dir,'--json'],ctx),0);
  const [entry]=JSON.parse(await readFile(join(dir,'.claude/launch.json'),'utf8')).configurations;
  assert.equal(entry.runtimeExecutable,node);
  assert.deepEqual(entry.runtimeArgs.slice(-2),['serve','--fresh']);
  assert.deepEqual(resolvePort({env:''}),{port:4210,source:'default'});
  assert.throws(()=>resolvePort({flag:'',env:'4210'}));
  ctx.env.PORT='';
  ctx.createServer=fakeServer('EADDRINUSE');
  ctx.request=async()=>info;
  ctx.sleep=async()=>{throw new Error('unexpected wait');};
  assert.equal(await main(['serve','--engine','mock'],ctx),0);
});

test('A8 A12 · page and both hellos while logging in, fallback, SIGHUP and state cleanup',async t=>{
  for(const loggedIn of [true,false]) {
    const dir=await temp(t);
    const ctx=io(dir);
    const procs=[];
    ctx.env.UAS_CLAUDE_BIN=process.execPath;
    ctx.env.UAS_TOKEN=token;
    let handler;
    ctx.createServer=fakeServer(null,h=>{handler=h;});
    ctx.spawn=()=>{
      assert.ok(handler);
      const proc=child();
      procs.push(proc);
      return proc;
    };
    const service=main(['serve','--engine','claude','--json'],ctx);
    await until(()=>procs.length);
    const page=await call(handler,'/');
    assert.equal(page.status,200);
    assert.ok(page.text().length>0);
    const streams=await Promise.all([call(handler,'/api/events'),call(handler,'/api/events')]);
    const health=async()=>(await call(handler,'/api/health')).data();
    assert.equal((await health()).starting,true);
    assert.equal((await readStates(ctx.env)).length,1);
    const blocked=await call(handler,'/api/runs',{method:'POST',headers:{'x-uas-token':token},body:'{"topic":"공방"}'});
    assert.equal(blocked.status,409);
    assert.equal(blocked.data().error.code,'starting');
    assert.equal(ctx.stdout.text,'');
    procs[0].chunks(JSON.stringify({loggedIn})+'\n');
    procs[0].end(loggedIn?0:1);
    await until(()=>ctx.stdout.text);
    const [ready]=lines(ctx);
    assert.equal(ready.engine,loggedIn?'claude':'host');
    assert.equal((await health()).starting,false);
    for(const stream of streams) {
      const events=stream.events();
      assert.deepEqual(events.map(e=>e.type),['hello','hello']);
      assert.deepEqual(events.map(e=>e.data.starting),[true,false]);
      assert.deepEqual(events.map(e=>e.data.engine),['claude',ready.engine]);
      assert.deepEqual(events[1].data.notice,ready.notice);
      assert.equal(events[1].data.run,null);
    }
    if(loggedIn) await until(()=>procs.length===2);
    const previous=process.exitCode;
    process.emit('SIGHUP');
    assert.equal(await service,0);
    process.exitCode=previous;
    assert.deepEqual(await readStates(ctx.env),[]);
    assert.ok(procs.every(p=>p.stopped));
    assert.ok(streams.every(s=>s.ended));
  }
});

test('A11 · waiting for startup shares the client deadline, with 15 seconds for a second serve',async t=>{
  const dir=await temp(t);
  await state(io(dir).env,dir);
  for(const [command,deadline] of [['serve',15000],['push',1000],['fetch',1000],['stop',30000]]) {
    for(const succeeds of [true,false]) {
      const commands={
        serve:['serve','--engine','host','--json'],
        push:['push','--finish','--wait','1'],
        fetch:['fetch','--run','first','--wait','1','--out','sample.html'],
        stop:['stop']
      };
      const ctx=io(dir);
      let time=0;
      let sent=0;
      ctx.now=()=>time;
      ctx.sleep=async ms=>{time+=ms;};
      ctx.createServer=fakeServer('EADDRINUSE');
      ctx.request=async req=>{
        if(req.path==='/api/health') return {...info,engine:'host',starting:!succeeds||time<500,run:{id:'first',status:'done'}};
        assert.ok(time>=500);
        sent++;
        if(command==='fetch') return {headers:{'x-uas-run':'first','x-uas-revision':'4','x-uas-slides':'3'},bytes:Buffer.from('발표')};
        return {};
      };
      const args=[...commands[command]];
      if(command==='fetch'&&!succeeds) args[args.length-1]='timeout.html';
      assert.equal(await main(args,ctx),succeeds?0:6,command);
      assert.equal(time,succeeds?500:deadline);
      assert.equal(sent,Number(succeeds && command!=='serve'));
      if(!succeeds) assert.match(ctx.stderr.text,/준비/);
      if(succeeds && command==='serve') assert.equal(lines(ctx)[0].reused,true);
    }
  }
});

test('A13 · stop and SIGTERM drain writes and SSE before releasing lingering connections', {timeout:3000}, async t=>{
  for(const cause of ['stop','SIGTERM']) {
    const dir=await temp(t);
    const ctx=io(dir);
    ctx.env.UAS_TOKEN=token;
    let handler;
    const order=[];
    ctx.createServer=h=>{
      handler=h;
      const server=fakeServer()(h);
      // Model a persistent preview socket that prevents close from completing.
      let release;
      server.close=cb=>{order.push('close'); release=cb;};
      server.closeAllConnections=()=>{
        order.push('connections');
        release();
      };
      return server;
    };
    const write=ctx.stdout.write.bind(ctx.stdout);
    ctx.stdout.write=line=>{
      write(line);
      if(JSON.parse(line).event==='done') order.push('saved');
    };
    const service=main(['serve','--engine','host','--json','--out','last.html'],ctx);
    await until(()=>ctx.stdout.text);
    const stream=await call(handler,'/api/events');
    stream.once('finish',()=>order.push('events'));
    const send=transport(handler);
    const {runId}=await send({path:'/api/runs',token,body:JSON.stringify({topic:'우산',count:1})});
    await send({path:'/api/runs/'+runId+'/lines?source=combined&final=1',token,writer:'last',body:spec});
    assert.ok(!stream.ended && !order.includes('saved'));
    if(cause==='stop') await send({path:'/api/shutdown',token});
    else process.emit(cause);
    assert.equal(await service,0);
    assert.equal(stream.events().at(-1).type,'run.done');
    assert.equal(order.at(-1),'connections');
    assert.deepEqual(order.slice(0,-1).sort(),['close','events','saved']);
    const [ready,done]=lines(ctx);
    assert.equal(done.runId,runId);
    const [folder]=await readdir(ready.deckDir);
    for(const file of ['deck.ndjson','deck.html']) {
      assert.ok((await readFile(join(ready.deckDir,folder,file),'utf8')).includes('우산을 펼칩니다'));
    }
    assert.ok((await readFile(join(dir,'last.html'),'utf8')).includes('우산을 펼칩니다'));
    assert.deepEqual(await readStates(ctx.env),[]);
  }
});

test('A8 A13 · the default C and selected variants use the warm systems and a limit gives a working quoted resume command',async t=>{
  for(const [variant,custom] of [['b',false],['b',true],['c',true],[undefined,false]]) {
    const dir=await temp(t);
    const ctx=io(dir);
    const dest="회의 자료/O'Brien $월";
    delete ctx.env.UAS_DATA_DIR;
    if (variant) ctx.env.UAS_PROMPT_VARIANT=variant;
    ctx.env.UAS_CLAUDE_BIN=process.execPath;
    const systems=[],calls=[];
    ctx.spawn=(file,args)=>{
      const proc=child();
      if(args[0]==='auth') setImmediate(()=>{proc.chunks('{"loggedIn":true}\n');proc.end();});
      else {
        const system=args[args.indexOf('--system-prompt')+1];
        systems.push(system);
        proc.stdin.on('data',chunk=>{
          const prompt=JSON.parse(chunk).message.content;
          calls.push({system,prompt});
          const text=calls.length===1 ? outline(3)
            .replace('"count":3','"count":3,"shared":"4월 3일"')
            .replace('"n":1','"n":1,"point":"젖은 우산을 펼칩니다"') : head('첫 장을 저장합니다');
          const row=calls.length<3 ? {type:'result',result:text}
            : {type:'rate_limit_event',rate_limit_info:{status:'rejected'}};
          setImmediate(()=>proc.chunks(JSON.stringify(row)+'\n'));
        });
      }
      return proc;
    };
    const args=['serve','--engine','claude','--once','--topic','4월 3일 공방','--count','3','--concurrency','1','--json'];
    if(custom) args.push('--data-dir',dest);
    assert.equal(await main(args,ctx),1);
    assert.equal(calls.length,3);
    // Temporary worker directories can finish in any order. Check both warm systems by value.
    assert.notEqual(calls[0].system,calls[1].system);
    assert.equal(calls[1].system,calls[2].system);
    assert.equal(systems.filter(s=>s===calls[0].system).length,2);
    assert.equal(systems.filter(s=>s===calls[1].system).length,2);
    assert.ok(systems.every(system=>system.includes('shared')));
    if(variant==='b') assert.match(calls[1].prompt,/"point":"젖은 우산을 펼칩니다","shared":"4월 3일"/);
    else {
      assert.match(calls[0].system,/수치나 가정이 있는 장만 brief/);
      assert.match(calls[1].prompt,/"brief":"젖은 우산을 펼칩니다","shared":"4월 3일"/);
    }
    const [{runId,deckDir}]=lines(ctx);
    const cmd='serve --engine host --run '+runId;
    if(custom) {
      assert.equal(deckDir,join(dir,dest));
      assert.ok(ctx.stderr.text.includes(cmd+" --data-dir '"+dir+"/회의 자료/O'\\''Brien $월'"));
    } else {
      assert.ok(ctx.stderr.text.includes(cmd));
      assert.doesNotMatch(ctx.stderr.text,/--data-dir/);
    }
    const next=io(dir);
    delete next.env.UAS_DATA_DIR;
    const resume=['serve','--engine','host','--run',runId,'--once','--json'];
    if(custom) resume.push('--data-dir',deckDir);
    assert.equal(await main(resume,next),0);
    assert.equal(lines(next)[0].runId,runId);
  }
});

test('A11 · build lists unused fields once per slide and retains a closing description',async t=>{
  const dir=await temp(t);
  const input=spec.replace('"count":1','"count":2')+ndjson(
    {t:'slide',n:2,kind:'closing',title:'마른 천을 보관합니다'},
    {t:'head',title:'마른 천을 보관합니다',items:2},
    {t:'chip',text:'서랍 열기',desc:'마른 천만 넣습니다',extra:'숨긴 문구',memo:'다른 문구'},
    {t:'chip',text:'본 접기',extra:'같은 필드'},
    {t:'notes',text:'천을 펼쳐 보십시오'},{t:'end'});
  const parsed=parseDeckText(input);
  assert.equal(parsed.deck.slides[1].items[0].desc,'마른 천만 넣습니다');
  assert.deepEqual(parsed.unused.map(i=>[i.line,i.detail]),[[8,'chip.extra'],[8,'chip.memo'],[9,'chip.extra']]);
  const ctx=io(dir,input);
  assert.equal(await main(['build','-','--out','result.html','--json'],ctx),0);
  const [result]=lines(ctx);
  assert.deepEqual(result.skipped,[]);
  assert.deepEqual(result.fallbacks,[]);
  assert.deepEqual(result.issues.filter(i=>i.code==='unused-text'),['chip.extra','chip.memo'].map(detail=>(
    {n:2,code:'unused-text',id:null,detail}
  )));
  assert.match(ctx.stderr.text,/8번째 줄.*chip\.memo/);
  assert.match(ctx.stderr.text,/9번째 줄.*chip\.extra/);
  assert.doesNotMatch(ctx.stderr.text+ctx.stdout.text,/건너뛰|숨긴 문구|다른 문구|같은 필드/);
});

test('A11 · doctor requires all three licenses used by build',async t=>{
  const dir=await temp(t);
  const skillRoot=join(dir,'skill');
  const licenses=['LICENSE','vendor/pretendard/LICENSE.txt','vendor/lucide/LICENSE.txt'];
  for(const name of [...licenses,'SKILL.md','scripts/ultra-ai-slide.mjs','ui/index.html','ui/app.mjs','ui/styles.css',
    'lib/core/layout.mjs','lib/core/spec.mjs','lib/core/render.mjs','lib/core/themes.mjs',
    'lib/deck/build-html.mjs','lib/deck/build-pptx.mjs','lib/deck/player.css','lib/deck/player.client.js',
    'vendor/pretendard/PretendardVariable.woff2','vendor/pretendard/metrics.mjs',
    'vendor/lucide/icons.mjs','vendor/pptxgenjs/pptxgen.mjs']) {
    const path=join(skillRoot,name);
    await mkdir(dirname(path),{recursive:true});
    await writeFile(path,'test');
  }
  async function check(missing) {
    const ctx={...io(dir),skillRoot};
    assert.equal(await main(['doctor','--engine','host','--json'],ctx),missing?1:0);
    const files=lines(ctx)[0].checks.find(c=>c.name==='files');
    assert.equal(files.status,missing?'fail':'ok');
    if(missing) assert.ok(files.message.startsWith(missing+' '),files.message);
  }
  await check();
  for(const name of licenses) {
    const path=join(skillRoot,name);
    await unlink(path);
    await check(name);
    await writeFile(path,'test');
  }
  await check();
});
