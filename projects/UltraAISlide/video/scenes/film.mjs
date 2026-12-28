import {cuts, fps, keystrokes} from '../cues.mjs';
import {APP_NAME, escapeXml, measureText} from './sources.mjs';
import {f,mix,clamp,phase,ramp,out,camera,project,chapter,sourceTime,stage,timecode} from './timeline.mjs';

// Release switch. Keep off for private renders.
export const SHOW_REPO = true;

const px = n => f(n)+'px';
const xy = (x,y) => 'left:'+px(x)+';top:'+px(y)+';';
const move = (x,y,z=0) => 'translate3d('+px(x)+','+px(y)+','+px(z)+')';
const tilt = (x,y,z) => ' rotateX('+f(x)+'deg) rotateY('+f(y)+'deg) rotateZ('+f(z)+'deg)';
const css = (transform,alpha=1) => 'opacity:'+f(clamp(alpha))+';transform:'+transform;
const div = (cls,style,html='') => '<div class="'+cls+'" style="'+style+'">'+html+'</div>';
const len = (s,size,weight=800) => measureText(s,{size,weight,tracking:-.04});
const fit = (text,limit,max) => Math.min(max,Math.floor(limit/len(text,1)));

// Collect the actual position and advance of each editorial line, including
// transitional frames. The same records drive the frame-by-frame safety test.
function type(log,id,text,x,y,size,colour='white',alpha=1,weight=800) {
  const timer=id==='timer';
  const w=timer?timerWidth(text,size):len(text,size,weight);
  log.push({id,text,x,y,w,h:size*1.1,size,alpha});
  const box=timer?'width:'+px(w)+';':'';
  return div(timer?'type timer-value':'type',xy(x,y)+box+'font-size:'+px(size)+';font-weight:'+weight+';color:var(--'+colour+');opacity:'+f(alpha),escapeXml(text));
}

const timerWidth=(text,size)=>len(text.replace(/\d/g,'0'),size)+size*.2;

function slide(svg,x,y,w,transform='none',cls='') {
  return div('slide '+cls,xy(x-w/2,y-w*9/32)+'width:'+px(w)+';'+css(transform),svg);
}

function topic(t,a,log) {
  let cards='';
  const fan = .45+.43*ramp(t,.08,cuts.spread)-.54*ramp(t,cuts.spread,1.68);
  for (let i=9;i>=0;i--) {
    const submit = ramp(t,cuts.enter+i*.008,cuts.board+i*.008);
    const x = 1436+(.5-i/9)*106*fan;
    const y = 426+(4.5-i)*(14+27*fan)+26*fan+42*ramp(t,cuts.enter-.44,cuts.enter);
    const pose = move(0,-submit*64,-i*22-submit*180)
      +tilt(4+10*fan,-10+7*submit,(4-i)*4.2*fan-4);
    cards+=slide(a.made[i].svg,x,y,690,pose);
  }
  let content=div('stack lens','position:absolute;inset:0',div('depth','',cards));
  const bounce = 10*ramp(t,.36,cuts.ten)*(1-ramp(t,cuts.ten,.72));
  content+=div('logo',xy(125,113)+'width:90px',a.logo);
  content+=type(log,'lead','주제 한 줄로',118,258,143);
  content+=type(log,'slides','슬라이드',118,451,143);
  content+=type(log,'ten','10장',626,413-bounce,193,'mint');
  if (t>=1.25) {
    const start = out(phase(t,1.25,1.64));
    const entered = ramp(t,cuts.enter,cuts.enter+.2);
    const letters=Array.from(a.topic);
    const k = keystrokes.filter(time=>time<=t).length/keystrokes.length;
    const text=letters.slice(0,Math.round(letters.length*k)).join('');
    const size=fit(a.topic,1500,88);
    const tx=126, ty=842-.55*size;
    content+=div('line',xy(tx,929)+'height:5px;width:'+px(1666*start)+';opacity:'+f(.55+.45*entered));
    if (text) content+=type(log,'topic',text,tx,ty,size,'white',1,800);
    content+=div('line',xy(tx+len(text,size)+12,842-size*.51)+'width:7px;height:'+px(size)+';opacity:'+f(start*(1-entered)));
    content+=div('submit',xy(1695+26*entered,799)+css(move(12*(1-start),0),start),
      '<svg viewBox="0 0 80 80" fill="none" stroke="currentColor" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"><path d="M7 40H72M45 13L72 40L45 67"/></svg>');
  }
  if (t>=cuts.enter) content+=timing(t,a,log).html;
  return div('scene','',content);
}

function timing(t,a,log) {
  const finished=t>=cuts.finish;
  const skipping=t<cuts.push && a.start>cuts.board-cuts.enter;
  const rate=t>=cuts.slow && t<cuts.realtime?a.rate:a.normalRate;
  const speed=finished || (rate===1 && t<cuts.slow)?'':rate+'배속';
  const settle=out(phase(t,cuts.finish,cuts.finish+.28));
  let overlay='';
  let right=1816;
  if (!a.standIn && a.durationLabel) {
    const size=76+8*settle;
    right-=timerWidth(a.durationLabel,size);
    overlay+=type(log,'timer',a.durationLabel,right,96-size*.5,size,finished?'mint':'white');
    right-=48;
    if (finished) {
      const label='이번 작업 시간';
      right-=len(label,52,700);
      overlay+=type(log,'result',label,right,69,52,'mint',1,700);
    }
  }
  for (const [id,tag] of [['rate',speed],['skip',skipping?'대기 시간을 건너뜁니다':''],['stand-in',a.standIn?'연출 확인용':'']]) {
    if (!tag) continue;
    right-=len(tag,48,700);
    overlay+=type(log,id,tag,right,70,48,'mint',1,700);
    right-=24;
  }
  return {html:overlay,right};
}

function making(t,a,log) {
  const finished=t>=cuts.finish;
  const parallel=t>=cuts.parallel && t<cuts.wide;
  const subject=t<cuts.parallel;
  const id=subject?'run-topic':parallel?'parallel':finished?'done':'progress';
  const text=subject?a.topic:parallel?'여러 장을 동시에 그립니다':a.status??'';
  const {html,right}=timing(t,a,log);
  let overlay=div('logo',xy(100,65)+'width:72px',a.logo)+html;
  const size=fit(text,right-245,finished?80:64);
  overlay+=type(log,id,text,200,96-size*.5,size);
  return overlay;
}

// Retain enough raster detail when Chromium composites the flying layers.
// The scale comes last, so it never reduces the projected travel distance.
function flight(t,a,lens) {
  let items='';
  for (let i=9;i>=0;i--) {
    const p=project(a.boxes[i],lens);
    const u=phase(t,cuts.flight+i*.01,cuts.gallery-.12+i*.01);
    const fan=ramp(u,0,.56);
    const fly=phase(u,.26,1)**2;
    const dx=p.cx-960, dy=p.cy-583;
    const side=dx/700, vertical=dy/300;
    const angle=side*23+vertical*7;
    const z=fan*(260+78*(i%3))+fly*610;
    const x=side*fan*106+Math.sign(dx)*fly*670;
    const y=vertical*(fan*62+fly*470);
    const pose=move(x,y,z)+tilt(-15*vertical*fan,angle*fan,-8*side*fan)+' scale(0.33333333)';
    items+=slide(a.made[i].svg,p.cx,p.cy,p.w*3,pose,'airborne');
  }
  const enter=ramp(t,cuts.reveal,cuts.gallery);
  const back=enter?slide(a.gallery[0].svg,960,584,1480*enter,'none','hero'):'';
  return back+div('flight lens','',div('depth','',items));
}

const galleryCuts=[cuts.gallery,cuts.timeline,cuts.equation,cuts.offline];
function gallery(t,a,log) {
  const i=t<cuts.timeline?0:t<cuts.equation?1:2;
  const at=galleryCuts[i],end=galleryCuts[i+1];
  const settle=i===0?0:1-out(phase(t,at,at+.25));
  const leave=i===2?0:ramp(t,end-.25,end);
  const dir=i===1?-1:1;
  const pose=move(dir*84*(settle-leave),0)+tilt(0,dir*6*(settle+leave),0);
  // A quarter-second entrance and a 1.25 s centred hold on each example.
  const w=(i===0?1480:1540)+48*out(phase(t,at,at+.25))+24*ramp(t,at+.25,end);
  const caption='다른 주제로 만든 발표';
  const label=i===0?type(log,'examples',caption,(1920-len(caption,56))/2,55,56,'mint'):'';
  return div('scene gallery lens','',label+slide(a.gallery[i].svg,960,i===0?584:540,w,pose,'hero'));
}

function network(u) {
  return '<svg viewBox="0 0 104 104" fill="none" stroke="currentColor" stroke-width="8" stroke-linecap="round">'+
    '<path d="M8 35Q52 -2 96 35 M24 53Q52 29 80 53 M40 70Q52 60 64 70" opacity="'+f(1-.42*u)+'"/>'+
    '<circle cx="52" cy="85" r="5" fill="currentColor" stroke="none"/>'+
    [19,8].map((w,i)=>'<path d="M13 12L91 91" stroke="'+(i?'currentColor':'var(--matte)')+'" stroke-width="'+w+
      '" pathLength="1" stroke-dasharray="1" stroke-dashoffset="'+f(1-u)+'"/>').join('')+'</svg>';
}

function playbackAt(t,a) {
  return a.playback[Math.round((t-cuts.offline)*fps)];
}

function foldedFile(u) {
  const d=112*u, x=1029-d, y=3+d;
  return '<svg viewBox="0 0 1032 720"><path d="M20 3H'+f(x)+'L1029 '+f(y)+
    'V694Q1029 717 1006 717H26Q3 717 3 694V26Q3 3 20 3Z" fill="#1b2229" stroke="#626e7e" stroke-width="3"/>'+
    '<path d="M'+f(x)+' 3v'+f(91*u)+'q0 '+f(21*u)+' '+f(21*u)+' '+f(21*u)+'H1029" fill="#5cf2c0"/></svg>';
}

function bundle(t,a,cx,cy) {
  const open=ramp(t,cuts.offline,cuts.fold);
  // The gallery's equation is the third page of this very file. Let it
  // uncover the other nine, then close the stack with page one on top.
  const order=[9,8,7,6,5,4,3,1,0,2];
  if (t>=cuts.fold) order.unshift(order.pop());
  let cards='';
  for (const i of order) {
    const row=i<3?-1:i<7?0:1;
    const col=i-(row<0?1:row>0?8:4.5);
    const delay=(9-i)*.027;
    const fold=ramp(t,cuts.fold+.09+delay,cuts.file+.05+delay);
    if (i && fold===1) continue;
    const magnitude=open*(1-fold);
    const x=mix(960,cx,open)+col*252*magnitude;
    const y=mix(540,cy,open)+row*149*magnitude;
    const width=mix(i===2?1612:580,238,open)+(i===0?722:286)*fold;
    const hinge=Math.sin(Math.PI*fold);
    const pose=tilt(row*50*hinge,-col*30*hinge,0);
    cards+=slide(a.family[i].svg,x,y,width,pose,'leaf');
  }
  return cards;
}

function offline(t,a,log) {
  const intro=out(phase(t,cuts.offline+.25,cuts.fold));
  const folded=ramp(t,cuts.fold+.1,cuts.file);
  const off=ramp(t,cuts.disconnect,cuts.disconnect+.29);
  const talk=out(phase(t,cuts.talk,cuts.talk+.23));
  const cx=1296,cy=584;
  let content=div('wireless',xy(120,188)+'color:var(--'+(off?'mint':'white')+');opacity:'+f(intro),network(off));
  content+=type(log,'html','HTML 파일 하나로',116,343,85,'mint',intro);
  content+=type(log,'offline','인터넷 없이',115,511+26*(1-talk),108,'white',talk);
  content+=type(log,'talk','발표합니다',115,641+26*(1-talk),108,'white',talk);
  if (folded) {
    content+=div('file',xy(cx-516,176)+'width:1032px;'+css(move(0,38*(1-folded)),folded),foldedFile(folded));
    content+=type(log,'extension','.html',836,213,58,'mint',folded);
  }
  if (t<cuts.file+.3) {
    content+=bundle(t,a,cx,cy);
  } else {
    const {current}=playbackAt(t,a);
    const shift=out(phase(t,cuts.next,cuts.next+.24));
    const panel=slide(a.family[current].svg,480+960*(current?1-shift:0),270,960);
    const last=current && shift<1?slide(a.family[current-1].svg,480-960*shift,270,960):'';
    content+=div('audience',xy(cx-480,cy-270),last+panel);
  }
  return div('scene lens','',content);
}

function presenter(t,a,log) {
  const start=t<cuts.advance?cuts.presenter:cuts.advance;
  const rise=1-out(phase(t,start,start+.24));
  const {current,next,timer}=playbackAt(t,a);
  const note=a.excerpts[current-1];
  const html=a.presenter.replace('id="presenter" aria-label="발표자 보기" hidden','id="presenter" aria-label="발표자 보기"')
    .replace('id="timer"></time>','id="timer">'+timer+'</time>')
    .replace('id="now"></div>',()=> 'id="now">'+a.family[current].svg+'</div>')
    .replace('id="next"></div>',()=> 'id="next">'+a.family[next].svg+'</div>')
    .replace('id="notes" tabindex="0"></div>',()=> 'id="notes" tabindex="0">'+escapeXml(note)+'</div>');
  const title=type(log,'presenter','발표자 보기',118,68,80);
  // The backing panel covers the frame even on the very first tick.
  return div('scene','--lift:'+px(20*rise),html+title);
}

function brand(t,a,log,showRepo) {
  const u=out(phase(t,cuts.brand,cuts.signoff));
  const settle=out(phase(t,cuts.brand+.18,cuts.signoff));
  const size=202, gap=size*.18, icon=size*1.12;
  const width=measureText(APP_NAME,{size,weight:800,tracking:-.02})+size*.036;
  const left=(1920-icon-gap-width)/2;
  const y=showRepo?276:354;
  let content=div('logo',xy(left,y+.05*size)+'width:'+px(icon)+';'+css(move(0,-48*(1-u))+tilt(0,0,-13*(1-u))),a.logo);
  const textY=y+42*(1-u);
  log.push({id:'brand',text:APP_NAME,x:left+icon+gap,y:textY,w:width,h:size*1.06,size,alpha:1});
  content+=div('wordmark',xy(left+icon+gap,textY)+'font-size:'+px(size),escapeXml(APP_NAME).replace('AI','<b>AI</b>'));
  const line='Claude와 Codex에서 쓰는 스킬';
  content+=type(log,'tagline',line,(1920-len(line,80,700))/2,y+281+36*(1-settle),80,'mint',settle,700);
  if (showRepo) {
    const url='github.com/baekenough/UltraSlopMania';
    content+=type(log,'url',url,(1920-len(url,84,700))/2,767,84,'white',ramp(t,cuts.brand+.28,cuts.signoff),700);
  }
  return div('scene','',content);
}

export function frame(seconds,a,showRepo=SHOW_REPO) {
  const t=timecode(seconds);
  const part=chapter(t);
  const log=[];
  const lens=camera(t,a);
  const visible=part==='board';
  let html;
  switch (part) {
    case 'topic': html=topic(t,a,log); break;
    case 'board': html=making(t,a,log); break;
    case 'flight': html=flight(t,a,lens); break;
    case 'gallery': html=gallery(t,a,log); break;
    case 'offline': html=offline(t,a,log); break;
    case 'presenter': html=presenter(t,a,log); break;
    case 'brand': html=brand(t,a,log,showRepo); break;
  }
  const view=xy(stage.x,stage.y)+'width:'+px(stage.w)+';height:'+px(stage.h)+
    ';--source-crop:'+lens.crop.map(px).join(' ')+';opacity:'+Number(visible);
  return {part,t,log,html,view,source:sourceTime(t,a),
    transform:move(lens.x,lens.y)+' scale('+f(lens.zoom)+')'};
}
