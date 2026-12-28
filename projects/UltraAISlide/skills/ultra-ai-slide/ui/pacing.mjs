/** @typedef {import('../lib/core/types.mjs').SceneElement} Element */
/** @typedef {{el:Element, from:number, at:number, end:number}} Slot */
/** @typedef {import('./state.mjs').Slide} Slide */
/** @typedef {import('./state.mjs').State} State */

/** @param {string} title @param {number} at @param {boolean} instant @param {string} [visible] */
export function typeTitle(title, at, instant, visible = '') {
  const offset = title.startsWith(visible) ? visible.length : 0;
  const duration = instant ? 0 : Math.min(720, (title.length - offset) * 36);
  return { title, offset, at, end: at + duration, previous: visible };
}

/** @param {ReturnType<typeof typeTitle>} draft @param {number} now */
export function draftAt(draft, now) {
  if (now < draft.at) return draft.previous;
  if (now >= draft.end) return draft.title;
  const t = (now - draft.at) / (draft.end - draft.at);
  const length = draft.offset + 1 + Math.floor(t * (draft.title.length - draft.offset));
  return draft.title.slice(0, length);
}

// Give the working title a moment to settle before exploring the empty cards.
export const outlineTravel = 224;

/** @param {State} state @param {ReturnType<typeof typeTitle>} draft */
export function leaveTitleAt(state, draft) {
  return Math.max(state.outlineAt, draft.end) + (state.partial ? 120 : 600);
}

/**
 * A partial title and its following line share one arrival. Worker slots and
 * completion deadlines stay independent, so a burst can supersede the draft.
 * @param {State} state @param {number} n @param {string} title @param {number} now
 * @param {boolean} partial @param {boolean} replay
 */
export function outlineTitle(state, n, title, now, partial, replay) {
  if (replay) return typeTitle(title, now, true);
  const draft = state.slides[n - 1].draft;
  const here = (state.partial || 1) === n && now < leaveTitleAt(state, draft);
  const at = here ? Math.max(now, draft.at) : now + outlineTravel;
  return typeTitle(title, at, partial && at === now, draftAt(draft, now));
}

/** @param {Element} el */
function headline(el) {
  return el.type === 'text' && el.group === 'head';
}

function furnishing(el) {
  return el.group === 'header' || el.group === 'bg';
}

/**
 * Keep stable elements on their existing clocks. Recalculate only the backlog,
 * including pending elements retained by a subsequent patch.
 * @param {Slot[]} previous @param {Element[]} elements @param {number} now
 * @param {boolean} instant @param {number} n @returns {Slot[]}
 */
export function enqueue(previous, elements, now, instant, n) {
  const old = new Map(previous.map(slot => [slot.el, slot]));
  const pending = elements.filter(el => !furnishing(el) && (!old.has(el) || old.get(el).at > now));
  const interval = Math.max(60, Math.min(220, 900 / Math.max(1, pending.length)));
  // Reserve one 60 Hz paint before the 90 ms background handoff limit.
  let at = now + (pending.length > 1 ? 23 + (n * 23) % 50 : 0);
  return elements.map(el => {
    if (instant) return { el, from: now, at: now, end: now };
    const saved = old.get(el);
    if (saved && saved.at <= now) return saved;
    // A new arrival must never push the next due element farther away.
    if (saved) at = Math.min(at, saved.at);
    const slot = {
      el, from: Math.max(saved?.from ?? now, at - interval),
      at, end: at + (headline(el) ? Math.min(200, interval * 0.86) : 0),
    };
    if (!furnishing(el)) at += interval;
    return slot;
  });
}

/** @param {Slot[]} slots @param {number} now @param {number} deadline */
function accelerate(slots, now, deadline) {
  const end = slots.reduce((max, slot) => Math.max(max, slot.end), now);
  if (end <= deadline) return slots;
  const scale = (deadline - now) / (end - now);
  const fit = time => time <= now ? time : now + (time - now) * scale;
  return slots.map(slot => ({ el: slot.el, from: fit(slot.from), at: fit(slot.at), end: fit(slot.end) }));
}

/**
 * Give an isolated backlog time to play. When several workers finish together,
 * pull forward only unpainted checks, keeping arrival order and a frame of slack.
 * @param {Slide[]} slides @param {number} now @param {boolean} instant
 * @param {number} index
 */
export function complete(slides, now, instant, index) {
  const result = slides.slice();
  const slide = slides[index];
  const until = slide.slots.reduce((end, s) => Math.max(end, s.end), now);
  const schedule = (s, checkAt) => {
    result[s.n - 1] = { ...s, checkAt, slots: accelerate(s.slots, now, checkAt), animate: !instant };
  };
  if (instant) {
    schedule(slide, now);
    return result;
  }
  const pending = slides.filter(s => s.checkAt > now).sort((a, b) => a.checkAt - b.checkAt);
  let previous = -Infinity;
  for (const s of slides) {
    if (s.checkAt !== null && s.checkAt <= now) previous = Math.max(previous, s.checkAt);
  }
  const deadline = now + 380;
  pending.forEach((s, i) => {
    const latest = deadline - 120 * (pending.length - i);
    const checkAt = Math.min(s.checkAt, Math.max(now, previous + 120, latest));
    if (checkAt < s.checkAt) schedule(s, checkAt);
    previous = checkAt;
  });
  schedule(slide, Math.min(deadline, Math.max(previous + 120, Math.min(now + 310, until))));
  return result;
}

/** @param {Slide} slide @param {number} now */
export function catchUp(slide, now) {
  return {
    ...slide, animate: false, draft: typeTitle(slide.draft.title, now, true),
    slots: accelerate(slide.slots, now, now),
    checkAt: slide.scene ? Math.min(now, slide.checkAt) : null,
  };
}

/** @param {Element} el @param {number} fraction @returns {Element} */
function typed(el, fraction) {
  if (el.type !== 'text') return el;
  const total = el.lines.reduce((sum, line) => sum + line.runs.reduce((s, r) => s + r.text.length, 0), 0);
  let left = Math.ceil(total * fraction) || 1;
  const lines = el.lines.map(line => ({
    ...line, runs: line.runs.map(run => {
      const text = run.text.slice(0, left);
      left -= text.length;
      return text === run.text ? run : { ...run, text };
    }),
  }));
  return { ...el, lines };
}

/** @param {Slide} slide @param {number} now @param {boolean} reduced */
function slideAt(slide, now, reduced) {
  const final = slide.scene && (reduced || now >= slide.checkAt) ? slide.scene : null;
  const elements = final ? final.elements : [];
  if (!final) {
    for (const { el, at, end } of slide.slots) {
      if (reduced || now >= end) elements.push(el);
      else if (now >= at) elements.push(typed(el, (now - at) / (end - at)));
    }
  }
  // A header-only patch can precede the title by an arbitrary interval. Keep
  // the dark draft and swap its background in the same frame as the headline.
  const draft = reduced ? slide.draft.title : draftAt(slide.draft, now);
  const keepDraft = !final && draft && !elements.some(headline);
  const visible = keepDraft ? [] : elements;
  return { ...slide, final, elements: visible, text: keepDraft ? draft : '', waiting: !final && !visible.length };
}

// Reserve 40 ms for frame scheduling, plus at least 120 ms for the buttons.
const finishBudget = 700 - 40;
const outlineAndPause = 260 + 120;

/** @param {number} count @param {number} index Zero-based card index. */
export function sweepDelay(count, index) {
  const spread = finishBudget - outlineAndPause - 120;
  return Math.round(index * Math.min(40, spread / Math.max(1, count - 1)));
}

/** @param {number} count */
export function actionDelay(count) {
  return sweepDelay(count, count - 1) + outlineAndPause;
}

/** @param {number} elapsed Time since the last scene was painted. */
export function arrivalDuration(elapsed) {
  return Math.max(0, Math.min(200, finishBudget - elapsed));
}

/** @param {number} ms */
export function formatTime(ms) {
  const ticks = Math.ceil(Math.max(0, ms) / 100);
  const seconds = String(Math.floor(ticks / 10) % 60).padStart(2, '0');
  return `${Math.floor(ticks / 600)}:${seconds}.${ticks % 10}`;
}

/**
 * Deterministic frame for both the animation loop and simulated clocks.
 * @param {State} state @param {number} now @param {boolean} [reduced]
 */
export function frameAt(state, now, reduced = false) {
  const slides = state.slides.map(slide => slideAt(slide, now, reduced));
  const count = slides.length;
  const done = slides.filter(slide => slide.final).length;
  const finished = Boolean(state.result) && done === count;
  const status = finished ? `${count}장 완성` : state.outlined ? `${done} / ${count}장` : '목차 짜는 중';
  const elapsed = state.frozen ?? Math.max(0, now - (state.start ?? state.submitted ?? now));
  // The server can still be packaging the deck after the last worker leaves.
  const packing = !finished && done === count && !reduced ? .74 + .26 * Math.cos(now / 172) : 1;
  // This repeating light indicates activity, not an estimate of completion.
  const waiting = !reduced && !state.replay && !state.partial && !state.outlineDone &&
    state.status === 'building' && state.connection !== 'gone' && count > 0;
  const scanning = waiting ? 1 + Math.floor((now - state.outlineAt) / Math.max(165, 900 / count)) % count : 0;
  return { slides, done, finished, status, elapsed, timer: formatTime(elapsed), packing, scanning };
}
