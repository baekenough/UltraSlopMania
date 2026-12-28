import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { buildDeckHtml } from '../../skills/ultra-ai-slide/lib/deck/build-html.mjs';
import { fixture, fontBytes } from './fixture.mjs';

/* A narrow DOM double for exercising the inlined script and its event bindings.
   It intentionally knows nothing about layout, SVG paint or browser permissions. */
class NodeDouble {
  constructor(tag, classes = [], dataset = {}) {
    this.tag = tag;
    this.children = [];
    this.dataset = dataset;
    this.style = { removeProperty(key) { delete this[key]; }, setProperty(key, v) { this[key] = v; } };
    const set = new Set(classes);
    this.classList = {
      add: (...names) => names.forEach(name => set.add(name)),
      remove: (...names) => names.forEach(name => set.delete(name)),
      toggle: (name, on) => on ? set.add(name) : set.delete(name),
      contains: name => set.has(name),
    };
    this.events = {};
    this.textContent = '';
    this.hidden = false;
    this.scrollTop = 0;
    this.clientHeight = 160;
    this.scrollHeight = 160;
    this.classes = set;
  }
  setAttribute(key, value) { this[key] = value; }
  removeAttribute(key) { delete this[key]; }
  addEventListener(type, fn) { this.events[type] = fn; }
  append(...nodes) {
    for (const node of nodes) {
      if (node.parent) node.parent.children.splice(node.parent.children.indexOf(node), 1);
      node.parent = this;
      this.children.push(node);
    }
  }
  get parentNode() { return this.parent; }
  get previousElementSibling() { return this.parent.children[this.parent.children.indexOf(this) - 1]; }
  insertBefore(node, ref) {
    node.parent = this;
    this.children.splice(this.children.indexOf(ref), 0, node);
  }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
  cloneNode() {
    const copy = new NodeDouble(this.tag, this.classes, { ...this.dataset });
    copy.append(...this.children.map(c => c.cloneNode()));
    return copy;
  }
  matches(selector) {
    return selector.split(/,\s*/).some(s => s.startsWith('.') ? this.classList.contains(s.slice(1)) :
      s.startsWith('#') ? this.id === s.slice(1) : this.tag === s);
  }
  closest(selector) { return this.matches(selector) ? this : this.parent?.closest(selector); }
  querySelector(selector) { return this.querySelectorAll(selector)[0]; }
  querySelectorAll(selector) {
    return this.children.flatMap(c => [...(c.matches(selector) ? [c] : []), ...c.querySelectorAll(selector)]);
  }
  focus() { this.focused = true; }
  blur() { this.focused = false; }
  getBoundingClientRect() { return {}; }
  scrollIntoView() { this.scrolled = true; }
}

const settled = () => new Promise(resolve => setImmediate(resolve));

async function load({ hash = '', pointer = true, reduced = false, deck = fixture(), historyState,
  browserFull = false, wallTime = 1_000_000, opener, navigator, ...options } = {}) {
  const html = await buildDeckHtml(deck, { fontBytes, ...options });
  const doc = new NodeDouble('document');
  const elements = {};
  for (const [, tag, id] of html.matchAll(/<(\w+)[^>]*\sid="([^"]+)"/g)) {
    elements[id] = new NodeDouble(tag);
    elements[id].id = id;
    elements[id].hidden = html.match(new RegExp('<' + tag + '[^>]* id="' + id + '"[^>]*>'))[0].includes(' hidden');
  }
  const pages = deck.scenes.map(scene => {
    const page = new NodeDouble('article', ['page']);
    const svg = new NodeDouble('svg', ['uas-slide']);
    for (const el of scene.elements) {
      const part = new NodeDouble('g', ['uas-el'], { id: el.id, group: el.group, anim: el.anim, step: String(el.step) });
      part.append(new NodeDouble(el.type === 'icon' ? 'path' : el.type));
      if (el.arrow === 'end') part.append(new NodeDouble('path'));
      svg.append(part);
    }
    page.append(svg);
    return page;
  });
  const prev = new NodeDouble('button', [], { action: 'prev' });
  elements.controls.append(prev);
  elements.help.append(new NodeDouble('button', [], { action: 'close' }));
  elements.overview.append(elements.grid);
  elements.stage.append(...pages);
  elements['uas-deck'].textContent = html.match(/id="uas-deck">([\s\S]*?)<\/script>/)[1];
  doc.getElementById = id => elements[id];
  doc.createElement = tag => new NodeDouble(tag);
  doc.createElementNS = (_ns, tag) => new NodeDouble(tag);
  doc.body = new NodeDouble('body');
  doc.documentElement = new NodeDouble('html');
  doc.documentElement.requestFullscreen = async () => {
    doc.fullscreenElement = doc.documentElement;
    doc.events.fullscreenchange();
  };
  doc.exitFullscreen = async () => {
    doc.fullscreenElement = null;
    doc.events.fullscreenchange();
  };
  const win = new NodeDouble('window');
  const display = new NodeDouble('media');
  display.matches = browserFull;
  let time = 0;
  const timers = new Map();
  const advance = delta => {
    time += delta;
    for (const [fn, deadline] of timers) {
      if (time >= deadline) {
        timers.delete(fn);
        fn();
      }
    }
  };
  Object.assign(win, {
    document: doc, location: { hash, href: 'file:///talk.html' + hash }, performance: { now: () => time },
    navigator, opener, crypto: { getRandomValues: bytes => bytes.fill(23) },
    history: { state: historyState, replaceState(data, _title, value) {
      this.state = structuredClone(data);
      win.location.hash = value;
    } },
    setTimeout(fn, delay) { timers.set(fn, time + delay); return fn; },
    clearTimeout(fn) { timers.delete(fn); }, setInterval(fn) { this.interval = fn; },
    getComputedStyle: () => ({ gridTemplateColumns: '260px 260px' }),
    matchMedia: query => query === '(display-mode: fullscreen)' ? display : { matches: reduced },
    getSelection: () => { throw new Error('Screen clicks must not depend on selection state'); },
    innerWidth: 900, innerHeight: 720, PointerEvent: pointer,
    print() { this.printed = doc.body.classList.contains('printing'); },
  });
  const script = html.match(/<script>([\s\S]+?)<\/script>/)[1];
  runInNewContext(script, { window: win, Date: class extends Date { static now() { return wallTime + time; } } });
  const key = (key, target = doc.body, mods = {}) => {
    let prevented = false;
    doc.events.keydown({ key, target, ...mods, preventDefault() { prevented = true; } });
    return prevented;
  };
  const click = target => doc.events.click({ target, detail: 1 });
  return { win, doc, pages, elements, prev, key, click, advance, display, html };
}

test('A6 | stage inputs, selection, modal and toolbar clicks, blackout and hash changes', async () => {
  const { win, doc, pages, elements, prev, key, click, advance } = await load();
  assert.equal(win.location.hash, '#1');
  assert.equal(elements.presenter.hidden, true);
  assert.equal(key('ArrowRight', doc.body, { altKey: true }), false);
  assert.equal(win.location.hash, '#1');
  click(pages[0]);
  assert.equal(win.location.hash, '#2');
  assert.ok(pages[1].querySelector('.pending'));
  assert.ok(pages[1].classList.contains('arriving'));
  key('PageDown');
  assert.equal(pages[1].classList.contains('arriving'), false);
  assert.equal(pages[0].classList.contains('leaving'), false);
  assert.ok(pages[1].querySelector('.motion'));
  assert.equal(win.location.hash, '#2.1');
  const word = pages[1].querySelector('text');
  click(word);
  assert.equal(win.location.hash, '#2.2');
  doc.events.click({ target: word, detail: 2 });
  assert.equal(win.location.hash, '#2.3');
  click(word);
  assert.equal(win.location.hash, '#3');
  for (let i = 0; i < 3; i++) key('PageUp');
  assert.equal(win.location.hash, '#2.1');
  click(prev);
  assert.equal(win.location.hash, '#2');
  assert.equal(pages[1].querySelector('.motion'), undefined);
  key('o');
  click(elements.overview);
  assert.equal(win.location.hash, '#2');
  assert.equal(elements.grid.children.length, 3);
  assert.equal(elements.grid.querySelector('.pending'), undefined);
  click(elements.grid.children[2].children[0]);
  assert.equal(win.location.hash, '#3');
  assert.equal(elements.overview.hidden, true);
  key('g');
  key('ArrowUp');
  key('Enter');
  assert.equal(win.location.hash, '#1');
  key('h');
  assert.equal(elements.help.hidden, false);
  key('Escape');
  key('.');
  assert.equal(elements.black.hidden, false);
  key('ArrowDown');
  assert.equal(elements.black.hidden, true);
  key('3');
  assert.equal(elements.digits.hidden, false);
  advance(2000);
  assert.equal(elements.digits.hidden, true);
  win.location.hash = '#2.8';
  win.events.hashchange();
  assert.equal(win.location.hash, '#2.3');
  assert.equal(pages[1].querySelector('.pending'), undefined);
  doc.fullscreenElement = {};
  doc.events.fullscreenchange();
  advance(2999);
  assert.equal(doc.body.classList.contains('idle'), false);
  advance(1);
  assert.equal(doc.body.classList.contains('idle'), true);
  doc.events.mousemove({ clientY: 15 });
  assert.equal(doc.body.classList.contains('idle'), false);
  key('p');
  await settled();
  assert.equal(doc.fullscreenElement, null);
  assert.match(elements.notice.textContent, /팝업/);
});

test('A6 G5 | 20 clicks during transitions, animation cleanup, no steps, reduced motion', async () => {
  const deck = fixture();
  deck.scenes = Array.from({ length: 8 }, (_, i) => ({ ...deck.scenes[1], n: i + 1 }));
  const { win, pages, key, elements, advance } = await load({ deck, transition: 'push' });
  for (let i = 1; i <= 20; ++i) {
    key('PageDown');
    assert.equal(win.location.hash, '#' + (Math.floor(i / 4) + 1) + (i % 4 ? '.' + i % 4 : ''));
    assert.equal(pages.filter(p => p.classList.contains('active')).length, 1);
  }
  advance(700);
  assert.equal(elements.stage.querySelectorAll('.motion, .leaving, .arriving').length, 0);
  const reduced = await load({ clickSteps: false, reduced: true });
  reduced.key('ArrowRight');
  assert.equal(reduced.pages[1].querySelectorAll('.pending, .motion').length, 0);
  assert.equal(reduced.pages[1].classList.contains('arriving'), false);
  reduced.key(' ');
  assert.equal(reduced.win.location.hash, '#3');
});

test('A6 G3 | pointer and touch fallback only navigate once per gesture', async () => {
  for (const pointer of [true, false]) {
    const { win, doc, pages, click } = await load({ pointer, hash: '#2.1' });
    const target = pages[1];
    const point = clientX => ({ target, clientX, clientY: 100, pointerType: 'touch', pointerId: 2, isPrimary: true });
    function touch(x, end) {
      if (pointer) {
        doc.events.pointerdown(point(x));
        doc.events.pointerup(point(end));
      } else {
        doc.events.touchstart({ target, touches: [point(x)] });
        doc.events.touchend({ changedTouches: [point(end)] });
      }
      click(target);
    }
    touch(200, 200);
    assert.equal(win.location.hash, '#2');
    touch(700, 700);
    assert.equal(win.location.hash, '#2.1');
    touch(700, 200);
    assert.equal(win.location.hash, '#2.2');
    touch(200, 700);
    assert.equal(win.location.hash, '#2.1');
  }
});

test('A6 G6 G10 | independent presenter previews and startup printing', async () => {
  const { elements, win, key } = await load({ hash: '#presenter=standalone' });
  assert.equal(elements.stage.hidden, true);
  assert.equal(elements.presenter.hidden, false);
  assert.match(elements.connection.textContent, /독립 모드/);
  assert.match(elements.notes.textContent, /<\/script>/);
  assert.equal(elements['next-label'].textContent, '다음 장 · 2');
  assert.equal(part(elements.next, 'item-1.card').classList.contains('pending'), false);
  assert.ok(part(elements.next, 'item-2.arrow').classList.contains('pending'));
  key('ArrowRight');
  assert.equal(elements['next-label'].textContent, '다음 단계 · 1');
  assert.equal(part(elements.now, 'item-1.card').classList.contains('pending'), false);
  assert.ok(part(elements.now, 'item-2.arrow').classList.contains('pending'));
  assert.equal(part(elements.next, 'item-2.arrow').classList.contains('pending'), false);
  assert.equal(part(elements.next, 'item-2.card').classList.contains('pending'), false);
  assert.ok(elements.now.querySelectorAll('.pending').length > elements.next.querySelectorAll('.pending').length);
  assert.equal(win.location.hash, '#presenter=standalone');
  key('End');
  key('ArrowRight');
  key('ArrowRight');
  assert.match(elements.next.textContent, /마지막/);
  const printed = await load({ hash: '#print' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(printed.win.printed, true);
  assert.equal(printed.doc.body.classList.contains('printing'), false);
});

function remote() {
  return {
    posted: [], closed: false, focuses: 0,
    postMessage(data, origin) { assert.equal(origin, '*'); this.posted.push(structuredClone(data)); },
    focus() { this.focuses++; },
  };
}

function deliver(page, source, nonce, fields) {
  page.win.events.message({ source, data: { app: 'ultra-ai-slide', nonce, ...fields } });
}

test('G6 | reload restores running and paused clocks and binds exactly one authenticated hello', async () => {
  const first = await load({ hash: '#2.1' });
  const peer = remote();
  first.advance(8000);
  assert.equal(first.win.history.state.timer.running, false);
  first.win.open = () => peer;
  first.key('p');
  const nonce = first.win.history.state.nonce;
  assert.match(nonce, /^[a-f0-9]{32}$/);
  assert.equal(first.win.location.hash, '#2.1');
  deliver(first, peer, nonce, { type: 'hello' });
  assert.equal(peer.posted[0].timer.elapsedMs, 0);
  assert.equal(peer.posted[0].timer.running, false);
  first.key('ArrowRight');
  first.advance(2700);
  const saved = first.win.history.state;
  assert.equal(saved.timer.running, true);
  assert.equal(saved.nonce, nonce);

  const next = await load({ hash: first.win.location.hash, historyState: saved, wallTime: 1_011_000 });
  assert.equal(next.win.location.hash, '#2.2');
  const other = remote();
  for (const [source, token, payload] of [
    [null, nonce, { type: 'hello' }], [other, 'wrong', { type: 'hello' }],
    [other, nonce, { type: 'hello', app: 'another-app' }], [other, 'wrong', { type: 'cmd', cmd: 'next' }],
    [other, nonce, { type: 'cmd', cmd: 'goto', slide: '3' }], [other, nonce, { type: 'cmd', cmd: 'unknown' }],
  ]) deliver(next, source, token, payload);
  assert.equal(other.posted.length, 0);
  assert.equal(next.win.location.hash, '#2.2');
  assert.equal(next.elements.notice.hidden, true);
  next.advance(300);
  deliver(next, peer, nonce, { type: 'hello' });
  assert.equal(peer.posted.at(-1).timer.elapsedMs, 3300);
  assert.equal(peer.posted.at(-1).timer.running, true);
  assert.equal(peer.posted.at(-1).step, 2);
  deliver(next, other, nonce, { type: 'hello' });
  deliver(next, other, nonce, { type: 'cmd', cmd: 'next' });
  deliver(next, peer, 'wrong', { type: 'cmd', cmd: 'next' });
  deliver(next, peer, nonce, { type: 'cmd', cmd: 'unknown' });
  next.win.events.message({ source: other, data: null });
  assert.equal(next.elements.notice.hidden, true);
  assert.equal(next.elements.notice.textContent, '');
  assert.equal(other.posted.length, 0);
  assert.equal(next.win.location.hash, '#2.2');
  deliver(next, peer, nonce, { type: 'cmd', cmd: 'next' });
  assert.equal(next.win.location.hash, '#2.3');
  next.key('p');
  assert.equal(peer.focuses, 1);
  next.advance(700);
  deliver(next, peer, nonce, { type: 'cmd', cmd: 'timer-toggle' });
  assert.equal(next.win.history.state.timer.running, false);
  const paused = await load({ historyState: next.win.history.state, hash: '#2.3', wallTime: 1_099_000 });
  deliver(paused, peer, nonce, { type: 'hello' });
  assert.deepEqual(peer.posted.at(-1).timer, { running: false, elapsedMs: 4000 });
  deliver(paused, peer, nonce, { type: 'cmd', cmd: 'timer-reset' });
  assert.equal(paused.win.history.state.timer.elapsedMs, 0);
  paused.key('PageUp');
  assert.equal(paused.win.history.state.timer.running, false);

  const unrelated = await load({ historyState: { ...saved, app: 'different' } });
  deliver(unrelated, other, nonce, { type: 'hello' });
  assert.equal(other.posted.length, 0);
  assert.equal(unrelated.win.history.state.timer.running, false);
});

test('G6 | F5 enters without toggling, P exits before opening, full is sent and the hint is presenter-only', async () => {
  const main = await load();
  const peer = remote();
  const events = [];
  main.advance(9000);
  assert.equal(main.key('F5'), true);
  await settled();
  assert.ok(main.doc.fullscreenElement);
  assert.equal(main.win.history.state.timer.running, true);
  assert.equal(main.win.history.state.timer.elapsedMs, 0);
  main.key('F5');
  main.key('F5', main.doc.body, { repeat: true });
  assert.ok(main.doc.fullscreenElement);
  assert.equal(main.key('F5', main.doc.body, { ctrlKey: true }), false);
  const exit = main.doc.exitFullscreen;
  main.doc.exitFullscreen = async () => {
    events.push('exit');
    await Promise.resolve();
    await exit();
    events.push('exited');
  };
  main.win.open = () => {
    events.push('open');
    assert.equal(main.doc.fullscreenElement, null);
    return peer;
  };
  main.advance(1000);
  main.key('p');
  await settled();
  assert.deepEqual(events, ['exit', 'exited', 'open']);
  const nonce = main.win.history.state.nonce;
  deliver(main, peer, nonce, { type: 'hello' });
  const off = peer.posted.at(-1);
  assert.equal(off.full, false);
  assert.equal(off.timer.elapsedMs, 1000);
  assert.equal(main.elements.presenter.hidden, true);
  const owner = remote();
  const presenter = await load({ hash: '#presenter=' + nonce, opener: owner });
  deliver(presenter, owner, nonce, off);
  assert.equal(presenter.elements['full-hint'].hidden, false);
  assert.match(presenter.html, /발표 창을 클릭한 뒤 F를 누르십시오/);
  assert.match(presenter.html, /P 다음 F/);
  main.win.events.focus?.();
  main.click(main.pages[0]);
  assert.equal(main.win.location.hash, '#1');
  main.key('f');
  await settled();
  assert.equal(peer.posted.at(-1).full, true);
  deliver(presenter, owner, nonce, peer.posted.at(-1));
  assert.equal(presenter.elements['full-hint'].hidden, true);
  deliver(presenter, owner, nonce, { ...off, full: 'false' });
  assert.equal(presenter.elements['full-hint'].hidden, true);
  assert.equal(presenter.elements.notice.hidden, true);
  main.key('f');
  await settled();
  deliver(presenter, owner, nonce, peer.posted.at(-1));
  assert.equal(presenter.elements['full-hint'].hidden, false);
});

test('G6 | a delayed WebKit fullscreen exit defers opening notes and a stalled exit expires safely', async () => {
  for (const stalled of [false, true]) {
    const { doc, win, key, advance, elements } = await load();
    doc.fullscreenElement = null;
    doc.webkitFullscreenElement = doc.documentElement;
    doc.events.webkitfullscreenchange();
    doc.exitFullscreen = undefined;
    doc.webkitExitFullscreen = () => {};
    let opened = 0;
    win.open = () => { opened++; return remote(); };
    key('p');
    await settled();
    assert.equal(opened, 0);
    if (stalled) advance(1500);
    doc.webkitFullscreenElement = null;
    doc.events.webkitfullscreenchange();
    doc.events.fullscreenchange();
    advance(1500);
    assert.equal(opened, stalled ? 0 : 1);
    assert.equal(elements.notice.hidden, !stalled);
    if (stalled) assert.match(elements.notice.textContent, /P를 다시/);
  }
});

test('G3 G5 | Escape lock is limited to overlays and ending fullscreen dismisses them even if locking fails', async () => {
  const log = [];
  const keyboard = {
    lock(keys) { log.push(Array.from(keys)); },
    unlock() { log.push('unlock'); },
  };
  const { doc, elements, key } = await load({ navigator: { keyboard } });
  key('f');
  await settled();
  key('b');
  assert.equal(elements.black.hidden, false);
  key('Escape');
  assert.equal(elements.black.hidden, true);
  key('.');
  key('.');
  assert.deepEqual(log, []);
  assert.ok(doc.fullscreenElement);
  key('o');
  assert.deepEqual(log, [['Escape']]);
  assert.equal(key('Escape', elements.grid.children[0]), true);
  assert.equal(elements.overview.hidden, true);
  assert.ok(doc.fullscreenElement);
  assert.deepEqual(log, [['Escape'], 'unlock']);
  keyboard.lock = async () => { throw new Error('Lock unavailable'); };
  keyboard.unlock = () => { throw new Error('No lock'); };
  for (const [shortcut, layer] of [['o', 'overview'], ['h', 'help']]) {
    if (!doc.fullscreenElement) key('f');
    key(shortcut);
    assert.equal(elements[layer].hidden, false);
    await doc.exitFullscreen();
    assert.equal(elements[layer].hidden, true);
  }
  await settled();
});

test('G5 | F11 and menu fullscreen hide the interface, keyboard and remote commands leave it asleep', async () => {
  const { win, display, key, advance, doc, elements } = await load();
  const peer = remote();
  win.open = () => peer;
  key('p');
  const nonce = win.history.state.nonce;
  display.matches = true;
  display.events.change();
  assert.equal(win.history.state.timer.running, true);
  assert.equal(peer.posted.at(-1).full, true);
  advance(3000);
  assert.ok(doc.body.classList.contains('idle'));
  key('PageDown');
  assert.equal(win.location.hash, '#2');
  assert.ok(doc.body.classList.contains('idle'));
  deliver({ win }, peer, nonce, { type: 'cmd', cmd: 'next' });
  assert.equal(win.location.hash, '#2.1');
  assert.ok(doc.body.classList.contains('idle'));
  key('Tab');
  assert.equal(doc.body.classList.contains('idle'), false);
  advance(3000);
  assert.ok(doc.body.classList.contains('idle'));
  doc.events.mousemove({ clientY: 100 });
  assert.equal(doc.body.classList.contains('idle'), false);
  advance(3000);
  doc.events.pointermove({ pointerType: 'touch', clientY: 100 });
  assert.ok(doc.body.classList.contains('idle'));
  doc.events.pointermove({ pointerType: 'pen', clientY: 100 });
  assert.equal(doc.body.classList.contains('idle'), false);
  key('h');
  display.matches = false;
  display.events.change();
  assert.equal(elements.help.hidden, true);
  assert.equal(peer.posted.at(-1).full, false);
  const startedFull = await load({ browserFull: true });
  startedFull.advance(3000);
  assert.ok(startedFull.doc.body.classList.contains('idle'));
  startedFull.key('p');
  assert.match(startedFull.elements.notice.textContent, /브라우저의 전체 화면/);
});

test('G3 | screen lock starts on navigation or fullscreen, resumes on visibility, tolerates API rejection', async () => {
  const requests = [];
  const wakeLock = {
    async request(type) {
      requests.push(type);
      return { released: false, release() { this.released = true; } };
    },
  };
  const talk = await load({ navigator: { wakeLock } });
  talk.doc.events.visibilitychange();
  talk.key('Home');
  talk.key('h');
  talk.key('Escape');
  assert.equal(requests.length, 0);
  talk.key('ArrowRight');
  talk.key('PageDown');
  await settled();
  assert.deepEqual(requests, ['screen']);
  talk.doc.hidden = true;
  talk.doc.events.visibilitychange();
  talk.doc.hidden = false;
  talk.doc.events.visibilitychange();
  await settled();
  assert.deepEqual(requests, ['screen', 'screen']);
  const full = await load({ navigator: { wakeLock } });
  full.key('f');
  await settled();
  assert.equal(requests.length, 3);
  for (const request of [() => { throw new Error('Unavailable'); }, async () => { throw new Error('Denied'); }]) {
    const page = await load({ navigator: { wakeLock: { request } } });
    page.key('PageDown');
    await settled();
    assert.equal(page.win.location.hash, '#2');
    assert.equal(page.elements.notice.hidden, true);
  }
});

test('G5 | Korean key layout, clicker in the overview and help, command modifiers', async () => {
  const { doc, elements, key, win } = await load();
  const korean = (keyValue, code, mods = {}) => key(keyValue, doc.body, { code, ...mods });
  for (const mod of ['altKey', 'ctrlKey', 'metaKey', 'isComposing']) {
    assert.equal(korean('ㅐ', 'KeyO', { [mod]: true }), false);
    assert.equal(elements.overview.hidden, true);
  }
  for (const [glyph, code] of [['ㅐ', 'KeyO'], ['ㅎ', 'KeyG']]) {
    korean(glyph, code);
    assert.equal(elements.overview.hidden, false);
    key('PageDown', elements.grid.children[0]);
    assert.equal(elements.grid.children[1].tabIndex, 0);
    key('PageDown', elements.grid.children[1], { repeat: true });
    assert.equal(elements.grid.children[1].tabIndex, 0);
    key('PageUp', elements.grid.children[1]);
    assert.equal(elements.grid.children[0].tabIndex, 0);
    key('Escape');
    assert.equal(win.location.hash, '#1');
  }
  for (const page of ['PageDown', 'PageUp']) {
    korean('ㅗ', 'KeyH');
    assert.equal(elements.help.hidden, false);
    key(page, elements.help.children[0]);
    assert.equal(elements.help.hidden, true);
    assert.equal(win.location.hash, '#1');
  }
  korean('ㅠ', 'KeyB');
  assert.equal(elements.black.hidden, false);
  korean('ㅠ', 'KeyB');
  assert.equal(elements.black.hidden, true);
  korean('ㄹ', 'KeyF');
  await settled();
  assert.ok(doc.fullscreenElement);
  let opened = 0;
  win.open = () => { opened++; return remote(); };
  korean('ㅔ', 'KeyP');
  await settled();
  assert.equal(opened, 1);
  assert.equal(win.location.hash, '#1');
});

test('G6 | long notes get more space and scroll from the keyboard without sending navigation commands', async () => {
  const opener = remote();
  const deck = fixture();
  deck.scenes[0].notes = '발표할 때 이 숫자가 가정임을 먼저 말씀하십시오. '.repeat(40).slice(0, 780);
  const page = await load({ deck, hash: '#presenter=notes', opener });
  const { elements, key, win } = page;
  deliver(page, opener, 'notes', { type: 'state', slide: 1, step: 0, count: 3, steps: 0,
    full: false, black: false, timer: { elapsedMs: 0, running: false } });
  const { notes, presenter } = elements;
  assert.equal(notes.textContent.length, 780);
  notes.scrollHeight = 870;
  win.events.resize();
  assert.ok(presenter.classList.contains('long-notes'));
  assert.equal(elements['scroll-hint'].hidden, false);
  const sent = opener.posted.length;
  key(']', notes);
  const pos = notes.scrollTop;
  assert.ok(pos > 0 && pos < notes.clientHeight);
  key(']');
  assert.ok(notes.scrollTop > pos);
  key('[');
  assert.equal(notes.scrollTop, pos);
  assert.equal(opener.posted.length, sent);
  assert.equal(elements.position.textContent, '1 / 3장');
  notes.scrollHeight = notes.clientHeight;
  win.events.resize();
  assert.equal(presenter.classList.contains('long-notes'), false);
  assert.equal(elements['scroll-hint'].hidden, true);
  assert.match(page.html, /#presenter\.long-notes\s*\{\s*grid-template-rows:/);
});

test('G5 | a bottom tap reveals the phone toolbar without moving or triggering a newly exposed control', async () => {
  for (const pointer of [true, false]) {
    const { doc, win, pages, prev, click, html } = await load({ pointer, hash: '#2.1' });
    win.innerWidth = 390;
    win.innerHeight = 844;
    const tap = (target, y) => {
      const point = { target, clientX: 195, clientY: y, pointerType: 'touch', pointerId: 3, isPrimary: true };
      if (pointer) {
        doc.events.pointerdown(point);
        doc.events.pointerup(point);
      } else {
        doc.events.touchstart({ target, touches: [point] });
        doc.events.touchend({ changedTouches: [point] });
      }
    };
    tap(pages[1], 820);
    click(pages[1]);
    click(prev);
    assert.equal(win.location.hash, '#2.1');
    assert.ok(doc.body.classList.contains('near'));
    tap(prev, 820);
    click(prev);
    assert.equal(win.location.hash, '#2');
    tap(pages[1], 400);
    click(pages[1]);
    assert.equal(win.location.hash, '#2.1');
    assert.equal(doc.body.classList.contains('near'), false);
    assert.match(html, /터치 화면에서는 왼쪽 3분의 1/);
    assert.match(html, /마우스로 클릭하면 다음 단계/);
    assert.match(html, /@media screen[^@]*#stage\s*\{[^}]*user-select: none/);
    assert.match(html, /@media print[^@]*user-select: text/);
  }
});

test('G5 | arrow shaft begins before the next node and the bubble tail fades with its body', async () => {
  const deck = fixture();
  const dialog = deck.scenes[2].elements;
  dialog.splice(1, 0, { ...dialog[1], id: 'item-1.tail', type: 'path', d: 'M 78 270 L 88 260 L 88 280 Z' });
  const { html, pages, key, advance, elements } = await load({ deck, hash: '#2' });
  assert.doesNotMatch(html, /\[pathLength=/i);
  assert.equal(html.match(/data-anim="draw".*?:is\(line, path\)/g).length, 3);
  key('PageDown');
  const motion = pages[1].querySelectorAll('.motion');
  const arrow = motion.find(el => el.querySelector('line'));
  assert.equal(arrow.style['--wait'], '0ms');
  assert.ok(motion.some(el => el.dataset.id === 'item-2.card'));
  for (const el of motion) if (el !== arrow) assert.equal(el.style['--wait'], '150ms');
  advance(490);
  assert.ok(pages[1].querySelector('.motion'));
  advance(10);
  assert.equal(pages[1].querySelector('.motion'), undefined);
  key('End');
  const bubble = pages[2].querySelector('.uas-bubble');
  assert.ok(bubble.classList.contains('motion'));
  assert.ok(delay(bubble) > delay(part(pages[2], 'head.title')));
  assert.ok(bubble.classList.contains('uas-bubble'));
  assert.equal(bubble.dataset.anim, 'from-left');
  assert.deepEqual(bubble.children.map(c => c.dataset.id), ['item-1.tail', 'item-1.bubble', 'item-1.say']);
  assert.equal(bubble.querySelector('.motion'), undefined);
  key('PageDown');
  assert.equal(bubble.classList.contains('motion'), false);
  assert.equal(pages[2].querySelector('.motion').dataset.anim, 'from-right');
  key('PageDown');
  assert.equal(pages[2].querySelector('.motion').dataset.group, 'item-3');
  key('o');
  assert.equal(elements.grid.querySelector('.motion'), undefined);
  assert.equal(elements.grid.querySelector('.pending'), undefined);
  assert.ok(elements.grid.querySelector('.uas-bubble'));

  deck.scenes[1].elements.find(el => el.type === 'line').arrow = 'none';
  const plain = await load({ deck, hash: '#2' });
  plain.key('PageDown');
  const parts = plain.pages[1].querySelectorAll('.motion');
  assert.ok(parts.some(el => el.dataset.id === 'item-2.card'));
  assert.ok(parts.every(el => el.style['--wait'] === '0ms'));
});

test('G6 | repeated P keeps the audience fullscreen and leaves the open presenter unfocused', async () => {
  for (const browser of [false, true]) {
    const main = await load();
    const peer = remote();
    let opened = 0;
    main.win.open = () => { opened++; return peer; };
    main.key('p');
    deliver(main, peer, main.win.history.state.nonce, { type: 'hello' });
    if (browser) {
      main.display.matches = true;
      main.display.events.change();
    } else main.key('f');
    await settled();
    main.key('PageDown');
    const sent = peer.posted.length;
    main.key('p');
    await settled();
    assert.ok(main.doc.fullscreenElement || main.display.matches);
    assert.equal(opened, 1);
    assert.equal(peer.focuses, 0);
    assert.equal(peer.posted.length, sent);
    assert.equal(main.elements.notice.hidden, true);
    assert.ok(main.pages[1].classList.contains('arriving'));
    if (!browser) {
      peer.closed = true;
      main.key('p');
      await settled();
      assert.equal(opened, 2);
      assert.equal(main.doc.fullscreenElement, null);
    }
  }
});

test('G5 | one return click is consumed without focus or a deadline, and a key or fullscreen cancels it', async () => {
  const popup = async () => {
    const main = await load();
    main.win.open = () => remote();
    main.key('p');
    main.advance(18000);
    return main;
  };
  const main = await popup();
  main.click(main.pages[0]);
  assert.equal(main.win.location.hash, '#1');
  main.click(main.pages[0]);
  assert.equal(main.win.location.hash, '#2');
  for (const key of ['Tab', 'Home', 'PageDown', 'f']) {
    const other = await popup();
    other.key(key);
    await settled();
    other.click(other.pages[key === 'PageDown' ? 1 : 0]);
    assert.equal(other.win.location.hash, key === 'PageDown' ? '#2.1' : '#2');
  }
  const menu = await popup();
  menu.display.matches = true;
  menu.display.events.change();
  menu.click(menu.pages[0]);
  assert.equal(menu.win.location.hash, '#2');
  const blocked = await load();
  blocked.win.open = () => null;
  blocked.key('p');
  blocked.click(blocked.pages[0]);
  assert.equal(blocked.win.location.hash, '#2');
});

test('G6 | the first valid command after reload rebinds its sender, runs exactly once and replies', async () => {
  const start = await load({ hash: '#2' });
  const peer = remote();
  start.win.open = () => peer;
  start.key('p');
  const saved = start.win.history.state;
  const { nonce } = saved;
  const main = await load({ hash: '#2', historyState: saved });
  const other = remote();
  for (const message of [
    { type: 'cmd', cmd: 'goto', slide: 2, step: 1.5 },
    { type: 'cmd', cmd: 'next', app: 'unexpected' },
    { type: 'cmd', cmd: 'next', nonce: 'wrong' },
    { type: 'cmd', cmd: 'quit' }, { type: 'state' },
  ]) deliver(main, other, nonce, message);
  assert.equal(other.posted.length, 0);
  assert.equal(main.win.location.hash, '#2');
  deliver(main, peer, nonce, { type: 'cmd', cmd: 'next' });
  assert.equal(main.win.location.hash, '#2.1');
  assert.equal(peer.posted.length, 1);
  assert.equal(peer.posted[0].step, 1);
  assert.equal(peer.posted[0].timer.running, true);
  deliver(main, other, nonce, { type: 'hello' });
  deliver(main, other, nonce, { type: 'cmd', cmd: 'next' });
  assert.equal(other.posted.length, 0);
  assert.equal(main.win.location.hash, '#2.1');
  assert.equal(main.elements.notice.hidden, true);
  deliver(main, peer, nonce, { type: 'cmd', cmd: 'next' });
  assert.equal(main.win.location.hash, '#2.2');
  const reload = await load({ hash: '#2.2', historyState: main.win.history.state });
  deliver(reload, peer, nonce, { type: 'cmd', cmd: 'goto', slide: 3, step: 1 });
  assert.equal(reload.win.location.hash, '#3.1');
});

test('G6 | presenter detects a new opener document when visible, works with opaque origins and keeps F5 off notes', async () => {
  const opener = remote();
  opener.document = {};
  const p = await load({ hash: '#presenter=notes', opener });
  const answer = { type: 'state', slide: 1, step: 0, count: 3, steps: 0,
    full: true, black: false, timer: { elapsedMs: 500, running: true } };
  deliver(p, opener, 'notes', answer);
  assert.equal(opener.posted.length, 1);
  p.advance(250);
  p.win.interval();
  assert.equal(opener.posted.length, 1);
  opener.document = { readyState: 'loading' };
  p.win.interval();
  assert.equal(opener.posted.length, 1);
  opener.document.readyState = 'interactive';
  p.advance(250);
  p.win.interval();
  assert.equal(opener.posted.length, 2);
  assert.equal(opener.posted.at(-1).type, 'hello');
  let probes = 0;
  Object.defineProperty(opener, 'document', { get() { probes++; throw new Error('Opaque origin'); } });
  p.win.interval();
  p.win.events.focus();
  assert.equal(probes, 1);
  assert.equal(opener.posted.length, 3);
  assert.equal(opener.posted.at(-1).type, 'hello');
  assert.equal(p.key('F5'), true);
  await settled();
  assert.ok(!p.doc.fullscreenElement);
  assert.match(p.elements.notice.textContent, /P.*발표 창.*F/);
  assert.equal(opener.posted.length, 3);
  p.key('PageDown');
  assert.equal(opener.posted.at(-1).cmd, 'next');
  const replacement = remote();
  p.win.opener = replacement;
  p.win.interval();
  assert.equal(replacement.posted[0].type, 'hello');
  deliver(p, opener, 'notes', { ...answer, slide: 3, steps: 2 });
  assert.equal(p.elements.position.textContent, '1 / 3장');
  deliver(p, replacement, 'notes', answer);
  assert.equal(p.elements.connection.textContent, '연결됨');
});

test('G6 | gaps above five minutes restore a paused clock at the last saved elapsed time', async () => {
  const first = await load();
  first.key('PageDown');
  first.advance(21_000);
  first.win.events.pagehide();
  const historyState = first.win.history.state;
  assert.equal(historyState.timer.elapsedMs, 21_000);
  for (const gap of [0, 300_000, 300_001, 72_000_000]) {
    const main = await load({ hash: '#2', historyState, wallTime: historyState.savedAt + gap });
    const resumed = gap <= 300_000;
    assert.equal(main.win.history.state.timer.running, resumed);
    assert.equal(main.win.history.state.timer.elapsedMs, 21_000 + (resumed ? gap : 0));
    main.advance(1000);
    main.key('PageDown');
    assert.equal(main.win.history.state.timer.running, resumed);
    assert.equal(main.win.history.state.timer.elapsedMs, 21_000 + (resumed ? gap + 1000 : 0));
    main.key('f');
    await settled();
    assert.equal(main.win.history.state.timer.running, resumed);
  }
});

const delay = node => parseInt(node.style['--wait'], 10);
const part = (page, id) => page.querySelectorAll('.uas-el').find(node => node.dataset.id === id);

/* Keep the layout roles and identifiers used by the renderer, without depending on a layout module. */
function motionDeck(kind, parts) {
  const deck = fixture();
  const source = deck.scenes.flatMap(scene => scene.elements);
  const elements = parts.map(([id, type, step, anim, extra]) => ({
    ...source.find(el => el.type === type), id, type, step, anim, group: id.split('.')[0], ...extra,
  }));
  const title = source.find(el => el.id === 'head.title');
  deck.scenes = [{ ...deck.scenes[0], kind, elements: [title, ...elements], steps: Math.max(...elements.map(el => el.step)) }];
  return deck;
}

test('G5 | timeline marks, icons and captions follow their plain connecting line by 150 ms', async () => {
  const deck = motionDeck('timeline', [
    ['item-1.mark', 'ellipse', 0, 'grow'],
    ['item-2.link', 'line', 1, 'draw', { arrow: 'none', dash: false }],
    ['item-2.mark', 'ellipse', 1, 'grow'],
    ['item-2.icon', 'icon', 1, 'draw'],
    ['item-2.label', 'text', 1, 'fade'],
    ['item-2.desc', 'text', 1, 'fade'],
  ]);
  for (const clickSteps of [true, false]) {
    const { pages: [page], key, advance } = await load({ deck, clickSteps });
    const line = part(page, 'item-2.link');
    const first = part(page, 'item-1.mark');
    assert.ok(delay(first) > delay(part(page, 'head.title')));
    assert.equal(first.classList.contains('pending'), false);
    assert.equal(line.classList.contains('pending'), clickSteps);
    if (clickSteps) {
      key('PageDown');
      assert.equal(first.classList.contains('motion'), false);
    }
    assert.equal(line.classList.contains('pending'), false);
    assert.ok(line.querySelector('line'));
    assert.equal(line.querySelector('path'), undefined);
    if (clickSteps) assert.equal(delay(line), 0);
    for (const role of ['mark', 'icon', 'label', 'desc']) {
      const el = part(page, 'item-2.' + role);
      assert.equal(delay(el) - delay(line), 150);
      assert.ok(delay(el) + 340 <= (clickSteps ? 500 : 700));
    }
    if (clickSteps) {
      key('PageUp');
      assert.equal(page.querySelector('.motion'), undefined);
      assert.ok(line.classList.contains('pending'));
    }
    advance(700);
    assert.equal(page.querySelector('.motion'), undefined);
  }
});

test('G5 | cover and statement artwork stay together on either side, previews and reduced motion are static', async () => {
  for (const [offset, side] of [[0, 'right'], [-650, 'left'], [-318, 'center']]) {
    const deck = fixture();
    for (const el of deck.scenes[0].elements) if (el.group === 'art') el.x += offset;
    for (const kind of ['cover', 'statement']) {
      deck.scenes[0].kind = kind;
      const { pages: [page], key, elements, html } = await load({ deck });
      assert.equal(page.dataset.kind, kind);
      assert.equal(page.dataset.side, side);
      const art = page.querySelector('.uas-art');
      assert.equal(art.children.length, 3);
      assert.ok(art.classList.contains('motion'));
      assert.equal(art.querySelector('.motion'), undefined);
      assert.ok(delay(part(page, 'head.title')) < delay(art));
      assert.ok(delay(part(page, 'head.title')) < delay(part(page, 'head.sub')));
      assert.ok(html.includes('[data-kind="cover"][data-side="' + side + '"]'));
      key('o');
      assert.equal(elements.grid.querySelector('.motion'), undefined);
      assert.equal(elements.grid.querySelector('.uas-art').style['--wait'], undefined);
      const reduced = await load({ deck, reduced: true });
      assert.equal(reduced.elements.stage.querySelector('.motion, .start'), undefined);
    }
  }
});

test('S5 G5 | only the last of two, three or four terms grows as a unit after its operator', async () => {
  for (const count of [2, 3, 4]) {
    const terms = Array.from({ length: count }, (_, i) => {
      const id = 'item-' + (i + 1);
      const anim = i === count - 1 ? 'grow' : 'fade';
      return [
        ...(i ? [[id + '.operator', 'text', i, 'fade']] : []),
        [id + '.tile', 'rect', i, anim], [id + '.value', 'text', i, anim],
        [id + '.unit', 'text', i, anim], [id + '.label', 'text', i, anim],
      ];
    });
    const deck = motionDeck('equation', terms.flat());
    for (const clickSteps of [true, false]) {
      const { pages: [page], key } = await load({ deck, clickSteps });
      const results = page.querySelectorAll('.uas-result');
      assert.equal(results.length, 1);
      const [result] = results;
      const last = 'item-' + count;
      assert.equal(result.dataset.group, last);
      assert.deepEqual(result.children.map(el => el.dataset.id), ['tile', 'value', 'unit', 'label'].map(k => last + '.' + k));
      assert.ok(delay(part(page, 'item-1.value')) > delay(part(page, 'head.title')));
      for (let i = 1; i < count; ++i) {
        const op = part(page, 'item-' + (i + 1) + '.operator');
        assert.equal(op.classList.contains('pending'), clickSteps);
        if (clickSteps) {
          assert.equal(result.classList.contains('motion'), false);
          assert.ok(result.children.every(el => el.classList.contains('pending')));
          key('PageDown');
        }
        assert.ok(op.classList.contains('motion'));
        assert.equal(op.classList.contains('pending'), false);
      }
      assert.ok(result.classList.contains('motion'));
      assert.equal(result.querySelector('.motion, .pending'), undefined);
      assert.equal(delay(result) - delay(part(page, last + '.operator')), 95);
      assert.ok(delay(result) + 340 <= (clickSteps ? 500 : 700));
    }
  }
});

test('S5 G5 | check marks follow their rows on entry and on the next click', async () => {
  const checklist = motionDeck('checklist', [0, 1].flatMap(i => {
    const id = 'item-' + (i + 1);
    return [
      [id + '.row', 'rect', i, 'fade'], [id + '.box', 'rect', i, 'grow'],
      [id + '.tick', 'icon', i, 'draw'], [id + '.title', 'text', i, 'fade'],
    ];
  }));
  for (const clickSteps of [true, false]) {
    const { pages: [page], key } = await load({ deck: checklist, clickSteps });
    assert.ok(delay(part(page, 'item-1.row')) > delay(part(page, 'head.title')));
    for (const n of [1, 2]) {
      const click = clickSteps && n === 2;
      if (click) key('PageDown');
      const tick = part(page, 'item-' + n + '.tick');
      assert.equal(delay(tick) - delay(part(page, 'item-' + n + '.row')), 150);
      assert.equal(tick.dataset.anim, 'draw');
      assert.ok(delay(tick) + 340 <= (click ? 500 : 700));
    }
  }
});

test('G5 | separate comparison panels, step captions in order, and closing actions after the turn', async () => {
  const compare = motionDeck('compare', [
    ['item-1.panel', 'rect', 0, 'from-left'], ['item-1.icon', 'icon', 0, 'draw'],
    ['item-1.title', 'text', 0, 'from-left'], ['item-2.panel', 'rect', 1, 'from-right'],
    ['item-2.icon', 'icon', 1, 'draw'], ['item-2.title', 'text', 1, 'from-right'],
  ]);
  const split = await load({ deck: compare });
  const [first, second] = split.pages[0].querySelectorAll('.uas-pair');
  assert.ok(delay(first) > delay(part(split.pages[0], 'head.title')));
  assert.equal(first.querySelector('.pending'), undefined);
  assert.ok(second.children.every(el => el.classList.contains('pending')));
  split.key('PageDown');
  assert.equal(first.classList.contains('motion'), false);
  assert.equal(second.querySelector('.pending'), undefined);
  assert.equal(delay(second), 0);
  const both = await load({ deck: compare, clickSteps: false });
  const [left, right] = both.pages[0].querySelectorAll('.uas-pair');
  assert.equal(left.dataset.anim, 'from-left');
  assert.equal(right.dataset.anim, 'from-right');
  assert.ok(delay(right) > delay(left));
  assert.equal(delay(part(left, 'item-1.icon')) - delay(left), 65);
  const steps = motionDeck('steps', [
    ['item-1.number', 'text', 0, 'fade'], ['item-1.title', 'text', 0, 'fade'], ['item-1.desc', 'text', 0, 'fade'],
    ['item-2.number', 'text', 1, 'fade'], ['item-2.title', 'text', 1, 'fade'], ['item-2.desc', 'text', 1, 'fade'],
  ]);
  const list = await load({ deck: steps });
  const firstDelay = delay(part(list.pages[0], 'item-1.number'));
  assert.ok(firstDelay > delay(part(list.pages[0], 'head.title')));
  const offsets = n => ['number', 'title', 'desc'].map(role => delay(part(list.pages[0], 'item-' + n + '.' + role)));
  assert.deepEqual(offsets(1).map(ms => ms - firstDelay), [0, 45, 90]);
  list.key('PageDown');
  assert.deepEqual(offsets(2), [0, 45, 90]);
  const closing = motionDeck('closing', [
    ['art.turn', 'path', 0, 'draw'], ['art.tip', 'path', 0, 'draw'],
    ...[1, 2, 3].flatMap(n => [
      ['item-' + n + '.card', 'rect', 0, 'fade'], ['item-' + n + '.icon', 'icon', 0, 'draw'],
      ['item-' + n + '.next', 'line', 0, 'draw', { arrow: 'end' }],
    ]),
  ]);
  const { pages: [page], advance } = await load({ deck: closing });
  const chips = page.querySelectorAll('.uas-chip');
  assert.equal(delay(part(page, 'art.turn')), 0);
  assert.equal(delay(part(page, 'art.tip')), 155);
  assert.deepEqual(chips.map(delay), [245, 275, 305]);
  for (const chip of chips) {
    assert.equal(delay(chip), delay(chip.querySelector('.motion')));
    assert.ok(delay(chip) + 380 <= 700);
  }
  advance(700);
  assert.equal(page.querySelector('.motion, .start'), undefined);
});

test('A6 G5 | outgoing content fades within 120 ms over a persistent canvas, even on a quick return', async () => {
  for (const transition of ['fade', 'push']) {
    const { pages, elements, key, html } = await load({ transition });
    assert.match(html, /\.leaving \.uas-slide > :is\(\.uas-el,\.uas-unit\):not\(\[data-group="bg"\]\) \{\s*animation: depart 120ms ease-out both;/);
    assert.match(html, /@keyframes depart \{ to \{ opacity: 0; \} \}/);
    assert.match(html, /\.arriving \{ z-index: 2; animation: appear 300ms ease-out;/);
    key('PageDown');
    assert.ok(pages[0].classList.contains('leaving'));
    assert.ok(pages[1].classList.contains('arriving'));
    assert.equal(delay(part(pages[1], 'head.title')), 25);
    key('PageUp');
    assert.ok(pages[0].classList.contains('active'));
    assert.equal(elements.stage.querySelector('.motion, .leaving, .arriving'), undefined);
  }
  for (const options of [{ reduced: true }, { transition: 'none' }]) {
    const { key, elements } = await load(options);
    key('PageDown');
    assert.equal(elements.stage.querySelector('.leaving, .arriving'), undefined);
  }
});

test('S5 G5 | each entry has its first item, each connector is revealed with its destination, in both directions', async () => {
  for (const reduced of [false, true]) {
    const { pages, key, win } = await load({ reduced });
    const path = [[0, 0], [1, 0], [1, 1], [1, 2], [1, 3], [2, 0], [2, 1], [2, 2]];
    const check = ([i, step], forward) => {
      const page = pages[i];
      assert.equal(win.location.hash, '#' + (i + 1) + (step ? '.' + step : ''));
      const items = page.querySelectorAll('.uas-el').filter(el => el.dataset.group.startsWith('item-'));
      const shown = items.filter(el => !el.classList.contains('pending'));
      if (i) assert.equal(new Set(shown.map(el => el.dataset.group)).size, step + 1);
      for (const el of items) {
        const ordinal = Number(el.dataset.group.slice(5));
        assert.equal(Number(el.dataset.step), ordinal - 1);
        assert.equal(shown.includes(el), ordinal <= step + 1);
      }
      if (!forward || reduced) assert.equal(page.querySelector('.motion'), undefined);
      else if (i === 1) {
        const card = part(page, 'item-' + (step + 1) + '.card');
        if (step === 0) {
          assert.ok(delay(card) > delay(part(page, 'head.title')));
          assert.equal(shown.some(el => el.querySelector('line')), false);
        } else {
          const arrow = part(page, card.dataset.group + '.arrow');
          assert.equal(delay(arrow), 0);
          assert.equal(delay(card) - delay(arrow), 150);
          assert.ok(page.querySelectorAll('.motion').every(el => el.dataset.group === card.dataset.group));
        }
      }
    };
    check(path[0], true);
    for (const pos of path.slice(1)) { key('PageDown'); check(pos, true); }
    for (const pos of path.slice(0, -1).reverse()) { key('PageUp'); check(pos, false); }
  }
});

test('S5 G5 | a single item is present immediately and consumes no extra click', async () => {
  const deck = fixture();
  const flow = deck.scenes[1];
  flow.elements = flow.elements.filter(el => el.step === 0);
  flow.steps = 0;
  const { pages, key, win } = await load({ deck });
  key('PageDown');
  assert.equal(win.location.hash, '#2');
  const page = pages[1];
  const card = part(page, 'item-1.card');
  assert.equal(page.querySelector('.pending'), undefined);
  assert.ok(delay(card) > delay(part(page, 'head.title')));
  key('PageDown');
  assert.equal(win.location.hash, '#3');
  key('PageUp');
  assert.equal(win.location.hash, '#2');
  assert.equal(page.querySelector('.pending, .motion'), undefined);
  assert.ok(page.classList.contains('active'));
});

test('A6 G6 | leaving either fullscreen clears black for both windows without moving', async () => {
  for (const browser of [false, true]) {
    const main = await load({ hash: '#2.1' });
    const peer = remote();
    main.win.open = () => peer;
    main.key('p');
    deliver(main, peer, main.win.history.state.nonce, { type: 'hello' });
    if (browser) {
      main.display.matches = true;
      main.display.events.change();
    } else {
      main.key('f');
      await settled();
    }
    main.key('b');
    assert.equal(main.elements.black.hidden, false);
    assert.equal(peer.posted.at(-1).black, true);
    assert.equal(peer.posted.at(-1).full, true);
    if (browser) {
      main.key('h');
      assert.equal(main.elements.help.hidden, false);
      main.display.matches = false;
      main.display.events.change();
      assert.equal(main.elements.help.hidden, true);
    } else await main.doc.exitFullscreen();
    assert.equal(main.elements.black.hidden, true);
    assert.equal(peer.posted.at(-1).black, false);
    assert.equal(peer.posted.at(-1).full, false);
    assert.equal(main.win.location.hash, '#2.1');
    main.key('b');
    main.doc.events.fullscreenchange();
    assert.equal(main.elements.black.hidden, false);
  }
});

function trackWrites(win) {
  const writes = [];
  const replace = win.history.replaceState;
  win.history.replaceState = function (data, title, hash) {
    writes.push(hash);
    replace.call(this, data, title, hash);
  };
  return writes;
}

test('G6 | a command in the first 20 ms of reload and pagehide cannot replace the saved entry', async () => {
  const main = await load();
  const peer = remote();
  main.win.open = () => peer;
  main.key('p');
  const nonce = main.win.history.state.nonce;
  deliver(main, peer, nonce, { type: 'hello' });
  main.key('PageDown');
  main.advance(2300);
  const writes = trackWrites(main.win);
  main.win.events.beforeunload();
  const saved = main.win.history.state;
  assert.equal(saved.nonce, nonce);
  assert.equal(saved.timer.elapsedMs, 2300);
  assert.deepEqual(writes, ['#2']);
  main.advance(10);
  deliver(main, peer, nonce, { type: 'cmd', cmd: 'next' });
  assert.equal(peer.posted.at(-1).step, 1);
  main.advance(10);
  main.win.events.pagehide();
  assert.equal(main.win.history.state, saved);
  assert.equal(main.win.location.hash, '#2');
  main.advance(1100);
  assert.deepEqual(writes, ['#2']);
  const next = await load({ hash: main.win.location.hash, historyState: saved, wallTime: saved.savedAt + 25 });
  deliver(next, peer, nonce, { type: 'cmd', cmd: 'next' });
  assert.equal(next.win.location.hash, '#2.1');
  assert.equal(peer.posted.at(-1).timer.elapsedMs, 2325);
  assert.equal(peer.posted.at(-1).nonce, nonce);
});

test('G6 | cancelled unload keeps controls live and flushes only the newest position at one second', async () => {
  const main = await load({ hash: '#2' });
  const peer = remote();
  main.win.open = () => peer;
  main.key('p');
  const nonce = main.win.history.state.nonce;
  const writes = trackWrites(main.win);
  main.win.events.beforeunload();
  main.advance(15);
  deliver(main, peer, nonce, { type: 'cmd', cmd: 'next' });
  assert.equal(peer.posted.at(-1).step, 1);
  main.advance(984);
  main.key('PageDown');
  assert.equal(peer.posted.at(-1).step, 2);
  assert.equal(part(main.pages[1], 'item-3.card').classList.contains('pending'), false);
  assert.deepEqual(writes, ['#2']);
  main.advance(1);
  assert.deepEqual(writes, ['#2', '#2.2']);
  assert.equal(main.win.history.state.timer.elapsedMs, 985);
  assert.equal(main.win.history.state.nonce, nonce);
  main.key('PageDown');
  assert.deepEqual(writes, ['#2', '#2.2', '#2.3']);
  main.advance(1500);
  assert.equal(writes.length, 3);
});
