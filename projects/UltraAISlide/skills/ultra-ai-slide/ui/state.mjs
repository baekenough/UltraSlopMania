import { applyScenePatch } from '../lib/core/scene.mjs';
import { DEFAULT_SLIDES, MAX_SLIDES, MIN_SLIDES, WORKER_COLORS } from '../lib/core/constants.mjs';
import { catchUp, complete, enqueue, outlineTitle, typeTitle } from './pacing.mjs';

/** @typedef {import('../lib/core/types.mjs').Scene} Scene */
/** @typedef {import('../lib/core/types.mjs').ScenePatch} Patch */
/** @typedef {{html:string,pptx:string,spec:string}} Urls */
/** @typedef {{id:string,status:string,elapsedMs:number,seq?:number}} Join */
/** @typedef {{n:number,why:string,title:string,scene:Scene}} Revision */
/** @typedef {{slides:Revision[],highlight:boolean}} PendingEdit */
/** @typedef {{min:number,max:number,default:number}} Limits */
/** @typedef {{code:string,message:string}} Notice */
/** @typedef {ReturnType<typeof initialState>} State */
/** @typedef {ReturnType<typeof blank>} Slide */
/**
 * @typedef {{type:string,seq?:number,t?:number,runId?:string,run?:Join|null,engine?:string,
 * limits?:Limits,notice?:Notice|null,topic?:string,count?:number,restored?:boolean,starting?:boolean,code?:string,
 * title?:string,n?:number,label?:string,color?:string,attempt?:number,patch?:Patch,slides?:Revision[],
 * fallback?:boolean,scene?:Scene,elapsedMs?:number,urls?:Urls,message?:string,hidden?:boolean}} Event
 */

export const events = [
  'hello', 'run.start', 'deck.meta', 'outline.partial', 'outline.line', 'outline.done',
  'slide.start', 'slide.patch', 'slide.retry', 'slide.done', 'run.done', 'run.error', 'run.cancelled',
  'edit.start', 'edit.done',
];

/** @param {number} n */
function blank(n) {
  return {
    n, color: WORKER_COLORS[(n - 1) % WORKER_COLORS.length], label: '', attempt: 0,
    draft: typeTitle('', 0, true), bg: '', slots: /** @type {ReturnType<typeof enqueue>} */ ([]),
    scene: /** @type {Scene|null} */ (null), checkAt: /** @type {number|null} */ (null),
    activeAt: 0, animate: false, highlight: false, fallback: false, retry: false,
  };
}

export function initialState() {
  return {
    connection: 'connecting', engine: '', runEngine: '', notice: '', error: '', interrupted: false, detached: false, cancelling: false,
    starting: false, queued: false, requestedCount: DEFAULT_SLIDES,
    limits: { min: MIN_SLIDES, max: MAX_SLIDES, default: DEFAULT_SLIDES },
    join: /** @type {Join|null} */ (null), seq: -1, id: '', status: 'start', topic: '', title: '',
    start: /** @type {number|null} */ (null), submitted: /** @type {number|null} */ (null),
    frozen: /** @type {number|null} */ (null), restored: false, replay: false,
    outlined: false, outlineDone: false, outlineAt: 0, partial: 0,
    slides: /** @type {Slide[]} */ ([]), result: /** @type {Urls|null} */ (null),
    editing: false, resultUsed: false, editedCount: 0, pendingEdit: /** @type {PendingEdit|null} */ (null),
  };
}

// Commit the whole revision in one frame. No reveal queue, new checks or links.
/** @param {State} state @param {number} now @returns {State} */
function revealEdit(state, now) {
  if (!state.pendingEdit) return state;
  const { slides: changes, highlight } = state.pendingEdit;
  const slides = changes.length ? state.slides.slice() : state.slides;
  for (const { n, title, scene } of changes) {
    slides[n - 1] = {
      ...slides[n - 1], scene, bg: scene.bg, draft: typeTitle(title, now, true),
      slots: [], animate: false, highlight, checkAt: now,
    };
  }
  return { ...state, slides, editing: false, pendingEdit: null, editedCount: changes.length };
}

/** @param {Slide[]} slides @param {number} count */
function resize(slides, count) {
  return Array.from({ length: count }, (_, i) => slides[i] ?? blank(i + 1));
}

/** @param {State} state @param {Event} event @param {number} now @param {boolean} replay */
function changeSlide(state, event, now, replay) {
  const { n, type } = event;
  const current = state.slides[n - 1];
  if (!current) return state;
  let slide = { ...current, animate: !replay };
  switch (type) {
    case 'outline.partial':
    case 'outline.line': {
      const line = type === 'outline.line';
      slide.draft = outlineTitle(state, n, event.title, now, !line, replay);
      if (line) {
        slide.label = event.label;
        slide.color = event.color || current.color;
      }
      state = { ...state, outlined: state.outlined || line, partial: n, outlineAt: now };
      break;
    }
    case 'slide.retry':
    case 'slide.start': {
      const retry = type === 'slide.retry';
      const reset = retry || current.scene || current.retry || event.attempt > 1;
      if (reset) {
        slide = { ...blank(n), label: current.label, color: current.color, animate: !replay };
      }
      slide.attempt = event.attempt ?? current.attempt;
      slide.retry = retry;
      slide.activeAt = now;
      if (state.result) {
        state = { ...state, status: 'building', runEngine: state.engine, result: null, frozen: null, restored: false,
          editing: false, pendingEdit: null, editedCount: 0, resultUsed: false };
      }
      break;
    }
    case 'slide.patch': {
      const elements = applyScenePatch(current.slots.map(slot => slot.el), event.patch);
      slide.slots = enqueue(current.slots, elements, now, replay, n);
      slide.bg = event.patch.bg;
      break;
    }
    case 'slide.done':
      slide.scene = event.scene;
      if (!slide.draft.title) slide.draft = typeTitle(event.scene.title, now, true);
      slide.fallback = event.fallback;
      if (!slide.slots.length) {
        slide.bg = event.scene.bg;
        slide.slots = enqueue([], event.scene.elements, now, replay, n);
      }
      break;
    default:
      return state;
  }
  const slides = state.slides.slice();
  slides[n - 1] = slide;
  return { ...state, slides: type === 'slide.done' ? complete(slides, now, replay, n - 1) : slides };
}

/** @param {string} engine @param {Event} event */
function runError(engine, event) {
  const name = engine === 'claude' ? 'Claude' : engine === 'codex' ? 'Codex' : '에이전트';
  const message = event.message?.trim();
  // Preserve an actionable server explanation, including account-specific details.
  // A reload after a handoff only reports the server's new engine in hello.
  if ((message?.includes(name) || (engine === 'host' && message?.includes('Codex'))) &&
      /주십시오|하십시오|하세요|해 주세요/.test(message)) return message;
  switch (event.code) {
    case 'limit':
      return `${name} 사용 한도에 도달했습니다. 한도가 갱신된 뒤 다시 시도하거나 다른 엔진을 선택해 주십시오.`;
    case 'not-logged-in':
      return `${name} 로그인이 필요합니다. 다시 로그인한 뒤 시작 화면에서 만들기를 눌러 주십시오.`;
    case 'timeout':
      return `${name} 응답 시간이 초과되었습니다. 연결을 확인하고 슬라이드 수를 줄여 다시 시도해 주십시오.`;
    case 'failed':
      return `${name}에서 슬라이드를 만들지 못했습니다. 잠시 후 시작 화면에서 다시 시도해 주십시오.`;
    case 'start-failed':
      return `${name} 실행에 실패했습니다. 설치와 로그인 상태를 확인한 뒤 채팅창에서 서버를 다시 시작해 주십시오.`;
    case 'outline-failed':
      return `${name}에서 목차를 만들지 못했습니다. 발표 대상과 목적을 주제에 넣어 다시 시도해 주십시오.`;
    default:
      return (message || '슬라이드 만들기에 실패했습니다.') + recovery(engine);
  }
}

function recovery(engine) {
  return engine === 'host' ? ' 채팅창에서 다시 요청해 주십시오.' : ' 시작 화면에서 다시 시도해 주십시오.';
}

/**
 * Event times and the local monotonic clock have different origins. Only hello
 * establishes a join boundary. IDs suppress duplicate replays, including retries.
 * @param {State} state @param {Event} event @param {number} now @returns {State}
 */
export function reduce(state, event, now) {
  switch (event.type) {
    case 'hello': {
      const join = event.run;
      const same = join && join.id === state.id;
      const starting = Boolean(event.starting);
      const host = !starting && event.engine === 'host';
      const next = {
        ...state, engine: event.engine, limits: event.limits, starting,
        notice: starting ? '' : event.notice?.message ?? '',
        error: host && state.status === 'start' ? '' : state.error,
        queued: starting && state.queued, submitted: host ? null : state.submitted,
        join, connection: 'online',
      };
      // Readiness and a switch to host mode on the open stream are metadata,
      // not replay boundaries. The current run keeps its own engine and clock.
      if (state.connection === 'online' && (state.starting || (host && (same || !join)))) {
        return {
          ...next, join: state.id ? state.join : join,
          runEngine: state.starting && state.id ? event.engine : state.runEngine,
        };
      }
      if ((state.status === 'building' || state.status === 'finished') && !same) {
        const reason = state.result
          ? '서버가 다시 시작되어 이전 발표 자료의 링크를 사용할 수 없습니다.'
          : '서버에서 진행 중이던 작업을 찾을 수 없습니다.';
        return {
          ...next, status: 'error', interrupted: true, detached: Boolean(state.result),
          cancelling: false, notice: '', result: null, editing: false, pendingEdit: null, editedCount: 0,
          frozen: state.frozen ?? now - state.start,
          error: reason + recovery(next.engine),
        };
      }
      if (!same) return next;
      // A restored deck can have the same ID and a shorter event history.
      // Keep its finished cards and accept the first new host correction.
      if (state.result && join.seq !== undefined && join.seq < state.seq) {
        return { ...next, seq: join.seq, editing: false, pendingEdit: null };
      }
      return {
        ...next, start: Math.min(state.start, now - join.elapsedMs),
        frozen: state.status === 'building' && !state.result ? null : state.frozen,
        slides: state.slides.map(slide => catchUp(slide, now)),
      };
    }
    case 'reconnecting':
      return state.connection === 'gone' ? state : { ...state, connection: 'reconnecting' };
    case 'gone':
      return {
        ...state, connection: 'gone', cancelling: false, submitted: state.queued ? state.submitted : null,
        frozen: state.status === 'building' ? state.frozen ?? now - state.start : state.frozen,
      };
    case 'cancel':
      return { ...state, cancelling: true, error: '' };
    case 'submit':
      return { ...state, submitted: now, queued: state.starting, error: '' };
    case 'wait':
      return { ...state, starting: true, queued: true };
    case 'failed':
      return { ...state, submitted: null, queued: false, cancelling: false, error: event.message };
    case 'result.used': {
      if (!state.result || state.pendingEdit) return state;
      // Offer a new copy only while the user has used the original alone.
      const resultUsed = state.editedCount === 0;
      return resultUsed === state.resultUsed ? state : { ...state, resultUsed };
    }
    case 'revealEdit':
      return revealEdit(state, now);
    case 'painted':
      return state.frozen === null && state.result
        ? { ...revealEdit(state, now), frozen: Math.max(0, now - state.start), status: 'finished' } : state;
    case 'back':
    case 'new':
      // The chat may correct the previous deck while the host is waiting.
      if (state.engine === 'host' && state.result) return { ...state, status: 'start' };
      return {
        ...initialState(), connection: state.connection, engine: state.engine, starting: state.starting,
        limits: state.limits, notice: state.notice, id: state.id, seq: state.seq,
      };
  }
  // The replacement server can replay a different deck immediately after
  // hello. Do not let it dismiss the explanation before the user reads it.
  if (state.interrupted) return state;
  const same = event.runId === state.id;
  // A saved run may come back from a restarted server with its original ID
  // and a fresh sequence. Accept that restored snapshot as a new baseline.
  const restoredStart = state.status === 'building' && event.type === 'run.start' && event.restored;
  if (same && !restoredStart && event.seq !== undefined && event.seq <= state.seq) return state;
  const join = state.join?.id === event.runId ? state.join : null;
  // elapsedMs stops at run.done. Events after it can still be part of a replay.
  const replay = Boolean(join && (join.seq !== undefined && event.seq !== undefined
    ? event.seq <= join.seq : event.t <= join.elapsedMs)) ||
    Boolean(event.restored || (same && state.restored && !state.result));
  const seq = event.seq ?? (same ? state.seq + 1 : 0);
  if (event.type === 'run.start') {
    const slides = resize([], event.count);
    slides[0].draft = typeTitle(event.topic, now, replay);
    return {
      ...initialState(), slides, join, seq, replay, status: 'building', id: event.runId, requestedCount: event.count,
      topic: event.topic, restored: event.restored, engine: state.engine, runEngine: state.engine, starting: state.starting,
      notice: state.notice, limits: state.limits, connection: state.connection, outlineAt: now,
      start: Math.min(state.submitted ?? now, now - (join?.elapsedMs ?? event.t)),
    };
  }
  if (!same) return state;
  if (event.type === 'edit.start' || event.type === 'edit.done') {
    if (!state.result || state.status === 'start') return state;
    // The build's replay flag controls its finish sweep and must not change.
    if (event.type === 'edit.start') return { ...state, seq, editing: true };
    if (!state.editing || state.pendingEdit) return state;
    const pendingEdit = { slides: event.slides, highlight: !replay && !event.hidden };
    const waiting = { ...state, seq, pendingEdit };
    return state.status === 'finished' ? revealEdit(waiting, now) : waiting;
  }
  const next = { ...state, replay, seq, join: replay ? join : null };
  switch (event.type) {
    case 'deck.meta':
      return { ...next, title: event.title };
    case 'outline.done':
      return { ...next, outlineDone: true, slides: resize(state.slides, event.count) };
    case 'run.done': {
      const instant = Boolean(replay || event.hidden);
      const slides = resize(state.slides, event.count);
      return {
        ...next, result: event.urls, error: '', cancelling: false, replay: instant,
        slides: instant ? slides.map(s => catchUp(s, now)) : slides,
        start: Math.min(state.start, now - event.elapsedMs),
        status: instant ? 'finished' : 'building', frozen: instant ? event.elapsedMs : null,
      };
    }
    case 'run.error':
    case 'run.cancelled':
      return {
        ...next, status: 'error', result: null, frozen: now - state.start, cancelling: false,
        error: event.type === 'run.error' ? runError(state.runEngine || state.engine, event)
          : '슬라이드 만들기를 중단했습니다.' + recovery(state.engine),
      };
    default:
      return changeSlide(next, event, now, replay);
  }
}
