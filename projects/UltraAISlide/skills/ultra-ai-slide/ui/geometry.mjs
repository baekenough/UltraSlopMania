import { STAGE_W, STAGE_H } from '../lib/core/constants.mjs';

/** @typedef {{x:number,y:number}} Point */
/** @typedef {{w:number,h:number}} Size */
/** @typedef {Point & Size} Box */

/**
 * The input is the board's usable content box, excluding the header and actions.
 * Centre each row independently. Give the middle rows the extra cards.
 * @param {number} count @param {number} width @param {number} height
 */
export function chooseGrid(count, width, height) {
  const ratio = STAGE_W / STAGE_H;
  const gap = Math.min(18, Math.max(10, Math.round(width / 84)), Math.min(width, height) / count);
  let cols = 1;
  let w = 0;
  for (let c = 1; c <= count; c++) {
    const r = Math.ceil(count / c);
    const candidate = Math.min((width - (c - 1) * gap) / c, (height - (r - 1) * gap) / r * ratio);
    if (candidate > w) {
      w = candidate;
      cols = c;
    }
  }
  const rows = Math.ceil(count / cols);
  const h = w / ratio;
  const top = (height - rows * h - (rows - 1) * gap) / 2;
  const base = Math.floor(count / rows);
  const extra = count % rows;
  const first = Math.floor((rows - extra) / 2);
  const boxes = [];
  for (let row = 0; row < rows; row++) {
    const len = base + Number(row >= first && row < first + extra);
    const left = (width - len * w - (len - 1) * gap) / 2;
    for (let i = 0; i < len; i++) {
      boxes.push({ x: left + i * (w + gap), y: top + row * (h + gap), w, h });
    }
  }
  return { cols, rows, gap, w, h, boxes };
}

/** @param {Box} a @param {Box} b */
function overlaps(a, b) {
  return a.x < b.x + b.w + 3 && b.x < a.x + a.w + 3 &&
    a.y < b.y + b.h + 3 && b.y < a.y + a.h + 3;
}

/**
 * All coordinates are relative to the board. Occupied includes adjacent slides,
 * cursor tips and previously placed labels. Never clamp through a text box.
 * @param {Point} tip @param {Size} size @param {Box} card
 * @param {Size} board @param {Box[]} occupied @param {number} [last]
 * @returns {(Box & {slot:number})|null}
 */
export function placeLabel(tip, size, card, board, occupied, last = 0) {
  const { x, y } = tip;
  const { w, h } = size;
  const middle = Math.max(0, Math.min(board.w - w, x - w / 2));
  const side = Math.max(0, Math.min(board.h - h, y - h / 2));
  const positions = [
    [x + 12, y - h - 6], [x - w - 7, y + 10], [x - w - 7, y - h - 7],
    [middle, y - h - 10], [x - w - 8, side], [middle, y + 23],
    [x + 23, side], [x + 14, y + 16], [x - w - 14, y - h + 3],
    [x - w - 4, y - h - 19], [x + 4, y - h - 19],
    [x - w - 4, y + 20], [x + 4, y + 20],
    [middle, y - h - 23], [middle, y + 5],
    [x - w - 19, y - h - 4], [x + 19, y - h - 4],
    [x - w - 19, y + 4], [x + 19, y + 4],
  ];
  for (const slot of new Set([last, ...positions.keys()])) {
    if (!positions[slot]) continue;
    const [left, top] = positions[slot];
    const box = { x: Math.round(left), y: Math.round(top), w, h };
    if (box.x < 0 || box.y < 0 || box.x + w > board.w || box.y + h > board.h) continue;
    const dx = Math.max(box.x - x, 0, x - box.x - w);
    const dy = Math.max(box.y - y, 0, y - box.y - h);
    if (dx * dx + dy * dy <= 24 ** 2 && !occupied.some(other => overlaps(box, other))) {
      return { ...box, slot };
    }
  }
  return null;
}

/**
 * Keep the whole nib clear, including during a drift or travel to another card.
 * The only exception is a headline that this worker is currently typing.
 * @param {Point} desired @param {Size} board @param {(Box & {writer?:number})[]} occupied
 * @param {number} key @returns {Box|null}
 */
export function placeTip(desired, board, occupied, key) {
  const size = 23;
  if (board.w < size || board.h < size) return null;
  const at = (x, y) => ({
    x: Math.max(0, Math.min(board.w - size, x)),
    y: Math.max(0, Math.min(board.h - size, y)), w: size, h: size,
  });
  const origin = at(desired.x, desired.y);
  const blocked = (box, other) => other.writer !== key && overlaps(box, other);
  const hit = occupied.find(other => blocked(origin, other));
  if (!hit) return origin;
  const { x, y } = origin;
  const near = [
    at(hit.x - size - 3, y), at(hit.x + hit.w + 3, y),
    at(x, hit.y - size - 3), at(x, hit.y + hit.h + 3),
  ];
  const distance = p => (p.x - x) ** 2 + (p.y - y) ** 2;
  const clear = p => !occupied.some(other => blocked(p, other));
  const best = near.sort((a, b) => distance(a) - distance(b)).find(clear);
  if (best && distance(best) <= 64 ** 2) return best;
  for (let r = 12; r <= 120; r += 12) {
    for (let k = 0; k < 8; k++) {
      const p = at(x + r * Math.cos(k * Math.PI / 4), y + r * Math.sin(k * Math.PI / 4));
      if (clear(p)) return p;
    }
  }
  return best ?? null;
}

/** @param {Point} a @param {Point} b @param {number} progress @param {number} direction */
export function arc(a, b, progress, direction) {
  const t = progress * progress * (3 - 2 * progress);
  const k = direction * 0.48 * t * (1 - t);
  return {
    x: a.x + (b.x - a.x) * t - (b.y - a.y) * k,
    y: a.y + (b.y - a.y) * t + (b.x - a.x) * k,
  };
}

/** @param {Point} a @param {Point} b @param {number} dt */
export function glide(a, b, dt) {
  const k = 1 - Math.exp(-Math.max(0, Math.min(50, dt)) / 65);
  return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
}

/**
 * Pick a bend only at departure. Prefer a short path that clears the text
 * over one that needs to be corrected mid-flight by placeTip.
 * @param {Box} a @param {Box} b @param {Size} board @param {Box[]} text
 */
export function travelBend(a, b, board, text) {
  const steps = Math.max(8, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 16));
  let best = 0;
  let hits = Infinity;
  for (const bend of [.45, -.45, .6, -.6, .9, -.9, 1.35, -1.35, 0]) {
    let blocked = 0;
    for (let j = 1; j < steps && blocked < hits; j++) {
      const p = { ...arc(a, b, j / steps, bend), w: b.w, h: b.h };
      if (p.x < 0 || p.y < 0 || p.x + p.w > board.w || p.y + p.h > board.h ||
          text.some(r => overlaps(p, r))) blocked++;
    }
    if (blocked === 0) return bend;
    if (blocked < hits) {
      hits = blocked;
      best = bend;
    }
  }
  return best;
}
