import test from 'node:test';
import assert from 'node:assert/strict';
import { TONES } from '../../skills/ultra-ai-slide/lib/core/constants.mjs';
import { THEMES, getTheme } from '../../skills/ultra-ai-slide/lib/core/themes.mjs';
import { layout } from '../../skills/ultra-ai-slide/lib/core/layout.mjs';
import { validateScene } from '../../skills/ultra-ai-slide/lib/core/scene.mjs';
import { capHeight, fitText, measureText } from '../../skills/ultra-ai-slide/lib/core/measure.mjs';
import { buildArt } from '../../skills/ultra-ai-slide/lib/core/art.mjs';
import { assemble, footer, sample } from './fixtures.mjs';

const {deck} = assemble();
const theme = getTheme();
const by = (scene,id) => scene.elements.find(e=>e.id===id);
const text = e => e.lines.map(l=>l.runs.map(r=>r.text).join('')).join('\n');
const labels = (scene,key) => scene.elements.filter(e=>e.group.startsWith('item-') && e.id.endsWith('.'+key));
const render = (slide,complete=true) => layout(slide,theme,{footer,complete});

test('Design 1 and 8 — scale sparse items to fill the body and identify each speaker', () => {
  for (const n of [2,3]) {
    for (const [kind,field] of [['steps','desc'],['checklist','desc'],['flow','label'],['timeline','desc'],
      ['dialog','text'],['compare','point-0'],['closing','text'],['equation','label']]) {
      const scene = render(sample(kind,n,'short').slide);
      const fields = labels(scene,field);
      assert.ok(fields.length>=2,kind);
      assert.ok(fields.every(e=>e.size>=28),kind);
      assert.deepEqual(validateScene(scene),[]);
      const body = scene.elements.filter(e=>e.group.startsWith('item-'));
      const base = Math.max(...body.map(e=>e.y+e.h));
      assert.ok(base>=558,kind+' '+base);
      if (kind==='dialog') {
        assert.ok(labels(scene,'bubble').every(e=>e.h>=95));
        assert.ok(labels(scene,'avatar').every(e=>e.w>=60));
        assert.ok(labels(scene,'who').every(e=>e.size>=22));
        assert.notEqual(by(scene,'item-1.avatar').fill,by(scene,'item-2.avatar').fill);
      }
      if (kind==='flow') assert.ok(labels(scene,'node').every(e=>e.w>=214));
      if (kind==='timeline') assert.ok(labels(scene,'icon').every(e=>e.size>=68));
      if (kind==='compare') {
        const title = by(scene,'item-1.title');
        const first = by(scene,'item-1.point-0');
        assert.ok(first.y-title.y-title.h<135);
      }
    }
  }
});

test('Design 3 — mixed titles stay above their descriptions on one consistent type scale', () => {
  for (const kind of ['steps','checklist']) for (const variant of [0,1]) for (const n of [3,5]) {
    const {slide} = sample(kind,n,'short',variant);
    slide.title = '다음 분기부터 적용할 *업무 이관 절차*를 준비부터 점검까지 정리합니다';
    const titles = ['준비','권한을 확인합니다','기존 결재선과 거래처별 담당자를 확인하고 처리 일정을 공유합니다',
      '확인한 업무 내용을 직접 문서로 정리합니다','새 담당자와 면담합니다'];
    slide.items.forEach((item,i)=>{
      item.title=titles[i];
      item.desc='접수일과 담당자, 처리 기한을 함께 확인합니다';
    });
    const scene = render(slide);
    assert.deepEqual(validateScene(scene),[]);
    assert.deepEqual(scene.issues,[]);
    const titlesOnScreen=labels(scene,'title');
    const descriptions=labels(scene,'desc');
    assert.equal(titlesOnScreen.length,n);
    assert.equal(descriptions.length,n);
    assert.equal(new Set(titlesOnScreen.map(e=>e.size)).size,1);
    assert.equal(new Set(descriptions.map(e=>e.size)).size,1);
    titlesOnScreen.forEach((e,i)=>{
      assert.equal(e.x,descriptions[i].x);
      assert.ok(e.y+e.h<=descriptions[i].y+0.01);
      assert.ok(e.size>=descriptions[i].size);
    });
  }
});

test('Design 4 — the last streaming frame and completion use the same anchors', () => {
  function geometry(scene) {
    return scene.elements.filter(e=>e.type!=='text').map(({id,type,x,y,w,h})=>({id,type,x,y,w,h}));
  }
  for (const kind of ['steps','timeline','checklist','compare']) for (const variant of [0,1]) {
    for (const count of [2,3,4,5]) for (const mode of ['short','spaced','solid']) {
      const {slide}=sample(kind,count,mode,variant);
      const live=render(slide,false);
      const done=render(slide,true);
      assert.deepEqual(geometry(live),geometry(done),[kind,variant,count,mode].join(' '));
      assert.deepEqual(by(live,'head.title'),by(done,'head.title'));
      for (const item of done.elements.filter(e=>e.type==='text')) {
        const prev=by(live,item.id);
        assert.equal(prev.x,item.x);
        assert.equal(prev.w,item.w);
      }
    }
  }
});

test('Design 5 — try smaller sizes before breaking two- and three-word emphasis', () => {
  for (const phrase of ['세 가지','업무 이관 절차']) {
    const runs=['준비 ',phrase,' 확인'].map((part,i)=>({text:part,weight:800,fill:i===1?'#951100':'#111111'}));
    const maxWidth=measureText(phrase==='세 가지'?'준비 세 가':'준비 업무 이관',{size:40,weight:800});
    const result=fitText({runs,maxWidth,maxHeight:112,maxLines:2,size:40,minSize:20,lineHeight:1.2});
    assert.ok(!result.truncated);
    assert.ok(result.size<40,phrase);
    assert.ok(text(result).includes(phrase),text(result));
  }
  for (const [kind,title,phrase] of [
    ['checklist','떠나기 전 *세 가지*는 확인합니다','세 가지'],
    ['steps','다음 분기부터 적용할 *업무 이관 절차*를 준비부터 점검까지 정리합니다','업무 이관 절차']
  ]) {
    const scene=render({...deck.slides.find(s=>s.kind===kind),title,variant:1});
    assert.ok(text(by(scene,'head.title')).includes(phrase));
  }
});

function light(color) {
  return color.slice(1).match(/../g).map(c=>parseInt(c,16)/255)
    .map(v=>v<=0.04045 ? v/12.92 : ((v+0.055)/1.055)**2.4)
    .reduce((sum,v,i)=>sum+v*[0.2126,0.7152,0.0722][i],0.05);
}

test('Design 2 — clipped background paths keep every foreground readable', () => {
  for (const t of Object.values(THEMES)) for (const tone of TONES) for (const s of deck.slides) {
    const p=t.tones[tone];
    const scene=layout({...s,tone},t,{complete:true});
    const paths=scene.elements.filter(e=>e.group==='bg');
    assert.ok(paths.length>=1 && paths.length<=2);
    assert.ok(paths.some(e=>e.fill!==p.bg));
    for (const shape of paths) {
      assert.equal(shape.type,'path');
      assert.equal(shape.step,0);
      assert.match(shape.d,/ Z$/);
      for (const fg of [p.ink,p.muted,p.accent]) {
        const ratio=light(fg)/light(shape.fill);
        assert.ok(Math.max(ratio,1/ratio)>=(fg===p.accent ? 3 : 4.5),t.id+' '+tone);
      }
    }
  }
});

test('Design 6 and 7 — closing actions, large cover and clear illustration details', () => {
  const scene=render(deck.slides.at(-1));
  assert.ok(by(scene,'art.turn'));
  assert.ok(by(scene,'art.tip'));
  for (const e of labels(scene,'text')) {
    assert.equal(by(scene,e.container).fill,theme.tones.accent.accent);
    assert.equal(by(scene,e.group+'.next').arrow,'end');
  }
  const picture=render({...deck.slides[0],variant:0}).elements.filter(e=>e.group==='art');
  const left=Math.min(...picture.map(e=>e.x)), right=Math.max(...picture.map(e=>e.x+e.w));
  assert.ok(right-left>400 && left>=76 && right<=1204);
  const box={x:0,y:0,w:400,h:400};
  for (const name of ['emblem','stack']) {
    const elements=buildArt({name,icon:'clipboard-list',extras:['key','folder']},box,theme.tones.dark);
    const art={elements};
    for (const i of [0,1]) {
      const e=by(art,'art.extra-'+i);
      if (name==='stack') {
        const spine=by(art,'art.spine-'+i);
        assert.ok(e.y>=spine.y+10 && e.y+e.h<=spine.y+spine.h-10);
      } else {
        const mount=by(art,'art.mount');
        const nearestX=Math.max(e.x,Math.min(mount.cx,e.x+e.w));
        const nearestY=Math.max(e.y,Math.min(mount.cy,e.y+e.h));
        assert.ok(Math.hypot(nearestX-mount.cx,nearestY-mount.cy)>mount.radiusX+3);
      }
    }
  }
});

test('Finishing 1 — dark cuts preserve the hue of the paper across all seven themes', () => {
  const rgb = hex => hex.slice(1).match(/../g).map(v=>parseInt(v,16));
  for (const t of Object.values(THEMES)) {
    const scene=layout({...deck.slides[0],tone:'dark'},t,{complete:true});
    const base=rgb(scene.bg);
    for (const part of scene.elements.filter(e=>e.group==='bg')) {
      const shade=rgb(part.fill);
      const factor=Math.max(...shade)/Math.max(...base);
      assert.ok(factor>1.1,t.id);
      assert.ok(base.every((v,i)=>Math.abs(v*factor-shade[i])<1.01),t.id);
    }
  }
});

test('Finishing 2 — titles and details breathe, item symbols stay near them, index tiles clear both rules', () => {
  for (const kind of ['steps','checklist']) for (const variant of [0,1]) {
    const slide=deck.slides.find(s=>s.kind===kind);
    const scene=render({...slide,variant});
    for (const title of labels(scene,'title')) {
      const get=key=>by(scene,title.group+'.'+key);
      const icon=get('icon'),desc=get('desc');
      const number=get('number');
      const adjacent=number ?? icon;
      const gap=title.x-adjacent.x-adjacent.w;
      assert.ok(gap>=14 && gap<=31);
      if (number) assert.ok(icon.x+icon.w<number.x && number.x-icon.x-icon.w<24);
      assert.ok(title.size>=40 && desc.size>=32);
      assert.ok(desc.y-title.y-title.h>=12);
      const tile=get('index');
      if (tile) {
        const current=get('rule');
        const next=by(scene,'item-'+(title.step+2)+'.rule');
        assert.ok(tile.y-current.y-current.h>=12);
        if (next) assert.ok(next.y-tile.y-tile.h>=12);
      }
    }
    const wide=sample(kind,5,'latin',variant).slide;
    const result=render({...wide,title:'점검 순서',sub:'업무를 확인합니다'});
    assert.deepEqual(result.issues,[]);
    assert.deepEqual(validateScene(result),[]);
  }
});

test('Finishing 3 — comparison card content stays within one 24-unit safe area', () => {
  for (const variant of [0,1]) for (const n of [1,2,3,4]) for (const mode of ['short','spaced','latin']) {
    const {slide}=sample('compare',n,mode,variant);
    // Two lines of both headline and subtitle leave the least space.
    slide.title='가'.repeat(17)+' '+'나'.repeat(17);
    slide.sub='가'.repeat(28)+' '+'나'.repeat(28);
    const scene=render(slide);
    assert.deepEqual(validateScene(scene),[]);
    assert.deepEqual(scene.issues,[]);
    for (const panel of labels(scene,'panel')) {
      for (const e of scene.elements.filter(e=>e.container===panel.id || e.group===panel.group && e.type==='line')) {
        const inset=Math.min(e.x-panel.x,e.y-panel.y,panel.x+panel.w-e.x-e.w,panel.y+panel.h-e.y-e.h);
        assert.ok(inset>=24,e.id+' '+inset);
      }
    }
  }
});

test('Finishing 4 and 5 — two distinct small faces and centred opening illustrations', () => {
  const dialog=deck.slides.find(s=>s.kind==='dialog');
  const scene=render({...dialog,plannedItems:5,title:'질문을 나누어 봅니다\n차례로 답을 듣습니다'});
  assert.ok(by(scene,'item-1.lens-1'));
  assert.ok(by(scene,'item-2.bun'));
  for (const avatar of labels(scene,'avatar')) {
    const face=by(scene,avatar.group+'.face');
    assert.ok(avatar.w>=40 && avatar.w<=45);
    assert.ok(face.type==='ellipse' && face.y>avatar.y && face.w>avatar.w*0.44);
    assert.ok(by(scene,avatar.group+'.smile'));
  }
  for (const variant of [0,1]) {
    const widths=deck.slides.slice(0,2).map(s=>{
      const frame=render({...s,variant});
      const art=frame.elements.filter(e=>e.group==='art');
      const title=by(frame,'head.title'),sub=by(frame,'head.sub');
      if (s.kind==='cover') {
        assert.equal(title.lines.length,2);
        assert.ok(title.size>=104);
      }
      const bounds=axis=>Math.max(...art.map(e=>e[axis]+e[axis==='y'?'h':'w']));
      const top=Math.min(...art.map(e=>e.y));
      assert.ok(Math.abs((top+bounds('y'))-(title.y+sub.y+sub.h))<1);
      return bounds('x')-Math.min(...art.map(e=>e.x));
    });
    assert.ok(Math.abs(widths[0]-widths[1])<60);
  }
});

test('Finishing 6 and 7 — group each value with its label and keep short timelines level', () => {
  for (const variant of [0,1]) {
    const scene=render({...deck.slides.find(s=>s.kind==='equation'),variant});
    for (const number of labels(scene,'value')) {
      const caption=by(scene,number.group+'.label');
      const distance=caption.y-number.y-number.h;
      assert.ok(distance>=10 && distance<=21);
      assert.ok(caption.size>=32);
    }
  }
  for (const n of [2,3,4]) {
    const {slide}=sample('timeline',n,'short');
    const frame=render(slide);
    assert.equal(new Set(labels(frame,'label').map(e=>e.y)).size,1);
    for (const label of labels(frame,'label')) {
      const node=by(frame,label.group+'.mark');
      assert.ok(label.y>node.y+node.h+18);
    }
    for (const mode of ['short','spaced','latin']) {
      const more={...sample('timeline',5,mode).slide,plannedItems:n};
      for (const complete of [false,true]) {
        const extra=render(more,complete);
        assert.deepEqual(validateScene(extra),[]);
        assert.deepEqual(extra.issues,[]);
        assert.equal(new Set(labels(extra,'mark').map(e=>e.cy)).size,1);
      }
    }
  }
});

test('Finishing 3 — a long new comparison point cannot resize an earlier point while streaming', () => {
  for (const variant of [0,1]) {
    const {slide}=sample('compare',3,'short',variant);
    const items=slide.items.slice(0,2);
    const first=render({...slide,items},false);
    const next=render({...slide,items:[...items,{...items[1],text:'W'.repeat(22)}]},false);
    for (const e of first.elements) assert.deepEqual(by(next,e.id),e);
    assert.deepEqual(validateScene(next),[]);
    assert.deepEqual(next.issues,[]);
  }
});

// Independent of line box height. A centred pair of equal-height slots
// does not imply a centred text block, especially with a two-line detail.
function optical(scene,els,cy,half) {
  const top = Math.min(...els.map(e=>e.lines[0].y-capHeight(e.size)));
  const base = Math.max(...els.map(e=>e.lines.at(-1).y));
  const offset = (top+base)/2-cy;
  const label = scene.kind+' '+els[0].id+' offset '+offset;
  assert.ok(Math.abs(offset)<=2,label);
  if (half!==undefined) assert.ok(Math.min(top-cy,cy-base)+half>=10,label+' inset');
}

test('Optical centres — rows keep ten units clear and retain their text frames through completion', () => {
  for (const kind of ['steps','checklist']) for (const variant of [0,1]) for (const n of [2,3,4,5]) {
    for (const mode of ['one','two','mixed','title']) {
      const {slide}=sample(kind,n,'short',variant);
      const lines = slide.items.map((item,i)=>{
        const count = mode==='title' ? 0 : mode==='two' || (mode==='mixed' && i%2) ? 2 : 1;
        item.desc = ['','일정을 공유합니다','일정을 공유합니다\n수신 여부를 확인합니다'][count];
        return count;
      });
      const live=render(slide,false), done=render(slide);
      for (const scene of [live,done]) {
        assert.deepEqual(validateScene(scene),[]);
        assert.deepEqual(scene.issues,[]);
        labels(scene,'title').forEach((title,i)=>{
          const get=key=>by(scene,title.group+'.'+key);
          const icon=get('icon'), card=get('row')??get('back'), detail=get('desc');
          const cy=icon.y+icon.h/2;
          const half=card ? card.h/2 : cy-get('rule').y-get('rule').h;
          assert.equal(detail?.lines.length??0,lines[i]);
          const block=detail ? [title,detail] : [title];
          if (kind==='steps' && !card) {
            // Use the visible edges, including the space between strokes.
            const upper=get('rule').y+get('rule').h;
            const next='item-'+(i+2)+'.';
            const lower=by(scene,next+'rule')?.y ?? by(scene,next+'back')?.y ?? 666;
            optical(scene,block,cy);
            optical(scene,block,(upper+lower)/2,(lower-upper)/2);
            if (by(scene,next+'rule')) {
              const cap=title.lines[0].y-capHeight(title.size);
              const base=block.at(-1).lines.at(-1).y;
              assert.ok(Math.abs((upper+lower-cap-base)/2)<0.05);
            }
          } else optical(scene,block,cy,half);
          if (card) optical(scene,block,card.y+card.h/2,card.h/2);
          if (get('box')) optical(scene,block,get('box').cy??get('box').y+get('box').h/2);
          if (get('number')) optical(scene,[get('number')],cy);
          for (const e of block) {
            const old = by(live,e.id);
            assert.deepEqual([e.x,e.y,e.w,e.h,text(e)],[old.x,old.y,old.w,old.h,text(old)]);
          }
        });
      }
    }
  }
});

test('Optical centres — comparison points, equation tiles, chips and speech bubbles', () => {
  for (const variant of [0,1]) for (const [kind,max] of [['compare',4],['equation',4],['closing',3],['dialog',5]]) {
    for (let n=1;n<=max;n++) for (const mode of ['short','spaced','solid']) {
      const {slide}=sample(kind,n,mode,variant);
      for (const complete of [false,true]) {
        const scene=render(slide,complete);
        assert.deepEqual(validateScene(scene),[]);
        for (const el of scene.elements.filter(e=>e.type==='rect' && /\.(bubble|card|panel|tile)$/.test(e.id))) {
          const fields=scene.elements.filter(e=>e.type==='text' && e.container===el.id);
          const cy=el.y+el.h/2;
          if (kind==='compare') {
            const points=fields.filter(e=>e.id.includes('.point-'));
            for (const point of points) {
              const mark=by(scene,point.id.replace('.point-','.mark-'));
              optical(scene,[point],mark.y+mark.h/2);
            }
            const title=fields.find(e=>e.id.endsWith('.title'));
            if (title && title.w>el.w/2) optical(scene,fields,cy,el.h/2);
            else {
              optical(scene,points,cy,el.h/2);
              if (title) optical(scene,[title],cy,el.h/2);
            }
          } else optical(scene,fields,cy,el.h/2);
        }
      }
    }
  }
});

test('Round caps and arrowheads leave two to four units of paper at both rims', () => {
  for (const kind of ['timeline','flow']) for (const variant of [0,1]) for (const n of [2,3,4,5]) {
    for (const mode of ['short','spaced','solid']) for (const complete of [false,true]) {
      const {slide}=sample(kind,n,mode,variant);
      const scene=render(slide,complete);
      const marks=labels(scene,kind==='flow'?'node':'mark');
      const links=labels(scene,'link');
      assert.equal(links.length,n-1);
      for (const [i,link] of links.entries()) {
        assert.equal(link.arrow,kind==='flow'?'end':'none');
        const a=marks[i], b=marks[i+1];
        const across=link.y1===link.y2;
        assert.ok(across ? link.x2>link.x1 : link.y2>link.y1);
        const gaps=across ? [link.x-a.x-a.w,b.x-link.x-link.w] : [link.y-a.y-a.h,b.y-link.y-link.h];
        assert.ok(gaps.every(gap=>gap>=2 && gap<=4),[kind,n,variant,i,gaps].join(' '));
      }
    }
  }
});

test('G8 — keep a dependent noun with its modifier and avoid a stranded short verb in a headline', () => {
  for (const [kind,title] of [
    ['closing','퇴근 전 배운 것과 *남은 질문*을 적어 둡니다'],
    ['cover','첫날은 *일할 준비*부터 합니다']
  ]) for (const variant of [0,1]) for (const marked of [false,true]) {
    const {slide}=sample(kind,kind==='closing'?3:0,'short',variant);
    slide.title=marked ? title : title.replaceAll('*','');
    const scene=render(slide);
    const heading=by(scene,'head.title');
    const visible=text(heading);
    assert.deepEqual(validateScene(scene),[]);
    assert.deepEqual(scene.issues,[]);
    assert.equal(visible.replaceAll('\n',' '),title.replaceAll('*',''));
    assert.doesNotMatch(visible,/\n(?:것과|합니다$)/u);
    if (marked) assert.ok(visible.includes(kind==='closing'?'남은 질문':'일할 준비'));
  }
});
