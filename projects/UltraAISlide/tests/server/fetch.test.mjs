import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, readdir, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { writeState } from '../../skills/ultra-ai-slide/lib/server/state.mjs';
import { main } from '../../skills/ultra-ai-slide/lib/server/cli.mjs';
import { temp, io, fakeServer, transport, until, outline, head, spec, token } from './helpers.mjs';

const output = ctx => ctx.stdout.text.trim().split('\n').map(row=>JSON.parse(row));
async function host(t,extra=[]) {
  const dir=await temp(t);
  const server=io(dir);
  let handler;
  server.createServer=fakeServer(null,h=>{handler=h;});
  const service=main(['serve','--engine','host','--json',...extra],server);
  await until(()=>server.stdout.text);
  const request=transport(handler);
  async function invoke(args,input='',expected=0,overrides={}) {
    const ctx=Object.assign(io(dir,input),{request},overrides);
    const code=await main(args,ctx);
    assert.equal(code,expected,args.join(' '));
    return ctx;
  }
  return {dir,server,service,invoke,request};
}
test('A11 · topic file, count, ready and done carry the same ID and report fallback numbers',async t=>{
  const dir=await temp(t);
  const topic='우산을 "한 곳"에 둡니다. $x \`문구\`';
  await writeFile(join(dir,'topic.txt'),'  '+topic+'\n');
  const ctx=io(dir);
  ctx.env.UAS_MOCK_FAIL='3!';
  const args=['serve','--engine','mock','--once','--topic-file','topic.txt','--count','3','--json'];
  assert.equal(await main(args,ctx),0);
  const [ready,done]=output(ctx);
  assert.equal(ready.topic,topic);
  assert.ok(ready.runId);
  assert.equal(done.runId,ready.runId);
  assert.deepEqual(done.fallbacks,[3]);
  assert.equal(await main([...args,'--topic','우산'],io(dir)),2);
  for (const bad of [' \n ',Buffer.from([0xff,0xff])]) {
    await writeFile(join(dir,'topic.txt'),bad);
    assert.equal(await main(args,io(dir)),2);
  }
  await writeFile(join(dir,'topic.txt'),'가'.repeat(240));
  const long=io(dir);
  assert.equal(await main(args,long),0);
  assert.ok(output(long)[0].topic.length<=200);
});
test('A11 · build fills missing slides, refuses existing HTML or PPTX and protects links',async t=>{
  const dir=await temp(t);
  const args=['build','-','--out','built.html','--pptx','built.pptx','--json'];
  const text=spec.replace('"count":1','"count":3');
  const pptx=join(dir,'built.pptx');
  await writeFile(pptx,'원본');
  const existing=io(dir,text);
  assert.equal(await main(args,existing),2);
  assert.match(existing.stderr.text,/--overwrite/);
  assert.deepEqual(await readdir(dir),['built.pptx']);
  assert.equal(await readFile(pptx,'utf8'),'원본');
  const ctx=io(dir,text);
  assert.equal(await main([...args,'--overwrite'],ctx),0);
  assert.deepEqual(output(ctx)[0].fallbacks,[2,3]);
  assert.equal(await main(['build','-','--out','built.html'],io(dir,spec)),2);
  await symlink(pptx,join(dir,'alias.html'));
  assert.equal(await main(['build','-','--out','alias.html'],io(dir,spec)),2);
});
test('A10 A11 · fetch an older run by ID, matching HTML and PPTX, unknown ID, collision and denied connect',async t=>{
  const {dir,invoke,request,service}=await host(t);
  const a=output(await invoke(['push','--json','-'],spec))[0];
  const b=output(await invoke(['push','--json','--outline','-'],outline(3)))[0];
  assert.ok(a.runId && b.runId && a.runId!==b.runId);
  const args=['fetch','--run',a.runId,'--out','earlier.html','--pptx','earlier.pptx','--port','4210'];
  const fetched=output(await invoke(args))[0];
  assert.deepEqual(fetched,{event:'fetched',runId:a.runId,out:join(dir,'earlier.html'),pptx:join(dir,'earlier.pptx'),slides:1,fallbacks:[]});
  assert.ok((await readFile(fetched.out,'utf8')).includes('우산을 펼칩니다'));
  assert.equal((await readFile(fetched.pptx)).subarray(0,2).toString(),'PK');
  await invoke(args,'',2);
  await invoke([...args,'--overwrite']);
  await invoke(['fetch','--run','absent','--out','missing.html'],'',6);
  await invoke(['fetch','--run',b.runId,'--out','late.html','--wait','0'],'',6);
  for(const code of ['EPERM','EACCES']) {
    const ctx=await invoke(['fetch','--run',a.runId,'--out','blocked.html'],'',4,{
      request:opts=>opts.binary ? Promise.reject(Object.assign(new Error(),{code})) : request(opts)
    });
    assert.match(ctx.stderr.text,/승인.*build/);
  }
  assert.ok(!(await readdir(dir)).some(f=>['missing.html','blocked.html','late.html'].includes(f)));
  await invoke(['stop']);
  assert.equal(await service,0);
});
test('A10 · wait, finish, revise between downloads and retry the pair',async t=>{
  const {invoke,request,service,server}=await host(t);
  assert.equal(output(server)[0].runId,null);
  const {runId}=output(await invoke(['push','--outline','--json','-'],outline(3)))[0];
  let clock=0;
  let reads=0;
  const response=await invoke(['fetch','--run',runId,'--out','wait.html','--pptx','wait.pptx','--wait','2'],'',0,{
    now:()=>clock,
    sleep:async ms=>{
      clock+=ms;
      if (clock===500) await invoke(['push','--finish']);
    },
    request:async opts=>{
      if(opts.path.endsWith('deck.pptx') && ++reads===1) {
        await invoke(['push','--slide','2','-'],head('다시 만든 장입니다'));
      }
      return request(opts);
    }
  });
  assert.equal(reads,2);
  const [result]=output(response);
  assert.deepEqual(result.fallbacks,[1,3]);
  assert.ok((await readFile(result.out,'utf8')).includes('다시 만든 장입니다'));
  await invoke(['stop']);
  assert.equal(await service,0);
  assert.deepEqual(output(server).slice(1).map(row=>[row.runId,row.fallbacks]),[[runId,[1,2,3]],[runId,[1,3]]]);
});
test('A10 A11 · --out allows same-run corrections and refuses a different run or an external replacement',async t=>{
  for(const replace of [false,true]) {
    const {dir,invoke,server,service}=await host(t,['--out','live.html']);
    const path=join(dir,'live.html');
    await invoke(['push','-'],spec);
    await until(()=>server.stdout.text.trim().split('\n').length===2);
    await invoke(['push','--slide','1','-'],head('수정본입니다'));
    await until(()=>server.stdout.text.trim().split('\n').length===3);
    assert.ok((await readFile(path,'utf8')).includes('수정본입니다'));
    if (replace) await writeFile(path,'다른 파일');
    const before=await readFile(path,'utf8');
    if (replace) await invoke(['push','--slide','1','-'],head('또 바꿉니다'));
    else await invoke(['push','-'],spec);
    await until(()=>server.stdout.text.trim().split('\n').length===4);
    assert.equal(output(server).at(-1).out,null);
    await invoke(['stop']);
    assert.equal(await service,0);
    assert.match(server.stderr.text,/--overwrite/);
    assert.ok((await readFile(path,'utf8'))===before);
    const retry=io(dir);
    assert.equal(await main(['serve','--engine','host','--out','live.html','--once'],retry),2);
  }
});

test('A10 · fetch locates a retained run on another server, never using the newest folder',async t=>{
  const {dir,invoke,request,service,server}=await host(t);
  const {runId}=output(await invoke(['push','--json','-'],spec))[0];
  await invoke(['push','-'],spec.replace('우산을 펼칩니다','젖은 우산을 말립니다'));
  const info=await request({port:4210,path:'/api/health'});
  await writeState({instanceId:'other',port:4211,url:'http://127.0.0.1:4211/',pid:process.pid,token,
    startedAt:Date.now()+1000,dataDir:null},server.env);
  const visited=[];
  const response=await invoke(['fetch','--run',runId,'--out','selected.html'],'',0,{
    async request(opts){
      if(opts.binary) visited.push(opts.port);
      if(opts.port===4210) return request(opts);
      if(!opts.binary) return {...info,instanceId:'other'};
      throw Object.assign(new Error(),{code:'not-found'});
    }
  });
  assert.deepEqual(visited,[4211,4210]);
  assert.equal(output(response)[0].runId,runId);
  assert.ok((await readFile(join(dir,'selected.html'),'utf8')).includes('우산을 펼칩니다'));
  await invoke(['stop','--port','4210']);
  assert.equal(await service,0);
});
test('A10 · cancelled and failed runs return 6 immediately, timeout has a distinct message',async t=>{
  const {invoke,request,service}=await host(t);
  const {runId}=output(await invoke(['push','--outline','--json','-'],outline(1)))[0];
  const args=['fetch','--run',runId,'--out','unused.html'];
  let ms=0;
  const waiting=await invoke([...args,'--wait','1'],'',6,{now:()=>ms,sleep:async n=>{ms+=n;}});
  assert.equal(ms,1000);
  assert.match(waiting.stderr.text,/아직/);
  for(const status of ['cancelled','error']) {
    const stopped=await invoke(args,'',6,{
      request:async opts=>({...await request(opts),run:{id:runId,status}}),sleep:async n=>{ms+=n;}
    });
    assert.match(stopped.stderr.text,/취소/);
    assert.equal(ms,1000);
  }
  await invoke(['stop']);
  assert.equal(await service,0);
});
