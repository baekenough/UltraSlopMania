import { readFile } from 'node:fs/promises';
import { APP_ID, APP_NAME, STAGE_W, STAGE_H } from '../core/constants.mjs';
import { renderSceneSvg } from '../core/render.mjs';
import { escapeXml } from '../core/text.mjs';
import { licenceBlock, verifyDeckHtml } from './verify-html.mjs';

const policy = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; img-src data:; base-uri 'none'; form-action 'none'";

function encodeData(data) {
  return JSON.stringify(data).replace(/[<>&\u2028\u2029]/g,
    ch => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'));
}

/* Derive entrance cues from the rendered groups, independently of the click count. */
function slideInfo({ title, notes, steps, kind, elements }) {
  const slide = { title, notes, steps, kind };
  if (kind === 'equation') {
    slide.resultGroup = elements.findLast(el => el.group.startsWith('item-'))?.group;
  }
  const picture = elements.filter(el => el.group === 'art');
  if (picture.some(el => el.anim !== 'draw')) {
    const left = Math.min(...picture.map(el => el.x));
    const right = Math.max(...picture.map(el => el.x + el.w));
    const offset = (left + right - STAGE_W) / 2;
    slide.artSide = Math.abs(offset) < 80 ? 'center' : offset < 0 ? 'left' : 'right';
  }
  return slide;
}

const controls = `
<nav id="controls" aria-label="발표 도구" hidden>
  <button data-action="prev" aria-label="이전">←</button>
  <button data-action="next" aria-label="다음">→</button>
  <button data-action="overview">목차</button>
  <button data-action="presenter">발표자 보기</button>
  <button data-action="full">전체 화면</button>
  <button data-action="help" aria-label="도움말">?</button>
</nav>
<div id="counter" hidden></div>
<div id="progress" hidden></div>
<div id="black" hidden></div>
<aside id="presenter" aria-label="발표자 보기" hidden>
  <header>
    <div class="connection"><strong id="connection" role="status"></strong><span id="position"></span></div>
    <p id="full-hint" role="status" hidden>이 창을 발표자 화면으로 옮기십시오<br>발표 창을 클릭한 뒤 F를 누르십시오</p>
    <div class="clock">현재 시각 <time id="clock"></time></div>
    <div class="timer">발표 시간 <time id="timer"></time>
      <button data-action="timer-toggle" id="toggle">시작</button>
      <button data-action="timer-reset">초기화</button>
    </div>
  </header>
  <div class="previews">
    <section><h2 id="now-label">현재 화면</h2><div class="preview" id="now"></div></section>
    <section><h2 id="next-label">다음 화면</h2><div class="preview" id="next"></div></section>
  </div>
  <section class="notes">
    <div class="note-tools">
      <h2>발표자 노트</h2>
      <button data-action="smaller" aria-label="글자 줄이기">가 −</button>
      <button data-action="larger" aria-label="글자 키우기">가 +</button>
      <span id="scroll-hint" hidden>[ 위로 · ] 아래로</span>
      <button data-action="overview">목차</button>
      <button data-action="black" id="shade">화면 가리기</button>
      <button data-action="prev">← 이전</button>
      <button data-action="next" class="primary">다음 →</button>
    </div>
    <div id="notes" tabindex="0"></div>
  </section>
</aside>
<section id="overview" class="layer" role="dialog" aria-modal="true" aria-label="목차" hidden>
  <header><h1>목차</h1><button data-action="close">닫기 (Esc)</button></header>
  <div id="grid"></div>
</section>
<section id="help" class="layer" role="dialog" aria-modal="true" aria-label="발표 도움말" hidden>
  <div class="guide">
    <header><h1>발표 도움말</h1><button data-action="close">닫기 (Esc)</button></header>
    <dl>
      <dt>→ ↓ Space Enter PageDown</dt><dd>다음 단계</dd>
      <dt>← ↑ Shift + Space PageUp Backspace</dt><dd>이전 단계</dd>
      <dt>Shift + ← / →</dt><dd>이전 장 / 다음 장</dd>
      <dt>Home / End</dt><dd>첫 장 / 마지막 장</dd>
      <dt>숫자 + Enter</dt><dd>해당 장으로 이동</dd>
      <dt>O 또는 G</dt><dd>목차에서 방향키나 리모컨으로 장을 고른 뒤 Enter</dd>
      <dt>B 또는 마침표(.)</dt><dd>화면 가리기 / 복원</dd>
      <dt>P 다음 F</dt><dd>발표자 창을 연 뒤 발표 창을 클릭하고 전체 화면 시작</dd>
      <dt>F / F5</dt><dd>전체 화면 전환 / 전체 화면 시작</dd>
      <dt>[ 또는 ]</dt><dd>발표자 노트를 위로 또는 아래로 스크롤</dd>
      <dt>? 또는 H / Esc</dt><dd>도움말 / 닫기</dd>
    </dl>
    <p>마우스로 클릭하면 다음 단계로 이동합니다<br>터치 화면에서는 왼쪽 3분의 1을 누르면 이전 단계로, 나머지를 누르면 다음 단계로 이동합니다<br>화면 아래쪽 가장자리를 누르면 발표 도구가 열립니다</p>
  </div>
</section>
<output id="digits" hidden></output>
<div id="notice" role="status" hidden></div>`;

/** @param {import('../core/types.mjs').DeckScene} deck
 * @param {{clickSteps?:boolean, transition?:'fade'|'push'|'none', fontBytes?:Uint8Array}} [options]
 * @returns {Promise<string>} */
export async function buildDeckHtml(deck, options = {}) {
  if (!deck.scenes.length) throw new Error('표시할 슬라이드가 없습니다.');
  const [css, script, bytes] = await Promise.all([
    readFile(new URL('player.css', import.meta.url), 'utf8'),
    readFile(new URL('player.client.js', import.meta.url), 'utf8'),
    options.fontBytes ?? readFile(new URL('../../vendor/pretendard/PretendardVariable.woff2', import.meta.url)),
  ]);
  const data = {
    app: APP_ID, clickSteps: options.clickSteps ?? true, transition: options.transition ?? 'fade',
    slides: deck.scenes.map(slideInfo),
  };
  const pages = deck.scenes.map((scene, i) =>
    `<article class="page" aria-label="${i + 1}장">${renderSceneSvg(scene)}</article>`).join('\n');
  const html = `<!doctype html>
<html lang="${escapeXml(deck.lang || 'ko')}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<title>${escapeXml(deck.title)} · ${APP_NAME}</title>
<style>
@font-face{font-family:"Pretendard Variable";font-weight:45 920;font-display:block;src:url(data:font/woff2;base64,${Buffer.from(bytes).toString('base64')}) format("woff2")}
:root{--ratio:${STAGE_W}/${STAGE_H}}
${css}
</style>
${licenceBlock()}
</head>
<body>
<main id="stage">
${pages}
</main>
${controls}
<script type="application/json" id="uas-deck">${encodeData(data)}</script>
<script>
${script}
</script>
</body>
</html>`;
  const check = verifyDeckHtml(html);
  if (!check.ok) throw new Error(check.problems.join(' '));
  return html;
}
