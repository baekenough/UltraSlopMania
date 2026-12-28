import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { fixture } from './fixture.mjs';

const script = await readFile(new URL('../../skills/ultra-ai-slide/lib/deck/player.client.js', import.meta.url), 'utf8');
let player;
runInNewContext(script, { __UAS_PLAYER_TEST__(api) { player = api; } });
const data = { app: 'ultra-ai-slide', clickSteps: true, slides: fixture().scenes };
const start = () => player.initial(data, 0);
const dispatch = (state, cmd, now = 0) => player.dispatch(state, typeof cmd === 'string' ? { cmd } : cmd, now).state;
const action = (state, key, mod = {}, now = 0, columns = 2) => player.keyAction(state, { key, ...mod }, now, columns);
function press(state, key, mod = {}, now = 0) {
  const command = action(state, key, mod, now);
  return command ? dispatch(state, command, now) : state;
}
const where = state => [state.slide, state.step];
const shift = { shiftKey: true };
const at = (slide, step = 0) => dispatch(start(), { cmd: 'goto', slide, step });

test('A6 G5 | all forward and reverse keys, each build once, no wrap', () => {
  const path = [[1, 0], [2, 0], [2, 1], [2, 2], [2, 3], [3, 0], [3, 1], [3, 2]];
  for (const key of ['ArrowRight', 'ArrowDown', ' ', 'PageDown', 'Enter']) {
    let state = start();
    for (const expected of path.slice(1)) {
      state = press(state, key);
      assert.deepEqual(where(state), expected, key);
    }
    assert.deepEqual(where(press(state, key)), path.at(-1));
  }
  for (const key of ['ArrowLeft', 'ArrowUp', ' ', 'PageUp', 'Backspace']) {
    const mod = key === ' ' ? shift : {};
    let state = at(3, 2);
    for (const expected of path.slice(0, -1).reverse()) {
      state = press(state, key, mod);
      assert.deepEqual(where(state), expected, key);
    }
    assert.deepEqual(where(press(state, key, mod)), path[0]);
  }
});

test('A6 G5 | twenty consecutive presses, shift skips, modifier exclusion and held keys', () => {
  let state = player.initial({ ...data, slides: Array(10).fill({ steps: 3 }) }, 0);
  for (let i = 1; i <= 20; ++i) {
    state = press(state, 'PageDown', {}, i);
    assert.deepEqual(where(state), [Math.floor(i / 4) + 1, i % 4]);
  }
  assert.deepEqual(where(press(at(2, 2), 'ArrowRight', shift)), [3, 0]);
  assert.deepEqual(where(press(at(3, 1), 'ArrowLeft', shift)), [2, 0]);
  assert.deepEqual(where(press(at(3, 2), 'ArrowRight', shift)), [3, 2]);
  assert.deepEqual(where(press(at(2, 2), 'Home')), [1, 0]);
  assert.deepEqual(where(press(at(2, 2), 'End')), [3, 0]);
  for (const key of ['ArrowRight', 'ArrowLeft', 'Enter', ' ', 'PageUp', 'Backspace']) {
    assert.equal(press(state, key, { repeat: true }), state);
  }
  for (const key of ['P', 'f', 'b', 'o', 'ArrowDown', 'PageDown', '?', 'Enter', '1', 'Escape']) {
    for (const mod of ['ctrlKey', 'metaKey', 'altKey']) assert.equal(action(state, key, { [mod]: true }), null);
  }
  state = player.initial({ ...data, clickSteps: false }, 0);
  assert.deepEqual(where(press(press(state, 'Enter'), 'Enter')), [3, 0]);
  assert.deepEqual(where(press(press(press(state, 'Enter'), 'Enter'), 'ArrowUp')), [2, 0]);
});

test('A6 | typed slide numbers, two-second expiry, clamping and hash round trip', () => {
  const typed = press(start(), '3', {}, 50);
  assert.deepEqual(where(press(typed, 'Enter', {}, 2049)), [3, 0]);
  assert.deepEqual(where(press(typed, 'Enter', {}, 2050)), [2, 0]);
  assert.equal(press(typed, '1', {}, 2050).digits, '1');
  assert.deepEqual(where(press(press(typed, '9'), 'Enter')), [3, 0]);
  assert.deepEqual(where(press(press(at(2, 2), '0'), 'Enter')), [1, 0]);
  assert.deepEqual(where(dispatch(start(), player.readHash('#999.100'))), [3, 2]);
  for (const [i, slide] of data.slides.entries()) {
    for (let step = 0; step <= slide.steps; step++) {
      const hash = player.hashFor(at(i + 1, step));
      assert.deepEqual(where(dispatch(start(), player.readHash(hash))), [i + 1, step]);
    }
  }
  for (const invalid of ['#', '#2.a', '#-1', '#2.', '#presenter=', '#2.0x1']) assert.equal(player.readHash(invalid), null);
  assert.equal(player.readHash('#print').cmd, 'print');
  assert.equal(player.readHash('#presenter=test-3').nonce, 'test-3');
});

test('A6 | overview selection, help, fullscreen, presenter, blackout and Escape', () => {
  for (const key of ['O', 'g']) {
    let state = press(start(), key);
    assert.equal(state.layer, 'overview');
    for (const [arrow, expected] of [['ArrowRight', 2], ['ArrowLeft', 1], ['ArrowDown', 3], ['ArrowUp', 1], ['ArrowRight', 2]]) {
      state = press(state, arrow);
      assert.equal(state.choice, expected);
    }
    assert.deepEqual(where(press(state, 'Enter')), [2, 0]);
    assert.equal(press(state, 'Enter').layer, '');
    assert.deepEqual(where(press(state, 'Escape')), [1, 0]);
    assert.equal(press(state, 'Escape').layer, '');
  }
  for (const key of ['b', '.']) {
    const black = press(at(2, 1), key);
    assert.ok(black.black);
    for (const nav of [key, 'Escape', 'ArrowRight', 'ArrowLeft', 'Enter', 'Home', 'End', 'PageDown', 'PageUp', ' ']) {
      assert.equal(press(black, nav).black, false);
    }
    assert.deepEqual(where(press(black, 'ArrowRight')), [2, 2]);
  }
  for (const key of ['?', 'H']) {
    const help = press(start(), key);
    assert.equal(help.layer, 'help');
    assert.equal(press(help, 'Escape').layer, '');
    assert.deepEqual(where(press(help, 'ArrowRight')), [1, 0]);
  }
  assert.equal(action(start(), 'P').cmd, 'presenter');
  assert.equal(action(start(), 'f').cmd, 'full');
});

test('A6 | touch zones, swipe directions, vertical gestures and drags', () => {
  const move = (x, to, y = 0) => player.gesture({ x, y: 0 }, { x: to, y }, 900);
  assert.equal(move(299, 299), 'prev');
  assert.equal(move(300, 300), 'next');
  assert.equal(move(890, 889), 'next');
  assert.equal(move(200, 140), 'next');
  assert.equal(move(500, 600), 'prev');
  assert.equal(move(300, 310, 200), null);
  assert.equal(move(500, 520), null);
});

test('A6 | adjustable notes and timer, no navigation reset', () => {
  let s = start();
  for (let i = 0; i < 12; ++i) s = dispatch(s, 'smaller');
  assert.equal(s.font, 24);
  s = dispatch(s, 'larger');
  assert.equal(s.font, 28);
  assert.equal(player.clock(s, 9000).elapsedMs, 0);
  s = dispatch(s, 'next', 0);
  s = dispatch(s, 'next', 300);
  s = dispatch(s, 'timer-toggle', 1200);
  assert.equal(player.clock(s, 8000).elapsedMs, 1200);
  s = dispatch(s, 'timer-toggle', 8300);
  assert.equal(player.clock(s, 9300).elapsedMs, 2200);
  s = dispatch(s, 'timer-reset', 9400);
  assert.equal(player.clock(s, 10400).elapsedMs, 1000);
  assert.equal(player.duration(3_661_000), '01:01:01');
});

test('A6 G3 G10 | absent, throwing and rejected optional APIs, printing after fonts', async () => {
  const log = [];
  const notify = message => log.push(message);
  const fail = () => { throw new Error('Unavailable'); };
  const reject = async () => fail();
  for (const requestFullscreen of [undefined, fail, reject]) {
    await player.fullscreen({ documentElement: { requestFullscreen } }, notify);
  }
  await player.fullscreen({ fullscreenElement: {}, exitFullscreen: reject }, notify);
  assert.equal(log.length, 4);
  const doc = { documentElement: { webkitRequestFullscreen() { doc.webkitFullscreenElement = {}; } },
    webkitExitFullscreen() { doc.webkitFullscreenElement = null; } };
  await player.fullscreen(doc, notify);
  assert.ok(doc.webkitFullscreenElement);
  await player.fullscreen(doc, notify);
  assert.equal(doc.webkitFullscreenElement, null);
  assert.ok(player.reduceMotion({ matchMedia: fail }));
  assert.equal(player.reduceMotion({}), false);
  assert.ok(player.reduceMotion({ matchMedia: () => ({ matches: true }) }));
  const classes = new Set();
  const document = { body: { classList: { add: cls => classes.add(cls), remove: cls => classes.delete(cls) } } };
  const printed = [];
  const win = { document, print: () => printed.push(classes.has('printing')) };
  let ready;
  document.fonts = { ready: new Promise(resolve => { ready = resolve; }) };
  const pending = player.printDeck(win, notify);
  assert.equal(printed.length, 0);
  ready();
  await pending;
  document.fonts = { ready: reject() };
  await player.printDeck(win, notify);
  delete document.fonts;
  await player.printDeck(win, notify);
  await player.printDeck({ document, print: fail }, notify);
  assert.deepEqual(printed, [true, true, true]);
  assert.equal(classes.size, 0);
  player.send({ postMessage: fail }, {}, notify);
  assert.equal(log.length, 7);
  for (const message of log) assert.doesNotMatch(message, /\./);
  assert.match(log[0], /없습니다\n브라우저/);
  assert.match(log[4], /못했습니다\n인쇄 미리보기/);
  assert.match(log[6], /없습니다\n창이/);
});

function popup(open) {
  return { crypto: { getRandomValues: bytes => bytes.fill(13) },
    location: { href: 'file:///talk.html#2.3' }, open, performance: { now: () => 123 } };
}

test('A6 G3 G6 | blocked popup, absent opener, timeout, retries, closed main and recovery', () => {
  for (const open of [undefined, () => null, () => { throw new Error('Blocked'); }]) {
    const s = at(2, 1);
    const result = player.openPresenter(s, popup(open));
    assert.equal(result.state, s);
    assert.match(result.notice, /팝업을 허용/);
    assert.match(result.notice, /P를 다시 누르십시오\n발표는 계속할 수 있습니다$/);
  }
  const peer = {};
  let s = player.initial(data, 0, 'abc');
  let tick = player.heartbeat(s, null, false, 0);
  assert.match(tick.state.status, /독립 모드/);
  assert.match(tick.state.status, /없습니다\n독립 모드/);
  s = dispatch(tick.state, 'next');
  assert.deepEqual(where(s), [2, 0]);
  tick = player.heartbeat(s, peer, false, 10);
  assert.equal(tick.out.type, 'hello');
  assert.equal(player.heartbeat(tick.state, peer, false, 1009).out, undefined);
  tick = player.heartbeat(tick.state, peer, false, 1010);
  assert.equal(tick.out.type, 'hello');
  tick = player.heartbeat(tick.state, peer, false, 3010);
  assert.match(tick.state.status, /응답이 없습니다/);
  assert.match(tick.state.status, /없습니다\n독립 모드에서 다시 연결합니다$/);
  assert.equal(tick.out.type, 'hello');
  const main = { ...at(2, 2), nonce: 'abc', peer: {} };
  const response = player.receive(main, main.peer, tick.out, 3011);
  s = player.receive(tick.state, peer, response.out, 3012).state;
  assert.equal(s.connected, true);
  assert.equal(player.heartbeat(s, peer, false, 5009).out, undefined);
  assert.equal(player.heartbeat(s, peer, false, 5010).out.type, 'hello');
  assert.equal(player.heartbeat(s, peer, false, 6012).state.connected, false);
  s = player.heartbeat(s, peer, true, 4020).state;
  assert.match(s.status, /닫혔습니다/);
  assert.match(s.status, /닫혔습니다\n독립 모드/);
  assert.equal(s.connected, false);
  assert.deepEqual(where(s), [2, 2]);
  assert.deepEqual(where(dispatch(s, 'next')), [2, 3]);
  assert.equal(player.clock(dispatch(s, 'timer-toggle', 4500), 5100).running, false);
});

test('A6 | source, app, nonce, direction and payload validation on both windows', () => {
  const main = { ...at(2, 1), nonce: 'abc', peer: {} };
  const presenter = { ...player.initial(data, 0, main.nonce), peer: {} };
  const request = { app: data.app, type: 'cmd', nonce: 'abc', cmd: 'next' };
  const reply = player.receive(main, main.peer, request, 5).out;
  for (const [target, message] of [[main, request], [presenter, reply]]) {
    for (const [source, payload] of [[null, message], [{}, message], [target.peer, null],
      [target.peer, { ...message, app: 'unrelated' }], [target.peer, { ...message, nonce: 'wrong' }],
      [target.peer, { ...message, type: 'unknown' }], [target.peer, target === main ? reply : request]]) {
      const result = player.receive(target, source, payload, 6);
      assert.equal(result.state, target);
      assert.equal(result.out, undefined);
      assert.match(result.notice, /무시했습니다/);
    }
  }
  for (const invalid of [{ cmd: 'goto', slide: '2' }, { cmd: 'goto', slide: 2, step: 1.1 }, { cmd: 'execute' }]) {
    assert.ok(player.receive(main, main.peer, { ...request, ...invalid }, 6).notice);
  }
  for (const invalid of [{ step: 9 }, { steps: 100 }, { count: 2 }, { slide: -1 }, { timer: null },
    { timer: { running: true, elapsedMs: Infinity } }, { black: 'true' }]) {
    assert.ok(player.receive(presenter, presenter.peer, { ...reply, ...invalid }, 6).notice);
  }
});

test('G6 | 50 moves over postMessage including queued commands, jumps, close and reopen', () => {
  let now = 10;
  let main = start();
  let presenter;
  let other;
  let deliveries = 0;
  const queue = [];
  const notify = message => assert.fail(message);
  const owner = {
    postMessage(message, origin) {
      assert.equal(origin, '*');
      const source = other;
      queue.push(() => {
        const result = player.receive(main, source, structuredClone(message), now);
        assert.equal(result.notice, undefined);
        main = result.state;
        player.send(main.peer, result.out, notify);
      });
    },
  };
  function drain() {
    while (queue.length) {
      now += 2;
      queue.shift()();
    }
    assert.deepEqual(where(presenter), where(main));
    assert.equal(presenter.black, main.black);
    assert.equal(presenter.timer.running, main.timer.running);
    assert.ok(Math.abs(player.clock(main, now).elapsedMs - player.clock(presenter, now).elapsedMs) < 200);
  }
  function connect() {
    other = {
      closed: false,
      postMessage(message, origin) {
        assert.equal(origin, '*');
        queue.push(() => {
          const result = player.receive(presenter, owner, structuredClone(message), now);
          assert.equal(result.notice, undefined);
          presenter = result.state;
          assert.deepEqual(where(presenter), [message.slide, message.step]);
          deliveries++;
        });
      },
    };
    const opened = player.openPresenter(main, popup((href, name, features) => {
      assert.match(href, /^file:\/\/\/talk\.html#presenter=[a-f0-9]{32}$/);
      assert.equal(name, '_blank');
      assert.doesNotMatch(features, /noopener/);
      return other;
    }));
    main = opened.state;
    const hello = player.heartbeat(player.initial(data, now, main.nonce), owner, false, now);
    presenter = hello.state;
    player.send(owner, hello.out, notify);
    drain();
    assert.ok(presenter.connected);
  }
  connect();
  const actions = ['next', 'next', 'prev', 'next-slide', 'prev-slide', 'next', 'prev',
    { cmd: 'goto', slide: 2, step: 3 }, 'prev', { cmd: 'goto', slide: 1, step: 0 }];
  const controls = new Map([[5, 'black'], [16, 'timer-reset'], [26, 'timer-toggle'], [28, 'timer-toggle']]);
  for (let i = 0; i < 50; ++i) {
    if (controls.has(i)) {
      player.send(owner, player.dispatch(presenter, { cmd: controls.get(i) }, now).out, notify);
      drain();
    }
    if (i === 27) {
      other.closed = true;
      const before = player.clock(main, now).elapsedMs;
      now += 1200;
      connect();
      assert.equal(presenter.timer.elapsedMs, before);
    }
    const command = i >= 10 && i < 15 ? 'next' : actions[i % actions.length];
    const fromPresenter = i % 2 === 1 || (i >= 10 && i < 15);
    const s = fromPresenter ? presenter : main;
    const result = player.dispatch(s, typeof command === 'string' ? { cmd: command } : command, now);
    if (fromPresenter) {
      assert.deepEqual(where(result.state), where(presenter));
      presenter = result.state;
    } else main = result.state;
    player.send(s.peer, result.out, notify);
    if (i < 10 || i >= 14) drain();
    now += 1;
  }
  assert.equal(deliveries, 50 + controls.size + 2);
});
