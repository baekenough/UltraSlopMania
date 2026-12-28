import test from 'node:test';
import assert from 'node:assert/strict';
import { createDeckAssembler, parseDeckText, peekOutlineTitle, serializeDeck } from '../../skills/ultra-ai-slide/lib/core/spec.mjs';
import { KINDS } from '../../skills/ultra-ai-slide/lib/core/constants.mjs';
import { layout, layoutDeck } from '../../skills/ultra-ai-slide/lib/core/layout.mjs';
import { validateScene } from '../../skills/ultra-ai-slide/lib/core/scene.mjs';
import { measureText, fitText, uncoveredChars } from '../../skills/ultra-ai-slide/lib/core/measure.mjs';
import { getTheme } from '../../skills/ultra-ai-slide/lib/core/themes.mjs';
import { blocks } from './fixtures.mjs';

const changes = [
  ['퇴근합니다.','퇴근합니다'],
  ['수식 (3.9). 다음입니다.','수식 (3.9)\n다음입니다'],
  ['정리합니다 . 두 번째입니다 .','정리합니다\n두 번째입니다'],
  ['예:Dr. Kim이 도착했습니다.','예:Dr. Kim이 도착했습니다'],
  ['오늘 처리합니다. 내일 확인합니다.','오늘 처리합니다\n내일 확인합니다'],
  ['갑니다.다음입니다.','갑니다\n다음입니다'],
  ['질문이 있습니까? 말씀하세요.','질문이 있습니까?\n말씀하세요'],
  ['수고하셨습니다! 내일 뵙겠습니다.','수고하셨습니다!\n내일 뵙겠습니다'],
  ['잠깐… 지금입니다.','잠깐…\n지금입니다'],
  ['잠깐... 다음으로 갑니다.','잠깐...\n다음으로 갑니다'],
  ['맞나요?! 정말입니다.','맞나요?!\n정말입니다'],
  ['준비됐나요?네!','준비됐나요?\n네!'],
  ['“끝났습니다.” 다음은요?','“끝났습니다”\n다음은요?'],
  ['“알겠습니까?”라고 물었습니다.','“알겠습니까?”라고 물었습니다'],
  ['‘검토합니다.’','‘검토합니다’'],
  ['"먼저 봅니다."','"먼저 봅니다"'],
  ["'확인합니다.'","'확인합니다'"],
  ['(마감했습니다.)','(마감했습니다)'],
  ['[먼저 읽습니다.]','[먼저 읽습니다]'],
  ['{저장합니다.}','{저장합니다}'],
  ['「확인했습니다.」','「확인했습니다」'],
  ['『결론입니다.』','『결론입니다』'],
  ['“(완료했습니다.)”','“(완료했습니다)”'],
  ['알겠습니다。 다음입니다．','알겠습니다\n다음입니다'],
  ['기존 줄\n다음 문장. 마지막입니다.','기존 줄\n다음 문장\n마지막입니다'],
  ['첫 문장.\r\n\r\n둘째 문장.','첫 문장\n\n둘째 문장'],
  ['하나.   둘.  셋.','하나\n둘\n셋'],
  ['   정리합니다.  \n  확인합니다.  ','정리합니다\n확인합니다'],
  ['*결정*합니다.','결정합니다'],
  ['3.9%입니다. 5%로 올립니다.','3.9%입니다\n5%로 올립니다'],
  ['2024. 5. 1. 기준입니다.','2024. 5. 1. 기준입니다'],
  ['1. 먼저 합니다. 2. 이어 합니다.','1. 먼저 합니다\n2. 이어 합니다'],
  ['U.S. 지사입니다. e.g. 표기를 봅니다.','U.S. 지사입니다\ne.g. 표기를 봅니다'],
  ['차이는 −7.2만 원입니다.','차이는 −7.2만 원입니다'],
  ['보고서.v1.pdf 파일을 엽니다.','보고서.v1.pdf 파일을 엽니다'],
  ['Go ahead. We agree.','Go ahead\nWe agree'],
  ['아침 9:30에 시작합니다.','아침 9:30에 시작합니다'],
  ['v1.2.0 버전입니다.','v1.2.0 버전입니다'],
  ['연락처는 help@example.org 입니다.','연락처는 help@example.org 입니다']
];

const unchanged = [
  '완료합니다.최종.hwp', 'C:\\work\\확인합니다.검토.docx', '3.9', '.75', '−0.25%', '약 3.91% 이하', '1억 2,000만', '2024. 5. 1.',
  '2024.05.01.', '2024. 12. 31. 오전 10:30', '09:30:00.125', '오후 4시 30분',
  'v1.2', 'v1.2.3-rc.1', '서류.최종.pdf', 'report.v2.1.docx', '.env.local', '../work/test.mjs',
  'https://example.com/a.b?q=1.2&c=4', 'www.example.org/a?x=3.9', 'a.b@example.co.kr',
  '1. 검토', '2. 서명 3. 발송', '1.2. 절차', 'U.S. 지사', 'e.g. 보고서', 'i.e. 오늘',
  'J. R. Kim', 'A. 일정', 'Dr. Smith', 'Ph.D. 과정', 'a.m. 일정', 'No. 3',
  '12 kg. 상자', '3.5cm. 간격', '1 hr. 구간', '32 sq. ft.', '3 oz.', '4 mm.',
  '다시 볼까요?', '준비하세요!', '잠깐…', '잠깐...', '“괜찮습니까?”라고 묻습니다',
  '한 줄\n다른 줄', '한 줄\n\n다른 줄', '10.0.0.1', '“U.S.”'
];

const send = (a,obj) => a.push(JSON.stringify(obj),{source:'combined'});
const start = {t:'slide',n:1,kind:'cover',title:'제목'};
const head = {t:'head',title:'제목입니다.'};
const asFile = lines => lines.map(line=>JSON.stringify(line)).join('\n');

function checkNote(input,expected) {
  const lines=[start,head,{t:'notes',text:input}];
  const a=createDeckAssembler();
  for (const line of lines) assert.notEqual(send(a,line).type,'skip');
  assert.equal(a.slide(1).notes,expected,input);
  assert.equal(layout(a.slide(1),getTheme(),{complete:false}).notes,expected,input);
  const {deck,skipped}=parseDeckText(asFile([...lines,{t:'end'}]));
  assert.deepEqual(skipped,[]);
  assert.equal(deck.slides[0].notes,expected,input);
  assert.equal(layoutDeck(deck).scenes[0].notes,expected,input);
  assert.deepEqual(a.finish(),deck,input);
  const saved=serializeDeck(deck);
  assert.deepEqual(parseDeckText(saved).deck,deck,input);
  assert.equal(serializeDeck(parseDeckText(saved).deck),saved,input);
}

test('G8 — clean complete sentences at acceptance and once only', () => {
  assert.ok(changes.length>=25);
  for (const [input,expected] of changes) checkNote(input,expected);
});

test('G8 — keep non-sentence dots, question marks, exclamations, ellipses and existing lines', () => {
  assert.ok(unchanged.length>=25);
  for (const source of unchanged) {
    checkNote(source,source);
    const a=createDeckAssembler();
    send(a,start);
    send(a,{t:'head',title:source,sub:source});
    assert.equal(a.slide(1).title,source);
    assert.equal(a.slide(1).sub,source);
  }
});

test('G8 — all visible fields, aliases and emphasized runs use the rule before layout', () => {
  const a=createDeckAssembler();
  send(a,{t:'deck',title:'회의. 정리.',footer:'안건. 결론.',topic:'회의입니다.'});
  assert.equal(a.deck().title,'회의 정리');
  assert.equal(a.deck().topic,'회의입니다');
  assert.equal(a.deck().footer,'안건 결론');
  assert.deepEqual(peekOutlineTitle('{"t":"slide","n":1,"title":"출발합니다."'),{n:1,title:'출발합니다'});
  send(a,{...start,title:'시작. 도착.'});
  assert.equal(a.slide(1).outlineTitle,'시작\n도착');
  send(a,{...head,title:'*시작합니다.* “끝납니다.”',sub:'정리. 확인.'});
  assert.equal(a.slide(1).title,'*시작합니다*\n“끝납니다”');
  assert.equal(a.slide(1).sub,'정리\n확인');
  const scene=layout(a.slide(1),getTheme(),{complete:false});
  const heading=scene.elements.find(e=>e.id==='head.title');
  assert.deepEqual(heading.lines.map(l=>l.runs.map(r=>r.text).join('')),['시작합니다','“끝납니다”']);
  assert.equal(heading.lines[0].runs[0].fill,getTheme().tones.dark.accent);
  assert.ok(a.complete(1).ok);
  assert.equal(a.slide(1).notes,'시작합니다\n“끝납니다”\n정리\n확인');
  const kinds = [
    ['dialog',{t:'say',who:'기록. 담당.',text:'수정. 공유.'},{who:'기록 담당',text:'수정\n공유'}],
    ['flow',{t:'node',label:'도입. 결론.'},{label:'도입\n결론'}],
    ['equation',{t:'term',value:'3.9',unit:'배.',label:'평균. 합계.'},{value:'3.9',unit:'배',label:'평균\n합계'}],
    ['compare',{t:'side',title:'종전. 변경.'},{title:'종전\n변경'}],
    ['compare',{t:'point',text:'누락. 수정.'},{text:'누락\n수정'}],
    ['steps',{t:'item',name:'검토. 공유.',description:'읽기. 알리기.'},{title:'검토\n공유',desc:'읽기\n알리기'}],
    ['timeline',{t:'moment',label:'오늘.',desc:'착수. 검토.'},{label:'오늘',desc:'착수\n검토'}],
    ['checklist',{t:'check',title:'초안.',desc:'작성. 검토.'},{title:'초안',desc:'작성\n검토'}],
    ['closing',{t:'chip',text:'기록. 제출.'},{text:'기록\n제출'}]
  ];
  for (const [i,[kind,line,expected]] of kinds.entries()) {
    const n=i+2;
    send(a,{t:'slide',n,kind,title:'준비합니다.'});
    send(a,head);
    assert.equal(send(a,line).part,'item');
    const item=a.slide(n).items[0];
    for (const [field,value] of Object.entries(expected)) assert.equal(item[field],value,kind);
  }
});

test('G8 — sentence punctuation is removed before every hard cap', () => {
  const a=createDeckAssembler();
  const line = n=>'한'.repeat(n)+'.';
  send(a,{t:'deck',title:line(60),footer:line(24)});
  send(a,{...start,title:line(60)});
  send(a,{...head,title:line(60),sub:line(90)});
  send(a,{t:'notes',text:line(800)});
  assert.equal(a.deck().title.length,60);
  assert.equal(a.deck().footer.length,24);
  assert.equal(a.slide(1).notes.length,800);
  assert.deepEqual(a.slide(1).warnings,[]);
  send(a,{t:'slide',n:2,kind:'closing',title:'결정.'});
  send(a,{...head,items:1});
  send(a,{t:'chip',text:line(16)});
  assert.equal(a.slide(2).items[0].text,'한'.repeat(16));
  assert.deepEqual(a.slide(2).warnings,[]);
  const saved=serializeDeck(a.finish());
  assert.equal(serializeDeck(parseDeckText(saved).deck),saved);
});

test('G8 — notes retain hard line breaks through measurement, scenes and file round trips', () => {
  const notes='첫 번째 문장\n\n두 번째 문장입니다\n마지막입니다!';
  const style={size:22,weight:700,tracking:-0.02};
  const widths=notes.split('\n').map(line=>measureText(line,style));
  assert.equal(measureText(notes,style),Math.max(...widths));
  const fit=fitText({runs:[{text:notes,fill:'#000000',weight:700}],maxWidth:700,maxHeight:200,
    maxLines:4,size:22,minSize:20,lineHeight:1.2,tracking:style.tracking});
  assert.deepEqual(fit.lines.map(line=>line.w),widths);
  assert.equal(fit.lines.map(line=>line.runs.map(run=>run.text).join('')).join('\n'),notes);
  assert.deepEqual(uncoveredChars(notes),[]);
  checkNote(notes,notes);
  for (const [i,block] of blocks.entries()) {
    const a=createDeckAssembler();
    send(a,{t:'slide',n:i+1,kind:KINDS[i],title:'예시'});
    for (const line of block) a.push(line,{source:'combined'});
    const slide=a.slide(i+1);
    assert.equal(slide.notes,JSON.parse(block.at(-2)).text);
    assert.deepEqual(validateScene(layout(slide,getTheme())),[]);
  }
});

test('A2 G8 — literal dots do not end a sentence or consume closing marks',()=>{
  for (const [left,right] of ['()','[]','{}','（）','「」','【】','“”','‘’','""',"''",'«»']) {
    for (const dot of ['.','·','ㆍ']) {
      const literal=left+dot+right;
      checkNote('점'+literal+' 파일까지 확인합니다. 다음입니다.', '점'+literal+' 파일까지 확인합니다\n다음입니다');
      checkNote(literal+'으로 시작합니다.',literal+'으로 시작합니다');
      checkNote(literal,literal);
    }
  }
  checkNote('점( . ) 파일과 “(.)” 파일입니다.','점( . ) 파일과 “(.)” 파일입니다');
  checkNote('점(.)을 씁니다. (완료했습니다.) “다음입니다.”','점(.)을 씁니다\n(완료했습니다)\n“다음입니다”');
  const a=createDeckAssembler();
  send(a,start);
  send(a,{...head,title:'*점(.) 파일*까지',sub:'“.” 파일을 찾습니다.'});
  assert.equal(a.slide(1).title,'*점(.) 파일*까지');
  assert.equal(a.slide(1).sub,'“.” 파일을 찾습니다');
});

test('A2 G8 — replace separators once, preserving numbers and compound units',()=>{
  for (const dot of ['·','ㆍ']) {
    for (const space of ['', ' ', '   ', '\t']) {
      checkNote(dot+' 조회'+space+dot+space+'쓰기 '+dot+'\n\n'+dot+' 기록'+dot+'공유'+dot,'조회, 쓰기\n\n기록, 공유');
    }
    for (const input of ['3·1 운동','12·34','1·2·3', 'N·m','12N·m입니다', 'kg·m/s²', 'kW·h', 'Pa·s',
      'N · m 단위', 'm·s', '5인·월', '인·시간', '“·” 기호', '( · )']) {
      const value=input.replaceAll('·',dot);
      checkNote(value,value);
    }
  }
  checkNote('읽기·쓰기·검색. · 저장ㆍ확인.','읽기, 쓰기, 검색\n저장, 확인');
  checkNote('AI·ML, 서버·DB와 기획 ㆍ개발을 잇습니다.','AI, ML, 서버, DB와 기획, 개발을 잇습니다');
  checkNote('단위 N·m·수량 3·1','단위 N·m, 수량 3·1');
});

test('A2 G8 — deck, outline and item text normalize before caps, in streaming and restored files',()=>{
  const lines=[
    {t:'deck',title:'· 설계·검토 ㆍ',topic:'일정·목표',footer:'기획 ·\nㆍ 개발'},
    {...start,title:'확인·공유',brief:'준비·발표'},
    {...head,title:'*점(.) 파일*과 조회ㆍ쓰기',sub:'·'+'한'.repeat(90)+'·'},
    {t:'notes',text:'점(.) 파일까지 확인합니다.'},{t:'end'},
    {t:'slide',n:2,kind:'equation',title:'곱셈'},
    {t:'head',title:'회전력의 합',items:3},
    {t:'term',value:'2',unit:'N·m',label:'기본·추가'},
    {t:'term',op:'+',value:'1',unit:'N·m',label:'보정'},
    {t:'term',op:'=',value:'3',unit:'N·m',label:'합계'},
    {t:'notes',text:'토크의 단위는 N·m입니다.'},{t:'end'}
  ];
  const a=createDeckAssembler();
  for (const line of lines) assert.notEqual(send(a,line).type,'skip');
  assert.deepEqual(peekOutlineTitle('{"t":"slide","n":1,"title":"확인·공유"'),{n:1,title:'확인, 공유'});
  assert.equal(a.deck().title,'설계, 검토');
  assert.equal(a.deck().topic,'일정, 목표');
  assert.equal(a.deck().footer,'기획 개발');
  assert.equal(a.slide(1).outlineTitle,'확인, 공유');
  assert.equal(a.slide(1).brief,'준비, 발표');
  assert.equal(a.slide(1).title,'*점(.) 파일*과 조회, 쓰기');
  assert.equal(a.slide(1).sub,'한'.repeat(90));
  assert.deepEqual(a.slide(1).warnings,[]);
  assert.equal(a.slide(2).items[0].label,'기본, 추가');
  assert.ok(a.slide(2).items.every(item=>item.unit==='N·m'));
  assert.ok(a.complete(2).ok);
  const {deck,skipped}=parseDeckText(asFile(lines));
  assert.deepEqual(skipped,[]);
  assert.deepEqual(deck,a.finish());
  const saved=serializeDeck(deck);
  assert.deepEqual(parseDeckText(saved).deck,deck);
  assert.equal(serializeDeck(parseDeckText(saved).deck),saved);
});
