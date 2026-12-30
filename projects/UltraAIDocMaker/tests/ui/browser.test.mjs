import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { harness, hit, tick } from './fake.mjs';
import { checked, done, draft, hello, letter } from './fixtures.mjs';
import { pageImage } from '../../skills/ultra-ai-doc-maker/ui/preview.mjs';

function addressBar() {
  const location = { pathname: '/', search: '?open', hash: '' };
  const history = {
    replaceState(state, title, path) {
      assert.equal(state, null);
      assert.equal(title, '');
      assert.equal(path, '/?open');
      location.hash = '';
    },
  };
  const browser = Object.assign(new EventTarget(), { location, history });
  browser.paste = () => {
    location.hash = '#c=' + randomUUID().slice(0, 8);
    browser.dispatchEvent(new Event('hashchange'));
  };
  return browser;
}

test('A17 | session and subsequent POSTs use a same-origin root referrer for WebKit', async t => {
  const { get, calls } = await harness(t);
  assert.equal(calls[0].path, '/api/session');
  assert.equal(calls[0].referrer, '/');
  assert.equal(calls[0].policy, 'same-origin');
  get('request').value = '점검 요청';
  get('compose').requestSubmit();
  await tick();
  assert.equal(calls.at(-1).path, '/api/docs');
  for (const { init } of calls.slice(1)) {
    assert.equal(init.referrer, '/');
    assert.equal(init.referrerPolicy, 'same-origin');
    assert.equal(init.credentials, 'omit');
  }
});

test('A17 | a pasted link on the open code page is scrubbed immediately and replaces a running session', async t => {
  const browser = addressBar();
  const { get, streams, calls, play, urls, app } = await harness(t, { browser, locked: true });
  get('code').value = 'xx';
  browser.paste();
  assert.ok(!browser.location.hash);
  assert.ok(!get('code').value);
  assert.equal(calls.length, 1);
  await tick();
  assert.equal(get('login').hidden, true);
  assert.equal(streams.length, 1);
  play([['hello', hello], ...letter]);
  await tick();
  assert.equal(urls.blobs.size, 2);
  browser.location.hash = '#help';
  browser.dispatchEvent(new Event('hashchange'));
  assert.equal(streams[0].closed, undefined);
  browser.paste();
  assert.ok(!browser.location.hash);
  assert.equal(streams[0].closed, true);
  assert.equal(urls.blobs.size, 0);
  assert.equal(get('workspace').hidden, true);
  await tick();
  assert.equal(streams.length, 2);
  play([['hello', hello]]);
  assert.equal(get('start').hidden, false);
  app.dispose();
  const count = calls.length;
  browser.paste();
  assert.equal(calls.length, count);
});

test('A17 | concurrent pasted links open one stream and a refused link returns to the empty field', async t => {
  for (const deny of [true, false]) {
    const browser = addressBar();
    const { streams, get } = await harness(t, { browser, locked: true, deny });
    browser.paste();
    browser.paste();
    assert.ok(!browser.location.hash);
    await tick();
    assert.equal(streams.length, deny ? 0 : 1);
    assert.equal(get('login').hidden, !deny);
    assert.ok(!get('code').value);
    if (deny) assert.match(get('error').textContent, /채팅/);
  }
});

test('A17 | repeated doc.start updates title, institution and type immediately without discarding a live revision', async t => {
  const { get, play, calls } = await harness(t);
  play([['doc.start', { id: 'd1', title: '', institution: '', type: null }], ...letter.slice(1, 3)]);
  await tick();
  const sheet = get('paper').children[0];
  const count = calls.length;
  const header = { id: 'd1', type: 'plan', institution: '해든군', title: '시설 점검 계획' };
  play([['doc.start', header], ['line', { id: 'doc', field: 'doc', change: 'replaced' }]]);
  assert.equal(get('doc-title').textContent, header.title);
  assert.equal(get('meta').textContent, '해든군 · 계획서');
  assert.equal(get('paper').children[0], sheet);
  assert.equal(calls.length, count);
  play(letter.slice(3));
  await tick();
  assert.equal(get('doc-title').textContent, header.title);
  assert.equal(get('meta').textContent, '해든군 · 계획서');
});

test('A17 | missing heading values fall back to the finished model for that revision', async t => {
  const { get, play } = await harness(t);
  play([['doc.start', { id: 'd1', title: '', type: null, institution: '' }], ...letter.slice(1)]);
  await tick();
  assert.equal(get('doc-title').textContent, '점검');
  assert.equal(get('meta').textContent, '가온시 · 시행문');
});

test('A17 | draft hides the check and lists each unanswered question or reason once', async t => {
  const { get, play } = await harness(t);
  const questions = [{ id: 'due', label: '기간', ask: '언제까지입니까?' }];
  play([...draft.slice(0, 3), ['checks', { ...checked(), questions }], ['doc.done', {
    ...done(), final: false, reasons: ['기간', 'questions', '언제까지입니까?', '내용 확인', '내용 확인'],
  }]]);
  assert.equal(get('complete-mark').hidden, true);
  assert.deepEqual(get('open').children.map(node => node.textContent), ['확인할 내용', '기간 · 언제까지입니까?답변 반영', '내용 확인']);
  play([['doc.done', done()]]);
  assert.equal(get('complete-mark').hidden, false);
  play([draft.at(-1)]);
  assert.equal(get('complete-mark').hidden, true);
});

test('A17 | SVG hints survive as presentation attributes and crop placement stays in the external CSS rules', async t => {
  const svg = '<svg><style>@font-face {font-family:test}</style><g style="image-rendering:pixelated">' +
    '<text x="5" style="scale:0.9 1;font-kerning:none" font-style="italic">문구 style="유지"</text>' +
    '<text transform="translate(1 2)" style="scale:1.2 1">점검</text></g></svg>';
  assert.equal(pageImage(svg), '<svg><g image-rendering="pixelated">' +
    '<text x="5" kerning="0" font-style="italic" transform="scale(0.9 1)">문구 style="유지"</text>' +
    '<text transform="scale(1.2 1) translate(1 2)">점검</text></g></svg>');
  const { get, play } = await harness(t, { find: () => [hit] });
  const rule = selector => get('page-style').sheet.cssRules.find(item => item.selectorText === selector).style;
  play(letter.slice(0, 3));
  await tick();
  assert.match(rule('.writer').top, /%$/);
  assert.deepEqual(get('writer').style, {});
  play(letter.slice(3));
  await tick();
  get('findings').children[0].click();
  const crop = get('detail-body').children.find(item => item.className === 'crop');
  assert.ok(Number(rule('.crop').aspectRatio) > 0);
  assert.ok(parseFloat(rule('.crop img').width) > 100);
  assert.deepEqual(crop.style, {});
  assert.deepEqual(crop.children[0].style, {});
});
