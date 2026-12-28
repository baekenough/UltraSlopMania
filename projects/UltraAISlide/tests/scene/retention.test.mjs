import test from 'node:test';
import assert from 'node:assert/strict';
import { KINDS, KIND_INFO } from '../../skills/ultra-ai-slide/lib/core/constants.mjs';
import { createDeckAssembler, parseDeckText, serializeDeck, reviseSlide } from '../../skills/ultra-ai-slide/lib/core/spec.mjs';
import { layout, layoutDeck } from '../../skills/ultra-ai-slide/lib/core/layout.mjs';
import { getTheme } from '../../skills/ultra-ai-slide/lib/core/themes.mjs';
import { renderSceneSvg } from '../../skills/ultra-ai-slide/lib/core/render.mjs';
import { validateScene } from '../../skills/ultra-ai-slide/lib/core/scene.mjs';
import { familyContext, pictureCast } from '../../skills/ultra-ai-slide/lib/core/text.mjs';
import { sample } from './fixtures.mjs';

const by=(sc,id)=>sc.elements.find(e=>e.id===id);
const shown=e=>e.lines.map(l=>l.runs.map(r=>r.text).join('')).join(' ');
const draw=(slide,complete=true)=>layout(slide,getTheme(),{complete});
const wire=lines=>lines.map(line=>JSON.stringify(line)).join('\n');
const send=(a,obj)=>a.push(JSON.stringify(obj),{source:'combined'});

function start(kind,count=2) {
  const a=createDeckAssembler();
  for (const o of [
    {t:'deck',title:'이어서 할 일'}, {t:'slide',n:1,title:'처음'}, {t:'head',title:'오늘의 계획'}, {t:'end'},
    {t:'slide',n:2,kind,title:'이어서 할 일'}, {t:'head',title:'함께 준비합니다',items:count}
  ]) assert.notEqual(send(a,o).type,'skip');
  return a;
}

const types = [
  ['dialog','say',{text:'한마디',who:'화자'}],['flow','node',{label:'출발'}],
  ['equation','term',{value:'123',unit:'분',label:'시간'}],['compare','side',{title:'왼쪽'}],
  ['compare','point',{text:'비교점'}],['steps','step',{title:'준비',desc:'설명'}],
  ['timeline','moment',{label:'오늘',desc:'할 일'}],['checklist','check',{title:'결과',desc:'확인'}],
  ['closing','chip',{text:'다음',desc:'일정'}]
];

test('A2 — native fields win, every other text field survives or is named, independent of key order',()=>{
  for (const [kind,t,native] of types) for (const reverse of [false,true]) {
    const fields=['title','text','label','name','heading','desc','description','sub','value','unit','note','who','extra'];
    for (const key of fields) {
      const a=start(kind);
      const data={t,n:2,side:'left',icon:'users',op:'×',mark:'dot',accent:true,...native};
      if (!(key in native)) data[key]='숨은문구';
      const obj=reverse ? Object.fromEntries(Object.entries(data).reverse()) : data;
      const change=send(a,obj);
      assert.equal(change.type,'slide',t+' '+key);
      const s=a.slide(2), item=s.items[0];
      for (const [k,v] of Object.entries(native)) assert.equal(item[k],v,t+' '+key+' '+k);
      const kept=key in native || Object.values(item).includes(data[key]);
      assert.deepEqual(change.unused??[],kept ? [] : [t+'.'+key]);
      assert.deepEqual(s.warnings,kept ? [] : ['unused-text','unused-text:'+t+'.'+key]);
      assert.ok(!JSON.stringify(change).includes('숨은문구'));
    }
  }
});

test('A2 — fill empty matching fields without reusing a number as its own caption',()=>{
  for (const [kind,fields,expected] of [
    ['steps',{name:'로그인',sub:'인증합니다'},{title:'로그인',desc:'인증합니다'}],
    ['timeline',{title:'오늘',text:'업무 확인'},{label:'오늘',desc:'업무 확인'}],
    ['checklist',{heading:'인사',description:'담당자를 만납니다'},{title:'인사',desc:'담당자를 만납니다'}],
    ['closing',{title:'인사',desc:'함께해 주셔서 고맙습니다.'},{text:'인사',desc:'함께해 주셔서 고맙습니다'}],
    ['closing',{label:'시작',sub:'한 줄 씁니다'},{text:'시작',desc:'한 줄 씁니다'}],
    ['dialog',{speaker:'팀장',label:'같이 가요'},{who:'팀장',text:'같이 가요'}],
    ['flow',{name:'첫날'},{label:'첫날'}],['compare',{title:'출근'},{text:'출근'}],
    ['equation',{text:0,unit:'원'},{value:'0',unit:'원',label:''}],
    ['equation',{value:40,title:'시간',unit:'분'},{value:'40',unit:'분',label:'시간'}]
  ]) {
    const a=start(kind);
    assert.equal(send(a,{t:'item',...fields}).unused,undefined);
    const item=a.slide(2).items[0];
    for (const [k,v] of Object.entries(expected)) assert.equal(item[k],v,kind+' '+k);
  }
  for (const kind of KINDS) {
    const a=start(kind);
    send(a,{t:'head',title:'인사',desc:'설명'});
    send(a,{t:'notes',note:'발표 문장입니다.'});
    assert.equal(a.slide(2).sub,'설명');
    assert.equal(a.slide(2).notes,'발표 문장입니다');
    if (!KIND_INFO[kind].itemType) assert.equal(send(a,{t:'item',text:'없음'}).reason,'wrong-kind');
  }
});

test('A2 — unused fields keep original line numbers, including repeats, with no raw values or skipped count',()=>{
  const lines=[
    {t:'slide',n:1,title:'시작'},{t:'head',title:'시작'},{t:'end'},
    {t:'slide',n:2,kind:'flow',title:'흐름'},{t:'head',title:'시작합니다',items:2},
    {t:'item',title:'왼쪽',desc:'개인정보',note:'비공개',empty:' ',flag:true},
    {t:'node',label:'오른쪽',desc:'별도 설명',extra:{text:'비밀'}},{t:'end'}
  ];
  const {deck,skipped,unused}=parseDeckText(wire(lines));
  assert.deepEqual(skipped,[]);
  assert.deepEqual(unused,[[6,'node.desc'],[6,'node.note'],[7,'node.desc'],[7,'node.extra']]
    .map(([line,detail])=>({line,reason:'unused-text',detail})));
  assert.deepEqual(deck.slides[1].warnings,['unused-text','unused-text:node.desc','unused-text:node.note','unused-text:node.extra']);
  assert.equal(deck.slides[1].fallback,false);
  assert.doesNotMatch(JSON.stringify({deck,unused}),/개인정보|비공개|비밀|별도 설명/);
  assert.deepEqual(parseDeckText(serializeDeck(deck)).unused,[]);
  const a=start('flow');
  for (const obj of lines.slice(5,7)) assert.ok(send(a,obj).unused.includes('node.desc'));
  assert.deepEqual(a.complete(2),{ok:false,soft:true,reason:'unused-text'});
  a.reset(2);
  assert.deepEqual(a.slide(2).warnings,[]);
});

test('A2 — field names are sanitized before live, slide and file diagnostics, at most ten per line',()=>{
  const a=start('flow');
  const node={t:'node',label:'처음', ['x'.repeat(3000)]:'비공개',
    ['a\u0080\u009b\u202eb\u2069']:'비공개', ['\u202e']:'비공개', empty:' ', flag:false};
  for (let i=0;i<12;i++) node['extra'+i]=0;
  const expected=['node.'+'x'.repeat(40),'node.ab','node.?',...Array.from({length:7},(_,i)=>'node.extra'+i)];
  const change=send(a,node);
  assert.deepEqual(change.unused,expected);
  assert.equal(change.unusedOmitted,5);
  const warnings=['unused-text',...expected.map(field=>'unused-text:'+field)];
  assert.deepEqual(a.slide(2).warnings,warnings);
  const result=parseDeckText(wire([
    {t:'slide',n:1,title:'시작'},{t:'head',title:'시작'},{t:'end'},
    {t:'slide',n:2,kind:'flow',title:'흐름'},{t:'head',title:'흐름',items:2},
    node,{t:'node',label:'끝'},{t:'end'}
  ]));
  assert.deepEqual(result.skipped,[]);
  assert.deepEqual(result.unused,expected.map(detail=>({line:6,reason:'unused-text',detail})));
  assert.equal(result.unusedOmitted,5);
  assert.deepEqual(result.deck.slides[1].warnings,warnings);
  assert.doesNotMatch(JSON.stringify(result),/비공개|[\p{Cc}\p{Cf}]|x{41}/u);
});

test('A2 — file and live reports share a 200-field budget and count all 78,149 inputs',()=>{
  const lines=[{t:'slide',n:1,title:'시작'},{t:'head',title:'시작'},{t:'end'}];
  const fields=Object.fromEntries(Array.from({length:823},(_,i)=>['k'+i.toString(36),0]));
  for (let n=2;n<=20;n++) {
    lines.push({t:'slide',n,kind:'flow',title:'흐름 '+n},{t:'head',title:'흐름 '+n,items:5});
    for (let i=0;i<5;i++) {
      const extras=n===20 && i===4 ? Object.fromEntries(Object.entries(fields).slice(0,787)) : fields;
      lines.push({t:'node',label:String(i),...extras});
    }
    lines.push({t:'notes',text:'마무리합니다'},{t:'end'});
  }
  const source=wire(lines);
  const result=parseDeckText(source);
  assert.deepEqual(result.skipped,[]);
  assert.equal(result.unused.length,200);
  assert.equal(result.unusedOmitted,78149-200);
  assert.equal(result.deck.slides.length,20);
  assert.ok(result.deck.slides.slice(1).every(s=>s.warnings.includes('unused-text') && !s.fallback));
  assert.deepEqual(result.deck.slides.at(-1).warnings,['unused-text']);
  const live=createDeckAssembler();
  let reported=0, omitted=0;
  for (const line of source.split('\n')) {
    const change=live.push(line,{source:'combined'});
    const count=change.unused?.length ?? 0;
    assert.ok(count<=10);
    reported+=count;
    omitted+=change.unusedOmitted ?? 0;
  }
  assert.equal(reported,result.unused.length);
  assert.equal(omitted,result.unusedOmitted);
});

test('A1 A3 S12 — action detail survives streaming, editing, SVG and two save cycles',()=>{
  const a=start('closing',1);
  const question='내일 출근하면 어디로 가면 됩니까?';
  send(a,{t:'item',title:'질문 예시',desc:question});
  const scene=draw(a.slide(2),false);
  send(a,{t:'notes',text:'궁금할 때 메시지를 보내 주세요.'});
  assert.equal(a.complete(2).ok,true);
  const deck=a.finish(), saved=serializeDeck(deck);
  const again=parseDeckText(saved);
  assert.deepEqual(again,{deck,unused:[],skipped:[]});
  assert.deepEqual(parseDeckText(serializeDeck(again.deck)),again);
  const final=layoutDeck(again.deck).scenes[1];
  for (const e of scene.elements) assert.deepEqual(by(final,e.id),e);
  const desc=by(final,'item-1.desc'), title=by(final,'item-1.text'), card=by(final,'item-1.card');
  assert.equal(desc.container,card.id);
  assert.ok(card.w<800 && desc.size>=26 && title.size>=desc.size*1.25);
  assert.ok(desc.y>=title.y+title.h && title.lines[0].runs[0].weight>desc.lines[0].runs[0].weight);
  assert.equal(shown(desc),question);
  assert.equal(desc.step,0);
  assert.ok(renderSceneSvg(final,{maxStep:0}).includes(question));
  assert.equal(final.notes,'궁금할 때 메시지를 보내 주세요');
  const update=reviseSlide(deck,2,[
    {t:'head',title:'함께 준비합니다'}, {t:'item',title:'질문 예시',desc:'어디에서 만날까요?'},
    {t:'notes',text:final.notes}
  ].map(o=>JSON.stringify(o)));
  assert.equal(update.ok,true);
  assert.equal(update.slide.items[0].desc,'어디에서 만날까요?');
});

test('S12 — independent card widths, long actions and captions in either order, stable at every append',()=>{
  const items=[
    {text:'문의'}, {text:'목록 확인'}, {text:'마무리할 업무를 고릅니다',icon:'list'},
    {text:'질문 예시',desc:'회신은 언제 받을 수 있을까요?'},
    {text:'오늘 맡은 일을 먼저 확인합니다'.slice(0,16),desc:'아침에 확인할 일과 오후에 확인할 일을 따로 적어 둡니다'.padEnd(32,'요').slice(0,32)},
    {text:'가'.repeat(16),desc:'나'.repeat(32),icon:'users'},
    {text:'W'.repeat(16),desc:'W'.repeat(32),icon:'users'}
  ];
  for (const n of [1,2,3]) for (const variant of [0,1]) for (const align of ['left','center']) {
    for (let k=0;k<items.length;k++) for (const reverse of [true,false]) {
      const a=start('closing',n);
      const list=Array.from({length:n},(_,i)=>items[(k+i)%items.length]);
      if (reverse) list.reverse();
      const drawNow=complete=>draw({...a.slide(2),headingAlign:align,variant},complete);
      let last=drawNow(false);
      for (const item of list) {
        assert.equal(send(a,{t:'chip',...item}).unused,undefined);
        const sc=drawNow(false);
        for (const e of last.elements) assert.deepEqual(by(sc,e.id),e);
        last=sc;
      }
      assert.equal(a.complete(2).ok,true);
      const sc=drawNow(true);
      assert.deepEqual(validateScene(sc),[]);
      assert.deepEqual(sc.issues,[]);
      assert.deepEqual(sc.elements,last.elements);
      for (const [i,item] of list.entries()) {
        const g='item-'+(i+1)+'.';
        const card=by(sc,g+'card');
        assert.equal(shown(by(sc,g+'text')),item.text.trim());
        if (!item.desc && item.text.length<6) assert.ok(card.w<310);
        if (item.desc) {
          const desc=by(sc,g+'desc');
          assert.equal(shown(desc),item.desc.trim());
          assert.ok(desc.size>=26);
          assert.equal(desc.step,0);
        }
      }
    }
  }
  const a=start('closing');
  send(a,{t:'chip',text:'시작'});
  send(a,{t:'chip',text:'오늘은 두 사람에게 연락합니다'});
  const sc=draw(a.slide(2));
  assert.ok(by(sc,'item-1.card').w<by(sc,'item-2.card').w);
  assert.equal(a.slide(2).items[0].desc,'');
});

test('S12 — use the ordinary 48-character description cap and preserve the 32-character target',()=>{
  for (const n of [32,40,48,49]) {
    const a=start('closing',1);
    const desc='계획을 함께 세웁니다 '.repeat(5).slice(0,n-1)+'요';
    send(a,{t:'chip',text:'약속',description:desc});
    if (n<=48) {
      assert.equal(a.slide(2).items[0].desc,desc);
      assert.deepEqual(a.slide(2).warnings,[]);
    } else {
      assert.equal(a.complete(2).reason,'truncated');
      assert.deepEqual(a.slide(2).warnings,['truncated','truncated:chip.desc']);
    }
  }
});

test('S4 — family roles combine only the deck title and the accepted headline in each hero composition',()=>{
  const picture=sc=>sc.elements.filter(e=>e.group==='art');
  for (const [base,head,parent] of [['아버지','선물','father'],['선물','아빠','father'],['부친','기념일','father'],
    ['어머니','선물','mother'],['선물','엄마','mother'],['모친','기념일','mother'],
    ['부모님','함께','both'],['아버지','어머니','both'],['가족','모두','both']]) {
    for (const [a,b,child] of [['아들','함께','son'],['오늘','딸','daughter'],['딸','아들','neutral'],['우리','가족','neutral']]) {
      for (const kind of ['cover','statement','closing']) {
        const n=kind==='cover'?1:2;
        const source=createDeckAssembler();
        send(source,{t:'deck',title:base+' '+a});
        if (n>1) {
          send(source,{t:'slide',n:1,title:'시작'});
          send(source,{t:'head',title:'처음'});
          send(source,{t:'end'});
        }
        send(source,{t:'slide',n,kind,title:'자료'});
        send(source,{t:'head',title:head+' '+b,items:0,sub:'어머니와 아버지, 아들과 딸'});
        send(source,{t:'art',name:'people',icon:'heart',cast:'team',parent:'mother',child:'daughter'});
        const slide=source.slide(n);
        assert.deepEqual(pictureCast(slide),{cast:'family',parent,child});
        for (const variant of kind==='cover' ? [0,1,2] : [0,1]) {
          const art=picture(draw({...slide,variant},false));
          assert.equal(art.some(e=>e.id==='art.silver-b'),parent==='both');
          assert.equal(art.some(e=>e.id==='art.tail-b'),parent!=='both' && child==='daughter');
        }
        send(source,{t:'notes',text:'부모님과 아들, 딸'});
        send(source,{t:'end'});
        const saved=serializeDeck(source.finish());
        assert.doesNotMatch(saved,/"(cast|parent|child|family)":/);
        assert.deepEqual(picture(layoutDeck(parseDeckText(saved).deck).scenes[n-1]),picture(draw(slide,false)));
      }
    }
  }
  assert.deepEqual(pictureCast({title:'딸기와 사과를 받아들입니다'}),{cast:'team',parent:'both',child:'neutral'});
});

test('S4 — child roles recognize common endings only on a family word',()=>{
  for (const [word,child] of [['아들','son'],['딸','daughter']]) {
    for (const suffix of ['인','이','로서','로','의','과','은','는','에게','로서의','입니다']) {
      const title='오늘은 '+word+suffix+' 제가 전합니다';
      const expected={cast:'family',parent:'father',child};
      assert.deepEqual(pictureCast({family:familyContext('아버지'),title}),expected,title);
      assert.deepEqual(pictureCast({family:familyContext(title),title:'아버지'}),expected,title);
    }
  }
  for (const title of ['의견을 받아들인 이유','제안을 받아들이는 법','딸기와 산딸기','힘이 딸리는 날','딸꾹질','딸인형']) {
    assert.equal(familyContext(title),undefined,title);
  }
});

test('S11 — left-aligned bodies use the same axis as the headline and preserve every previous element',()=>{
  for (const kind of KINDS) {
    const info=KIND_INFO[kind];
    if (info.art) continue;
    for (let n=info.min;n<=info.max;n++) for (const variant of [0,1]) {
      for (const mode of ['short','latin','spaced']) {
        const {slide}=sample(kind,n,mode,variant);
        slide.headingAlign='left';
        slide.title='첫날에 해야 할 일을 정리합니다';
        const label=[kind,n,variant,mode].join(' ');
        let last;
        for (let i=0;i<=slide.items.length;i++) {
          const sc=draw({...slide,items:slide.items.slice(0,i)},false);
          for (const e of last?.elements??[]) assert.deepEqual(by(sc,e.id),e,label);
          assert.deepEqual(validateScene(sc),[],label);
          last=sc;
        }
        const sc=draw(slide);
        assert.deepEqual(validateScene(sc),[],label);
        assert.deepEqual(sc.issues,[],label);
        const first=sc.elements.filter(e=>e.group==='item-1');
        const frame=first.find(e=>/\.(back|row|rule|node|mark|tile|panel|who)$/.test(e.id));
        const h=by(sc,'head.title');
        if (h.w<600) assert.ok(frame.x>h.x+h.w && h.lines.length<=3,label);
        else assert.ok(Math.abs(frame.x-h.x)<=1,label);
      }
    }
  }
});

test('S7 — a longer final predicate can share a line with its time expression',()=>{
  const {slide}=sample('flow',3,'short');
  const scene=draw({...slide,title:'인상안의 *누적 매출*은 35개월째부터 적어집니다',sub:''});
  const h=by(scene,'head.title');
  assert.ok(h.lines.at(-1).runs.map(r=>r.text).join('').includes('35개월째부터 적어집니다'));
});
