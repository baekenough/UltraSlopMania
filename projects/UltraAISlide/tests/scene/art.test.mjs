import test from 'node:test';
import assert from 'node:assert/strict';
import { ART_NAMES, buildArt } from '../../skills/ultra-ai-slide/lib/core/art.mjs';
import { THEMES } from '../../skills/ultra-ai-slide/lib/core/themes.mjs';
import { layout } from '../../skills/ultra-ai-slide/lib/core/layout.mjs';
import { validateScene } from '../../skills/ultra-ai-slide/lib/core/scene.mjs';
import { assemble } from './fixtures.mjs';

const square = { x:0, y:0, w:400, h:400 };
const palette = THEMES.harbor.tones.dark;
const art = (name, extras = []) => ({ name, icon:'house', extras });
const by = (elements, id) => elements.find(e => e.id === 'art.' + id);

function checkPath(el) {
  const tokens = el.d.split(' ');
  const lengths = { M:2, L:2, C:6, Z:0 };
  assert.equal(tokens[0], 'M');
  let i = 0;
  while (i < tokens.length) {
    const op = tokens[i++];
    assert.ok(Object.hasOwn(lengths,op),el.id + ' ' + op);
    for (let j=0; j<lengths[op]; ++j) assert.match(tokens[i++],/^-?\d+(?:\.\d{1,2})?$/,el.id);
  }
}

test('Art | all themes, tones, compositions and optional symbols stay inside the given box', () => {
  const boxes = [square, { x:13.4,y:79.2,w:524,h:576 }, { x:76,y:257,w:1128,h:241 }];
  for (const theme of Object.values(THEMES)) for (const p of Object.values(theme.tones)) {
    for (const name of ART_NAMES) for (const variant of [0,1]) {
      for (const [i,extras] of [[],['key'],['key','users']].entries()) {
        const box = boxes[i];
        const elements = buildArt(art(name,extras),box,p,variant);
        const label = [name,variant,theme.id,i].join(' ');
        assert.deepEqual(validateScene({elements,steps:0}),[],label);
        assert.ok(elements.length >= 10 && elements.length <= 25,label);
        assert.ok(elements.some(e => e.fill === p.accent || e.stroke === p.accent),label);
        const icons = elements.filter(e => e.type === 'icon');
        assert.equal(icons.length,1+extras.length,label);
        for (const [j,a] of icons.entries()) for (const b of icons.slice(j+1)) {
          assert.ok(a.x+a.w <= b.x || b.x+b.w <= a.x || a.y+a.h <= b.y || b.y+b.h <= a.y,
            label+' '+a.id+' and '+b.id);
        }
        assert.equal(by(elements,'subject').name,'house');
        extras.forEach((icon,j) => assert.equal(by(elements,'extra-'+j).name,icon));
        for (const e of elements) {
          assert.equal(e.group,'art');
          assert.equal(e.step,0);
          assert.doesNotMatch(e.id,/^art\.(dash|short)-/);
          assert.notEqual(e.type,'text');
          assert.ok(e.x>=box.x && e.y>=box.y && e.x+e.w<=box.x+box.w && e.y+e.h<=box.y+box.h,
            label+' '+e.id);
          if (e.type === 'path') checkPath(e);
          if (e.stroke) assert.match(e.stroke,/^#[0-9A-F]{6}$/);
          if (e.fill) assert.match(e.fill,/^#[0-9A-F]{6}$/);
        }
      }
    }
  }
});

test('Art | default composition, different silhouettes and deterministic icon placement', () => {
  assert.deepEqual(ART_NAMES,['emblem','people','desk','document','phone','storefront',
    'board','path','balance','clock','stack','calendar']);
  for (const name of ART_NAMES) {
    const picture = Object.freeze(art(name,Object.freeze(['users','key'])));
    const first = buildArt(picture,square,palette);
    const second = buildArt(picture,square,palette,1);
    assert.deepEqual(first,buildArt(picture,square,palette,0));
    assert.deepEqual(second,buildArt(picture,square,palette,1));
    const silhouette = parts => parts.filter(p => p.fill).map(p => [p.x,p.y,p.w,p.h]);
    assert.notDeepEqual(silhouette(first),silhouette(second),name);
    for (const variant of [0,1]) {
      const plain = buildArt(art(name),square,palette,variant);
      assert.deepEqual(plain,buildArt({name,icon:'house'},square,palette,variant));
      assert.ok(!plain.some(p => p.id.startsWith('art.extra-')));
    }
  }
  assert.deepEqual(buildArt(art('unknown'),square,palette),buildArt(art('emblem'),square,palette));
});

test('Art | both people have eyes, smiles and distinct hair, with contrast on each background', () => {
  for (const theme of Object.values(THEMES)) for (const p of Object.values(theme.tones)) {
    for (const variant of [0,1]) {
      const parts = buildArt(art('people'),square,p,variant);
      for (const id of ['a','b']) {
        const face = by(parts,'head-'+id);
        const eyes = by(parts,'eyes-'+id);
        const smile = by(parts,'smile-'+id);
        assert.notEqual(face.fill,eyes.stroke);
        assert.equal(eyes.stroke,smile.stroke);
        assert.equal(eyes.d.match(/M /g).length,2);
        assert.ok(face.y < eyes.y && eyes.y < smile.y && smile.y+smile.h < face.y+face.h);
      }
      assert.ok(by(parts,'glasses-a') && by(parts,'bun-b'));
      assert.ok(by(parts,variant ? 'hands' : 'gesture'));
    }
  }
});

test('Art S4 | a reserved picture never changes as chips, notes and completion arrive', () => {
  const {deck} = assemble();
  const pictures = scene => scene.elements.filter(el => el.group==='art');
  for (const kind of ['cover','statement','closing']) {
    const base = deck.slides.find(s => s.kind===kind);
    for (const variant of [0,1,2]) for (const name of ART_NAMES) {
      const head = { ...base, variant, art:art(name,['key']), complete:false, notes:'', items:[] };
      const fixed = pictures(layout(head,THEMES.plum));
      assert.ok(fixed.length>=10);
      for (const slide of [{...head,items:base.items}, {...base,variant,art:head.art,complete:true}]) {
        const scene = layout(slide,THEMES.plum);
        assert.deepEqual(validateScene(scene),[],kind+' '+variant+' '+name);
        assert.deepEqual(pictures(scene),fixed,kind+' '+variant+' '+name);
      }
    }
  }
});
