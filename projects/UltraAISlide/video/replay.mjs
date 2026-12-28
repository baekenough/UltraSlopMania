// The original UI runs unmodified in its own realm. Advance all intermediate
// paint ticks, even for a single still: cursor trajectories depend on history.
export function virtualClock() {
  let now=0, id=0;
  const frames=new Map(), timers=new Map();
  function schedule(fn,delay=0,period=0,args=[]) {
    const key=++id;
    timers.set(key,{at:now+Math.max(0,Number(delay)||0),fn,args,period});
    return key;
  }
  function advance(target) {
    if(target<now) throw new Error('시계를 되돌리려면 재생을 초기화하십시오');
    for(let guard=0;guard<10000;guard++) {
      let key, next;
      for(const [k,t] of timers) if(t.at<=target && (!next || t.at<next.at)) { key=k; next=t; }
      if(!next) { now=target; return; }
      now=next.at;
      if(next.period) next.at+=next.period;
      else timers.delete(key);
      next.fn(...next.args);
    }
    throw new Error('예약 실행이 끝나지 않았습니다');
  }
  function paint() {
    for(const key of [...frames.keys()]) {
      const fn=frames.get(key);
      frames.delete(key);
      fn?.(now);
    }
  }
  return {
    advance,paint,now:()=>now,
    requestAnimationFrame(fn) { frames.set(++id,fn);return id; },
    cancelAnimationFrame:key=>frames.delete(key),
    setTimeout:(fn,delay,...args)=>schedule(fn,delay,0,args),
    setInterval:(fn,delay,...args)=>schedule(fn,delay,Math.max(1,Number(delay)||1),args),
    clearTimeout:key=>timers.delete(key),clearInterval:key=>timers.delete(key)
  };
}

// Injected ahead of the product module in srcdoc. No scripts or styles are
// taken from a snapshot of the product.
function install(clock) {
  const epoch=Date.UTC(2026,0,1);
  const NativeDate=Date;
  const now=()=>epoch+Math.floor(clock.now());
  window.Date=new Proxy(NativeDate,{
    apply:()=>new NativeDate(now()).toString(),
    construct:(obj,args)=>Reflect.construct(obj,args.length?args:[now()]),
    get:(obj,key)=>key==='now'?now:Reflect.get(obj,key)
  });
  Object.defineProperty(performance,'now',{value:clock.now});
  Object.defineProperty(performance,'timeOrigin',{value:epoch});
  Object.defineProperty(document,'hidden',{value:false});
  Object.defineProperty(document,'visibilityState',{value:'visible'});
  for(const k of ['requestAnimationFrame','cancelAnimationFrame','setTimeout','setInterval','clearTimeout','clearInterval']) {
    window[k]=clock[k];
  }
  // Fixed-size capture: background tabs, focus, resize and stored drafts
  // must have no influence on the state or a second seek to the same frame.
  window.ResizeObserver=undefined;
  Object.defineProperty(window,'sessionStorage',{value:null});
  let stream;
  window.EventSource=class extends EventTarget {
    constructor() { super();stream=this; }
    close() { if(stream===this) stream=null; }
  };
  const starts=new WeakMap();
  function at(animation) {
    if(!starts.has(animation)) {
      starts.set(animation,clock.now());
      animation.pause();
    }
    animation.currentTime=clock.now()-starts.get(animation);
  }
  const animate=Element.prototype.animate;
  Element.prototype.animate=function(...args) {
    const animation=animate.apply(this,args);
    at(animation);
    return animation;
  };
  // getAnimations also covers CSS keyframes, transitions and pseudo-elements.
  function sample() {
    for(const animation of document.getAnimations()) at(animation);
  }
  window.replayClock={
    boot() {
      if(!stream) throw new Error('제품 화면을 시작하지 못했습니다');
      window.dispatchEvent(new Event('resize'));
      sample();
    },
    tick(ms,rows) {
      for(const {type,data,ms:time,seq} of rows) {
        clock.advance(time);
        stream.dispatchEvent(new MessageEvent(type,{data:JSON.stringify(data),lastEventId:seq?'video:'+seq:''}));
      }
      clock.advance(ms);
      sample();
      clock.paint();
      sample();
    }
  };
}

const HZ=60;
export function frameNumber(seconds) {
  if(!Number.isFinite(seconds)) throw new Error('재생 시간을 확인하십시오');
  return Math.max(0,Math.floor(seconds*HZ+1e-7));
}
export function ticks(events) {
  const buckets=[];
  let last=0;
  for(const [seq,e] of events.entries()) {
    if(!Number.isFinite(e.ms) || e.ms<last) throw new Error('녹화 순서가 다릅니다');
    last=e.ms;
    const index=Math.ceil(e.ms*HZ/1000);
    (buckets[index]??=[]).push({...e,seq});
  }
  return buckets;
}
async function resource(url,type) {
  const response=await fetch(url);
  if(!response.ok) throw new Error('재생 자료를 읽지 못했습니다. video/render.mjs로 여십시오');
  return response[type]();
}
const [run,html]=typeof document==='undefined' ? [null,null] : await Promise.all([
  resource('/video/replay.json','json'),resource('/ui/index.html','text')
]);
export const duration=(run?.doneMs??0)/1000;
export const standIn=run?.standIn;
export const topic=run?.topic;
export const deck=run?.deck;
export const events=run?.events;
export const doneMs=run?.doneMs;
export {run};

export function createReplay() {
  const element=document.createElement('iframe');
  element.width='1920';
  element.height='1080';
  element.setAttribute('title','UltraAISlide 제작 과정');
  element.setAttribute('scrolling','no');
  element.tabIndex=-1;
  Object.assign(element.style,{border:'none',display:'block',pointerEvents:'none'});
  const source=html.replace('<head>', '<head><base href="/ui/"><script>('+
    install.toString()+')(('+virtualClock.toString()+')())</script><style>*{caret-color:transparent!important}</style>');
  const buckets=ticks(run.events);
  let clock, frame=-1;
  async function reset() {
    if(!element.isConnected) throw new Error('재생 프레임을 먼저 화면에 배치하십시오');
    const loaded=new Promise((resolve,reject)=>{
      element.onload=()=>{
        if(element.contentDocument?.URL==='about:srcdoc') resolve();
      };
      element.onerror=()=>reject(new Error('재생 프레임을 불러오지 못했습니다'));
    });
    element.srcdoc=source;
    await loaded;
    const doc=element.contentDocument;
    await doc.fonts.load('700 20px "Pretendard Variable"','발표');
    await doc.fonts.ready;
    clock=element.contentWindow.replayClock;
    clock.boot();
    frame=-1;
  }
  function advance(target) {
    for(let k=frame+1;k<=target;k++) clock.tick(k*1000/HZ,buckets[k]??[]);
    frame=target;
  }
  // The consumer owns the mount point. Wait for insertion before loading
  // srcdoc, so moving an already-loaded iframe never loses its app state.
  const mounted=new Promise(resolve=>{
    const observer=new MutationObserver(()=>{
      if(!element.isConnected) return;
      observer.disconnect();
      resolve();
    });
    observer.observe(document.documentElement,{childList:true,subtree:true});
  });
  const ready=mounted.then(async()=>{await reset();advance(0);});
  let pending=ready;
  function seek(seconds) {
    const target=frameNumber(Math.min(duration+2,seconds));
    const render=pending.then(async()=>{
      if(!clock || target<frame || element.contentWindow?.replayClock!==clock) await reset();
      advance(target);
    });
    pending=render.catch(()=>{frame=Infinity;});
    return render;
  }
  function box(n) {
    const card=element.contentDocument?.querySelectorAll('#cards .card')[n-1];
    if(!card) return null;
    const {x,y,width,height}=card.getBoundingClientRect();
    return {x,y,width,height,w:width,h:height,left:x,top:y,right:x+width,bottom:y+height};
  }
  return {ready,duration,element,seek,box,standIn,topic,deck,events,doneMs,run};
}
export const replay=run?createReplay():{};
export const {ready,element,seek,box}=replay;
export default replay;
