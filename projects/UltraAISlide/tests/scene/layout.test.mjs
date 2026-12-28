import test from 'node:test';
import assert from 'node:assert/strict';
import { KINDS, KIND_INFO, TONES } from '../../skills/ultra-ai-slide/lib/core/constants.mjs';
import { THEMES, getTheme } from '../../skills/ultra-ai-slide/lib/core/themes.mjs';
import { layout, layoutDeck } from '../../skills/ultra-ai-slide/lib/core/layout.mjs';
import { validateScene, diffScene, applyScenePatch } from '../../skills/ultra-ai-slide/lib/core/scene.mjs';
import { createDeckAssembler, serializeDeck, parseDeckText } from '../../skills/ultra-ai-slide/lib/core/spec.mjs';
import { ART_NAMES, buildArt } from '../../skills/ultra-ai-slide/lib/core/art.mjs';
import { measureText } from '../../skills/ultra-ai-slide/lib/core/measure.mjs';
import { blocks, assemble, sample, footer } from './fixtures.mjs';

const {deck, changes} = assemble();
const theme = getTheme();

function valid(scene, label) {
  const errors = validateScene(scene);
  assert.deepEqual(errors,[],label+' '+errors.join(', '));
}

test('A1 G2 G7 — all ten literal worker examples, 7 themes × 4 tones × all compositions', () => {
  assert.equal(blocks.length,10);
  assert.deepEqual(changes.filter(e => e.type==='skip'),[]);
  assert.deepEqual(deck.slides.map(s => s.kind),KINDS);
  assert.ok(deck.slides.every(s => s.complete && !s.fallback && s.notes));
  for (const slide of deck.slides) {
    for (const t of Object.values(THEMES)) for (const tone of TONES) {
      const variants = (slide.kind==='cover' ? [0,1,2] : [0,1]).map(variant => layout({...slide,variant,tone},t,{footer,complete:true}));
      assert.notDeepEqual(variants[0].elements,variants[1].elements,slide.kind);
      for (const scene of variants) {
        valid(scene,slide.kind);
        assert.deepEqual(scene.issues,[],scene.kind);
        assert.ok(scene.elements.some(e => e.id==='head.title' && e.size>=36));
        assert.equal(scene.steps,slide.kind==='closing' ? 0 : slide.kind==='compare' ? 1 : Math.max(0,slide.items.length-1));
        for (const e of scene.elements) {
          const step = e.group.startsWith('item-') && slide.kind!=='closing' ? Number(e.group.slice(5))-1 : 0;
          assert.equal(e.step,step);
          if (e.type !== 'text') continue;
          for (const line of e.lines) {
            const measured = line.runs.reduce((sum,r) => sum + measureText(r.text,{weight:r.weight,size:e.size,tracking:e.tracking}),0);
            assert.ok(Math.abs(line.w-measured)<0.04);
          }
        }
      }
    }
  }
  assert.deepEqual(layoutDeck(deck),layoutDeck(parseDeckText(serializeDeck(deck)).deck));
});

test('A2 G2 G4 — missing, overlong and full fields, 0..max+3, both variants, every step', () => {
  for (const kind of KINDS) for (const variant of (kind==='cover' ? [0,1,2] : [0,1])) {
    const max = KIND_INFO[kind].max;
    for (let n=0;n<=max+3;n++) for (const mode of ['short','missing','broken','full','spaced','solid','latin']) {
      const {slide} = sample(kind,n,mode,variant);
      if (mode!=='missing' && max && n>max) assert.ok(slide.items.length <= (kind==='compare'?2+max*2:max));
      for (const complete of [false,true]) {
        const scene = layout(slide,theme,{footer,complete});
        const label = [kind,n,variant,mode,complete].join(' ');
        for (let step=0;step<=scene.steps;step++) {
          valid({...scene,steps:step,elements:scene.elements.filter(e=>e.step<=step)},label);
        }
        if (['spaced','solid','latin'].includes(mode)) {
          assert.deepEqual(scene.issues.filter(i=>i.code==='truncated').map(i=>i.id),[],label);
        }
        if (mode==='short') assert.deepEqual(scene,layout(slide,theme,{footer,complete}));
      }
    }
  }
});

test('A3 — stable at every line, including extra items, patch round trip through completion', () => {
  for (const [i,block] of blocks.entries()) for (const variant of (i===0 ? [0,1,2] : [0,1])) for (const planned of [1,5]) {
    const a = createDeckAssembler();
    const n = i+1;
    a.push(JSON.stringify({t:'slide',n,kind:KINDS[i],title:'목차'}),{source:'outline'});
    let previous = null;
    for (const raw of block) {
      const obj = JSON.parse(raw);
      if (obj.t==='head') obj.items=planned;
      const change = a.push(JSON.stringify(obj),{source:'slide',n});
      assert.notEqual(change.type,'skip');
      const complete = change.type === 'end';
      const scene = layout({...a.slide(n),variant},theme,{footer,complete});
      if (previous && !complete) {
        for (const el of previous.elements) assert.deepEqual(scene.elements.find(e=>e.id===el.id),el);
      }
      assert.deepEqual(applyScenePatch(previous?.elements ?? [],diffScene(previous,scene)),scene.elements);
      valid(scene,KINDS[i]);
      previous=scene;
    }
  }
});

test('A3 S4 — head, first line and completion only add ids, including early, missing and late art', () => {
  const art = { t:'art', name:'document', icon:'folder', extras:['key'] };
  function idsOf(elements) { return elements.map(e=>e.id); }
  function additions(before,after,label) {
    const patch = diffScene(before,after);
    assert.deepEqual(patch.remove,[],label);
    const old = new Set(idsOf(before.elements));
    for (const {el} of patch.upsert) assert.ok(!old.has(el.id),label+' replaced '+el.id);
    assert.deepEqual(applyScenePatch(before.elements,patch),after.elements,label);
    return idsOf(patch.upsert.map(change=>change.el));
  }
  for (const [i,block] of blocks.entries()) {
    const kind = KINDS[i];
    const n = i+1;
    const [head,...body] = block.map(line=>JSON.parse(line));
    const notes = body.find(line=>line.t==='notes');
    const content = body.filter(line=>!['art','notes','end'].includes(line.t));
    if (kind==='closing') content.push({t:'chip',icon:'check',text:'목록 확인하기'});
    const counts = kind==='closing'
      ? [[0,0],[1,1],[2,0],[2,1],[2,2],[3,3],[undefined,0]]
      : [[head.items,content.length]];
    for (const [planned,received] of counts) for (const variant of (i===0 ? [0,1,2] : [0,1])) for (const withNotes of [false,true]) {
      const artIds = idsOf(buildArt(art,{x:0,y:0,w:400,h:400},theme.tones.light,variant));
      const rest = content.slice(0,received);
      if (withNotes) rest.push(notes);
      const orders = ['none'];
      if (KIND_INFO[kind].art) {
        orders.push('first');
        if (rest.length) orders.push('late');
      }
      for (const order of orders) {
        const label = [kind,variant,planned,received,order,withNotes].join(' ');
        const a = createDeckAssembler();
        a.push(JSON.stringify({t:'slide',n,kind,title:'목차'}),{source:'outline'});
        const lines = [{...head,items:planned},...rest];
        if (order==='first') lines.splice(1,0,art);
        if (order==='late') lines.splice(2,0,art);
        const defaultIds = planned===0 ? ['art.check'] : ['art.turn','art.tip','art.stroke','art.echo'];
        const chosen = order==='first' ? artIds : kind==='closing' ? defaultIds : [];
        const render = complete => layout({...a.slide(n),variant},theme,{footer,complete});
        let live;
        for (const line of lines) {
          const change = a.push(JSON.stringify(line),{source:'slide',n});
          assert.notEqual(change.type,'skip',label);
          const scene = render(false);
          valid(scene,label);
          assert.deepEqual(idsOf(scene.elements.filter(e=>e.group==='art')),live ? chosen : [],label);
          if (live) additions(live,scene,label);
          live = scene;
        }
        assert.equal(live.notes,withNotes ? notes.text : '',label);
        assert.equal(a.slide(n).warnings.includes('late-art'),order==='late',label);
        assert.equal(a.push('{"t":"end"}',{source:'slide',n}).type,'end');
        const final = render(true);
        valid(final,label);
        if (withNotes) assert.equal(final.notes,live.notes,label);
        // If end is the very first line after head, it supplies the default.
        const added = lines.length===1 ? chosen : [];
        assert.deepEqual(additions(live,final,label),added,label);
        assert.deepEqual(idsOf(final.elements),[...idsOf(live.elements),...added],label);
        assert.deepEqual(render(false).elements,final.elements,label);
      }
    }
  }
});

test('A3 S4 — unannounced chips leave the zero-chip heading and default picture in place', () => {
  for (const variant of [0,1]) for (const mode of ['short','spaced','solid','full']) {
    const {slide} = sample('closing',3,mode,variant);
    const extra = {...slide,plannedItems:0,art:null};
    const live = layout(extra,theme,{footer,complete:false});
    const final = layout(extra,theme,{footer,complete:true});
    valid(live,mode);
    valid(final,mode);
    assert.ok(live.elements.some(e=>e.id==='art.check'));
    assert.deepEqual(final.elements.filter(e=>!e.group.startsWith('item-')),live.elements);
    assert.equal(final.elements.filter(e=>e.id.endsWith('.card')).length,3);
  }
});

test('A3 — patch insertion, removal, move and replacement without mutating inputs', () => {
  const scene = layout(deck.slides[0],theme);
  const old = structuredClone(scene);
  const elements = [...scene.elements].reverse().slice(1);
  elements[2]={...elements[2],opacity:0.5};
  for (const next of [elements,[],scene.elements]) {
    const patch=diffScene(scene,{...scene,elements:next});
    patch.upsert.reverse();
    assert.deepEqual(applyScenePatch(scene.elements,patch),next);
  }
  assert.deepEqual(old,scene);
});

test('G2 — all illustrations, with and without embedded symbols', () => {
  assert.equal(new Set(ART_NAMES).size,ART_NAMES.length);
  assert.equal(ART_NAMES.length,16);
  for (const name of ART_NAMES) for (const extras of [[],['key','users']]) {
    const box = {x:17,y:54,w:599,h:512};
    const elements = buildArt({ name,icon:'house',extras },box,theme.tones.tint);
    assert.ok(elements.length>=10 && elements.length<=25,name+' '+elements.length);
    assert.equal(elements.filter(e=>e.type==='icon').length,extras.length+1);
    for (const e of elements) {
      assert.ok(e.x >= box.x && e.y >= box.y && e.x+e.w<=box.x+box.w && e.y+e.h<=box.y+box.h,name);
      assert.equal(e.group,'art');
      assert.equal(e.step,0);
      if (e.type==='path') assert.match(e.d,/^M(?: (?:[MLCZ]|-?\d+(?:\.\d{1,2})?))+$/);
    }
    valid({elements},name);
  }
});

test('S9 — layout is deterministic and averages below 5 ms', t => {
  const start = performance.now();
  for (let i=0;i<100;i++) layoutDeck(deck);
  const ms = (performance.now()-start)/1000;
  t.diagnostic(ms.toFixed(3)+' ms/slide, 1000 slides');
  assert.ok(ms<5);
});

test('A3 — points arriving before their side and a right side arriving first', () => {
  const a=createDeckAssembler();
  let prev;
  for (const line of [
    {t:'slide',kind:'compare',title:'기록',n:2},
    {t:'head',title:'기록',items:2},
    {t:'point',side:'right',text:'진행합니다'},
    {t:'side',side:'right',title:'정리',mark:'check',accent:false},
    {t:'point',side:'left',text:'검토합니다'},
    {t:'side',side:'left',title:'준비',mark:'x',accent:true},
    {t:'point',side:'left',text:'결정합니다'}
  ]) {
    a.push(JSON.stringify(line),{source:'combined'});
    const next=layout(a.slide(2),theme,{complete:false});
    for (const el of prev?.elements??[]) assert.deepEqual(next.elements.find(e=>e.id===el.id),el);
    assert.deepEqual(applyScenePatch(prev?.elements??[],diffScene(prev,next)),next.elements);
    valid(next,'compare');
    prev=next;
  }
});

test('G2 G4 G8 — variable sentence lengths, wide words, particles and maximum item counts', () => {
  let seed=1209;
  const random=n=>(seed=(Math.imul(1664525,seed)+1013904223)>>>8)%n;
  const tokens=['여기서','생각합니다','W'.repeat(10),'누가','3 %','결정하면','처리합니다','12 분','함께','끝'];
  function phrase(len) {
    let line='';
    while (line.length < len) line+=tokens[random(tokens.length)]+' ';
    return line.slice(0,len).trim();
  }
  for (const kind of KINDS) for(let i=0;i<80;i++) {
    const {slide}=sample(kind,KIND_INFO[kind].max,'solid',i%2);
    slide.title=phrase(1+random(40));
    slide.sub=phrase(1+random(60));
    for(const item of slide.items) {
      if ('title' in item) item.title=phrase(1+random(40));
      if ('desc' in item) item.desc=phrase(1+random(32));
      if ('label' in item) item.label=phrase(1+random(10));
    }
    const scene=layout(slide,theme,{complete:i%3!==0});
    valid(scene,kind+' '+i);
    assert.deepEqual(scene.issues.filter(issue=>issue.code==='truncated'),[],kind+' '+i);
  }
});
