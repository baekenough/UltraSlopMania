import { STAGE_H, STAGE_W } from './constants.mjs';

/** @typedef {import('./types.mjs').Scene} Scene */
/** @typedef {import('./types.mjs').SceneElement} SceneElement */
/** @typedef {import('./types.mjs').ScenePatch} ScenePatch */

/** @param {Scene|null} previous @param {Scene} next @returns {ScenePatch} */
export function diffScene(previous, next) {
  const before = previous?.elements ?? [];
  const { kind, tone, bg, elements } = next;
  const ids = new Set(elements.map(el => el.id));
  const remove = before.filter(el => !ids.has(el.id)).map(el => el.id);
  const upsert = [];
  elements.forEach((el, index) => {
    const old = before[index];
    if (old?.id !== el.id || JSON.stringify(old) !== JSON.stringify(el)) upsert.push({ index, el });
  });
  return { kind, tone, bg, upsert, remove };
}

/** @param {SceneElement[]} elements @param {ScenePatch} patch @returns {SceneElement[]} */
export function applyScenePatch(elements, patch) {
  const removed = new Set([...patch.remove, ...patch.upsert.map(change => change.el.id)]);
  const result = elements.filter(el => !removed.has(el.id));
  for (const {index, el} of [...patch.upsert].sort((a,b) => a.index - b.index)) result.splice(index, 0, el);
  return result;
}

const eps = 1e-6;
const contains = (a, b) => a.x <= b.x + eps && a.y <= b.y + eps &&
  a.x + a.w >= b.x + b.w - eps && a.y + a.h >= b.y + b.h - eps;
const overlaps = (a, b) => a.x < b.x + b.w - eps && b.x < a.x + a.w - eps &&
  a.y < b.y + b.h - eps && b.y < a.y + a.h - eps;

function checkNumbers(value, path, errors) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || Math.abs(value * 100 - Math.round(value * 100)) > eps) {
      errors.push('S3 number ' + path);
    }
  } else if (value && typeof value === 'object') {
    for (const key of Object.keys(value)) checkNumbers(value[key], path + '.' + key, errors);
  }
}

/** @param {Scene} scene @returns {string[]} */
export function validateScene(scene) {
  const errors = [];
  checkNumbers(scene, 'scene', errors);
  const ids = new Map();
  const texts = [];
  let lastStep = 0;
  const fixed = ['cover','statement','closing'].includes(scene.kind);
  const stage = { x: 0, y: 0, w: STAGE_W, h: STAGE_H };
  for (const el of scene.elements) {
    const { id } = el;
    if (!id || ids.has(id)) errors.push('S3 id ' + id);
    ids.set(id, el);
    const item = /^item-([1-9]\d*)$/.exec(el.group);
    const step = item && !fixed ? Number(item[1])-1 : 0;
    if (el.step !== step) errors.push('S5 step ' + id);
    lastStep = Math.max(lastStep,step);
    if (!contains(stage, el) || el.w < 0 || el.h < 0) errors.push('S1 bounds ' + id);
    for (const text of texts) {
      if (el.opacity > 0 && overlaps(text, el)) {
        errors.push('S8 ' + (el.type === 'text' ? 'overlap ' : 'covered ') + text.id + ' ' + id);
      }
    }
    if (el.type !== 'text') continue;
    const label = el.group === 'header' || /\.(?:who|speaker|caption)$/.test(id);
    const min = label ? 18 : /\.desc$/.test(id) ? 26 : 20;
    if (!(el.size >= min)) errors.push('S6 size ' + id);
    if (item && /\.(title|label|text)$/.test(id) && ids.get('head.title')?.size<1.35*el.size)
      errors.push('S6 hierarchy ' + id);
    if (el.lineHeight <= 0 || el.lines.length * el.lineHeight > el.h + eps) errors.push('S2 height ' + id);
    el.lines.forEach((line, i) => {
      if (!(line.w >= 0 && line.w <= el.w + 0.5)) errors.push('S2 width ' + id);
      const top = el.y + i * el.lineHeight;
      if (!(line.y >= top - eps && line.y <= top + el.lineHeight + eps)) errors.push('S2 baseline ' + id);
    });
    texts.push(el);
  }
  if (scene.steps !== undefined && scene.steps !== lastStep) errors.push('S5 steps');
  for (const el of scene.elements) {
    if (el.container == null) continue;
    const parent = ids.get(el.container);
    if (!parent || parent === el || parent.type === 'text' || !contains(parent, el)) {
      errors.push('S8 container ' + el.id);
    }
  }
  return errors;
}
