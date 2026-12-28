import { OUTLINE_LABEL, STAGE_H, STAGE_W } from '../lib/core/constants.mjs';
import { arc, glide, placeLabel, placeTip, travelBend } from './geometry.mjs';
import { leaveTitleAt, outlineTravel } from './pacing.mjs';

/** @typedef {import('./geometry.mjs').Box} Box */
/** @typedef {import('./geometry.mjs').Point} Point */
/** @typedef {import('./state.mjs').State} State */
/** @typedef {ReturnType<typeof import('./pacing.mjs').frameAt>} Frame */

/** @param {Box} box @param {number} u @param {number} v */
function point(box, u, v) {
  return { x: box.x + box.w * u, y: box.y + box.h * v };
}

/** @param {Box} card @param {Box} el @returns {Box} */
export function project(card, el) {
  return {
    ...point(card, el.x / STAGE_W, el.y / STAGE_H),
    w: card.w * el.w / STAGE_W, h: card.h * el.h / STAGE_H,
  };
}

/** @param {Box} box @param {number} clock @param {number} n */
function drift(box, clock, n) {
  const t = clock / (340 + n * 9) + n * 2.4;
  return point(box, .64 + .18 * Math.sin(t), .28 + .13 * Math.cos(t * 1.32));
}

/** @param {Frame['slides'][number]} slide @param {Box} box @param {number} now */
function workerPoint(slide, box, now) {
  const { slots, n, activeAt } = slide;
  let last = null;
  let next = null;
  for (const slot of slots) {
    if (slot.el.group === 'header' || slot.el.group === 'bg') continue;
    if (slot.at <= now && (!last || slot.at >= last.at)) last = slot;
    if (slot.at > now && (!next || slot.at < next.at)) next = slot;
  }
  const target = (slot, time) => {
    const rect = project(box, slot.el);
    if (slot.el.type !== 'text') return point(rect, .55, .48);
    const { lines, lineHeight, size, align } = slot.el;
    const progress = slot.end > time ? Math.max(0, (time - slot.at) / (slot.end - slot.at)) : 1;
    const index = Math.min(lines.length - 1, Math.floor(progress * lines.length));
    const line = lines[index];
    if (!line) return point(rect, 1, .9);
    const left = align === 'left' ? 0 : (slot.el.w - line.w) / (align === 'right' ? 1 : 2);
    return {
      x: rect.x + (left + line.w * (progress * lines.length - index)) * box.w / STAGE_W,
      y: box.y + (line.y + (lineHeight - size) * .25) * box.h / STAGE_H,
    };
  };
  const resting = time => {
    if (!last) return drift(box, time - activeAt, n);
    const p = target(last, time);
    const pause = Math.max(0, time - last.end - 40);
    return {
      x: p.x + box.w * .066 * Math.sin(pause / (225 + 7 * n)),
      y: p.y + box.h * .08 * Math.sin(pause / (177 + 5 * n)),
    };
  };
  if (!next) return resting(now);
  const begin = Math.max(next.from, last?.end ?? 0);
  if (now < begin || next.at <= begin) return resting(now);
  return arc(resting(begin), target(next, next.at), (now - begin) / (next.at - begin), n % 2 ? 1 : -1);
}

/** @param {State} state @param {Frame} frame @param {Box[]} boxes
 * @param {Array<Point|null>} carets @param {number} now @param {boolean} reduced */
export function cursorPlan(state, frame, boxes, carets, now, reduced) {
  if (state.status !== 'building' || state.connection === 'gone' || frame.finished) return [];
  const cursors = [];
  const empty = [];
  for (const slide of frame.slides) {
    const i = slide.n - 1;
    const box = boxes[i];
    if (!slide.attempt && !slide.final) empty.push(i);
    if (slide.final || !slide.attempt) continue;
    const tip = reduced ? point(box, .87, .06) : workerPoint(slide, box, now);
    cursors.push({ key: slide.n, index: i, tip, label: slide.label, color: slide.color });
  }
  const hostWaiting = state.runEngine === 'host' && !cursors.length;
  const i = (state.partial || 1) - 1;
  const slide = frame.slides[i];
  const draft = slide?.draft;
  const leave = draft ? leaveTitleAt(state, draft) : state.outlineAt;
  // A worker can start before the outline reaches this card. Keep the outline
  // cursor until the handoff unless an actual scene has already taken over.
  const writing = !reduced && slide?.waiting && draft.title && now < leave &&
    (!state.outlineDone || now < draft.at + 100);
  if (writing || ((!state.outlineDone || hostWaiting) && empty.length)) {
    const pool = empty.length > 1 ? empty.filter(k => k !== i) : empty;
    const step = Math.floor(Math.max(0, now - leave) / 680);
    const index = writing ? i : reduced || hostWaiting ? empty[0] : pool[step % pool.length];
    const arrive = writing && now < draft.at ? draft.at : null;
    const box = boxes[index];
    const tip = reduced ? point(box, .87, .06) : !writing ? drift(box, now, index)
      : !arrive && carets[i] ? carets[i] : point(box, .08, .84);
    cursors.push({ key: 0, index, tip, arrive, label: OUTLINE_LABEL, color: '#5CF2C0' });
  }
  return cursors;
}

/** @typedef {{point?:Box|null, at?:number, index?:number, position?:Point|null,
 * trip?:{from:Box,to:Box,bend:number,elapsed:number,arrive:number|null}|null}} Motion */

/**
 * Accumulate motion independently of collision corrections. Otherwise a line
 * between a worker and its target can pin it to the same edge forever.
 * @param {Motion} motion @param {ReturnType<typeof cursorPlan>[number]} cursor
 * @param {{w:number,h:number}} size @param {Box[]} occupied
 * @param {boolean} reduced @param {number} now
 */
export function followTip(motion, cursor, size, occupied, reduced, now) {
  const { key, tip, index, arrive } = cursor;
  const target = placeTip(tip, size, occupied, key);
  const dt = Math.min(50, Math.max(0, now - (motion.at ?? now)));
  /** @type {Point|null} */
  let position = target;
  if (reduced || !target || !motion.position) {
    motion.trip = null;
  } else {
    if (!key && motion.point && (index !== motion.index || (arrive && arrive !== motion.trip?.arrive))) {
      const from = motion.point;
      const bend = travelBend(from, target, size, occupied);
      const elapsed = arrive ? Math.min(dt, now - (arrive - outlineTravel)) : 0;
      motion.trip = { from, to: target, bend, elapsed, arrive };
    } else if (motion.trip) {
      motion.trip.elapsed += dt;
    }
    if (motion.trip) {
      const { from, to, bend, elapsed } = motion.trip;
      position = arc(from, to, Math.min(1, elapsed / outlineTravel), bend);
      if (elapsed >= outlineTravel) motion.trip = null;
    } else {
      position = glide(motion.position, target, dt);
    }
  }
  // A new text box can appear while the tip is in transit.
  const visible = position === target ? target : placeTip(position, size, occupied, key);
  Object.assign(motion, { at: now, index, position, point: visible });
  return visible;
}

/** @param {HTMLElement} node @param {Point} p */
function move(node, p) {
  node.style.transform = `translate3d(${p.x}px,${p.y}px,0)`;
}

/** @param {HTMLElement} layer */
export function createCursors(layer) {
  const nodes = new Map();
  function add(key) {
    const tip = document.createElement('i');
    const tag = document.createElement('span');
    tip.className = 'nib pointer' + (key ? '' : ' outline');
    tag.className = 'tag' + (key ? '' : ' outline');
    layer.append(tip, tag);
    const pair = { tip, tag };
    nodes.set(key, pair);
    return pair;
  }

  /** @param {ReturnType<typeof cursorPlan>} plan @param {Box[]} boxes
   * @param {{w:number,h:number}} size @param {Box[]} text @param {boolean} reduced @param {number} now */
  return function draw(plan, boxes, size, text, reduced, now) {
    const occupied = text.slice();
    for (const [key, pair] of nodes) {
      if (!plan.some(c => c.key === key)) {
        pair.tip.remove();
        pair.tag.remove();
        nodes.delete(key);
      }
    }
    for (const cursor of plan) {
      const { key, color } = cursor;
      const pair = nodes.get(key) ?? add(key);
      if (pair.color !== color) {
        pair.tip.style.setProperty('--worker', color);
        pair.tag.style.setProperty('--worker', color);
        pair.color = color;
      }
      const p = followTip(pair, cursor, size, occupied, reduced, now);
      pair.tip.hidden = !p;
      if (!p) continue;
      move(pair.tip, p);
      occupied.push(p);
    }
    for (const { key, index, label } of plan) {
      const pair = nodes.get(key);
      const { tag, point, slot } = pair;
      const w = 16 * label.length + 16;
      const pos = point && placeLabel(point, { w, h: 24 }, boxes[index], size, occupied, slot);
      const wasHidden = tag.hidden;
      tag.hidden = !pos || !label;
      if (tag.hidden) continue;
      if (tag.textContent !== label) {
        tag.textContent = label;
        tag.style.width = w + 'px';
      }
      if (!reduced && (slot !== pos.slot || wasHidden)) {
        tag.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 120, easing: 'ease-out' });
      }
      pair.slot = pos.slot;
      move(tag, pos);
      occupied.push(pos);
    }
  };
}

/** @param {HTMLElement} light @param {Box} box @param {number} now @param {number} n */
export function edgeLight(light, box, now, n) {
  const { w, h } = box;
  const d = ((now / (1820 + n * 31) + n * .27) % 1) * 2 * (w + h);
  const [x, y, angle] = d < w ? [d, 0, 0] : d < w + h ? [w, d - w, 90]
    : d < 2 * w + h ? [2 * w + h - d, h, 180] : [0, 2 * w + 2 * h - d, 270];
  const cx = angle % 180 === 0 ? Math.max(16, Math.min(w - 16, x)) : x;
  const cy = angle % 180 === 0 ? y : Math.max(16, Math.min(h - 16, y));
  light.style.transform = `translate3d(${cx - 16}px,${cy - 1.5}px,0) rotate(${angle}deg)`;
}
