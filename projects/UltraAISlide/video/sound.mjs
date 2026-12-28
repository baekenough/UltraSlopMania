// Original score. One bar is two seconds. All instruments, the short room
// reflections and the UI sounds are generated here, without samples.
import { spawnSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { cues, duration } from './cues.mjs';

export const rate=48000;
const tau=2*Math.PI;
const hz=note=>440*2**((note-69)/12);
const sine=x=>Math.sin(tau*x);
const clamp=x=>Math.max(0,Math.min(1,x));
const palette=[
  [38,53,60,64,69], [34,53,57,62,65], [41,52,57,60,67],
  [36,52,55,62,69], [43,53,57,62,70], [33,55,60,64,69]
];
const progression=[0,1,2,3,0,5,1,3,2,0,4,1,2,3,1,2,2];

function arrange(sheet,seconds) {
  const length=Math.round(rate*seconds);
  const L=new Float64Array(length),R=new Float64Array(length);
  let seed=0x31597;
  function noise() {
    seed=(Math.imul(1664525,seed)+1013904223)>>>0;
    return seed/2147483648-1;
  }
  function play(at,len,level,pan,sample,attack=.002,release=.014) {
    const first=Math.round(at*rate),last=Math.min(length,first+Math.round(len*rate));
    const left=Math.sqrt(1-pan)*level,right=Math.sqrt(1+pan)*level;
    for(let i=Math.max(first,0);i<last;i++) {
      const t=(i-first)/rate;
      const y=sample(t)*clamp(t/attack)*clamp((len-t)/release);
      L[i]+=left*y; R[i]+=right*y;
    }
  }
  function bell(at,note,level,pan,len=.55) {
    const f=hz(note);
    play(at,len,level,pan,t=>{
      const p=t*f;
      return (sine(p+.11*Math.exp(-22*t)*sine(2.01*p))+.17*sine(2.004*p)*Math.exp(-14*t)
        +.08*sine(3.94*p)*Math.exp(-27*t))*Math.exp(-4*t/len);
    },.003,.06);
  }
  function chord(at,notes,len,level) {
    notes.forEach((n,i)=>{
      const f=hz(n);
      play(at+.012*i,len,level,[.44,-.42,.15,-.15][i],t=>
        (sine(t*f)+.48*sine(t*f*1.003)+.21*sine(2*t*f)*Math.exp(-4*t))*
        Math.exp(-1.7*t/len)*(.9-.1*Math.cos(2*tau*t)),.038,len*.32);
    });
  }
  function bass(at,note,len,level) {
    const f=hz(note);
    play(at,len,level,0,t=>Math.tanh(1.35*(sine(t*f)+.25*sine(2*f*t)+
      .13*sine(3*f*t)*Math.exp(-14*t)))*Math.exp(-1.2*t/len),.014,.065);
  }
  function kick(at,level) {
    play(at,.345,level,0,t=>Math.exp(-13.6*t)*sine(51*t+2.9*(1-Math.exp(-43*t)))+
      .13*noise()*Math.exp(-330*t),.001);
  }
  function rim(at,level) {
    let low=0;
    play(at,.145,level,.072,t=>{
      low+=.29*(noise()-low);
      return low*Math.exp(-29*t)+.47*sine(192*t)*Math.exp(-41*t)+.22*sine(420*t)*Math.exp(-66*t);
    },.0007);
  }
  function tick(at,level,pan,len=.061) {
    let old=0;
    play(at,len,level,pan,t=>{
      const x=noise(),y=x-old;
      old=x;
      return (y+.35*sine(5570*t))*Math.exp(-5.2*t/len);
    },.0004);
  }
  function wash(at,len,level,pan) {
    let dark=0,light=0;
    play(at,len,level,pan,t=>{
      const u=t/len;
      const x=noise();
      dark+=.06*(x-dark);
      light+=(.09+.29*u)*(x-light);
      return (light-dark)*(Math.sin(Math.PI*u)**2);
    });
  }
  const cut=id=>sheet.find(e=>e.id===id)?.time??seconds;
  const finish=cut('finish'),brand=cut('brand');
  for(let b=0;b<Math.ceil(seconds/2);b++) {
    const at=2*b;
    const [root,...notes]=palette[progression[b%progression.length]];
    if(at>=brand) break;
    const level=at<3?.78:at>=22?.9:1;
    chord(at,notes,Math.min(2.24,brand+.18-at),.063*level);
    if(at<30) {
      for(const [i,n,d] of [[0,root,.58],[.747,root+12,.19],[1.015,root,.27],[1.38,root+7,.32]]) {
        if(at+i<finish && at+i>finish-.65) continue;
        bass(at+i+.036,n,d,.28*level);
      }
    }
    // A different pickup in alternate bars. Leave space around the completion cue.
    const pattern=b%2 ? [[.25,1],[.625,2],[1.25,3],[1.75,1]] : [[0,3],[.375,2],[.875,0],[1.125,1],[1.625,2]];
    for(const [off,k] of pattern) {
      const t=at+off;
      if(t>=brand-.3 || Math.abs(t-finish)<.48 || (t<3 && k===2)) continue;
      bell(t,notes[k]+(k===0?12:0),.122*level,k*.19-.35,.51);
      bell(t+.375,notes[k]+(k===0?12:0),.027*level,.45-k*.17,.34);
    }
    for(let i=0;i<4;i++) {
      const t=at+i*.5;
      if(t>=brand-.5 || (t>finish-.8 && t<=finish)) continue;
      if(i===0 || i===2 || (t>=3.5 && t<21.5)) kick(t,(i%2?.27:.38)*level);
      if(i%2 && t>=3.5) rim(t,.216*level);
      if(t>=3) tick(t+.253,.064*level,(i%2?.3:-.31),i===3?.109:.062);
      if(t>=6 && t<22 && i===2) tick(t+.383,.032,.25);
    }
  }
  for(const [index,{time:t,kind,id}] of sheet.entries()) {
    const pan=index%2?.3:-.3;
    switch(kind) {
      case 'key': case 'click': case 'tick': {
        const f=kind==='key'?910+index%4*74:kind==='tick'?1890:1280;
        const level=kind==='key'?.091:.145;
        play(t,.072,level,pan,s=>(sine(s*f)+.45*sine(2.25*s*f)+.51*noise())*Math.exp(-88*s),.0006);
        tick(t+.016,level*.4,-pan,.034);
        break;
      }
      case 'pop':
        play(t,.18,.14,pan,s=>sine(780*s-11*(1-Math.exp(-38*s)))*Math.exp(-23*s));
        break;
      case 'whoosh':
        wash(t-.185,.31,.174,pan);
        wash(t-.132,.29,.11,-pan);
        break;
      case 'hit':
        play(t,.51,.29,0,s=>sine(48*s+2.55*(1-Math.exp(-34*s)))*Math.exp(-8.5*s));
        wash(t-.034,.165,.21,pan);
        if(id==='brand') {
          chord(t,[53,57,60,67],3.15,.062);
          bass(t,41,1.48,.228);
        }
        break;
      case 'chime': {
        if(id==='finish') {
          wash(t-1.14,1.21,.19,-.12);
          for(let j=0;j<3;j++) play(t-1,.985,.027,j*.3-.3,
            s=>sine((210+j*105)*(s+.52*s*s))*s*s,.03,.035);
        }
        const notes=id==='finish'?[67,72,76,81]:[69,72,77];
        notes.forEach((note,i)=>bell(t+i*.091,note,.143,pan*(i%2?1:-1),id==='finish'?1.37:2.45));
        break;
      }
      default: throw new Error('알 수 없는 소리 종류입니다');
    }
  }
  const a=Math.round(.171*rate),b=Math.round(.248*rate);
  for(let i=0;i<length;i++) {
    // Small cross-channel reflections and a soft, linked bus ceiling.
    if(i>=b) { L[i]+=.105*R[i-a];R[i]+=.118*L[i-b]; }
    const fade=clamp(i/(rate*.004))*clamp((length-1-i)/(rate*.58));
    L[i]=Math.tanh(1.7*L[i])*fade;
    R[i]=Math.tanh(1.7*R[i])*fade;
  }
  return [L,R];
}

function pcm([L,R],gain=1) {
  const data=Buffer.alloc(44+L.length*4);
  data.write('RIFF');data.writeUInt32LE(data.length-8,4);data.write('WAVEfmt ',8);
  data.writeUInt32LE(16,16);data.writeUInt16LE(1,20);data.writeUInt16LE(2,22);
  data.writeUInt32LE(rate,24);data.writeUInt32LE(rate*4,28);
  data.writeUInt16LE(4,32);data.writeUInt16LE(16,34);
  data.write('data',36);data.writeUInt32LE(data.length-44,40);
  for(let i=0;i<L.length;i++) {
    data.writeInt16LE(Math.round(L[i]*gain*32767),44+i*4);
    data.writeInt16LE(Math.round(R[i]*gain*32767),46+i*4);
  }
  return data;
}

export function measure(wav) {
  const proc=spawnSync('ffmpeg',['-hide_banner','-nostdin','-i','pipe:0','-af',
    'loudnorm=I=-14:TP=-1.7:LRA=9:print_format=json','-f','null','-'],{input:wav,encoding:'utf8',timeout:30000});
  const json=proc.stderr?.match(/\{\s*"input_i"[^}]*\}/)?.[0];
  if(proc.status!==0 || !json) throw new Error('ffmpeg 음량 측정에 실패했습니다');
  const info=JSON.parse(json);
  return {lufs:Number(info.input_i),peak:Number(info.input_tp)};
}
export function synthesize(sheet=cues,seconds=duration) {
  const mix=arrange(sheet,seconds);
  const {lufs,peak}=measure(pcm(mix));
  if(!Number.isFinite(lufs+peak)) throw new Error('소리 신호가 비어 있습니다');
  return pcm(mix,10**(Math.min(-14-lufs,-1.85-peak)/20));
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const file=resolve(process.argv[2]??fileURLToPath(new URL('../out/intro.wav',import.meta.url)));
  const wav=synthesize();
  await mkdir(dirname(file),{recursive:true});
  await writeFile(file,wav);
  console.log(JSON.stringify({file,rate,duration,...measure(wav)}));
}
