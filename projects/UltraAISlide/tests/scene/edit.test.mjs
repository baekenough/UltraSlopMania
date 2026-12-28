import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDeckText, reviseSlide, serializeDeck } from '../../skills/ultra-ai-slide/lib/core/spec.mjs';
import { layout, layoutDeck } from '../../skills/ultra-ai-slide/lib/core/layout.mjs';
import { validateScene } from '../../skills/ultra-ai-slide/lib/core/scene.mjs';
import { getTheme } from '../../skills/ultra-ai-slide/lib/core/themes.mjs';
import { plainText } from '../../skills/ultra-ai-slide/lib/core/text.mjs';
import { assemble } from './fixtures.mjs';

const lines = objects=>objects.map(obj=>JSON.stringify(obj));
const at = (deck,n)=>deck.slides.find(s=>s.n===n);
function body(s,overrides={}) {
  const {title,sub,plannedItems,items,notes}={...s,...overrides};
  return lines([{t:'head',title,sub,items:plannedItems},...items,{t:'notes',text:notes}]);
}
function check(deck,n,input) {
  const prior=structuredClone(deck), copy=structuredClone(input);
  const result=reviseSlide(deck,n,input);
  assert.deepEqual(deck,prior);
  assert.deepEqual(input,copy);
  assert.deepEqual(reviseSlide(deck,n,input),result);
  if (result.ok) {
    const s=result.slide;
    assert.ok(s.complete && s.hasHead && !s.fallback);
    assert.equal(s.outlineTitle,plainText(s.title));
    assert.equal(s.brief,'');
    for (const k of ['n','kind','tone','variant','art']) assert.deepEqual(s[k],at(deck,n)[k]);
    const scene=layout(s,getTheme(deck.theme),{complete:true,count:deck.count,footer:deck.footer});
    assert.deepEqual(validateScene(scene),[]);
  }
  return result;
}
function accept(deck,n,input) {
  const result=check(deck,n,input);
  assert.ok(result.ok,n+' '+result.reason);
  return result.slide;
}
function reject(deck,n,input,reason) {
  assert.deepEqual(check(deck,n,input),{ok:false,reason});
}
function roundTrip(deck) {
  const wire=serializeDeck(deck);
  const read=parseDeckText(wire);
  assert.deepEqual(read.skipped,[]);
  assert.equal(serializeDeck(read.deck),wire);
  assert.deepEqual(read.deck,deck);
  assert.deepEqual(layoutDeck(read.deck),layoutDeck(deck));
}

test('A18 — every kind, ignored art, unchanged structure and icons, round trips',()=>{
  const {deck}=assemble();
  assert.equal(new Set(deck.slides.map(s=>s.kind)).size,10);
  for (const original of deck.slides) {
    original.brief='이전 수치 999';
    const items=original.items.map(({icon,...item})=>item);
    const input=body(original,{title:'오늘은 '+original.title+'.',items});
    input.splice(1,0,...lines([{t:'art',name:'calendar',icon:'bell'}]));
    input.push(...lines([{t:'art',name:'storefront'}]));
    const slide=accept(deck,original.n,input);
    assert.equal(slide.title,'오늘은 '+original.title);
    assert.deepEqual(slide.items,original.items);
    assert.notEqual(slide.items,original.items);
    assert.notEqual(slide.warnings,original.warnings);
    if (slide.art) {
      assert.notEqual(slide.art,original.art);
      assert.notEqual(slide.art.extras,original.art.extras);
    }
    deck.slides[original.n-1]=slide;
    reject(deck,slide.n,input,'unchanged');
    roundTrip(deck);
  }
  assert.ok(!serializeDeck(deck).includes('이전 수치 999'));
});

test('A18 — later variant, nondefault tone, plain outline, original art and parser aliases',()=>{
  const {deck}=assemble();
  const source=at(deck,2);
  const extra={...source,n:11,variant:1-source.variant,title:'저장한 파일을 엽니다',tone:'dark',brief:'지난 일정'};
  deck.count++;
  deck.slides.push(extra);
  const input=lines([{t:'head',title:'*오늘*부터\n함께 씁니다.',sub:'한 곳에 모읍니다.'},
    {t:'notes',text:'먼저 권한을 확인합니다. 이후 직접 기록합니다.'}]);
  const replacement=accept(deck,11,input);
  assert.equal(replacement.outlineTitle,'오늘부터 함께 씁니다');
  assert.equal(replacement.notes,'먼저 권한을 확인합니다\n이후 직접 기록합니다');
  deck.slides[10]=replacement;
  const flow=at(deck,4);
  const revised=accept(deck,4,body(flow,{items:flow.items.map((item,i)=>i ? item : {t:'item',title:'로그인하기'})}));
  assert.equal(revised.items[0].label,'로그인하기');
  assert.equal(revised.items[0].icon,flow.items[0].icon);
  deck.slides[3]=revised;
  roundTrip(deck);
});

test('A18 — reject unknown, fallback, malformed, absent, invalid, identical and empty edits',()=>{
  const {deck}=assemble();
  const slide=at(deck,4);
  const input=body(slide,{sub:'파일에 권한을 추가합니다'});
  reject(deck,0,input,'unknown-slide');
  reject(deck,11,input,'unknown-slide');
  reject(deck,'4',input,'unknown-slide');
  at(deck,7).fallback=true;
  reject(deck,7,input,'fallback');
  for (const line of ['','not json','null','[]','한'.repeat(3000),null,{},'{"t":"notes"}',
    '{"t":"slide","n":4}','{"t":"deck"}','{"t":"say","text":"오류"}','{"t":"end"}','{"t":"fix","n":5}']) {
    reject(deck,4,[...input,line],'skipped-line');
  }
  reject(deck,4,[],'missing-head');
  reject(deck,4,input.slice(1),'missing-head');
  reject(deck,4,input.slice(0,-1),'missing-notes');
  reject(deck,4,[input[0],...input.slice(2)],'item-count');
  reject(deck,4,body(slide,{notes:plainText(slide.title)+'!'}),'notes');
  reject(deck,4,body(slide),'unchanged');
  reject(deck,4,body(slide,{plannedItems:2}),'unchanged');
  reject(deck,4,body(slide,{notes:at(deck,2).notes}),'repeated');
  reject(deck,4,body(slide,{notes:'새로운 漢 표시'}),'character');
  reject(deck,4,body(slide,{sub:'너'.repeat(91)}),'finding');
});

test('A18 — compare checks each side, including reversed arrival and independent icon overrides',()=>{
  const {deck}=assemble();
  const s=at(deck,6);
  const swapped=structuredClone(s.items);
  swapped.find(i=>i.t==='point' && i.side==='left').side='right';
  reject(deck,6,body(s,{items:swapped}),'item-count');
  const reversed=s.items.filter(i=>i.side==='right').concat(s.items.filter(i=>i.side==='left'))
    .map(({icon,...item})=>item);
  reversed[0].title='다른 자료';
  const replacement=accept(deck,6,body(s,{items:reversed}));
  for (const side of ['left','right']) {
    const icon=list=>list.find(i=>i.t==='side' && i.side===side).icon;
    assert.equal(icon(replacement.items),icon(s.items));
  }
  reversed[0].icon='clock';
  assert.equal(accept(deck,6,body(s,{items:reversed})).items[0].icon,'clock');
});

test('A18 — reject new hard or soft findings, retain an existing soft finding',()=>{
  const {deck}=assemble();
  const s=at(deck,5);
  const change=values=>body(s,{items:s.items.map((item,i)=>({...item,...values[i]}))});
  reject(deck,5,change([{}, {}, {value:'80'}]),'finding');
  reject(deck,5,change([{}, {}, {value:'완료'}]),'finding');
  reject(deck,5,change([{}, {}, {value:'80',unit:'원'}]),'finding');
  reject(deck,5,body(s,{title:'한 번에 25분입니다'}),'finding');
  s.title='한 번에 25분입니다';
  accept(deck,5,body(s,{notes:'계산의 기준을 정해 봅니다'}));
  const normal=at(deck,4);
  const long='워'.repeat(85);
  const withLong={...normal,sub:long};
  assert.ok(layout(withLong,getTheme()).issues.some(i=>i.id==='head.sub' && i.code==='truncated'));
  reject(deck,4,body(normal,{sub:long}),'finding');
  normal.sub=long;
  accept(deck,4,body(normal,{notes:'설명을 더합니다'}));
  reject(deck,4,body(normal,{notes:'가'.repeat(801)}),'finding');
});

test('A18 — characters are checked in the body and notes and allowed if already present',()=>{
  const {deck}=assemble();
  const s=at(deck,7);
  for (const ch of ['漢','字']) {
    reject(deck,7,body(s,{notes:'이전에 없던 '+ch+' 표시입니다'}),'character');
    reject(deck,7,body(s,{items:s.items.map((item,i)=>i ? item : {...item,title:'자료'+ch+'표시'})}),'character');
    const prior=s.notes;
    s.notes='원래 있던 '+ch+' 표시입니다';
    accept(deck,7,body(s,{notes:'이미 쓰던 '+ch+' 표시입니다'}));
    s.notes=prior;
  }
});

test('A18 — edit separators are converted while standalone dots and products of units stay',()=>{
  for (const dot of ['·','ㆍ']) {
    const {deck}=assemble();
    const s=at(deck,7);
    const items=s.items.map((item,i)=>i ? item : {...item,title:'읽기'+dot+'쓰기'});
    const revised=accept(deck,7,body(s,{items,title:'*조회'+dot+'쓰기 시간*을 비교합니다.',
      notes:'점(.) 파일까지 확인합니다. N'+dot+'m과 ‘'+dot+'’ 표시를 구분합니다.'}));
    assert.equal(revised.title,'*조회, 쓰기 시간*을 비교합니다');
    assert.equal(revised.outlineTitle,'조회, 쓰기 시간을 비교합니다');
    assert.equal(revised.items[0].title,'읽기, 쓰기');
    assert.equal(revised.notes,'점(.) 파일까지 확인합니다\nN'+dot+'m과 ‘'+dot+'’ 표시를 구분합니다');
    deck.slides[6]=revised;
    roundTrip(deck);
    reject(deck,7,body(revised,{title:'*조회'+dot+'쓰기 시간*을 비교합니다'}),'unchanged');
  }
});

test('A18 — new exact repetitions across fields, old repetition and sequential edits',()=>{
  const {deck}=assemble();
  const s=at(deck,3), other=at(deck,9);
  const existing='로그인 오류는 IT 지원팀에 문의하십시오';
  other.items[0].desc=existing;
  const note='계정을 열어 봅니다\n로그인오류는 it 지원팀에 문의하십시오!';
  reject(deck,3,body(s,{notes:note}),'repeated');
  reject(deck,3,body(s,{sub:existing}),'repeated');
  reject(deck,3,body(s,{sub:'로그인 오류는 IT\n지원팀에 문의하십시오'}),'repeated');
  reject(deck,3,body(s,{items:s.items.map((i,k)=>k ? i : {...i,text:existing})}),'repeated');
  s.notes=existing;
  accept(deck,3,body(s,{title:'최종본을 한곳에 모읍니다',notes:note}));
  s.notes='처음에는 계정만 열어 봅니다';
  const changed=accept(deck,9,body(other,{items:other.items.map((i,k)=>k ? i : {...i,desc:'권한을 요청합니다'})}));
  deck.slides[8]=changed;
  deck.slides[2]=accept(deck,3,body(s,{notes:note}));
  reject(deck,9,body(changed,{sub:existing}),'repeated');
  roundTrip(deck);
});

test('A18 — exact sentence threshold and near-duplicate titles on both sides of the revision',()=>{
  const {deck}=assemble();
  const s=at(deck,2), other=at(deck,7);
  other.notes='가나다라마바사아자차카타';
  reject(deck,2,body(s,{sub:other.notes}),'repeated');
  accept(deck,2,body(s,{sub:'가나다라마바사아자차카파'}));
  other.notes='가나다라마바사아자차카';
  accept(deck,2,body(s,{sub:other.notes}));
  other.title='업무 기록을 한 번 더 확인합니다';
  reject(deck,2,body(s,{title:'업무 기록을 한 번 확인합니다'}),'finding');
  reject(deck,7,body(other,{title:s.title}),'finding');
  s.title=other.title;
  accept(deck,2,body(s,{notes:'기존 중복을 유지해도 다른 부분을 고칩니다'}));
});

test('A18 — a figure correction can retain a repeated sentence and discards the old figure in metadata',()=>{
  const {deck}=assemble();
  const s=at(deck,5);
  s.brief='질문 하나에 2분, 총 24분';
  const repeated='같은 시간에 담당자도 다른 일을 멈춥니다';
  at(deck,7).notes=repeated;
  s.notes=repeated;
  const items=structuredClone(s.items);
  items[1].value='3';
  items[2].value='36';
  const input=body(s,{title:'질문 12개에 *36분*이 듭니다',sub:'질문 하나에 3분을 잡았습니다',items});
  const fixed=accept(deck,5,input);
  assert.equal(fixed.outlineTitle,'질문 12개에 36분이 듭니다');
  assert.ok(!JSON.stringify(fixed).includes('24분'));
  deck.slides[4]=fixed;
  roundTrip(deck);
});
