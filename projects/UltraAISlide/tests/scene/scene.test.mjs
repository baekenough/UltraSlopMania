import test from 'node:test';
import assert from 'node:assert/strict';
import { TONES, WORKER_COLORS } from '../../skills/ultra-ai-slide/lib/core/constants.mjs';
import { THEME_IDS, THEMES, getTheme } from '../../skills/ultra-ai-slide/lib/core/themes.mjs';
import { layout } from '../../skills/ultra-ai-slide/lib/core/layout.mjs';
import { renderElement, renderSceneSvg } from '../../skills/ultra-ai-slide/lib/core/render.mjs';
import { validateScene } from '../../skills/ultra-ai-slide/lib/core/scene.mjs';
import { resolveIcon, ICON_NAMES } from '../../skills/ultra-ai-slide/lib/core/icons.mjs';
import { assemble, footer } from './fixtures.mjs';

function light(color) {
  const [r,g,b]=color.slice(1).match(/../g).map(x=>parseInt(x,16)/255)
    .map(c=>c<=0.04045?c/12.92:((c+0.055)/1.055)**2.4);
  return r*0.2126+g*0.7152+b*0.0722+0.05;
}

function contrast(a,b,min,where) {
  const ratio = Math.max(light(a),light(b))/Math.min(light(a),light(b));
  assert.ok(ratio>=min,[where,a,b,ratio,min].join(' '));
}

const { deck } = assemble();

test('A4 G4 — 28 palettes, worker labels, actual text runs, containers and content icons', () => {
  assert.equal(THEME_IDS.length,7);
  assert.equal(getTheme('constructor').id,'harbor');
  for (const color of WORKER_COLORS) contrast(color,'#FFFFFF',4.5,'worker');
  for (const theme of Object.values(THEMES)) for (const tone of TONES) {
    const p=theme.tones[tone];
    for (const color of Object.values(p)) assert.match(color,/^#[0-9A-F]{6}$/);
    for (const [a,b] of [['ink','bg'],['muted','bg'],['onAccent','accent'],['cardInk','card'],['cardMuted','card']]) {
      contrast(p[a],p[b],4.5,theme.id+' '+tone+' '+a);
    }
    contrast(p.accent,p.bg,3,theme.id+' '+tone);
    for (const variant of [0,1]) for (const s of deck.slides) {
      const scene = layout({...s,tone,variant},theme,{footer});
      const ids = new Map(scene.elements.map(e=>[e.id,e]));
      for (const e of scene.elements) {
        const surface = ids.get(e.container)?.fill ?? scene.bg;
        const label = [theme.id,tone,s.kind,e.id].join(' ');
        if (e.type==='text') {
          for (const line of e.lines) for (const run of line.runs) {
            contrast(run.fill,surface,e.size>=32?3:4.5,label);
            assert.ok(e.size>=(e.group==='header'||e.id.endsWith('.who')?18:20),label);
          }
        }
        if (e.type==='icon' && e.group!=='art') contrast(e.stroke,surface,3,label);
      }
    }
  }
});

test('A4 — standalone, escaped, step-filtered SVG with presentation attributes only', () => {
  const unsafe = '<script>" & \' </text><image href="x">';
  const slide = {...deck.slides[3],title:unsafe,sub:'한 줄\n두 줄'};
  const scene = layout(slide,getTheme(),{footer});
  const full = renderSceneSvg(scene,{className:'preview">'});
  assert.match(full,/class="uas-slide preview&quot;&gt;"/);
  assert.match(full,/viewBox="0 0 1280 720"/);
  assert.match(full,/&lt;script&gt;&quot; &amp; &apos;/);
  assert.match(full,/font-family="Pretendard Variable, Pretendard, sans-serif"/);
  assert.match(full,/xml:space="preserve"/);
  assert.match(full,/text-anchor="middle"/);
  assert.match(full,/letter-spacing="-0.02em"/);
  assert.match(full,/<line [^>]*pathLength="1"/);
  assert.match(full,/<path d="M [^"]+ L [^"]+ L [^"]+" pathLength="1"/);
  const clean=full.replace(/<text .*?<\/text>/gs,'');
  assert.doesNotMatch(clean,/\s(?:style|id|href|on\w+)=|<(?:defs|marker|foreignObject|image|script)\b/i);
  assert.equal(full.match(/<g class="uas-el"/g).length,scene.elements.length);
  assert.equal(full.match(/<text /g).length,scene.elements.flatMap(e=>e.lines??[]).length);
  const entry = renderSceneSvg(scene,{maxStep:0});
  assert.match(entry,/data-group="item-1" data-step="0"/);
  assert.doesNotMatch(entry,/data-group="item-2"/);
  const reduced = renderSceneSvg(scene,{maxStep:1});
  assert.match(reduced,/data-group="item-2" data-step="1"/);
  assert.doesNotMatch(reduced,/data-group="item-3"/);
  const line = scene.elements.find(e=>e.type==='line');
  const bad = renderElement({...line,id:'"><script>',x1:NaN,y2:Infinity,opacity:-Infinity,stroke:'url(a)'});
  assert.doesNotMatch(bad,/NaN|Infinity|<script>|url\(/);
  assert.match(bad,/data-id="&quot;&gt;&lt;script&gt;"/);
});

test('A4 — sorted names and aliases always resolve to a real path', () => {
  assert.deepEqual(ICON_NAMES,[...ICON_NAMES].sort());
  for (const [a,b] of [['home','house'],['alert-circle','circle-alert'],['check-circle','circle-check'],
    ['unknown','circle'],['constructor','circle'],['__proto__','circle']]) {
    assert.equal(resolveIcon(a).name,b);
  }
  for (const alias of ['bar-chart','help-circle']) assert.notEqual(resolveIcon(alias).name,'circle');
  for (const name of ICON_NAMES) {
    const icon=resolveIcon(name);
    assert.equal(icon.name,name);
    assert.match(icon.d,/^M [MLCZ0-9. -]+$/);
  }
});

test('G2 — validator rejects a broken scene for each invariant', () => {
  const scene=layout(deck.slides[4],getTheme(),{footer});
  assert.deepEqual(validateScene(scene),[]);
  function catches(reason,change) {
    const draft=structuredClone(scene);
    const by=id=>draft.elements.find(e=>e.id===id);
    const title=by('head.title');
    change(draft,title,by);
    const errors=validateScene(draft);
    assert.ok(errors.some(s=>s.startsWith(reason)),reason+' '+errors.join(','));
  }
  for(const patch of [{x:-1},{y:-1},{x:1281},{y:720},{h:-1},{w:-1}]) {
    catches('S1 bounds',(_,e)=>Object.assign(e,patch));
  }
  catches('S2 width',(_,e)=>e.lines[0].w=e.w+0.51);
  catches('S2 height',(_,e)=>e.h--);
  catches('S2 baseline',(_,e)=>e.lines[0].y=e.y-1);
  catches('S3 number',(d)=>d.steps=Infinity);
  catches('S3 number',(_,e)=>e.lines[0].y=NaN);
  catches('S3 number',(_,e)=>e.tracking=-0.023);
  catches('S3 id',(d,e)=>d.elements.push({...e}));
  catches('S5 step ',(_,e)=>e.step=1);
  catches('S5 step ',(_,e,by)=>by('item-1.value').step=1);
  catches('S5 step ',(_,e,by)=>by('item-2.operator').step=0);
  catches('S5 steps',d=>d.steps++);
  catches('S6 size',(_,e)=>e.size=19);
  catches('S6 size',(_,e,by)=>by('header.number').size=17);
  catches('S6 size',(_,e,by)=>Object.assign(by('item-1.label'),{id:'item-1.desc',size:25}));
  catches('S6 hierarchy',(_,e,by)=>by('item-1.label').size=e.size);
  catches('S8 container',(_,e)=>e.container='missing');
  catches('S8 container',(_,e)=>e.container='item-1.tile');
  catches('S8 overlap',(d,e)=>d.elements.push({...e,id:'new.label'}));
  catches('S8 covered',(d,e,by)=>d.elements.push({...by('item-1.tile'),id:'new.rect',x:e.x,y:e.y}));
});

test('S5 — every item kind opens with its first group, with links and operators on the receiving click', () => {
  for (const slide of deck.slides) for (const variant of [0,1]) {
    const scene=layout({...slide,variant},getTheme(),{footer});
    const opening=renderSceneSvg(scene,{maxStep:0});
    if (slide.items.length) assert.match(opening,/data-group="item-1"/);
    if (slide.kind==='closing') assert.equal(opening,renderSceneSvg(scene));
    else assert.doesNotMatch(opening,/data-group="item-2"/);
    for (const el of scene.elements.filter(e=>/\.(link|operator)$/.test(e.id))) {
      const i=Number(el.group.slice(5))-1;
      assert.ok(i>=1);
      assert.equal(el.step,i);
      assert.ok(!renderSceneSvg(scene,{maxStep:i-1}).includes(el.id));
      assert.ok(renderSceneSvg(scene,{maxStep:i}).includes(el.id));
    }
    if (slide.items.length) {
      const single=layout({...slide,variant,items:slide.items.slice(0,1)},getTheme(),{footer});
      assert.equal(single.steps,0);
      assert.ok(single.elements.every(e=>e.step===0));
    }
  }
});
