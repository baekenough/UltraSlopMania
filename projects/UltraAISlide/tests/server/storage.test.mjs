import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { chmod, lstat, mkdir, readFile, readdir, symlink, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { openStore } from '../../skills/ultra-ai-slide/lib/server/store.mjs';
import { readStates, writeState, removeState } from '../../skills/ultra-ai-slide/lib/server/state.mjs';
import { createApp } from '../../skills/ultra-ai-slide/lib/server/http.mjs';
import { createEngine } from '../../skills/ultra-ai-slide/lib/server/engines/index.mjs';
import { idleTimer } from '../../skills/ultra-ai-slide/lib/server/listen.mjs';
import { main } from '../../skills/ultra-ai-slide/lib/server/cli.mjs';
import { appOptions,temp,io,envFor,outline,head,spec,token,until,transport,fakeServer,call } from './helpers.mjs';

const engine = () => createEngine('host',{env:{}});
const load = dir => openStore({env:envFor(dir),home:dir});
const age=12*60*60*1000;
async function fingerprint(path) {
  const {ino,mtimeNs}=await lstat(path,{bigint:true});
  const hash=createHash('sha256').update(await readFile(path)).digest('hex');
  return {ino,mtimeNs,hash};
}

test('A13 · each slide saves atomically, missing slides restore as fallbacks, expired decks ignored',async t=>{
  const dir=await temp(t);
  const store=await load(dir);
  const saves=[];
  const app=createApp({...appOptions,engine:engine(),store:{
    ...store,save(id,deck){ saves.push(deck); return store.save(id,deck); }
  }});
  const run=app.startRun({topic:'우산',count:3});
  run.push({source:'outline',writer:'outline'},outline(3),true);
  run.push({source:'slide',n:2,writer:'two'},head('두 번째 우산'),true);
  run.push({source:'slide',n:3,writer:'three'},head('세 번째 우산'),true);
  run.push({source:'slide',n:1,writer:'one'},'{"t":"head","title":"쓰는 중"}',false);
  await app.close();
  assert.equal(saves.length,2);
  assert.equal(saves[0].slides.filter(s=>s.complete).length,1);
  const [name]=await readdir(store.dir);
  assert.match(name,/^\d{8}-\d{6}-/);
  const folder=join(store.dir,name);
  assert.deepEqual(await readdir(folder),['deck.ndjson']);
  const fresh=await load(dir);
  const saved=await fresh.loadLatest(age);
  const {deck}=saved;
  assert.equal(deck.slides[0].fallback,true);
  assert.equal(deck.slides[1].title,'두 번째 우산');
  assert.equal(deck.slides[2].title,'세 번째 우산');
  const reopened=createApp({...appOptions,engine:engine(),store:fresh});
  const restored=reopened.restore(saved);
  assert.equal(restored.status,'done');
  const stream=await call(reopened.handler,'/api/events');
  assert.ok(stream.events()[1].data.restored);
  assert.deepEqual(stream.events().at(-1).data.fallbacks,[1]);
  await reopened.close();
  await utimes(join(folder,'deck.ndjson'),new Date(0),new Date(0));
  assert.equal(await fresh.loadLatest(age),null);
});
test('A13 · stop engine, reopen as host, correct in original folder, replace both HTMLs and NDJSON',async t=>{
  const dir=await temp(t);
  async function serve(name,topic) {
    const ctx=io(dir);
    let handler;
    ctx.createServer=fakeServer(null,h=>{handler=h;});
    const service=main(['serve','--engine',name,'--count','3','--out','out.html','--json',...(topic?['--topic',topic]:['--overwrite'])],ctx);
    await until(()=>ctx.stdout.text.includes(topic?'"event":"done"':'"event":"ready"'));
    const send=async(args,input)=>{
      const client=io(dir,input);
      client.request=transport(handler);
      assert.equal(await main(args,client),0);
    };
    return {ctx,send,service};
  }
  const first=await serve('mock','공용 우산');
  await first.send(['stop']);
  assert.equal(await first.service,0);
  assert.deepEqual(await readStates(first.ctx.env),[]);
  const root=first.ctx.env.UAS_DATA_DIR;
  const [name]=await readdir(root);
  const folder=join(root,name);
  const files=[join(folder,'deck.html'),join(folder,'deck.ndjson'),join(dir,'out.html')];
  const changed='새 손잡이를 달았습니다';
  for(const path of files) assert.ok(!(await readFile(path,'utf8')).includes(changed));
  const before=await Promise.all(files.map(fingerprint));
  const second=await serve('host');
  assert.deepEqual(await Promise.all(files.map(fingerprint)),before);
  assert.equal(second.ctx.stdout.text.trim().split('\n').length,1);
  await second.send(['push','--slide','2','-'],head(changed));
  await second.send(['stop']);
  assert.equal(await second.service,0);
  assert.equal(second.ctx.stdout.text.trim().split('\n').length,2);
  assert.deepEqual(await readdir(root),[name]);
  for(const path of files) assert.ok((await readFile(path,'utf8')).includes(changed));
});
test('A13 · unsafe settings or skill paths refused, including aliases, deck symlinks ignored',async t=>{
  const dir=await temp(t);
  const check=path=>assert.rejects(openStore({dir:path,env:{},home:dir}),{name:'UsageError'});
  for(const segment of ['.agents','.claude','.codex']) await check(join(dir,segment,'data'));
  await check('skills/ultra-ai-slide/output');
  await symlink(join(process.cwd(),'skills/ultra-ai-slide'),join(dir,'alias'));
  await check(join(dir,'alias','out'));
  const store=await load(dir);
  const other=join(dir,'other');
  await mkdir(other);
  await writeFile(join(other,'deck.ndjson'),spec);
  await symlink(other,join(store.dir,'20260222-133333-link'));
  const real=join(store.dir,'20260222-133334-dir');
  await mkdir(real);
  await symlink(join(other,'deck.ndjson'),join(real,'deck.ndjson'));
  assert.equal(await store.loadLatest(age),null);
});
test('A13 · temp fallback is per user, mode 0700, rejects planted link and 0777',async t=>{
  const base=await temp(t);
  const previous=process.env.TMPDIR;
  try {
    for (const kind of ['link','public','normal']) {
      const dir=join(base,kind);
      await mkdir(dir);
      process.env.TMPDIR=dir;
      const home=join(dir,'file');
      await writeFile(home,'unavailable');
      const fallback=join(dir,'ultra-ai-slide-decks-'+(process.getuid?.() ?? 'local'));
      if (kind==='link') await symlink(dir,fallback);
      if (kind==='public') {
        await mkdir(fallback);
        await chmod(fallback,0o777);
      }
      const opened=openStore({env:{},home});
      if (kind==='normal') {
        assert.equal((await opened).dir,fallback);
        const stat=await lstat(fallback);
        assert.equal(stat.mode & 0o777,0o700);
        assert.ok(stat.isDirectory());
      } else await assert.rejects(opened,/안전하지 않습니다/);
    }
  } finally {
    if(previous===undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR=previous;
  }
});
test('A13 · state files enforce mode, live pids, owner and no links',async t=>{
  const dir=await temp(t);
  const env=envFor(dir);
  const path=env.UAS_STATE_DIR;
  const state={url:'http://127.0.0.1:4210/',port:4210,token,instanceId:'current',pid:process.pid,startedAt:1,dataDir:dir};
  await writeState(state,env);
  await writeState({...state,instanceId:'new',startedAt:2},env);
  await writeState({...state,instanceId:'dead',pid:2147483647},env);
  const file=join(path,'current.json');
  assert.equal((await lstat(path)).mode & 0o777,0o700);
  assert.equal((await lstat(file)).mode & 0o777,0o600);
  await symlink(file,join(path,'link.json'));
  assert.deepEqual((await readStates(env)).map(s=>s.instanceId),['new','current']);
  await removeState('new',env);
  await chmod(file,0o644);
  assert.equal((await readStates(env)).length,0);
  await chmod(path,0o755);
  await assert.rejects(writeState({...state,instanceId:'extra'},env));
  const alias=join(dir,'alias');
  await symlink(path,alias);
  await assert.rejects(writeState(state,{UAS_STATE_DIR:alias}));
});
test('A13 · idle clock suspends for runs and open requests, SSE or zero disables exit',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  let exits=0;
  const idle=idleTimer(1,()=>exits++);
  const stream=new EventEmitter();
  idle.request(stream);
  t.mock.timers.tick(120000);
  assert.equal(exits,0);
  stream.emit('close');
  let resolve;
  idle.run({done:new Promise(r=>{resolve=r;})});
  t.mock.timers.tick(120000);
  resolve();
  await Promise.resolve();
  t.mock.timers.tick(59999);
  assert.equal(exits,0);
  t.mock.timers.tick(1);
  assert.equal(exits,1);
  idle.stop();
  idleTimer(0,()=>exits++);
  t.mock.timers.tick(3600000);
  assert.equal(exits,1);
});

test('A13 · stopping during overlapping corrections preserves the last complete version of each slide',async t=>{
  const dir=await temp(t);
  const store=await load(dir);
  const app=createApp({...appOptions,engine:engine(),store});
  const run=app.startRun({topic:'우산',count:2});
  run.push({source:'outline',writer:'lead'},outline(2),true);
  run.push({source:'slide',writer:'one',n:1},head('기존 표지'),true);
  run.push({source:'slide',writer:'two',n:2},head('기존 내용'),true);
  run.push({source:'slide',writer:'first',n:1},'{"t":"head","title":"고치는 중"}',false);
  run.push({source:'slide',writer:'second',n:2},head('수정한 내용'),true);
  await app.close();
  const latest=await store.loadLatest(age);
  assert.deepEqual(latest.deck.slides.map(s=>s.title),['기존 표지','수정한 내용']);
});

test('A13 · reopen the named deck twice after 12 hours, retain its ID and original folder beside a newer deck',async t=>{
  const dir=await temp(t);
  const root=envFor(dir).UAS_DATA_DIR;
  const result=ctx=>ctx.stdout.text.trim().split('\n').map(line=>JSON.parse(line));
  async function create(topic) {
    const ctx=io(dir);
    assert.equal(await main(['serve','--engine','mock','--count','3','--topic',topic,'--json','--once'],ctx),0);
    const [ready,done]=result(ctx);
    assert.ok(ready.runId && ready.runId===done.runId);
    return ready.runId;
  }
  const selected=await create('오래된 자료');
  const newer=await create('최근 자료');
  const names=(await readdir(root)).sort();
  assert.equal(names.length,2);
  const path=id=>join(root,names.find(n=>n.endsWith('-'+id)),'deck.ndjson');
  const recent=await readFile(path(newer),'utf8');
  const args=['serve','--engine','host','--run',selected,'--json'];
  for(let iteration=1;iteration<=2;iteration++) {
    await utimes(path(selected),new Date(0),new Date(0));
    const store=await load(dir);
    assert.equal((await store.loadLatest(age)).runId,newer);
    const found=await store.loadRun(selected);
    assert.equal(found.runId,selected);
    if (iteration===2) assert.equal(found.deck.slides[1].title,'수정 1');
    const ctx=io(dir);
    let handler;
    ctx.createServer=fakeServer(null,h=>{handler=h;});
    const service=main(args,ctx);
    await until(()=>ctx.stdout.text);
    const [ready]=result(ctx);
    assert.equal(ready.runId,selected);
    const send=async (args,text)=>{
      const client=io(dir,text);
      client.request=transport(handler);
      assert.equal(await main(args,client),0);
      return client;
    };
    const edited=await send(['push','--slide','2','--json','-'],head('수정 '+iteration));
    assert.equal(result(edited)[0].runId,selected);
    await send(['stop']);
    assert.equal(await service,0);
    assert.ok(result(ctx).every(row=>row.runId===selected));
    assert.deepEqual((await readdir(root)).sort(),names);
    assert.ok((await readFile(path(selected),'utf8')).includes('수정 '+iteration));
    assert.ok((await readFile(path(newer),'utf8'))===recent);
  }
  const same=io(dir);
  const health={app:'ultra-ai-slide',version:'0.1.0',engine:'host',instanceId:'existing',run:{id:selected,status:'done'}};
  same.createServer=fakeServer('EADDRINUSE');
  same.request=async()=>health;
  assert.equal(await main(args,same),0);
  assert.equal(result(same)[0].reused,true);
  assert.equal(result(same)[0].runId,selected);
  const different=io(dir);
  different.createServer=fakeServer(port=>port===4210?'EADDRINUSE':null);
  different.request=async()=>({...health,run:{id:newer,status:'done'}});
  assert.equal(await main([...args,'--once'],different),0);
  assert.equal(result(different)[0].port,4211);
  assert.equal(result(different)[0].reused,false);
  const busy=io(dir);
  busy.createServer=fakeServer('EADDRINUSE');
  busy.request=async()=>({...health,run:{id:selected,status:'running'}});
  assert.equal(await main(args,busy),6);
  assert.equal(busy.stdout.text,'');
});
test('A13 · unknown --run and incompatible options exit 2 before startup',async t=>{
  const dir=await temp(t);
  for(const options of [[],['--engine','mock'],['--engine','host'],['--engine','host','--topic','우산'],
    ['--engine','host','--topic-file','topic'],['--engine','host','--fresh']]) {
    const ctx=io(dir);
    let started=false;
    ctx.createServer=()=>{started=true; throw new Error('unexpected');};
    assert.equal(await main(['serve','--run','unknown',...options],ctx),2);
    assert.equal(started,false);
    assert.equal(ctx.stdout.text,'');
    assert.match(ctx.stderr.text,/[가-힣]/);
  }
});

test('A13 · reopening by ID or date and cancelling a partial edit never writes anything',async t=>{
  const dir=await temp(t);
  const base=io(dir);
  const dest=join(dir,'original.html');
  assert.equal(await main(['serve','--engine','mock','--count','3','--topic','공방','--json','--once','--out',dest],base),0);
  const [ready]=base.stdout.text.split('\n').map(s=>s && JSON.parse(s));
  const folder=join(ready.deckDir,(await readdir(ready.deckDir))[0]);
  const files=[join(folder,'deck.html'),join(folder,'deck.ndjson'),dest];
  const before=await Promise.all(files.map(fingerprint));
  for(const byId of [false,true]) {
    const ctx=io(dir);
    ctx.env.UAS_TOKEN=token;
    let handler;
    ctx.createServer=fakeServer(null,h=>{handler=h;});
    const args=['serve','--engine','host','--out',dest,'--overwrite','--json'];
    if(byId) args.push('--run',ready.runId);
    const service=main(args,ctx);
    await until(()=>ctx.stdout.text);
    const send=transport(handler);
    const prefix='/api/runs/'+ready.runId+'/';
    const html=await send({path:prefix+'deck.html',binary:true});
    assert.ok(html.bytes.length>0);
    await send({path:prefix+'lines?source=slide&n=2',writer:'edit',token,body:'{"t":"head","title":"초안"}\n'});
    await send({path:prefix+'cancel',token});
    const bad=await send({path:prefix+'lines?source=slide&n=2&final=1',writer:'bad',token,body:'bad line\n'});
    assert.equal(bad.accepted,0);
    await send({path:'/api/shutdown',token});
    assert.equal(await service,0);
    assert.equal(ctx.stdout.text.trim().split('\n').length,1);
    assert.equal(JSON.parse(ctx.stdout.text).runId,ready.runId);
    assert.deepEqual(await Promise.all(files.map(fingerprint)),before);
  }
});

test('A11 · a second serve never inherits --overwrite or changes the first file, host stays alive',async t=>{
  const dir=await temp(t);
  const ctx=io(dir);
  const dest=join(dir,'original.html');
  await writeFile(dest,'기존 문서');
  let handler;
  ctx.createServer=fakeServer(null,h=>{handler=h;});
  const service=main(['serve','--engine','mock','--topic','우산','--count','3','--out',dest,'--overwrite','--json'],ctx);
  await until(()=>ctx.stdout.text.includes('"event":"edited"'));
  const before=await fingerprint(dest);
  const first=JSON.parse(ctx.stdout.text.split('\n')[0]);
  const other=io(dir);
  other.createServer=fakeServer('EADDRINUSE');
  other.request=transport(handler);
  assert.equal(await main(['serve','--engine','mock','--topic','천','--count','4','--no-edit','--json'],other),0);
  assert.match(other.stderr.text,/기존 서버의 편집 설정/);
  const second=JSON.parse(other.stdout.text);
  assert.notEqual(first.runId,second.runId);
  assert.equal(second.reused,true);
  await until(()=>ctx.stdout.text.trim().split('\n').length===5);
  const [,,,done,edited]=ctx.stdout.text.trim().split('\n').map(JSON.parse);
  assert.equal(edited.runId,second.runId);
  assert.equal(edited.out,null);
  assert.equal(done.runId,second.runId);
  assert.equal(done.out,null);
  assert.deepEqual(await fingerprint(dest),before);
  assert.match(ctx.stderr.text,/기존 파일/);
  assert.equal((await call(handler,'/api/health')).data().run.id,second.runId);
  assert.equal(await main(['stop','--run',second.runId],other),0);
  assert.equal(await service,0);
});

test('A8 A13 · a failed run keeps completed slides on disk without publishing HTML',async t=>{
  const dir=await temp(t);
  const store=await load(dir);
  for(const code of ['failed','limit']) {
    const engine={name:'codex',async stop(){}, async generate({meta,onText}){
      if(meta.stage==='outline') return onText(outline(3));
      if(meta.n===1) return onText(head('보존할 첫 장입니다'));
      throw Object.assign(new Error(),{code});
    }};
    const app=createApp({...appOptions,engine,store,concurrency:1});
    const run=app.startRun({topic:'보존',count:3});
    assert.equal((await run.done).status,'error');
    const stream=await call(app.handler,'/api/events');
    const error=stream.events().at(-1).data;
    assert.equal(error.code,code);
    if(code==='limit') {
      assert.match(error.message,/완성한 장.*저장/);
      assert.ok(error.message.includes("serve --engine host --run "+run.id+" --data-dir '"+store.dir+"'"));
    }
    await app.close();
    const saved=await store.loadRun(run.id);
    assert.equal(saved.deck.slides[0].title,'보존할 첫 장입니다');
    const name=(await readdir(store.dir)).find(n=>n.endsWith(run.id));
    assert.deepEqual(await readdir(join(store.dir,name)),['deck.ndjson']);
  }
});

test('A8 · a limit never promises recovery when storage is absent or known to have failed',async()=>{
  for(const available of [false,true]) {
    let unblock;
    const settled=new Promise(resolve=>{unblock=resolve;});
    const store=available ? {async save(){throw new Error('unavailable');}} : null;
    const engine={name:'claude',async stop(){},async generate({meta,onText}){
      if(meta.stage==='outline') return onText(outline(3));
      if(meta.n===1) return onText(head('첫 장입니다'));
      if(available) await settled;
      throw Object.assign(new Error(),{code:'limit'});
    }};
    const app=createApp({...appOptions,engine,store,concurrency:1,onSaveError:unblock});
    const run=app.startRun({topic:'보존',count:3});
    assert.equal((await run.done).status,'error');
    const stream=await call(app.handler,'/api/events');
    const error=stream.events().at(-1).data;
    assert.equal(error.code,'limit');
    assert.doesNotMatch(error.message,/--run|자동 저장/);
    await app.close();
  }
});
