import test from 'node:test';
import assert from 'node:assert/strict';
import { createLineSplitter, createDeckAssembler, parseDeckText, serializeDeck, peekOutlineTitle } from '../../skills/ultra-ai-slide/lib/core/spec.mjs';
import { KINDS, KIND_INFO, LIMITS } from '../../skills/ultra-ai-slide/lib/core/constants.mjs';
import { plainText, sanitizeText, parseEmphasis } from '../../skills/ultra-ai-slide/lib/core/text.mjs';
import { getTheme } from '../../skills/ultra-ai-slide/lib/core/themes.mjs';
import { layout, layoutDeck } from '../../skills/ultra-ai-slide/lib/core/layout.mjs';
import { validateScene } from '../../skills/ultra-ai-slide/lib/core/scene.mjs';

function send(a,obj,source='combined',n) {
  return a.push(JSON.stringify(obj),{source,n});
}

test('A2 — exact byte limit, CRLF split, partial Unicode, oversize recovery and final line', () => {
  const lines = [];
  const splitter = createLineSplitter(s => lines.push(s));
  const max = '문'.repeat(2730)+'12';
  for (const s of ['첫',' 줄\r','\n',max,'\r','\n','가'.repeat(2731),'\n',max+'1','\n\n','끝']) splitter.push(s);
  assert.equal(splitter.pending(),'끝');
  splitter.end();
  assert.deepEqual(lines,['첫 줄',max,'','','','끝']);
  assert.equal(splitter.pending(),'');
  assert.equal(createDeckAssembler().push(max+'1',{source:'combined'}).reason,'too-long');
});

test('peek reads an unfinished quoted title, preserving escapes and ignoring broken fragments', () => {
  const prefix = '- {"n":3,"t":"slide","title":"';
  assert.deepEqual(peekOutlineTitle(prefix+'*문서*에 \\"담을\\"\\n내\\uC6A9\\uC'),{n:3,title:'문서에 "담을" 내용'});
  for (const partial of [null,'','{','{"n":2}','{"t":"slide","n":0,"title":"가',prefix+'\u0000']) {
    assert.equal(peekOutlineTitle(partial),null);
  }
});

test('A2 — normalisation, caps and safe literal emphasis', () => {
  assert.equal(sanitizeText('  \u1100\u1161\u0000\t  \u{1f680}  \u200d나 ',10),'가 나');
  assert.equal(sanitizeText('한글 단어 경계',4),'한글');
  assert.equal(sanitizeText('한글 단어 경계',5),'한글 단어');
  assert.equal(sanitizeText(123,3),'123');
  assert.equal(sanitizeText({},8),'');
  assert.equal(plainText(' *표*시\n없이 '),'표시 없이');
  assert.deepEqual(parseEmphasis('한 *두 단어*로'),[{text:'한 ',em:false},{text:'두 단어',em:true},{text:'로',em:false}]);
  assert.deepEqual(parseEmphasis('미완성*'),[{text:'미완성',em:false}]);
});

test('A2 — malformed lines and all documented rejections', () => {
  const a = createDeckAssembler({count:3});
  const combined = {source:'combined'};
  assert.equal(a.push('  ',combined).reason,'empty');
  assert.equal(a.push('{',combined).reason,'not-json');
  assert.equal(a.push('x'.repeat(LIMITS.lineBytes+1),combined).reason,'too-long');
  assert.equal(send(a,{}).reason,'unknown-type');
  assert.equal(send(a,{t:'head'},'outline').reason,'wrong-source');
  assert.equal(send(a,{t:'head',n:2}).reason,'unknown-slide');
  assert.equal(send(a,{t:'slide',n:0}).reason,'bad-number');
  assert.equal(send(a,{t:'slide',n:1}).reason,'missing-text');
  assert.equal(send(a,{t:'slide',n:1,title:'표지',kind:'flow'}).type,'outline');
  assert.equal(send(a,{t:'deck',title:'발표'}).reason,'late-deck');
  assert.equal(send(a,{t:'node',label:'첫째'}).reason,'wrong-kind');
  assert.equal(send(a,{t:'slide',n:4,title:'초과'}).reason,'too-many');
  assert.deepEqual(parseDeckText('잘못된 내용\n{}\n').skipped,[{line:1,reason:'not-json'},{line:2,reason:'unknown-type'}]);
  assert.equal(parseDeckText('{"t":"deck","title":"목차"}').deck.slides.length,0);
});

test('outline adjacency, explicit tone override, variants, source scope, locks and copies', () => {
  const a = createDeckAssembler({theme:'plum',topic:'기록',count:6});
  send(a,{t:'deck',theme:'forest',title:'*문서*',count:12,footer:'*기록*'},'outline');
  for (const [i,kind] of ['flow','cover','compare','compare','steps','statement'].entries()) {
    const tone = i<3 ? 'dark' : undefined;
    send(a,{t:'slide',n:i+1,title:'*제목*',kind,tone},'outline');
  }
  const deck = a.deck();
  assert.equal(deck.theme,'plum');
  assert.equal(deck.count,6);
  assert.equal(deck.title,'문서');
  assert.equal(deck.footer,'기록');
  assert.deepEqual(deck.slides.map(s=>s.kind),['cover','steps','compare','statement','steps','statement']);
  assert.deepEqual(deck.slides.map(s=>s.tone),['dark','dark','accent','light','tint','accent']);
  assert.deepEqual(a.slide(4).warnings,['kind-changed']);
  assert.equal(a.slide(5).variant,1-a.slide(2).variant);
  assert.equal(a.slide(6).variant,1-a.slide(4).variant);
  assert.deepEqual(send(a,{t:'end'},'outline'),{type:'end',n:null});
  deck.slides[0].title='다른 제목';
  a.slide(1).warnings.push('x');
  assert.equal(a.slide(1).title,'제목');
  assert.deepEqual(a.slide(1).warnings,[]);
});

test('items before head, aliases, number conversion, art defaults, latest head wins and reset', () => {
  const a = createDeckAssembler();
  send(a,{t:'slide',n:1,title:'시작'});
  send(a,{t:'art',name:'unknown',extras:['home','key','users']});
  assert.deepEqual(a.slide(1).art,{name:'emblem',icon:'circle',extras:['home','key']});
  send(a,{t:'slide',n:2,title:'순서',kind:'steps'});
  send(a,{t:'item',n:17,name:1,description:'*내용*'},'slide',2);
  assert.equal(a.slide(2).title,'순서');
  assert.deepEqual(a.slide(2).items[0],{t:'step',icon:'circle',title:'1',desc:'내용'});
  send(a,{t:'head',title:'예전 제목',items:4});
  send(a,{t:'head',title:'새 *제목*\n두 줄',items:999});
  assert.equal(a.slide(2).plannedItems,5);
  assert.equal(a.slide(2).title,'새 *제목*\n두 줄');
  assert.deepEqual(a.complete(2),{ok:false,soft:false,reason:'too-few-items'});
  for (let i=0;i<4;i++) send(a,{t:'step',text:i});
  assert.equal(send(a,{t:'item',name:'초과'}).reason,'too-many');
  assert.equal(send(a,{t:'end'},'slide',2).n,2);
  assert.equal(a.slide(2).complete,true);
  assert.ok(a.complete(2).ok);
  assert.equal(a.slide(2).notes,'새 제목\n두 줄');
  a.reset(2);
  assert.equal(a.complete(2).reason,'empty');
  assert.equal(a.fallback(2).kind,'statement');
  assert.equal(a.slide(2).fallback,true);
  a.reset(2);
  assert.equal(a.slide(2).kind,'steps');
  assert.equal(a.slide(2).items.length,0);
  assert.equal(a.slide(2).hasHead,false);
  assert.equal(a.slide(2).complete,false);
});

test('A2 S4 — late art is a single soft warning and never reopens or replaces a picture', () => {
  const a = createDeckAssembler();
  const art = {t:'art',name:'desk',icon:'list',extras:['key']};
  send(a,{t:'slide',n:1,title:'시작'});
  send(a,{t:'head',title:'시작합니다'});
  send(a,{t:'slide',n:2,kind:'closing',title:'마무리'});
  for (const first of [
    {t:'chip',text:'목록 쓰기'}, {t:'item',text:'목록 쓰기'}, {t:'notes',text:'함께 정리합니다.'},
    {t:'end'}, {t:'chip',text:'한'.repeat(90)}
  ]) {
    a.reset(2);
    send(a,{t:'head',title:'다음 일정을 정합니다',items:1});
    assert.deepEqual(a.slide(2).warnings,[]);
    send(a,first);
    const before = a.slide(2);
    const scene = layout(before,getTheme());
    assert.ok(scene.elements.some(e=>e.id==='art.turn'));
    for (let i=0;i<2;i++) {
      assert.equal(send(a,art).type,'slide');
      assert.deepEqual(a.slide(2),{...before,warnings:[...before.warnings,'late-art']});
      assert.deepEqual(layout(a.slide(2),getTheme()),scene);
    }
    const reason = before.warnings.includes('truncated') ? 'truncated' : 'late-art';
    assert.deepEqual(a.complete(2),{ok:false,soft:true,reason});
    const final = a.finish().slides[1];
    assert.equal(final.fallback,false);
    assert.equal(final.art,null);
    assert.deepEqual(layout(final,getTheme()).elements,scene.elements);
  }
  a.reset(2);
  send(a,{t:'head',title:'달력을 펼칩니다'});
  assert.equal(send(a,{t:'notes'}).reason,'missing-text');
  assert.equal(send(a,art).type,'slide');
  assert.equal(send(a,{t:'art',name:'people'}).reason,'too-many');
  assert.equal(a.slide(2).art.name,'desk');
  assert.ok(a.complete(2).ok);
});

test('A3 — serialized closing art stays immediately after the heading and survives reopening', () => {
  const a = createDeckAssembler();
  for (const [n,kind] of [[1,'cover'],[2,'statement'],[3,'closing']]) {
    send(a,{t:'slide',n,kind,title:n+'장'});
    send(a,{t:'head',title:n+'장을 시작합니다',items:1});
    send(a,{t:'art',name:'calendar',icon:'clock',extras:['folder','key']});
    if (kind==='closing') send(a,{t:'chip',text:'일정 잡기'});
    send(a,{t:'notes',text:'일정표를 확인합니다.'});
    send(a,{t:'end'});
    assert.ok(a.complete(n).ok);
  }
  const deck = a.finish();
  const text = serializeDeck(deck);
  const lines = text.trim().split('\n').map(line=>JSON.parse(line).t);
  for (const [i,t] of lines.entries()) if (t==='head') assert.equal(lines[i+1],'art');
  const parsed = parseDeckText(text);
  assert.deepEqual(parsed.skipped,[]);
  assert.deepEqual(parsed.deck,deck);
  assert.deepEqual(layoutDeck(parsed.deck),layoutDeck(deck));
});

test('A2 A3 — a saved picture anywhere in its slide survives two reads, live input stays strict', () => {
  const art = {t:'art',name:'desk',icon:'calendar',extras:['clock']};
  const content = [
    {t:'head',title:'다음 회의를 잡습니다',items:1},
    {t:'chip',text:'날짜 정하기'},
    {t:'notes',text:'가능한 시간을 알려 주세요.'},
    {t:'end'}
  ];
  const lines = [
    {t:'slide',n:1,kind:'cover',title:'회의'},
    {t:'head',title:'회의를 준비합니다'},{t:'end'},
    {t:'slide',n:2,kind:'closing',title:'다음 회의'}
  ];
  function file(at) {
    const body = [...content];
    body.splice(at,0,art);
    return [...lines,...body].map(line=>JSON.stringify(line)).join('\n');
  }
  const expected = parseDeckText(file(1)).deck;
  assert.deepEqual(expected.slides[1].art,{name:'desk',icon:'calendar',extras:['clock']});
  for (let at=0;at<=content.length;at++) {
    const parsed = parseDeckText(file(at));
    assert.deepEqual(parsed,{deck:expected,skipped:[],unused:[]});
    const saved = serializeDeck(parsed.deck);
    const types = saved.trim().split('\n').map(line=>JSON.parse(line).t);
    assert.deepEqual(types.slice(-5),['head','art','chip','notes','end']);
    const again = parseDeckText(saved);
    assert.deepEqual(again,parsed);
    assert.equal(serializeDeck(again.deck),saved);
    assert.deepEqual(parseDeckText(serializeDeck(again.deck)),parsed);
  }
  const live = createDeckAssembler();
  for (const line of file(2).split('\n')) live.push(line,{source:'combined'});
  assert.equal(live.slide(2).art,null);
  assert.deepEqual(live.complete(2),{ok:false,soft:true,reason:'late-art'});
});

test('A2 — file art keeps the first picture, kind checks and original rejection line numbers', () => {
  const text = [
    {t:'slide',n:1,kind:'cover',title:'도입'},
    {t:'head',title:'기록을 남깁니다'}, {t:'notes',text:'첫 장입니다.'},
    {t:'art',name:'document'}, {t:'art',name:'phone'}, {t:'end'},
    {t:'slide',n:2,kind:'statement',title:'한마디'},
    {t:'head',title:'일정을 공유합니다'}, {t:'notes',text:'두 번째 장입니다.'},
    {t:'art',name:'calendar'}, {t:'end'},
    {t:'slide',n:3,kind:'steps',title:'순서'},
    {t:'head',title:'두 단계로 진행합니다',items:2},
    {t:'step',title:'확인'}, {t:'step',title:'공유'}, {t:'art',name:'desk'}, {t:'end'}
  ].map(line=>JSON.stringify(line)).join('\r\n');
  const {deck,skipped} = parseDeckText(text);
  assert.deepEqual(deck.slides.map(s=>s.art?.name),['document','calendar',undefined]);
  assert.ok(deck.slides.every(s=>!s.warnings.includes('late-art')));
  assert.deepEqual(skipped,[{line:5,reason:'too-many'},{line:16,reason:'wrong-kind'}]);
});

test('finish renumbers gaps, truncates or fills trailing slides and round-trips usable content', () => {
  const a = createDeckAssembler({count:5});
  send(a,{t:'slide',n:1,title:'열기'});
  send(a,{t:'head',title:'*열기*',sub:'처음입니다'});
  send(a,{t:'slide',n:3,kind:'checklist',title:'확인합니다'});
  send(a,{t:'slide',n:4,kind:'closing',title:'마칩니다'});
  assert.deepEqual(a.finish({truncate:true}).slides.map(s=>s.n),[1,2,3]);
  const deck=a.finish();
  assert.equal(deck.count,5);
  assert.deepEqual(deck.slides.map(s=>s.kind),['cover','statement','closing','statement','closing']);
  assert.deepEqual(deck.slides.map(s=>s.fallback),[false,true,true,true,true]);
  assert.ok(deck.slides.every(s=>s.notes));
  const {skipped,deck:again}=parseDeckText(serializeDeck(deck));
  assert.deepEqual(skipped,[]);
  assert.deepEqual(again,deck);
});

test('equation operators, percentages, order of operations, tolerance, bad result and soft headline', () => {
  function run(terms,title='계산합니다') {
    const a=createDeckAssembler();
    send(a,{t:'slide',n:2,title,kind:'equation'});
    send(a,{t:'head',title});
    for(const [op,value,unit] of terms) send(a,{t:'term',op,value,unit});
    return { ...a.complete(2),items:a.slide(2).items };
  }
  const result = run([['x','9,900','원'],['/',3,'%'],['=',330000,'원']],'9,900원과 3%로 계산합니다');
  assert.ok(result.ok);
  assert.deepEqual(result.items.map(i=>i.op),['','÷','=']);
  assert.ok(run([['',12],['-',2],['*',3],['=',6]]).ok);
  assert.ok(run([['',100],['x','25%'],['=',25]]).ok);
  assert.ok(run([['',100],['≈',105]]).ok);
  assert.ok(run([['',100],['=',99]]).ok);
  assert.ok(run([['',100],['→',123]]).ok);
  assert.equal(run([['','가정'],['=',123]]).reason,'non-numeric-result');
  for (const terms of [[['',100],['≈',106]],[['',100],['=',102]],[['',1],['/',0],['=',1]]]) {
    const bad = run(terms);
    assert.equal(bad.reason,'equation-mismatch');
    assert.equal(bad.soft,false);
  }
  const soft = run([['',10],['+',2],['=',12]],'13분입니다');
  assert.equal(soft.ok,false);
  assert.equal(soft.soft,true);
  assert.equal(soft.reason,'headline-mismatch');
});

test('A2 — deterministic fuzz, invalid NDJSON and missing or wrongly typed fields', () => {
  let seed = 3497;
  const pick = array => array[(seed = Math.imul(seed,1664525)+1013904223>>>0)%array.length];
  const fields = [false,null,[],{},true,23,'',-12,'__proto__','\\n','음'.repeat(120),'1.25','다음 내용입니다'];
  const a = createDeckAssembler();
  const broken = [];
  for (let i=0;i<3000;i++) {
    const kind = pick(KINDS);
    const n = KINDS.indexOf(kind)+1;
    if (!a.slide(n)) send(a,{t:'slide',n,title:'확인',kind});
    const obj={t:pick(['head','item','item','side','notes','art','end',KIND_INFO[kind].itemType]),n};
    for (const k of ['value','who','op','sub','mark','label','title','items','text','icon','name','extras','side']) obj[k]=pick(fields);
    const raw = JSON.stringify(obj);
    const fragment = raw.slice(0,seed%raw.length);
    broken.push(fragment);
    peekOutlineTitle(fragment);
    a.push(fragment,{source:'combined'});
    a.push(raw,{source:'combined'});
    if (i%7===0) {
      const scene = layout(a.slide(n),getTheme(),{complete:i%2===0});
      assert.deepEqual(validateScene(scene),[],kind);
    }
  }
  const bad = parseDeckText(broken.join('\n'));
  assert.ok(bad.skipped.length>=2990);
  for (const scene of layoutDeck(a.finish()).scenes) assert.deepEqual(validateScene(scene),[]);
});

test('Markdown wrappers, count inferred from content and per-side comparison limits', () => {
  const a=createDeckAssembler();
  const wire=line=>a.push(line,{source:'combined'});
  assert.equal(wire('```json').reason,'empty');
  assert.equal(wire('- {"t":"slide","title":"시작","n":1},').type,'outline');
  send(a,{t:'head',title:'시작'});
  send(a,{t:'slide',n:'2',kind:'compare',title:'대조'});
  send(a,{t:'head',items:0,title:'대조'});
  assert.equal(a.slide(2).plannedItems,1);
  for (const side of ['right','left']) {
    send(a,{t:'side',side,title:side==='right'?'기록한 경우':'기록이 없는 경우'});
    assert.equal(send(a,{t:'side',side,title:'중복'}).reason,'too-many');
    for(let i=0;i<4;i++) assert.equal(send(a,{t:'item',side,text:i}).part,'item');
    assert.equal(send(a,{t:'point',side,text:5}).reason,'too-many');
  }
  assert.ok(a.complete(2).ok);
  assert.equal(a.finish().count,2);
  assert.equal(wire('```').reason,'empty');
});

function calculation(title, terms) {
  const a=createDeckAssembler();
  send(a,{t:'slide',n:2,title,kind:'equation'});
  send(a,{t:'head',title,items:terms.length});
  for (const [op,value,unit,label] of terms) send(a,{t:'term',op,value,unit,label});
  return a.complete(2);
}

test('A2 — claude-T3: both versions of the estimated churn threshold, and signed revenue changes', () => {
  const headline='해지율 *약 3.9%*가 손익분기입니다';
  assert.ok(calculation(headline,[['','3','%'],['×','1.303','배'],['=','약 3.9','%']]).ok);
  assert.ok(calculation(headline,[['','3','%'],['×','12,900','원'],['÷','9,900','원'],['=','약 3.9','%']]).ok);
  const changes=[['','25.8만','원'],['-','33만','원'],['=','-7.2만','원']];
  assert.ok(calculation('차이는 *−72,000원*입니다',changes).ok);
  assert.deepEqual(calculation('1인당 누적 매출은 *21.8%* 줄어듭니다',changes),
    {ok:false,soft:true,reason:'headline-mismatch'});
  changes[2][1]='-7.8만';
  assert.deepEqual(calculation('차액입니다',changes),{ok:false,soft:false,reason:'equation-mismatch'});
});

test('A2 — Korean scales in values, headlines and unit fields do not disable arithmetic', () => {
  for (const [value,unit,expected] of [
    ['1억 2,000만','원',120000000],['1억 2천500만','원',125000000],['1억2천만 원','',120000000],['3.5천','명',3500],
    ['+3.5','천 명',3500],['−1억 2천만','원',-120000000],['2만 3천','원',23000],
    ['1.2억원','',120000000],['33','만 원',330000],['1천억','원',100000000000]
  ]) {
    const target=unit.includes('명') ? '명' : '원';
    const terms=[['',value,unit],['=',String(expected),target]];
    // Express the large control value in a separate scale to respect the value cap.
    if (String(expected).length>LIMITS.value) terms[1]=['=','1,000','억 원'];
    assert.ok(calculation('금액은 *'+value+unit+'*입니다',terms).ok,value);
    const scale = /([억만])\s*원$/u.exec(value+unit)?.[1] ?? '';
    terms[1]=['=','75',scale+target];
    assert.equal(calculation('계산 결과',terms).reason,'equation-mismatch',value);
  }
  assert.ok(calculation('차이는 1억 2,000만 원입니다',[['','120000000'],['=','1억2천만']]).ok);
  assert.ok(calculation('증가율은 30.3%입니다',[['',300,'만 원'],['÷',990,'만 원'],['=','30.3','%']]).ok);
  assert.equal(calculation('4천 원입니다',[['','3.5천'],['=',3500]]).reason,'headline-mismatch');
});

test('A2 — estimates respect the last printed decimal, including scaled values and percent', () => {
  const pair=(a,b)=>calculation('합계입니다',[['',a],['=',b]]);
  assert.ok(pair('3.94%','약 3.9%').ok);
  assert.ok(pair('3,549','약 3.5천').ok);
  assert.ok(pair('약 3만','32,000').ok);
  assert.ok(pair('34,999','약 3만').ok);
  assert.equal(pair('약 1억 2,000만','120000000').reason,'truncated');
  assert.equal(pair('약 1억 2,000만','100000000').reason,'equation-mismatch');
  assert.equal(pair('35,100','약 3만').reason,'equation-mismatch');
  assert.equal(pair('32,000','약 3.0만').reason,'equation-mismatch');
  assert.equal(pair('3.96%','약 3.9%').reason,'equation-mismatch');
  assert.ok(calculation('약 3.9%입니다',[['','3.94','%'],['=','3.94','%']]).ok);
  assert.equal(calculation('약 3.9%입니다',[['','4.1','%'],['=','4.1','%']]).reason,'headline-mismatch');
  assert.ok(calculation('계산합니다',[['','약 3.5천'],['×','2'],['=',7099]]).ok);
  assert.equal(calculation('계산합니다',[['','약 3.5천'],['×','2'],['=',7200]]).reason,'equation-mismatch');
});

test('A2 — codex-T6: fit a long action first, omit an unusable action, flag its field and keep the closing slide usable', () => {
  const a=createDeckAssembler();
  send(a,{t:'slide',n:1,kind:'cover',title:'표지'});
  send(a,{t:'head',title:'인덱스의 원리'});
  send(a,{t:'slide',n:2,kind:'closing',title:'정리'});
  send(a,{t:'head',title:'인덱스는 조회를 빠르게 하고 쓰기를 늦춥니다',items:1});
  const change=send(a,{t:'item',title:'조회와 쓰기의 균형',text:'인덱스가 많을수록 쓰기 작업이 늘어납니다'});
  assert.equal(change.part,'item');
  assert.equal(a.slide(2).items[0].text,'인덱스가 많을수록 쓰기 작업이 늘어납니다');
  assert.deepEqual(change.unused,['chip.title']);
  assert.deepEqual(a.complete(2),{ok:false,soft:true,reason:'unused-text'});
  a.reset(2);
  send(a,{t:'head',title:'인덱스를 확인합니다',items:1});
  send(a,{t:'chip',text:'한'.repeat(90)});
  assert.deepEqual(a.complete(2),{ok:false,soft:true,reason:'truncated'});
  assert.ok(a.slide(2).warnings.includes('truncated'));
  assert.ok(a.slide(2).warnings.includes('truncated:chip.text'));
  assert.deepEqual(a.slide(2).items,[]);
  assert.equal(a.finish().slides[1].fallback,false);
  a.reset(2);
  assert.deepEqual(a.slide(2).warnings,[]);
  send(a,{t:'head',title:'실행합니다'});
  send(a,{t:'chip',text:'오늘 처리할 업무 확인 담당자에게알리기'});
  send(a,{t:'chip',text:'한'.repeat(17)});
  send(a,{t:'chip',text:'한'.repeat(11)});
  assert.deepEqual(a.slide(2).items.map(it=>it.text),['오늘 처리할 업무 확인 담당자에게알리기','한'.repeat(11)]);
});

test('A2 — only fields actually used by the parser can flag a cut, replacements clear stale warnings', () => {
  const a=createDeckAssembler();
  send(a,{t:'slide',n:1,title:'처음'});
  send(a,{t:'head',title:'가'.repeat(55)+' *중요한 강조*는 계속됩니다',sub:'나'.repeat(91)});
  assert.equal(a.slide(1).title,'가'.repeat(55));
  assert.ok(a.slide(1).warnings.includes('truncated:head.title'));
  assert.ok(a.slide(1).warnings.includes('truncated:head.sub'));
  send(a,{t:'head',title:'고쳤습니다'});
  assert.deepEqual(a.slide(1).warnings,[]);
  send(a,{t:'notes',text:'말'.repeat(800)+' 덧붙입니다'});
  assert.equal(a.complete(1).reason,'truncated');
  send(a,{t:'notes',text:'발표 문장입니다'});
  assert.ok(a.complete(1).ok);
  send(a,{t:'slide',n:2,title:'확인',kind:'steps'});
  send(a,{t:'head',title:'다음 일정을 정합니다'});
  send(a,{t:'item',title:'가'.repeat(40),label:'무'.repeat(100),description:'가'.repeat(48)+'을 처리합니다'});
  assert.deepEqual(a.slide(2).warnings,['truncated','truncated:step.desc','unused-text','unused-text:step.label']);
  assert.equal(a.complete(2).reason,'too-few-items');
  send(a,{t:'step',title:'정리'});
  assert.equal(a.complete(2).reason,'truncated');
  assert.equal(a.finish().slides[1].fallback,false);
});

test('A2 — codex-T6: redundant headlines flag each later slide once and survive content round trips', () => {
  const a=createDeckAssembler();
  const repeated=[2,4,7,8,9];
  for (let n=1;n<=10;n++) {
    send(a,{t:'slide',n,title:'목차 '+n,kind:n===10?'closing':'statement'});
    const title=repeated.includes(n) ? n===4?'인덱스는 *조회*를 빠르게 합니다':'인덱스는 조회를 빠르게 합니다' :
      n===10 ? '인덱스는 조회를 빠르게 하고 쓰기를 늦춥니다' : '서로 다른 내용 '+n;
    send(a,{t:'head',title});
    assert.ok(a.complete(n).ok);
  }
  const deck=a.finish();
  assert.deepEqual(deck.issues.map(issue=>issue.n),[4,7,8,9]);
  for (const issue of deck.issues) {
    assert.equal(issue.code,'duplicate-title');
    assert.ok(issue.detail.includes('2장') && issue.detail.includes(issue.n+'장'));
  }
  const raw=serializeDeck(deck);
  assert.ok(!raw.includes('duplicate-title'));
  assert.deepEqual(parseDeckText(raw).deck.issues,deck.issues);
  a.reset(2);
  assert.deepEqual(a.deck().issues.map(issue=>issue.n),[7,8,9]);
  assert.ok(a.deck().issues.every(issue=>issue.detail.includes('4장')));
});

test('A2 — headline similarity ignores punctuation, spacing and minor edits, but keeps different numbers', () => {
  const a=createDeckAssembler();
  const titles=['검토 절차를 한 번 더 확인합니다','검토 절차를 한 번 확인합니다!',
    '검토 절차를\n한번 *더* 확인합니다.', '요청은 30분 안에 처리합니다','요청은 40분 안에 처리합니다'];
  for (const [i,title] of titles.entries()) {
    send(a,{t:'slide',n:i+1,title:'목차',kind:'statement'});
    send(a,{t:'head',title});
  }
  assert.deepEqual(a.finish().issues.map(issue=>issue.n),[2,3]);
  send(a,{t:'head',n:2,title:'검토를 끝냅니다'});
  assert.deepEqual(a.deck().issues.map(issue=>issue.n),[3]);
  a.fallback(3);
  assert.deepEqual(a.finish().issues,[]);
});

test('A2 — explicit factors, direct unit conversions and scaled terms in the headline', () => {
  const valid=[
    ['30년은 360개월입니다',[['',30,'년'],['×',12],['=',360,'개월']]],
    ['30년입니다',[['','30년'],['=','360개월']]],
    ['1년 반입니다',[['',1,'년'],['+',6,'개월'],['=',18,'개월']]],
    ['2시간입니다',[['',120,'분'],['=',7200,'초']]],
    ['90분입니다',[['','1.5시간'],['=',5400,'초']]],
    ['합계입니다',[['',2,'주'],['−',3,'일'],['=',11,'일']]],
    ['7일입니다',[['',1,'주'],['=',168,'시간']]],
    ['1억 2천만 원입니다',[['',1,'억원'],['+',2000,'만원'],['=',120000000,'원']]],
    ['500그램입니다',[['',1,'kg'],['÷',2],['=',500,'g']]],
    ['1.5km입니다',[['','1km'],['+',500,'m'],['=',1500,'m']]],
    ['백분율입니다',[['',25,'%'],['=',0.25]]],
    ['할인 금액입니다',[['',2,'만원'],['×',25,'퍼센트'],['=',5000,'원']]],
    ['약 1시간입니다',[['',89,'분'],['=','약 1','시간']]],
    ['2.5kg입니다',[['','2,500','g'],['=',2500,'g']]]
  ];
  for (const [title,terms] of valid) assert.deepEqual(calculation(title,terms),
    {ok:true,soft:false,reason:null},title);
});

test('A2 — a result related to any operand is checked even with unrelated counters', () => {
  const pairs=[
    ['1,000','명','×','9,900','원',990,99,'만원'],
    [20,'장','×',3,'분',60,80,'분'],
    [30,'년','×',12,'',360,400,'개월'],
    [30,'년','×',12,'개월/년',360,400,'개월'],
    [12,'개','×',2,'분',24,30,'분'],
    [3,'시간','×',60,'',180,200,'분'],
    [90,'분','÷',60,'',1.5,2,'시간'],
    [1.5,'kg','+',300,'g',1.8,2,'kg'],
    [25,'%','×',4,'만원',1,2,'만원'],
    [6,'건','×',8,'분',48,12,'분'],
    [4,'번','×',15,'초',60,90,'초'],
    [5,'회','×',200,'원',1000,500,'원'],
    [7,'곳','×',400,'m',2.8,3.2,'km'],
    [10,'씩','×',600,'g',6,5,'kg'],
    [3,'배','×',2,'주',42,21,'일'],
    [2,'상자','×',15,'개',30,20,'개'],
    [36,'개','÷',6,'명',6,8,'개'],
    [3,'묶음','×',14,'권',42,24,'권'],
    [120,'분','÷',2,'명',1,2,'시간'],
    [4,'만원','÷',8,'건',5000,500,'원'],
    [2,'억원','−',5000,'만원',15000,25000,'만원'],
    [1,'시간','+',30,'분',90,31,'분'],
    [2,'주','−',3,'일',11,5,'일'],
    [1,'년','+',6,'개월',18,7,'개월'],
    [2,'km','−',500,'m',1.5,1.6,'km'],
    [250,'g','+',1.5,'kg',1750,251.5,'g'],
    [80,'분','+',30,'초',80.5,110,'분'],
    [15,'퍼센트','+',25,'%',40,45,'%'],
    [1.5,'kg','×',2,'개',3000,3400,'g'],
    [6,'시간','÷',3,'회',120,140,'분'],
    [2,'분','×',3,'건',6,9,'분'],
    [12,'개월','÷',2,'배',0.5,2,'년']
  ];
  for (const [x,u,op,y,v,correct,wrong,out] of pairs) {
    const terms=[['',x,u],[op,y,v]];
    for (const value of [correct,wrong]) {
      const answer=calculation('계산 결과',[...terms,['=',value,out]]);
      assert.deepEqual(answer,value===correct ? {ok:true,soft:false,reason:null} :
        {ok:false,soft:false,reason:'equation-mismatch'},[x,u,op,y,v,'=',value,out].join(' '));
    }
  }
  for (const terms of [
    [['',30,'년'],['=',300,'개월']],
    [['',2,'주'],['=',12,'일']],
    [['',3,'만원'],['=',3200,'원']],
    [['',5,'억원'],['=',500,'만원']],
    [['',1,'kg'],['=',1,'g']],
    [['',20,'장'],['×',3,'분'],['≈',80,'분']],
    [['',2,'시간'],['+',3,'분'],['=',5,'시간']],
    [['',2,'명'],['×',10,'원'],['+',2,'원'],['=',40,'원']],
    [['',20,'장'],['÷',0,'건'],['=',40,'원']]
  ]) {
    assert.deepEqual(calculation('계산 결과',terms),{ok:false,soft:false,reason:'equation-mismatch'});
  }
});

test('A2 — only an unrelated result with a numeric discrepancy is advisory', () => {
  for (const terms of [
    [['','5,000','명'],['×',2,'만원'],['=','1억']],
    [['','5,000','명'],['×',2,'만원'],['=','1억','매출']],
    [['',2,'명'],['=',2,'원']],
    [['',3,'상자'],['×',4,'개'],['=',12,'묶음']],
    [['',2,'kg'],['÷',500,'g'],['=',4]],
    [['',30,'분'],['÷',1,'시간'],['=',50,'%']]
  ]) assert.ok(calculation('결과',terms).ok,JSON.stringify(terms));
  for (const terms of [
    [['','5,000','명'],['×',2,'만원'],['=','2억']],
    [['',3.5,'천 명'],['=',75,'원']],
    [['',3,'주'],['×',2],['=',103,'%']],
    [['',2,'상자'],['×',8,'개'],['=',11,'묶음']]
  ]) {
    const a=createDeckAssembler();
    send(a,{t:'slide',kind:'cover',n:1,title:'표지'});
    send(a,{t:'head',title:'계산 연습'});
    send(a,{t:'slide',kind:'equation',n:2,title:'연습'});
    send(a,{t:'head',title:'결과를 확인합니다',items:terms.length});
    for (const [op,value,unit] of terms) send(a,{t:'term',op,value,unit});
    assert.deepEqual(a.complete(2),{ok:false,soft:true,reason:'unit-mismatch'},JSON.stringify(terms));
    send(a,{t:'end'});
    assert.deepEqual(a.slide(2).warnings,['unit-mismatch']);
    const deck=a.finish();
    assert.equal(deck.issues.length,1);
    assert.equal(deck.issues[0].code,'unit-mismatch');
    assert.equal(deck.issues[0].n,2);
    assert.match(deck.issues[0].detail,/단위/);
    assert.deepEqual(a.deck().issues,deck.issues);
    const saved=serializeDeck(deck);
    assert.ok(!saved.includes('unit-mismatch'));
    assert.deepEqual(parseDeckText(saved).deck,deck);
    a.reset(2);
    assert.deepEqual(a.deck().issues,[]);
    assert.deepEqual(a.slide(2).warnings,[]);
    const kept=deck.slides[1];
    assert.deepEqual(kept.warnings,['unit-mismatch']);
    assert.equal(kept.fallback,false);
    assert.equal(kept.kind,'equation');
    assert.equal(kept.notes,'결과를 확인합니다');
    assert.equal(kept.items.length,terms.length);
  }
  for (const unit of ['년','개월','분','초','시간','일','주','원','만원','억원','kg','g','km','m','%','명','']) {
    const sum=[['',1,unit],['+',2,unit],['=',4,unit]];
    assert.deepEqual(calculation('합계',sum),{ok:false,soft:false,reason:'equation-mismatch'},unit);
  }
  assert.equal(calculation('잘못된 곱',[['',25,'%'],['×',2],['=',75,'%']]).reason,'equation-mismatch');
  assert.equal(calculation('가격',[['',100,'원'],['×',25,'%'],['=',50,'원']]).reason,'equation-mismatch');
});

const action='업무 계정으로 다시 로그인했다고 알리기';
const actionFields=[
  ['flow','node','label'],['steps','step','title'],['compare','side','title'],['closing','chip','text']
];
function actionSlide(kind,t,key,phrase,n,variant) {
  const a=createDeckAssembler();
  send(a,{t:'slide',n:1,kind:'cover',title:'처음'});
  send(a,{t:'head',title:'처음'});
  if (variant) send(a,{t:'slide',n:2,kind,title:'앞 장'});
  const index=2+variant;
  send(a,{t:'slide',n:index,kind,title:'계정 안내'});
  send(a,{t:'head',title:'업무를 시작합니다',items:n});
  for (let i=0;i<(kind==='compare'?2:n);i++) {
    const item={[key]:i?'상태 확인':phrase,t,icon:'user'};
    if (t==='step') item.desc='처리 결과를 확인합니다';
    if (t==='side') item.side=i?'right':'left';
    assert.equal(send(a,item).type,'slide');
    if (t==='side') for (let j=0;j<n;j++) send(a,{t:'point',side:item.side,text:'업무 확인'});
  }
  const live=layout(a.slide(index),getTheme());
  const status=a.complete(index);
  const slide=a.slide(index);
  const final=layout(slide,getTheme());
  assert.ok([0,1].includes(a.slide(2).variant));
  assert.equal(slide.variant,(a.slide(2).variant+variant)%2);
  const visible=scene=>{
    assert.deepEqual(validateScene(scene),[]);
    const el=scene.elements.find(el=>el.id==='item-1.'+key);
    assert.ok(el.size>=20 && el.lines.length<=2);
    return el.lines.map(line=>line.runs.map(run=>run.text).join('')).join(' ');
  };
  return {a,slide,status,live,final,shown:[visible(live),visible(final)]};
}

test('A2 — fit the full action in both variants at every density before cutting it', () => {
  for (const [kind,t,key] of actionFields) for (const variant of [0,1]) {
    for (let n=Math.max(1,KIND_INFO[kind].min);n<=KIND_INFO[kind].max;n++) {
      const {slide,status,shown,final}=actionSlide(kind,t,key,action,n,variant);
      assert.ok(status.ok,[kind,n,variant,JSON.stringify(status)].join(' '));
      assert.deepEqual(slide.warnings,[]);
      assert.deepEqual(final.issues,[]);
      assert.equal(slide.items[0][key],action);
      assert.deepEqual(shown,[action,action]);
    }
  }
  // The character target is not a pixel measure, even for step and side titles.
  for (const variant of [0,1]) for (const [kind,t,phrase] of [
    ['steps','step','팀 담당자와 함께 업무 기록을 살펴보고 보안 규정을 확인한 뒤 고객에게 '+action],
    ['compare','side','AI '.repeat(21).trim()]
  ]) {
    assert.ok(phrase.length>LIMITS.title);
    const {status,shown}=actionSlide(kind,t,'title',phrase,2,variant);
    assert.ok(status.ok);
    assert.deepEqual(shown,[phrase,phrase]);
  }
});

test('A2 — a necessary cut keeps the action, reports the field, and survives a round trip', () => {
  const phrase='계정 정보를 확인한 다음 '.repeat(12)+'브라우저 창을 닫고 '+action;
  for (const [kind,t,key] of actionFields) for (const variant of [0,1]) {
    const n=KIND_INFO[kind].max;
    const {slide,status,shown,final}=actionSlide(kind,t,key,phrase,n,variant);
    assert.deepEqual(status,{ok:false,soft:true,reason:'truncated'});
    assert.deepEqual(slide.warnings,['truncated','truncated:'+t+'.'+key]);
    assert.deepEqual(final.issues,[{code:'truncated',id:'item-1.'+key,detail:phrase}]);
    for (const visible of shown) {
      assert.match(visible,/^….*로그인했다고 알리기$/u);
      assert.doesNotMatch(visible,/(다시|으로|수록|에게|했[다던]고)…$/u);
    }
  }
  const {a}=actionSlide('flow','node','label',phrase,5,0);
  const deck=a.finish();
  const saved=serializeDeck(deck);
  const reopened=parseDeckText(saved);
  assert.deepEqual(reopened.skipped,[]);
  assert.deepEqual(reopened.deck,deck);
  assert.equal(serializeDeck(reopened.deck),saved);
  const prefix=actionSlide('flow','node','label','계정 확인 후 업무 계정으로 다시 '+ '가'.repeat(100),5,0);
  assert.deepEqual(prefix.shown,['계정 확인…','계정 확인…']);
});

test('A3 — an unannounced chip cannot displace a previously displayed whole action', () => {
  const a=createDeckAssembler();
  send(a,{t:'slide',n:2,kind:'closing',title:'마무리'});
  send(a,{t:'head',title:'지금 시작합니다',items:1});
  const chip='가'.repeat(30);
  send(a,{t:'chip',text:chip});
  const scene=layout(a.slide(2),getTheme());
  assert.deepEqual(scene.issues,[]);
  send(a,{t:'chip',text:'더 보기'});
  assert.deepEqual(layout(a.slide(2),getTheme()),scene);
  assert.equal(a.slide(2).items[0].text,chip);
  assert.deepEqual(a.complete(2),{ok:false,soft:true,reason:'truncated'});
  assert.deepEqual(layout(a.slide(2),getTheme()),{...scene,notes:'지금 시작합니다'});
});

test('A2 — tighter leading can preserve a two-line title and its detail in a five-step row', () => {
  const phrase='비밀번호 보안 규정을 미리 확인하고 관리자에게 계정 정보를 전달한 다음 브라우저 창을 닫고 '+action;
  const cases=[0,1].map(i=>actionSlide('steps','step','title',phrase,5,i));
  const {status,shown,final}=cases.find(({slide})=>slide.variant%2===0);
  assert.ok(status.ok);
  assert.deepEqual(shown,[phrase,phrase]);
  assert.deepEqual(final.issues,[]);
  assert.equal(final.elements.find(e=>e.id==='item-1.title').lines.length,2);
  assert.ok(final.elements.some(e=>e.id==='item-1.desc'));
});

test('A2 — remeasure retained labels on a new head without forgetting a dropped chip', () => {
  const a=createDeckAssembler();
  send(a,{t:'slide',n:2,kind:'closing',title:'마무리'});
  for (const drop of [true,false]) {
    a.reset(2);
    const head=items=>send(a,{t:'head',title:'계정을 확인합니다',items});
    head(3);
    send(a,{t:'chip',text:'계정 정보를 확인한 다음 브라우저 창을 닫고 '+action});
    if (drop) send(a,{t:'chip',text:'한'.repeat(90)});
    assert.ok(a.slide(2).warnings.includes('truncated:chip.text'));
    head(1);
    assert.equal(a.slide(2).items.length,1);
    assert.deepEqual(layout(a.slide(2),getTheme()).issues,[]);
    assert.equal(a.complete(2).reason,drop?'truncated':null);
  }
});

test('A2 — changing the receipt example from 60 to 80 minutes replaces the wrong slide', () => {
  const a=createDeckAssembler();
  for (let n=1;n<=3;n++) {
    const title=['','표지','한 달 영수증','영수증 20장, 다시 찾는 데 *60분*입니다'][n];
    send(a,{t:'slide',n,title,kind:['','cover','statement','equation'][n]});
    send(a,{t:'head',title,items:3});
  }
  send(a,{t:'term',value:'20',unit:'장',label:'한 달 영수증'});
  send(a,{t:'term',op:'×',value:'3',unit:'분',label:'한 장 찾기'});
  send(a,{t:'term',op:'=',value:'60',unit:'분',label:'매달 드는 시간',accent:true});
  assert.ok(a.complete(3).ok);
  const saved=serializeDeck(a.finish());
  assert.equal(parseDeckText(saved).deck.slides[2].fallback,false);
  const wrong=saved.replace('"value":"60"','"value":"80"');
  const {deck,skipped}=parseDeckText(wrong);
  assert.deepEqual(skipped,[]);
  assert.deepEqual(deck.slides.filter(s=>s.fallback).map(s=>s.n),[3]);
  assert.deepEqual(deck.issues,[]);
  assert.deepEqual(deck.slides[2].items,[]);
});

test('A2 — conceptual equations stay clean, mixed numbers and words give a single persistent diagnostic', () => {
  const cases=[
    [['','조회 이득'],['−','쓰기 비용'],['=','판단']],
    [['','수량'],['×','가격'],['=','매출']],
    [['',20,'장'],['×',3,'분'],['=',60,'분']],
    [['','30년'],['×',12,'개월/년'],['=',360,'개월']]
  ];
  for (const terms of cases) assert.ok(calculation('판단 기준',terms).ok);
  for (const terms of [
    [['',20,'장'],['×',3,'분'],['=','한 시간']],
    [['','조회 이득'],['−','쓰기 비용'],['=',10,'원']],
    [['',200,'원'],['−','쓰기 비용'],['≈','판단']],
    [['','수량'],['×',30,'원'],['=',90,'원']],
    [['','3.5천'],['→','확인']],
    [['','가정'],['≈',123]],
    [['','요금'],['→','약 3.9%']]
  ]) {
    const a=createDeckAssembler();
    send(a,{t:'slide',n:1,kind:'cover',title:'표지'});
    send(a,{t:'head',title:'첫 장'});
    send(a,{t:'slide',n:2,kind:'equation',title:'계산'});
    send(a,{t:'head',title:'결과를 확인합니다',items:terms.length});
    for (const [op,value,unit] of terms) send(a,{t:'term',op,value,unit});
    send(a,{t:'end'});
    for (let i=0;i<2;i++) {
      assert.deepEqual(a.complete(2),{ok:false,soft:true,reason:'non-numeric-result'});
      assert.deepEqual(a.slide(2).warnings,['non-numeric-result']);
    }
    const deck=a.finish(),slide=deck.slides[1];
    assert.equal(slide.kind,'equation');
    assert.equal(slide.fallback,false);
    assert.equal(slide.notes,'결과를 확인합니다');
    assert.equal(slide.items.length,terms.length);
    assert.deepEqual(deck.issues.map(i=>[i.code,i.n]),[['non-numeric-result',2]]);
    assert.match(deck.issues[0].detail,/숫자/);
    assert.deepEqual(a.deck().issues,deck.issues);
    const wire=serializeDeck(deck);
    assert.ok(!wire.includes('non-numeric-result'));
    assert.deepEqual(parseDeckText(wire).deck,deck);
    a.reset(2);
    assert.deepEqual(a.slide(2).warnings,[]);
    assert.deepEqual(a.deck().issues,[]);
  }
  for (const terms of [
    [['',2],['+',3],['=',7],['→','결과']],
    [['',25,'원'],['÷',0],['=','금액']]
  ]) assert.deepEqual(calculation('계산 결과',terms),{ok:false,soft:false,reason:'equation-mismatch'});
});

test('A2 — percent changes use the earlier amount in a common family, including labelled after-minus-before', () => {
  const up=[['',990,'만 원'],['→','1,290','만 원']];
  const down=[['',33,'만원'],['−',25.8,'만 원'],['=',7.2,'만원']];
  const labelledUp=[['','1,290','만 원','인상 후 매출'],['−',990,'만 원','인상 전 매출'],['=',300,'만 원','증가액']];
  const labelledDown=[['',25.8,'만 원','인상 후'],['−',33,'만 원','인상 전'],['=','−7.2','만 원','차액']];
  for (const [headline,terms] of [
    ['첫 달 매출은 *약 30%* 늘어납니다',up],
    ['첫 달 매출은 *약 30%* 늘어납니다',labelledUp],
    ['첫 달 매출은 약 30.3퍼센트 증가합니다',up],
    ['단가가 약 +30.30% 오릅니다',up],
    ['1인당 매출은 약 22% 줄어듭니다',down],
    ['가입자당 장기 매출은 *21.8%* 줄어듭니다',labelledDown],
    ['단가는 약 −21.82%입니다',down],
    ['1명당 *약 22％* 감소합니다',down],
    ['무게는 25% 줄어듭니다',[['',2,'kg'],['→',1500,'g']]],
    ['수요가 약 33% 늘어납니다',[['',30,'건'],['→',40,'건']]],
    ['거리가 50% 늘어납니다',[['',2,'km'],['+',1000,'m'],['=',3,'km']]],
    ['추가 소요 시간은 50%입니다',[['',1,'시간'],['→',90,'분']]],
    ['개선 폭은 25%입니다',[['',80],['→',100]]]
  ]) assert.deepEqual(calculation(headline,terms),{ok:true,soft:false,reason:null},headline);
  for (const [headline,terms] of [
    ['매출은 약 31% 늘어납니다',up],
    ['매출은 약 30.0% 늘어납니다',up],
    ['매출은 약 23% 줄어듭니다',up],
    ['매출은 약 30% 감소합니다',up],
    ['매출은 약 −30%입니다',up],
    ['매출은 약 22% 늘어납니다',down],
    ['단가는 +22%입니다',down],
    ['매출은 약 28% 증가합니다',labelledDown],
    ['감소 폭은 약 21.9%입니다',down],
    ['증가율은 약 30%입니다',[['',990,'명'],['→',1290,'원']]],
    ['변화는 100%입니다',[['',0,'kg'],['→',5,'kg']]],
    ['약 30% 증가하고 777원 더 듭니다',up],
    ['1명당 약 30% 늘어납니다',[['',1000,'명'],['×',12900,'원'],['=',1290,'만원']]]
  ]) assert.deepEqual(calculation(headline,terms),{ok:false,soft:true,reason:'headline-mismatch'},headline);
  assert.deepEqual(calculation('약 22% 줄어듭니다',[...down.slice(0,2),['=',9,'만원']]),
    {ok:false,soft:false,reason:'equation-mismatch'});
});

test('A2 — ignore a per-unit 1 while retaining real quantities and all other figures', () => {
  const terms=[['','33만','원'],['−','25.8만','원'],['=','7.2만','원']];
  for (const basis of ['1인당','1명당','1개월','1개월간','1 개월 기준','1명 당','1건당','1회당','1개당',
    '1장당','1시간당','1년 기준','1일마다','1kg당','1개씩']) {
    const headline=basis+' 매출은 *72,000원* 줄어듭니다';
    assert.ok(calculation(headline,terms).ok,headline);
  }
  for (const headline of ['1인당 71,000원','1개월간 55,000원','2명당 72,000원','11인당 72,000원',
    '2개월간 72,000원','1원 차이','1달러 차이','1만 원 차이','1% 변동','1명 추가','1건 처리','수량은 1입니다']) {
    assert.equal(calculation(headline,terms).reason,'headline-mismatch',headline);
  }
});

test('A2 — only whole language tags reach a deck or its rendered metadata',()=>{
  for (const [good,values] of [
    [true,['ko','en-US','zh-Hant-TW','KOR','es-419','abc-Abcdefgh-12345678','abc-Abcdefgh-12345678-ABCDEFGH']],
    [false,['//','http://x','',null,[],['ko'],true,13,undefined,' ko','ko ','ko_KR','<b>ko</b>','en" onclick="x','**ko**','en--US','ko-','x','en-x','abcd','en-abcdefghi','en-abcdefgh-12345678//','en-AA-BB-CC-DD','en'+'-abcdefgh'.repeat(800)]]
  ]) for (const lang of values) {
    const a=createDeckAssembler();
    assert.equal(send(a,{t:'deck',title:'언어',lang}).type,'deck');
    const expected=good ? lang : 'ko';
    assert.equal(a.deck().lang,expected);
    send(a,{t:'slide',n:1,title:'발표'});
    send(a,{t:'head',title:'발표'});
    const saved=serializeDeck(a.finish());
    assert.equal(JSON.parse(saved.split('\n')[0]).lang,expected);
    const result=parseDeckText(saved);
    assert.deepEqual(result.skipped,[]);
    assert.equal(result.deck.lang,expected);
    assert.equal(layoutDeck(result.deck).lang,expected);
  }
});
