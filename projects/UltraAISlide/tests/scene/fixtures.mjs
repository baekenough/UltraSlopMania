import { readFileSync } from 'node:fs';
import { KINDS, KIND_INFO, LIMITS } from '../../skills/ultra-ai-slide/lib/core/constants.mjs';
import { createDeckAssembler } from '../../skills/ultra-ai-slide/lib/core/spec.mjs';

const contract = readFileSync(new URL('../../docs/CONTRACT.md',import.meta.url),'utf8');
const examples = contract.split('### 3.3')[1].split('### 3.4')[0];
export const blocks = Array.from(examples.matchAll(/```json\n([\s\S]*?)```/g), m => m[1].trim().split('\n'));
export const footer = '업무 인수인계';
export function assemble() {
  const a = createDeckAssembler({ count:10,topic:footer });
  const changes = [];
  const add = (obj,source,n) => changes.push(a.push(JSON.stringify(obj),{source,n}));
  add({t:'deck',title:footer,footer},'outline');
  blocks.forEach((block,i) => {
    add({ t:'slide',n:i+1,kind:KINDS[i],title:JSON.parse(block[0]).title },'outline');
    for (const line of block) changes.push(a.push(line,{source:'slide',n:i+1}));
  });
  return { changes, deck:a.finish() };
}

export function sample(kind, n, mode, variant = 0) {
  const info = KIND_INFO[kind];
  const a = createDeckAssembler();
  const push = obj => a.push(JSON.stringify(obj),{source:'combined'});
  const say = field => {
    const limit = LIMITS[field];
    if (mode === 'short') return '결정';
    if (mode === 'missing') return undefined;
    if (mode === 'broken') return '워'.repeat(limit*3);
    if (mode === 'spaced') return '누가 어떤 일을 맡았는지 문서로 남깁니다 '.repeat(6).slice(0,Math.ceil(limit*2/3));
    if (mode === 'full') return '회의록 문서 안건 준비 요청과 논의 결과 '.repeat(8).slice(0,limit);
    return (mode === 'latin' ? 'W' : '똠').repeat(Math.ceil(limit*2/3));
  };
  push({t:'slide',n:kind==='cover'?1:2,kind,title:'목차'});
  push({t:'head',title:say('title'),sub:say('sub'),items:n});
  if (info.art) push({t:'art',name:'document',icon:'house',extras:['check','users']});
  const entries = [];
  function add(obj) {
    entries.push(push(obj));
  }
  if (kind === 'compare') {
    for (const side of ['left','right']) {
      add({t:'side',title:say('title'),side,icon:'folder',accent:side==='right',mark:'check'});
      for (let i=0; i<n; i++) add({t:'point',side,text:say('point')});
    }
  } else {
    for (let i=0; i<n; i++) add({
      t:'item',title:say('title'),label:say('label'),value:say('value'),op:'×',
      unit:say('unit'),desc:say('desc'),who:say('who'),text:say(info.itemType==='chip'?'chip':'say'),
      icon:'users',accent:i===1
    });
  }
  return { slide:{ ...a.deck().slides[0],variant }, entries };
}
