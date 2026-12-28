// Record only text deltas and their times. Never persist provider messages or requests.
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { setImmediate as drain } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { createEngine } from '../skills/ultra-ai-slide/lib/server/engines/index.mjs';
import { createRun } from '../skills/ultra-ai-slide/lib/server/orchestrator.mjs';
import { buildOutlinePrompt, buildSlidePrompt } from '../skills/ultra-ai-slide/lib/server/prompts.mjs';
import { DEFAULT_SLIDES, MIN_SLIDES, MAX_SLIDES, VERSION } from '../skills/ultra-ai-slide/lib/core/constants.mjs';

export const fixture = new URL('./fixtures/run.json', import.meta.url);
const count = 10;
const key = (stage,n,attempt) => [stage,n,attempt].join(':');
const limits = { min:MIN_SLIDES, max:MAX_SLIDES, default:DEFAULT_SLIDES };
const unsafe = /(?:\b(?:sk-|Bearer\s+)[\w-]{12,}|[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?:^|[\s"'@])[a-z]:\\|\/(?:Users|home|tmp|private|var|opt|etc|Applications|Volumes)\/|(?:api[_-]?key|access[_-]?token|account[_-]?id|session[_-]?id)["'\s:=])/i;
function check(value, message = '녹화 자료를 확인하십시오') {
  if (!value) throw new Error(message);
}
function metadata(engine,topic,standIn) {
  check(topic?.trim() && topic.length<=200 && !unsafe.test(topic) && !topic.includes('\n'));
  return {version:1,standIn,engine,topic,count,date:standIn?null:new Date().toISOString(),doneMs:0,pieces:[]};
}
const recordingFields=new Set(['version','standIn','engine','topic','count','date','doneMs','pieces']);
const pieceFields=new Set(['ms','stage','n','attempt','text','end','failed']);
function checkFields(value,fields) {
  check(value && typeof value==='object' && !Array.isArray(value) &&
    Object.keys(value).every(name=>fields.has(name)),'녹화 자료의 필드를 확인하십시오');
}
export function validateRecording(run) {
  checkFields(run,recordingFields);
  check(run.version===1 && typeof run.standIn==='boolean' && run.count===count && Array.isArray(run.pieces));
  check(run.standIn ? run.engine==='stand-in' && run.date===null :
    ['claude','codex'].includes(run.engine) && typeof run.date==='string' && Number.isFinite(Date.parse(run.date)));
  check(Number.isInteger(run.doneMs) && run.doneMs>0 && run.doneMs<180000);
  check(typeof run.topic==='string' && !unsafe.test(run.topic) && run.topic.length<=200);
  const texts=new Map();
  let previous=0;
  for(const p of run.pieces) {
    checkFields(p,pieceFields);
    check(!Object.hasOwn(p,'end') || typeof p.end==='boolean');
    check(!Object.hasOwn(p,'failed') || typeof p.failed==='boolean');
    check(Number.isInteger(p.ms) && previous<=p.ms && p.ms<=run.doneMs);
    previous=p.ms;
    check(p.stage==='outline' ? p.n===0 : p.stage==='slide' && Number.isInteger(p.n) && p.n>=1 && p.n<=count);
    check([1,2].includes(p.attempt) && typeof p.text==='string');
    const id=key(p.stage,p.n,p.attempt);
    texts.set(id,(texts.get(id)??'')+p.text);
  }
  check(texts.size>=count+1);
  for(const text of texts.values()) check(!unsafe.test(text),'개인 정보나 경로가 포함될 수 있어 녹화하지 않았습니다');
  return run;
}

// A synthetic recording is for composition checks only. Split NDJSON inside
// fields, not just between rows, so even partial outline titles are exercised.
export function standIn(text) {
  const rows=text.trim().split(/\r?\n/).map(line=>JSON.parse(line));
  const deck=rows.shift();
  const run=metadata('stand-in',deck.topic,true);
  const outline=[deck], bodies=[];
  for(const row of rows) {
    if(row.t==='slide') { outline.push(row); bodies.push([]); }
    else bodies.at(-1).push(row);
  }
  check(bodies.length===count);
  function add(n,row,from,to) {
    const line=Array.from(JSON.stringify(row)+'\n');
    const size=10;
    for(let i=0;i<line.length;i+=size) {
      const ms=Math.round(from+(to-from)*Math.min(i+size,line.length)/line.length);
      run.pieces.push({ms,stage:n?'slide':'outline',n,attempt:1,text:line.slice(i,i+size).join('')});
    }
  }
  outline.push({t:'end'});
  outline.forEach((row,i)=>add(0,row,840+i*284,1090+i*284));
  bodies.forEach((rows,i)=>{
    const start=1090+(i+1)*284+950+(i%3)*130;
    const end=5700+i*361+(i%4)*227;
    const stride=(end-start)/rows.length;
    rows.forEach((row,j)=>add(i+1,row,start+stride*j,start+stride*(j+1)));
  });
  run.pieces.sort((a,b)=>a.ms-b.ms);
  run.doneMs=run.pieces.at(-1).ms;
  return validateRecording(run);
}

function recorder(engine,tape,ms) {
  const attempts=new Map();
  return {
    name:engine.name,
    async generate(request) {
      const {stage,n=0}=request.meta;
      const attempt=(attempts.get(n)??0)+1;
      attempts.set(n,attempt);
      let streamed=false;
      function onText(text) {
        if(request.signal.aborted || !text) return;
        streamed=true;
        tape.pieces.push({ms:ms(),stage,n,attempt,text});
        request.onText(text);
      }
      try {
        const result=await engine.generate({...request,onText});
        if(!streamed) onText(result.text);
        if(!request.signal.aborted) tape.pieces.push({ms:ms(),stage,n,attempt,text:'',end:true});
        return result;
      } catch(error) {
        if(!request.signal.aborted) tape.pieces.push({ms:ms(),stage,n,attempt,text:'',end:true,failed:true});
        throw error;
      }
    }
  };
}

export async function capture(engine,topic,{signal,clock=()=>performance.now()}={}) {
  const tape=metadata(engine.name,topic,false);
  const warm=[
    {system:buildOutlinePrompt({topic,count,variant:'c'}).system,count:1},
    {system:buildSlidePrompt({topic,slide:{n:1,kind:'cover'},deck:{count,slides:[]},variant:'c'}).system,count}
  ];
  let run;
  function cancel() { run?.cancel(); void engine.stop(); }
  signal?.addEventListener('abort',cancel,{once:true});
  try {
    signal?.throwIfAborted();
    await engine.start({warm});
    signal?.throwIfAborted();
    let start;
    const now=()=>{
      const time=clock();
      start??=time;
      return Math.round(time-start);
    };
    run=createRun({topic,count,now,promptVariant:'c',edit:false,engine:recorder(engine,tape,now),
      emit(type,data) {
        if(type==='run.done') tape.doneMs=data.elapsedMs;
      }});
    const result=await run.done;
    signal?.throwIfAborted();
    check(result.status==='done' && run.deck().slides.length===count && !run.deck().slides.some(s=>s.fallback),
      '열 장을 모두 완성하지 못해 기존 녹화를 유지합니다');
    return validateRecording(tape);
  } finally {
    signal?.removeEventListener('abort',cancel);
    run?.cancel();
    await engine.stop();
  }
}

// Re-run the production orchestrator against a virtual clock. It invokes the
// actual splitter, assembler, art selection, layout, diff and fallback logic.
// This endpoint is built at render time; scenes never go into the recording.
export async function playRecording(tape) {
  validateRecording(tape);
  const events=[{type:'hello',ms:0,data:{engine:tape.standIn?'mock':tape.engine,starting:false,
    version:VERSION,notice:null,limits,run:null}}];
  const pending=new Map(),attempts=new Map();
  let ms=0;
  const engine={name:tape.standIn?'mock':tape.engine,generate({meta,signal,onText}) {
    const {stage,n=0}=meta;
    const attempt=(attempts.get(n)??0)+1;
    attempts.set(n,attempt);
    const id=key(stage,n,attempt);
    return new Promise((resolve,reject)=>{
      const close=failed=>{
        pending.delete(id);
        if(failed) reject(new Error('녹화된 시도 실패'));
        else resolve({text:''});
      };
      pending.set(id,{onText,close});
      signal.addEventListener('abort',()=>close(false),{once:true});
    });
  }};
  const run=createRun({runId:'video',topic:tape.topic,count,engine,edit:false,promptVariant:'c',now:()=>ms,
    emit(type,data) {
      // Keep the provider's measured completion, including parsing and layout.
      if(type==='run.done') data={...data,t:tape.doneMs,elapsedMs:tape.doneMs};
      events.push({type,ms:data.t,data});
    }});
  try {
    for(const p of tape.pieces) {
      ms=p.ms;
      const worker=pending.get(key(p.stage,p.n,p.attempt));
      check(worker,'녹화와 현재 제품의 생성 순서가 다릅니다');
      if(p.text) worker.onText(p.text);
      if(p.end) worker.close(p.failed);
      // Finish all line-triggered promise continuations before the next delta.
      if(p.end || p.text.includes('\n')) await drain();
    }
    await drain();
    check(run.status==='done' && events.at(-1).type==='run.done','재생에서 완료 이벤트가 누락됐습니다');
    const deck=run.deck();
    check(deck.slides.length===count && deck.slides.every(s=>s.complete && !s.fallback));
    return {standIn:tape.standIn,engine:tape.engine,topic:tape.topic,doneMs:tape.doneMs,events,deck};
  } finally {
    run.cancel();
  }
}

async function main() {
  const {values:v}=parseArgs({options:{engine:{type:'string'},topic:{type:'string'},
    'stand-in':{type:'string'},overwrite:{type:'boolean'}}});
  check(Boolean(v['stand-in'])!==Boolean(v.engine) && (!v.engine || ['codex','claude'].includes(v.engine)),
    '--engine claude 또는 --engine codex와 --topic을 지정하십시오');
  const old=await readFile(fixture,'utf8').catch(error=>{if(error.code!=='ENOENT') throw error;});
  check(!old || v.overwrite || JSON.parse(old).standIn===true,'실제 녹화가 있습니다. 교체하려면 --overwrite를 지정하십시오');
  const controller=new AbortController();
  const stop=()=>controller.abort();
  for(const name of ['SIGINT','SIGTERM','SIGHUP']) process.once(name,stop);
  const tmp=new URL('./fixtures/run.json.'+process.pid+'.tmp',import.meta.url);
  try {
    const tape=v['stand-in'] ? standIn(await readFile(v['stand-in'],'utf8')) :
      await capture(createEngine(v.engine,{env:process.env}),v.topic?.trim(),{signal:controller.signal});
    await playRecording(tape);
    await mkdir(new URL('./fixtures/',import.meta.url),{recursive:true});
    await writeFile(tmp,JSON.stringify(tape,null,2)+'\n',{flag:'wx',mode:0o600});
    controller.signal.throwIfAborted();
    await rename(tmp,fixture);
    console.log(JSON.stringify({engine:tape.engine,standIn:tape.standIn,doneMs:tape.doneMs,pieces:tape.pieces.length}));
  } finally {
    await rm(tmp,{force:true});
    for(const name of ['SIGINT','SIGTERM','SIGHUP']) process.off(name,stop);
  }
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  main().catch(error=>{console.error(error.message.match(/[가-힣]/u)?error.message:'녹화하지 못했습니다. 엔진과 입력을 확인하십시오');process.exitCode=1;});
}
