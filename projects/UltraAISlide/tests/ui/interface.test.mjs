import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cancelRun, connect, links, paintScene, runApp, submit, submits } from '../../skills/ultra-ai-slide/ui/app.mjs';
import { preview } from './preview.mjs';
import { initialState, reduce } from '../../skills/ultra-ai-slide/ui/state.mjs';
import { frameAt } from '../../skills/ultra-ai-slide/ui/pacing.mjs';
import { fixture, hostChange, sampleScene } from './fixtures.mjs';

const ui = new URL('../../skills/ultra-ai-slide/ui/', import.meta.url);
const source = name => readFileSync(new URL(name, ui), 'utf8');
const html = source('index.html');
const css = source('styles.css');

test('A15 | page headings and action labels omit sentence-ending periods', () => {
  assert.match(html, /<h2>채팅창에 발표 주제를 말씀해 주십시오<\/h2>/);
  for (const [, , content] of html.matchAll(/<(h[1-6]|button|a)\b[^>]*>([\s\S]*?)<\/\1>/g)) {
    assert.doesNotMatch(content.replace(/<[^>]*>/g, '').trim(), /[.。]$/);
  }
});

test('A15 | static CSP surface and local resources only', () => {
  assert.doesNotMatch(html, /<style\b|\s(?:style|on\w+)\s*=|(?:https?:|data:|javascript:|\/\/)/i);
  assert.equal((html.match(/<script\b/gi) ?? []).length, 1);
  assert.match(html, /<script type="module" src="\/ui\/app\.mjs"><\/script>/);
  assert.match(html, /<meta name="uas-token" content="__UAS_TOKEN__">/);
  for (const [, path] of html.matchAll(/(?:href|src)="([^"]+)"/g)) assert.match(path, /^\/ui\/[\w.]+$/);
  assert.match(css, /url\("\/vendor\/pretendard\/PretendardVariable\.woff2"\)/);
  assert.doesNotMatch(css, /@import|https?:|url\(["']?\/\//i);
  assert.match(css, /\.uas-slide text\s*\{[^}]+font-kerning: none;[^}]+font-feature-settings: "kern" 0, "liga" 0, "clig" 0, "calt" 0;[^}]+font-synthesis: none;/);
  assert.match(css, /prefers-reduced-motion: reduce/);
  assert.match(css, /\.draft\s*\{[^}]*word-break: keep-all/);
  assert.match(html, /role="status" aria-live="polite"/);
  assert.match(html, /role="timer"/);
  assert.doesNotMatch(source('app.mjs'), /window\.open\(|\.innerHTML\s*=\s*(?!\s*renderSceneSvg)/);
});

test('A15 | static imports conform to section 13', () => {
  const allowed = {
    'constants.mjs': ['APP_NAME', 'LIMITS', 'OUTLINE_LABEL', 'WORKER_COLORS', 'STAGE_W', 'STAGE_H',
      'MIN_SLIDES', 'MAX_SLIDES', 'DEFAULT_SLIDES'],
    'scene.mjs': ['applyScenePatch'], 'render.mjs': ['renderElement', 'renderSceneSvg'],
  };
  for (const file of ['app.mjs', 'state.mjs', 'pacing.mjs', 'geometry.mjs', 'cursors.mjs']) {
    for (const line of source(file).split('\n').filter(s => s.startsWith('import '))) {
      if (line.includes("from './")) continue;
      const [, names, target] = /^import \{ (.+) \} from '\.\.\/lib\/core\/(\w+\.mjs)';$/.exec(line);
      for (const name of names.split(', ')) assert.ok(allowed[target].includes(name));
      if (target === 'render.mjs') assert.equal(file, 'app.mjs');
      if (target === 'scene.mjs') assert.ok(['app.mjs', 'state.mjs'].includes(file));
    }
  }
});

function luminance(hex) {
  return hex.slice(1).match(/../g).map(h => Number.parseInt(h, 16) / 255)
    .map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
    .reduce((sum, channel, i) => sum + channel * [.2126, .7152, .0722][i], 0);
}

test('G4 | text, focus and worker contrast, sizes and font settings', t => {
  const palette = Object.fromEntries(Array.from(css.matchAll(/--(\w+): (#[\dA-F]{6});/g), m => [m[1], m[2]]));
  function ratio(a, b) {
    const [hi, lo] = [a, b].map(luminance).sort((x, y) => y - x);
    return (hi + .05) / (lo + .05);
  }
  const ratios = [];
  for (const bg of ['base', 'panel', 'control', 'border']) {
    for (const fg of ['paper', 'muted', 'warn', 'mint']) ratios.push(ratio(palette[fg], palette[bg]));
  }
  ratios.push(ratio(palette.quiet, palette.panel), ratio(palette.quiet, palette.base), ratio(palette.ink, palette.mint));
  for (const [, contents] of html.matchAll(/<svg viewBox="0 0 320 180"[^>]*>([\s\S]+?)<\/svg>/g)) {
    const background = contents.match(/<rect[^>]* fill="(#[A-F\d]+)"/)[1];
    for (const [, color] of contents.matchAll(/<(?:text|tspan|g class="sample-title"|g font-size)[^>]* fill="(#[A-F\d]+)"/g)) {
      ratios.push(ratio(color, background));
    }
  }
  const run = reduce(initialState(), fixture('normal')[1].event, 0);
  for (const { color } of run.slides) ratios.push(ratio('#FFFFFF', color));
  assert.ok(Math.min(...ratios) >= 4.5);
  t.diagnostic('minimum text contrast ' + Math.min(...ratios).toFixed(3));
  assert.ok(ratio(palette.mint, palette.base) >= 3);
  assert.match(css, /font: 500 16px/);
  for (const [, size] of css.matchAll(/font-size: (?:clamp\(|max\()?(\d+)px/g)) assert.ok(Number(size) >= 16);
  assert.match(css, /#topic\s*\{[^}]*font-size: clamp\(20px/);
  assert.doesNotMatch(html + css + source('app.mjs') + source('state.mjs') + source('pacing.mjs'),
    /[^\x09\x0A\x0D\x20-\x7E가-힣·]/u);
});

class Stream extends EventTarget {
  static CLOSED = 2;
  constructor(path) {
    super();
    assert.equal(path, '/api/events');
    Stream.current = this;
  }
  send(type, data, id = '') {
    this.dispatchEvent(Object.assign(new Event(type), { data, lastEventId: id }));
  }
}

test('G3 | POST success, busy, host refusal, disconnect, malformed response, missing fetch', async () => {
  const send = request => submit(request, '', '사진전', 10);
  assert.equal(await send(async (path, options) => {
    assert.equal(path, '/api/runs');
    assert.equal(options.method, 'POST');
    assert.ok('X-UAS-Token' in options.headers);
    assert.deepEqual(JSON.parse(options.body), { topic: '사진전', count: 10 });
    return { ok: true };
  }), '');
  const refused = code => send(async () => ({ ok: false, json: async () => ({ error: { code } }) }));
  assert.match(await refused('busy'), /다른 발표 자료/);
  assert.match(await refused('host-mode'), /채팅창/);
  for (const request of [undefined, async () => { throw new Error('offline'); }, async () => ({})]) {
    assert.match(await send(request), /서버 연결/);
  }
});

test('G3 | SSE callback handles missing API, broken data, retry and closed stream', () => {
  const received = [];
  const dispatch = event => received.push(event);
  connect(dispatch, undefined);
  assert.equal(received.at(-1).type, 'gone');
  const close = connect(dispatch, Stream);
  const stream = Stream.current;
  stream.send('slide.patch', '{');
  assert.equal(received.at(-1).type, 'failed');
  stream.onerror();
  assert.equal(received.at(-1).type, 'reconnecting');
  stream.send('hello', JSON.stringify(fixture('normal')[0].event));
  stream.send('slide.start', '{"n":2}', 'example:17');
  assert.equal(received.at(-1).seq, 17);
  stream.readyState = Stream.CLOSED;
  stream.onerror();
  assert.equal(received.at(-1).type, 'gone');
  close();
});

test('G3 | real patch order, escaped text, atomic scene replacement and safe link targets', () => {
  const scene = sampleScene(2);
  scene.elements[1].lines[0].runs[0].text = '<script>alert(1)</script>';
  const svg = {
    children: [],
    insertAdjacentHTML(_where, markup) {
      const node = { markup, remove: () => this.children.splice(this.children.indexOf(node), 1) };
      this.children.push(node);
    },
    get lastElementChild() { return this.children.at(-1); },
    insertBefore(node, sibling) {
      node.remove();
      this.children.splice(this.children.indexOf(sibling), 0, node);
    },
  };
  const picture = { style: {}, firstElementChild: svg };
  const card = { picture, groups: new Map() };
  const [a, b, c] = scene.elements;
  paintScene(card, { elements: [a, c], bg: scene.bg });
  const first = svg.children[0];
  paintScene(card, { elements: [a, b, c], bg: scene.bg });
  assert.equal(svg.children[0], first);
  assert.doesNotMatch(svg.children[1].markup, /<script>/);
  assert.match(svg.children[1].markup, /&lt;script/);
  paintScene(card, { elements: [c, b], bg: scene.bg });
  assert.equal(svg.children.length, 2);
  assert.equal(svg.children[0], card.groups.get(c.id).node);
  paintScene(card, { final: scene });
  assert.match(picture.innerHTML, /viewBox="0 0 1280 720"/);
  assert.doesNotMatch(picture.innerHTML, /<script>/);
  const urls = fixture('normal').at(-1).event.urls;
  assert.deepEqual(links(urls), { download: urls.html + '?download=1', present: urls.html, pptx: urls.pptx, print: urls.html + '#print' });
  assert.match(html, /id="download"[^>]*download[\s\S]*id="present"[\s\S]*id="pptx" download[\s\S]*id="print"[\s\S]*id="new"/);
  assert.equal((html.match(/target="_blank" rel="noopener"/g) ?? []).length, 3);
  assert.equal(frameAt(reduce(initialState(), { type: 'submit' }, 0), 100).elapsed, 100);
});

test('G5 | keyboard form, example focus, 200-character input, Korean IME and duplicate submission', async t => {
  const select = html.match(/<select id="count">/);
  assert.ok(select && html.includes('for="count"') && html.includes('for="topic"'));
  assert.match(html, /type="submit"/);
  assert.match(css, /focus-visible[^}]+outline: 3px solid var\(--mint\)/);
  assert.equal(submits({ key: 'Enter', isComposing: true }), false);
  assert.equal(submits({ key: 'Enter', keyCode: 229 }), false);
  assert.equal(submits({ key: 'Enter', metaKey: true }), false);
  assert.equal(submits({ key: 'Tab' }), false);
  assert.equal(submits({ key: 'Enter' }), true);
});

function mockPage(t, browser = {}) {
  class Control extends EventTarget {
    style = { setProperty(key, value) { this[key] = value; } };
    classes = new Set();
    classList = { toggle: (name, on) => on ? this.classes.add(name) : this.classes.delete(name) };
    hidden = false;
    value = '';
    children = [];
    focus() { this.focused = true; document.activeElement = this; }
    blur() {
      if (document.activeElement !== this) return;
      document.activeElement = document.body;
      this.dispatchEvent(new Event('blur'));
    }
    select() { this.selectionStart = 0; this.selectionEnd = this.value.length; }
    append(...items) {
      for (const item of items) {
        this.children.push(item);
        item.parentElement = this;
        if (item.selected) this.value = item.value;
      }
    }
    get firstElementChild() { return this.children[0]; }
    get lastElementChild() { return this.children.at(-1); }
    prepend(item) { this.children.unshift(item); }
    setAttribute(name, value) { this[name] = value; }
    removeAttribute(name) { delete this[name]; }
    remove() { this.parentElement.children = this.parentElement.children.filter(item => item !== this); }
    insertAdjacentHTML(_, markup) { this.append(Object.assign(new Control(), { markup })); }
    getBoundingClientRect() { return { left: 0, top: 0, width: 1382, height: 734 }; }
    getClientRects() { return []; }
    replaceChildren(...items) { this.children.length = 0; this.append(...items); }
    setCustomValidity(value) { this.validity = value; }
    requestSubmit() { this.dispatchEvent(new Event('submit', { cancelable: true })); }
  }
  const controls = Object.fromEntries(Array.from(html.matchAll(/ id="([\w-]+)"[^>]*>/g), m => {
    const element = new Control();
    element.hidden = m[0].includes('hidden');
    return [m[1], element];
  }));
  const examples = Array.from(html.matchAll(/<button type="button">(.+?)<\/button>/g), match =>
    Object.assign(new Control(), { textContent: match[1] }));
  controls.examples.querySelectorAll = () => examples;
  assert.equal(examples.length, 4);
  controls.card.content = { firstElementChild: { cloneNode() {
    const root = new Control();
    const draft = new Control();
    draft.append(new Control());
    const parts = new Map([['.draft', draft]]);
    root.querySelector = name => {
      if (!parts.has(name)) parts.set(name, new Control());
      return parts.get(name);
    };
    return root;
  } } };
  let now = 0;
  let tick;
  const requests = [];
  const mocks = {
    window: { addEventListener() {}, EventSource: Stream, fetch: async (_, options) => {
      requests.push(JSON.parse(options.body));
      return { ok: true };
    }, ...browser },
    document: { getElementById: id => controls[id], querySelector: () => ({ content: '' }),
      createElement: () => new Control(), createElementNS: () => new Control() },
    Option: class { constructor(_text, value, _, selected) { Object.assign(this, { value, selected }); } },
    requestAnimationFrame: callback => { tick = callback; return 1; },
    performance: { now: () => now },
  };
  for (const [key, value] of Object.entries(mocks)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original);
      else delete globalThis[key];
    });
    globalThis[key] = value;
  }
  runApp();
  return {
    controls, examples, requests, tick: () => tick(), setNow: time => { now = time; },
    hello: fields => Stream.current.send('hello', JSON.stringify({ ...fixture('normal')[0].event, ...fields })),
  };
}

test('G5 | start form, keyboard, host flow and focus after completion', async t => {
  const { controls, examples, requests, setNow, tick } = mockPage(t);
  Stream.current.send('hello', JSON.stringify(fixture('normal')[0].event));
  const { count, topic, create } = controls;
  assert.equal(count.value, '10');
  assert.deepEqual(count.children.map(o => Number(o.value)), Array.from({ length: 18 }, (_, i) => i + 3));
  assert.equal(create.disabled, false);
  assert.equal(document.activeElement, topic);
  for (const button of examples) {
    button.dispatchEvent(new Event('click'));
    assert.ok(topic.focused);
    assert.equal(topic.value, button.textContent);
  }
  topic.value = '가'.repeat(200);
  topic.dispatchEvent(new Event('input'));
  assert.equal(controls.counter.textContent, '200 / 200');
  count.value = '20';
  const enter = composing => Object.assign(new Event('keydown', { cancelable: true }), { key: 'Enter', isComposing: composing });
  topic.dispatchEvent(enter(true));
  assert.equal(requests.length, 0);
  for (let i = 0; i < 20; i++) topic.dispatchEvent(enter(false));
  await Promise.resolve();
  assert.deepEqual(requests, [{ topic: topic.value, count: 20 }]);
  Stream.current.send('hello', JSON.stringify(fixture('host')[0].event));
  assert.equal(controls.form.hidden, true);
  assert.equal(controls.host.hidden, false);
  assert.ok(controls.notice.textContent.includes('에이전트'));
  const records = fixture('host');
  function playTo(time) {
    while (records.length && records[0].at <= time) {
      const { at, event } = records.shift();
      setNow(at);
      Stream.current.send(event.type, JSON.stringify(event), event.seq ? event.runId + ':' + event.seq : '');
    }
    setNow(time);
    tick();
  }
  playTo(0);
  assert.equal(controls.status.focused, undefined);
  assert.equal(controls.workspace.hidden, false);
  assert.equal(controls.cards.children.length, 10);
  playTo(4450);
  assert.equal(controls.pointers.children.length, 20);
  assert.equal(controls.actions.hidden, true);
  playTo(9300);
  assert.equal(controls.actions.hidden, true);
  const elapsed = controls.timer.textContent;
  playTo(9839);
  assert.equal(controls.actions.hidden, true);
  playTo(9840);
  assert.equal(controls.timer.textContent, elapsed);
  assert.match(document.title, /완성/);
  assert.equal(controls.download.focused, undefined);
  assert.equal(controls.actions.hidden, false);
  assert.equal(controls.status.textContent, '10장 완성');
  assert.match(controls.download.href, /deck\.html\?download=1$/);
  assert.match(controls.cards.children[8].href, /deck\.html#9$/);
  const first = controls.cards.children[0].querySelector('.picture').innerHTML;
  playTo(10400);
  assert.equal(controls.actions.hidden, true);
  assert.equal(controls.status.textContent, '9 / 10장');
  assert.ok(controls.cards.children[0].querySelector('.check').hidden);
  playTo(12200);
  playTo(13000);
  assert.equal(controls.cards.children[0].querySelector('.picture').innerHTML, first);
  assert.equal(controls.status.textContent, '10장 완성');
  controls.new.dispatchEvent(new Event('click'));
  assert.equal(controls.workspace.hidden, true);
  assert.equal(controls.host.hidden, false);

  // Repeat the walk in user-driven mode to check the focus handoff.
  const queueRun = id => {
    records.push(...fixture('normal').map(({ at, event }) => ({
      at, event: event.runId ? { ...event, runId: id } : event,
    })));
  };
  queueRun('user-started');
  playTo(0);
  assert.equal(document.activeElement, controls.status);
  playTo(9010);
  assert.equal(controls.actions.hidden, true);
  playTo(9750);
  assert.equal(document.activeElement, controls.download);
  controls.new.dispatchEvent(new Event('click'));
  assert.equal(document.activeElement, topic);
  queueRun('hidden');
  playTo(0);
  document.hidden = true;
  playTo(20100);
  document.hidden = false;
  assert.match(document.title, /완성/);
  assert.equal(controls.timer.textContent, '0:09.1');
  assert.equal(controls.actions.hidden, false);
  controls.new.dispatchEvent(new Event('click'));
  queueRun('manual-cancel');
  playTo(1700);
  assert.equal(controls.cancel.hidden, false);
  const cancellations = [];
  window.fetch = async (path, options) => {
    cancellations.push([path, options.method]);
    return { ok: true };
  };
  controls.cancel.dispatchEvent(new Event('click'));
  controls.cancel.dispatchEvent(new Event('click'));
  assert.deepEqual(cancellations, [['/api/runs/manual-cancel/cancel', 'POST']]);
  Stream.current.send('run.cancelled', '{"runId":"manual-cancel","t":1800}', 'manual-cancel:201');
  tick();
  assert.equal(controls.cancel.hidden, true);
  assert.equal(controls.back.hidden, false);
  controls.back.dispatchEvent(new Event('click'));
  records.length = 0;
  queueRun('server-lost');
  playTo(2500);
  Stream.current.send('hello', JSON.stringify(fixture('normal')[0].event));
  tick();
  assert.equal(controls.back.hidden, false);
  assert.match(controls.error.textContent, /서버/);
  assert.ok(controls.notice.hidden && controls.connection.hidden);
  controls.back.dispatchEvent(new Event('click'));
  assert.equal(controls.workspace.hidden, true);
});

test('development page | self-contained module graph with the replay transport installed first', () => {
  const page = preview();
  assert.match(page, /id="workspace"/);
  assert.doesNotMatch(page, /__UAS_TOKEN__|(?:href|src)="(?!data:)/);
  const scripts = Array.from(page.matchAll(/<script type="module" src="([^"]+)"/g), m => m[1]);
  const decode = uri => Buffer.from(uri.split(',')[1], 'base64').toString('utf8');
  assert.equal(scripts.length, 2);
  assert.match(decode(scripts[0]), /window\.EventSource = class/);
  assert.match(decode(scripts[1]), /function runApp/);
  function checkModule(uri) {
    assert.match(uri, /^data:text\/javascript;base64,/);
    const source = decode(uri);
    for (const match of source.matchAll(/from '([^']+)'/g)) checkModule(match[1]);
  }
  scripts.forEach(checkModule);
});

test('G3 | terminal SSE errors create exactly one new stream after 1, 2, 4, 8, 8 s and reset on hello', t => {
  const timers = new Map();
  const received = [];
  let id = 0;
  t.mock.method(globalThis, 'setTimeout', (fn, ms) => {
    timers.set(++id, { fn, ms });
    return id;
  });
  t.mock.method(globalThis, 'clearTimeout', key => timers.delete(key));
  const close = connect(event => received.push(event.type), Stream);
  for (const ms of [1000, 2000, 4000, 8000, 8000, 1000]) {
    const stream = Stream.current;
    if (received.length === 5) stream.send('hello', JSON.stringify(fixture('normal')[0].event));
    stream.readyState = Stream.CLOSED;
    stream.onerror();
    stream.onerror();
    assert.equal(timers.size, 1);
    const timer = timers.get(id);
    assert.equal(timer.ms, ms);
    timers.delete(id);
    timer.fn();
    assert.notEqual(Stream.current, stream);
  }
  assert.equal(received.filter(type => type === 'gone').length, 6);
  close();
  assert.equal(timers.size, 0);
});

test('G3 | cancellation is a token-authenticated POST and failed requests are recoverable', async () => {
  const result = await cancelRun(async (path, options) => {
    assert.equal(path, '/api/runs/a%2Fb/cancel');
    assert.equal(options.method, 'POST');
    assert.ok('X-UAS-Token' in options.headers);
    return { ok: true };
  }, '', 'a/b');
  assert.equal(result, '');
  assert.match(await cancelRun(undefined, '', 'deck'), /취소하지 못했습니다/);
  const state = reduce(initialState(), { type: 'cancel' }, 0);
  assert.equal(state.cancelling, true);
  assert.equal(reduce(state, { type: 'failed', message: '실패' }, 20).cancelling, false);
});

test('A15 | sample and live animations have static fallbacks, SVG draws skip dashed strokes', () => {
  assert.match(html, /Ultra<b>AI<\/b>Slide/);
  assert.equal((html.match(/class="sample-tip /g) ?? []).length, 3);
  assert.match(css, /#status:focus \{ outline: none/);
  assert.match(css, /\.card\.active \.uas-el:not\(\[data-group="head"\]/);
  assert.match(css, /:is\(line, path\):not\(\[stroke-dasharray\]\)/);
  assert.doesNotMatch(css, /\[pathLength/);
  assert.match(css, /stroke-dashoffset: 1;.*stroke-dashoffset: 0;/);
  assert.match(css, /animation: sweep 260ms/);
  assert.match(css, /prefers-reduced-motion: reduce[^@]*animation: none !important/);
});

test('startup | provisional host stays editable, queued Enter sends the latest topic and count exactly once', t => {
  const { controls, hello, requests, setNow } = mockPage(t);
  const { topic, count, create, preparing, host, form } = controls;
  hello({ starting: true, engine: 'host' });
  assert.equal(host.hidden, true);
  assert.equal(form.hidden, false);
  assert.equal(create.disabled, false);
  assert.match(preparing.textContent, /준비하고 있습니다/);
  assert.equal(document.activeElement, topic);
  setNow(100);
  topic.value = '거리 사진';
  topic.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key: 'Enter' }));
  assert.match(preparing.textContent, /바로 만들겠습니다/);
  assert.equal(create.disabled, true);
  form.requestSubmit();
  hello({ starting: true, engine: 'claude' });
  assert.equal(requests.length, 0);
  topic.value = '거리 사진 전시 제안';
  topic.dispatchEvent(new Event('input'));
  count.value = '14';
  count.focus();
  setNow(900);
  hello({ starting: false, engine: 'codex' });
  hello({ starting: false, engine: 'codex' });
  assert.equal(document.activeElement, count);
  assert.equal(topic.value, '거리 사진 전시 제안');
  assert.equal(preparing.hidden, true);
  assert.deepEqual(requests, [{ topic: '거리 사진 전시 제안', count: 14 }]);
});

test('startup | no submission without a press and no POST if the final engine is host', t => {
  const { controls, hello, requests } = mockPage(t);
  const { topic, form, create } = controls;
  hello({ starting: true, engine: 'codex' });
  topic.value = '밤의 도시 산책';
  topic.focus();
  hello({ starting: false, engine: 'codex' });
  assert.equal(document.activeElement, topic);
  assert.equal(create.disabled, false);
  assert.equal(requests.length, 0);
  hello({ starting: true, engine: 'codex' });
  form.requestSubmit();
  hello({ starting: false, engine: 'host', notice: { code: 'host', message: '채팅으로 계속합니다.' } });
  assert.equal(requests.length, 0);
  assert.equal(controls.preparing.hidden, true);
  assert.equal(controls.host.hidden, false);
  assert.equal(form.hidden, true);
  assert.equal(controls['host-topic'].value, '밤의 도시 산책');
  assert.equal(topic.value, '밤의 도시 산책');
  assert.equal(controls.notice.textContent, '채팅으로 계속합니다.');
});

test('startup | an empty edit cancels the queued request and keeps the form usable', t => {
  const { controls, hello, requests } = mockPage(t);
  hello({ starting: true });
  controls.topic.value = '사진 공모전';
  controls.form.requestSubmit();
  controls.topic.value = '  ';
  hello({ starting: false });
  assert.equal(requests.length, 0);
  assert.match(controls.error.textContent, /주제를 입력/);
  assert.equal(controls.create.disabled, false);
});

test('startup | early HTTP 409 starting waits for the ready hello', async t => {
  const { controls, requests, hello } = mockPage(t);
  hello({ starting: false });
  const ready = window.fetch;
  window.fetch = async () => ({ ok: false, json: async () => ({ error: { code: 'starting' } }) });
  controls.topic.value = '밤길';
  controls.form.requestSubmit();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(controls.preparing.hidden, false);
  assert.equal(controls.error.hidden, true);
  window.fetch = ready;
  hello({ starting: false });
  assert.deepEqual(requests, [{ topic: '밤길', count: 10 }]);
});

test('startup | the ready hello can arrive before a delayed 409 starting response', async t => {
  const { controls, requests, hello } = mockPage(t);
  hello({ starting: false });
  const ready = window.fetch;
  window.fetch = async () => ({ ok: false, json: async () => ({ error: { code: 'starting' } }) });
  controls.topic.value = '도시 야경';
  controls.form.requestSubmit();
  window.fetch = ready;
  hello({ starting: false });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(controls.preparing.hidden, true);
  assert.deepEqual(requests, [{ topic: '도시 야경', count: 10 }]);
});

test('startup | ready metadata preserves the board and focus, then a failure shows one recovery instruction', t => {
  const { controls, hello, tick } = mockPage(t);
  hello({ starting: true, engine: 'claude' });
  const { event } = fixture('normal')[1];
  Stream.current.send('run.start', JSON.stringify(event), event.runId + ':1');
  tick();
  const card = controls.cards.children[0];
  controls.cancel.focus();
  hello({ starting: false, engine: 'codex' });
  tick();
  assert.equal(controls.cards.children[0], card);
  assert.equal(document.activeElement, controls.cancel);
  assert.equal(controls.back.hidden, true);
  Stream.current.send('run.error', JSON.stringify({ runId: event.runId, t: 90, code: 'limit' }), event.runId + ':2');
  tick();
  assert.match(controls.error.textContent, /Codex 사용 한도.*다른 엔진/);
  assert.equal(controls.error.textContent.match(/주십시오/g).length, 1);
  assert.equal(controls.back.hidden, false);
});

for (const count of [3, 10, 20]) {
  test(`finish | ${count} cards, 60 Hz paints, buttons fully visible within 700 ms of last scene`, t => {
    const { controls, setNow, tick } = mockPage(t);
    const events = fixture('normal', count);
    const end = events.at(-1).at;
    const last = events.at(-2).at;
    const paint = now => {
      while (events.length && events[0].at <= now) {
        const { at, event } = events.shift();
        setNow(at);
        Stream.current.send(event.type, JSON.stringify(event), event.seq ? event.runId + ':' + event.seq : '');
      }
      setNow(now);
      tick();
    };
    paint(last);
    assert.ok(controls.actions.hidden);
    paint(end);
    const timer = controls.timer.textContent;
    assert.ok(controls.actions.hidden);
    const offsets = controls.cards.children.map(card => parseFloat(card.style['--sweep']));
    assert.equal(offsets[0], last - end);
    const delay = offsets.at(-1) + 260 + 120;
    let elapsed = 0;
    while (controls.actions.hidden && elapsed < 700) {
      elapsed += 1000 / 60;
      paint(end + elapsed);
    }
    assert.equal(controls.actions.hidden, false);
    assert.ok(elapsed >= delay && elapsed < delay + 17);
    assert.equal(controls.timer.textContent, timer);
    const duration = parseFloat(controls.actions.style['--arrival']);
    const total = end - last + elapsed + duration;
    assert.ok(duration > 0 && total <= 700);
    assert.match(css, /animation: arrival var\(--arrival\)/);
    t.diagnostic(`${count} cards: ${total.toFixed(1)} ms including entrance`);
  });
}

test('G3 | a 403 reloads once with just the editable topic and count, without repeating the POST', async t => {
  const saved = new Map();
  let reloads = 0;
  let posts = 0;
  const browser = {
    location: { reload() { reloads++; } },
    sessionStorage: {
      setItem(key, value) { saved.set(key, value); },
      getItem(key) { return saved.get(key); },
      removeItem(key) { saved.delete(key); },
    },
    fetch: async () => { posts++; return { ok: false, status: 403 }; },
  };
  const topic = '시장 골목을 기록하는 방법';
  await t.test('the old page preserves edits before requesting the new token', async page => {
    const { controls, hello } = mockPage(page, browser);
    hello({});
    controls.topic.value = topic;
    controls.count.value = '17';
    controls.form.requestSubmit();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(posts, 1);
    assert.equal(reloads, 1);
    assert.deepEqual([...saved.values()].map(v => JSON.parse(v)), [{ topic, count: 17 }]);
  });
  await t.test('the new page consumes the saved form once and handles another rejection in place', async page => {
    const { controls, hello } = mockPage(page, browser);
    hello({ starting: true });
    hello({ starting: false });
    assert.equal(saved.size, 0);
    assert.equal(controls.topic.value, topic);
    assert.equal(controls.count.value, '17');
    assert.match(controls.notice.textContent, /복원했습니다/);
    assert.equal(posts, 1);
    controls.create.focus();
    controls.form.requestSubmit();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(posts, 2);
    assert.equal(reloads, 1);
    assert.equal(saved.size, 0);
    assert.match(controls.error.textContent, /요청을 거부했습니다/);
    assert.equal(controls.create.disabled, false);
    assert.equal(document.activeElement, controls.topic);
  });
});

test('G3 | denied session storage keeps the live form intact on a 403', async t => {
  const { controls, hello } = mockPage(t, {
    location: { reload() { assert.fail('must preserve the draft before reloading'); } },
    sessionStorage: { setItem() { throw new Error('unavailable'); } },
    fetch: async () => ({ status: 403, ok: false }),
  });
  hello({});
  controls.topic.value = '계절별 강수량';
  controls.form.requestSubmit();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(controls.topic.value, '계절별 강수량');
  assert.equal(controls.create.disabled, false);
  assert.match(controls.error.textContent, /서버 주소/);
});

test('G5 | back restores the original count and selects the topic after cancellation or error', t => {
  const { controls, hello, tick } = mockPage(t);
  hello({});
  for (const type of ['run.cancelled', 'run.error']) {
    const start = { ...fixture('normal', 14)[1].event, runId: type, topic: '공원 산책 ' + type.length };
    const send = (name, data, seq) => Stream.current.send(name,
      JSON.stringify({ ...data, runId: start.runId }), start.runId + ':' + seq);
    send('run.start', start, 1);
    send('outline.done', { count: 12 }, 2);
    tick();
    controls.cancel.focus();
    send(type, { code: 'timeout' }, 3);
    tick();
    assert.equal(controls.back.hidden, false);
    assert.equal(document.activeElement, controls.back);
    assert.equal(controls.status.textContent, '작업 중단');
    controls.back.dispatchEvent(new Event('click'));
    assert.equal(controls.topic.value, start.topic);
    assert.equal(controls.count.value, '14');
    assert.equal(document.activeElement, controls.topic);
    assert.equal(controls.topic.selectionStart, 0);
    assert.equal(controls.topic.selectionEnd, start.topic.length);
  }
  for (const { event } of fixture('restored')) {
    Stream.current.send(event.type, JSON.stringify(event), event.seq ? event.runId + ':' + event.seq : '');
  }
  tick();
  controls.new.dispatchEvent(new Event('click'));
  assert.equal(controls.topic.value, '');
});

for (const run of [null, { id: 'different', elapsedMs: 0, status: 'running' }]) {
  test('G3 | a restart invalidates all finished links, replacement ' + (run?.id ?? 'missing'), t => {
    const { controls, hello, tick } = mockPage(t);
    const records = fixture('restored');
    for (const { event } of records) {
      Stream.current.send(event.type, JSON.stringify(event), event.seq ? event.runId + ':' + event.seq : '');
    }
    tick();
    const targets = [controls.download, controls.present, controls.pptx, controls.print, ...controls.cards.children];
    hello({ run: records[0].event.run });
    tick();
    assert.ok(targets.every(node => node.href));
    controls.download.focus();
    hello({ run });
    assert.ok(targets.every(node => !node.href));
    if (run) Stream.current.send('run.start', JSON.stringify({ ...records[1].event, runId: run.id }), run.id + ':1');
    tick();
    assert.equal(controls.actions.hidden, true);
    assert.equal(controls.back.hidden, false);
    assert.match(controls.error.textContent, /서버가 다시 시작.*링크/);
    assert.equal(controls.status.textContent, '연결 해제');
    assert.equal(document.activeElement, controls.back);
    controls.back.dispatchEvent(new Event('click'));
    assert.equal(controls.topic.value, records[1].event.topic);
  });
}

test('startup | queued click returns focus and waits for the final composed syllable exactly once', async t => {
  const { controls, hello, requests } = mockPage(t);
  const { form, topic, create } = controls;
  hello({ starting: true });
  topic.value = '도시 산';
  create.focus();
  form.requestSubmit();
  assert.equal(document.activeElement, topic);
  topic.dispatchEvent(new Event('compositionstart'));
  topic.value += 'ㅊ';
  hello({ starting: false });
  hello({ starting: false });
  assert.equal(requests.length, 0);
  assert.equal(controls.preparing.hidden, false);
  assert.equal(controls.preparing.textContent, '준비가 끝나면 바로 만들겠습니다.');
  topic.dispatchEvent(new Event('compositionend'));
  topic.value = '도시 산책';
  topic.dispatchEvent(new Event('input'));
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.deepEqual(requests, [{ topic: '도시 산책', count: 10 }]);
  assert.equal(controls.preparing.hidden, true);
});

test('start | the sample holds every shape for the first 2.5 seconds with all three tips in phase', () => {
  const shapes = {
    moon: [6, 88], water: [6, 88], 'route-one': [15, 87], 'route-two': [15, 87],
    'stop-one': [6, 88], 'stop-two': [6, 88], body: [6, 88], lens: [6, 71],
  };
  for (const [name, [start, end]] of Object.entries(shapes)) {
    const rule = css.split('.sample .' + name + ' {')[1].split('}')[0];
    const phase = -parseFloat(rule.split('animation-delay:')[1]);
    assert.ok(phase >= start * .09 && phase + 2.5 <= end * .09, name);
  }
  assert.match(css, /\.sample \.sample-tip \{ animation-delay: -5\.6s; \}/);
  for (const name of ['city', 'walk', 'photo']) assert.ok(css.includes('animation: ' + name + ' 9s'));
  assert.match(css, /prefers-reduced-motion: reduce[^@]*animation: none !important/);
});

test('A14 | the working title settles as the empty cards light up until the first real outline', t => {
  const { controls, setNow, tick, hello } = mockPage(t);
  const records = fixture('normal');
  const start = records[1].event;
  hello({});
  Stream.current.send('run.start', JSON.stringify(start), start.runId + ':1');
  const lit = [];
  for (let at = 0; at <= 1100; at += 165) {
    setNow(at);
    tick();
    const cards = controls.cards.children;
    lit.push(cards.findIndex(card => card.classes.has('scanning')));
    assert.equal(cards.filter(card => card.classes.has('scanning')).length, 1);
    const drafts = cards.map(card => card.querySelector('.draft').firstElementChild.textContent);
    assert.ok(drafts[0] && start.topic.startsWith(drafts[0]));
    if (at > 720) assert.equal(drafts[0], start.topic);
    assert.ok(drafts.slice(1).every(text => !text));
  }
  assert.deepEqual(lit, [0, 1, 2, 3, 4, 5, 6]);
  const partial = records.find(record => record.event.type === 'outline.partial');
  setNow(partial.at);
  Stream.current.send('outline.partial', JSON.stringify(partial.event), start.runId + ':3');
  tick();
  assert.ok(controls.cards.children.every(card => !card.classes.has('scanning')));
  assert.match(css, /\.card\.scanning::before \{ opacity: 1/);
  const state = reduce(initialState(), start, 0);
  assert.equal(frameAt(state, 880, true).scanning, 0);
});

function inputClock(t, setNow) {
  let time = 0;
  let id = 0;
  const timers = new Map();
  t.mock.method(globalThis, 'setTimeout', (callback, delay) => {
    timers.set(++id, { callback, due: time + delay });
    return id;
  });
  t.mock.method(globalThis, 'clearTimeout', key => timers.delete(key));
  return until => {
    while (timers.size) {
      const [key, timer] = [...timers.entries()].sort((a, b) => a[1].due - b[1].due)[0];
      if (timer.due > until) break;
      timers.delete(key);
      setNow(time = timer.due);
      timer.callback();
    }
    setNow(time = until);
  };
}

for (const endOnBlur of [true, false]) {
  test('startup | idle Hangul commits once after 1200 ms, blur sends compositionend: ' + endOnBlur, t => {
    const { controls, requests, hello, setNow } = mockPage(t);
    const advance = inputClock(t, setNow);
    const { topic, form, count, preparing, create } = controls;
    let blurs = 0;
    topic.addEventListener('blur', () => {
      blurs++;
      if (endOnBlur) {
        topic.dispatchEvent(new Event('compositionend'));
        topic.value = '달빛 산책';
        topic.dispatchEvent(new Event('input'));
      }
    });
    hello({ starting: true });
    topic.value = '달빛';
    form.requestSubmit();
    topic.dispatchEvent(new Event('compositionstart'));
    topic.value += ' 사';
    hello({ starting: false });
    assert.equal(preparing.textContent, '준비가 끝나면 바로 만들겠습니다.');
    assert.equal(preparing.hidden, false);
    assert.equal(create.disabled, true);
    advance(1199);
    assert.equal(blurs, 0);
    topic.value = endOnBlur ? '달빛 산채' : '달빛 산책';
    topic.dispatchEvent(new Event('input'));
    count.value = '13';
    advance(1800);
    hello({ starting: false });
    advance(2398);
    assert.equal(blurs, 0);
    assert.equal(requests.length, 0);
    assert.equal(preparing.hidden, false);
    advance(2399);
    assert.equal(blurs, 1);
    assert.equal(preparing.hidden, true);
    assert.deepEqual(requests, [{ topic: '달빛 산책', count: 13 }]);
    topic.dispatchEvent(new Event('compositionend'));
    topic.dispatchEvent(new Event('input'));
    hello({ starting: false });
    advance(5000);
    assert.equal(blurs, 1);
    assert.equal(requests.length, 1);
  });
}

test('startup | IME updates reset idle time and a blur reverting to the prefix retains the final syllable', t => {
  const { controls, requests, hello, setNow } = mockPage(t);
  const advance = inputClock(t, setNow);
  const { topic, form } = controls;
  hello({ starting: true });
  topic.value = '밤 산';
  form.requestSubmit();
  topic.dispatchEvent(new Event('compositionstart'));
  hello({ starting: false });
  advance(1000);
  topic.value = '밤 산책';
  topic.dispatchEvent(new Event('compositionupdate'));
  topic.addEventListener('blur', () => {
    topic.value = '밤 산';
    topic.dispatchEvent(new Event('compositionend'));
  });
  advance(2199);
  assert.equal(requests.length, 0);
  advance(2200);
  assert.deepEqual(requests, [{ topic: '밤 산책', count: 10 }]);
});

test('startup | another composition cancels a pending commit and host takeover cancels idle submission', t => {
  const { controls, requests, hello, setNow } = mockPage(t);
  const advance = inputClock(t, setNow);
  const { topic, form } = controls;
  hello({ starting: true });
  topic.value = '밤 산책';
  form.requestSubmit();
  topic.dispatchEvent(new Event('compositionstart'));
  hello({ starting: false });
  advance(400);
  topic.dispatchEvent(new Event('compositionend'));
  topic.dispatchEvent(new Event('compositionstart'));
  advance(1500);
  assert.equal(requests.length, 0);
  hello({ starting: false, engine: 'host' });
  advance(5000);
  assert.equal(requests.length, 0);
  assert.equal(controls.preparing.hidden, true);
  assert.equal(controls.form.hidden, true);
});

for (const mode of ['normal', 'reduced', 'restored']) {
  test('G5 | title waits for the moving wordmark only on animated starts, ' + mode, t => {
    const { controls, tick } = mockPage(t, { matchMedia: () => ({ matches: mode === 'reduced' }) });
    const effects = [];
    for (const id of ['brand', 'board', 'title']) {
      controls[id].animate = (frames, options) => effects.push({ id, frames, options });
    }
    const records = fixture(mode === 'restored' ? 'restored' : 'normal');
    for (const { event } of records.slice(0, 2)) {
      Stream.current.send(event.type, JSON.stringify(event), event.seq ? event.runId + ':' + event.seq : '');
    }
    tick();
    tick();
    if (mode !== 'normal') return assert.deepEqual(effects, []);
    assert.deepEqual(effects.map(effect => effect.id), ['brand', 'board', 'title']);
    const title = effects[2];
    assert.deepEqual(title.frames, [{ opacity: 0 }, { opacity: 1 }]);
    assert.equal(title.options.delay, 220);
    assert.equal(title.options.duration, 160);
    assert.equal(title.options.fill, 'backwards');
    assert.equal(controls.title.textContent, records[1].event.topic);
  });
}

function sendEvent(event) {
  const { type, seq, ...data } = event;
  Stream.current.send(type, JSON.stringify(data), seq ? data.runId + ':' + seq : '');
}

// Count assignments, even when the assigned strings would be equal.
function watchWrites(node, property) {
  const writes = [];
  let value = node[property];
  Object.defineProperty(node, property, {
    get() { return value; },
    set(next) { value = next; writes.push(value); },
    configurable: true,
  });
  return writes;
}

function editPage(t, browser) {
  const page = mockPage(t, browser);
  const records = fixture('edit', 3);
  const [finish, start, done] = records.slice(-3).map(r => r.event);
  for (const { at, event } of records.slice(0, -2)) {
    page.setNow(at);
    sendEvent(event);
  }
  page.tick();
  page.setNow(finish.t + 700);
  page.tick();
  const { controls } = page;
  assert.equal(controls.actions.hidden, false);
  assert.equal(controls.status.textContent, '3장 완성');
  const cards = controls.cards.children.slice();
  const pictures = cards.map(card => card.querySelector('.picture'));
  const announcements = watchWrites(controls.edit, 'textContent');
  function step(event, at) {
    page.setNow(at);
    sendEvent(event);
    page.tick();
  }
  return { ...page, cards, pictures, announcements, finish, start, done,
    begin: () => step(start, finish.t + 701),
    end: (event = done) => step(event, event.t),
  };
}

test('A20 | two polite announcements, one SVG write per changed card, no focus, check or link churn', t => {
  const { controls, cards, pictures, begin, end, done, announcements, tick } = editPage(t);
  const { timer, status, download, present, pptx, print, actions, pointers } = controls;
  assert.match(html, /<header>[\s\S]*id="edit" role="status" aria-live="polite" aria-atomic="true"><\/p>\s*<p id="status"/);
  assert.match(css, /\.picture\.edited::after\s*{[^}]*pointer-events: none;[^}]*animation: edited 520ms/);
  assert.match(css, /@keyframes edited { 25% { opacity: 1; } }/);
  const writes = pictures.map(picture => watchWrites(picture, 'innerHTML'));
  const links = [...cards, download, present, pptx, print];
  const hrefs = links.map(link => watchWrites(link, 'href'));
  const unchanged = [watchWrites(timer, 'textContent'), watchWrites(status, 'textContent'), watchWrites(actions, 'hidden')];
  const elapsed = timer.textContent;
  const title = document.title;
  cards[2].focus();
  begin();
  assert.equal(document.activeElement, cards[2]);
  assert.equal(controls.edit.textContent, '문장을 다듬고 있습니다');
  assert.equal(actions.hidden, false);
  assert.match(download.href, /deck\.html\?download=1$/);
  assert.deepEqual(writes.map(a => a.length), [0, 0, 0]);
  tick();
  end();
  end(); // Duplicate delivery cannot retrigger a presentation or announcement.
  tick();
  assert.deepEqual(announcements, ['문장을 다듬고 있습니다', '2장을 다듬었습니다']);
  assert.deepEqual(writes.map(a => a.length), [1, 0, 1]);
  assert.deepEqual(pictures.map(p => p.classes.has('edited')), [true, false, true]);
  for (const { n, title } of done.slides) {
    const card = controls.cards.children[n - 1];
    assert.equal(card, cards[n - 1]);
    assert.equal(card.querySelector('.picture'), pictures[n - 1]);
    assert.ok(pictures[n - 1].innerHTML.includes(title));
    assert.equal(card.querySelector('.caption').textContent, n + '장 ' + title);
    assert.ok(card.querySelector('.check').hidden);
    assert.equal(card.classes.has('active'), false);
  }
  assert.ok(pointers.children.every(node => node.hidden));
  assert.equal(document.activeElement, cards[2]);
  assert.equal(document.title, title);
  assert.equal(timer.textContent, elapsed);
  assert.equal(status.textContent, '3장 완성');
  assert.ok([...hrefs, ...unchanged].every(a => a.length === 0));
  download.dispatchEvent(new Event('click'));
  tick();
  assert.equal(announcements.length, 2);
  assert.equal(controls.edit.textContent, '2장을 다듬었습니다');
});

for (const id of ['download', 'present', 'pptx', 'print', 'card', 'middle-click']) {
  test('A20 | using ' + id + ' before edit.done offers the revised version without opening another window', t => {
    const { controls, cards, begin, end, announcements, requests } = editPage(t, {
      open() { assert.fail('unexpected popup'); },
      location: { reload() { assert.fail('unexpected reload'); } },
    });
    const link = id === 'card' || id === 'middle-click' ? cards[1] : controls[id];
    link.focus();
    if (id !== 'download') begin();
    const click = id === 'middle-click' ? Object.assign(new Event('auxclick', { cancelable: true }), { button: 1 })
      : new Event('click', { cancelable: true });
    assert.equal(link.dispatchEvent(click), true);
    if (id === 'download') begin(); // Even a click just before edit.start counts.
    if (id !== 'middle-click') assert.equal(link.dispatchEvent(new Event('click', { cancelable: true })), true);
    end();
    assert.deepEqual(announcements, ['문장을 다듬고 있습니다', '다듬은 버전으로 다시 받을 수 있습니다']);
    assert.equal(controls.edit['aria-live'], 'polite');
    assert.equal(link.dispatchEvent(click), true);
    assert.equal(controls.edit.textContent, '2장을 다듬었습니다');
    assert.equal(controls.edit['aria-live'], 'off');
    assert.equal(link.dispatchEvent(click), true);
    assert.equal(announcements.length, 3, 'the revised version cannot be offered again');
    assert.equal(controls.actions.hidden, false);
    assert.equal(document.activeElement, link);
    assert.deepEqual(requests, []);
  });
}

test('A20 | a secondary click alone does not count as a result activation', t => {
  const { cards, begin, end, announcements } = editPage(t);
  begin();
  cards[2].dispatchEvent(Object.assign(new Event('auxclick'), { button: 2 }));
  end();
  assert.equal(announcements.at(-1), '2장을 다듬었습니다');
});

test('A20 | no accepted changes silently clear the live region even after a download', t => {
  const { controls, pictures, begin, end, done, announcements } = editPage(t);
  const writes = pictures.map(p => watchWrites(p, 'innerHTML'));
  const timer = controls.timer.textContent;
  begin();
  controls.download.dispatchEvent(new Event('click'));
  end({ ...done, t: done.t + 38000, slides: [] });
  assert.deepEqual(announcements, ['문장을 다듬고 있습니다', '']);
  assert.ok(writes.every(a => !a.length));
  assert.equal(controls.timer.textContent, timer);
  assert.equal(controls.error.textContent, '');
  assert.equal(controls.actions.hidden, false);
  assert.equal(document.activeElement, controls.download);
});

for (const mode of ['reduced', 'hidden']) {
  test('A20 | ' + mode + ' applies final SVG immediately with no visible highlight', t => {
    const { controls, pictures, begin, done, setNow, tick } = editPage(t, {
      matchMedia: () => ({ matches: mode === 'reduced' }),
    });
    const timer = controls.timer.textContent;
    begin();
    document.hidden = mode === 'hidden';
    setNow(done.t);
    sendEvent(done);
    if (!document.hidden) tick();
    assert.equal(controls.edit.textContent, '2장을 다듬었습니다');
    assert.ok(pictures[0].innerHTML.includes(done.slides[0].title));
    document.hidden = false;
    tick();
    assert.ok(pictures.every(p => !p.classes.has('edited')));
    assert.equal(controls.timer.textContent, timer);
  });
}

for (const during of [true, false]) {
  test('A20 | reload ' + (during ? 'during' : 'after') + ' editing distinguishes replay from live changes', t => {
    const { controls, setNow, tick, hello } = mockPage(t);
    const records = fixture('edit', 3);
    const [finish, start, done] = records.slice(-3).map(r => r.event);
    const seq = during ? start.seq : done.seq;
    const run = { id: finish.runId, status: 'done', elapsedMs: finish.elapsedMs, seq };
    hello({ run });
    const announcements = watchWrites(controls.edit, 'textContent');
    for (const { event } of records.slice(1, seq + 1)) {
      sendEvent(event);
      if (event.seq >= finish.seq) tick();
    }
    const cards = controls.cards.children;
    const primary = controls.download;
    assert.ok(!controls.actions.hidden && !primary.focused);
    assert.ok(!controls.workspace.classes.has('celebrate'));
    assert.ok(cards.every(card => !card.querySelector('.picture').classes.has('edited')));
    assert.equal(controls.timer.textContent, '0:05.9');
    if (during) {
      assert.equal(controls.edit.textContent, '문장을 다듬고 있습니다');
      primary.focus();
      setNow(1000);
      hello({ run: { ...run, seq: done.seq } });
      sendEvent(done);
      tick();
      assert.equal(document.activeElement, primary);
    }
    assert.ok(cards[0].querySelector('.picture').innerHTML.includes(done.slides[0].title));
    assert.ok(cards.every(card => !card.querySelector('.picture').classes.has('edited')));
    assert.equal(controls.timer.textContent, '0:05.9');
    assert.equal(controls.edit.textContent, '2장을 다듬었습니다');
    assert.deepEqual(announcements.filter(Boolean), during
      ? ['문장을 다듬고 있습니다', '2장을 다듬었습니다'] : ['2장을 다듬었습니다']);
  });
}

test('A20 | early edit.done is drawn once on the final build frame and keeps the original action schedule', t => {
  const { controls, setNow, tick } = mockPage(t);
  const records = fixture('burst');
  const base = records.reduce((s, { at, event }) => reduce(s, event, at), initialState());
  const last = Math.max(...base.slides.map(s => s.checkAt));
  for (const { at, event } of records) {
    setNow(at);
    sendEvent(event);
  }
  const [start, done] = fixture('edit').slice(-2).map(r => r.event);
  setNow(301);
  sendEvent({ ...start, t: 301 });
  tick();
  const pictures = controls.cards.children.map(c => c.querySelector('.picture'));
  setNow(302);
  sendEvent({ ...done, t: 302 });
  setNow(last - 1);
  tick();
  assert.equal(controls.edit.textContent, '');
  for (const { n, title } of done.slides) assert.ok(!pictures[n - 1].innerHTML?.includes(title));
  const writes = pictures.map(p => watchWrites(p, 'innerHTML'));
  setNow(last);
  tick();
  assert.equal(controls.edit.textContent, '2장을 다듬었습니다');
  assert.equal(controls.status.textContent, '10장 완성');
  assert.equal(controls.actions.hidden, true);
  const timer = controls.timer.textContent;
  setNow(last + 540);
  tick();
  assert.equal(controls.timer.textContent, timer);
  assert.equal(controls.actions.hidden, false);
  for (const { n, title } of done.slides) {
    assert.equal(writes[n - 1].length, 1);
    assert.ok(writes[n - 1][0].includes(title));
  }
});

for (const reset of ['new topic', 'new run']) {
  test('A20 | ' + reset + ' discards edit state and ignores the earlier run', t => {
    const { controls, begin, done, setNow, tick } = editPage(t);
    begin();
    controls.print.dispatchEvent(new Event('click'));
    if (reset === 'new topic') {
      controls.new.dispatchEvent(new Event('click'));
      sendEvent(done);
      tick();
      assert.equal(controls.edit.textContent, '');
      assert.equal(controls.workspace.hidden, true);
      assert.equal(document.activeElement, controls.topic);
    }
    const next = fixture('edit', 3).slice(1).map(({ event }) => ({ ...event, runId: 'next' }));
    const sendNext = event => {
      setNow(10000 + event.t);
      sendEvent(event);
    };
    sendNext(next[0]);
    sendEvent(done);
    tick();
    assert.equal(controls.edit.textContent, '');
    assert.equal(controls.actions.hidden, true);
    assert.equal(controls.status.textContent, '목차 짜는 중');
    next.slice(1, -1).forEach(sendNext);
    tick();
    assert.equal(controls.edit.textContent, '문장을 다듬고 있습니다');
    sendNext(next.at(-1));
    tick();
    assert.equal(controls.edit.textContent, '2장을 다듬었습니다');
  });
}

test('A20 | the revised-copy hint shortens below 840px and resets silently on use', t => {
  let resize;
  const { controls, cards, begin, end, tick, announcements } = editPage(t, {
    innerWidth: 700,
    addEventListener(type, fn) { if (type === 'resize') resize = fn; },
  });
  begin();
  controls.present.dispatchEvent(new Event('click'));
  cards[2].focus();
  end();
  const short = '새 버전을 받을 수 있습니다';
  const long = '다듬은 버전으로 다시 받을 수 있습니다';
  assert.equal(controls.edit.textContent, short);
  assert.equal(controls.edit['aria-live'], 'polite');
  const title = controls.title.textContent;
  const timer = controls.timer.textContent;
  function at(width, expected) {
    window.innerWidth = width;
    resize();
    tick();
    assert.equal(controls.edit.textContent, expected);
    assert.equal(controls.edit['aria-live'], 'off');
    assert.equal(controls.title.textContent, title);
    assert.equal(controls.timer.textContent, timer);
    assert.equal(document.activeElement, cards[2]);
  }
  at(840, long);
  at(839, short);
  cards[2].dispatchEvent(new Event('click'));
  at(1440, '2장을 다듬었습니다');
  at(480, '2장을 다듬었습니다');
  assert.deepEqual(announcements, ['문장을 다듬고 있습니다', short, long, short, '2장을 다듬었습니다']);
  controls.new.dispatchEvent(new Event('click'));
  assert.equal(controls.edit['aria-live'], 'polite');
});

test('finish | narrow screens keep both rows of actions reserved even in a short window', () => {
  const compact = css.slice(css.indexOf('@media (max-width: 840px)'));
  const row = Number(/nav a, nav button \{ min-height: (\d+)px/.exec(compact)[1]);
  const gap = Number(/nav \{ gap: (\d+)px/.exec(compact)[1]);
  const padding = Number(/footer \{[^}]*padding-block: (\d+)px/.exec(css)[1]);
  const reserved = row * 2 + gap + padding * 2;
  assert.equal(reserved, 118);
  const rules = Array.from(css.matchAll(/@media \(max-(width|height): (\d+)px\) \{([\s\S]*?)\n\}/g));
  function footerHeight(width, height) {
    let value = Number(/footer \{[^}]*min-height: (\d+)px/.exec(css)[1]);
    for (const [, dimension, maximum, body] of rules) {
      const min = /footer \{ min-height: (\d+)px/.exec(body);
      if (min && { width, height }[dimension] <= Number(maximum)) value = Number(min[1]);
    }
    return value;
  }
  for (const w of [375, 480, 599, 600]) {
    for (const h of [560, 720, 760, 900]) assert.equal(footerHeight(w, h), reserved);
  }
  assert.equal(footerHeight(601, 720), 72);
  assert.equal(footerHeight(1440, 900), 86);
});

test('A14 A20 | same-ID restore leaves a complete board in place and accepts lower-numbered host corrections', t => {
  const { controls, cards, pictures, begin, hello, tick, setNow, start } = editPage(t);
  begin();
  assert.equal(controls.edit.textContent, '문장을 다듬고 있습니다');
  const writes = pictures.map(picture => watchWrites(picture, 'innerHTML'));
  const timer = controls.timer.textContent;
  cards[0].focus();
  const source = Stream.current;
  source.onerror();
  const run = { id: start.runId, status: 'done', elapsedMs: 0, seq: 12 };
  setNow(12000);
  hello({ run, engine: 'host' });
  sendEvent(fixture('restored', 3)[1].event);
  tick();
  assert.equal(Stream.current, source);
  assert.equal(controls.edit.textContent, '');
  assert.equal(controls.timer.hidden, true);
  assert.equal(controls.timer.textContent, timer);
  assert.equal(controls.actions.hidden, false);
  assert.equal(document.activeElement, cards[0]);
  assert.ok(writes.every(a => !a.length));
  const host = fixture('host', 3);
  const correction = host.slice(host.findIndex(r => r.event.attempt === 2));
  assert.ok(run.seq + correction.length < start.seq);
  for (const [i, { event }] of correction.entries()) {
    setNow(12000 + event.t);
    sendEvent({ ...event, seq: run.seq + i + 1 });
    tick();
    if (i === 0) {
      assert.equal(controls.status.textContent, '2 / 3장');
      assert.ok(controls.actions.hidden);
    }
  }
  setNow(22000);
  tick();
  assert.deepEqual(writes.map(a => a.length), [0, 0, 1]);
  assert.ok(pictures[2].innerHTML.includes(sampleScene(3, true).title));
  assert.equal(controls.status.textContent, '3장 완성');
  assert.equal(controls.timer.hidden, true);
  assert.equal(controls.actions.hidden, false);
  assert.equal(controls.edit.textContent, '');
});

test('A14 | a lower sequence mid-build gets a complete snapshot even if the native resume only sent hello', t => {
  const { controls, setNow, tick, hello } = mockPage(t);
  const normal = fixture('normal', 3);
  for (const { at, event } of normal.slice(0, -2)) {
    setNow(at);
    sendEvent(event);
  }
  tick();
  assert.ok(controls.actions.hidden);
  const source = Stream.current;
  let closed = 0;
  source.close = () => closed++;
  source.onerror();
  const snapshot = fixture('restored', 3).slice(1).filter(({ event }) =>
    !['outline.partial', 'slide.patch'].includes(event.type));
  const run = { id: normal[1].event.runId, seq: snapshot.length, elapsedMs: 0, status: 'done' };
  assert.ok(run.seq < normal.at(-3).event.seq);
  hello({ run, engine: 'host' });
  const fresh = Stream.current;
  assert.notEqual(fresh, source);
  assert.equal(closed, 1);
  hello({ run, engine: 'host' });
  assert.equal(Stream.current, fresh, 'the clean subscription must not loop');
  source.send('run.error', JSON.stringify({ runId: run.id, t: 0 }), run.id + ':999');
  for (const [i, { event }] of snapshot.entries()) {
    sendEvent({ ...event, seq: i + 1, elapsedMs: 0, t: 0 });
  }
  tick();
  assert.equal(controls.status.textContent, '3장 완성');
  assert.equal(controls.timer.hidden, true);
  assert.equal(controls.actions.hidden, false);
  assert.ok(!controls.workspace.classes.has('celebrate'));
  assert.ok(controls.cards.children[2].querySelector('.picture').innerHTML.includes(sampleScene(3).title));
});

test('A14 A20 | a plain connection drop retains the stream, active edit, clock and original link use', t => {
  const { controls, hello, tick, begin, end, start, finish } = editPage(t);
  begin();
  const timer = controls.timer.textContent;
  controls.pptx.focus();
  controls.pptx.dispatchEvent(new Event('click'));
  const source = Stream.current;
  source.onerror();
  hello({ run: { id: start.runId, seq: start.seq, elapsedMs: finish.elapsedMs, status: 'done' } });
  tick();
  assert.equal(Stream.current, source);
  assert.equal(controls.edit.textContent, '문장을 다듬고 있습니다');
  assert.equal(controls.timer.textContent, timer);
  end();
  assert.equal(controls.edit.textContent, '다듬은 버전으로 다시 받을 수 있습니다');
  assert.equal(controls.timer.textContent, timer);
  assert.equal(document.activeElement, controls.pptx);
});

test('A14 | a normal retry mid-build continues from the missing events without replacing the stream or cards', t => {
  const { controls, setNow, tick, hello } = mockPage(t);
  const records = fixture('normal', 3);
  const split = records.findIndex(({ event }) => event.type === 'slide.done');
  for (const { at, event } of records.slice(0, split)) {
    setNow(at);
    sendEvent(event);
  }
  tick();
  const card = controls.cards.children[0];
  const source = Stream.current;
  source.onerror();
  const missed = records[split].event;
  setNow(missed.t);
  hello({ run: { id: missed.runId, status: 'running', elapsedMs: missed.t, seq: missed.seq } });
  sendEvent(records[split - 1].event);
  sendEvent(missed);
  tick();
  assert.equal(Stream.current, source);
  assert.equal(controls.cards.children[0], card);
  assert.equal(controls.status.textContent, '1 / 3장');
  for (const { at, event } of records.slice(split + 1)) {
    setNow(at);
    sendEvent(event);
  }
  tick();
  setNow(records.at(-1).at + 700);
  tick();
  assert.equal(controls.status.textContent, '3장 완성');
  assert.equal(controls.actions.hidden, false);
  assert.equal(controls.cards.children[0], card);
});

for (const engine of ['mock', 'host']) {
  test('A14 | restored ' + engine + ' deck hides the timer and a new live run shows it again', t => {
    const { controls, setNow, tick } = mockPage(t);
    for (const { event } of fixture('restored', 6)) {
      if (event.type === 'hello') event.engine = engine;
      sendEvent(event);
      if (event.type === 'run.start') {
        tick();
        assert.equal(controls.timer.hidden, true);
      }
    }
    tick();
    assert.equal(controls.timer.hidden, true);
    assert.equal(controls.status.textContent, '6장 완성');
    assert.equal(controls.cards.children.length, 6);
    assert.equal(controls.actions.hidden, false);
    sendEvent({ ...fixture('normal', 6)[1].event, runId: 'new-live' });
    setNow(100);
    tick();
    assert.equal(controls.timer.hidden, false);
    assert.equal(controls.timer.textContent, '0:00.1');
  });
}

for (const status of ['running', 'done']) {
  test('A14 | page reload keeps the timer for a ' + status + ' run of the same server', t => {
    const { controls, hello, setNow, tick } = mockPage(t);
    const events = fixture('normal', 6).slice(1).filter(r => status === 'done' || r.at <= 3000);
    const { runId: id, seq, t: elapsedMs } = events.at(-1).event;
    hello({ run: { id, seq, status, elapsedMs } });
    for (const { event } of events) sendEvent(event);
    tick();
    assert.equal(controls.timer.hidden, false);
    const before = controls.timer.textContent;
    setNow(1000);
    tick();
    assert.equal(controls.timer.hidden, false);
    if (status === 'done') {
      assert.equal(controls.status.textContent, '6장 완성');
      assert.equal(controls.timer.textContent, before);
      assert.equal(before, '0:07.3');
    } else {
      assert.notEqual(controls.timer.textContent, before);
    }
  });
}

function handoffTab() {
  const saved = new Map();
  const browser = { sessionStorage: {
    setItem(key, value) { saved.set(key, value); },
    getItem(key) { return saved.get(key); },
    removeItem(key) { saved.delete(key); },
  } };
  return { saved, browser };
}

test('A14 | a Codex to host handoff keeps a copyable topic through duplicate hello and page reload', async t => {
  const { saved, browser } = handoffTab();
  const draft = '연구 발표 <자료>와 질의응답\n마지막 한글';
  assert.match(html, /<textarea id="host-topic"[^>]*readonly[^>]*aria-label="[^"]+"/);
  await t.test('copy with the keyboard, no silent resubmission or selection reset', page => {
    const { controls, hello, requests } = mockPage(page, browser);
    hello({ engine: 'codex' });
    const { form, topic, host, notice, create } = controls;
    const copy = controls['host-topic'];
    topic.value = draft;
    topic.dispatchEvent(new Event('input'));
    const writes = watchWrites(notice, 'textContent');
    const changes = watchWrites(copy, 'value');
    hello(hostChange());
    assert.ok(form.hidden && create.disabled && !host.hidden && !copy.hidden);
    assert.equal(topic.value, draft);
    assert.equal(copy.value, draft);
    copy.focus();
    copy.dispatchEvent(new Event('focus'));
    assert.equal(copy.selectionStart, 0);
    assert.equal(copy.selectionEnd, draft.length);
    copy.selectionStart = 2;
    hello(hostChange());
    assert.equal(document.activeElement, copy);
    assert.equal(copy.selectionStart, 2);
    assert.deepEqual(changes, [draft]);
    assert.deepEqual(writes, [hostChange().notice.message]);
    form.requestSubmit();
    assert.deepEqual(requests, []);
    assert.deepEqual([...saved.values()], [draft]);
  });
  await t.test('reload in host mode, then a new run clears the tab copy', page => {
    const { controls, hello, requests, tick } = mockPage(page, browser);
    hello(hostChange());
    assert.equal(controls['host-topic'].value, draft);
    assert.equal(controls.notice.textContent, hostChange().notice.message);
    assert.ok(controls.form.hidden && !controls.host.hidden);
    assert.deepEqual(requests, []);
    sendEvent(fixture('host', 3)[1].event);
    tick();
    assert.equal(saved.size, 0);
    assert.ok(!controls.workspace.hidden && controls.start.hidden);
    assert.equal(controls.status.focused, undefined);
  });
});

const isolationNotice = {
  code: 'start-failed',
  message: 'Codex의 MCP 서버 차단을 확인할 수 없어 생성을 중단했습니다. Codex CLI를 업데이트하거나 호스트 모드(--engine host)로 실행하십시오.',
};

test('A14 | a host notice distinguishes a completed deck from an interrupted run', t => {
  const { controls, hello, tick } = mockPage(t);
  const [snapshot, ...events] = fixture('restored', 10);
  hello({ engine: 'codex', run: snapshot.event.run });
  for (const { event } of events) sendEvent(event);
  tick();
  hello({ ...hostChange(snapshot.event.run), notice: isolationNotice });
  tick();
  const notice = controls['board-notice'].textContent;
  assert.equal(controls.status.textContent, '10장 완성');
  assert.match(notice, /Codex의 MCP 서버 차단.*다음 발표는 채팅창에서 만듭니다/);
  assert.doesNotMatch(notice, /중단/);
  controls.new.dispatchEvent(new Event('click'));
  assert.equal(controls.notice.textContent, notice);
});

test('A14 | an actual interruption retains the original actionable error once', t => {
  const { controls, hello, tick } = mockPage(t);
  const start = fixture('normal')[1].event;
  hello({ engine: 'codex' });
  sendEvent(start);
  hello({ ...hostChange({ id: start.runId, status: 'running', elapsedMs: 200, seq: start.seq }), notice: isolationNotice });
  sendEvent({ type: 'run.error', runId: start.runId, seq: start.seq + 1, t: 210, ...isolationNotice });
  tick();
  assert.equal(controls.error.textContent, isolationNotice.message);
  assert.equal(controls['board-notice'].hidden, true);
});

test('A14 | a topic typed after New survives a host handoff and replay of the finished deck', async t => {
  const { saved, browser } = handoffTab();
  const draft = '제주에서 보낸 한 달\n마지막 날의 기록';
  const records = fixture('normal').slice(1);
  const { runId: id, seq, t: elapsedMs } = records.at(-1).event;
  const run = { id, status: 'done', seq, elapsedMs };
  const host = { ...hostChange(run), notice: isolationNotice };
  await t.test('switch with the finished deck still on the server', page => {
    const { controls, hello, tick, setNow } = mockPage(page, browser);
    hello({ engine: 'codex' });
    for (const { at, event } of records) {
      setNow(at);
      sendEvent(event);
    }
    tick();
    setNow(elapsedMs + 700);
    tick();
    assert.equal(controls.actions.hidden, false);
    controls.new.dispatchEvent(new Event('click'));
    controls.topic.value = draft;
    controls.topic.dispatchEvent(new Event('input'));
    hello(host);
    hello(host);
    assert.equal(controls['host-topic'].value, draft);
  });
  await t.test('reload, view the old result, then copy the pending topic', page => {
    const { controls, hello, tick, requests } = mockPage(page, browser);
    hello(host);
    for (const { event } of records) sendEvent(event);
    tick();
    assert.equal(controls.status.textContent, '10장 완성');
    assert.doesNotMatch(controls['board-notice'].textContent, /중단/);
    controls.new.dispatchEvent(new Event('click'));
    assert.ok(!controls.host.hidden && !controls['host-topic'].hidden);
    assert.equal(controls['host-topic'].value, draft);
    assert.deepEqual(requests, []);
    sendEvent({ ...fixture('host')[1].event, runId: 'next-deck' });
    assert.equal(saved.size, 0);
  });
});

test('A14 | a handoff remains copyable without storage and ignores a late POST response', async t => {
  let resolve;
  const { controls, hello } = mockPage(t, {
    get sessionStorage() { return { setItem() { throw new Error('storage disabled'); } }; },
    fetch: () => new Promise(finish => { resolve = finish; }),
  });
  hello({ engine: 'codex' });
  controls.topic.value = '첫 출근 준비';
  controls.form.requestSubmit();
  hello(hostChange());
  resolve({ ok: false, json: async () => ({ error: { code: 'host-mode' } }) });
  await new Promise(finish => setImmediate(finish));
  assert.equal(controls['host-topic'].value, '첫 출근 준비');
  assert.equal(controls.notice.textContent, hostChange().notice.message);
  assert.ok(controls.form.hidden && controls.error.hidden);
});

test('A14 | handoff during a build: pending groups stay in place and the original run finishes', t => {
  const { controls, hello, setNow, tick } = mockPage(t);
  const records = fixture('normal', 6).slice(1);
  hello({ engine: 'codex' });
  let last;
  while (records[0].at <= 2220) {
    const { event, at } = records.shift();
    setNow(at);
    sendEvent(event);
    last = event;
  }
  setNow(2220);
  tick();
  const { status, timer, cards, title, cancel, workspace } = controls;
  const notice = controls['board-notice'];
  notice.clientWidth = 280;
  notice.scrollWidth = 570;
  const before = cards.children.map(c => ({ card: c, box: { ...c.style },
    groups: c.querySelector('.picture').firstElementChild.children.slice() }));
  const writes = watchWrites(notice, 'textContent');
  const run = { id: last.runId, seq: last.seq, status: 'running', elapsedMs: 2400 };
  const clock = timer.textContent;
  const heading = title.textContent;
  cancel.focus();
  for (let i = 0; i < 2; i++) {
    hello(hostChange(run));
    tick();
    assert.equal(document.activeElement, cancel);
    assert.equal(timer.textContent, clock);
    assert.equal(title.textContent, heading);
    assert.ok(!workspace.hidden && !notice.hidden && controls.notice.hidden);
    assert.equal(notice.title, hostChange().notice.message);
    assert.equal(notice.tabIndex, 0);
    for (const [n, { card, box, groups }] of before.entries()) {
      assert.equal(cards.children[n], card);
      assert.deepEqual(card.style, box);
      const current = card.querySelector('.picture').firstElementChild.children;
      assert.equal(current.length, groups.length);
      // The typed headline is rendered anew on each frame until it settles.
      for (const [j, node] of groups.entries()) {
        assert.equal(current[j].markup, node.markup);
        if (!node.markup.includes('head.title')) assert.equal(current[j], node);
      }
    }
  }
  assert.deepEqual(writes, [hostChange().notice.message]);
  for (const { event, at } of records) {
    setNow(at);
    sendEvent(event);
  }
  tick();
  setNow(records.at(-1).at + 700);
  tick();
  assert.equal(status.textContent, '6장 완성');
  assert.ok(!controls.actions.hidden && !timer.hidden && !controls.back.focused);
  assert.deepEqual(writes, [hostChange().notice.message]);
});

for (const reload of [false, true]) {
  test('A14 | host handoff on a finished deck keeps result links, focus and clock, reload: ' + reload, t => {
    const { controls, hello, setNow, tick, requests } = mockPage(t, {
      open() { assert.fail('unexpected presentation window'); },
      location: { reload() { assert.fail('unexpected reload'); } },
    });
    const records = fixture('normal', 6).slice(1);
    const { runId: id, seq, t: elapsedMs } = records.at(-1).event;
    const run = { id, seq, status: 'done', elapsedMs };
    hello(reload ? hostChange(run) : { engine: 'codex' });
    for (const { event, at } of records) {
      setNow(reload ? 0 : at);
      sendEvent(event);
    }
    tick();
    setNow(elapsedMs + 700);
    tick();
    const { cards, actions, present, download, pptx, print, timer, status } = controls;
    const links = [download, present, pptx, print, ...cards.children];
    const urls = links.map(a => a.href);
    assert.ok(urls.every(Boolean));
    assert.ok(!actions.hidden && !timer.hidden);
    const clock = timer.textContent;
    const heading = document.title;
    const notice = controls['board-notice'];
    const messages = watchWrites(notice, 'textContent');
    const mutations = [...links.map(link => watchWrites(link, 'href')),
      ...cards.children.map(card => watchWrites(card.querySelector('.picture'), 'innerHTML')),
      watchWrites(actions, 'hidden'), watchWrites(timer, 'textContent')];
    present.focus();
    assert.equal(present.dispatchEvent(new Event('click', { cancelable: true })), true);
    for (let i = 0; i < 2; i++) {
      hello(hostChange(run));
      tick();
      assert.equal(status.textContent, '6장 완성');
      assert.equal(timer.textContent, clock);
      assert.equal(document.title, heading);
      assert.equal(document.activeElement, present);
      assert.equal(notice.textContent, hostChange().notice.message);
      assert.deepEqual(links.map(a => a.href), urls);
    }
    for (const link of links) assert.equal(link.dispatchEvent(new Event('click', { cancelable: true })), true);
    assert.ok(mutations.every(changes => !changes.length));
    assert.equal(messages.length, reload ? 0 : 1);
    assert.deepEqual(requests, []);
    controls.new.dispatchEvent(new Event('click'));
    assert.ok(controls.workspace.hidden && controls.form.hidden && !controls.host.hidden);
    assert.equal(controls.notice.textContent, hostChange().notice.message);
    assert.equal(controls['host-topic'].hidden, true);
    assert.equal(controls.topic.value, '');
  });
}

test('A14 | the board notice is in the existing header, outside the card area and normal flow', () => {
  assert.match(html, /<header>[^]*?id="board-notice" role="status" aria-live="polite"[^]*?<\/header>\s*<div id="board"/);
  assert.match(css, /header \{ position: relative; min-height: 80px/);
  assert.match(css, /#board-notice \{\s*position: absolute;[^}]*overflow-x: auto;/);
  const [, offset, height] = /#board-notice \{[^}]*top: calc\(50% \+ (\d+)px\);[^}]*line-height: (\d+)px;/.exec(css);
  for (const h of [64, 80]) assert.ok(h / 2 + Number(offset) + Number(height) < h);
  assert.match(css, /header:has\(#edit:not\(:empty\)\) #board-notice \{ right: 12em; \}/);
});

for (const outcome of ['run.done', 'run.error']) {
  test('A14 | reload after a host handoff rejoins the running deck until ' + outcome, t => {
    const { controls, hello, tick, setNow, requests } = mockPage(t);
    const records = fixture('normal', 6).slice(1);
    const next = records.findIndex(r => r.at > 3700);
    const { seq, runId } = records[next - 1].event;
    const update = hostChange({ id: runId, seq, status: 'running', elapsedMs: 3700 });
    hello(update);
    for (const { event } of records.slice(0, next)) sendEvent(event);
    tick();
    assert.equal(controls.timer.textContent, '0:03.7');
    assert.equal(controls.timer.hidden, false);
    assert.equal(controls['board-notice'].textContent, update.notice.message);
    assert.ok(!controls.workspace.hidden && controls.actions.hidden);
    const first = controls.cards.children[0];
    hello(update);
    setNow(100);
    tick();
    assert.equal(controls.timer.textContent, '0:03.8');
    assert.equal(controls.cards.children[0], first);
    if (outcome === 'run.error') {
      sendEvent({ type: 'run.error', runId, t: 3800, seq: seq + 1, code: 'start-failed', message: update.notice.message });
      tick();
      assert.equal(controls.status.textContent, '작업 중단');
      assert.equal(controls.error.textContent, update.notice.message);
      assert.equal(controls['board-notice'].hidden, true);
      controls.back.dispatchEvent(new Event('click'));
      assert.equal(controls['host-topic'].value, records[0].event.topic);
    } else {
      for (const { at, event } of records.slice(next)) {
        setNow(at - 3700);
        sendEvent(event);
      }
      tick();
      setNow(records.at(-1).at - 3700 + 700);
      tick();
      assert.equal(controls.status.textContent, '6장 완성');
      assert.ok(!controls.actions.hidden && controls.download.href.endsWith('?download=1'));
      controls.new.dispatchEvent(new Event('click'));
    }
    assert.ok(controls.form.hidden && !controls.host.hidden && controls.workspace.hidden);
    assert.equal(controls.notice.textContent, update.notice.message);
    assert.deepEqual(requests, []);
  });
}
