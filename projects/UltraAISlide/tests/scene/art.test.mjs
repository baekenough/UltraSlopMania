import test from 'node:test';
import assert from 'node:assert/strict';
import { ART_NAMES, buildArt } from '../../skills/ultra-ai-slide/lib/core/art.mjs';
import { THEMES } from '../../skills/ultra-ai-slide/lib/core/themes.mjs';
import { layout, layoutDeck } from '../../skills/ultra-ai-slide/lib/core/layout.mjs';
import { parseDeckText, serializeDeck } from '../../skills/ultra-ai-slide/lib/core/spec.mjs';
import { validateScene } from '../../skills/ultra-ai-slide/lib/core/scene.mjs';
import { assemble } from './fixtures.mjs';

const square = { x:0, y:0, w:400, h:400 };
const palette = THEMES.harbor.tones.dark;
const art = (name, extras = []) => ({ name, icon:'house', extras });
const by = (elements, id) => elements.find(e => e.id === 'art.' + id);
const pictures = [
  ...ART_NAMES.map(name => art(name)),
  ...['father','mother'].flatMap(parent => ['neutral','daughter','son'].map(child =>
    ({...art('people'),cast:'family',parent,child}))),
  {...art('people'),cast:'family',parent:'both'},
  {name:'document',icon:'pencil'}, {name:'document',icon:'signature'}
];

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
    for (const picture of pictures) for (const variant of [0,1]) {
      for (const [i,extras] of [[],['key'],['key','users']].entries()) {
        const box = boxes[i];
        const elements = buildArt({...picture,extras},box,p,variant);
        const label = [picture.name,picture.parent,picture.child,picture.icon,variant,theme.id,i].join(' ');
        assert.deepEqual(validateScene({elements,steps:0}),[],label);
        assert.ok(elements.length >= 10 && elements.length <= 25,label);
        assert.ok(elements.some(e => e.fill === p.accent || e.stroke === p.accent),label);
        const icons = elements.filter(e => e.type === 'icon');
        assert.equal(icons.length,1+extras.length,label);
        for (const [j,a] of icons.entries()) for (const b of icons.slice(j+1)) {
          assert.ok(a.x+a.w <= b.x || b.x+b.w <= a.x || a.y+a.h <= b.y || b.y+b.h <= a.y,
            label+' '+a.id+' and '+b.id);
        }
        if (picture.icon==='house') assert.equal(by(elements,'subject').name,'house');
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
    'board','path','balance','clock','stack','calendar','chart','target','coins','handshake']);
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

test('Art | every registered name survives a save and reopen without the derived cast', () => {
  for (const name of ART_NAMES) {
    const descriptor = art(name,['users','key']);
    const {deck,skipped} = parseDeckText([
      {t:'deck',title:'아버지께 드리는 인사',count:3},
      {t:'slide',kind:'cover',n:1,title:'인사'},
      {t:'head',title:'아버지께 드리는 인사',items:0},
      {t:'art',...descriptor,cast:'family',parent:'mother',child:'son'},
      {t:'end'}
    ].map(line=>JSON.stringify(line)).join('\n'));
    assert.deepEqual(skipped,[]);
    layout(deck.slides[0],THEMES.plum);
    const saved = serializeDeck(deck);
    assert.doesNotMatch(saved,/"(?:cast|parent|child)"\s*:/);
    const reopened = parseDeckText(saved).deck.slides.find(slide=>slide.kind==='cover');
    assert.deepEqual(reopened.art,descriptor);
  }
});

test('Art | new subjects have their own silhouettes and a physical surface for each mark', () => {
  const motifs = {
    chart:[['axis','bar-0','bar-3','roll'],['line','point-0','point-4','page']],
    target:[['stand','card','bull','shaft'],['score','rim','bull','shaft']],
    coins:[['bill','coin-4','single','milling'],['bill','coin-6','face','milling']],
    handshake:[['word','thumb','joints','cuff-l','cuff-r'],['agreement','fold','thumb','joints','cuff-l','cuff-r']]
  };
  for (const [name,views] of Object.entries(motifs)) for (const [v,ids] of views.entries()) {
    const parts = buildArt(art(name,['key','users']),square,palette,v);
    for (const id of ids) assert.ok(by(parts,id),name+' '+v+' '+id);
    assert.deepEqual(parts,buildArt(art(name,['key','users']),square,palette,v+2));
    for (const id of ['subject','extra-0','extra-1']) {
      const mark = by(parts,id);
      assert.ok(parts.slice(0,parts.indexOf(mark)).some(e => e.fill && e.id!=='art.shadow' &&
        mark.ix>=e.x && mark.iy>=e.y && mark.ix+mark.size<=e.x+e.w && mark.iy+mark.size<=e.y+e.h),
        name+' '+v+' '+id);
    }
  }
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

test('Art | family portraits keep the two colleagues as the default cast', () => {
  const picture = Object.freeze(art('people',Object.freeze(['folder','key'])));
  for (const v of [0,1]) {
    const draw = args => buildArt(Object.freeze({...picture,...args}),square,palette,v);
    const team = draw({});
    assert.deepEqual(team,draw({cast:'team',parent:'mother'}));
    assert.deepEqual(team,draw({cast:'team',child:'son'}));
    assert.deepEqual(team,draw({parent:'father'}));
    const father = draw({cast:'family',parent:'father'});
    const mother = draw({cast:'family',parent:'mother'});
    assert.deepEqual(father,draw({cast:'family',parent:'father',child:'neutral'}));
    assert.notEqual(by(mother,'hair-a').d,by(father,'hair-a').d);
    assert.deepEqual(mother.map(e=>e.id),father.map(e=>e.id));
    for (const parent of ['father','mother']) {
      const neutral = parent==='mother' ? mother : father;
      const daughter = draw({cast:'family',parent,child:'daughter'});
      const son = draw({cast:'family',parent,child:'son'});
      assert.deepEqual(neutral,draw({cast:'family',parent,child:'neutral'}));
      assert.ok(by(neutral,'nape-b') && by(neutral,'neck-b'));
      assert.ok(!by(neutral,'tail-b') && !by(neutral,'collar-b'));
      assert.equal(new Set([neutral,daughter,son].map(parts=>by(parts,'hair-b').d)).size,3);
      assert.notEqual(by(son,'hair-b').d,by(daughter,'hair-b').d);
      assert.notEqual(by(son,'collar-b').d,by(daughter,'collar-b').d);
      assert.ok(!by(son,'tail-b') && by(daughter,'tail-b'));
      assert.deepEqual(by(son,'hair-a'),by(daughter,'hair-a'));
      for (const [child,parts] of Object.entries({neutral,daughter,son})) {
        assert.deepEqual(parts,buildArt({...picture,cast:'family',parent,child},square,palette,v+2));
        assert.deepEqual(by(parts,'head-a'),by(neutral,'head-a'));
        if (!v) continue;
        const cup = by(parts,'cup');
        assert.ok(cup.w<by(parts,'head-a').w/2);
        assert.ok(by(parts,'subject').y+by(parts,'subject').h<cup.y);
        assert.equal(by(parts,'hands').d.match(/Z/g).length,2);
        assert.ok(by(parts,'steam').y+by(parts,'steam').h<cup.y);
      }
    }
    for (const parts of [father,mother]) {
      assert.ok(by(parts,'glasses-a') && by(parts,'silver-a'));
      assert.notEqual(by(parts,'hair-a').fill,by(parts,'hair-b').fill);
      assert.ok(by(parts,'eyes-a').y-by(parts,'eyes-b').y>=20);
      assert.notEqual(by(parts,'coat-a').w,by(parts,'coat-b').w);
      for (const id of ['a','b']) {
        assert.equal(by(parts,'eyes-'+id).d.match(/M /g).length,2);
        assert.ok(by(parts,'smile-'+id).y>by(parts,'eyes-'+id).y);
      }
      assert.ok(v ? by(parts,'cup') && by(parts,'steam') : by(parts,'shoulder') && by(parts,'hand'));
    }
  }
});

test('Art | both parents are the family default and never take a child role', () => {
  const pair = {...art('people',['house','sun']),icon:'heart',cast:'family'};
  for (const v of [0,1]) {
    const draw = role => buildArt({...pair,...role},square,palette,v);
    const parents = draw({});
    for (const child of [undefined,'neutral','daughter','son']) {
      assert.deepEqual(draw({parent:'both',child}),parents);
      assert.deepEqual(draw({child}),parents);
    }
    for (const side of ['a','b']) {
      for (const id of ['silver','glasses','hair','eyes','smile']) assert.ok(by(parents,id+'-'+side));
    }
    assert.ok(!by(parents,'tail-b') && !by(parents,'nape-b'));
    assert.equal(by(parents,'subject').name,by(draw({parent:'mother'}),'subject').name);
    assert.equal(by(parents,'hair-a').fill,by(parents,'hair-b').fill);
    assert.notEqual(by(parents,'hair-a').w,by(parents,'hair-b').w);
    assert.ok(by(parents,'head-a').x+by(parents,'head-a').w<by(parents,'head-b').x);
    if (v) {
      assert.equal(by(parents,'cups').d.match(/Z/g).length,2);
      assert.equal(by(parents,'handles').d.match(/M /g).length,2);
      assert.ok(by(parents,'table') && !by(parents,'cup'));
    } else {
      assert.ok(by(parents,'shoulder') && !by(parents,'table'));
      assert.ok(by(parents,'head-b').x-by(parents,'head-a').x<170);
    }
  }
});

test('Art | family roles come from the deck and headline alone and survive a round trip', () => {
  for (const [title,headline,role] of [
    ['부모님께','아들의 감사 인사','both'], ['가족과 함께','우리의 하루','both'],
    ['어머니께','아버지와 함께한 날들','both'], ['아버지의 퇴직','함께 걷는 길','neutral'],
    ['어머니와 아들','딸의 편지','neutral'], ['어머니께','아들의 편지','son'],
    ['딸이 드리는 편지','아버지께','daughter']
  ]) {
    const {deck,skipped} = parseDeckText([
      {t:'deck',title,count:3}, {t:'slide',n:1,kind:'cover',title:headline},
      {t:'head',title:headline,items:0},
      {t:'art',name:'people',icon:'heart',cast:'team',parent:'mother',child:'daughter'},
      {t:'notes',text:'어머니 아버지 아들 딸'}, {t:'end'}
    ].map(line=>JSON.stringify(line)).join('\n'));
    assert.deepEqual(skipped,[]);
    const picture = input => layoutDeck(input).scenes[0].elements.filter(e=>e.group==='art');
    const parts = picture(deck);
    assert.ok(by(parts,'silver-a'));
    assert.equal(Boolean(by(parts,'silver-b')),role==='both',title);
    assert.equal(Boolean(by(parts,'nape-b')),role==='neutral',title);
    assert.equal(Boolean(by(parts,'tail-b')),role==='daughter',title);
    assert.equal(Boolean(by(parts,'collar-b') && !by(parts,'silver-b')),role==='daughter' || role==='son',title);
    assert.deepEqual(picture(parseDeckText(serializeDeck(deck)).deck),parts);
  }
});

test('Art S4 | the same family stays in the same place through a live closing', () => {
  const base = assemble().deck.slides.find(slide=>slide.kind==='closing');
  for (const variant of [0,1]) for (const parent of ['아버지','어머니']) {
    const descriptor = Object.freeze(art('people'));
    const head = {...base,title:parent+'께 드리는 감사 인사',art:descriptor,variant};
    const parts = state => layout({...head,...state},THEMES.plum).elements.filter(e=>e.group==='art');
    const early = parts({complete:false,items:[],notes:''});
    assert.ok(by(early,'silver-a'));
    assert.deepEqual(parts({complete:false,notes:'첫 인사'}),early);
    assert.deepEqual(parts({complete:true}),early);
    assert.deepEqual(descriptor,art('people'));
  }
});

function luminance(colour) {
  const values = colour.slice(1).match(/../g).map(hex => parseInt(hex,16)/255)
    .map(x => x<=.04045 ? x/12.92 : ((x+.055)/1.055)**2.4);
  return .2126*values[0]+.7152*values[1]+.0722*values[2];
}

test('Art | the topic stays large and contrasts with its own surface at closing size', () => {
  const surfaces = {
    emblem:['seal','mount'],people:['bubble','bubble'],desk:['glass','glass'],document:['paper','paper'],
    phone:['screen','message'],storefront:['window','panel'],board:['board','board'],path:['pin','pin'],
    balance:['pivot','face'],clock:['dial','dial'],stack:['spine-2','spine-2'],calendar:['page','page'],
    chart:['sheet','band'],target:['card','score'],coins:['stamp','face'],handshake:['word','agreement']
  };
  const frame = {x:0,y:0,w:320,h:300};
  for (const theme of Object.values(THEMES)) for (const p of Object.values(theme.tones)) {
    for (const picture of pictures) for (const v of [0,1]) {
      const id = picture.cast==='family' ? null : surfaces[picture.name][v];
      const parts = buildArt({...picture,extras:['users','key']},frame,p,v);
      const mark = by(parts,'subject');
      const surface = id ? by(parts,id).fill : p.bg;
      const ratio = (luminance(mark.stroke)+.05)/(luminance(surface)+.05);
      assert.ok(Math.max(ratio,1/ratio)>=4.5,picture.name+' '+id+' '+theme.id);
      assert.ok(mark.size>=69,picture.name+' '+v);
      assert.ok(mark.size>=1.6*by(parts,'extra-0').size && mark.size>=1.6*by(parts,'extra-1').size);
    }
  }
});

test('Art | a loose page carries text except when the subject is a writing tool or signature', () => {
  for (const icon of ['trash-2','list','file-text','chart-line','house','signature','pencil']) {
    const parts = buildArt({name:'document',icon,extras:['key','users']},square,palette,0);
    const signed = ['signature','pencil'].includes(icon);
    assert.equal(Boolean(by(parts,'signature')),signed);
    assert.equal(Boolean(by(parts,'lines')),!signed);
    if (signed) {
      assert.ok(!by(parts,'pencil'));
    } else {
      const lines = by(parts,'lines'), mark = by(parts,'subject');
      assert.ok(lines.y>mark.y+mark.h);
      assert.equal(lines.d.match(/M /g).length,3);
      assert.doesNotMatch(lines.d,/C/);
    }
  }
});

test('Art | the full shaft points to the bullseye and the second target carries no flag', () => {
  const parts = buildArt(art('target',['users','key']),square,palette,1);
  const shaft = by(parts,'shaft'), bull = by(parts,'bull'), score = by(parts,'score');
  assert.ok(!by(parts,'flag') && by(parts,'fletching') && by(parts,'vanes'));
  assert.ok(Math.hypot(shaft.x2-shaft.x1,shaft.y2-shaft.y1)>210);
  assert.ok(shaft.x+shaft.w<score.x);
  assert.ok(by(parts,'point').d.startsWith('M '+bull.cx+' '+bull.cy+' '));
  assert.ok(parts.indexOf(shaft)>parts.indexOf(bull));
});

test('Art | clasped palms, open finger creases, a thumbnail and distinct sleeves', () => {
  for (const v of [0,1]) {
    const parts = buildArt(art('handshake',['users','key']),square,palette,v);
    assert.equal(by(parts,'fingers').d.match(/Z/g).length,1);
    for (const part of ['joints','knuckles']) {
      assert.equal(by(parts,part).d.match(/C /g).length,3);
      assert.doesNotMatch(by(parts,part).d,/Z/);
    }
    assert.notEqual(by(parts,'palm-l').fill,by(parts,'thumb').fill);
    assert.ok(by(parts,'crease') && by(parts,'ribbing') && by(parts,'stud-r'));
    assert.notEqual(by(parts,'sleeve-l').fill,by(parts,'sleeve-r').fill);
    assert.notEqual(by(parts,'cuff-l').fill,by(parts,'cuff-r').fill);
    if (v) {
      assert.equal(by(parts,'agreement').fill,palette.decor);
      assert.ok(!by(parts,'signature') && !by(parts,'back'));
    }
  }
});

test('Art | badges clear the dial, the plant clears the laptop and messages stay visible', () => {
  for (const v of [0,1]) {
    const clock = buildArt(art('clock'),square,palette,v);
    const badge = by(clock,'dial'), face = by(clock,'face');
    assert.ok(Math.hypot(face.cx-badge.cx,face.cy-badge.cy)>face.radiusX+badge.w/2+5);
    const page = buildArt({name:'document',icon:'pencil'},square,palette,v);
    for (const part of ['pencil','lead','cap','tip','facet']) assert.ok(!by(page,part));
    assert.ok(by(page,'subject') && by(page,'signature') && by(page,'turn'));
    const regular = buildArt(art('document'),square,palette,v);
    assert.ok(by(regular,'pencil'));
    assert.ok(!by(regular,'tab') && !by(page,'tab'));
  }
  const monitor = buildArt(art('desk'),square,palette);
  assert.ok(!by(monitor,'cursor') && !by(monitor,'steam'));
  const desk = buildArt(art('desk'),square,palette,1);
  for (const id of ['leaves','pot','glaze','vein']) {
    const el = by(desk,id);
    assert.ok(el.x+el.w<by(desk,'monitor').x);
  }
  const phone = buildArt(art('phone'),square,palette,1);
  const dots = by(phone,'typing'), finger = by(phone,'finger');
  assert.ok(finger.y>dots.y+dots.h && finger.w<by(phone,'screen').w/2);
  assert.ok(by(phone,'reply').x>by(phone,'subject').x+by(phone,'subject').w);
  for (const id of ['play','track','played','knob']) assert.ok(!by(phone,id));
  const banner = buildArt(art('emblem'),square,palette,1);
  const cloth = by(banner,'cloth');
  assert.ok(by(banner,'laurel-l') && by(banner,'laurel-r'));
  assert.ok(banner.every(el=>el.y+el.h<=cloth.y+cloth.h));
  const scale = buildArt(art('balance'),square,palette,1);
  assert.ok(by(scale,'grips').fill);
  for (const id of ['lid-0','lid-1']) assert.equal(by(scale,id).type,'ellipse');
  const route = buildArt(art('path'),square,palette,0);
  assert.ok(by(route,'track').stroke===palette.accent && by(route,'track').strokeWidth>=24);
  assert.ok(by(route,'stop-0') && by(route,'stop-1'));
});
