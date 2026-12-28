// A small hand-made deck that follows the contract, plus named defects. Independent of the product's code.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SKILL } from '../lib/common.mjs';

const font = readFileSync(join(SKILL, 'vendor/pretendard/PretendardVariable.woff2')).toString('base64');
// Contract S5: the first item is there on entry, so five items make four steps.
const STEPS = [0, 4, 4, 3, 4, 0];
const TITLES = [['책상 위 화분은', '물보다 빛이 먼저입니다'], ['창가에서 두 걸음', '떨어진 자리가 좋습니다'], ['물은 흙이 마른 뒤에', '한 번에 줍니다'],
  ['잎이 처지면', '흙부터 만져 봅니다'], ['분갈이는 봄에', '한 번이면 됩니다'], ['오늘은 화분을', '창가로 옮겨 보십시오']];
const WORDS = ['빛이 드는 곳', '마른 흙', '넉넉한 화분', '물 빠지는 구멍', '봄날 오전'];
const NOTES = '잎이 넓은 화분은 빛이 모자라면 줄기만 길어집니다\n창가에서 두 걸음 떨어진 곳에 두고 사흘 동안 잎의 방향을 살펴본 다음 자리를 정하면 옮기는 횟수를 줄일 수 있습니다';
// Every dot that may stay, on slides and in notes.
const DOT_TITLE = ['화분 vs. 텃밭', '3.5배 차이 납니다'];
const DOT_WORDS = ['2024. 5. 1.', 'v2.0.1', '1. 물 주기', 'plan.pdf', '잠시 뒤...'];
const DOT_NOTES = ['1. 자료는 https://example.com/a.html 에 있습니다', '가. 기한은 2024. 5. 1.', 'e.g. 창가, 베란다', 'U.S. 기준으로 0.5배입니다', '정말 괜찮습니까?', '그럼요!', '잠시 기다리면…'].join('\n');
export const makeSpec = (d = '') => {
  const dots = d === 'good-dots', end = d === 'period-in-spec' ? '.' : '';
  const rows = [{ t: 'deck', title: '화분 돌보기' }];
  TITLES.forEach((t, i) => rows.push({ t: 'slide', n: i + 1, title: d === 'edited-title-old' && i === 1 ? '예전 제목입니다' : (dots && i === 1 ? DOT_TITLE : t).join(' '), ...(d === 'edited-brief-old' && i === 1 ? { brief: '9,900원' } : {}) },
    { t: 'head', title: (dots && i === 1 ? DOT_TITLE : t).join(' ') }, { t: 'x', text: (dots ? DOT_WORDS : WORDS)[i] ?? '' }, { t: 'notes', text: (dots ? DOT_NOTES : NOTES) + (i === 2 ? end : '') }));
  return rows.map(r => JSON.stringify(r)).join('\n');
};
export const SPEC = makeSpec();

/** defect name -> gate that must fail */
export const DEFECTS = {
  'external-image': 'G1', 'external-blocked-by-csp': 'G1', 'late-fetch': 'G1',
  'off-stage': 'G2', 'outside-card': 'G2', 'text-on-text': 'G2', 'covered': 'G2', 'icon-on-text': 'G2', 'clipped-interface': 'G2',
  'console-error': 'G3', 'unhandled-rejection': 'G3',
  'grey-on-white': 'G4', 'grey-on-gradient': 'G4', 'text-15px': 'G4', 'body-18px': 'G4', 'weak-icon': 'G4',
  'drops-fast-keys': 'G5', 'wraps': 'G5', 'no-pageup': 'G5', 'step-not-drawn': 'G5', 'held-key-moves': 'G5', 'black-is-grey': 'G5', 'hash-ignored': 'G5', 'overview-jump-wrong': 'G5',
  'presenter-ignores-jumps': 'G6', 'presenter-slow': 'G6', 'reopen-at-start': 'G6', 'timer-resets': 'G6', 'silent-blocked-popup': 'G6',
  'f5-ignored': 'G5', 'f5-toggles': 'G5', 'f5-reloads': 'G5',
  'timer-starts-early': 'G6', 'return-click-moves': 'G6', 'every-click-after-p-lost': 'G6', 'foreign-message-obeyed': 'G6', 'black-not-shared': 'G6', 'presenter-f5-fullscreen': 'G6', 'p-leaves-fullscreen': 'G6',
  'reload-disconnects': 'G6', 'reload-resets-timer': 'G6', 'reload-counts-long-gap': 'G6', 'reload-ignores-first-command': 'G6',
  'webkit-wider': 'G7', 'css-shadow-lost-in-webkit': 'G7', 'system-font': 'G7', 'webkit-shape-moved': 'G7',
  'break-in-word': 'G8', 'one-syllable': 'G8', 'number-unit': 'G8', 'comma-first': 'G8', 'notes-break-all': 'G8', 'period-on-slide': 'G8', 'period-in-notes': 'G8', 'period-in-spec': 'G8', 'notes-on-one-line': 'G8', 'notes-run-together': 'G8', 'notes-question-inline': 'G8', 'note-breaks-dropped': 'G8', 'middle-dot-on-slide': 'G8', 'middle-dot-in-notes': 'G8', 'edited-title-old': 'G8', 'edited-brief-old': 'G8',
  'print-one-page': 'G10', 'print-hides-steps': 'G10', 'print-shows-controls': 'G10', 'print-loses-background': 'G10',
};

export function makeDeck(d = '') {
  const txt = (lines, x, y, size, fill, extra = '') => lines.map((l, i) =>
    `<text xml:space="preserve" x="${x}" y="${y + i * size * 1.25}" font-family="${extra === 'serif' ? 'AppleMyungjo, serif' : 'Pretendard Variable, sans-serif'}" font-size="${size}" ${extra === 'serif' ? '' : extra}><tspan font-weight="700" fill="${fill}">${l}</tspan></text>`).join('');
  const el = (id, group, step, inner) => `<g class="uas-el" data-id="${id}" data-group="${group}" data-step="${step}" data-anim="rise" opacity="1">${inner}</g>`;
  const icon = (x, y, color) => `<path d="M 20 6 L 9 17 L 4 12" transform="translate(${x} ${y}) scale(2)" fill="none" stroke="${color}" stroke-width="2"/>`;
  const slides = STEPS.map((steps, i) => {
    const dark = i % 2 === 0, ink = dark ? '#FFFFFF' : '#12303B', hit = i === 1;
    let title = d === 'good-dots' && hit ? DOT_TITLE : TITLES[i];
    if (hit && d === 'period-on-slide') title = [TITLES[i][0], TITLES[i][1] + '.'];
    if (hit && d === 'middle-dot-on-slide') title = ['창가 · 베란다에서', TITLES[i][1]];
    if (hit && d === 'break-in-word') title = ['창가에서 두 걸', '음 떨어진 자리가 좋습니다'];
    if (hit && d === 'one-syllable') title = ['창가에서 두 걸음 떨어진 자리가 더', '참'];
    if (hit && d === 'number-unit') title = ['물은 창가에서 3', '일마다 줍니다'];
    if (hit && d === 'comma-first') title = ['창가에서 두 걸음', ', 떨어진 자리가 좋습니다'];
    let out = el('head.title', 'head', 0, txt(title, hit && d === 'off-stage' ? 900 : 76, 150, 56, hit && d === 'grey-on-white' ? '#B9B9B9' : ink,
      hit && d === 'system-font' ? 'serif' : hit && d === 'webkit-wider' ? 'class="wide"' : ''));
    if (hit && d === 'grey-on-gradient') out = el('bg.band', 'bg', 0, '<rect x="60" y="60" width="560" height="200" fill="url(#fade)"/>') + out;
    if (hit && d === 'text-on-text') out += el('head.sub', 'head', 0, txt(['물 빠지는 구멍'], 200, 165, 28, ink));
    const words = d === 'good-dots' ? DOT_WORDS : WORDS;
    for (let k = 1; k <= (steps ? steps + 1 : 0); k++) {
      const x = 76 + (k - 1) * 226, w = 206, fs = hit && k === 2 && d === 'text-15px' ? 15 : hit && k === 2 && d === 'body-18px' ? 18 : 24;
      const moved = hit && k === 2;
      out += el(`item-${k}.card`, `item-${k}`, k - 1, `<rect class="${moved && d === 'webkit-shape-moved' ? 'shift' : moved && d === 'css-shadow-lost-in-webkit' ? 'shadow' : ''}" x="${x}" y="330" width="${w}" height="300" rx="14" fill="${dark ? '#1D4351' : '#FFFFFF'}"/>`);
      out += el(`item-${k}.icon`, `item-${k}`, k - 1, icon(x + 24, moved && d === 'icon-on-text' ? 502 : 360, moved && d === 'weak-icon' ? '#E9E4DC' : dark ? '#F2935C' : '#B0481B'));
      out += el(`item-${k}.text`, `item-${k}`, k - 1, txt([moved && d === 'outside-card' ? '물 빠지는 구멍이 있는 화분' : words[k - 1]], x + 20, 540, fs, ink));
      if (moved && d === 'covered') out += el(`item-${k}.ribbon`, `item-${k}`, k - 1, `<rect x="${x + 60}" y="505" width="90" height="50" fill="#F2935C"/>`);
    }
    return `<article class="page"><svg xmlns="http://www.w3.org/2000/svg" class="uas-slide" viewBox="0 0 1280 720"><rect width="1280" height="720" fill="${dark ? '#12303B' : '#F4F1EA'}"/>${out}</svg></article>`;
  }).join('');
  const data = { app: 'fixture', clickSteps: true, slides: TITLES.map((t, i) => ({ title: (d === 'good-dots' && i === 1 ? DOT_TITLE : t).join(' '), steps: STEPS[i],
    notes: d === 'good-dots' ? DOT_NOTES : i !== 2 ? NOTES : d === 'period-in-notes' ? NOTES + '.' : d === 'middle-dot-in-notes' ? NOTES.replace('창가에서', '창가·베란다에서') : d === 'notes-run-together' ? NOTES.replace('\n', ' ') : d === 'notes-question-inline' ? '자리를 정하셨습니까? ' + NOTES : d === 'note-breaks-dropped' ? NOTES.replace('\n', ' — ') : NOTES })) };
  if (d === 'number-unit') data.slides[1].title = '물은 창가에서 3 일마다 줍니다';
  if (d === 'one-syllable') data.slides[1].title = '창가에서 두 걸음 떨어진 자리가 더 참';
  const csp = d === 'external-image' || d === 'late-fetch' ? '' : `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; img-src data:">`;
  const remote = d === 'external-image' || d === 'external-blocked-by-csp' ? '<img src="https://example.invalid/a.png" alt="" style="position:absolute;width:1px;height:1px">' : '';
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8">${csp}<title>화분 돌보기</title><style>
@font-face{font-family:"Pretendard Variable";font-weight:45 920;font-display:block;src:url(data:font/woff2;base64,${font}) format("woff2")}
@page{size:1280px 720px;margin:0} [hidden]{display:none!important} *{box-sizing:border-box}
body{margin:0;font:500 20px "Pretendard Variable",sans-serif;background:#000;color:#fff}
.uas-slide text{font-kerning:none;font-feature-settings:"kern" 0,"liga" 0,"calt" 0;font-synthesis:none} .uas-slide{display:block;width:100%;height:100%}
.shadow{filter:drop-shadow(0 6px 10px #0006)}
@supports (font:-apple-system-body){.wide{letter-spacing:.02em}.shift{transform:translateX(5px)}}
.playing .page{display:none;position:fixed;inset:0;margin:auto;width:min(100vw,177.7778vh);aspect-ratio:16/9} .playing .page.active{display:block}
.playing .pending{visibility:hidden;opacity:0} .uas-el{transition:opacity .3s} @media (prefers-reduced-motion:reduce){.uas-el{transition:none}}
#counter{position:fixed;right:20px;bottom:12px;color:#999;font-size:16px} #black{position:fixed;inset:0;background:${d === 'black-is-grey' ? '#333' : '#000'};z-index:5}
.layer{position:fixed;inset:0;background:#0b0c10;z-index:6;padding:30px} #grid{display:grid;grid-template-columns:repeat(4,1fr);gap:16px} #grid button{padding:0;font:inherit;color:#fff;background:#222;border:2px solid transparent}
#grid span{display:block;padding:6px;${d === 'clipped-interface' ? 'white-space:nowrap;overflow:hidden;width:90px' : ''}}
#presenter{padding:24px} #now{width:480px} #notes{font-size:28px;line-height:1.5;width:900px;white-space:${d === 'notes-on-one-line' ? 'normal' : 'pre-line'};word-break:${d === 'notes-break-all' ? 'break-all' : 'keep-all'}} #notice{position:fixed;left:20px;bottom:20px;background:#333;padding:12px;z-index:9}
@media print{body{background:none} .page,.playing .page{display:block!important;position:static;width:1280px;height:720px;${d === 'print-one-page' ? 'height:300px;overflow:hidden' : 'break-after:page'}} .page:last-child{break-after:auto}
 .uas-el{${d === 'print-hides-steps' ? '' : 'visibility:visible!important;opacity:1!important'};transition:none} ${d === 'print-loses-background' ? '.uas-slide>rect{display:none}' : ''} ${d === 'print-shows-controls' ? '#counter{position:static;font-size:60px}' : '#counter,#presenter,.layer,#black,#notice{display:none!important}'}}
</style></head><body><svg width="0" height="0" style="position:absolute"><linearGradient id="fade"><stop stop-color="#F4F1EA"/><stop offset="1" stop-color="#12303B"/></linearGradient></svg>
<main id="stage">${slides}</main>${remote}<div id="counter"></div><div id="black" hidden></div><div id="notice" hidden></div>
<section id="overview" class="layer" hidden><div id="grid"></div></section><section id="help" class="layer" hidden>도움말입니다.</section>
<aside id="presenter" hidden><p id="connection"></p><p id="position"></p><time id="timer"></time><div id="now"></div><div id="next"></div><div id="notes"></div></aside>
<script type="application/json" id="uas-deck">${JSON.stringify(data)}</script><script>${`(${player})(${JSON.stringify(d)})`.replaceAll('</script', '<\\/script')}</script></body></html>`;
}

/* Runs in the page. Deliberately plain: position is one index into the list of all states. */
function player(defect) {
  const $ = id => document.getElementById(id), is = name => defect === name;
  const data = JSON.parse($('uas-deck').textContent), pages = [...document.querySelectorAll('.page')];
  const states = data.slides.flatMap((s, i) => Array.from({ length: s.steps + 1 }, (_, k) => [i + 1, k]));
  const find = (s, k = 0) => states.findIndex(x => x[0] === s && x[1] === k);
  const nonce = /^#presenter=(\w+)/.exec(location.hash)?.[1];
  let at = 0, base = 0, t0 = null, black = false, layer = '', choice = 0, digits = '', digitsAt = 0, peer = null, id = nonce, linked = false, seconds = 0, busy = 0, returning = false;
  const elapsed = () => base + (t0 === null ? 0 : performance.now() - t0), begin = () => { if (t0 === null && !base) t0 = performance.now(); }, isFull = () => !!document.fullscreenElement;
  const hash = () => { const m = /^#(\d+)(?:\.(\d+))?$/.exec(location.hash); return m ? Math.max(0, find(Math.min(+m[1], pages.length), +(m[2] || 0))) : null; };
  if (!is('hash-ignored') && hash() !== null) at = hash();
  if (is('timer-starts-early')) begin();
  const kept = nonce ? null : history.state;
  if (kept?.id && !is('reload-disconnects')) {
    id = kept.id;
    const gap = Date.now() - kept.savedAt, runs = kept.running && (gap <= 300000 || is('reload-counts-long-gap'));
    if (!is('reload-resets-timer')) { base = kept.elapsed + (runs ? gap : 0); if (runs) t0 = performance.now(); }
  }
  document.body.classList.add('playing');
  function paint(node, step) { node.querySelectorAll('.uas-el').forEach(e => e.classList.toggle('pending', +e.dataset.step > step - (is('step-not-drawn') && step === 3 ? 1 : 0))); }
  function draw() {
    const [s, k] = states[at];
    if (nonce) {
      const copy = pages[s - 1].querySelector('svg').cloneNode(true);
      paint(copy, k); $('now').replaceChildren(copy);
      const max = data.slides[s - 1].steps;
      $('position').textContent = `${s} / ${pages.length}장` + (max ? ` · ${k} / ${max}단계` : '');
      $('notes').textContent = data.slides[s - 1].notes;
      clock();
    } else {
      pages.forEach((p, i) => p.classList.toggle('active', i === s - 1));
      paint(pages[s - 1], k);
      history.replaceState({ id, elapsed: elapsed(), running: t0 !== null, savedAt: Date.now() }, '', '#' + s + (k ? '.' + k : ''));
      $('counter').textContent = `${s} / ${pages.length}`;
    }
    $('black').hidden = !black; $('overview').hidden = layer !== 'overview'; $('help').hidden = layer !== 'help';
    if (layer === 'overview' && !$('grid').children.length) data.slides.forEach((x, i) => {
      const b = document.createElement('button'), c = document.createElement('span');
      b.dataset.slide = i + 1; c.textContent = x.title; b.append(c); $('grid').append(b);
    });
  }
  function clock() { $('timer').textContent = [seconds / 3600, seconds / 60 % 60, seconds % 60].map(v => String(Math.floor(v)).padStart(2, '0')).join(':'); }
  const tell = () => { const m = { id, at, black, seconds: Math.floor(elapsed() / 1000) }; if (is('presenter-slow')) setTimeout(() => peer?.postMessage(m, '*'), 400); else peer?.postMessage(m, '*'); };
  function move(to, jump) {
    begin(); if (is('timer-resets')) { base = 0; t0 = performance.now(); }
    if (nonce && linked) { if (!(jump && is('presenter-ignores-jumps'))) opener.postMessage({ id, to, jump }, '*'); if (jump && is('presenter-ignores-jumps')) return; at = to; return; }
    at = to; black = false; layer = ''; draw(); tell();
  }
  const step = d => { if (nonce && linked) return opener.postMessage({ id, d }, '*'); const n = at + d; if (n < 0 || n >= states.length) { if (is('wraps')) move((n + states.length) % states.length); return; } move(n); };
  addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.repeat && !is('held-key-moves')) return;
    if (is('drops-fast-keys')) { if (performance.now() < busy) return; busy = performance.now() + 25; }
    const k = e.key, s = states[at][0];
    if (!is('every-click-after-p-lost')) returning = false;
    if (k === 'f' || k === 'F5') {
      if (is('f5-ignored') && k === 'F5') return;
      if (is('f5-reloads') && k === 'F5') return location.reload();
      if (nonce && !is('presenter-f5-fullscreen')) return;
      if (!isFull()) { begin(); document.documentElement.requestFullscreen(); } else if (k === 'f' || is('f5-toggles')) document.exitFullscreen();
      return;
    }
    if (nonce && linked && k === 'b' && !is('black-not-shared')) return opener.postMessage({ id, dark: true }, '*');
    if (/^\d$/.test(k)) { digits = (performance.now() - digitsAt < 2000 ? digits : '') + k; digitsAt = performance.now(); return; }
    if (k === 'Enter' && digits) { const n = Math.min(Math.max(+digits, 1), pages.length); digits = ''; return move(find(n), true); }
    if (layer === 'overview' && k === 'ArrowRight') { choice = Math.min(choice + 1, pages.length - 1); return; }
    if (layer === 'overview' && k === 'Enter') return move(find(choice + (is('overview-jump-wrong') ? 2 : 1)), true);
    if (k === 'Escape') { layer = ''; return draw(); }
    if (k === 'o' || k === 'g') { layer = 'overview'; choice = s - 1; if (is('late-fetch')) fetch('https:' + '//example.invalid/x').catch(() => {}); if (is('console-error')) console.error('fixture'); if (is('unhandled-rejection')) Promise.reject(new Error('fixture')); return draw(); }
    if (k === '?') { layer = 'help'; return draw(); }
    if (k === 'b' || k === '.') { black = !black; return draw(); }
    if (k === 'p') {
      if (nonce) return;
      if (peer && !peer.closed && isFull()) { if (is('p-leaves-fullscreen')) document.exitFullscreen(); return; }
      if (peer && !peer.closed) return;
      returning = !is('return-click-moves');
      if (!id || is('reopen-at-start')) id = String(Math.random()).slice(2);
      if (is('reopen-at-start') && peer) at = 0;
      peer = window.open(location.href.split('#')[0] + '#presenter=' + id, '_blank', 'popup,width=1280,height=720');
      if (!peer && !is('silent-blocked-popup')) { $('notice').textContent = '팝업을 허용해 주십시오.'; $('notice').hidden = false; }
      return draw();
    }
    if (k === 'Home') return move(0, true);
    if (k === 'End') return move(find(pages.length), true);
    if (e.shiftKey && k === 'ArrowRight') return s < pages.length ? move(find(s + 1), true) : undefined;
    if (e.shiftKey && k === 'ArrowLeft') return s > 1 ? move(find(s - 1), true) : undefined;
    if (['ArrowRight', ' ', 'PageDown'].includes(k)) step(1);
    if (k === 'ArrowLeft' || (k === 'PageUp' && !is('no-pageup'))) step(-1);
  });
  addEventListener('click', () => { if (nonce) return; if (returning) { returning = is('every-click-after-p-lost'); return; } step(1); });
  addEventListener('hashchange', () => { const h = hash(); if (h !== null && h !== at) move(h, true); });
  addEventListener('message', ({ data: m, source }) => {
    if (is('foreign-message-obeyed') && m.slide) return move(find(m.slide), true);
    if (!m.id || m.id !== id) return;
    if (!nonce && peer !== source) { peer = source; if (is('reload-ignores-first-command') && !('hello' in m)) return tell(); }
    if (m.dark) { black = !black; draw(); return tell(); }
    if (nonce) { linked = true; ({ at, black, seconds } = m); $('connection').textContent = '연결됨'; draw(); }
    else { if (m.d) step(m.d); else if (m.to !== undefined) move(m.to, m.jump); else tell(); }
  });
  if (nonce) {
    $('stage').hidden = true; $('presenter').hidden = false; $('connection').textContent = '연결되지 않았습니다.';
    const hello = () => { if (opener && !opener.closed) opener.postMessage({ id, hello: 1 }, '*'); else { linked = false; $('connection').textContent = '발표 창이 닫혔습니다.'; } };
    hello(); setInterval(hello, 300);
  }
  const printing = location.hash === '#print';
  draw();
  if (printing) print();
}
