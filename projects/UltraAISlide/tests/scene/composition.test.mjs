import test from 'node:test';
import assert from 'node:assert/strict';
import { KINDS, TONES } from '../../skills/ultra-ai-slide/lib/core/constants.mjs';
import { ART_NAMES } from '../../skills/ultra-ai-slide/lib/core/art.mjs';
import { createDeckAssembler, parseDeckText, serializeDeck } from '../../skills/ultra-ai-slide/lib/core/spec.mjs';
import { layout, layoutDeck } from '../../skills/ultra-ai-slide/lib/core/layout.mjs';
import { THEMES } from '../../skills/ultra-ai-slide/lib/core/themes.mjs';
import { validateScene } from '../../skills/ultra-ai-slide/lib/core/scene.mjs';
import { assemble, blocks, sample } from './fixtures.mjs';

const {deck}=assemble();
const draw=(slide,complete=true)=>layout(slide,THEMES.harbor,{complete});
const by=(scene,id)=>scene.elements.find(e=>e.id===id);
const fields=(scene,key)=>scene.elements.filter(e=>e.id.endsWith('.'+key));
const words=e=>e.lines.map(line=>line.runs.map(r=>r.text).join('')).join('\n');
const variants=kind=>kind==='cover' ? [0,1,2] : [0,1];
const send=(a,obj)=>assert.notEqual(a.push(JSON.stringify(obj),{source:'combined'}).type,'skip');

test('A1 S10 — title alone determines the first composition, then each kind advances independently',()=>{
  const reached=KINDS.map(()=>new Set());
  for (let i=0;i<24;i++) {
    const title='오늘의 업무 계획 '+i;
    const a=createDeckAssembler({topic:'첫 주제',theme:'plum'});
    const b=createDeckAssembler({topic:'다른 주제',theme:'forest'});
    send(a,{t:'deck',title,count:20});
    send(b,{t:'deck',title,count:10});
    const seen=[];
    for (let j=0;j<20;j++) {
      const k=j%10;
      const kind=KINDS[k];
      const start={t:'slide',n:j+1,kind,title:'목차 '+j};
      send(a,start);
      const v=a.slide(j+1).variant;
      seen.push(v);
      if (j<10) {
        send(b,start);
        assert.equal(b.slide(j+1).variant,v);
        reached[k].add(v);
      } else assert.equal(v,(seen[k]+1)%variants(kind).length);
      for (const line of blocks[k]) send(a,JSON.parse(line));
      assert.equal(a.slide(j+1).variant,v);
    }
    const final=a.finish();
    assert.deepEqual(final.slides.map(s=>s.variant),seen);
    const wire=serializeDeck(final);
    assert.ok(!wire.includes('"variant"'));
    const reopened=parseDeckText(wire);
    assert.deepEqual(reopened.skipped,[]);
    assert.deepEqual(reopened.deck,final);
    if (i<3) assert.deepEqual(layoutDeck(reopened.deck),layoutDeck(final));
  }
  KINDS.forEach((kind,i)=>assert.deepEqual([...reached[i]].sort(),variants(kind),kind));
  for (const s of deck.slides) {
    const arrangements=variants(s.kind).map(variant=>{
      const scene=draw({...s,variant});
      const places=scene.elements.filter(e=>!['art','bg','header'].includes(e.group))
        .map(({id,x,y,w,h,align})=>[id,x,y,w,h,align]);
      return JSON.stringify(places);
    });
    assert.equal(new Set(arrangements).size,arrangements.length,s.kind);
  }
});

test('A1 S4 — only the earliest requesting side gets colour, regardless of order and defaults',()=>{
  for (const first of ['left','right']) for (const one of [true,false,undefined]) for (const two of [true,false,undefined]) {
    const a=createDeckAssembler();
    send(a,{t:'slide',n:2,kind:'compare',title:'두 방법'});
    send(a,{t:'head',title:'두 방법을 비교합니다',items:2});
    const second=first==='left'?'right':'left';
    const requested=(one??first==='right') ? first : (two??second==='right') ? second : null;
    let before;
    for (const [side,accent] of [[first,one],[second,two]]) {
      send(a,{t:'side',side,accent,title:'확인'});
      for (const text of ['일정을 봅니다','결과를 공유합니다']) send(a,{t:'point',text,side});
      const frame=draw(a.slide(2),false);
      if (before) for (const el of before.elements) assert.deepEqual(by(frame,el.id),el);
      before=frame;
    }
    const slide=a.slide(2);
    const sides=slide.items.filter(i=>i.t==='side');
    assert.deepEqual(sides.filter(s=>s.accent).map(s=>s.side),requested?[requested]:[]);
    // Older in-memory inputs can still have two requests.
    sides.forEach(s=>s.accent=true);
    for (const variant of [0,1]) {
      const frame=draw({...slide,variant});
      const keys=fields(frame,'panel').filter(e=>e.fill===THEMES.harbor.tones[slide.tone].accent);
      assert.deepEqual(keys.map(e=>e.step),[first==='left'?0:1]);
    }
  }
});

function bounds(elements) {
  assert.ok(elements.length);
  return {left:Math.min(...elements.map(e=>e.x)),right:Math.max(...elements.map(e=>e.x+e.w)),
    top:Math.min(...elements.map(e=>e.y)),base:Math.max(...elements.map(e=>e.y+e.h))};
}

test('A1 S8 — reserve a 48-unit gap before any registered picture arrives',()=>{
  for (const kind of ['cover','statement','closing']) for (const variant of variants(kind)) {
    for (const mode of ['short','spaced','solid','latin']) {
      const {slide}=sample(kind,kind==='closing'?2:0,mode,variant);
      const head=draw({...slide,art:null,items:[],notes:'',complete:false},false);
      for (const name of ART_NAMES) {
        const sc=draw({...slide,art:{name,icon:'folder',extras:['key','users']}});
        assert.deepEqual(validateScene(sc),[]);
        assert.deepEqual(sc.issues,[]);
        for (const e of head.elements) assert.deepEqual(by(sc,e.id),e);
        const a=bounds(sc.elements.filter(e=>e.group==='art'));
        const b=bounds(sc.elements.filter(e=>e.group==='head'));
        const gap=Math.max(a.left-b.right,b.left-a.right,a.top-b.base,b.top-a.base);
        assert.ok(gap>=48,[kind,variant,mode,name,gap].join(' '));
      }
    }
  }
});

function light(hex,grey) {
  const rgb=hex.slice(1).match(/../g).map(c=>parseInt(c,16)/255);
  const luma=([r,g,b])=>0.2126*r+0.7152*g+0.0722*b;
  const linear=c=>c<=0.04045?c/12.92:((c+0.055)/1.055)**2.4;
  return 0.05+(grey ? linear(Math.round(255*luma(rgb))/255) : luma(rgb.map(linear)));
}

test('G4 — emphasis stays on the ink side of the paper at 4.5 in colour and greyscale',()=>{
  for (const theme of Object.values(THEMES)) for (const tone of TONES) {
    const p=theme.tones[tone];
    const surfaces=new Set([p.bg]);
    for (const slide of deck.slides) for (const variant of variants(slide.kind)) {
      const sc=layout({...slide,tone,variant},theme);
      for (const e of sc.elements.filter(e=>e.group==='bg')) surfaces.add(e.fill);
    }
    for (const bg of surfaces) for (const grey of [false,true]) {
      const ground=light(bg,grey);
      const emphasis=light(p.accent,grey);
      const ink=light(p.ink,grey);
      assert.ok((ground-emphasis)*(ground-ink)>0,theme.id+' '+tone);
      for (const fg of [emphasis,ink]) assert.ok(Math.max(fg/ground,ground/fg)>=4.5,[theme.id,tone,bg,grey].join(' '));
    }
  }
});

test('S6 S8 — short points gain scale, four rows retain hierarchy, four terms all have tiles',()=>{
  for (const variant of [0,1]) {
    for (const n of [2,3]) {
      const {slide}=sample('compare',n,'short',variant);
      const sc=draw({...slide,sub:''});
      const panels=fields(sc,'panel');
      assert.ok(panels.every(e=>e.h<(variant?240:300)));
      assert.ok(sc.elements.filter(e=>e.id.includes('.point-')).every(e=>e.size>=36));
    }
    for (const kind of ['steps','checklist']) for (const sub of ['','항목마다 표시합니다','먼저 기한을 확인합니다\n그다음 담당자를 정합니다']) {
      const sc=draw({...sample(kind,4,'short',variant).slide,sub,title:'네 항목을 확인합니다\n오늘부터 시작합니다'});
      for (const e of fields(sc,'title').filter(e=>e.step>=0 && e.group!=='head')) {
        const desc=by(sc,e.group+'.desc');
        assert.ok(e.size>=desc.size*1.25,[kind,e.size,desc.size].join(' '));
        assert.equal(e.lines[0].runs[0].weight,800);
        assert.equal(desc.lines[0].runs[0].weight,500);
      }
      if (kind==='steps') assert.ok(by(sc,'bg.cut-0').d.includes(' C '));
    }
    const {slide}=sample('equation',4,'short',variant);
    slide.items.forEach((item,i)=>Object.assign(item,{value:['3','12,900','9,900','약 3.91'][i],
      unit:['%','원','원','%'][i],op:['','×','÷','='][i],accent:i===3}));
    for (const complete of [false,true]) {
      const sc=draw(slide,complete);
      assert.deepEqual(validateScene(sc),[]);
      const tiles=fields(sc,'tile');
      assert.equal(tiles.length,4);
      const heading=by(sc,'head.sub')??by(sc,'head.title');
      const free=720-heading.y-heading.h;
      assert.ok(tiles.every(e=>e.h>=free*0.54 && e.h<=free*0.72));
      assert.ok(tiles.every(e=>Math.abs(e.y+e.h/2-(720-free/2))<1));
      assert.ok(tiles[3].h-tiles[0].h<=24);
    }
  }
});

test('S8 — body centres, horizontal gutters and bottom margin with or without a subtitle',()=>{
  for (const kind of ['flow','timeline','compare']) for (const n of [2,3,4]) {
    for (const variant of [0,1]) for (const sub of ['','세부 조건을 알려 줍니다\n일정을 비교합니다']) {
      const {slide}=sample(kind,n,'short',variant);
      slide.title=sub?'여러 팀의 담당자에게\n첫날 일정을 알립니다':'첫날 일정을 봅니다';
      slide.sub=sub;
      if (kind==='flow') for (const item of slide.items) item.label='출입증을 받아\n담당자에게 전달';
      const sc=draw(slide);
      assert.deepEqual(validateScene(sc),[]);
      assert.deepEqual(sc.issues,[]);
      for (const key of ['label','desc']) {
        const fieldsInRow=fields(sc,key);
        for (const [i,e] of fieldsInRow.entries()) {
          if (kind==='flow') assert.ok(720-e.y-e.h>=40);
          if (i && e.x>fieldsInRow[i-1].x) assert.ok(e.x-fieldsInRow[i-1].x-fieldsInRow[i-1].w>=24);
        }
      }
      if (!sub && !(kind==='flow' && variant)) {
        const body=bounds(sc.elements.filter(e=>e.group.startsWith('item-')));
        const title=by(sc,'head.title');
        const offset=(body.top+body.base-title.y-title.h-720)/2;
        assert.ok(Math.abs(offset)<40,[kind,n,variant,offset].join(' '));
      }
    }
  }
});

test('S7 — keep duration, auxiliary predicates and conditionals in real headlines',()=>{
  for (const [kind,title,pairs] of [
    ['statement','아버지, 30년 동안 일해 주셔서 *고마워요*',['30년 동안','일해 주셔서']],
    ['statement','가 보고 싶으신 곳이 생기면 *함께 가겠습니다*',['가 보고 싶으신 곳이']],
    ['closing','오늘 *우선 과제와 담당자*가 정해지면 바로 시작합니다',['담당자가 정해지면']]
  ]) for (const variant of [0,1]) {
    const sc=draw({...sample(kind,0,'short',variant).slide,title,sub:''});
    assert.deepEqual(sc.issues,[]);
    const shown=words(by(sc,'head.title'));
    for (const phrase of pairs) assert.ok(shown.includes(phrase),shown);
    assert.doesNotMatch(shown,/\n생기면\n/u);
  }
});
