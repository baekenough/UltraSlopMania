import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, rm, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { buildDeckHtml } from '../../skills/ultra-ai-slide/lib/deck/build-html.mjs';
import { verifyDeckHtml } from '../../skills/ultra-ai-slide/lib/deck/verify-html.mjs';
import { fixture, fontBytes } from './fixture.mjs';

const html = await buildDeckHtml(fixture(), { fontBytes });
const check = snippet => verifyDeckHtml(html.replace('</body>', () => snippet + '</body>'));
const metadata = source => source.match(/<script type="application\/json" id="uas-deck">([\s\S]*?)<\/script>/)[1];
const notices = html.match(/<template id="uas-licences">([\s\S]*?)<\/template>/);

test('A5 | sample script writes a standalone deck at its argument, including Korean paths', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'uas-deck-'));
  const path = join(dir, '한 줄 독서 모임.html');
  t.after(async () => {
    await unlink(path).catch(error => { if (error.code !== 'ENOENT') throw error; });
    await rmdir(dir);
  });
  const args = process.argv;
  try {
    process.argv = [args[0], 'sample.mjs', path];
    await import('./sample.mjs');
  } finally {
    process.argv = args;
  }
  const sample = await readFile(path, 'utf8');
  assert.equal(verifyDeckHtml(sample).ok, true);
  assert.equal(JSON.parse(metadata(sample)).slides.length, 3);
});

test('A5 G1 | static SVG, one classic player, one font and one JSON block', () => {
  assert.deepEqual(verifyDeckHtml(html), { ok: true, problems: [] });
  assert.equal(html.match(/<style>/g).length, 1);
  assert.equal(html.match(/<script\b/g).length, 2);
  assert.equal(html.match(/<svg\b/g).length, 3);
  assert.equal(html.match(/<article class="page"/g).length, 3);
  assert.match(html, /<meta charset="utf-8">/);
  assert.match(html, /name="viewport"/);
  assert.match(html, /<main id="stage">[\s\S]*<svg[\s\S]*<\/main>/);
  assert.match(html, /font-weight:45 920/);
  assert.match(html, /url\(data:font\/woff2;base64,d09GMg==\)/);
  const data = JSON.parse(metadata(html));
  assert.equal(data.app, 'ultra-ai-slide');
  assert.equal(data.transition, 'fade');
  assert.equal(data.clickSteps, true);
  assert.deepEqual(data.slides.map(slide => slide.steps), [0, 3, 2]);
  assert.doesNotMatch(html, /BroadcastChannel|localStorage|sessionStorage|document\.cookie|innerHTML|eval\(/);
});

test('A5 | all three notices appear verbatim in one inert template outside the body', async () => {
  assert.equal(html.match(/<template\b/g).length, 1);
  assert.ok(html.includes('</style>\n' + notices[0] + '\n</head>'));
  assert.doesNotMatch(notices[1], /</);
  assert.match(notices[1].split('\n')[0], /플레이어.*글꼴.*아이콘.*슬라이드 내용에는 적용되지 않습니다/);
  const body = html.slice(html.indexOf('<body>'));
  let last = 0;
  for (const [part, path] of [['UltraAISlide 플레이어', 'LICENSE'], ['Pretendard 글꼴', 'vendor/pretendard/LICENSE.txt'],
    ['Lucide 아이콘', 'vendor/lucide/LICENSE.txt']]) {
    const text = await readFile(new URL('../../skills/ultra-ai-slide/' + path, import.meta.url), 'utf8');
    const at = notices[1].indexOf('[' + part + ']\n' + text);
    assert.ok(at > last, part);
    assert.equal(notices[1].split(text).length, 2);
    assert.ok(!body.includes(text));
    last = at + text.length;
  }
  assert.match(notices[1], /https:\/\//);
  assert.equal(verifyDeckHtml(html).ok, true);
  for (const [address] of notices[1].matchAll(/https?:\/\/[^\s)]+/g)) {
    assert.equal(check(address).ok, false, address);
  }
});

test('A5 | missing, damaged, duplicated or expanded notices are rejected before text exemptions', () => {
  const block = notices[0];
  for (const replacement of ['', block + block, block.replace('적용', '적 용'), block.replace('MIT', 'mit'),
    block.replace('OFL', 'OFL2'), block.replace('Cole Bemis', ''), block.replace('Lucide', 'LUCIDE'),
    block.replace('https://', 'https://other.invalid/'), block.replace('template ', 'template hidden '),
    block.replace('</template>', '<text>hidden</text></template>'),
    block.replace('</template>', 'https://added.invalid/</template>')]) {
    const result = verifyDeckHtml(html.replace(block, () => replacement));
    assert.equal(result.ok, false);
    assert.match(result.problems.join(' '), /라이선스/);
  }
});

test('A5 | a changed source is read again and cannot close the template or create a tag', async t => {
  const root = await mkdtemp(join(tmpdir(), 'uas-licences-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const local = join(root, 'lib/deck/verify-html.mjs');
  await mkdir(join(root, 'lib/deck'), { recursive: true });
  await copyFile(new URL('../../skills/ultra-ai-slide/lib/deck/verify-html.mjs', import.meta.url), local);
  const isolated = await import(pathToFileURL(local).href);
  assert.equal(isolated.verifyDeckHtml(html).ok, false);
  for (const part of ['pretendard', 'lucide']) {
    await mkdir(join(root, 'vendor', part), { recursive: true });
    await writeFile(join(root, 'vendor', part, 'LICENSE.txt'), part);
  }
  await writeFile(join(root, 'LICENSE'), '</TemPlate></head><img src="https://example.invalid/"> &lt; &#60;');
  const block = isolated.licenceBlock();
  assert.equal(block.match(/</g).length, 2);
  assert.match(block, /&lt;\/TemPlate>&lt;\/head>&lt;img .* &amp;lt; &amp;#60;/);
  const updated = html.replace(notices[0], () => block);
  assert.equal(isolated.verifyDeckHtml(updated).ok, true);
  await writeFile(join(root, 'LICENSE'), 'revised');
  assert.equal(isolated.verifyDeckHtml(updated).ok, false);
});

test('A5 | user data remains inert, with literal URLs, markup, JSON delimiters and separators', async () => {
  const deck = fixture();
  const value = '똠 뷁 https://test.invalid/ fetch( <iframe> </script><script>1 & " \u2028\u2029';
  deck.title = deck.scenes[0].title = deck.scenes[0].notes = value;
  deck.scenes[0].elements[0].lines[0].runs[0].text = value;
  const built = await buildDeckHtml(deck, { fontBytes, clickSteps: false, transition: 'push' });
  assert.equal(verifyDeckHtml(built).ok, true);
  const raw = metadata(built);
  assert.doesNotMatch(raw, /[<>&\u2028\u2029]/);
  const data = JSON.parse(raw);
  assert.equal(data.slides[0].notes, value);
  assert.equal(data.slides[0].title, value);
  assert.equal(data.transition, 'push');
  assert.equal(data.clickSteps, false);
  assert.equal(built.match(/<\/script>/g).length, 2);
  assert.match(built, /&lt;iframe&gt;/);
  assert.equal(check('<title>https://test.invalid</title><text><tspan>fetch(</tspan></text>').ok, true);
  await assert.rejects(buildDeckHtml(deck, { fontBytes: new Uint8Array() }), /글꼴/);
});

test('A5 | every external reference and loading primitive, with disguised forms', () => {
  const bad = [
    '<div>http:example</div>', 'https:example', 'ws:socket', 'wss:socket', '"//cdn.invalid/a"',
    'http://www.w3.org/2000/svg/extra', '<IMG SRC = "local.png">', '<a href=deck.html>',
    '<use xlink:href="other.svg#here">', '<script src = ""></script>', '<style>b{background:url(#local)}</style>',
    '<style>@import "style.css"</style>', '<link>', '<iframe>', '<object>', '<embed>', '<base>',
    '<script type="module">', '<script type=module>', 'import("./external")', 'fetch(path)',
    'XMLHttpRequest', 'new WebSocket', 'new EventSource', 'navigator.sendBeacon',
    'hTTpS&colon;test', 'w&#x73;&#58;test', 'H t T P &#58; test', ' &sol;&sol;cdn',
    '<sCrIpT TYPE \n = " MoDuLe ">', '<style>URL ( "file.css" )</style>',
    '<script type="mo&#100;&Tab;ule">', '<div aria-label="https:example">',
    '<style>@im/**/port "local"</style>', '<style>@\\69mport "file"</style>',
    '<style>&#64;impo&#114;t "file"</style>', 'imp&#x6f;rt  &#40;', 'fEtCh &Tab; (',
    'xMlHt&#84;pRequest', 'W&#101;bSocket', 'eVeNtSouRce', 'send&#x42;eacon',
    '<L&#x49;NK>', '<IFrAMe  >', '<object data="x">', '<EmBeD>', '<BaSe >',
    '<img s&#114;c = "&#x20;file.png">', '<a HrEf = &#34;file&#34;>',
    '<text data-link="https://invalid">safe</text>', '<text><image href="local.png"/></text>',
    '<img src="data:image/gif;base64,AAAA" onerror="fetch (1)">',
  ];
  for (const sample of bad) {
    const result = check(sample);
    assert.equal(result.ok, false, sample);
    assert.ok(result.problems.length > 0);
  }
  for (const safe of ['<use href="#local"/>', '<image src="data:image/png;base64,///+"/>',
    '<style>div{background: url("data:image/png;base64,AAAA")}</style>',
    '<svg xmlns="http://www.w3.org/2000/svg"/>']) {
    assert.equal(check(safe).ok, true, safe);
  }
});

test('A5 | missing or weakened CSP and missing font fail closed', () => {
  for (const broken of [
    html.replace(/<meta http-equiv=[^>]+>/, ''), html.replace('Content-Security-Policy', 'Not-Policy'),
    html.replace("default-src 'none'", "default-src 'self'"),
    html.replace(/@font-face[^}]+}/, ''), html.replace('font/woff2', 'text/plain'),
  ]) assert.equal(verifyDeckHtml(broken).ok, false);
  assert.equal(verifyDeckHtml(html + '가'.repeat(1_334_000)).ok, false);
});

test('G1 G4 G7 G8 | 20-slide sample, embedded text coverage and type settings', async () => {
  const deck = fixture();
  deck.scenes = Array.from({ length: 20 }, (_, i) => ({ ...deck.scenes[i % 3], n: i + 1 }));
  const built = await buildDeckHtml(deck);
  assert.ok(Buffer.byteLength(built) <= 4_000_000);
  assert.equal(built.match(/<svg\b/g).length, 20);
  assert.match(built, /\.uas-slide text\s*\{[^}]*font-kerning:\s*none;[^}]*font-feature-settings:\s*"kern" 0, "liga" 0, "clig" 0, "calt" 0;[^}]*font-synthesis:\s*none;/);
  assert.match(built, /#notes\s*\{[^}]*word-break:\s*keep-all/);
  assert.match(built, /font-size:\s*28px/);
  const glyphs = new Set(built.replace(/\s/g, ''));
  for (const c of glyphs) assert.match(c, /[ -~가-힣…·←→↑↓×÷−≈₩“”‘’]/u);
});

test('G8 | guidance uses separate lines and no sentence-final periods, with the period key intact', () => {
  const ui = html.slice(html.indexOf('</main>'), html.indexOf('<script type="application/json"'));
  const player = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  assert.doesNotMatch(ui, /[가-힣]\./u);
  assert.doesNotMatch(player, /[가-힣]\./u);
  assert.match(ui, /B 또는 마침표\(\.\)/);
  assert.match(ui, /발표자 화면으로 옮기십시오<br>발표 창을 클릭한 뒤 F를 누르십시오/);
  assert.match(ui, /다음 단계로 이동합니다<br>터치 화면에서는 왼쪽 3분의 1/);
  assert.match(ui, /<br>화면 아래쪽 가장자리를 누르면 발표 도구가 열립니다/);
  assert.match(html, /#notice, #connection \{ white-space: pre-line;/);
  assert.equal(JSON.parse(metadata(html)).slides[0].notes, fixture().scenes[0].notes);
});

test('G4 | small interface text has contrast of at least 4.5 to 1', () => {
  const luminance = hex => hex.match(/../g).map(pair => parseInt(pair, 16) / 255)
    .map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
    .reduce((sum, value, i) => sum + value * [0.2126, 0.7152, 0.0722][i], 0);
  for (const [light, dark] of [['f5f7fa', '394354'], ['c3ccd7', '12151b'], ['ffce90', '12151b'],
    ['5cf2c0', '06140f'], ['5cf2c0', '12151b'], ['ffffff', '282e39']]) {
    assert.ok((luminance(light) + .05) / (luminance(dark) + .05) >= 4.5);
  }
});

test('G10 | print resets active-only visibility, controls, animation and final break', async () => {
  const css = await readFile(new URL('../../skills/ultra-ai-slide/lib/deck/player.css', import.meta.url), 'utf8');
  assert.match(css, /@page\s*\{\s*size: 1280px 720px;\s*margin: 0;/);
  const print = css.split('@media print')[1];
  for (const rule of ['print-color-adjust: exact', 'break-after: page', '.page:last-child { break-after: auto',
    '.pending { visibility: visible !important', 'body > :not(#stage) { display: none !important',
    'user-select: text', 'animation: none !important', 'transition: none !important',
    'width: 1280px; height: 720px', 'display: block !important']) assert.ok(print.includes(rule), rule);
  assert.match(css, /transform-box: fill-box/);
  assert.match(css, /prefers-reduced-motion: reduce/);
  assert.match(css, /width: min\(100vw, 177\.777778vh\)/);
  for (const anim of ['rise', 'fade', 'grow', 'draw', 'from-left', 'from-right']) assert.ok(css.includes('data-anim="' + anim + '"'));
});
