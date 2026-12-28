import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ART_NAMES } from '../../skills/ultra-ai-slide/lib/core/art.mjs';
import { KIND_INFO } from '../../skills/ultra-ai-slide/lib/core/constants.mjs';
import { layout } from '../../skills/ultra-ai-slide/lib/core/layout.mjs';
import { renderSceneSvg } from '../../skills/ultra-ai-slide/lib/core/render.mjs';
import { escapeXml } from '../../skills/ultra-ai-slide/lib/core/text.mjs';
import { THEMES } from '../../skills/ultra-ai-slide/lib/core/themes.mjs';
import { assemble } from './fixtures.mjs';

const { deck } = assemble();
const font = new URL('../../skills/ultra-ai-slide/vendor/pretendard/PretendardVariable.woff2',import.meta.url);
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
section('삽화',THEMES.harbor,ART_NAMES.map((name,i)=>({
  ...deck.slides[0],n:i+1,tone:['dark','tint','accent','light'][i%4],
  art:{name,icon:'clipboard-check',extras:['folder','key']}
})));
sheet.push('</body></html>');
const path = join(mkdtempSync(join(tmpdir(),'ultra-slide-scene-')),'contact.html');
writeFileSync(path,sheet.join('\n'));
console.log(path);
