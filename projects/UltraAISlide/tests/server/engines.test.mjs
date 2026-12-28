import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { mkdir, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { createEngine, resolveEngineName } from '../../skills/ultra-ai-slide/lib/server/engines/index.mjs';
import { locateBinary } from '../../skills/ultra-ai-slide/lib/server/engines/locate.mjs';
import { runDoctor } from '../../skills/ultra-ai-slide/lib/server/doctor.mjs';
import { createRun } from '../../skills/ultra-ai-slide/lib/server/orchestrator.mjs';
import { buildSlidePrompt, buildOutlinePrompt } from '../../skills/ultra-ai-slide/lib/server/prompts.mjs';
import { child, temp, io, until, ndjson, token, outline, head } from './helpers.mjs';

const input = (signal=new AbortController().signal) => ({signal,system:'공통',prompt:'답하십시오.',onText(){}});
test('Lookup · explicit path, PATH, numeric app versions, desktop and engine order',async t=>{
  const dir=await temp(t);
  const base=join(dir,'Library/Application Support/Claude/claude-code');
  for(const version of ['2.1.9','2.1.10']) {
    const mac=join(base,version,'candidate/claude.app/Contents/MacOS');
    await mkdir(mac,{recursive:true});
    await symlink(process.execPath,join(mac,'claude'));
  }
  const env={HOME:dir,PATH:''};
  const found=await locateBinary('claude',{env});
  assert.equal(found.source,'app');
  assert.ok(found.path.includes('2.1.10'));
  await symlink(process.execPath,join(dir,'claude'));
  env.PATH=dir;
  assert.equal((await locateBinary('claude',{env})).source,'path');
  env.UAS_CLAUDE_BIN=process.execPath;
  assert.equal((await locateBinary('claude',{env})).source,'env');
  for(const [additional,value] of [[{UAS_ENGINE_ORDER:'mock,claude'},'claude'],[{CODEX_THREAD_ID:'id'},'codex'],
    [{CLAUDECODE:'1'},'claude'],[{UAS_ENGINE:'host',CLAUDECODE:'1'},'host']]) {
    assert.equal(await resolveEngineName('auto',{env:{...env,...additional}}),value);
  }
  await assert.rejects(createEngine('host',{env}).generate(input()),{code:'unsupported'});
});
test('Claude · isolated cwd, auth preflight, Korean split across bytes, unknown events, clean exit',async t=>{
  const dir=await temp(t);
  const calls=[];
  const env={HOME:dir,UAS_CLAUDE_BIN:process.execPath,UAS_CLAUDE_MODEL:'chosen',CLAUDECODE:'1',
    CLAUDE_CODE_CHILD_SESSION:'1',UAS_TOKEN:token};
  const engine=createEngine('claude',{env,spawn(file,args,opts){
    const proc=child();
    calls.push({file,args,opts,empty:!readdirSync(opts.cwd).length,proc});
    setImmediate(()=>{
      if (args[0]==='auth') proc.chunks('{\n  "loggedIn": true,\n  "email": "private@test.invalid"\n}\n');
      else proc.chunks('broken\n'+ndjson({type:'unknown'},
        ...['비가',' 옵니다.'].map(text=>({type:'stream_event',event:{delta:{text}}})),
        {type:'result',result:'비가 옵니다.'}));
      proc.end();
    });
    return proc;
  }});
  await engine.start();
  const seen=[];
  const result=await engine.generate({...input(),onText:s=>seen.push(s)});
  assert.deepEqual(seen,['비가',' 옵니다.']);
  assert.equal(result.text,'비가 옵니다.');
  await engine.stop();
  await engine.stop();
  assert.deepEqual(calls[0].args,['auth','status','--json']);
  assert.deepEqual(calls[1].args,['-p','--model','chosen','--effort','low','--safe-mode','--tools','',
    '--strict-mcp-config','--no-session-persistence','--system-prompt','공통','--input-format','stream-json','--output-format','stream-json',
    '--include-partial-messages','--verbose']);
  assert.deepEqual(JSON.parse(calls[1].proc.stdin.read().toString()),{type:'user',message:{role:'user',content:'답하십시오.'}});
  assert.notEqual(calls[0].opts.cwd,calls[1].opts.cwd);
  for(const {opts,empty,proc} of calls) {
    assert.ok(empty && proc.stopped);
    assert.equal(opts.shell,false);
    assert.ok(!('UAS_TOKEN' in opts.env) && !('CLAUDECODE' in opts.env) && !('CLAUDE_CODE_CHILD_SESSION' in opts.env));
    assert.throws(()=>readdirSync(opts.cwd),{code:'ENOENT'});
  }
});
test('Claude · legacy auth, generation login failure, abort and missing binary',async t=>{
  const dir=await temp(t);
  await assert.rejects(createEngine('claude',{env:{HOME:dir,PATH:''}}).start(),{code:'not-found'});
  let active;
  let ordinal=0;
  const engine=createEngine('claude',{env:{UAS_CLAUDE_BIN:process.execPath},spawn(){
    const proc=child();
    const index=ordinal++;
    setImmediate(()=>{
      if(index===0) proc.stderr.write('unknown command auth');
      if(index===1) proc.chunks('Not logged in\n');
      if(index<2) proc.end(1);
      else active=proc;
    });
    return proc;
  }});
  await engine.start();
  await assert.rejects(engine.generate(input()),{code:'not-logged-in'});
  const ctrl=new AbortController();
  const pending=engine.generate(input(ctrl.signal));
  await until(()=>active);
  ctrl.abort();
  await assert.rejects(pending,{name:'AbortError'});
  await engine.stop();
  assert.ok(active.stopped);
});

function protocol(env={},modes={}) {
  const requests=[];
  const procs=[];
  let count=0;
  const context={
    env:{UAS_CODEX_BIN:process.execPath,...env},
    spawn(file,args,opts){
      const proc=child();
      procs.push({proc,file,args,opts});
      function send(...rows) { proc.chunks(ndjson(...rows)); }
      proc.stdin.on('data',chunk=>{
        const msg=JSON.parse(chunk.toString());
        requests.push(msg);
        const {id,method,params}=msg;
        if(!method || method==='initialized') return;
        const reply=result=>send({id,result});
        if(method==='initialize') {
          if(modes.reject && args.includes(modes.reject)) {
            proc.stderr.write('unexpected argument '+modes.reject);
            proc.end(2);
            return;
          }
          send({method:'unrelated'}, {id:'server',method:'unsupported/request',params:{}});
          reply({});
        } else if(method==='config/read') {
          if(modes.silentConfig) return;
          if(modes.noConfig) return send({id,error:{code:-32601,message:'unknown method'}});
          reply({config:{mcp_servers:modes.servers,other:'private setting'},origins:{}});
        } else if(method==='account/read') reply({requiresOpenaiAuth:true, account:modes.loggedOut?null:{}});
        else if(method==='model/list') {
          if(modes.noModel) send({id,error:{message:'unknown method'}});
          else if(params.cursor) reply({data:[{id:'gpt-6-luna'}]});
          else reply({data:[{model:'gpt-6.2-sol'}],nextCursor:'next'});
        } else if(method==='thread/start') {
          if(params.config && modes.rejectConfig) return send({id,error:modes.rejectConfig});
          reply({thread:{id:'t'+(++count)}});
        }
        else if(method==='turn/start') {
          if(modes.rpcError) return send({id,error:modes.rpcError});
          const threadId=params.threadId;
          const turnId=threadId+'-turn';
          reply({turn:{id:turnId}});
          for(const method of modes.approvals ?? []) {
            send({id:method,method,params:{threadId,turnId,name:'example'}});
          }
          if(modes.hang) return;
          setImmediate(()=>{
            const route={threadId,turnId,itemId:'item'};
            const delta=text=>({method:'item/agentMessage/delta',params:{...route,delta:text}});
            if(modes.error) return send({method:'turn/completed',params:{threadId,turn:{id:turnId,status:'failed',error:modes.error}}});
            if(modes.deck) {
              const text=params.input[0].text.includes('장 목차를') ? outline(3) : head('실을 감습니다');
              return send(delta(text),{method:'turn/completed',params:{threadId,turn:{id:turnId,status:'completed'}}});
            }
            send(delta('우산 '),delta(threadId),{method:'item/completed',params:{
              ...route,item:{type:'agentMessage',id:'item',text:'우산 '+threadId}
            }},{method:'turn/completed',params:{threadId,turn:{id:turnId,status:'completed'}}});
          });
        } else if(method==='turn/interrupt') reply({});
      });
      return proc;
    }
  };
  const engine=createEngine('codex',context);
  const of=method=>requests.filter(r=>r.method===method);
  return {engine,requests,procs,of,context};
}
test('Codex · one process, warm threads, catalog paging, interleaved deltas and server requests',async()=>{
  const {engine,requests,procs,of}=protocol({UAS_CODEX_ARGS:'["--listen","stdio://"]'});
  await engine.start({warm:[{system:'공통',count:10}]});
  assert.equal(procs.length,1);
  assert.equal(procs[0].opts.shell,false);
  assert.deepEqual(procs[0].args,['app-server','--disable','shell_snapshot','--disable','plugins','--disable','apps','--listen','stdio://']);
  assert.equal(of('model/list').length,1);
  assert.ok(requests.find(r=>r.id==='server').error);
  assert.equal(of('thread/start').length,10);
  for(const {params} of of('thread/start')) assert.deepEqual(params,
    {model:'gpt-6.2-sol',ephemeral:true,approvalPolicy:'never',sandbox:'read-only',baseInstructions:'공통'});
  const results=await Promise.all(Array.from({length:10},()=>engine.generate(input())));
  assert.deepEqual(results.map(r=>r.text),Array.from({length:10},(_,i)=>'우산 t'+(i+1)));
  assert.equal(of('thread/start').length,10);
  assert.equal(of('turn/start').length,10);
  await engine.stop();
  await engine.stop();
  assert.ok(procs[0].proc.stopped);
});
test('Codex · absent catalog omits model, explicit model wins, interruption and auth failure',async()=>{
  for(const model of [undefined,'chosen']) {
    const {engine,of}=protocol({UAS_CODEX_MODEL:model,UAS_CODEX_EFFORT:'medium'},{hang:true,noModel:true});
    await engine.start();
    const ctrl=new AbortController();
    const pending=engine.generate(input(ctrl.signal));
    await until(()=>of('turn/start').length);
    ctrl.abort();
    await assert.rejects(pending,{name:'AbortError'});
    assert.equal(of('turn/start')[0].params.effort,'medium');
    assert.equal(of('thread/start')[0].params.model,model);
    assert.equal(Object.hasOwn(of('thread/start')[0].params,'model'),Boolean(model));
    assert.deepEqual(of('turn/interrupt')[0].params,{threadId:'t1',turnId:'t1-turn'});
    await engine.stop();
  }
  const loggedOut=protocol({},{loggedOut:true});
  await assert.rejects(loggedOut.engine.start(),{code:'not-logged-in'});
  assert.ok(loggedOut.procs[0].proc.stopped);
  const bad=protocol({UAS_CODEX_ARGS:'{}'});
  await assert.rejects(bad.engine.start(),{code:'start-failed'});
  assert.equal(bad.procs.length,0);
});
test('Doctor · normal call does not generate, --deep starts one tiny turn; simulated listen only',async t=>{
  const dir=await temp(t);
  for(const deep of [false,true]) {
    const {context,of}=protocol();
    const ctx=io(dir);
    const result=await runDoctor({...ctx,env:{...ctx.env,...context.env},spawn:context.spawn,engine:'codex',deep});
    assert.equal(of('turn/start').length,Number(deep));
    assert.equal(result.checks.find(c=>c.name==='listen').status,'ok');
    assert.equal(result.checks.find(c=>c.name==='codex-login').status,'ok');
    if(deep) assert.match(result.checks.find(c=>c.name==='codex-deep').message,/ms/);
  }
});

test('Claude · five-second preflight timeout kills the process and exposes no account fields',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  let proc;
  const engine=createEngine('claude',{env:{UAS_CLAUDE_BIN:process.execPath},spawn(){
    proc=child();
    return proc;
  }});
  const pending=engine.start();
  await until(()=>proc);
  t.mock.timers.tick(5000);
  await assert.rejects(pending,{code:'timeout'});
  await engine.stop();
  assert.ok(proc.stopped);
});

const warm=[
  {system:buildOutlinePrompt({topic:'실',count:4}).system,count:1},
  {system:buildSlidePrompt({topic:'실',deck:{count:4,slides:[]},slide:{kind:'cover',n:1}}).system,count:4}
];

test('A8 · Claude warms workers as the outline starts, discards unused slots and keeps one next outline',async t=>{
  const calls=[];
  const engine=createEngine('claude',{env:{UAS_CLAUDE_BIN:process.execPath},spawn(file,args){
    const proc=child();
    if(args[0]==='auth') setImmediate(()=>{proc.chunks(ndjson({loggedIn:true}));proc.end();});
    else {
      const call={proc,args,system:args[args.indexOf('--system-prompt')+1]};
      calls.push(call);
      proc.stdin.on('data',chunk=>{
        const input=JSON.parse(chunk.toString());
        call.prompt=input.message.content;
        if(call.system===warm[1].system) {
          setImmediate(()=>proc.chunks(ndjson({type:'stream_event',event:{delta:{text:head('실을 감습니다')}}})));
        }
      });
    }
    return proc;
  }});
  t.after(()=>engine.stop());
  await engine.start({warm});
  const live=()=>calls.filter(c=>!c.proc.stopped);
  await until(()=>live().length===1);
  assert.equal(live()[0].system,warm[0].system);
  assert.equal(live()[0].prompt,undefined);
  for(let i=0;i<2;i++) {
    const standby=live()[0];
    const run=createRun({engine,count:4,topic:'실을 감는 순서',emit(){}});
    await until(()=>live().length===6 && standby.prompt);
    assert.equal(live().filter(c=>c.system===warm[1].system && !c.prompt).length,4);
    assert.ok(standby.prompt.includes('실을 감는 순서'));
    assert.ok(!standby.args.some(arg=>arg.includes('실을 감는 순서')));
    standby.proc.chunks(ndjson({type:'stream_event',event:{delta:{text:outline(3)}}}));
    assert.equal((await run.done).status,'done');
    await until(()=>live().length===1);
    assert.equal(live()[0].system,warm[0].system);
    assert.equal(live()[0].prompt,undefined);
  }
  assert.equal(calls.filter(c=>c.system===warm[1].system && c.prompt).length,6);
  for(const {args} of calls) {
    assert.ok(args.includes('--strict-mcp-config') && !args.includes('--mcp-config'));
    assert.ok(args.includes('--tools'));
    assert.equal(args[args.indexOf('--tools')+1],'');
  }
  await engine.stop();
  assert.equal(live().length,0);
});

test('A8 · Codex refills once per run, falls back on unknown flags, and shares one restart',async t=>{
  for(const reject of ['--disable','plugins']) {
    const {engine,procs,of}=protocol({UAS_CODEX_MODEL_ORDER:'gpt-6-luna,gpt-6.2-sol'},{deck:true,reject});
    t.after(()=>engine.stop());
    await engine.start({warm});
    assert.equal(procs.length,2);
    assert.ok(procs[0].proc.stopped);
    assert.ok(!procs[1].args.includes(reject));
    if(reject==='plugins') assert.ok(procs[1].args.includes('apps'));
    assert.equal(of('thread/start').length,5);
    assert.equal(of('model/list').length,2);
    assert.equal(of('thread/start')[0].params.model,'gpt-6-luna');
    for(let i=1;i<=2;i++) {
      const run=createRun({engine,count:4,topic:'실을 감습니다',emit(){}});
      assert.equal((await run.done).status,'done');
      assert.equal(of('thread/start').length,5+i*4);
    }
    const lost=procs[1].proc;
    lost.end(1);
    await new Promise(resolve=>lost.once('close',resolve));
    const next=await Promise.all([engine.generate(input()),engine.generate(input())]);
    assert.equal(next.length,2);
    assert.equal(procs.length,3);
    assert.deepEqual(procs[1].args,procs[2].args);
    await engine.stop();
    assert.ok(procs.every(p=>p.proc.stopped));
    await assert.rejects(engine.generate(input()),{name:'AbortError'});
    assert.equal(procs.length,3);
  }
});

test('A8 · provider errors from both CLIs retain limit and login codes without disclosing diagnostics',async()=>{
  for(const [code,modes] of [
    ['limit',{error:{codexErrorInfo:'usageLimitExceeded',message:'private account'}}],
    ['not-logged-in',{error:{codexErrorInfo:'unauthorized',message:'private account'}}],
    ['limit',{rpcError:{code:429,message:'private account'}}],
    ['not-logged-in',{rpcError:{message:'Access token has expired, private account'}}]
  ]) {
    const {engine}=protocol({},modes);
    await engine.start();
    await assert.rejects(engine.generate(input()),err=>err.code===code && !err.message.includes('private'));
    await engine.stop();
  }
  for(const [code,event] of [
    ['limit',{type:'result',is_error:true,result:"You've hit your limit · resets 10am, private account"}],
    ['limit',{type:'rate_limit_event',rate_limit_info:{status:'rejected'}}],
    ['not-logged-in',{type:'assistant',error:'authentication_failed'}],
    ['not-logged-in',{type:'result',is_error:true,result:'Please run /login, private account'}]
  ]) {
    const engine=createEngine('claude',{env:{UAS_CLAUDE_BIN:process.execPath},spawn(file,args){
      const proc=child();
      setImmediate(()=>{
        proc.chunks(ndjson(args[0]==='auth'?{loggedIn:true}:event));
        proc.end(args[0]==='auth'?0:1);
      });
      return proc;
    }});
    await engine.start();
    await assert.rejects(engine.generate(input()),err=>err.code===code && !err.message.includes('private'));
    await engine.stop();
  }
});

test('A8 · engine allow-list, exact opt-in for keys, doctor identifies use without printing values',async t=>{
  const dir=await temp(t);
  const proxy=['HTTP_PROXY','HTTPS_PROXY','ALL_PROXY','NO_PROXY'];
  const common=[...proxy,...proxy.map(s=>s.toLowerCase()),'NODE_EXTRA_CA_CERTS'];
  const keys=['ANTHROPIC_API_KEY','OPENAI_API_KEY'];
  for(const name of ['codex','claude']) for(const opt of [undefined,'true','1']) {
    const ctx=io(dir);
    const configured=Object.fromEntries([...common,...keys,'UAS_TOKEN','CLAUDECODE','CODEX_THREAD_ID','CODEX_API_KEY'].map(k=>[k,token]));
    Object.assign(ctx.env,configured,{UAS_USE_API_KEY:opt,UAS_CLAUDE_BIN:process.execPath,UAS_CODEX_BIN:process.execPath});
    const envs=[];
    const {context}=protocol();
    const spawn=(file,args,opts)=>{
      envs.push(opts.env);
      if(name==='codex') return context.spawn(file,args,opts);
      const proc=child();
      setImmediate(()=>{proc.chunks(ndjson({loggedIn:true}));proc.end();});
      return proc;
    };
    const result=await runDoctor({...ctx,engine:name,spawn});
    const own=keys[Number(name==='codex')];
    const message=result.checks.find(c=>c.name===name+'-key').message;
    assert.ok(message.includes(own));
    assert.match(message,opt==='1'?/전달합니다/:/전달하지 않습니다/);
    assert.ok(!JSON.stringify(result).includes(token));
    assert.ok(envs.length);
    for(const env of envs) {
      for(const k of Object.keys(configured)) {
        const allowed=common.includes(k) || (k===own && opt==='1');
        assert.ok(allowed?env[k]===token:!(k in env),k);
      }
    }
  }
});

test('Codex · only discovered names are sent, disabled on warm, on-demand, refill and restarted threads',async t=>{
  const modes={servers:{'team.docs':{url:'private address'},'local-tool':{env:{test:'private setting'}}}};
  const {engine,of,procs,requests}=protocol({},modes);
  t.after(()=>engine.stop());
  await engine.start({warm});
  assert.deepEqual(of('config/read').map(r=>r.params),[{includeLayers:false}]);
  assert.ok(requests.indexOf(of('config/read')[0])<requests.indexOf(of('thread/start')[0]));
  await engine.generate({...input(),system:warm[1].system});
  engine.afterRun();
  await engine.generate(input());
  assert.equal(of('config/read').length,1);
  assert.equal(of('thread/start').length,7);
  for(const {params} of of('thread/start')) {
    assert.deepEqual(params.config,{mcp_servers:{'team.docs':{enabled:false},'local-tool':{enabled:false}}});
    assert.equal(params.approvalPolicy,'never');
    assert.equal(params.sandbox,'read-only');
  }
  const previous=procs[0].proc;
  previous.end(1);
  await new Promise(resolve=>previous.once('close',resolve));
  modes.servers={'next-server':{command:'private command'}};
  await engine.generate(input());
  assert.equal(of('config/read').length,2);
  assert.equal(of('thread/start').length,13);
  for(const {params} of of('thread/start').slice(7)) {
    assert.deepEqual(params.config,{mcp_servers:{'next-server':{enabled:false}}});
  }
  assert.doesNotMatch(JSON.stringify(requests),/private/);
  assert.doesNotMatch(JSON.stringify(procs.map(p=>p.args)),/private|mcp_servers|team\.docs|next-server/);
});

test('Codex · no tool or permission request is approved even when lookup or config is unsupported',async t=>{
  const approvals=['item/tool/call','item/commandExecution/requestApproval','item/fileChange/requestApproval',
    'item/permissions/requestApproval','mcpServer/elicitation/request','execCommandApproval','applyPatchApproval'];
  for(const mode of [{noConfig:true},{servers:null},{servers:[]},{servers:{}},
    {rejectConfig:{code:-32602,message:'invalid params'}},
    {rejectConfig:{code:-32000,message:'unknown field config'}}]) {
    const {engine,requests,of}=protocol({},{servers:{example:{url:'private address'}},approvals,...mode});
    t.after(()=>engine.stop());
    await engine.start({warm:[{system:'공통',count:1}]});
    assert.equal(of('config/read').length,1);
    assert.equal(of('thread/start').filter(r=>r.params.config).length,mode.rejectConfig?1:0);
    assert.equal((await engine.generate({...input(),meta:{stage:'slide',n:1}})).text,'우산 t1');
    for(const method of approvals) {
      const replies=requests.filter(r=>r.id===method);
      assert.equal(replies.length,1);
      assert.equal(replies[0].error.code,-32601);
      assert.ok(!Object.hasOwn(replies[0],'result'));
    }
    await engine.generate(input());
    assert.equal(of('config/read').length,1);
    assert.equal(of('thread/start').length,mode.rejectConfig?3:2);
    assert.equal(of('thread/start').at(-1).params.config,undefined);
    assert.ok(of('thread/start').every(r=>r.params.approvalPolicy==='never' && r.params.sandbox==='read-only'));
    await engine.stop();
  }
});

test('Codex · silent lookup overlaps preflight and times out before any user text is sent',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const {engine,of}=protocol({},{silentConfig:true});
  t.after(()=>engine.stop());
  const pending=engine.start({warm:[{system:'공통',count:1}]});
  await until(()=>of('model/list').length);
  assert.equal(of('config/read').length,1);
  assert.equal(of('thread/start').length,0);
  t.mock.timers.tick(350);
  await pending;
  assert.equal(of('thread/start').length,1);
  assert.equal(of('thread/start')[0].params.config,undefined);
  assert.equal(of('turn/start').length,0);
});

test('Codex · auth and quota errors never lead to a less restrictive retry',async t=>{
  for(const code of [401,429]) {
    const {engine,of}=protocol({},{servers:{example:{}},rejectConfig:{code,message:'private error'}});
    t.after(()=>engine.stop());
    await assert.rejects(engine.start({warm:[{system:'공통',count:1}]}),
      err=>err.code===(code===401?'not-logged-in':'limit') && !err.message.includes('private'));
    assert.equal(of('thread/start').length,1);
    assert.equal(of('thread/start')[0].params.config.mcp_servers.example.enabled,false);
  }
});
