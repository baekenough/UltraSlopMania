import test from 'node:test';
import assert from 'node:assert/strict';
import { measureText, uncoveredChars, fitText } from '../../skills/ultra-ai-slide/lib/core/measure.mjs';
import { parseEmphasis } from '../../skills/ultra-ai-slide/lib/core/text.mjs';
import { KIND_INFO, OUTLINE_LABEL } from '../../skills/ultra-ai-slide/lib/core/constants.mjs';
import { THEMES } from '../../skills/ultra-ai-slide/lib/core/themes.mjs';
import { assemble } from './fixtures.mjs';

const style = {size:25,weight:700};
const width = text => measureText(text,style);
const strings = fit => fit.lines.map(line=>line.runs.map(r=>r.text).join('')).join('\n');
function fit(text, maxWidth, overrides={}) {
  const runs = parseEmphasis(text).map(r => ({text:r.text,weight:700,fill:r.em?'#FF0000':'#111111'}));
  return fitText({runs,maxWidth,maxHeight:256,maxLines:4,size:25,minSize:20,lineHeight:1.25,...overrides});
}

test('G7 — tracking includes the last advance; no kerning or ligature substitutions', () => {
  for (const weight of [500,700,800]) for (const text of ['->','3x4','한글 ABC 9,900 원','AVATAR','ffi']) {
    const chars=[...text];
    const expected=chars.reduce((total,c)=>total+measureText(c,{size:100,weight})-2,0);
    const actual=measureText(text,{size:100,weight,tracking:-0.02});
    assert.ok(Math.abs(expected-actual)<0.1);
  }
  const labels = [OUTLINE_LABEL,...Object.values(KIND_INFO).map(info=>info.label),
    ...Object.values(THEMES).map(t=>t.label),'뷁 똠 … · ← → ↑ ↓ × ÷ − ≈ % ₩ “ ” ‘ ’',
    '만들기 목차 짜는 중 장 완성 HTML로 받기 발표하기 PPT로 받기 PDF로 저장 새 주제',
    '발표자 화면 다음 이전 발표 노트 도움말 처음 마지막 창 닫기',
    ...assemble().deck.slides.map(s=>s.notes)];
  assert.deepEqual(uncoveredChars(labels.join(' ')),[]);
  assert.deepEqual(uncoveredChars('\u{10ffff}\u{10ffff}'),['\u{10ffff}']);
});

test('G8 — equalise lines, avoid a lone final syllable, reduce in single pixel increments', () => {
  const text='가나 다라 마바 사아';
  assert.equal(strings(fit(text,width('가나 다라 마바')+1)),'가나 다라\n마바 사아');
  assert.equal(strings(fit('목록 확인 끝',width('목록 확인')+1)),'목록\n확인 끝');
  const target=measureText('압축합니다',{weight:700,size:22});
  const f=fit('압축합니다',target+0.1,{maxLines:1});
  assert.equal(f.size,22);
  assert.equal(f.truncated,false);
  assert.ok(f.lines[0].baseline>0 && f.lines[0].baseline<=f.height);
});

test('G8 — keep a two-word emphasis, preserve in-word runs and honour feasible newlines', () => {
  const f=fit('가나 *다라 마바* 사아',width('가나 다라 마바')+1);
  assert.ok(strings(f).includes('다라 마바'));
  assert.equal(f.lines.flatMap(l=>l.runs).find(r=>r.fill==='#FF0000').text,'다라 마바');
  assert.equal(strings(fit('어제 *결정*한\n내용입니다',480)),'어제 결정한\n내용입니다');
  assert.equal(strings(fit('업무\n기록입니다',480,{maxLines:1})),'업무 기록입니다');
  assert.equal(strings(fit('준비한 목록\n끝',480)),'준비한 목록 끝');
});

test('G8 — numbers stay with counters, closing punctuation with text, mixed words stay intact', () => {
  for (const [text,keep] of [
    ['기다린 시간은 10 분 정도입니다','10 분'],['이번 비용은 9,900 원 입니다','9,900 원'],
    ['이달의 비중은 3 % 입니다','3 %'],['거래액은 19.5 만원입니다','19.5 만원입니다'],
    ['다음 4 분기에 처리합니다','4 분기에'],['목표 100 명까지 참여합니다','100 명까지'],
    ['기록한 시간 35 ms 이내입니다','35 ms'],['논의 “ 결정 내용 ” 입니다','내용 ”'],
    ['목록 ( 추가 내용 ) 입니다','내용 )'],['prompt caching과 batch 처리','caching과']
  ]) {
    const result=fit(text,Math.max(width(keep)+10,width(text)*0.61));
    assert.equal(result.truncated,false,text);
    const broken=strings(result);
    assert.ok(broken.includes(keep),broken);
    assert.doesNotMatch(broken,/\n[”’\]）),.:;!?%]|\n[가-힣]$/);
    assert.equal(broken.replaceAll('\n',' '),text);
  }
});

test('G8 — ellipsis never splits an eojeol or a number and its unit', () => {
  const long='산업디자인연구소'.repeat(10);
  assert.equal(strings(fit(long,120)),'…');
  const f=fit('준비 내용 '+long,150);
  assert.equal(f.truncated,true);
  assert.equal(strings(f),'준비 내용…');
  const rejected=fit('금액은 123456789 원 입니다',132,{maxLines:1});
  assert.equal(strings(rejected),'금액은…');
  assert.deepEqual(fit('넣을 수 없습니다',1,{maxHeight:1}).lines,[]);
  const blank=fit('',200);
  assert.equal(blank.height,0);
  assert.equal(blank.truncated,false);
});

test('G8 — prefer attached nouns and Korean counters without requiring a wider line', () => {
  for (const pair of ['배운 것과','풀 수가','할 때에는','다른 곳이','읽을 줄을','작업 중에도',
    '읽은 만큼은','들은 대로만','선택할 뿐이다','문서 등을','보는 데에','만난 적이',
    '한 명이','두 가지를','세 번은','한 시간씩','두 곳에','세 단계로']) {
    const source='오늘 '+pair+' 확인';
    const result=fit(source,width(pair+' 확인')+1,{maxLines:2,minSize:25});
    assert.ok(strings(result).includes(pair),pair+' '+strings(result));
    assert.equal(result.truncated,false);
  }
  const constrained=fit('준비했던 것과',width('준비했던')+1,{minSize:25});
  assert.equal(strings(constrained),'준비했던\n것과');
  assert.equal(constrained.truncated,false);
  assert.equal(strings(fit('익힌\n것과 남은 일',360)),'익힌\n것과 남은 일');
});

test('S7 — soft links for durations and auxiliary verbs yield to width and explicit breaks',()=>{
  for (const pair of ['30년 동안','30 년 동안','두 달 동안','일해 주셔서','확인해 보세요',
    '가 보고','보고 싶으신','가고 있습니다','준비해야 합니다','담당자가 정해지면']) {
    const result=fit('오늘 '+pair+' 확인',width(pair+' 확인')+1,{maxLines:2,minSize:25});
    assert.ok(strings(result).includes(pair),pair+' '+strings(result));
    assert.ok(!result.truncated);
  }
  const narrow=fit('보고 싶으신',width('싶으신')+1,{minSize:25});
  assert.equal(strings(narrow),'보고\n싶으신');
  assert.equal(strings(fit('30년\n동안',300)),'30년\n동안');
});
