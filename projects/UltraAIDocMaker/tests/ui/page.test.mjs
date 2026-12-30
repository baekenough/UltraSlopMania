import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { pathFor } from '../../skills/ultra-ai-doc-maker/ui/api.mjs';
import { sourceLink } from '../../skills/ultra-ai-doc-maker/ui/panels.mjs';
import { harness, fakeDocument, html, tick, ui } from './fake.mjs';
import { content, letter, source } from './fixtures.mjs';

const css = readFileSync(new URL('styles.css', ui), 'utf8');
const modules = readdirSync(ui).filter(file => file.endsWith('.mjs'))
  .map(file => readFileSync(new URL(file, ui), 'utf8')).join('\n');

test('A17 | shell, CSP, local assets, public-grade warning and no private state in storage', () => {
  assert.doesNotMatch(html, /<style\b|\s(?:style|on\w+)\s*=|https?:|javascript:|data:|token/i);
  assert.equal(html.match(/<script\b/g).length, 1);
  assert.match(html, /<script type="module" src="\/ui\/app\.mjs"><\/script>/);
  assert.doesNotMatch(modules, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|localStorage|sessionStorage|indexedDB|document\.cookie|X-UADM-Token/i);
  assert.match(html, /상용 AI에는 공개할 수 있는 자료만 넣어 주십시오/);
  assert.match(html, /국가·공공기관 AI보안 가이드북.*58쪽.*R096/);
  assert.ok(html.indexOf('R096') < html.indexOf('id="request"'));
  assert.match(html, /role="status" aria-live="polite"/);
  assert.doesNotMatch(css, /@import|https?:|url\(["']?\/\//);
  assert.match(css, /url\("\.\/fonts\/PretendardVariable.woff2"\)/);
  assert.ok(readFileSync(new URL('fonts/LICENSE.txt', ui)).length);
  assert.ok(readFileSync(new URL('fonts/PretendardVariable.woff2', ui)).length);
  assert.match(modules, /import .* from '\.\.\/lib\/adapters\/rhwp.mjs'/);
  assert.match(modules, /openRhwp\(\{ module, wasm \}\)/);
  for (const [, path] of modules.matchAll(/from ['"]([^'"]+\.m?js)['"]/g)) {
    assert.match(path, /^\.\.?\//);
  }
});

test('A17 | 1440 and 390 layout rules, readable tables, focus, reduced motion and contrast', () => {
  assert.match(css, /grid-template-columns: minmax\(0, 1fr\) 412px/);
  assert.match(css, /@media \(max-width: 960px\)\s*{\s*\.bench\s*{[^}]*flex-direction: column/);
  assert.match(css, /@media \(max-width: 390px\)\s*{\s*\.fields\s*{[^}]*minmax\(0, 1fr\)/);
  assert.match(css, /\.table-wrap\s*{[^}]*overflow: auto/);
  assert.match(css, /#reading\s*{\s*font-size: 16px/);
  assert.match(css, /:focus-visible\s*{[^}]*outline: 3px/);
  assert.match(css, /prefers-reduced-motion: reduce[\s\S]*animation: none!important;[\s\S]*transition: none!important/);
  for (const [, size] of css.matchAll(/font-size: (\d+)px/g)) assert.ok(Number(size) >= 14);
  const palette = Object.fromEntries([...css.matchAll(/--(\w+): #([0-9A-F]{6});/g)].map(m => [m[1], m[2]]));
  function luminance(key) {
    return palette[key].match(/../g).map(hex => parseInt(hex, 16) / 255)
      .map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4)
      .reduce((sum, c, i) => sum + c * [.2126, .7152, .0722][i], 0);
  }
  for (const bg of ['sheet', 'desk', 'cream', 'soft']) {
    for (const fg of ['ink', 'dim', 'purple', 'warn', 'good', 'line']) {
      const ratio = (luminance(bg) + .05) / (luminance(fg) + .05);
      assert.ok(ratio >= (fg === 'line' ? 3 : 4.5));
    }
  }
});

test('A17 | untrusted model and file text never interpreted, no remote navigation or fetch', async t => {
  const text = '<img src="//example.invalid"><script>1</script>';
  const fixture = structuredClone(letter);
  fixture[0][1].title = text;
  fixture[3][1].findings[0].message = text;
  fixture[3][1].findings[0].source.url = 'javascript:alert(1)';
  fixture[4][1].urls.hwpx = 'https://example.invalid/doc';
  const { get, calls, streams, play } = await harness(t, {
    respond(path, response) {
      if (path.endsWith('content.json')) response.json = async () => [...content, { kind: 'p', text }];
      if (path.endsWith('model.ndjson')) response.text = async () => JSON.stringify({ t: 'meta', summary: text });
      return response;
    },
  });
  play(fixture);
  await tick();
  assert.equal(get('doc-title').textContent, text);
  assert.equal(get('reading').children.at(-1).textContent, text);
  assert.ok(get('metadata').textContent.includes(text));
  assert.ok(get('findings').textContent.includes(text));
  get('findings').children[0].click();
  assert.ok(!get('detail-body').children.some(child => child.tag === 'a'));
  assert.equal(get('hwpx').href, undefined);
  get('hwpx').click();
  await tick();
  assert.equal(calls.at(-1).path, '/api/docs/d1/document.hwpx');
  assert.equal(streams[0].path, '/api/events');
  for (const { path, init, authenticated } of calls.slice(1)) {
    assert.equal(authenticated, true);
    assert.match(path, /^\/api\/(?:docs\/d1\/|forms\?|institutions\?)/);
    assert.equal(init.mode, 'same-origin');
    assert.equal(init.redirect, 'error');
    assert.equal(init.credentials, 'omit');
  }
  assert.throws(() => pathFor('//example.invalid', 'document.hwpx'));
  for (const url of ['data:text/html,x', '//example.invalid', 'file:///sample', 'javascript:void(0)']) {
    assert.equal(sourceLink(fakeDocument(), { ...source, url }).tag, 'p');
  }
});
