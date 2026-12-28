import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {handler,options,resources,segments,encode,mux,out,camera} from '../render.mjs';
import {synthesize,measure,rate} from '../sound.mjs';
import {fps,cues,duration} from '../cues.mjs';

function ffmpeg(args,input) {
  const result=spawnSync('ffmpeg',['-hide_banner','-nostdin',...args],{input,maxBuffer:16e6,timeout:30000});
  assert.equal(result.status,0,result.stderr?.toString());
  return result;
}
test('capture options preserve frame bounds, mark stand-ins and never escape out',()=>{
  assert.equal(fps,60);
  assert.ok(duration>=30 && duration<=34);
  const full=options([],false);
  assert.equal(full.width,1920);
  assert.equal(full.height,1080);
  const all=segments(full);
  assert.equal(all.at(-1).last,duration*fps);
  assert.ok(all.every((s,i)=>s.first===(all[i-1]?.last??0) && s.last>s.first));
  const clip=options(['--scale','.5','--from','3.5','--to','8','--out','example.mp4'],true);
  assert.deepEqual([clip.first,clip.last,clip.width,clip.height],[210,480,960,540]);
  assert.equal(clip.file,join(out,'stand-in-example.mp4'));
  assert.equal(options(['--still','--from','4'],true).first,240);
  assert.equal(options(['--still','1.25'],false).last,76);
  for(const args of [['--from','9','--to','5'],['--jobs','0'],['--scale','0.12'],['--out','../example.mp4'],['--still','-2']])
    assert.throws(()=>options(args,false));
});

test('Chromium capture sends the full CSS viewport and an explicit scale to CDP',async()=>{
  for(const scale of [.5,1]){
    const settings=options(['--scale',String(scale)],false);
    const cdp={async send(cmd,params) {
      assert.equal(cmd,'Page.captureScreenshot');
      const {clip}=params;
      assert.deepEqual(clip,{x:0,y:0,width:1920,height:1080,scale});
      const png=Buffer.alloc(24);
      png.writeUInt32BE(clip.width*clip.scale,16);
      png.writeUInt32BE(clip.height*clip.scale,20);
      return {data:png.toString('base64')};
    }};
    const page={on(){},route(){},goto(){},async waitForFunction(){},evaluate(){return [fps,duration,cues];},
      context:()=>({newCDPSession:()=>cdp})};
    const capture=await camera({newPage:()=>page},'http://127.0.0.1:12345',settings,new AbortController().signal);
    const bytes=await capture(0);
    assert.deepEqual([bytes.readUInt32BE(16),bytes.readUInt32BE(20)],[settings.width,settings.height]);
  }
});

test('closed resource map serves the live modules, pages and a fresh event stream without a socket',async()=>{
  const {files,digest,replay}=await resources();
  assert.equal(digest,(await resources()).digest);
  const host='127.0.0.1:12345';
  function get(url,headers={},method='GET') {
    const res={writeHead(status,headers){this.status=status;this.headers=headers;},end(data){this.data=data;}};
    handler(files)({method,url,headers:{host,...headers}},res);
    return res;
  }
  for(const path of ['/video/index.html','/video/replay.mjs','/ui/index.html','/ui/app.mjs','/ui/styles.css',
    '/video/fixtures/subscription.ndjson','/video/fixtures/indexing.ndjson','/video/fixtures/thanks.ndjson',
    '/lib/core/spec.mjs','/lib/core/layout.mjs','/vendor/pretendard/PretendardVariable.woff2','/lib/deck/player.css']) {
    assert.equal(get(path).status,200,path);
    assert.equal(get(path,{},'HEAD').data,undefined);
  }
  assert.deepEqual(get('/ui/app.mjs').data,await readFile(new URL('../../skills/ultra-ai-slide/ui/app.mjs',import.meta.url)));
  assert.deepEqual(JSON.parse(get('/video/replay.json').data).deck,JSON.parse(JSON.stringify(replay.deck)));
  for(const path of ['/video/test/render.test.mjs','/video/../../.git/HEAD','/%2e%2e/out/intro.wav','/out/intro.mp4','/api/shutdown'])
    assert.equal(get(path).status,404);
  for(const headers of [{host:'localhost:12345'},{origin:'http://127.0.0.1:22'},{'sec-fetch-site':'same-site'}])
    assert.equal(get('/video/index.html',headers).status,403);
  assert.equal(get('/video/index.html',{},'POST').status,405);
});

test('score and effects are repeatable, stereo, on frame boundaries and remain within loudness targets after AAC',()=>{
  assert.ok(cues.every(({time})=>Math.abs(time*fps-Math.round(time*fps))<1e-5));
  const hash=wav=>createHash('sha256').update(wav).digest('hex');
  const wav=synthesize();
  assert.equal(hash(wav),hash(synthesize()));
  const first=cues.filter(c=>c.time<2);
  assert.notEqual(hash(synthesize(first,2)),hash(synthesize([],2)));
  assert.equal(wav.readUInt32LE(24),48000);
  assert.equal(wav.readUInt16LE(22),2);
  assert.equal(wav.length,44+duration*rate*4);
  assert.equal(wav.readInt32LE(wav.length-4),0);
  const aac=ffmpeg(['-loglevel','error','-i','pipe:0','-c:a','aac','-b:a','256k','-f','adts','pipe:1'],wav).stdout;
  for(const data of [wav,aac]) {
    const {lufs,peak}=measure(data);
    assert.ok(Math.abs(lufs+14)<.65,String(lufs));
    assert.ok(peak< -1,String(peak));
  }
});

test('PNG pipe, resumable segments and audio trimming produce 60 fps BT.709 fast-start H.264 with stereo AAC',async t=>{
  const temp=await mkdtemp(join(tmpdir(),'uas-video-test-'));
  t.after(()=>rm(temp,{recursive:true,force:true}));
  const target=join(temp,'mux.mp4');
  const parts=segments({first:30,last:90},30);
  const pictures=['0x41ad96','0x1f2640'].map(colour=>
    ffmpeg(['-loglevel','error','-f','lavfi','-i','color=c='+colour+':s=1920x1080','-frames:v','1','-c:v','png','-f','image2pipe','pipe:1']).stdout);
  const taken=[];
  for(const part of parts) await encode(join(temp,part.name),part,i=>{taken.push(i);return pictures[Number(i>=60)];});
  assert.deepEqual(taken,Array.from({length:60},(_,i)=>30+i));
  await mux(temp,parts,synthesize(cues,2),target,temp);
  const mp4=await readFile(target);
  assert.ok(mp4.indexOf('moov')>0 && mp4.indexOf('moov')<mp4.indexOf('mdat'));
  const meta=ffmpeg(['-i',target,'-f','null','-']).stderr.toString();
  assert.match(meta,/Duration: 00:00:01\.00/);
  assert.match(meta,/Video: h264.*yuv420p\(tv, bt709.*1920x1080.*60 fps/);
  assert.match(meta,/Audio: aac.*48000 Hz, stereo/);
  assert.match(meta,/frame=\s*60\b/);
  const ctrl=new AbortController();
  await assert.rejects(encode(join(temp,'stop.mp4'),parts[0],i=>{
    if(i===32) ctrl.abort();
    return pictures[0];
  },ctrl.signal));
});

test('an 8 to 11 second capture pipes exactly that part of the full score, without EPIPE',async t=>{
  const temp=await mkdtemp(join(tmpdir(),'uas-video-range-'));
  t.after(()=>rm(temp,{recursive:true,force:true}));
  const settings=options(['--from','8','--to','11','--scale','.5'],false);
  const parts=segments(settings),dest=join(temp,'preview.mp4');
  const png=ffmpeg(['-loglevel','error','-f','lavfi','-i','color=s=960x540','-frames:v','1',
    '-c:v','png','-f','image2pipe','pipe:1']).stdout;
  for (const part of parts) await encode(join(temp,part.name),part,()=>png);
  const wav=synthesize();
  await mux(temp,parts,wav,dest,temp);
  const decoded=ffmpeg(['-i',dest,'-map','0:a','-f','s16le','pipe:1']);
  assert.match(decoded.stderr.toString(),/Duration: 00:00:03\.00/);
  assert.match(decoded.stderr.toString(),/Video: h264.*960x540.*60 fps/);
  const pcm=decoded.stdout;
  const length=rate*3*4;
  assert.ok(pcm.length>=length && pcm.length-length<1024*4);
  // Compare both channels to the original at frame 480, allowing AAC loss.
  let energy=0,noise=0;
  for(let i=0;i<length;i+=2){
    const original=wav.readInt16LE(44+8*rate*4+i);
    energy+=original**2;
    noise+=(pcm.readInt16LE(i)-original)**2;
  }
  assert.ok(noise<energy*.05,'relative error '+noise/energy);
});
