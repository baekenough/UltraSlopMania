import { APP_NAME, LIMITS, STAGE_H, STAGE_W } from '../lib/core/constants.mjs';
import { renderElement, renderSceneSvg } from '../lib/core/render.mjs';
import { events, initialState, reduce } from './state.mjs';
import { actionDelay, arrivalDuration, frameAt, sweepDelay } from './pacing.mjs';
import { chooseGrid } from './geometry.mjs';
import { createCursors, cursorPlan, edgeLight, project } from './cursors.mjs';

/** @typedef {import('./state.mjs').Event} UIEvent */
/** @typedef {ReturnType<typeof frameAt>['slides'][number]} FrameSlide */
/** @typedef {import('./geometry.mjs').Box} Box */

const $ = id => document.getElementById(id);
const forbidden = Symbol('forbidden');
const draftKey = 'ultra-ai-slide:reload';
const handoffKey = 'ultra-ai-slide:host-topic';
const handoffRunKey = handoffKey + ':run';

// Consume the draft once. Never store the server token or repeat a POST on load.
function readDraft() {
  try {
    const raw = window.sessionStorage?.getItem(draftKey);
    if (!raw) return null;
    window.sessionStorage.removeItem(draftKey);
    const { topic, count } = JSON.parse(raw);
    if (typeof topic === 'string' && topic.length <= LIMITS.topic && Number.isInteger(count)) {
      return { topic, count };
    }
  } catch {
    // Storage can be disabled in an embedded browser.
  }
  return null;
}

function put(node, value) {
  if (node.textContent !== value) node.textContent = value;
}

function hide(node, hidden) {
  if (node.hidden !== hidden) node.hidden = hidden;
}

function message(id, value) {
  put($(id), value);
  hide($(id), !value);
}

function engineNotice(state) {
  // The engine's failure message also arrives as a notice on successful runs.
  // An actual interruption is reported separately by run.error.
  if (state.engine === 'host' && state.notice.startsWith('Codex의 MCP 서버 차단을 확인할 수 없어 생성을 중단했습니다')) {
    return 'Codex의 MCP 서버 차단을 확인할 수 없습니다. 다음 발표는 채팅창에서 만듭니다.';
  }
  return state.notice;
}

/** @param {KeyboardEvent} event */
export function submits(event) {
  return event.key === 'Enter' && !event.isComposing && event.keyCode !== 229 &&
    !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
}

/** @param {typeof fetch} request @param {string} token @param {string} topic @param {number} count */
export async function submit(request, token, topic, count) {
  try {
    const response = await request('/api/runs', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-UAS-Token': token },
      body: JSON.stringify({ topic, count }),
    });
    if (response.ok) return '';
    if (response.status === 403) return forbidden;
    const { error } = await response.json();
    if (error.code === 'starting') return null;
    if (error.code === 'busy') return '다른 발표 자료를 만들고 있습니다. 완성된 뒤 다시 시도해 주십시오.';
    if (error.code === 'host-mode') return '채팅창에서 에이전트에게 발표 주제를 말씀해 주십시오.';
    return error.message + ' 새로 고침 후 다시 시도해 주십시오.';
  } catch {
    return '요청을 전달하지 못했습니다. 서버 연결을 확인한 뒤 다시 시도해 주십시오.';
  }
}

/** @param {typeof fetch} request @param {string} token @param {string} id */
export async function cancelRun(request, token, id) {
  try {
    const response = await request('/api/runs/' + encodeURIComponent(id) + '/cancel', {
      method: 'POST', headers: { 'X-UAS-Token': token },
    });
    if (response.ok) return '';
    if (response.status === 403) return forbidden;
    const { error } = await response.json();
    return error.message + ' 페이지를 새로 고쳐 주십시오.';
  } catch {
    return '작업을 취소하지 못했습니다. 연결을 확인하고 다시 시도해 주십시오.';
  }
}

/**
 * Native retries preserve Last-Event-ID. A terminal response such as 404 closes
 * the source for good, so explicitly reopen it with bounded exponential backoff.
 * @param {(event:UIEvent)=>void} dispatch @param {typeof EventSource} Source
 */
export function connect(dispatch, Source) {
  let offline;
  let retry;
  let delay = 1000;
  let current;
  function open() {
    let source;
    try {
      source = new Source('/api/events');
    } catch {
      dispatch({ type: 'gone' });
      return;
    }
    current = source;
    for (const type of events) {
      source.addEventListener(type, event => {
        if (current !== source) return;
        let data;
        try {
          data = JSON.parse(event.data);
        } catch {
          dispatch({ type: 'failed', message: '진행 정보를 읽지 못했습니다. 페이지를 새로 고쳐 주십시오.' });
          return;
        }
        if (type === 'hello') {
          clearTimeout(offline);
          offline = undefined;
          delay = 1000;
        }
        const seq = /:(\d+)$/.exec(event.lastEventId);
        dispatch({ ...data, type, seq: seq ? Number(seq[1]) : undefined });
      });
    }
    source.onerror = () => {
      if (current !== source) return;
      if (source.readyState === Source.CLOSED) {
        current = null;
        clearTimeout(offline);
        offline = undefined;
        dispatch({ type: 'gone' });
        retry = setTimeout(open, delay);
        delay = Math.min(8000, delay * 2);
      } else if (offline === undefined) {
        dispatch({ type: 'reconnecting' });
        offline = setTimeout(() => dispatch({ type: 'gone' }), 8000);
      }
    };
  }
  open();
  return () => {
    clearTimeout(retry);
    clearTimeout(offline);
    current?.close?.();
    current = null;
  };
}

function makeCard() {
  const root = $('card').content.firstElementChild.cloneNode(true);
  const get = name => root.querySelector('.' + name);
  const marker = document.createElement('i');
  $('cards').append(root);
  $('progress').append(marker);
  return {
    root, marker, picture: get('picture'), number: get('number'), draft: get('draft').firstElementChild,
    caption: get('caption'), check: get('check'), light: get('light'), fallback: get('fallback'),
    groups: new Map(), final: null, box: null, caret: null, textBoxes: [], dirty: true,
  };
}

/**
 * Only the two core renderers supply markup. Moving existing groups into the
 * requested paint order preserves earlier elements when a patch inserts a layer.
 * @param {ReturnType<typeof makeCard>} card @param {FrameSlide} slide
 */
export function paintScene(card, slide) {
  const { picture, groups } = card;
  if (slide.final) {
    if (card.final !== slide.final) {
      picture.innerHTML = renderSceneSvg(slide.final);
      picture.style.backgroundColor = '';
      groups.clear();
    }
    card.final = slide.final;
    return;
  }
  if (!picture.firstElementChild || card.final) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', `0 0 ${STAGE_W} ${STAGE_H}`);
    svg.setAttribute('class', 'uas-slide');
    picture.replaceChildren(svg);
    card.final = null;
  }
  const svg = picture.firstElementChild;
  const ids = new Set(slide.elements.map(el => el.id));
  for (const [id, group] of groups) {
    if (!ids.has(id)) {
      group.node.remove();
      groups.delete(id);
    }
  }
  picture.style.backgroundColor = slide.elements.length ? slide.bg : '';
  slide.elements.forEach((el, index) => {
    let group = groups.get(el.id);
    if (group?.el !== el) {
      group?.node.remove();
      svg.insertAdjacentHTML('beforeend', renderElement(el));
      group = { el, node: svg.lastElementChild };
      if (slide.animate === false) group.node.classList.toggle('replayed', true);
      groups.set(el.id, group);
    }
    if (svg.children[index] !== group.node) svg.insertBefore(group.node, svg.children[index] ?? null);
  });
}

function updateCard(card, slide, active, now, reduced) {
  const { root, check, light, number, marker, draft } = card;
  const { final, waiting, fallback, n, text, color, attempt, elements } = slide;
  const working = Boolean(active && (attempt || slide.label) && !final);
  if (card.slide !== slide.slots || card.final !== final || card.count !== elements.length ||
      elements.some(el => el.type === 'text' && !final && card.groups.get(el.id)?.el !== el)) {
    if (card.final !== final) {
      card.picture.classList.toggle('edited', Boolean(final && slide.highlight && !reduced && !document.hidden));
      put(card.caption, `${n}장 ${final?.title ?? ''}${fallback ? ' 대체 슬라이드' : ''}`);
    }
    paintScene(card, slide);
    card.slide = slide.slots;
    card.count = elements.length;
  }
  if (card.text !== text || card.empty !== waiting) {
    put(draft, text);
    put(number, String(n).padStart(2, '0'));
    hide(number, !waiting);
    hide(draft.parentElement, !text);
    root.classList.toggle('long', slide.draft.title.length > 34);
    card.text = text;
    card.empty = waiting;
    card.dirty = true;
  }
  const key = [working, color, Boolean(final), fallback, slide.animate].join('/');
  if (key !== card.key) {
    root.classList.toggle('active', working);
    root.style.setProperty('--worker', color);
    marker.style.setProperty('--worker', color);
    marker.className = final ? 'ready' : working ? 'live' : '';
    hide(check, !final || !slide.animate);
    check.classList.toggle('land', Boolean(final && slide.animate));
    hide(card.fallback, !(final && fallback));
    card.dirty = true;
    card.key = key;
  }
  hide(light, !working || !waiting || reduced);
  if (!light.hidden) edgeLight(light, card.box, now - slide.activeAt, n);
}

/** @param {import('./state.mjs').State} state */
function editMessage(state) {
  if (state.editedCount) {
    if (!state.resultUsed) return `${state.editedCount}장을 다듬었습니다`;
    return window.innerWidth < 840 ? '새 버전을 받을 수 있습니다' : '다듬은 버전으로 다시 받을 수 있습니다';
  }
  // Skip a stale start announcement when the result is already in the replay.
  if (state.editing && !(state.join?.seq > state.seq)) return '문장을 다듬고 있습니다';
  return '';
}

// Read layout only when drafts change or the grid is resized, after all writes.
function measureDraft(card, origin) {
  const local = r => ({ x: r.left - origin.left, y: r.top - origin.top, w: r.width, h: r.height });
  const boxes = [];
  if (card.empty) boxes.push(local(card.number.getBoundingClientRect()));
  card.caret = null;
  if (card.text) {
    const rect = local(card.draft.parentElement.getBoundingClientRect());
    const lines = Array.from(card.draft.getClientRects(), local).filter(r => r.y < rect.y + rect.h);
    const last = lines.at(-1);
    boxes.push(rect);
    if (last) card.caret = { x: last.x + last.w, y: last.y + last.h * .78 };
  }
  if (!card.fallback.hidden) boxes.push(local(card.fallback.getBoundingClientRect()));
  card.textBoxes = boxes;
  card.dirty = false;
}

/** @param {import('./state.mjs').Urls} urls */
export function links(urls) {
  const html = urls.html;
  return { download: html + '?download=1', present: html, pptx: urls.pptx, print: html + '#print' };
}

export function runApp() {
  let state = initialState();
  const form = $('form');
  const topic = $('topic');
  const hostTopic = $('host-topic');
  const count = $('count');
  const board = $('board');
  const workspace = $('workspace');
  const draw = createCursors($('pointers'));
  const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const cards = [];
  let disconnect;
  let size = { w: 0, h: 0 };
  let resized = true;
  let frame = 0;
  let previousId = '';
  let actions = null;
  let announcedResult = null;
  let sweepStart = null;
  let readyVersion = 0;
  let composing = false;
  let pendingComposition = false;
  let compositionTimer;
  const restored = readDraft();
  let refreshed = Boolean(restored);

  // A draft belongs to the tab and can outlive a replay of the previous deck.
  // It is only for copying, never an automatic host submission.
  function handoff(keep, runId = '') {
    try {
      const storage = window.sessionStorage;
      if (keep && topic.value.trim()) {
        if (runId) storage?.setItem(handoffRunKey, runId);
        else storage?.removeItem(handoffRunKey);
        storage?.setItem(handoffKey, topic.value);
      } else if (keep && (!runId || storage?.getItem(handoffRunKey) === runId)) {
        const saved = storage?.getItem(handoffKey);
        if (saved && saved.length <= LIMITS.topic) topic.value = saved;
      } else {
        storage?.removeItem(handoffKey);
        storage?.removeItem(handoffRunKey);
      }
    } catch {
      // Copying the text on this page still works without session storage.
    }
  }

  function refreshToken(value, amount) {
    if (!refreshed && window.location?.reload) {
      try {
        window.sessionStorage.setItem(draftKey, JSON.stringify({ topic: value, count: amount }));
        refreshed = true;
        window.location.reload();
        return;
      } catch {
        // Retain the live form if the browser cannot preserve it over a reload.
      }
    }
    dispatch({ type: 'failed', message: '서버에서 요청을 거부했습니다. 채팅창에서 서버 주소를 확인한 뒤 다시 열어 주십시오.' });
    if (state.status === 'start' && !form.hidden) topic.focus({ preventScroll: true });
  }

  function requestFrame() {
    if (!frame) frame = requestAnimationFrame(paint);
  }

  function resize() {
    resized = true;
    if (!form.hidden && !$('start').hidden) {
      topic.style.height = 'auto';
      topic.style.height = topic.scrollHeight + 'px';
    }
    requestFrame();
  }

  function options() {
    const limits = state.limits;
    const selected = Number(count.value);
    count.replaceChildren();
    for (let n = limits.min; n <= limits.max; n++) {
      count.append(new Option(n + '장', String(n), n === limits.default, n === limits.default));
    }
    if (selected >= limits.min && selected <= limits.max) count.value = String(selected);
  }

  function switchScreen(start, animate) {
    const brand = $('brand');
    const before = brand.getBoundingClientRect();
    hide($('start'), !start);
    hide(workspace, start);
    const parent = start ? $('identity') : $('anchor');
    parent.prepend(brand);
    if (animate && !motion?.matches && brand.animate) {
      const after = brand.getBoundingClientRect();
      const x = before.left - after.left;
      const y = before.top + before.height / 2 - after.top - after.height / 2;
      const transform = `translate(${x}px,${y}px) scale(${before.width / after.width})`;
      const timing = { duration: 360, easing: 'cubic-bezier(.22,.82,.3,1)' };
      brand.animate([{ transform }, { transform: 'none' }], timing);
      (start ? form : board).animate([{ opacity: .15 }, { opacity: 1 }], timing);
      if (!start) $('title').animate([{ opacity: 0 }, { opacity: 1 }], {
        delay: 220, duration: 160, fill: 'backwards', easing: 'ease-out',
      });
    }
    resized = true;
  }

  function showEdit(finished) {
    const node = $('edit');
    const text = finished ? editMessage(state) : '';
    if (node.textContent === text) return;
    // A resize or using the revised version changes only the visible label.
    const result = finished && state.editedCount ? state.result : null;
    node.setAttribute('aria-live', result && result === announcedResult ? 'off' : 'polite');
    put(node, text);
    announcedResult = result;
  }

  // Observe native link activation, including keyboard and middle-click. Never
  // navigate or replace an open presentation when a new revision arrives.
  function trackResult(link) {
    function used() {
      if (!actions) return;
      state = reduce(state, { type: 'result.used' }, performance.now());
      if (state.editedCount) showEdit(true);
    }
    link.addEventListener('click', used);
    link.addEventListener('auxclick', event => { if (event.button === 1) used(); });
  }

  function setActions(result) {
    if (result === actions) return;
    actions = result;
    hide($('actions'), !result);
    if (result) {
      for (const [id, href] of Object.entries(links(result))) $(id).href = href;
    } else {
      for (const id of ['download', 'present', 'pptx', 'print']) $(id).removeAttribute('href');
    }
    cards.forEach(({ root }, i) => {
      if (result) root.href = result.html + '#' + (i + 1);
      else root.removeAttribute('href');
    });
    if (result && state.runEngine !== 'host' && document.activeElement === $('status')) {
      $('download').focus({ preventScroll: true });
    }
  }

  function arrange(length) {
    if (previousId !== state.id) {
      $('cards').replaceChildren();
      $('progress').replaceChildren();
      cards.length = 0;
      previousId = state.id;
    }
    if (!resized && length === cards.length) return;
    while (cards.length > length) {
      const card = cards.pop();
      card.root.remove();
      card.marker.remove();
    }
    while (cards.length < length) {
      const card = makeCard();
      trackResult(card.root);
      cards.push(card);
    }
    const { width: w, height: h } = board.getBoundingClientRect();
    size = { w, h };
    const grid = chooseGrid(length, w, h);
    cards.forEach((card, i) => {
      const box = grid.boxes[i];
      card.box = box;
      card.dirty = true;
      Object.assign(card.root.style, {
        width: box.w + 'px', height: box.h + 'px', left: box.x + 'px', top: box.y + 'px',
      });
    });
    resized = false;
  }

  function paint() {
    frame = 0;
    if (state.status === 'start') return;
    const now = performance.now();
    const reduced = Boolean(motion?.matches);
    let view = frameAt(state, now, reduced);
    // A very fast editor can beat the last scheduled element. Select the
    // revised scenes on that same frame, before writing any card to the DOM.
    if (view.finished && state.pendingEdit) {
      state = reduce(state, { type: 'revealEdit' }, now);
      view = frameAt(state, now, reduced);
    }
    const { slides, finished } = view;
    const error = state.status === 'error';
    const active = !finished && !error && state.connection !== 'gone';
    const fresh = workspace.hidden;
    const celebrate = finished && !state.replay && !reduced;
    // Count time spent waiting for run.done against the animation budget.
    if (view.done !== slides.length || error) sweepStart = null;
    else if (sweepStart === null) sweepStart = now;
    const elapsed = now - (sweepStart ?? now);
    const sweeping = celebrate && elapsed < actionDelay(slides.length);
    if (fresh) {
      message('notice', '');
      switchScreen(false, !state.replay);
      if (!error && !state.replay && state.runEngine !== 'host') $('status').focus({ preventScroll: true });
    }
    workspace.classList.toggle('finished', finished);
    workspace.classList.toggle('celebrate', celebrate);
    put($('title'), state.title || state.topic);
    put($('status'), state.detached ? '연결 해제' : error ? '작업 중단' : view.status);
    showEdit(finished);
    put($('timer'), view.timer);
    hide($('building'), !active);
    hide($('cancel'), !active || Boolean(state.result));
    $('cancel').disabled = state.cancelling || state.connection !== 'online';
    put($('cancel'), state.cancelling ? '취소 중' : '취소');
    $('progress').style.opacity = String(view.packing);
    const back = $('back');
    const showBack = error && (fresh || back.hidden);
    hide(back, !error);
    if (showBack && state.runEngine !== 'host') back.focus({ preventScroll: true });
    const retry = slides.find(s => s.retry);
    message('activity', retry ? `${retry.n}장을 다시 만듭니다.` :
      active && view.done === slides.length ? '발표 파일을 준비하고 있습니다.' : '');
    const fallback = slides.filter(s => s.final && s.fallback).map(s => s.n);
    const reason = state.notice === state.error ? '' : engineNotice(state);
    const notice = state.connection !== 'online' || state.interrupted ? '' : [reason, fallback.length ?
      `${fallback.join(', ')}장에 대체 슬라이드를 넣었습니다. 발표 전에 내용을 확인해 주십시오.` : ''
    ].filter(Boolean).join(' ');
    const line = $('board-notice');
    if (line.textContent !== notice || resized) {
      message('board-notice', notice);
      line.title = notice;
      line.tabIndex = notice && line.scrollWidth > line.clientWidth ? 0 : -1;
    }
    arrange(slides.length);
    if (celebrate && state.frozen === null) {
      cards.forEach((card, i) => {
        card.root.style.setProperty('--sweep', sweepDelay(slides.length, i) - elapsed + 'ms');
      });
    }
    const boxes = cards.map(card => card.box);
    const occupied = [];
    slides.forEach((slide, i) => {
      cards[i].root.classList.toggle('scanning', slide.n === view.scanning);
      updateCard(cards[i], slide, active, now, reduced);
      if (active) {
        for (const el of slide.elements) {
          if (el.type !== 'text') continue;
          const rect = project(boxes[i], el);
          const slot = !slide.final && slide.slots.find(s => s.el.id === el.id);
          if (slot && now < slot.end) rect.writer = slide.n;
          if (slot && now - slot.at < 220 && el.group !== 'head' && el.anim === 'rise') {
            rect.h += 12 * boxes[i].h / STAGE_H;
          }
          occupied.push(rect);
        }
      }
    });
    if (active && cards.some(card => card.dirty)) {
      const origin = board.getBoundingClientRect();
      for (const card of cards) if (card.dirty) measureDraft(card, origin);
    }
    if (active) {
      for (const card of cards) occupied.push(...card.textBoxes);
    }
    const plan = cursorPlan(state, view, boxes, cards.map(card => card.caret), now, reduced);
    draw(plan, boxes, size, occupied, reduced || state.replay, now);
    if (celebrate && !sweeping && actions !== state.result) {
      $('actions').style.setProperty('--arrival', arrivalDuration(elapsed) + 'ms');
    }
    setActions(finished && !sweeping ? state.result : null);
    if (finished && state.frozen === null) {
      state = reduce(state, { type: 'painted' }, performance.now());
      put($('timer'), frameAt(state, now, reduced).timer);
    }
    if (active || sweeping) requestFrame();
  }

  function dispatch(event) {
    const previous = state;
    const input = event.type === 'run.done' || event.type === 'edit.done'
      ? { ...event, hidden: document.hidden } : event;
    state = reduce(state, input, performance.now());
    if (event.type === 'run.start' && event.runId === state.id) hide($('timer'), Boolean(event.restored));
    if (previous === state) return;
    // An incomplete board needs the entire restored snapshot. Native retries
    // can send a Last-Event-ID beyond its end, so reconnect once without it.
    if (event.type === 'hello' && previous.connection !== 'online' &&
        previous.status === 'building' && !previous.result &&
        event.run?.id === previous.id && event.run.seq < previous.seq) {
      disconnect();
      disconnect = connect(dispatch, window.EventSource);
    }
    if (event.type === 'run.start' || (previous.result && !state.result)) sweepStart = null;
    if (event.type === 'hello' && !state.starting) readyVersion++;
    if (previous.result && !state.result) {
      setActions(null);
      for (const card of cards) hide(card.check, true);
    }
    if (event.type === 'hello' && (previous.limits.min !== state.limits.min ||
        previous.limits.max !== state.limits.max || previous.limits.default !== state.limits.default)) options();
    const host = !state.starting && state.engine === 'host';
    if (host || state.submitted === null || state.status !== 'start') {
      pendingComposition = false;
      clearTimeout(compositionTimer);
    }
    if (event.type === 'run.start' && previous.submitted !== null) refreshed = false;
    if (event.type === 'run.start' && !(state.replay && (host || state.starting))) handoff(false);
    if (event.type === 'hello' && !state.starting && state.status === 'start' &&
        (previous.starting || previous.engine !== state.engine)) {
      handoff(host, event.run?.id ?? state.id);
    }
    hide(form, host);
    hide($('host'), !host);
    const online = state.connection === 'online';
    $('create').disabled = host || !online || state.submitted !== null || state.status !== 'start';
    message('connection', state.connection === 'reconnecting' ? '서버에 다시 연결하고 있습니다.' :
      state.connection === 'gone' ? '서버 연결이 끊겼습니다. 채팅창에서 서버를 다시 시작하면 자동으로 연결합니다.' : '');
    message('error', online ? state.error : '');
    if (state.status !== 'start') {
      const title = (state.result ? '완성 · ' : '') + (state.title || state.topic) + ' · ' + APP_NAME;
      if (document.title !== title) document.title = title;
    }
    if (state.status === 'start') {
      if (!workspace.hidden) switchScreen(true, true);
      showEdit(false);
      const resumed = refreshed && !host && !state.error && state.submitted === null;
      const replayPending = event.type === 'hello' && event.run && !state.id;
      message('notice', online && !replayPending ? engineNotice(state) || (resumed ? '주제와 장수를 복원했습니다. 확인한 뒤 만들기를 눌러 주십시오.' : '') : '');
      if (event.type === 'hello' && !previous.engine && !event.run && !host &&
          (!document.activeElement || document.activeElement === document.body)) {
        topic.focus({ preventScroll: true });
      }
      if (state.queued && (event.type === 'submit' || event.type === 'wait')) {
        topic.focus({ preventScroll: true });
      }
      if (event.type === 'new' || event.type === 'back') {
        setActions(null);
        const retry = event.type === 'back';
        topic.value = retry ? previous.topic : '';
        if (retry) count.value = String(previous.requestedCount);
        else handoff(host, previous.id);
        updateInput();
        document.title = APP_NAME;
        if (!host) {
          topic.focus();
          if (retry) topic.select();
        }
      }
      const copy = host && topic.value.trim() ? topic.value : '';
      if (hostTopic.value !== copy) hostTopic.value = copy;
      hide(hostTopic, !copy);
      if (event.type === 'hello' && !state.starting && !host) {
        if (previous.queued) sendTopic();
        else if (pendingComposition && (previous.starting || previous.connection !== 'online')) scheduleCommit();
      }
      showPreparation();
    } else if (event.type === 'edit.done' && document.hidden && state.status === 'finished') {
      // A hidden window may receive no animation frames until it is reopened.
      if (frame) window.cancelAnimationFrame?.(frame);
      paint();
    } else {
      requestFrame();
    }
  }

  function showPreparation() {
    const waiting = state.starting || pendingComposition;
    hide($('promise'), form.hidden || waiting);
    message('preparing', waiting && state.connection === 'online'
      ? state.queued || pendingComposition ? '준비가 끝나면 바로 만들겠습니다.' : '준비하고 있습니다. 발표 주제를 입력하실 수 있습니다.'
      : '');
  }

  // A Korean IME can leave the final syllable open until the next keypress.
  // Both native compositionend and the idle blur share one pending send.
  function scheduleCommit() {
    clearTimeout(compositionTimer);
    if (!pendingComposition || state.starting || state.connection !== 'online') return;
    compositionTimer = setTimeout(() => {
      if (!pendingComposition || state.starting || state.connection !== 'online') return;
      if (composing) {
        const visible = topic.value;
        topic.blur();
        // Keep a visible trailing syllable if the IME reverted to the prefix
        // on blur. A newly committed replacement takes precedence.
        if (visible.length > topic.value.length && visible.startsWith(topic.value)) topic.value = visible;
        composing = false;
        // Read the field on the next task, after blur's final input event.
        scheduleCommit();
        return;
      }
      pendingComposition = false;
      showPreparation();
      sendTopic();
    }, composing ? 1200 : 0);
  }

  function updateInput() {
    if (pendingComposition) scheduleCommit();
    topic.setCustomValidity('');
    const length = topic.value.length;
    message('counter', length >= LIMITS.topic * .75 ? `${length} / ${LIMITS.topic}` : '');
    resize();
  }

  options();
  hostTopic.addEventListener('focus', () => hostTopic.select());
  topic.maxLength = LIMITS.topic;
  if (restored) {
    topic.value = restored.topic;
    if (restored.count >= state.limits.min && restored.count <= state.limits.max) count.value = String(restored.count);
    updateInput();
  }
  topic.addEventListener('compositionstart', () => {
    composing = true;
    if (pendingComposition) scheduleCommit();
  });
  topic.addEventListener('compositionupdate', () => {
    if (pendingComposition) scheduleCommit();
  });
  topic.addEventListener('compositionend', () => {
    composing = false;
    if (pendingComposition) scheduleCommit();
  });
  topic.addEventListener('input', updateInput);
  topic.addEventListener('keydown', event => {
    if (!submits(event)) return;
    event.preventDefault();
    if (!event.repeat && !$('create').disabled) form.requestSubmit();
  });
  for (const button of $('examples').querySelectorAll('button')) {
    button.addEventListener('click', () => {
      topic.value = button.textContent;
      updateInput();
      topic.focus();
    });
  }
  form.addEventListener('submit', event => {
    event.preventDefault();
    if ($('create').disabled || form.hidden) return;
    const value = topic.value.trim();
    if (!value) {
      topic.setCustomValidity('발표 주제를 입력해 주십시오.');
      topic.reportValidity();
      return;
    }
    dispatch({ type: 'submit' });
    if (!state.queued) sendTopic();
  });

  function sendTopic() {
    // Keep the form editable while waiting. Submit its latest contents once.
    if (composing) {
      pendingComposition = true;
      showPreparation();
      scheduleCommit();
      return;
    }
    const value = topic.value.trim();
    if (!value) {
      dispatch({ type: 'failed', message: '발표 주제를 입력한 뒤 만들기를 눌러 주십시오.' });
      return;
    }
    const token = document.querySelector('meta[name="uas-token"]').content;
    const submitted = state.submitted;
    const version = readyVersion;
    submit(window.fetch?.bind(window), token, value, Number(count.value)).then(error => {
      if (state.submitted !== submitted) return;
      if (error === forbidden) {
        refreshToken(topic.value, Number(count.value));
      } else if (error === null) {
        // The ready event can overtake a 409 response on the other connection.
        if (version !== readyVersion && state.connection === 'online' && !state.starting) sendTopic();
        else dispatch({ type: 'wait' });
      } else if (error) dispatch({ type: 'failed', message: error });
    }).catch(() => {
      if (state.submitted === submitted) dispatch({ type: 'failed', message: '페이지를 새로 고쳐 주십시오.' });
    });
  }
  $('cancel').addEventListener('click', () => {
    if (state.status !== 'building' || state.cancelling || state.result || state.connection !== 'online') return;
    const id = state.id;
    const token = document.querySelector('meta[name="uas-token"]').content;
    dispatch({ type: 'cancel' });
    cancelRun(window.fetch?.bind(window), token, id).then(message => {
      if (!message || state.id !== id || !state.cancelling) return;
      if (message === forbidden) refreshToken(state.topic, state.requestedCount);
      else dispatch({ type: 'failed', message });
    }).catch(() => {
      if (state.id === id && state.cancelling) dispatch({ type: 'failed', message: '취소 결과를 확인하려면 새로 고쳐 주십시오.' });
    });
  });
  for (const id of ['download', 'present', 'pptx', 'print']) trackResult($(id));
  for (const id of ['new', 'back']) $(id).addEventListener('click', () => dispatch({ type: id }));
  window.addEventListener('resize', resize);
  motion?.addEventListener?.('change', requestFrame);
  if (window.ResizeObserver) {
    new ResizeObserver(() => { resized = true; requestFrame(); }).observe(board);
  }
  document.fonts?.addEventListener?.('loadingdone', resize);
  disconnect = connect(dispatch, window.EventSource);
}

if (typeof window !== 'undefined') runApp();
