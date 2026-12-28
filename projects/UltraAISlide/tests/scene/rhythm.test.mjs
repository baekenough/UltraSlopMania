import test from 'node:test';
import assert from 'node:assert/strict';
import { KINDS, KIND_INFO } from '../../skills/ultra-ai-slide/lib/core/constants.mjs';
import { createDeckAssembler, parseDeckText, serializeDeck } from '../../skills/ultra-ai-slide/lib/core/spec.mjs';
import { layout, layoutDeck } from '../../skills/ultra-ai-slide/lib/core/layout.mjs';
import { validateScene } from '../../skills/ultra-ai-slide/lib/core/scene.mjs';
import { getTheme } from '../../skills/ultra-ai-slide/lib/core/themes.mjs';
import { ART_NAMES } from '../../skills/ultra-ai-slide/lib/core/art.mjs';
import { assemble, sample } from './fixtures.mjs';

const theme=getTheme();
const by=(sc,id)=>sc.elements.find(e=>e.id===id);
const text=el=>el.lines.map(line=>line.runs.map(run=>run.text).join('')).join('\n');
const draw=(slide,complete=true)=>layout(slide,theme,{complete});
const outside=e=>Math.min(e.x,e.y,1280-e.x-e.w,720-e.y-e.h);
const east=e=>e.x+(e.lines && e.align==='left' ? Math.max(...e.lines.map(l=>l.w)) : e.w);
const fields=sc=>sc.elements.filter(e=>e.group.startsWith('item-'));
const titles=sc=>fields(sc).filter(e=>/\.(title|text|label)$/.test(e.id));
const span=es=>Math.max(...es.map(east))-Math.min(...es.map(e=>e.x));

function* cases(modes) {
  for (const kind of KINDS) for (const variant of kind==='cover' ? [0,1,2] : [0,1]) {
    const {min,max}=KIND_INFO[kind];
    for (let n=min;n<=max;n++) for (const mode of modes) {
      const {slide}=sample(kind,n,mode==='mixed'?'short':mode,variant);
      if (mode==='mixed') {
        slide.title='첫날에는 *무엇을* 준비할까요';
        slide.sub='처음 만나는 동료와 일정을 확인합니다';
        slide.items.forEach((item,i)=>{
          if (item.desc) item.desc=i%2 ? '다음 일정을 확인합니다' : '담당자에게 미리 알립니다';
          if (item.title) item.title=i%2 ? '준비' : '일정 조율';
          if (item.t==='point') item.text=i%2 ? '첫날 확인할 사항' : '먼저 할 일을 정리합니다';
          if (item.t==='say') item.text=i%2 ? '알겠습니다' : '내일은 어떤 일을 먼저 하면 좋을까요?';
        });
      }
      yield {slide,kind,n,variant,mode,label:[kind,n,variant,mode].join(' ')};
    }
  }
}

test('R1–R6 — grouping, hierarchy and emphasis across the legal counts in live and finished scenes',()=>{
  for (const {slide,label,kind,variant,n,mode} of cases(['short','mixed','spaced'])) {
    const expected=theme.tones[slide.tone].accent;
    for (const complete of [false,true]) {
      const sc=draw(slide,complete);
      assert.deepEqual(validateScene(sc),[],label);
      assert.deepEqual(sc.issues,[],label);
      const head=by(sc,'head.title');
      for (const e of titles(sc)) {
        const group=fields(sc).filter(f=>f.group===e.group);
        const get=key=>by(sc,e.group+'.'+key);
        assert.ok(head.size>=1.35*e.size,label+' '+e.id);
        for (const d of group.filter(f=>/\.(desc|point-\d+)$/.test(f.id))) {
          assert.ok(e.size>=1.25*d.size && d.size>=26,[label,e.size,d.size].join(' '));
        }
        if (kind==='steps') {
          const gap=e.x-east(get('number'));
          assert.ok(gap>=12 && gap<=32,label);
        }
        if (kind==='steps' || kind==='checklist') {
          const frame=get('row')??get('back')??get('rule');
          const contents=group.filter(f=>f.type==='text'||/\.(icon|box)$/.test(f.id));
          const first=by(sc,'item-1.row')??by(sc,'item-1.back')??by(sc,'item-1.rule');
          assert.deepEqual([frame.x,frame.w],[first.x,first.w],label);
          assert.ok(span(contents)<=frame.w,label+' '+e.id);
          assert.ok(get('icon').x-frame.x>=10,label);
          if (head.x+head.w<frame.x) {
            assert.ok(variant && head.lines.length<=3,label);
            assert.ok(text(head).split('\n').every(l=>l.split(' ').length>=2),label);
          } else assert.ok(head.y+head.h<frame.y,label);
        }
        if (kind==='timeline' && (variant || n>4)) {
          const d=get('desc');
          assert.equal(d.x,e.x,label);
          assert.ok(d.y-e.y-e.h<=32,label);
        }
        if (kind==='compare' && variant && mode==='short') {
          const ink=group.filter(f=>['text','icon','ellipse'].includes(f.type));
          assert.ok(span(ink)>=get('panel').w*0.69,label);
        }
        if (kind==='dialog') {
          if (mode==='short' && n<=3) assert.ok(e.size>=42,label);
          if (mode!=='spaced') assert.ok(get('bubble').w<=1280*0.62,label);
        }
      }
      if (['steps','checklist','compare','equation','flow','timeline'].includes(kind)) {
        const highlight=fields(sc).filter(e=>/\.(row|back|panel|tile|node|mark)$/.test(e.id) && e.fill===expected);
        assert.equal(highlight.length,1,label);
        if (kind==='steps'||kind==='checklist') {
          assert.equal(highlight[0].step,slide.items.findIndex(i=>i.accent),label);
        }
      }
      for (const part of sc.elements.filter(e=>e.group==='art')) assert.ok(outside(part)>=76,label+' '+part.id);
    }
  }
});

test('R1–R6 S4 — adding a very wide word cannot change earlier frames or force a cut at two thirds',()=>{
  for (const {slide,kind,n,variant,label} of cases(['short'])) {
    const wide=sample(kind,n,'latin',variant).slide;
    const items=slide.items.map((item,i)=>i%2 ? wide.items[i] : item);
    let previous;
    for (let i=0;i<=items.length;i++) {
      const sc=draw({...slide,items:items.slice(0,i)},false);
      assert.deepEqual(validateScene(sc),[],label);
      assert.deepEqual(sc.issues,[],label);
      for (const e of previous?.elements??[]) assert.deepEqual(by(sc,e.id),e,label);
      previous=sc;
    }
    const sc=draw({...slide,items});
    assert.deepEqual(validateScene(sc),[],label);
    assert.deepEqual(sc.issues,[],label);
  }
});

test('R4 — the first requested station wins, only a flow defaults to the last node',()=>{
  for (const kind of ['timeline','flow']) for (const variant of [0,1]) for (const accent of [true,false]) {
    const {slide}=sample(kind,4,'short',variant);
    slide.items.forEach(item=>item.accent=accent);
    const keys=fields(draw(slide)).filter(e=>/\.(mark|node)$/.test(e.id)&&e.fill===theme.tones[slide.tone].accent);
    assert.deepEqual(keys.map(e=>e.step),accent ? [0] : kind==='flow' ? [3] : []);
  }
});

test('R5 — the complete visible drawing, including optional strokes, stays within all four margins',()=>{
  for (const {slide,label,kind,variant} of cases(['short','spaced'])) {
    if (!KIND_INFO[kind].art) continue;
    for (const name of ART_NAMES) {
      const sc=draw({...slide,art:{...slide.art,name}});
      const art=sc.elements.filter(e=>e.group==='art');
      assert.ok(art.length>0);
      assert.ok(art.every(e=>outside(e)>=76),label+' '+name);
      if (kind==='cover' && variant===2) assert.equal(by(sc,'bg.cut-1'),undefined);
    }
  }
});

test('R5 — only the deck title and current headline select the cast, never serialized art or notes',()=>{
  const picture=scene=>scene.elements.filter(e=>e.group==='art');
  for (const [title,headline,family] of [
    ['아버지의 퇴직','오늘부터 쉬세요',true],['엄마에게','함께한 날들',true],
    ['인사말','할머니께 드리는 편지',true],['오늘의 인사','*아들*에게',true],
    ['자녀와 함께','처음 만나는 날',true],['할아버지와 함께','오래 기억할게요',true],
    ['일정','부모님과 나눌 시간',true],['우리 가족','소중한 추억',true],
    ['신입 사원 안내','업무용 아이디를 만듭니다',false],['퇴직 인사','응원을 받아들입니다',false],
    ['딸기 재배','동료들의 아이디어',false],['부모 클래스','원인을 찾아내면',false],
    ['우리딸과의 약속','함께 봅니다',true],['오늘 손주들 만나는 날','꽃놀이',true]
  ]) {
    const a=createDeckAssembler();
    const add=o=>a.push(JSON.stringify(o),{source:'combined'});
    add({t:'deck',title,topic:'부모님께'});
    add({t:'slide',n:1,title:'어머니께',kind:'cover'});
    add({t:'head',title:headline});
    add({t:'art',name:'people',icon:'heart',cast:'family',parent:'mother'});
    const live=picture(draw(a.slide(1),false));
    add({t:'notes',text:'아버지와 딸'});
    add({t:'end'});
    const deck=a.finish();
    const saved=serializeDeck(deck);
    assert.doesNotMatch(saved,/"(?:family|cast|parent)":/);
    assert.equal(live.some(e=>e.id==='art.silver-a'),family,title);
    assert.deepEqual(picture(layoutDeck(deck).scenes[0]),live);
    assert.deepEqual(picture(layoutDeck(parseDeckText(saved).deck).scenes[0]),live);
  }
});

test('R6 — both dialogue compositions have the same useful line length before wrapping',()=>{
  for (const variant of [0,1]) {
    const {slide}=sample('dialog',3,'short',variant);
    const line='일정을 정하기 전에 한번 더 확인해요';
    for (const item of slide.items) item.text=line;
    for (const e of titles(draw(slide))) {
      assert.equal(text(e),line);
      assert.equal(e.size,44);
    }
  }
});

test('R7 — keep related predicates and the noun before a numbered key in one phrase',()=>{
  for (const [title,phrase] of [
    ['아버지가 일해 오신 시간을 기억할게요','일해 오신'],
    ['아버지께 해 드린 약속을 기억합니다','해 드린'],
    ['함께 걸어 오신 길을 따라갑니다','걸어 오신'],
    ['인덱스에서 키 30을 먼저 찾아봅니다','키 30을']
  ]) for (const kind of ['statement','closing','cover']) for (const variant of [0,1]) {
    const sc=draw({...sample(kind,0,'short',variant).slide,title,sub:''});
    const visible=text(by(sc,'head.title'));
    assert.ok(visible.includes(phrase),visible);
    assert.equal(visible.replaceAll('\n',' '),title);
  }
});


const frames=sc=>fields(sc).filter(e=>/\.(back|row|rule)$/.test(e.id));
function checkEdges(es,n,label) {
  assert.equal(es.length,n,label);
  assert.equal(new Set(es.map(e=>e.x)).size,1,label);
  assert.equal(new Set(es.map(e=>e.x+e.w)).size,1,label);
}

test('S11 — row and tick edges, first request and outcome semantics are independent of row length',()=>{
  for (const {kind,slide,n,variant,label} of cases(['short'])) {
    if (!['steps','checklist','timeline'].includes(kind)) continue;
    slide.title='함께 처리할 목록입니다';
    const vertical=kind==='timeline' && (variant || n===5);
    if (kind==='timeline' && !vertical) continue;
    const steps=kind==='steps';
    let width;
    for (const longest of [-1,0,n-1]) {
      for (const [title,flags,key] of [
        ['필요 인력',[],null],['계약 미완료',[],null],['최종 결정',[],steps ? n-1 : null],
        ['최종 결정',Array(n).fill(false),null],['작업 완료',[true,true],0],
        ['다음 일정',[false,true,true],1]
      ]) {
        slide.items.forEach((item,i)=>{
          item.accent=flags[i];
          if (item.title) item.title=i===n-1 ? title : '자료 수집';
          item.desc=i===longest ? '가'.repeat(31) : '회의 전에 확인합니다';
        });
        for (const complete of [false,true]) {
          const sc=draw(slide,complete);
          assert.deepEqual(validateScene(sc),[],label);
          assert.deepEqual(sc.issues,[],label);
          const group=vertical ? fields(sc).filter(e=>e.id.endsWith('.mark')) : frames(sc);
          checkEdges(group,n,label);
          if (vertical) {
            for (const part of ['.label','.desc']) checkEdges(fields(sc).filter(e=>e.id.endsWith(part)),n,label);
          } else {
            if (!steps) checkEdges(fields(sc).filter(e=>e.id.endsWith('.box')),n,label);
            if (complete) {
              if (longest===-1) width=group[0].w;
              if (longest>=0) assert.ok(group[0].w>=width,label);
            }
          }
          assert.deepEqual(group.filter(e=>e.fill===theme.tones[slide.tone].accent).map(e=>e.step),key==null ? [] : [key],label);
        }
      }
    }
  }
});

test('S11 — list accent survives live input, saving and reopening, including two requests',()=>{
  for (const kind of ['steps','checklist']) for (const requested of [[],[0,1],[1,2],[2]]) {
    const a=createDeckAssembler();
    const push=o=>a.push(JSON.stringify(o),{source:'combined'});
    push({t:'deck',title:'구독료 인상의 손익'});
    push({t:'slide',n:1,kind:'cover',title:'구독료 인상의 손익'});
    push({t:'head',title:'구독료 인상의 손익'});
    push({t:'end'});
    push({t:'slide',n:2,kind,title:'일정 안내'});
    push({t:'head',title:'함께 처리할 일',items:3});
    let prev=draw(a.slide(2),false);
    for (let i=0;i<3;i++) {
      push({t:KIND_INFO[kind].itemType,title:'회의 자료',desc:'공유하기',...(requested.includes(i)&&{accent:true})});
      const next=draw(a.slide(2),false);
      for (const e of prev.elements) assert.deepEqual(by(next,e.id),e);
      prev=next;
    }
    push({t:'end'});
    const deck=a.finish();
    const saved=serializeDeck(deck);
    assert.doesNotMatch(saved,/headingAlign/);
    const reopened=parseDeckText(saved).deck;
    const flags=deck.slides[1].items.map(item=>item.accent);
    assert.deepEqual(flags.map(Boolean),[0,1,2].map(i=>i===requested[0]));
    if (kind==='checklist') assert.ok(flags.every(v=>typeof v==='boolean'));
    assert.deepEqual(reopened.slides[1].items,deck.slides[1].items);
    assert.deepEqual(layoutDeck(reopened).scenes,layoutDeck(deck).scenes);
    assert.deepEqual(frames(prev),frames(layoutDeck(deck).scenes[1]));
  }
});

test('S11 — a locked deck title sets one anchor across all content kinds and both variants',()=>{
  const alignments=new Set();
  const wire=serializeDeck(assemble().deck).trim().split('\n');
  for (const title of ['신입사원 첫날 안내','3분기 매출이 목표에 못 미친 이유와 4분기 계획']) {
    const deckLine=JSON.stringify({...JSON.parse(wire[0]),title});
    const a=createDeckAssembler();
    for (const line of [deckLine,...wire.slice(1)]) a.push(line,{source:'combined'});
    const deck=a.finish();
    const scenes=layoutDeck(deck).scenes;
    const expected=deck.slides[0].headingAlign;
    alignments.add(expected);
    assert.deepEqual(layoutDeck(parseDeckText(serializeDeck(deck)).deck).scenes,scenes);
    for (const sc of scenes) if (!KIND_INFO[sc.kind].art) {
      const live=by(draw(a.slide(sc.n),false),'head.title');
      assert.equal(live.align,expected);
      assert.deepEqual(live,by(sc,'head.title'));
    }
    for (const {kind,slide,label} of cases(['short','mixed','spaced','latin','solid'])) if (!KIND_INFO[kind].art) {
      const sc=draw({...slide,headingAlign:expected});
      const h=by(sc,'head.title');
      assert.deepEqual([h.align,h.y,h.align==='left'?h.x:h.x+h.w/2],[expected,76,expected==='left'?76:640],label);
      if (h.w<600) assert.ok(h.lines.length<=3 && text(h).split('\n').every(l=>l.split(' ').length>=2),label);
    }
  }
  assert.deepEqual([...alignments].sort(),['center','left']);
  const {slide}=sample('steps',3,'short',1);
  const fit=title=>by(draw({...slide,title,headingAlign:'left'}),'head.title');
  const three=fit('한 달 뒤 두 달 뒤 세 달 뒤');
  assert.equal(three.lines.length,3);
  assert.equal(three.w,318);
  assert.equal(fit('신청자 명단 준비물 목록 담당자 배정 동료들 의견').w,1128);
  assert.equal(fit('점검').w,1128);
  assert.equal(fit('한 달\n두 달\n세 달\n네 달').w,1128);
});

test('S7 — keep amounts and compounds intact and avoid short headline orphans beside art',()=>{
  for (const [title,phrase] of [
    ['금액은 *33만*\n원에서 얼마로 줄어들까요','33만 원에서'],
    ['총 3 천 만 원 이하로 줄입니다','3 천 만 원'],
    ['예산을 2억 3천만 원 늘립니다','2억 3천만 원'],
    ['한 달에 25.8만 원이 필요합니다','25.8만 원이'],
    ['목표 미달 폭이 큰 부문을 찾습니다','미달 폭이'],
    ['구독료를 올리면 장기 고객 가치는 약 22% 줄어듭니다','장기 고객 가치는'],
    ['구독료 인상의 이득은 기간에 따라 다릅니다','구독료 인상의'],
    ['과제마다 완료를 보고할 사람과 기한을 정합니다','과제마다 완료를'],
    ['4분기 과제 범위와 인력 배정, 조정 권한을 승인받습니다','4분기 과제']
  ]) for (const kind of ['statement','cover','closing']) for (const variant of [0,1]) {
    const slide=sample(kind,kind==='closing'?3:0,'short',variant).slide;
    const sc=draw({...slide,title,sub:''});
    const h=by(sc,'head.title');
    const visible=text(h);
    assert.ok(visible.includes(phrase),visible);
    assert.equal(visible.replaceAll('\n',' '),title.replaceAll('*','').replaceAll('\n',' '));
    assert.deepEqual(validateScene(sc),[]);
    if (kind==='closing' && title.startsWith('4분기')) assert.ok(h.size>=76);
  }
});

test('S11 — equation centres use the last heading line and actions never show fallback circles',()=>{
  for (const {kind,slide,n,label} of cases(['short','mixed','spaced'])) {
    if (kind==='equation') for (const sub of ['',slide.sub]) {
      for (const complete of [false,true]) {
        const sc=draw({...slide,sub},complete);
        const last=by(sc,'head.sub')??by(sc,'head.title');
        const room=720-last.y-last.h;
        for (const e of fields(sc).filter(e=>e.id.endsWith('.tile'))) {
          assert.ok(Math.abs(e.y+e.h/2-(720-room/2))<0.02,label);
          assert.ok(e.h>=room*(n===4?0.55:0.63)-0.01,label);
        }
      }
    }
    if (kind==='closing') for (const icon of [undefined,'circle','nonexistent-icon','users']) {
      for (const item of slide.items) item.icon=icon;
      const sc=draw(slide);
      assert.equal(fields(sc).filter(e=>e.type==='icon').length,icon==='users'?n:0,label);
      assert.equal(fields(sc).filter(e=>e.id.endsWith('.next')).length,n,label);
      assert.deepEqual(validateScene(sc),[],label);
    }
  }
});

test('S6 S11 — common measures contain prose and indivisible words at every legal count',()=>{
  for (const {slide,kind,label,mode} of cases(['short','spaced','latin','solid','full'])) {
    for (const complete of [false,true]) {
      const sc=draw(slide,complete);
      assert.deepEqual(validateScene(sc),[],label);
      if (mode!=='full') assert.deepEqual(sc.issues.filter(i=>i.code==='truncated'),[],label);
      const h=by(sc,'head.title');
      for (const t of titles(sc)) {
        assert.ok(h.size>=1.35*t.size,label+' '+t.id);
        const d=by(sc,t.group+'.desc');
        if (!d) continue;
        assert.ok(d.size>=26,label+' '+d.id);
        assert.ok(t.size>=d.size,label+' '+t.id);
      }
      if (kind==='checklist'||kind==='steps') checkEdges(frames(sc),slide.items.length,label);
    }
  }
});

test('S4 S11 — a wider last sentence can grow the whole list by one inset on each side',()=>{
  for (const kind of ['steps','checklist']) for (const v of [0,1]) {
    const {slide}=sample(kind,3,'short',v);
    const live=frames(draw(slide,false))[0];
    slide.items[2].desc='예상 추가 매출이 비슷하면 인력이 덜 드는 과제를 앞에 둡니다';
    const done=frames(draw(slide))[0];
    assert.deepEqual(frames(draw(slide,false))[0],live);
    assert.ok(done.w>live.w && done.w<=live.w+48);
    const reversed=frames(draw({...slide,items:slide.items.slice().reverse()}))[0];
    assert.deepEqual([done.x,done.w],[reversed.x,reversed.w]);
  }
});
