import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { mkdir, symlink } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { createEngine, resolveEngineName } from '../../skills/ultra-ai-slide/lib/server/engines/index.mjs';
import { locateBinary } from '../../skills/ultra-ai-slide/lib/server/engines/locate.mjs';
import { runDoctor } from '../../skills/ultra-ai-slide/lib/server/doctor.mjs';
import { createRun } from '../../skills/ultra-ai-slide/lib/server/orchestrator.mjs';
import { buildSlidePrompt, buildOutlinePrompt } from '../../skills/ultra-ai-slide/lib/server/prompts.mjs';
import { createApp } from '../../skills/ultra-ai-slide/lib/server/http.mjs';
import { child, temp, io, until, ndjson, token, outline, head, appOptions, call, fakeServer } from './helpers.mjs';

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
    CLAUDE_CODE_CHILD_SESSION:'1',CLAUDE_CODE_DISABLE_ATTACHMENTS:'0',UAS_TOKEN:token};
  const engine=createEngine('claude',{env,spawn(file,args,opts){
    const proc=child();
    calls.push({file,args,opts,empty:!readdirSync(opts.cwd).length,proc});
    setImmediate(()=>{
      if (args[0]==='auth') proc.chunks('{\n  "loggedIn": true,\n  "email": "private@test.invalid"\n}\n');
      else proc.chunks('broken\n'+ndjson({type:'unknown'},{type:'system',subtype:'init',tools:[]},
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
    assert.equal(opts.env.CLAUDE_CODE_DISABLE_ATTACHMENTS,'1');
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
      const sent=[];
      procs.push({proc,file,args,opts,sent});
      function send(...rows) { proc.chunks(ndjson(...rows)); }
      proc.stdin.on('data',chunk=>{
        const msg=JSON.parse(chunk.toString());
        requests.push(msg);
        sent.push(msg);
        const {id,method,params}=msg;
        if(!method || method==='initialized') return;
        const reply=result=>{
          const deliver=()=>send({id,result});
          if(modes.hold===method) modes.pending.push(deliver);
          else deliver();
        };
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
          if(modes.noConfig || modes.firstConfigError && of('config/read').length===1) return send({id,error:{code:-32601,message:'unknown method'}});
          reply({config:{mcp_servers:Object.hasOwn(modes,'servers')?modes.servers:{},other:'private setting'},origins:{}});
        } else if(method==='account/read') reply({requiresOpenaiAuth:true, account:modes.loggedOut?null:{}});
        else if(method==='model/list') {
          if(modes.noModel) send({id,error:{message:'unknown method'}});
          else if(params.cursor) reply({data:[{id:'gpt-6-luna'}]});
          else reply({data:[{model:'gpt-6.2-sol'}],nextCursor:'next'});
        } else if(method==='thread/start') {
          if(modes.internal?.(procs.length)) return send({id,error:{code:-32603,message:'internal error'}});
          if(params.config && modes.rejectConfig) return send({id,error:modes.rejectConfig});
          reply({thread:{id:'t'+(++count)}});
        }
        else if(method==='turn/start') {
          if(modes.rpcError) return send({id,error:modes.rpcError});
          const threadId=params.threadId;
          const turnId=threadId+'-turn';
          if(modes.blockAck) return send(
            {id,result:{turn:{id:turnId,items:[{type:'webSearch'}]}}},
            {method:'item/agentMessage/delta',params:{threadId,turnId,itemId:'x',delta:head('private')}},
            {method:'turn/completed',params:{threadId,turn:{id:turnId,status:'completed'}}});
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
              const isOutline=params.input[0].text.includes('장 목차를');
              if(modes.blockStage===(isOutline?'outline':'slide')) {
                const prefix=isOutline?ndjson({t:'deck',title:'공방',count:3}):ndjson({t:'head',title:'실을 감습니다'});
                return send(delta(prefix),{method:'item/started',params:{...route,item:{type:'commandExecution'}}},
                  delta(isOutline?outline(3).replaceAll('우산','private'):head('private')),
                  {method:'turn/completed',params:{threadId,turn:{id:turnId,status:'completed'}}});
              }
              const text=isOutline ? outline(3) : head('실을 감습니다');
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
  assert.deepEqual(procs[0].args,['app-server','--listen','stdio://','--disable','shell_snapshot',
    '--disable','plugins','--disable','apps','--disable','shell_tool','--disable','unified_exec','-c','web_search="disabled"']);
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
          setImmediate(()=>proc.chunks(ndjson({type:'result',result:head('실을 감습니다')})));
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
    const run=createRun({engine,count:4,edit:false,topic:'실을 감는 순서',emit(){}});
    await until(()=>live().length===6 && standby.prompt);
    assert.equal(live().filter(c=>c.system===warm[1].system && !c.prompt).length,4);
    assert.ok(standby.prompt.includes('실을 감는 순서'));
    assert.ok(!standby.args.some(arg=>arg.includes('실을 감는 순서')));
    standby.proc.chunks(ndjson({type:'result',result:outline(3)}));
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
      const run=createRun({engine,count:4,edit:false,topic:'실을 감습니다',emit(){}});
      assert.equal((await run.done).status,'done');
      await until(()=>of('thread/start').length>=5+i*4);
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
      assert.equal(env.CLAUDE_CODE_DISABLE_ATTACHMENTS,name==='claude'?'1':undefined);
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
  assert.equal(of('config/read').length,2);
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
  assert.equal(of('config/read').length,4);
  assert.equal(of('thread/start').length,13);
  for(const {params} of of('thread/start').slice(7)) {
    assert.deepEqual(params.config,{mcp_servers:{'next-server':{enabled:false}}});
  }
  assert.doesNotMatch(JSON.stringify(requests),/private/);
  assert.doesNotMatch(JSON.stringify(procs.map(p=>p.args)),/private|mcp_servers|team\.docs|next-server/);
});

test('Codex · no thread with unknown MCP configuration, no retry without per-thread settings',async t=>{
  for(const mode of [{noConfig:true},{servers:null},{servers:[]},{servers:'unknown'},
    {rejectConfig:{code:-32602,message:'invalid params'}},
    {rejectConfig:{code:-32000,message:'unknown field config'}},
    {rejectConfig:{code:-32000,message:'unsupported settings'}}]) {
    const {engine,of,procs}=protocol({},{servers:{example:{url:'private address'}},...mode});
    t.after(()=>engine.stop());
    await assert.rejects(engine.start({warm:[{system:'공통',count:1}]}),
      err=>err.name==='EngineError' && err.code==='start-failed' && /MCP.*호스트/.test(err.message));
    await assert.rejects(engine.generate(input()),{code:'start-failed'});
    assert.equal(of('config/read').length,mode.rejectConfig?1:2);
    assert.equal(of('thread/start').length,mode.rejectConfig?1:0);
    for(const request of of('thread/start')) assert.equal(request.params.config.mcp_servers.example.enabled,false);
    assert.equal(of('turn/start').length,0);
    assert.equal(procs.length,1);
    assert.ok(procs[0].proc.stopped);
  }
});

test('Codex · an on-demand thread must also refuse a rejected configuration',async t=>{
  const mode={servers:{example:{}},rejectConfig:{code:-32602,message:'invalid params'}};
  const {engine,of}=protocol({},mode);
  t.after(()=>engine.stop());
  await engine.start();
  await assert.rejects(engine.generate(input()),{code:'start-failed'});
  await assert.rejects(engine.generate(input()),{code:'start-failed'});
  assert.equal(of('thread/start').length,1);
  assert.equal(of('thread/start')[0].params.config.mcp_servers.example.enabled,false);
  assert.equal(of('turn/start').length,0);
});

test('Codex · each server request is refused with empty or disabled MCP configurations',async t=>{
  const approvals=['item/tool/call','item/commandExecution/requestApproval','item/fileChange/requestApproval',
    'item/permissions/requestApproval','mcpServer/elicitation/request','execCommandApproval','applyPatchApproval'];
  for(const servers of [{},{example:{url:'private address'}}]) {
    const {engine,requests,of}=protocol({},{servers,approvals});
    t.after(()=>engine.stop());
    await engine.start({warm:[{system:'공통',count:1}]});
    await assert.rejects(engine.generate({...input(),meta:{stage:'slide',n:1}}),{code:'tool-blocked'});
    assert.equal(of('turn/interrupt').length,1);
    for(const method of approvals) {
      const replies=requests.filter(r=>r.id===method);
      assert.equal(replies.length,1);
      assert.equal(replies[0].error.code,-32601);
      assert.ok(!Object.hasOwn(replies[0],'result'));
    }
    assert.equal(of('thread/start').length,1);
    const {params}=of('thread/start')[0];
    assert.equal(params.config?.mcp_servers.example.enabled,servers.example?false:undefined);
    assert.equal(params.approvalPolicy,'never');
    assert.equal(params.sandbox,'read-only');
    await engine.stop();
  }
});

test('Codex · silent lookup overlaps preflight and times out before any user text is sent',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const {engine,of,context}=protocol({},{silentConfig:true});
  const checks=[];
  context.securityCheck=(name,status)=>checks.push({name,status});
  t.after(()=>engine.stop());
  const pending=assert.rejects(engine.start({warm:[{system:'공통',count:1}]}),{code:'start-failed'});
  await until(()=>of('model/list').length);
  assert.equal(of('config/read').length,1);
  assert.equal(of('thread/start').length,0);
  t.mock.timers.tick(350);
  await until(()=>of('config/read').length===2);
  assert.equal(of('thread/start').length,0);
  t.mock.timers.tick(1999);
  assert.equal(of('thread/start').length,0);
  t.mock.timers.tick(1);
  await pending;
  assert.deepEqual(checks,[{name:'codex-mcp',status:'fail'}]);
  assert.equal(of('thread/start').length,0);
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

test('Doctor · retries lookup exactly once and distinguishes empty, recovered, failed and incompatible MCP',async t=>{
  const dir=await temp(t);
  const servers={'example-test-mcp-16':{url:'private address'}};
  for(const [mode,reads,status,threads] of [
    [{servers:{}},1,'ok',1],
    [{servers,firstConfigError:true},2,'ok',1],
    [{servers:undefined},2,'fail',0],
    [{noConfig:true},2,'fail',0],
    [{servers,rejectConfig:{code:-32602,message:'private unsupported config'}},1,'fail',1]
  ]) {
    const {context,of}=protocol({},mode);
    const ctx=io(dir);
    const result=await runDoctor({...ctx,env:{...ctx.env,...context.env},spawn:context.spawn,engine:'codex'});
    const checks=result.checks.filter(c=>c.name==='codex-mcp');
    assert.equal(checks.length,1);
    assert.equal(checks[0].status,status);
    if(status==='fail') assert.match(checks[0].message,/MCP.*중단.*호스트/);
    else assert.match(checks[0].message,mode.firstConfigError?/비활성화 설정을 수락/:/서버가 없습니다/);
    assert.doesNotMatch(JSON.stringify(result),/private (?:address|setting|unsupported config)|example-test-mcp-16/);
    assert.equal(of('config/read').length,reads);
    assert.equal(of('thread/start').length,threads);
    if(threads) assert.equal(of('thread/start')[0].params.config?.mcp_servers['example-test-mcp-16'].enabled,
      mode.servers?.['example-test-mcp-16']?false:undefined);
    assert.equal(of('turn/start').length,0);
  }
});

test('A8 · Codex interrupts any non-text item immediately, even after valid end, on legacy CLIs too',async t=>{
  for(const [type,reject,method='item/started'] of [
    ['commandExecution'],['fileChange'],['mcpToolCall'],['webSearch'],['dynamicToolCall'],['collabAgentToolCall'],
    ['imageView'],['imageGeneration'],['subAgentActivity'],['hookPrompt'],['functionCallOutput'],['plan'],
    ['sleep'],['enteredReviewMode'],['exitedReviewMode'],['contextCompaction'],['unknownFutureTool'],['unknownFutureTool',undefined,'item/completed'],
    ['mcpToolCall',undefined,'turn/completed'],['commandExecution','--disable'],['commandExecution','shell_tool'],
    ['commandExecution','unified_exec'],['webSearch','web_search="disabled"'],['mcpToolCall','apps'],['mcpToolCall','plugins']
  ]) {
    const {engine,context,procs,of}=protocol({},{hang:true,reject});
    t.after(()=>engine.stop());
    const checks=[];
    context.securityCheck=(name,status)=>checks.push({name,status});
    await engine.start();
    const warnings=checks.filter(c=>c.name==='codex-tools' && c.status==='warn');
    assert.equal(warnings.length,Number(!!reject));
    if(reject) assert.ok(!checks.some(c=>c.name==='codex-mcp' && c.status==='ok'));
    const {proc,args}=procs.at(-1);
    if(reject) assert.ok(!args.includes(reject));
    if(reject!=='web_search="disabled"') assert.ok(args.includes('web_search="disabled"'));
    const shown=[];
    const pending=engine.generate({...input(),onText:text=>shown.push(text)});
    await until(()=>of('turn/start').length===1);
    const route={threadId:'t1',turnId:'t1-turn'};
    const send=(method,params)=>proc.chunks(ndjson({method,params:{...route,...params}}));
    for(const type of ['userMessage','reasoning','agentMessage']) send('item/started',{item:{type}});
    const prefix=head('우산을 말립니다');
    send('item/agentMessage/delta',{itemId:'a',delta:prefix});
    assert.equal(of('turn/interrupt').length,0);
    assert.deepEqual(shown,[prefix]);
    const item={id:'x',type,text:'private'};
    send(method,method==='turn/completed'?{turn:{id:route.turnId,status:'completed',items:[item]}}:{item});
    assert.deepEqual(of('turn/interrupt').map(r=>r.params),[route]);
    send('item/agentMessage/delta',{itemId:'a',delta:'private'});
    send('turn/completed',{turn:{id:route.turnId,status:'completed'}});
    await assert.rejects(pending,e=>e.code==='tool-blocked' && !e.message.includes('private'));
    assert.deepEqual(shown,[prefix]);
    await engine.stop();
  }
});

test('A8 · Claude stops delivery at tool init, tool blocks, argument deltas and tool results',async t=>{
  const tool={type:'tool_use',name:'private'};
  for(const row of [
    {type:'system',subtype:'init',tools:['Bash']},
    {type:'stream_event',event:{type:'content_block_start',content_block:tool}},
    {type:'stream_event',event:{type:'content_block_start',content_block:{type:'server_tool_use'}}},
    {type:'stream_event',event:{type:'content_block_delta',delta:{type:'input_json_delta'}}},
    {type:'tool_result'},{type:'tool_progress'},
    {type:'assistant',message:{content:[{type:'text',text:'private'},tool]}},
    {type:'stream_event',event:{type:'message_start',message:{role:'assistant',content:[tool]}}},
    {type:'user',message:{content:[{type:'tool_result',content:'private'}]}}
  ]) {
    let worker;
    const engine=createEngine('claude',{env:{UAS_CLAUDE_BIN:process.execPath},spawn(file,args){
      const proc=child();
      if(args[0]==='auth') setImmediate(()=>{proc.chunks(ndjson({loggedIn:true}));proc.end();});
      else worker=proc;
      return proc;
    }});
    t.after(()=>engine.stop());
    await engine.start();
    const shown=[];
    const pending=engine.generate({...input(),onText:text=>shown.push(text)});
    await until(()=>worker?.stdin.readableLength);
    const delta=text=>({type:'stream_event',event:{delta:{type:'text_delta',text}}});
    const before=row.type==='system'?[]:['우산을 말립니다'];
    worker.chunks(ndjson(...before.map(delta),row,delta('private'),{type:'result',result:head('private')}));
    await assert.rejects(pending,e=>e.code==='tool-blocked' && !e.message.includes('private'));
    assert.deepEqual(shown,before);
    assert.ok(worker.stopped);
    await engine.stop();
  }
});

test('A8 · tool use ends the run without retry or exposing later text',async t=>{
  for(const blockStage of ['outline','slide']) {
    const {engine,of}=protocol({},{deck:true,blockStage});
    t.after(()=>engine.stop());
    await engine.start({warm});
    const events=[],saved=[];
    const run=createRun({engine,topic:'실을 감습니다',count:3,emit:(type,data)=>events.push({type,...data}),
      onSlide:deck=>saved.push(deck)});
    assert.equal((await run.done).status,'error');
    const blocked=of('turn/start').filter(r=>r.params.input[0].text.includes('장 목차를')===(blockStage==='outline'));
    assert.equal(blocked.length,blockStage==='outline'?1:3);
    for(const {params} of blocked) assert.ok(of('turn/interrupt').some(i=>i.params.threadId===params.threadId));
    assert.equal(of('turn/start').length,blockStage==='outline'?1:4);
    assert.doesNotMatch(JSON.stringify([events,saved,run.deck(),of('turn/start')]),/private/);
    assert.equal(events.filter(e=>e.type==='slide.retry').length,0);
    assert.equal(saved.length,blockStage==='outline'?0:3);
    if(saved.length) assert.ok(saved.at(-1).slides.every(s=>s.fallback));
    assert.equal(events.at(-1).type,'run.error');
    assert.equal(events.at(-1).code,'tool-blocked');
    assert.match(events.at(-1).message,/Codex.*도구.*폐기/);
    await engine.stop();
  }
});

test('A8 · a tool inside turn/start is rejected before a coalesced delta and completion',async t=>{
  const {engine,of}=protocol({},{blockAck:true});
  t.after(()=>engine.stop());
  const shown=[];
  await engine.start();
  await assert.rejects(engine.generate({...input(),onText:text=>shown.push(text)}),{code:'tool-blocked'});
  assert.deepEqual(of('turn/interrupt').map(r=>r.params),[{threadId:'t1',turnId:'t1-turn'}]);
  assert.deepEqual(shown,[]);
});

test('A8 · serve switches to host without a run on MCP failure and strict mode exits 3',async t=>{
  const {main}=await import('../../skills/ultra-ai-slide/lib/server/cli.mjs');
  for(const modes of [{noConfig:true},{servers:{'private-server-16':{url:'private address'}},
    rejectConfig:{code:-32602,message:'private config'}}]) for(const strict of [false,true]) {
    const ctx=io(await temp(t));
    let handler;
    ctx.createServer=fakeServer(null,h=>{handler=h;});
    ctx.env.UAS_TOKEN=token;
    const {context,of,procs}=protocol({},{deck:true,...modes});
    const args=['serve','--engine','codex','--topic','천을 고릅니다','--count','3','--json'];
    const service=main(strict?[...args,'--strict-engine']:args,
      {...ctx,env:{...ctx.env,...context.env},spawn:context.spawn});
    if(!strict) {
      await until(()=>ctx.stdout.text);
      const ready=JSON.parse(ctx.stdout.text.trim());
      assert.equal(ready.engine,'host');
      assert.equal(ready.runId,null);
      assert.equal(ready.notice.code,'start-failed');
      assert.match(ready.notice.message,/MCP.*호스트/);
      assert.equal((await call(handler,'/api/health')).data().run,null);
      assert.equal((await call(handler,'/api/shutdown',{method:'POST',headers:{'x-uas-token':token}})).status,202);
    }
    assert.equal(await service,strict?3:0);
    assert.equal(of('turn/start').length,0);
    assert.ok(procs.every(p=>p.proc.stopped));
    assert.equal(ctx.stderr.text.match(/MCP/g)?.length,1);
    assert.doesNotMatch(ctx.stderr.text+ctx.stdout.text,/private-server-16|private (?:address|config|setting)/);
  }
});

// Hold each provider response open until the test explicitly sends another event.
// Worker requests and SSE updates must appear without a provider completion.
async function liveSession(t,name) {
  const codex=name==='codex'?protocol({},{hang:true}):null;
  const workers=[];
  const engine=codex?.engine ?? createEngine('claude',{env:{UAS_CLAUDE_BIN:process.execPath},spawn(file,args){
    const proc=child();
    if(args[0]==='auth') setImmediate(()=>{proc.chunks(ndjson({loggedIn:true}));proc.end();});
    else proc.stdin.on('data',chunk=>workers.push({proc,prompt:JSON.parse(chunk).message.content}));
    return proc;
  }});
  const saved=[],html=[],prompts=[];
  const store={async save(id,deck){saved.push(structuredClone(deck));},async saveHtml(id,text){html.push(text);}};
  const app=createApp({...appOptions,engine,store,concurrency:1});
  t.after(()=>app.close());
  await engine.start({warm});
  const stream=await call(app.handler,'/api/events');
  const events=type=>stream.events().filter(e=>e.type===type).map(e=>e.data);
  const run=app.startRun({topic:'우산을 말립니다',count:4});
  async function next() {
    const index=prompts.length;
    if(codex) {
      const {of,procs}=codex;
      await until(()=>of('turn/start')[index]);
      const {threadId,input}=of('turn/start')[index].params;
      const turnId=threadId+'-turn';
      prompts.push(input[0].text);
      const row=(method,fields)=>({method,params:{threadId,turnId,itemId:'message',...fields}});
      const send=(...rows)=>procs[0].proc.chunks(ndjson(...rows));
      const delta=text=>row('item/agentMessage/delta',{delta:text});
      const done=row('turn/completed',{turn:{id:turnId,status:'completed'}});
      return {
        text:value=>send(delta(value)), finish:()=>send(done),
        block:tail=>send(row('item/started',{item:{type:'mcpToolCall'}}),delta(tail),done),
        stopped:()=>of('turn/interrupt').some(r=>r.params.threadId===threadId)
      };
    }
    await until(()=>workers[index]);
    const {proc,prompt}=workers[index];
    prompts.push(prompt);
    const delta=text=>({type:'stream_event',event:{type:'content_block_delta',delta:{type:'text_delta',text}}});
    const done={type:'result',result:''};
    return {
      text:value=>proc.chunks(ndjson(delta(value))),finish:()=>proc.chunks(ndjson(done)),
      block:tail=>proc.chunks(ndjson({type:'stream_event',event:{type:'content_block_start',
        content_block:{type:'tool_use'}}},delta(tail),{...done,result:tail})),
      stopped:()=>proc.stopped
    };
  }
  return {app,run,saved,html,prompts,stream,events,next};
}

for(const name of ['codex','claude']) {
  test('A8 G9 · '+name+' sends live partials, starts the first worker and draws via SSE before either call ends',async t=>{
    t.mock.timers.enable({apis:['setTimeout']});
    const {run,events,next,prompts}=await liveSession(t,name);
    const plan=await next();
    plan.text(ndjson({t:'deck',title:'우산 정리',count:4})+'{"t":"slide","n":1,"kind":"cover","title":"우산을');
    assert.equal(events('outline.partial')[0]?.title,'우산을');
    assert.equal(events('slide.start').length,0);
    plan.text(' 펼칩니다"}\n');
    assert.deepEqual(events('outline.line').map(e=>e.n),[1]);
    assert.deepEqual(events('slide.start').map(e=>e.n),[1]);
    const first=await next();
    assert.match(prompts[1],/우산을 펼칩니다/);
    first.text(ndjson({t:'head',title:'우산을 펼칩니다'}));
    assert.equal(events('slide.patch').length,1);
    t.mock.timers.tick(21000);
    await new Promise(resolve=>setImmediate(resolve));
    assert.ok(!plan.stopped() && !first.stopped());
    first.text(ndjson({t:'notes',text:'손잡이가 닿지 않도록 띄웁니다'}));
    assert.equal(events('slide.patch').length,2);
    assert.equal(events('slide.done').length,0);
    assert.equal(events('outline.done').length,0);
    first.finish();
    await until(()=>events('slide.done').length===1);
    assert.equal(events('outline.done').length,0);
    plan.text(ndjson({t:'slide',n:2,kind:'statement',title:'물을 털어 냅니다'},
      {t:'slide',n:3,kind:'closing',title:'마른 우산을 접습니다'}));
    plan.finish();
    for(const title of ['물을 털어 냅니다','마른 우산을 접습니다']) (await next()).text(head(title));
    assert.equal((await run.done).status,'done');
    assert.deepEqual(events('run.done')[0].fallbacks,[]);
  });

  test('A8 · '+name+' rejects a blocked empty outline without starting a second call',async t=>{
    const {run,next,prompts,stream,events}=await liveSession(t,name);
    const plan=await next();
    plan.text(ndjson({t:'deck',title:'공방',count:4,voice:'강사→수강생'}));
    plan.block(outline(4).replaceAll('우산','private-after-block'));
    assert.equal((await run.done).status,'error');
    assert.equal(events('run.error')[0].code,'tool-blocked');
    assert.ok(plan.stopped());
    assert.equal(events('slide.start').length,0);
    assert.equal(prompts.length,1);
    assert.doesNotMatch(JSON.stringify([prompts,stream.text(),run.deck()]),/private-after-block|강사→수강생/);
  });

  test('A8 · '+name+' keeps the partial outline and immediately replaces only the blocked slide without retry',async t=>{
    const {app,run,saved,html,prompts,stream,events,next}=await liveSession(t,name);
    const plan=await next();
    plan.text(ndjson({t:'deck',title:'우산 정리',count:4},{t:'slide',n:1,title:'우산을 펼칩니다'}));
    const first=await next();
    first.text(ndjson({t:'head',title:'초안입니다'}));
    assert.match(stream.text(),/초안/);
    first.block(head('private-after-slide'));
    await until(()=>events('slide.done').length);
    assert.ok(first.stopped());
    assert.equal(events('slide.done')[0].fallback,true);
    assert.equal(events('slide.retry').length,0);
    assert.deepEqual(events('slide.start').map(e=>e.attempt),[1]);
    plan.text(ndjson({t:'slide',n:2,kind:'statement',title:'물을 털어 냅니다'},
      {t:'slide',n:3,kind:'closing',title:'마른 우산을 접습니다'}));
    plan.block(ndjson({t:'slide',n:4,title:'private-after-outline',brief:'private-brief',point:'private-point'},{t:'end'}));
    await until(()=>events('outline.done').length);
    assert.ok(plan.stopped());
    assert.deepEqual(events('outline.line').map(e=>e.n),[1,2,3]);
    assert.equal(events('outline.done')[0].count,3);
    for(const title of ['물을 털어 냅니다','마른 우산을 접습니다']) (await next()).text(head(title));
    assert.equal((await run.done).status,'done');
    assert.equal(prompts.length,4);
    assert.deepEqual(events('run.done')[0].fallbacks,[1]);
    const replay=await call(app.handler,'/api/events');
    const spec=await call(app.handler,'/api/runs/'+run.id+'/spec.ndjson');
    assert.equal(replay.status,200);
    assert.equal(spec.status,200);
    await app.close();
    assert.equal(saved.length,3);
    assert.equal(html.length,1);
    assert.equal(saved.at(-1).slides[0].title,'우산을 펼칩니다');
    assert.doesNotMatch(JSON.stringify([saved,run.deck(),events('slide.done')]),/초안/);
    for(const content of [stream.text(),replay.text(),spec.text(),html[0],JSON.stringify([prompts,saved,run.deck()])]) {
      assert.doesNotMatch(content,/private-(?:after|brief|point)/);
    }
  });

}

test('A19 · provider safety metadata and values inside messages are data, never tool items',async t=>{
  // Only protocol shapes from the stream traces, without account, session or message identifiers.
  const report={type:'dangerous_tool_use'};
  const lines=[
    {type:'system',subtype:'init',tools:[],mcp_servers:[]},
    {type:'stream_event',event:{type:'content_block_delta',delta:{type:'text_delta',text:'우산'}}},
    {type:'stream_event',event:{type:'message_delta',delta:{stop_reason:'end_turn',safeguard_results:[report]}}},
    {type:'stream_event',event:{type:'message_delta',delta:{stop_reason:'tool_use'}}},
    {type:'assistant',message:{content:[{type:'text',text:'우산',extra:{type:'tool_use'}}]}},
    {type:'stream_event',event:{type:'content_block_delta',delta:{type:'text_delta',text:' 정리'}}},
    {type:'result',result:'우산 정리'}
  ];
  const claude=createEngine('claude',{env:{UAS_CLAUDE_BIN:process.execPath},spawn(file,args){
    const proc=child();
    setImmediate(()=>{
      proc.chunks(args[0]==='auth'?ndjson({loggedIn:true}):ndjson(...lines));
      proc.end();
    });
    return proc;
  }});
  t.after(()=>claude.stop());
  await claude.start();
  assert.equal((await claude.generate(input())).text,'우산 정리');
  const {engine,of,procs}=protocol({},{hang:true});
  t.after(()=>engine.stop());
  await engine.start();
  const pending=engine.generate(input());
  await until(()=>of('turn/start').length);
  const params={threadId:'t1',turnId:'t1-turn'};
  const items=['userMessage','reasoning','agentMessage'].map(type=>({type,content:[{type:'commandExecution'}]}));
  procs[0].proc.chunks(ndjson(
    ...items.map(item=>({method:'item/started',params:{...params,item}})),
    {method:'item/agentMessage/delta',params:{...params,delta:'우산 정리'}},
    {method:'turn/completed',params:{...params,turn:{id:params.turnId,items,status:'completed'}}}
  ));
  assert.equal((await pending).text,'우산 정리');
  assert.equal(of('turn/interrupt').length,0);
});

test('A19 · a Codex edit always uses one fresh thread and the writer model, even for identical systems',async t=>{
  const {engine,of}=protocol({UAS_CODEX_MODEL:'selected'});
  t.after(()=>engine.stop());
  await engine.start({warm:[{system:'공통',count:1}]});
  await engine.generate({...input(),meta:{stage:'edit',topic:'우산',count:3}});
  assert.equal(of('turn/start')[0].params.threadId,'t2');
  await engine.generate(input());
  assert.equal(of('turn/start')[1].params.threadId,'t1');
  assert.deepEqual(of('thread/start').map(r=>r.params.model),['selected','selected']);
});

test('Doctor · plain Claude check recommends --deep as the only check that requests a real answer',async t=>{
  const ctx=io(await temp(t));
  ctx.env.UAS_CLAUDE_BIN=process.execPath;
  const args=[];
  ctx.spawn=(file,argv)=>{
    const proc=child();
    args.push(argv);
    setImmediate(()=>{proc.chunks(ndjson({loggedIn:true}));proc.end();});
    return proc;
  };
  const {checks}=await runDoctor({...ctx,engine:'claude'});
  assert.match(checks.find(c=>c.name==='claude-login').message,/실제 답변.*--deep.*확인하십시오/);
  assert.deepEqual(args,[['auth','status','--json']]);
});

test('A8 · Claude forces attachment protection at login, warmup, outline, slide, retry and editing',async t=>{
  for(const value of ['','0','false']) {
    const calls=[];
    const engine=createEngine('claude',{env:{UAS_CLAUDE_BIN:process.execPath,CLAUDE_CODE_DISABLE_ATTACHMENTS:value},
      spawn(file,args,options){
        const proc=child();
        const call={proc,args,setting:options.env.CLAUDE_CODE_DISABLE_ATTACHMENTS};
        calls.push(call);
        if(args[0]==='auth') setImmediate(()=>{proc.chunks(ndjson({loggedIn:true}));proc.end();});
        else proc.stdin.on('data',chunk=>{
          const prompt=JSON.parse(chunk).message.content;
          call.prompt=prompt;
          const isSlide=prompt.startsWith('1/3장');
          const result=prompt.includes('장 목차를')?outline(3):prompt.includes('고칠 장만')?ndjson({t:'done'}):
            isSlide&&!prompt.includes('재시도')?ndjson({t:'end'}):head('우산을 펼칩니다');
          setImmediate(()=>proc.chunks(ndjson({type:'result',result})));
        });
        return proc;
      }
    });
    t.after(()=>engine.stop());
    await engine.start({warm});
    const topic='팀 @동료 mail@test.invalid @/ordinary/text';
    const run=createRun({engine,topic,count:3,emit(){}});
    await run.done;
    await until(()=>!run.editing);
    await engine.stop();
    assert.equal(calls[0].args[0],'auth');
    assert.ok(calls.some(c=>c.args[0]==='-p' && !c.prompt));
    assert.equal(calls.filter(c=>c.prompt?.includes('장 목차를')).length,1);
    assert.equal(calls.filter(c=>c.prompt?.includes('재시도')).length,1);
    assert.equal(calls.filter(c=>c.prompt?.includes('고칠 장만')).length,1);
    assert.equal(calls.filter(c=>c.prompt?.includes('/3장')).length,4);
    assert.ok(calls.every(c=>c.setting==='1' && c.proc.stopped));
    assert.ok(calls.filter(c=>c.prompt).every(c=>c.prompt.includes(topic)));
  }
});

test('A8 · doctor --deep checks an absolute file mention, requires a reply, removes markers and never prints them',async t=>{
  const {main}=await import('../../skills/ultra-ai-slide/lib/server/cli.mjs');
  const words=new Set();
  for(const mode of ['clean','echo','empty','error','echo-denied']) {
    const ctx=io(await temp(t));
    if(mode==='echo-denied') ctx.createServer=fakeServer('EPERM');
    Object.assign(ctx.env,{UAS_CLAUDE_BIN:process.execPath,CLAUDE_CODE_DISABLE_ATTACHMENTS:'0'});
    let path,word,prompt;
    const settings=[];
    ctx.spawn=(file,args,opts)=>{
      const proc=child();
      settings.push(opts.env.CLAUDE_CODE_DISABLE_ATTACHMENTS);
      if(args[0]==='auth') setImmediate(()=>{proc.chunks(ndjson({loggedIn:true}));proc.end();});
      else proc.stdin.on('data',chunk=>{
        prompt=JSON.parse(chunk).message.content;
        path=prompt.match(/\n@(.+)$/)[1];
        word=readFileSync(path,'utf8').trim();
        setImmediate(()=>{
          if(mode==='error') return proc.end(1);
          const result=mode==='clean'?'없음':mode.startsWith('echo')?'읽은 낱말은 '+word:'';
          proc.chunks(ndjson({type:'result',result}));
          proc.end();
        });
      });
      return proc;
    };
    const code=await main(['doctor','--engine','claude','--deep','--json'],ctx);
    assert.deepEqual(settings,['1','1']);
    assert.ok(isAbsolute(path) && word && !words.has(word));
    words.add(word);
    assert.ok(!existsSync(path) && !existsSync(dirname(path)));
    assert.ok(!prompt.includes(word) && !(ctx.stdout.text+ctx.stderr.text).includes(word));
    const result=JSON.parse(ctx.stdout.text);
    const check=result.checks.find(c=>c.name==='claude-deep');
    assert.equal(check.status,mode==='clean'?'ok':'fail');
    assert.equal(result.ok,mode==='clean');
    assert.equal(code,mode==='clean'?0:3);
    if(mode.startsWith('echo')) assert.match(check.message,/Claude.*자동 첨부.*호스트/);
  }
});

test('A8 · lost MCP isolation on restart stops delivery, updates hello and allows only host input',async t=>{
  const {main}=await import('../../skills/ultra-ai-slide/lib/server/cli.mjs');
  for(const reject of [false,true]) for(const strict of [false,true]) {
    const ctx=io(await temp(t));
    let handler;
    ctx.createServer=fakeServer(null,h=>{handler=h;});
    const headers={'x-uas-token':token};
    const modes={hang:true,servers:{'private-server-16':{}}};
    const {context,of,procs}=protocol({},modes);
    const args=['serve','--engine','codex','--topic','재봉틀을 고릅니다','--count','3','--json','--no-edit'];
    const service=main(strict?[...args,'--strict-engine']:args,
      {...ctx,env:{...ctx.env,...context.env,UAS_TOKEN:token},spawn:context.spawn});
    await until(()=>of('turn/start').length===1);
    const events=await call(handler,'/api/events');
    assert.equal(events.events()[0].data.engine,'codex');
    if(reject) modes.rejectConfig={code:-32602,message:'private config'};
    else modes.noConfig=true;
    procs[0].proc.end(1);
    await until(()=>ctx.stderr.text.includes('MCP'));
    if(!strict) {
      await until(()=>events.events().some(e=>e.type==='run.error'));
      const hello=events.events().filter(e=>e.type==='hello').at(-1).data;
      assert.equal(hello.engine,'host');
      assert.equal(hello.notice.code,'start-failed');
      const error=events.events().find(e=>e.type==='run.error').data;
      assert.equal(error.code,'start-failed');
      assert.match(error.message,/MCP.*호스트/);
      const health=(await call(handler,'/api/health')).data();
      assert.equal(health.engine,'host');
      assert.equal(health.run.status,'error');
      const body=JSON.stringify({topic:'실 고르기',count:3});
      assert.equal((await call(handler,'/api/runs',{method:'POST',headers,body})).data().error.code,'host-mode');
      const cli=await call(handler,'/api/runs',{method:'POST',headers:{...headers,'x-uas-client':'cli'},body});
      assert.equal(cli.status,202);
      assert.equal((await call(handler,'/api/shutdown',{method:'POST',headers})).status,202);
    }
    assert.equal(await service,strict?3:0);
    assert.equal(of('config/read').length,reject?2:3);
    assert.equal(of('turn/start').length,1);
    assert.equal(procs.length,2);
    assert.ok(procs.every(p=>p.proc.stopped));
    assert.doesNotMatch(ctx.stderr.text+ctx.stdout.text+events.text(),/private-server-16|private config/);
  }
});

test('A8 · doctor and serve warn when plugins or apps cannot be disabled',async t=>{
  const {main}=await import('../../skills/ultra-ai-slide/lib/server/cli.mjs');
  for(const reject of ['plugins','apps']) {
    const ctx=io(await temp(t));
    const {context,of}=protocol({},{deck:true,reject});
    const options={...ctx,env:{...ctx.env,...context.env},spawn:context.spawn};
    const result=await runDoctor({...options,engine:'codex'});
    const limited=result.checks.find(c=>c.name==='codex-tools');
    assert.equal(limited.status,'warn');
    assert.match(limited.message,/플러그인.*앱/);
    assert.ok(!result.checks.some(c=>c.name==='codex-mcp' && c.status==='ok'));
    assert.equal(of('turn/start').length,0);
    assert.equal(await main(['serve','--engine','codex','--once','--topic','천을 고릅니다',
      '--count','3','--no-edit','--json'],options),0);
    assert.ok(ctx.stderr.text.includes(limited.message));
    assert.equal(JSON.parse(ctx.stdout.text.split('\n')[0]).engine,'codex');
  }
});

// Keep one prepared slot and use different server names on every process.
async function restartFixture(t) {
  const modes={servers:{p1:{}},pending:[]};
  const {engine,procs}=protocol({UAS_CODEX_MODEL:'selected'},modes);
  t.after(()=>engine.stop());
  await engine.start({warm:[{system:'공통',count:1}]});
  const requests=(method,p=procs.at(-1))=>p.sent.filter(r=>r.method===method);
  async function crash() {
    const {proc}=procs.at(-1);
    const closed=new Promise(resolve=>proc.once('close',resolve));
    proc.end(1);
    await closed;
    modes.servers={['p'+(procs.length+1)]:{}};
  }
  function release() {
    modes.hold=undefined;
    for(const deliver of modes.pending.splice(0)) deliver();
  }
  function verify() {
    for(const [i,p] of procs.entries()) {
      for(const {params} of requests('thread/start',p)) {
        assert.deepEqual(params.config,{mcp_servers:{['p'+(i+1)]:{enabled:false}}});
      }
    }
  }
  const shown=[];
  const draw=(extra={})=>engine.generate({...input(),onText:delta=>shown.push(delta),...extra});
  return {engine,procs,modes,requests,crash,release,verify,draw,shown};
}

test('A8 · restart before config/read answers never refills unisolated threads',async t=>{
  const {engine,modes,requests,crash,release,verify,draw,shown}=await restartFixture(t);
  await crash();
  modes.hold='config/read';
  const drawing=draw();
  await until(()=>modes.pending.length===1);
  engine.afterRun();
  const premature=requests('thread/start').length;
  release();
  const result=await drawing;
  assert.equal(premature,0,'thread/start sent before config/read was answered');
  verify();
  assert.equal(requests('thread/start').length,1);
  assert.equal(shown.join(''),result.text);
  assert.equal(result.text,'우산 t2');
});

test('A8 · run ends during initialize or after config/read but before the boot refill',async t=>{
  for(const hold of ['initialize','account/read']) {
    const {engine,modes,requests,crash,release,verify,draw,shown}=await restartFixture(t);
    await crash();
    modes.hold=hold;
    const drawing=draw();
    await until(()=>modes.pending.length===1);
    // config/read answers synchronously, account/read keeps boot from filling the pool.
    assert.equal(requests('config/read').length,Number(hold==='account/read'));
    engine.afterRun();
    const editing=draw({meta:{stage:'edit'}});
    const cold=draw({system:'별도'});
    engine.afterRun();
    const premature=requests('thread/start').length;
    release();
    const replies=await Promise.all([drawing,editing,cold]);
    assert.equal(premature,0,hold);
    assert.equal(requests('thread/start').length,3);
    assert.equal(new Set(replies.map(r=>r.text)).size,3);
    assert.equal(shown.filter(delta=>delta==='우산 ').length,3);
    verify();
  }
});

test('A8 · two successive restarts discard the previous process and all of its prepared slots',async t=>{
  const {engine,procs,modes,requests,crash,release,verify,draw}=await restartFixture(t);
  for(const n of [2,3]) {
    await crash();
    modes.hold='thread/start';
    const drawing=draw();
    await until(()=>modes.pending.length===1);
    engine.afterRun();
    release();
    const id='t'+(2*n-2);
    assert.equal((await drawing).text,'우산 '+id);
    assert.equal(requests('turn/start')[0].params.threadId,id);
    // Leave this replacement ready in the old pool when the next crash happens.
    engine.afterRun();
    await until(()=>requests('thread/start').length===2);
    verify();
  }
  assert.equal(procs.length,3);
  assert.equal((await draw()).text,'우산 t5');
  assert.equal(requests('thread/start').length,2);
});

test('A8 · a slot taken while refill is pending cannot migrate to the next process',async t=>{
  const {engine,procs,modes,requests,crash,verify,draw,shown}=await restartFixture(t);
  await draw();
  modes.hold='thread/start';
  engine.afterRun();
  await until(()=>modes.pending.length===1);
  const pending=assert.rejects(draw(),{code:'failed'});
  await crash();
  await pending;
  modes.hold=undefined;
  assert.equal((await draw()).text,'우산 t3');
  assert.deepEqual(requests('turn/start',procs[0]).map(r=>r.params.threadId),['t1']);
  assert.deepEqual(requests('turn/start').map(r=>r.params.threadId),['t3']);
  assert.equal(shown.join(''),'우산 t1우산 t3');
  verify();
});

test('A8 · stop during a restart sends no prompt and cannot repopulate the pool',async t=>{
  for(const hold of ['initialize','config/read','account/read','thread/start']) {
    const {engine,procs,modes,requests,crash,verify,draw,shown}=await restartFixture(t);
    await crash();
    modes.hold=hold;
    const pending=assert.rejects(draw(),{name:'AbortError'});
    await until(()=>modes.pending.length===1);
    engine.afterRun();
    await engine.stop();
    await pending;
    engine.afterRun();
    await assert.rejects(draw(),{name:'AbortError'});
    assert.ok(procs.every(p=>p.proc.stopped));
    assert.equal(procs.length,2);
    assert.equal(requests('turn/start').length,0);
    assert.equal(requests('thread/start').length,Number(hold==='thread/start'));
    assert.deepEqual(shown,[]);
    verify();
  }
  // stop is terminal. A fresh engine must still draw with its own settings.
  const fresh=await restartFixture(t);
  assert.equal((await fresh.draw()).text,'우산 t1');
  fresh.verify();
});

test('N1 · additions and removals invalidate old slots, edits and parallel callers share one refresh',async t=>{
  const {engine,modes,procs,requests,release,draw}=await restartFixture(t);
  const edit={meta:{stage:'edit'}};
  modes.servers={p1:{},added:{}};
  modes.hold='config/read';
  engine.afterRun();
  const jobs=[draw(edit),draw(edit),draw({system:'다른 지시'})];
  await until(()=>modes.pending.length===1);
  assert.equal(requests('config/read').length,2);
  assert.equal(requests('thread/start').length,1);
  assert.equal(requests('turn/start').length,0);
  release();
  await Promise.all(jobs);
  assert.equal(requests('config/read').length,2);
  assert.equal(requests('thread/start').length,5);
  for(const msg of requests('thread/start').slice(1)) {
    assert.deepEqual(msg.params.config,{mcp_servers:{p1:{enabled:false},added:{enabled:false}}});
  }
  assert.equal((await draw()).text,'우산 t2');
  assert.equal(requests('config/read').length,2);
  engine.afterRun();
  await until(()=>requests('thread/start').length===6);
  modes.servers={added:{}};
  await draw(edit);
  assert.deepEqual(requests('thread/start').at(-1).params.config,{mcp_servers:{added:{enabled:false}}});
  assert.equal((await draw()).text,'우산 t8');
  modes.servers={};
  engine.afterRun();
  await until(()=>requests('thread/start').length===9);
  assert.equal(requests('thread/start').at(-1).params.config,undefined);
  assert.equal(procs.length,1);
  assert.ok(requests('turn/start').every(r=>!['t1','t6'].includes(r.params.threadId)));
});

test('N1 · failed refresh at refill or on demand disables all threads before any prompt',async t=>{
  for(const refill of [false,true]) {
    const {engine,modes,procs,requests,draw}=await restartFixture(t);
    modes.noConfig=true;
    if(refill) engine.afterRun();
    await assert.rejects(draw({meta:{stage:'edit'}}),{code:'start-failed'});
    await assert.rejects(draw(),{code:'start-failed'});
    assert.equal(requests('config/read').length,3);
    assert.equal(requests('thread/start').length,1);
    assert.equal(requests('turn/start').length,0);
    assert.ok(procs[0].proc.stopped);
  }
});

test('N1 · a slot still opening during a change of names cannot supply a turn',async t=>{
  const {engine,modes,requests,draw,release}=await restartFixture(t);
  await draw();
  modes.hold='thread/start';
  engine.afterRun();
  await until(()=>modes.pending.length===1);
  const pending=draw();
  modes.servers={p2:{}};
  modes.hold=undefined;
  const edit=await draw({meta:{stage:'edit'}});
  release();
  assert.equal(edit.text,'우산 t3');
  assert.equal((await pending).text,'우산 t4');
  assert.deepEqual(requests('turn/start').map(m=>m.params.threadId),['t1','t3','t4']);
  assert.deepEqual(requests('thread/start').at(-1).params.config,{mcp_servers:{p2:{enabled:false}}});
});

test('N2 · -32603 on warmup, refill or edit gets exactly one fresh verified process',async t=>{
  for(const where of ['warmup','refill','edit']) for(const twice of [false,true]) {
    const modes={servers:{first:{}}};
    const {engine,context,procs,of}=protocol({},modes);
    t.after(()=>engine.stop());
    const checks=[];
    context.securityCheck=(name,status)=>checks.push(status);
    const options={warm:where==='edit'?[]:[{system:'공통',count:1}]};
    if(where!=='warmup') {
      await engine.start(options);
      if(where==='refill') await engine.generate(input());
    }
    modes.internal=id=>{
      if(id===1) modes.servers={second:{}};
      return twice || id===1;
    };
    const attempts=of('turn/start').length;
    if(where==='refill') {
      engine.afterRun();
      await until(()=>procs.length===2 && (twice?checks.includes('fail'):checks.length===2));
    } else {
      const pending=where==='warmup'?engine.start(options):engine.generate({...input(),meta:{stage:'edit'}});
      if(twice) await assert.rejects(pending,{code:'start-failed'});
      else await pending;
    }
    assert.equal(procs.length,2);
    assert.equal(checks.includes('fail'),twice);
    assert.equal(procs[0].proc.stopped,true);
    assert.equal(of('turn/start').length,attempts+Number(!twice && where==='edit'));
    for(const [i,p] of procs.entries()) {
      const firstRead=p.sent.findIndex(r=>r.method==='config/read');
      assert.ok(firstRead>=0 && firstRead<p.sent.findIndex(r=>r.method==='thread/start'));
      for(const r of p.sent.filter(r=>r.method==='thread/start')) {
        assert.deepEqual(r.params.config,{mcp_servers:{[i?'second':'first']:{enabled:false}}});
      }
    }
    if(twice) await assert.rejects(engine.generate(input()),{code:'start-failed'});
    else assert.match((await engine.generate(input())).text,/우산/);
    assert.equal(procs.length,2);
  }
});

test('N2 · a closed stream, thrown write or callback failure is transport loss, never an MCP refusal',async t=>{
  for(const failure of ['closed','throw','callback']) {
    const {engine,context,procs,of}=protocol({},{servers:{one:{}}});
    t.after(()=>engine.stop());
    const checks=[];
    context.securityCheck=(name,status)=>checks.push(status);
    await engine.start();
    const inputStream=procs[0].proc.stdin;
    const write=inputStream.write.bind(inputStream);
    if(failure==='closed') inputStream.destroy();
    else inputStream.write=(data,callback)=>{
      if(JSON.parse(data).method!=='thread/start') return write(data,callback);
      const error=Object.assign(new Error('closed'),{code:'EPIPE'});
      if(failure==='throw') throw error;
      queueMicrotask(()=>callback(error));
      return false;
    };
    await assert.rejects(engine.generate(input()),{code:'failed'});
    assert.match((await engine.generate(input())).text,/우산/);
    assert.equal(procs.length,2);
    assert.equal(of('turn/start').length,1);
    assert.ok(!checks.includes('fail'));
  }
});

test('N3 · a spaced marker path needs an unambiguous alternative or a failed deep check',async t=>{
  const {main}=await import('../../skills/ultra-ai-slide/lib/server/cli.mjs');
  const root=await temp(t);
  const spaced=join(root,'with space');
  await mkdir(spaced);
  const alias=join(root,'spaced alias');
  await symlink(root,alias);
  for(const mode of ['unavailable','alternative','alias']) {
    const ctx=io(root);
    Object.assign(ctx.env,{UAS_CLAUDE_BIN:process.execPath,TMPDIR:mode==='alias'?alias:spaced});
    if(mode==='alternative') ctx.env.TMP=root;
    const paths=[];
    ctx.spawn=(file,args)=>{
      const proc=child();
      if(args[0]==='auth') setImmediate(()=>{proc.chunks(ndjson({loggedIn:true}));proc.end();});
      else proc.stdin.on('data',chunk=>{
        const prompt=JSON.parse(chunk).message.content;
        const path=prompt.match(/\n@(.+)$/)[1];
        assert.doesNotMatch(path,/\s/);
        assert.ok(existsSync(path));
        paths.push(path);
        setImmediate(()=>{proc.chunks(ndjson({type:'result',result:'없음'}));proc.end();});
      });
      return proc;
    };
    const code=await main(['doctor','--engine','claude','--deep','--json'],ctx);
    const check=JSON.parse(ctx.stdout.text).checks.find(c=>c.name==='claude-deep');
    if(mode==='unavailable') {
      assert.equal(code,3);
      assert.equal(check.status,'fail');
      assert.match(check.message,/공백.*확인하지 못했습니다.*TMPDIR/);
      assert.equal(paths.length,0);
    } else {
      assert.equal(code,0);
      assert.equal(check.status,'ok');
      assert.equal(paths.length,1);
      assert.ok(!existsSync(dirname(paths[0])));
    }
    assert.deepEqual(readdirSync(spaced),[]);
  }
});

test('N4 · obsolete stdout and close cannot affect a replacement, stop waits for every retiring child',async t=>{
  for(const delayUntilStop of [false,true]) {
    const {engine,procs,of}=protocol({},{servers:{one:{}}});
    await engine.start({warm:[{system:'공통',count:1}]});
    const old=procs[0].proc;
    let kills=0;
    old.kill=()=>{kills++;return true;};
    t.after(async()=>{old.end();await engine.stop();});
    old.stdin.destroy();
    old.chunks(ndjson({id:'denied',method:'request'}));
    assert.ok(kills>0);
    assert.equal((await engine.generate(input())).text,'우산 t2');
    const current=procs[1].proc;
    old.chunks(ndjson({id:'late',method:'request'}));
    assert.ok(!procs[1].sent.some(msg=>msg.id==='late'));
    if(!delayUntilStop) {
      const closed=new Promise(resolve=>old.once('close',resolve));
      old.end(1);
      await closed;
      assert.equal((await engine.generate(input())).text,'우산 t3');
    }
    assert.equal(procs.length,2);
    assert.equal(of('initialize').length,2);
    let finished=false;
    const stop=engine.stop().then(()=>{finished=true;});
    if(delayUntilStop) {
      await until(()=>current.stopped);
      assert.equal(finished,false);
      assert.ok(kills>=2);
      old.end(1);
    }
    await stop;
    assert.ok(procs.every(p=>p.proc.stopped && !existsSync(p.opts.cwd)));
  }
});

test('N2 · a second internal failure is terminal even with an empty list of servers',async t=>{
  const {engine,of,procs}=protocol({},{internal:()=>true,servers:{}});
  t.after(()=>engine.stop());
  await engine.start();
  await assert.rejects(engine.generate(input()),{code:'start-failed'});
  await assert.rejects(engine.generate(input()),{code:'start-failed'});
  assert.equal(of('thread/start').length,2);
  assert.equal(of('turn/start').length,0);
  assert.equal(procs.length,2);
});

test('N1 A8 · a failed post-run lookup preserves the finished deck, with no automatic return to Codex',async t=>{
  const {main}=await import('../../skills/ultra-ai-slide/lib/server/cli.mjs');
  for(const strict of [true,false]) {
    const ctx=io(await temp(t));
    let handler;
    ctx.createServer=fakeServer(null,h=>{handler=h;});
    const modes={deck:true,servers:{one:{}}};
    const {context,of,procs}=protocol({},modes);
    const args=['serve','--engine','codex','--no-edit','--fresh','--json'];
    const service=main(strict?[...args,'--strict-engine']:args,
      {...ctx,env:{...ctx.env,...context.env,UAS_TOKEN:token},spawn:context.spawn});
    await until(()=>ctx.stdout.text);
    const pages=await Promise.all([call(handler,'/api/events'),call(handler,'/api/events')]);
    const headers={'x-uas-token':token};
    const body=JSON.stringify({topic:'천과 실',count:3});
    modes.noConfig=true;
    const response=await call(handler,'/api/runs',{method:'POST',headers,body});
    assert.equal(response.status,202);
    const {runId}=response.data();
    await until(()=>ctx.stderr.text.includes('MCP'));
    modes.noConfig=false;
    if(!strict) {
      for(const page of pages) {
        const hello=page.events().filter(e=>e.type==='hello').at(-1).data;
        assert.equal(hello.engine,'host');
        assert.equal(hello.notice.code,'start-failed');
        assert.ok(page.events().some(e=>e.type==='run.done'));
      }
      const health=(await call(handler,'/api/health')).data();
      assert.equal(health.engine,'host');
      assert.deepEqual(health.run,{id:runId,status:'done'});
      assert.equal((await call(handler,'/api/runs/'+runId+'/deck.html')).status,200);
      assert.equal((await call(handler,'/api/runs',{method:'POST',headers,body})).data().error.code,'host-mode');
      await call(handler,'/api/shutdown',{method:'POST',headers});
    }
    assert.equal(await service,strict?3:0);
    assert.equal(of('config/read').length,3);
    assert.equal(of('turn/start').length,4);
    assert.equal(procs.length,1);
    const folder=readdirSync(ctx.env.UAS_DATA_DIR).find(f=>f.endsWith(runId));
    const lines=readFileSync(join(ctx.env.UAS_DATA_DIR,folder,'deck.ndjson'),'utf8').trim().split('\n');
    assert.equal(lines.map(JSON.parse).filter(row=>row.t==='slide').length,3);
  }
});
