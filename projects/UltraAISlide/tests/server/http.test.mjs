import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { createApp } from '../../skills/ultra-ai-slide/lib/server/http.mjs';
import { createEngine } from '../../skills/ultra-ai-slide/lib/server/engines/index.mjs';
import { call, appOptions, token, outline, head, spec, until } from './helpers.mjs';

function setup(t,name='host',extra={}) {
  const engine = createEngine(name,{env:{},mockSpeed:0});
  const app = createApp({ ...appOptions,engine,...extra });
  t.after(()=>app.close());
  const get = (url,headers) => call(app.handler,url,{headers});
  const post = (url,body,headers={}) => call(app.handler,url,{method:'POST',body,
    headers:{'x-uas-client':'cli','x-uas-token':token,'x-uas-writer':'owner',...headers}});
  return {get,post,app};
}
const start = JSON.stringify({topic:'우산',count:10});
test('A9 · host, origin, cross-site, POST token and static allow-list',async t => {
  const {get,post} = setup(t);
  for (const headers of [{host:'evil.test'},{host:'localhost:4211'},{host:'127.0.0.1'},
    {origin:'null'},{origin:'http://localhost:4210/'},{origin:'https://127.0.0.1:4210'}]) {
    assert.equal((await get('/',headers)).status,403);
    assert.equal((await post('/api/runs',start,headers)).status,403);
  }
  assert.equal((await get('/api/health',{'sec-fetch-site':'cross-site'})).status,403);
  const page = await get('/',{host:'localhost:4210',origin:'http://localhost:4210'});
  assert.equal(page.status,200);
  assert.ok(page.text().includes(token));
  assert.match(page.headers['content-security-policy'],/frame-ancestors 'none'/);
  assert.equal(page.headers['x-content-type-options'],'nosniff');
  assert.equal(page.headers['referrer-policy'],'no-referrer');
  assert.equal(page.headers['cache-control'],'no-store');
  assert.ok(!('access-control-allow-origin' in page.headers));
  assert.ok(!(await get('/ui/index.html')).text().includes(token));
  for (const url of ['/../index.html','/ui/../index.html','/ui/%2E%2E/index.html','/ui/..%2Findex.html',
    '/ui\\index.html','/lib/server/http.mjs','/vendor/lucide/icons.mjs','//ui/index.html','/ui/index.html%00']) {
    assert.equal((await get(url)).status,404);
  }
  for (const value of [undefined,'bad','z'.repeat(token.length)]) {
    const res=await post('/api/runs',start,{'x-uas-token':value});
    assert.equal(res.status,403);
    assert.ok(!res.text().includes(token));
  }
  assert.equal((await post('/api/runs',start,{'x-uas-client':''})).data().error.code,'host-mode');
  assert.equal((await post('/api/runs','[]')).status,400);
  assert.equal((await post('/api/runs',start)).status,202);
  assert.equal((await post('/api/runs',start)).data().error.code,'busy');
});
test('A9 · body byte limits apply before EOF, including per-run quota and 10 s timeout',async t => {
  const {post} = setup(t);
  const chunks = new PassThrough();
  const oversized = post('/api/runs',chunks);
  chunks.write('가'.repeat(2731));
  assert.equal((await oversized).status,413);
  chunks.end();
  const {runId} = (await post('/api/runs',start)).data();
  const path='/api/runs/'+runId+'/lines?source=outline';
  assert.equal((await post(path,[' '.repeat(262144),'a'])).status,413);
  for (let i=0;i<8;i++) assert.equal((await post(path,'x'.repeat(262144))).status,200);
  assert.equal((await post(path,'x')).status,413);
  t.mock.timers.enable({apis:['setTimeout']});
  const open = new PassThrough();
  const response=post('/api/runs',open);
  t.mock.timers.tick(10000);
  assert.equal((await response).status,408);
  open.end();
});
test('A9 · SSE limit, ping, stall, reconnect, original times and superseded partials',async t => {
  t.mock.timers.enable({apis:['setTimeout','setInterval']});
  const {get,app} = setup(t,'mock');
  const stream = await get('/api/events');
  const slow = await call(app.handler,'/api/events',{ slow:true });
  for (let i=0;i<14;i++) assert.equal((await get('/api/events')).status,200);
  assert.equal((await get('/api/events')).status,429);
  const run=app.startRun({topic:'우산',count:10});
  assert.equal((await run.done).status,'done');
  await until(()=>!run.editing);
  t.mock.timers.tick(3000);
  assert.ok(slow.ended);
  t.mock.timers.tick(12000);
  assert.match(stream.text(),/: ping/);
  stream.emit('close');
  const live=stream.events();
  assert.equal(live[0].id,undefined);
  assert.equal(live[0].type,'hello');
  assert.ok(live.some(e=>e.type==='outline.partial'));
  const replay=(await get('/api/events')).events();
  assert.equal(replay[0].data.run.status,'done');
  assert.deepEqual(replay.slice(1),live.filter(e=>e.id && e.type!=='outline.partial'));
  const last = replay.at(-4);
  const resumed=(await get('/api/events',{'last-event-id':last.id})).events();
  assert.deepEqual(resumed.slice(1),replay.slice(-3));
  assert.ok(!stream.text().includes(token));
});
test('A9 · a restored run replays a shorter history, then streams and resumes a correction',async t=>{
  const previous=setup(t,'mock',{edit:false});
  const run=previous.app.startRun({topic:'우산',count:3});
  await run.done;
  const oldId=(await previous.get('/api/events')).events().at(-1).id;
  const saved={runId:run.id,deck:run.deck()};
  await previous.app.close();

  const {app,get,post}=setup(t);
  app.restore(saved);
  const connect=id=>get('/api/events',{'last-event-id':id});
  const initial=(await get('/api/events')).events();
  assert.ok(initial[1].data.restored);
  assert.ok(Number(oldId.split(':')[1])>initial[0].data.run.seq);
  const resumed=await connect(oldId);
  assert.equal(resumed.events().length,initial.length);
  assert.deepEqual(resumed.events(),initial);

  const latest=initial.at(-1).id;
  assert.deepEqual((await connect(latest)).events(),initial.slice(0,1));
  const path='/api/runs/'+run.id+'/lines?source=slide&n=1&final=1';
  assert.equal((await post(path,head('우산은 입구에 반납합니다'))).status,200);
  const correction=resumed.events().slice(initial.length);
  assert.equal(correction[0].type,'slide.start');
  assert.equal(correction.at(-1).type,'run.done');
  assert.match(JSON.stringify(correction),/입구에/);
  assert.deepEqual((await connect(latest)).events().slice(1),correction);
  const full=(await get('/api/events')).events();
  const ahead=run.id+':'+(full[0].data.run.seq+1);
  assert.deepEqual((await connect(ahead)).events(),full);
});
test('A10 · concurrent HTTP writers, correction, downloads, last three decks, cancel',async t => {
  const {get,post} = setup(t);
  const id=(await post('/api/runs',start)).data().runId;
  const base='/api/runs/'+id+'/';
  const push=(query,text,writer='a')=>post(base+'lines?source='+query,text,{'x-uas-writer':writer});
  assert.equal((await get(base+'deck.html')).data().error.code,'not-ready');
  assert.equal((await push('slide&n=1','')).data().error.code,'no-outline');
  await push('outline&final=1',outline(10));
  await push('slide&n=1','');
  assert.equal((await push('slide&n=1','', 'b')).data().error.code,'slide-busy');
  await Promise.all(Array.from({length:10}, async (_,i) => {
    const response=await push('slide&n='+(i+1)+'&final=1',head('우산 '+(i+1)),i ? String(i) : 'a');
    assert.equal(response.data().accepted,3);
  }));
  assert.equal((await get('/api/health')).data().run.status,'done');
  await push('slide&n=1&final=1',head('우산 수리'), 'fix');
  const page=await get(base+'deck.html');
  assert.match(page.text(),/우산 수리/);
  assert.ok(!page.text().includes(token));
  assert.match(page.headers['content-disposition'],/^inline/);
  assert.equal(page.headers['cross-origin-opener-policy'],undefined);
  assert.match((await get(base+'deck.html?download=1')).headers['content-disposition'],/^attachment/);
  assert.match((await get(base+'deck.pptx')).text(),/^PK/);
  assert.match((await get(base+'spec.ndjson')).text(),/우산 수리/);
  for (let i=0;i<3;i++) {
    const next=(await post('/api/runs',start)).data().runId;
    assert.equal((await post('/api/runs/'+next+'/lines?source=combined&final=1',spec)).status,200);
    assert.equal((await get(base+'spec.ndjson')).status,i<2 ? 200 : 404);
  }
  const cancel=(await post('/api/runs',start)).data().runId;
  await post('/api/runs/'+cancel+'/cancel','');
  assert.equal((await get('/api/health')).data().run.status,'cancelled');
});
test('A10 · engine server refuses host writes',async t => {
  const {app,post}=setup(t,'mock');
  const run=app.startRun({topic:'공용 우산',count:3});
  await run.done;
  const res=await post('/api/runs/'+run.id+'/lines?source=slide&n=1',head('수정'));
  assert.equal(res.data().error.code,'not-host');
});

test('A10 · abandoned outline and combined streams cancel after 60 s of silence and free the server',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const {get,post}=setup(t);
  for(const source of ['outline','combined']) {
    const id=(await post('/api/runs',start)).data().runId;
    t.mock.timers.tick(59000);
    await post('/api/runs/'+id+'/lines?source='+source,outline(3));
    t.mock.timers.tick(59999);
    assert.equal((await post('/api/runs',start)).data().error.code,'busy');
    t.mock.timers.tick(1);
    const stream=await get('/api/events');
    assert.equal(stream.events().at(-1).type,'run.cancelled');
    assert.equal((await get('/api/health')).data().run.status,'cancelled');
  }
  assert.equal((await post('/api/runs',start)).status,202);
});

test('A9 · only same-origin, direct navigation and CLI traffic may use API routes or consume SSE slots',async t=>{
  const {app,get,post}=setup(t,'mock',{edit:false});
  const request={host:'localhost:4210',origin:'http://localhost:4210'};
  for(const value of ['same-site','cross-site','unknown','','same-origin, none']) {
    const headers={...request,'sec-fetch-site':value};
    for(const url of ['/api/health','/api/events','/api/runs/x/deck.html']) {
      assert.equal((await get(url,headers)).status,403);
    }
    assert.equal((await post('/api/runs',start,headers)).status,403);
    assert.equal((await post('/api/shutdown','',headers)).status,403);
  }
  assert.equal((await get('/',{'sec-fetch-site':'same-site'})).status,200);
  const browser={...request,'sec-fetch-site':'same-origin'};
  assert.equal((await get('/',browser)).status,200);
  for(let i=0;i<16;i++) assert.equal((await get('/api/events',browser)).status,200);
  assert.equal((await get('/api/events',browser)).status,429);
  const run=app.startRun({topic:'우산 반납',count:3});
  await run.done;
  const base='/api/runs/'+run.id+'/';
  // The presenter opens the player URL with a hash, which never goes over HTTP.
  const player=await get(base+'deck.html',browser);
  const presenter=await get(base+'deck.html',{...browser,'sec-fetch-dest':'document'});
  assert.equal(presenter.status,200);
  assert.equal(presenter.headers['cross-origin-opener-policy'],undefined);
  assert.ok(player.text()===presenter.text());
  for(const headers of [browser,{'sec-fetch-site':'none'},{}]) {
    for(const path of ['/api/health',base+'spec.ndjson',base+'deck.html?download=1',base+'deck.pptx']) {
      assert.equal((await get(path,headers)).status,200);
    }
  }
  assert.equal((await post('/api/runs',start,browser)).status,202);
  assert.equal((await post('/api/shutdown')).status,202);
});
