(() => {
  'use strict';

  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const moves = ['next', 'prev', 'next-slide', 'prev-slide', 'goto'];
  const commands = [...moves, 'black', 'timer-toggle', 'timer-reset'];
  const pad = number => String(number).padStart(2, '0');
  const match = (a, b) => a.slide === b.slide && a.step === b.step;

  function initial(data, now, nonce = '') {
    return {
      app: data.app, limits: data.slides.map(slide => data.clickSteps ? slide.steps : 0),
      slide: 1, step: 0, black: false, full: false,
      timer: { elapsedMs: 0, running: false, started: false, at: now },
      layer: '', choice: 1, digits: '', expires: 0, font: 28,
      presenter: !!nonce, nonce, peer: null, connected: false, status: '',
      since: now, helloAt: -Infinity, recovering: false,
    };
  }

  function position(state, slide, step = 0) {
    const n = clamp(slide, 1, state.limits.length);
    return { slide: n, step: clamp(step, 0, state.limits[n - 1]) };
  }

  function destination(s, action) {
    const last = s.limits[s.slide - 1];
    switch (action.cmd) {
      case 'next':
        if (s.step < last) return position(s, s.slide, s.step + 1);
        if (s.slide < s.limits.length) return position(s, s.slide + 1);
        break;
      case 'prev':
        if (s.step > 0) return position(s, s.slide, s.step - 1);
        if (s.slide > 1) return position(s, s.slide - 1, s.limits[s.slide - 2]);
        break;
      case 'next-slide':
        if (s.slide < s.limits.length) return position(s, s.slide + 1);
        break;
      case 'prev-slide':
        if (s.slide > 1) return position(s, s.slide - 1);
        break;
      case 'goto': return position(s, action.slide, action.step);
    }
    return position(s, s.slide, s.step);
  }

  function readHash(hash) {
    if (hash === '#print') return { cmd: 'print' };
    const presenter = /^#presenter=([\w-]+)$/.exec(hash);
    if (presenter) return { cmd: 'presenter', nonce: presenter[1] };
    const parts = /^#(\d+)(?:\.(\d+))?$/.exec(hash);
    return parts ? { cmd: 'goto', slide: Number(parts[1]), step: Number(parts[2] || 0) } : null;
  }

  function hashFor(s) {
    return '#' + s.slide + (s.step ? '.' + s.step : '');
  }

  function clock(s, now) {
    const { elapsedMs, at, running } = s.timer;
    return { elapsedMs: elapsedMs + (running ? Math.max(0, now - at) : 0), running };
  }

  function startClock(s, now) {
    return s.timer.started ? s : { ...s, timer: { ...s.timer, started: true, running: true, at: now } };
  }

  /* The monotonic clock resets on reload. Anchor only the saved snapshot to wall time. */
  function saveSession(s, now, wallTime) {
    return { app: s.app, nonce: s.nonce, savedAt: wallTime,
      timer: { ...clock(s, now), started: s.timer.started } };
  }

  function restoreSession(s, saved, now, wallTime) {
    if (s.presenter || !saved || saved.app !== s.app || !Number.isFinite(saved.savedAt)) return s;
    const { timer, nonce } = saved;
    if (!Number.isFinite(timer?.elapsedMs) || timer.elapsedMs < 0 || typeof timer.running !== 'boolean' ||
        typeof timer.started !== 'boolean' || (timer.running && !timer.started)) return s;
    const gap = Math.max(0, wallTime - saved.savedAt);
    const running = timer.running && gap <= 5 * 60_000;
    const recovering = typeof nonce === 'string' && /^[a-f0-9]{32}$/.test(nonce);
    return { ...s, nonce: recovering ? nonce : '', recovering,
      timer: { ...timer, running, elapsedMs: timer.elapsedMs + (running ? gap : 0), at: now } };
  }

  function duration(ms) {
    const seconds = Math.floor(ms / 1000);
    return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map(pad).join(':');
  }

  function keyAction(s, event, now, columns = 1) {
    if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return null;
    let key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    if (/[^\x00-\x7f]/.test(key) && /^Key[A-Z]$/.test(event.code)) key = event.code.slice(3).toLowerCase();
    if (key === 'F5') return { cmd: event.repeat ? 'ignore' : 'enter-full' };
    if (key === 'Escape') return { cmd: 'close' };
    if (key === 'h' || key === '?') return { cmd: 'help' };
    if (key === 'o' || key === 'g') return { cmd: 'overview' };
    const pageKey = key === 'PageDown' || key === 'PageUp';
    if (pageKey && event.repeat) return { cmd: 'ignore' };
    if (s.layer === 'help') return pageKey ? { cmd: 'close' } : null;
    if (s.layer === 'overview') {
      const delta = { ArrowLeft: -1, ArrowUp: -columns, ArrowRight: 1, ArrowDown: columns,
        PageUp: -1, PageDown: 1 }[key];
      if (typeof delta === 'number') {
        const end = s.limits.length;
        const choice = key === 'ArrowUp' && s.choice <= columns ? s.choice
          : key === 'ArrowDown' && Math.ceil(s.choice / columns) === Math.ceil(end / columns) ? s.choice
            : clamp(s.choice + delta, 1, end);
        return { cmd: 'choose', choice };
      }
      return key === 'Enter' ? { cmd: 'goto', slide: s.choice } : null;
    }
    if (s.presenter && (key === '[' || key === ']')) return { cmd: 'scroll', direction: key === '[' ? -1 : 1 };
    if (/^\d$/.test(key)) {
      const digits = (now < s.expires ? s.digits : '') + key;
      return { cmd: 'digits', digits: String(Math.min(Number(digits), 9999)) };
    }
    if (key === 'Enter' && s.digits && now < s.expires) return { cmd: 'goto', slide: Number(s.digits) };
    if (key === 'Home' || key === 'End') return { cmd: 'goto', slide: key === 'Home' ? 1 : s.limits.length };
    const shift = event.shiftKey;
    const cmd = {
      ArrowRight: shift ? 'next-slide' : 'next', ArrowDown: 'next', ' ': shift ? 'prev' : 'next',
      PageDown: 'next', Enter: 'next', ArrowLeft: shift ? 'prev-slide' : 'prev',
      ArrowUp: 'prev', PageUp: 'prev', Backspace: 'prev', b: 'black', '.': 'black', f: 'full', p: 'presenter',
    }[key];
    if (typeof cmd !== 'string') return null;
    return { cmd: event.repeat ? 'ignore' : cmd };
  }

  function gesture(start, end, width) {
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    if (Math.abs(dx) >= 40 && Math.abs(dx) > Math.abs(dy) * 1.4) return dx < 0 ? 'next' : 'prev';
    if (Math.hypot(dx, dy) > 12) return null;
    return end.x < width / 3 ? 'prev' : 'next';
  }

  function snapshot(s, now) {
    return { type: 'state', slide: s.slide, step: s.step, steps: s.limits[s.slide - 1],
      count: s.limits.length, black: s.black, full: s.full, timer: clock(s, now) };
  }

  function packet(s, message) {
    return { app: s.app, nonce: s.nonce, ...message };
  }

  function answer(state, now) {
    return { state, out: state.peer ? packet(state, snapshot(state, now)) : null };
  }

  /* Only the main window changes the shared position while the two views are linked. */
  function dispatch(s, action, now) {
    let { cmd } = action;
    if (cmd === 'ignore') return { state: s };
    let state = { ...s, digits: '', expires: 0 };
    if (cmd === 'digits') return { state: { ...state, digits: action.digits, expires: now + 2000 } };
    if (cmd === 'choose') return { state: { ...state, choice: action.choice } };
    if (cmd === 'overview' || cmd === 'help') {
      return { state: { ...state, layer: s.layer === cmd ? '' : cmd, choice: s.slide } };
    }
    if (cmd === 'larger' || cmd === 'smaller') {
      return { state: { ...state, font: clamp(s.font + (cmd === 'larger' ? 4 : -4), 24, 48) } };
    }
    if (cmd === 'close') {
      if (s.layer || !s.black) return { state: { ...state, layer: '' } };
      cmd = 'black';
    }
    if (!commands.includes(cmd)) return { state };
    if (moves.includes(cmd)) state.layer = '';
    if (s.presenter && s.connected) {
      const request = cmd === 'goto' ? { cmd, ...destination(s, action) } : { cmd };
      return { state, out: packet(s, { type: 'cmd', ...request }) };
    }
    if (cmd === 'black') state.black = !s.black;
    else if (cmd === 'timer-toggle' || cmd === 'timer-reset') {
      state.timer = { ...clock(s, now), started: s.timer.started || cmd === 'timer-toggle', at: now };
      if (cmd === 'timer-reset') state.timer.elapsedMs = 0;
      else state.timer.running = !state.timer.running;
    } else {
      state = { ...state, ...destination(s, action), black: false };
      if (!match(s, state)) state = startClock(state, now);
    }
    return s.presenter ? { state } : answer(state, now);
  }

  function checkMessage(s, source, m) {
    if (!s.peer || s.peer !== source) return '연결되지 않은 창의 요청을 무시했습니다';
    if (!m || m.app !== s.app || !s.nonce || m.nonce !== s.nonce) return '연결 정보가 달라 요청을 무시했습니다';
    if (!s.presenter) {
      if (m.type === 'hello') return '';
      if (m.type === 'cmd' && commands.includes(m.cmd) && (m.cmd !== 'goto' ||
        (Number.isSafeInteger(m.slide) && (m.step === undefined || Number.isSafeInteger(m.step))))) return '';
    } else if (m.type === 'state' && m.count === s.limits.length &&
      Number.isInteger(m.slide) && m.slide >= 1 && m.slide <= m.count &&
      m.steps === s.limits[m.slide - 1] && Number.isInteger(m.step) && m.step >= 0 && m.step <= m.steps &&
      typeof m.black === 'boolean' && typeof m.full === 'boolean' && Number.isFinite(m.timer?.elapsedMs) &&
      m.timer.elapsedMs >= 0 && typeof m.timer.running === 'boolean') return '';
    return '잘못된 발표 정보를 무시했습니다';
  }

  function receive(s, source, m, now) {
    /* Validate even the first command before committing a recovered WindowProxy. */
    const candidate = !s.presenter && s.recovering && !s.peer && source
      ? { ...s, peer: source, recovering: false } : s;
    const problem = checkMessage(candidate, source, m);
    if (problem) return { state: s, notice: problem };
    if (!s.presenter) return m.type === 'hello' ? answer(candidate, now) : dispatch(candidate, m, now);
    return { state: { ...s, connected: true, since: now, status: '연결됨',
      slide: m.slide, step: m.step, black: m.black, full: m.full,
      timer: { elapsedMs: m.timer.elapsedMs, running: m.timer.running, at: now,
        started: m.timer.running || m.timer.elapsedMs > 0 } } };
  }

  function heartbeat(s, opener, closed, now, immediate = false) {
    const state = { ...s };
    if (!opener || closed) {
      state.connected = false;
      state.status = closed || s.peer ? '발표 창이 닫혔습니다\n독립 모드로 계속합니다'
        : '발표 창이 없습니다\n독립 모드로 계속합니다';
      return { state };
    }
    if (s.peer !== opener) {
      state.peer = opener;
      state.connected = false;
      state.since = now;
      immediate = true;
    }
    if (now - state.since >= 3000) {
      state.connected = false;
      state.status = '발표 창에서 응답이 없습니다\n독립 모드에서 다시 연결합니다';
    } else if (!state.connected) state.status = '발표 창에 연결하고 있습니다';
    if (!immediate && now - s.helloAt < (state.connected ? 2000 : 1000)) return { state };
    state.helloAt = now;
    return { state, out: packet(state, { type: 'hello' }) };
  }

  function reduceMotion(win) {
    try { return !!win.matchMedia?.('(prefers-reduced-motion: reduce)').matches; }
    catch { return true; }
  }

  function isFull(doc) {
    try { return !!(doc.fullscreenElement || doc.webkitFullscreenElement); }
    catch { return false; }
  }

  async function fullscreen(doc, notify) {
    const exiting = isFull(doc);
    try {
      const target = exiting ? doc : doc.documentElement;
      const toggle = target === doc ? doc.exitFullscreen || doc.webkitExitFullscreen
        : target.requestFullscreen || target.webkitRequestFullscreen;
      await toggle.call(target);
      return true;
    } catch {
      notify(exiting ? '브라우저 메뉴에서 전체 화면을 끝내십시오'
        : '전체 화면을 열 수 없습니다\n브라우저 메뉴에서 전체 화면을 선택하십시오');
      return false;
    }
  }

  /* The browser can release a screen lock as soon as its tab is hidden. */
  function screenLock(win) {
    let wanted = false;
    let pending = false;
    let held;
    async function release(lock) {
      try { await lock?.release?.(); }
      catch { /* The browser may have already released this lock. */ }
    }
    async function request() {
      if (!wanted || pending || win.document.hidden || (held && !held.released)) return;
      pending = true;
      try {
        const lock = await win.navigator?.wakeLock?.request('screen');
        if (win.document.hidden) void release(lock);
        else held = lock;
      } catch {
        /* A missing permission or low battery must not interrupt navigation. */
      } finally {
        pending = false;
      }
    }
    win.document.addEventListener('visibilitychange', () => {
      if (win.document.hidden) {
        void release(held);
        held = null;
      } else void request();
    });
    return () => {
      wanted = true;
      void request();
    };
  }

  async function captureEscape(win, enabled) {
    try {
      const keyboard = win.navigator?.keyboard;
      if (enabled) await keyboard?.lock?.(['Escape']);
      else await keyboard?.unlock?.();
    } catch {
      /* Without keyboard lock, fullscreenchange closes the open layer. */
    }
  }

  async function printDeck(win, notify) {
    const doc = win.document;
    doc.body.classList.add('printing');
    try {
      /* Force the stacked pages to participate in font selection before reading ready. */
      doc.body.getBoundingClientRect?.();
      try { await doc.fonts?.ready; }
      catch { notify('글꼴을 확인하지 못했습니다\n인쇄 미리보기에서 글자가 잘 보이는지 확인하십시오'); }
      await win.print();
    } catch {
      notify('브라우저 메뉴에서 인쇄를 선택하십시오');
    } finally {
      doc.body.classList.remove('printing');
    }
  }

  function openPresenter(s, win) {
    try {
      if (s.peer && !s.peer.closed) {
        s.peer.focus();
        return answer(s, win.performance.now());
      }
      const bytes = win.crypto.getRandomValues(new Uint8Array(16));
      const nonce = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
      const url = win.location.href.split('#')[0] + '#presenter=' + nonce;
      const peer = win.open(url, '_blank', 'popup,width=1280,height=720');
      if (peer) return { state: { ...s, peer, nonce, recovering: false } };
    } catch {
      /* The browser can throw instead of returning null for a blocked popup. */
    }
    return { state: s, notice: '팝업을 허용한 뒤 P를 다시 누르십시오\n발표는 계속할 수 있습니다' };
  }

  function send(peer, message, notify) {
    try { peer.postMessage(message, '*'); }
    catch { notify('다른 창에 연결할 수 없습니다\n창이 열려 있는지 확인하십시오'); }
  }

  /* Offsets are local to a single click. On entry the whole sequence must fit in 700 ms. */
  function delayFor(slide, el, base, linked, connector) {
    const { group, anim, id = '' } = el.dataset;
    const { kind, artSide } = slide;
    if (group === 'header') return 0;
    if (group === 'head') return id === 'head.sub' ? 110 : 25;
    if (group === 'art' && artSide) {
      const picture = kind === 'statement' ? 95 : 65;
      return picture + (anim === 'draw' ? 65 : 0);
    }
    if (kind === 'closing') {
      if (group === 'art') return id === 'art.tip' ? 155 : 0;
      if (group.startsWith('item-')) {
        const index = Number(group.slice(5)) - 1;
        return (artSide ? 160 : 245) + clamp(index, 0, 2) * 30;
      }
    }
    if (linked && !connector) return base + 150;
    if (kind === 'equation' && el.classList.contains('uas-result')) return base + 95;
    if (kind === 'checklist' && id.endsWith('.tick')) return base + 150;
    if (kind === 'steps' && id.endsWith('.title')) return base + 45;
    if (kind === 'steps' && id.endsWith('.desc')) return base + 90;
    if (kind === 'compare' && anim === 'draw') return base + 65;
    return base;
  }

  function boot(win) {
    const doc = win.document;
    const byId = id => doc.getElementById(id);
    const now = () => win.performance.now();
    const data = JSON.parse(byId('uas-deck').textContent);
    const title = doc.title;
    const pages = Array.from(byId('stage').children);
    const route = readHash(win.location.hash);
    let state = initial(data, now(), route?.nonce);
    if (!state.presenter) {
      try { state = restoreSession(state, win.history.state, now(), Date.now()); }
      catch { /* A restricted viewer may not expose history state. */ }
    }
    if (route?.cmd === 'goto') state = { ...state, ...destination(state, route) };
    let endMotion, idle, hideNotice, clearDigits, waitingForExit;
    let historyBlockedUntil = 0, pendingHash;
    let display, immersive = false, escapeLocked = false, wakeStarted = false;
    let returningFromNotes = false;
    const keepAwake = screenLock(win);
    const body = doc.body;
    const grid = byId('grid');
    const text = (id, value) => { byId(id).textContent = value; };
    const eachElement = (node, fn) => node.querySelectorAll('.uas-el').forEach(fn);
    const stepOf = el => data.clickSteps ? Number(el.dataset.step) : 0;

    function notice(value) {
      text('notice', value);
      byId('notice').hidden = false;
      win.clearTimeout(hideNotice);
      hideNotice = win.setTimeout(() => { byId('notice').hidden = true; }, 4800);
    }

    function awake() {
      body.classList.remove('idle');
      win.clearTimeout(idle);
      idle = win.setTimeout(() => {
        if (immersive && !state.presenter) body.classList.add('idle');
      }, 3000);
    }

    function syncEscape() {
      const wanted = immersive && !!state.layer;
      if (wanted === escapeLocked) return;
      escapeLocked = wanted;
      void captureEscape(win, wanted);
    }

    function fullChanged() {
      const active = isFull(doc) || !!display?.matches;
      if (immersive === active) return;
      immersive = active;
      awake();
      if (!active && state.layer) apply(dispatch(state, { cmd: 'close' }, now()));
      if (active) {
        returningFromNotes = false;
        keepAwake();
      }
      if (!state.presenter) {
        const next = { ...state, full: active, black: active && state.black };
        apply(answer(active ? startClock(next, now()) : next, now()));
      } else if (!state.connected && active) {
        apply({ state: startClock(state, now()) });
      }
      syncEscape();
      if (!active && waitingForExit) {
        win.clearTimeout(waitingForExit);
        waitingForExit = null;
        openNotes();
      }
    }

    function openNotes() {
      const result = openPresenter(state, win);
      returningFromNotes = !!result.state.peer && !result.notice;
      apply(result);
    }

    async function showPresenter() {
      if (waitingForExit) return;
      /* Even focusing an existing popup can end the audience's fullscreen. */
      if (immersive && state.peer) {
        try { if (!state.peer.closed) return; }
        catch { return; }
      }
      finish();
      if (isFull(doc)) {
        if (!await fullscreen(doc, notice)) return;
        fullChanged();
        /* Prefixed exits may return before the window actually leaves fullscreen. */
        if (immersive) {
          waitingForExit = win.setTimeout(() => {
            waitingForExit = null;
            notice('전체 화면을 끝낸 뒤 P를 다시 누르십시오');
          }, 1500);
          return;
        }
      } else if (display?.matches) {
        notice('브라우저의 전체 화면을 끝낸 뒤 P를 누르십시오');
        return;
      }
      openNotes();
    }

    function finish() {
      win.clearTimeout(endMotion);
      byId('stage').querySelectorAll('.motion, .leaving, .arriving').forEach(node => {
        node.classList.remove('motion', 'leaving', 'arriving', 'start');
        node.style.removeProperty('--wait');
      });
    }

    /* Move related artwork as one unit. Keep strokes inside the moving coordinate system. */
    function groupParts(page, slide) {
      page.dataset.kind = slide.kind;
      if (slide.artSide) page.dataset.side = slide.artSide;
      let group;
      eachElement(page, el => {
        const { anim, group: name, step, id } = el.dataset;
        let unit;
        if (slide.artSide && name === 'art') unit = 'uas-art';
        else if (slide.kind === 'equation' && name === slide.resultGroup &&
          !id.endsWith('.operator')) unit = 'uas-result';
        else if (name.startsWith('item-') && slide.kind === 'dialog') unit = 'uas-bubble';
        else if (name.startsWith('item-') && slide.kind === 'compare') unit = 'uas-pair';
        else if (name.startsWith('item-') && slide.kind === 'closing') unit = 'uas-chip';
        else return;
        if (!group || group !== el.previousElementSibling || group.dataset.group !== name ||
            group.dataset.step !== step) {
          group = doc.createElementNS(el.namespaceURI, 'g');
          group.classList.add('uas-unit', unit);
          Object.assign(group.dataset, { group: name, anim: unit === 'uas-result' ? 'grow' : anim, step });
          el.parentNode.insertBefore(group, el);
        }
        group.append(el);
      });
    }

    function stage(old) {
      const page = pages[state.slide - 1];
      const slide = data.slides[state.slide - 1];
      const entry = old?.slide !== state.slide;
      if (entry) doc.title = slide.title + ' · ' + title;
      const forward = !old || old.slide < state.slide || (!entry && old.step < state.step);
      const animate = forward && !reduceMotion(win) && !state.black;
      const transition = animate && old && entry && data.transition !== 'none';
      if (entry && old) {
        const previous = pages[old.slide - 1];
        previous.classList.remove('active');
        previous.setAttribute('aria-hidden', 'true');
        if (transition) previous.classList.add('leaving');
      }
      page.classList.add('active');
      page.removeAttribute('aria-hidden');
      if (transition) page.classList.add('arriving');
      const reveal = new Set();
      const groups = new Set();
      const connectors = new Set();
      const linked = new Set();
      eachElement(page, el => {
        const step = stepOf(el);
        el.classList.toggle('pending', step > state.step);
        if (animate && step <= state.step && (entry || step > old.step) && el.dataset.anim !== 'none') {
          groups.add(el.dataset.group);
          const part = el.parentNode.classList.contains('uas-unit') ? el.parentNode : el;
          reveal.add(part);
          if (el.dataset.anim === 'draw') {
            reveal.add(el);
            const timeline = slide.kind === 'timeline' && el.dataset.id.endsWith('.link');
            if (el.querySelector('line') && (timeline || el.querySelector('path'))) {
              connectors.add(el);
              linked.add(el.dataset.group);
            }
          }
        }
      });
      if (reveal.size) {
        const budget = connectors.size || slide.kind === 'checklist' ? 190 : 220;
        const spacing = entry ? Math.min(85, budget / Math.max(1, groups.size - 1)) : 0;
        const order = Array.from(groups);
        for (const el of reveal) {
          const base = Math.round(order.indexOf(el.dataset.group) * spacing);
          const delay = delayFor(slide, el, base, linked.has(el.dataset.group), connectors.has(el));
          el.style.setProperty('--wait', delay + 'ms');
          el.classList.add('start');
        }
        /* Commit the starting pose before transitioning to the SVG attributes. */
        page.getBoundingClientRect();
        for (const el of reveal) {
          el.classList.add('motion');
          el.classList.remove('start');
        }
      }
      if (transition || reveal.size) endMotion = win.setTimeout(finish, entry ? 700 : 500);
      text('counter', state.slide + ' / ' + pages.length);
      const fraction = (state.step + 1) / (state.limits[state.slide - 1] + 1);
      byId('progress').style.width = (100 * (state.slide - 1 + fraction) / pages.length) + '%';
    }

    function updateHash() {
      if (state.presenter) return;
      win.clearTimeout(pendingHash);
      const wait = historyBlockedUntil - now();
      if (wait > 0) {
        /* A cancelled navigation still needs the most recent position and clock. */
        pendingHash = win.setTimeout(updateHash, Math.ceil(wait));
        return;
      }
      try { win.history.replaceState(saveSession(state, now(), Date.now()), '', hashFor(state)); }
      catch { /* Some file viewers disallow even same-document history updates. */ }
    }

    function copy(slide, step) {
      const svg = pages[slide - 1].querySelector('svg').cloneNode(true);
      svg.querySelectorAll('.uas-unit').forEach(group => {
        group.classList.remove('start', 'motion');
        group.style.removeProperty('--wait');
      });
      eachElement(svg, el => {
        el.classList.remove('start', 'motion');
        el.classList.toggle('pending', stepOf(el) > step);
        el.style.removeProperty('--wait');
      });
      return svg;
    }

    function showClock() {
      const time = new Date();
      text('clock', pad(time.getHours()) + ':' + pad(time.getMinutes()));
      text('timer', duration(clock(state, now()).elapsedMs));
      text('toggle', state.timer.running ? '일시 정지' : state.timer.started ? '다시 시작' : '시작');
    }

    function fitNotes() {
      const panel = byId('presenter');
      const notes = byId('notes');
      const top = notes.scrollTop;
      panel.classList.remove('long-notes');
      const overflow = notes.scrollHeight > notes.clientHeight + 1;
      panel.classList.toggle('long-notes', overflow);
      byId('scroll-hint').hidden = !overflow;
      notes.scrollTop = top;
    }

    function presenter(old) {
      byId('full-hint').hidden = !state.connected || state.full;
      if (state.status !== old?.status) {
        text('connection', state.status);
        byId('connection').classList.toggle('online', state.connected);
      }
      if (state.black !== old?.black) {
        text('shade', state.black ? '화면 복원' : '화면 가리기');
        text('now-label', state.black ? '현재 화면 · 가림' : '현재 화면');
      }
      if (old?.timer !== state.timer) showClock();
      if (old?.font !== state.font) {
        byId('notes').style.fontSize = state.font + 'px';
        if (old) fitNotes();
      }
      if (old && match(state, old)) return;
      const steps = state.limits[state.slide - 1];
      text('position', state.slide + ' / ' + pages.length + '장' +
        (steps ? ' · ' + state.step + ' / ' + steps + '단계' : ''));
      byId('now').replaceChildren(copy(state.slide, state.step));
      const next = destination(state, { cmd: 'next' });
      if (match(next, state)) {
        text('next-label', '발표 끝');
        text('next', '마지막 화면입니다');
      } else {
        text('next-label', next.slide === state.slide ? '다음 단계 · ' + next.step : '다음 장 · ' + next.slide);
        byId('next').replaceChildren(copy(next.slide, next.step));
      }
      if (state.slide !== old?.slide) {
        text('notes', data.slides[state.slide - 1].notes);
        byId('notes').scrollTop = 0;
        fitNotes();
      }
    }

    function makeGrid() {
      data.slides.forEach((slide, i) => {
        const button = doc.createElement('button');
        button.dataset.slide = String(i + 1);
        const caption = doc.createElement('span');
        caption.textContent = pad(i + 1) + '  ' + slide.title;
        button.append(copy(i + 1, Infinity), caption);
        grid.append(button);
      });
    }

    function layers(old) {
      if (old?.layer !== state.layer) {
        byId('help').hidden = state.layer !== 'help';
        byId('overview').hidden = state.layer !== 'overview';
        const panel = byId(state.presenter ? 'presenter' : 'controls');
        panel.inert = !!state.layer;
        if (state.layer === 'help') byId('help').querySelector('button').focus();
        if (state.layer === 'overview' && !grid.children.length) makeGrid();
      }
      if (state.layer === 'overview' && (old?.layer !== state.layer || old.choice !== state.choice)) {
        Array.from(grid.children).forEach((card, i) => {
          card.tabIndex = state.choice === i + 1 ? 0 : -1;
          card.setAttribute('aria-current', String(state.slide === i + 1));
        });
        const card = grid.children[state.choice - 1];
        card.focus({ preventScroll: true });
        card.scrollIntoView({ block: 'nearest' });
      }
      if (old?.digits !== state.digits || old?.expires !== state.expires) {
        win.clearTimeout(clearDigits);
        text('digits', state.digits);
        byId('digits').hidden = !state.digits;
        if (state.digits) clearDigits = win.setTimeout(() => {
          apply({ state: { ...state, digits: '', expires: 0 } });
        }, 2000);
      }
    }

    function draw(old) {
      if (state.presenter) presenter(old);
      else {
        if (!old || !match(old, state)) stage(old);
        if (!old || !match(old, state) || state.timer !== old.timer || state.nonce !== old.nonce) updateHash();
        byId('black').hidden = !state.black;
      }
      layers(old);
      syncEscape();
    }

    function apply(result) {
      const old = state;
      state = result.state;
      if (!match(old, state) && !wakeStarted) {
        wakeStarted = true;
        keepAwake();
      }
      if (old !== state) draw(old);
      if (result.out) send(state.peer, result.out, notice);
      if (result.notice) notice(result.notice);
    }

    function act(action) {
      if (action.cmd === 'ignore') return;
      if (action.cmd === 'presenter') {
        if (!state.presenter) void showPresenter();
        return;
      }
      if (action.cmd === 'enter-full' && state.presenter) {
        notice('P로 발표자 보기를 열고 발표 창을 클릭한 뒤 F를 누르십시오');
        return;
      }
      finish();
      if (action.cmd === 'full' || action.cmd === 'enter-full') {
        if (action.cmd === 'enter-full' && immersive) return;
        if (!isFull(doc) && display?.matches) notice('브라우저 메뉴에서 전체 화면을 끝내십시오');
        else void fullscreen(doc, notice).then(fullChanged);
      } else if (action.cmd === 'scroll') {
        const notes = byId('notes');
        notes.scrollTop += action.direction * Math.max(state.font, notes.clientHeight - state.font * 1.52);
      } else apply(dispatch(state, action, now()));
    }

    function keys(event) {
      returningFromNotes = false;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === 'Tab') awake();
      const button = event.target.closest?.('button');
      if (button && (event.key === ' ' || event.key === 'Enter') && !state.digits) {
        if (event.repeat) event.preventDefault();
        return;
      }
      const columns = state.layer === 'overview'
        ? win.getComputedStyle(grid).gridTemplateColumns.split(' ').length : 1;
      const action = keyAction(state, event, now(), columns);
      if (!action) return;
      event.preventDefault();
      act(action);
    }

    const audience = target => !state.presenter && !state.layer &&
      !target.closest('button, nav, .layer, aside, #notice');
    let start = null;
    let suppressUntil = 0;
    let revealTap = false;

    function stageClick(cmd) {
      /* A focus event is not guaranteed when clicking back from another display. */
      if (!returningFromNotes) act({ cmd });
      returningFromNotes = false;
    }

    function begin(target, point) {
      revealTap = false;
      start = point && audience(target) ? { x: point.clientX, y: point.clientY, id: point.pointerId } : null;
    }

    function end(point) {
      const origin = start;
      start = null;
      suppressUntil = now() + 650;
      if (!origin || !point || point.pointerId !== origin.id) return;
      if (!state.black && point.clientY > win.innerHeight - 90 &&
          Math.hypot(point.clientX - origin.x, point.clientY - origin.y) <= 12) {
        revealTap = true;
        body.classList.add('near');
        awake();
        return;
      }
      body.classList.remove('near');
      const cmd = gesture(origin, { x: point.clientX, y: point.clientY }, win.innerWidth);
      if (cmd && Math.abs(point.clientX - origin.x) < 40) stageClick(cmd);
      else if (cmd) {
        returningFromNotes = false;
        act({ cmd });
      }
    }

    function inputs() {
      doc.addEventListener('keydown', keys);
      if (state.presenter) win.addEventListener('focus', () => pulse(true));
      doc.addEventListener('click', event => {
        if (revealTap && event.detail && now() < suppressUntil) return;
        const button = event.target.closest('button');
        if (button) {
          if (event.detail) button.blur();
          const { slide, action } = button.dataset;
          act(slide ? { cmd: 'goto', slide: Number(slide) } : { cmd: action });
        } else if (audience(event.target) && now() >= suppressUntil) {
          stageClick('next');
        }
      });
      const move = event => {
        if (event.pointerType === 'touch' || now() < suppressUntil) return;
        awake();
        body.classList.toggle('near', event.clientY > win.innerHeight - 90);
      };
      doc.addEventListener('mousemove', move);
      doc.addEventListener('fullscreenchange', fullChanged);
      doc.addEventListener('webkitfullscreenchange', fullChanged);
      try {
        display = win.matchMedia?.('(display-mode: fullscreen)');
        if (display?.addEventListener) display.addEventListener('change', fullChanged);
        else display?.addListener?.(fullChanged);
      } catch { /* The Fullscreen API can still report document-level changes. */ }
      if (win.PointerEvent) {
        doc.addEventListener('pointermove', move);
        doc.addEventListener('pointerdown', event => {
          if (event.pointerType !== 'mouse') begin(event.target, event.isPrimary ? event : null);
        });
        doc.addEventListener('pointerup', event => {
          if (event.pointerType !== 'mouse') end(event);
        });
        doc.addEventListener('pointercancel', () => { start = null; });
      } else {
        doc.addEventListener('touchstart', e => begin(e.target, e.touches.length === 1 && e.touches[0]), { passive: true });
        doc.addEventListener('touchend', e => end(e.changedTouches[0]));
        doc.addEventListener('touchcancel', () => { start = null; });
      }
    }

    let lastDocument, opaqueOpener;
    function pulse(immediate = false) {
      let opener = state.peer;
      let closed = false;
      try {
        opener = win.opener || opener;
        closed = !!opener?.closed;
      } catch {
        closed = true;
      }
      /* Reload often preserves the proxy. Opaque file origins may hide its document. */
      if (!opener || closed) {
        lastDocument = opaqueOpener = null;
      } else if (opener !== opaqueOpener) {
        try {
          const current = opener.document;
          if (current && current.readyState !== 'loading' && current !== lastDocument) {
            immediate = true;
            lastDocument = current;
          }
        } catch {
          /* Do not repeatedly probe a blocked document. Focus and commands still reconnect. */
          opaqueOpener = opener;
          lastDocument = null;
        }
      }
      apply(heartbeat(state, opener, closed, now(), immediate));
      showClock();
    }

    function print() {
      finish();
      void printDeck(win, notice).then(updateHash);
    }

    win.addEventListener('message', event => {
      if (event.source === win) return;
      const result = receive(state, event.source, event.data, now());
      if (result.notice) return;
      if (event.data.type === 'cmd') finish();
      apply(result);
    });
    win.addEventListener('hashchange', () => {
      const action = readHash(win.location.hash);
      if (action?.cmd === 'print') print();
      else if (action?.cmd === 'goto') act(action);
      else if (action?.cmd === 'presenter') win.location.reload();
    });
    body.classList.add('playing');
    body.dataset.transition = data.transition;
    byId('presenter').hidden = !state.presenter;
    byId('stage').hidden = state.presenter;
    for (const id of ['controls', 'counter', 'progress']) byId(id).hidden = state.presenter;
    pages.forEach((page, i) => {
      if (!state.presenter) groupParts(page, data.slides[i]);
      page.setAttribute('aria-hidden', 'true');
      page.setAttribute('aria-label', (i + 1) + '장 · ' + data.slides[i].title);
    });
    inputs();
    draw(null);
    fullChanged();
    if (state.presenter) {
      doc.title = '발표자 보기 · ' + doc.title;
      win.addEventListener('resize', fitNotes);
      try { doc.fonts?.addEventListener?.('loadingdone', fitNotes); }
      catch { /* Existing measurements remain usable in viewers without font events. */ }
      pulse();
      win.setInterval(pulse, 250);
    } else {
      win.addEventListener('beforeunload', () => {
        /* In WebKit a late presenter command can otherwise rewrite the entry being reloaded. */
        updateHash();
        historyBlockedUntil = now() + 1000;
      });
      win.addEventListener('pagehide', () => {
        win.clearTimeout(pendingHash);
        if (now() >= historyBlockedUntil) updateHash();
      });
      awake();
      if (state.timer.started && !immersive) keepAwake();
      if (route?.cmd === 'print') print();
    }
  }

  if (typeof window === 'undefined') {
    globalThis.__UAS_PLAYER_TEST__?.({
      initial, destination, readHash, hashFor, clock, duration, keyAction, gesture, dispatch, receive,
      heartbeat, openPresenter, fullscreen, reduceMotion, printDeck, send, boot,
    });
  } else {
    boot(window);
  }
})();
