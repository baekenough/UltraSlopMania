import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { ART_NAMES } from '../../skills/ultra-ai-slide/lib/core/art.mjs';
import { KIND_INFO } from '../../skills/ultra-ai-slide/lib/core/constants.mjs';
import { layout, layoutDeck } from '../../skills/ultra-ai-slide/lib/core/layout.mjs';
import { renderSceneSvg } from '../../skills/ultra-ai-slide/lib/core/render.mjs';
import { escapeXml } from '../../skills/ultra-ai-slide/lib/core/text.mjs';
import { THEMES } from '../../skills/ultra-ai-slide/lib/core/themes.mjs';
import { assemble } from './fixtures.mjs';
import { parseDeckText } from '../../skills/ultra-ai-slide/lib/core/spec.mjs';
import { validateScene } from '../../skills/ultra-ai-slide/lib/core/scene.mjs';

const font = new URL('../../skills/ultra-ai-slide/vendor/pretendard/PretendardVariable.woff2',import.meta.url);
const dir = mkdtempSync(join(tmpdir(),'ultra-slide-scene-'));
if (process.argv.length>2) {
  // Append #1, #2, ... to see a single slide at 1280 by 720. Each page
  // includes the local font so the captured geometry is independent of CORS.
  const face = readFileSync(font).toString('base64');
  const index = ['<!doctype html><html lang="ko"><meta charset="utf-8"><title>슬라이드 검토</title>',
    '<style>body{font:18px system-ui;margin:3em}a{padding:.4em}li{margin:1em}</style><body><h1>슬라이드 검토</h1><ul>'];
  for (const file of process.argv.slice(2)) {
    const {deck:source,skipped}=parseDeckText(readFileSync(file,'utf8'));
    const {scenes}=layoutDeck(source);
    const name=basename(file,'.ndjson');
    const href=encodeURIComponent(name)+'.html';
    if (!scenes.length || skipped.length) throw new Error(name+' 입력을 확인하십시오');
    const page=['<!doctype html><html lang="ko"><meta charset="utf-8"><title>'+escapeXml(name)+'</title><style>',
      '@font-face{font-family:"Pretendard Variable";font-weight:100 900;src:url(data:font/woff2;base64,'+face+') format("woff2")}',
      'body{margin:0;padding:12px;background:#808080;display:grid;grid-template-columns:repeat(4,640px);gap:12px}',
      'svg{display:block;width:640px;height:360px}svg text{font-kerning:none;font-feature-settings:"kern" 0,"liga" 0,"clig" 0,"calt" 0;font-synthesis:none}',
      'a{display:block}body:has(a:target){display:block;padding:0}body:has(a:target) a:not(:target){display:none}a:target svg{width:1280px;height:720px}',
      'body:has(#grey:target){grid-template-columns:repeat(5,250px)}#grey:target~a svg{width:250px;height:141px;filter:grayscale(1)}',
      '@media print{body{display:block;padding:0}svg{break-after:page}}',
      '</style><body><span id="grey" hidden></span>'];
    index.push('<li><a href="'+href+'">'+escapeXml(name)+'</a><a href="'+href+'#grey">회색조</a>');
    for (const scene of scenes) {
      const errors=validateScene(scene);
      if (errors.length) throw new Error(name+' '+scene.n+' '+errors.join(', '));
      const n=scene.n;
      index.push('<a href="'+href+'#'+n+'">'+n+'</a>');
      page.push('<a id="'+n+'" href="#'+n+'">'+renderSceneSvg(scene)+'</a>');
    }
    index.push('</li>');
    writeFileSync(join(dir,name+'.html'),page.join('\n')+'</body></html>');
  }
  const file=join(dir,'index.html');
  writeFileSync(file,index.join('\n')+'</ul></body></html>');
  console.log(file);
} else {
  const { deck } = assemble();
  const sheet = [`<!doctype html><html lang="ko"><meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>UltraAISlide 배치 검토</title>
  <style>
  @font-face{font-family:"Pretendard Variable";font-weight:100 900;src:url("${font.href}") format("woff2"),local("Pretendard Variable")}
  body{background:#191b1c;color:#f6f4ec;margin:3vw;font:16px "Pretendard Variable",sans-serif}
  h2{margin:32px 0 12px} section{display:grid;gap:1vw;grid-template-columns:repeat(5,1fr)}
  .uas-slide{display:block;width:100%;aspect-ratio:16/9}
  .uas-slide text{font-kerning:none;font-feature-settings:"kern" 0,"liga" 0,"clig" 0,"calt" 0;font-synthesis:none}
  input:checked~section{grid-template-columns:minmax(0,1280px)}
  @media(max-width:980px){section{grid-template-columns:repeat(2,1fr)}}
  </style><body><h1>UltraAISlide 배치 검토</h1>
  <input id="zoom" type="checkbox"><label for="zoom">한 장씩 크게 봅니다</label>`];
  function section(title,theme,slides,maxStep=Infinity) {
    sheet.push('<h2>'+escapeXml(title)+'</h2><section>');
    for (const slide of slides) {
      const scene = layout(slide,theme,{footer:deck.footer,complete:true});
      const label=KIND_INFO[slide.kind].label+' · '+scene.title+' · 클릭 '+scene.steps+'회';
      sheet.push('<div title="'+escapeXml(label)+'">'+renderSceneSvg(scene,{maxStep})+'</div>');
    }
    sheet.push('</section>');
  }
  for (const theme of Object.values(THEMES)) for (const variant of [0,1]) {
    section(theme.label+' · 배치 '+(variant+1),theme,deck.slides.map(s=>({...s,variant})));
  }
  for (const variant of [0,1]) {
    section('첫 화면 · 클릭 전 · 배치 '+(variant+1),THEMES.harbor,deck.slides.map(s=>({...s,variant})),0);
  }
  section('표지 배치 세 가지',THEMES.harbor,[0,1,2].map(variant=>({...deck.slides[0],variant})));
  section('삽화',THEMES.harbor,ART_NAMES.map((name,i)=>({
    ...deck.slides[0],n:i+1,tone:['dark','tint','accent','light'][i%4],
    art:{name,icon:'clipboard-check',extras:['folder','key']}
  })));
  sheet.push('</body></html>');
  const path = join(dir,'contact.html');
  writeFileSync(path,sheet.join('\n'));
  console.log(path);
}
