import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile,writeFile,readdir,stat,mkdir,rename,rm,realpath,mkdtemp } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { basename,dirname,extname,isAbsolute,join,relative,resolve } from 'node:path';
import { fileURLToPath,pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { once } from 'node:events';
import { fixture,playRecording } from './record.mjs';
import { cues,duration,fps } from './cues.mjs';
import { measure,rate,synthesize } from './sound.mjs';

const directory=fileURLToPath(new URL('.',import.meta.url));
const project=resolve(directory,'..'),skill=join(project,'skills/ultra-ai-slide');
export const out=join(project,'out');
const pages=['video','ui','lib/core','lib/deck','vendor/lucide','vendor/pretendard'];
const types={'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.css':'text/css',
  '.svg':'image/svg+xml','.woff2':'font/woff2','.json':'application/json','.ndjson':'application/x-ndjson'};
function check(ok,message) { if(!ok) throw new Error(message); }

export function options(args,standIn) {
  const normalized=[...args];
  const still=normalized.indexOf('--still');
  if(still>=0 && (!normalized[still+1] || normalized[still+1].startsWith('--'))) normalized[still]='--still=from';
  const {values:v}=parseArgs({args:normalized,options:{
    ...Object.fromEntries(['from','to','scale','still','jobs','out'].map(k=>[k,{type:'string'}])),
    serve:{type:'boolean'},fresh:{type:'boolean'}
  }});
  const scale=Number(v.scale??1);
  const jobs=Number(v.jobs??Math.min(4,Math.max(1,Math.floor(availableParallelism()/2))));
  const image=v.still!==undefined;
  const start=image && v.still!=='from' ? Number(v.still):Number(v.from??0);
  const end=Number(v.to??duration);
  check(start>=0 && start<duration && end>start && end<=duration,'시작과 끝 시간을 초 단위로 확인하십시오');
  check(Number.isInteger(jobs)&&jobs>=1&&jobs<=12,'--jobs는 1에서 12 사이의 정수입니다');
  const width=1920*scale,height=1080*scale;
  check(scale>0 && scale<=1 && width%2===0 && height%2===0,'가로와 세로가 짝수가 되는 배율을 지정하십시오');
  const first=Math.round(start*fps),last=image?first+1:Math.round(end*fps);
  check(first<last && last<=duration*fps,'한 프레임 이상 지정하십시오');
  const ext=image?'.png':'.mp4';
  const requested=v.out??('intro'+ext);
  const dest=resolve(isAbsolute(requested)||requested.includes('/')?process.cwd():out,requested);
  check(dirname(dest)===out && extname(dest)===ext,'out 폴더에 '+ext+' 파일을 지정하십시오');
  const file=standIn && !basename(dest).startsWith('stand-in-') ? join(out,'stand-in-'+basename(dest)):dest;
  return {scale,jobs,width,height,first,last,image,file,standIn,serve:v.serve,fresh:v.fresh};
}

export function segments({first,last},size=3*fps) {
  const list=[];
  for(let i=first;i<last;i+=size) {
    const end=Math.min(last,i+size);
    list.push({first:i,last:end,name:i+'-'+end+'.mp4'});
  }
  return list;
}

// Freeze the exact input bytes for one invocation. A resume after any change
// to the presentation, source UI, layout, font or recording uses a new cache.
export async function resources() {
  const tape=JSON.parse(await readFile(fixture,'utf8'));
  const replay=await playRecording(tape);
  const files=new Map();
  for(const root of pages) {
    const dir=join(root==='video'?project:skill,root);
    for(const file of (await readdir(dir,{recursive:true,withFileTypes:true}))) {
      if(!file.isFile() || !types[extname(file.name)]) continue;
      const path=join(file.parentPath??file.path,file.name);
      const url='/'+root+'/'+relative(dir,path);
      if(url.startsWith('/video/test/') || url.endsWith('.tmp')) continue;
      files.set(url,await readFile(path));
    }
  }
  files.set('/video/replay.json',Buffer.from(JSON.stringify(replay)));
  const hash=createHash('sha256');
  for(const path of [...files.keys()].sort()) hash.update(path).update('\0').update(files.get(path));
  return {files,replay,digest:hash.digest('hex')};
}

export function handler(files) {
  return (req,res)=>{
    const reject=code=>{res.writeHead(code);res.end();};
    if(!/^127\.0\.0\.1:\d+$/.test(req.headers.host) || req.headers.origin && req.headers.origin!=='http://'+req.headers.host ||
      ![undefined,'same-origin','none'].includes(req.headers['sec-fetch-site'])) return reject(403);
    if(req.method!=='GET' && req.method!=='HEAD') return reject(405);
    let path=req.url.split('?')[0];
    if(path==='/') { res.writeHead(302,{location:'/video/index.html'});res.end();return; }
    if(path==='/video/') path='/video/index.html';
    const bytes=files.get(path);
    if(!bytes) return reject(404);
    res.writeHead(200,{'Content-Type':types[extname(path)],'Cache-Control':'no-store','Content-Length':bytes.length,
      'X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin',
      'Content-Security-Policy':"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; frame-src 'self' about: blob:; object-src 'none'"});
    res.end(req.method==='HEAD'?undefined:bytes);
  };
}

async function listen(files) {
  const server=createServer(handler(files));
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  return {url:'http://127.0.0.1:'+server.address().port,close:()=>new Promise(resolve=>{
    server.close(resolve);
    server.closeAllConnections();
  })};
}

function ffmpeg(args,signal) {
  signal?.throwIfAborted();
  const child=spawn('ffmpeg',['-hide_banner','-loglevel','error','-nostdin','-y',...args],
    {stdio:['pipe','ignore','pipe'],signal,killSignal:'SIGKILL',shell:false});
  let tail='',failure;
  child.stderr.on('data',chunk=>{tail=(tail+chunk).slice(-3000);});
  child.stdin.on('error',error=>{failure??=error;});
  const done=new Promise((resolve,reject)=>{
    child.on('error',error=>{failure=error;});
    child.on('close',code=>code===0 && !failure?resolve():reject(new Error(tail||failure?.message||'ffmpeg 오류')));
  });
  // A failed encoder can exit before the page returns its next frame.
  done.catch(()=>{});
  return {child,done};
}
export async function encode(path,part,frame,signal) {
  const {child,done}=ffmpeg(['-f','image2pipe','-framerate',String(fps),'-c:v','png','-i','pipe:0','-an',
    '-vf','scale=in_range=pc:out_range=tv:out_color_matrix=bt709,format=yuv420p',
    '-c:v','libx264','-threads','3','-preset','veryfast','-crf','16','-pix_fmt','yuv420p',
    '-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709','-color_range','tv',
    '-video_track_timescale','60000','-f','mp4',path],signal);
  try {
    for(let i=part.first;i<part.last;i++) {
      signal?.throwIfAborted();
      const png=await frame(i);
      if(child.stdin.destroyed) { await done;throw new Error('영상 인코더가 중단됐습니다'); }
      if(!child.stdin.write(png)) await Promise.race([once(child.stdin,'drain'),done]);
    }
    child.stdin.end();
    await done;
  } finally {
    if(child.exitCode===null) child.kill('SIGKILL');
    await done.catch(()=>{});
  }
}

export async function mux(cache,parts,wav,dest,temp,signal) {
  const manifest=join(temp,'parts.txt');
  await writeFile(manifest,parts.map(p=>"file '"+relative(temp,join(cache,p.name)).replaceAll("'","'\\''")+"'").join('\n')+'\n');
  // sound.mjs writes a 44-byte header followed by interleaved stereo s16.
  // Pipe only the requested PCM frames. A downstream atrim can finish and
  // close stdin while Node is still writing the rest of the full soundtrack.
  const bytesPerFrame=rate/fps*4;
  const start=44+parts[0].first*bytesPerFrame,end=44+parts.at(-1).last*bytesPerFrame;
  check(end<=wav.length && start<end,'영상 구간에 맞는 소리가 부족합니다');
  const {child,done}=ffmpeg(['-f','concat','-safe','0','-i',manifest,
    '-f','s16le','-ar',String(rate),'-ac','2','-i','pipe:0',
    '-map','0:v:0','-map','1:a:0','-c:v','copy','-c:a','aac','-b:a','256k',
    '-movflags','+faststart','-f','mp4',dest],signal);
  child.stdin.end(wav.subarray(start,end));
  await done;
}

export async function camera(browser,url,settings,signal) {
  const page=await browser.newPage({viewport:{width:1920,height:1080},deviceScaleFactor:settings.scale,
    locale:'ko-KR',timezoneId:'Asia/Seoul',reducedMotion:'no-preference',serviceWorkers:'block'});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
    if(route.request().url().startsWith(url+'/')) return route.continue();
    return route.abort();
  });
  await page.goto(url+'/video/index.html',{waitUntil:'load',timeout:30000});
  await page.waitForFunction(()=>Boolean(window.VIDEO),null,{timeout:20000})
    .catch(()=>{ throw new Error(errors.join('\n')||'영상 페이지가 준비되지 않았습니다'); });
  check(!errors.length,errors.join('\n'));
  const meta=await page.evaluate(async label=>{
    const film=window.VIDEO;
    if(!film) throw new Error('영상 페이지를 확인하십시오');
    await film.ready;
    await document.fonts.ready;
    if(label) {
      const badge=document.createElement('aside');
      badge.textContent='대체 자료  /  실제 녹화 전';
      badge.style.cssText='position:fixed;z-index:2147483647;left:28px;bottom:26px;padding:10px 19px;background:#891b31;color:white;border:2px solid white;font:700 23px "Pretendard Variable";border-radius:6px;pointer-events:none';
      document.body.append(badge);
    }
    return [film.fps,film.duration,film.cues];
  },settings.standIn);
  check(meta[0]===fps && meta[1]===duration && JSON.stringify(meta[2])===JSON.stringify(cues),'화면과 소리의 시간표가 다릅니다');
  const cdp=await page.context().newCDPSession(page);
  return async index=>{
    signal.throwIfAborted();
    await page.evaluate(async s=>{await window.VIDEO.seek(s);},index/fps);
    check(!errors.length,errors.join('\n'));
    const capture=await cdp.send('Page.captureScreenshot',{format:'png',fromSurface:true,optimizeForSpeed:true,
      clip:{x:0,y:0,width:1920,height:1080,scale:settings.scale}});
    const bytes=Buffer.from(capture.data,'base64');
    check(bytes.readUInt32BE(16)===settings.width && bytes.readUInt32BE(20)===settings.height,'촬영 해상도가 맞지 않습니다');
    return bytes;
  };
}

async function render(browser,url,settings,digest,temp,controller) {
  const {signal}=controller;
  const dest=join(temp,basename(settings.file));
  if(settings.image) {
    const frame=await camera(browser,url,settings,signal);
    await writeFile(dest,await frame(settings.first));
  } else {
    const cache=join(out,'.frames',digest+'-'+browser.version()+'-'+settings.width);
    await mkdir(cache,{recursive:true});
    const parts=segments(settings),todo=[];
    for(const p of parts) {
      const saved=await stat(join(cache,p.name)).catch(()=>null);
      if(settings.fresh || !saved?.isFile() || saved.size===0) todo.push(p);
    }
    let complete=parts.length-todo.length;
    const jobs=Array.from({length:Math.min(todo.length,settings.jobs)},async()=>{
      const frame=await camera(browser,url,settings,signal);
      while(todo.length) {
        const part=todo.shift();
        const tmp=join(temp,part.name);
        await encode(tmp,part,frame,signal);
        await rename(tmp,join(cache,part.name));
        console.log(++complete+'/'+parts.length+' 구간 완료');
      }
    });
    try {
      await Promise.all(jobs);
    } catch(error) {
      controller.abort();
      await Promise.allSettled(jobs);
      throw error;
    }
    signal.throwIfAborted();
    const wav=synthesize();
    console.log(JSON.stringify(measure(wav)));
    await mux(cache,parts,wav,dest,temp,signal);
  }
  signal.throwIfAborted();
  await rename(dest,settings.file);
}

async function main() {
  const controller=new AbortController();
  const stop=()=>controller.abort();
  const {signal}=controller;
  for(const name of ['SIGINT','SIGTERM','SIGHUP']) process.on(name,stop);
  let server,browser,temp;
  try {
    const {files,replay,digest}=await resources();
    const settings=options(process.argv.slice(2),replay.standIn);
    if(settings.standIn) console.warn('대체 자료를 사용합니다. 이 출력은 검토용입니다');
    signal.throwIfAborted();
    server=await listen(files);
    if(settings.serve) {
      console.log(server.url+'/video/index.html');
      if(!signal.aborted) await once(signal,'abort');
      return;
    }
    await mkdir(out,{recursive:true});
    check(await realpath(out)===out,'출력 폴더를 확인하십시오');
    temp=await mkdtemp(join(out,'.capture-'));
    const {chromium}=await import('../tests/quality/node_modules/playwright/index.mjs');
    browser=await chromium.launch({headless:true,handleSIGINT:false,handleSIGTERM:false,handleSIGHUP:false,
      args:['--disable-background-timer-throttling','--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding','--force-color-profile=srgb']});
    signal.addEventListener('abort',()=>{void browser.close().catch(()=>{});},{once:true});
    signal.throwIfAborted();
    await render(browser,server.url,settings,digest,temp,controller);
    console.log(JSON.stringify({file:settings.file,width:settings.width,height:settings.height,
      frames:settings.last-settings.first,fps,standIn:settings.standIn}));
  } finally {
    await browser?.close().catch(()=>{});
    await server?.close();
    if(temp) await rm(temp,{recursive:true,force:true});
    for(const name of ['SIGINT','SIGTERM','SIGHUP']) process.off(name,stop);
  }
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  main().catch(error=>{console.error(error.message);process.exitCode=1;});
}
