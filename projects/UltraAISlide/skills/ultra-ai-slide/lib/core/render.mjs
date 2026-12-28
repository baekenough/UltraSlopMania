import { FONT_FAMILY, STAGE_W, STAGE_H } from './constants.mjs';
import { escapeXml } from './text.mjs';

/** @typedef {import('./types.mjs').SceneElement} SceneElement */
/** @typedef {import('./types.mjs').Scene} Scene */

const num = value => Number.isFinite(value) ? value : 0;
const xml = value => escapeXml(String(value));
const paint = color => typeof color === 'string' && /^#[A-Fa-f0-9]{6}$/.test(color) ? xml(color) : 'none';
const point = (x,y) => num(Math.round(x * 100) / 100) + ' ' + num(Math.round(y * 100) / 100);

function arrow(el) {
  const {x1, y1, x2, y2, strokeWidth: width} = el;
  const length = Math.hypot(x2 - x1, y2 - y1);
  if (!length || el.arrow !== 'end') return '';
  const ux = (x2 - x1) / length;
  const uy = (y2 - y1) / length;
  const span = Math.min(2 * width, length / 3);
  const x = x2 - 1.25 * span * ux;
  const y = y2 - 1.25 * span * uy;
  const d = 'M ' + point(x - span * uy, y + span * ux) + ' L ' + point(x2, y2) +
    ' L ' + point(x + span * uy, y - span * ux);
  return '<path d="' + xml(d) + '" pathLength="1" fill="none" stroke="' + paint(el.stroke) +
    '" stroke-width="' + num(width) + '" stroke-linecap="round" stroke-linejoin="round"/>';
}

// Consumers set font-kerning:none, font-synthesis:none and
// font-feature-settings: "kern" 0, "liga" 0, "clig" 0, "calt" 0 on .uas-slide text.
function textLines(el) {
  const anchor = el.align === 'center' ? 'middle' : el.align === 'right' ? 'end' : 'start';
  const x = el.x + (anchor === 'middle' ? el.w / 2 : anchor === 'end' ? el.w : 0);
  return el.lines.map(line => {
    const spans = line.runs.map(run => '<tspan font-weight="' + num(run.weight) + '" fill="' +
      paint(run.fill) + '">' + xml(run.text) + '</tspan>').join('');
    return '<text xml:space="preserve" x="' + num(x) + '" y="' + num(line.y) +
      '" text-anchor="' + anchor + '" font-family="' + xml(FONT_FAMILY) +
      ', Pretendard, sans-serif" font-size="' + num(el.size) + '" letter-spacing="' +
      num(el.tracking) + 'em">' + spans + '</text>';
  }).join('');
}

function shape(el) {
  const attrs = ' fill="' + paint(el.fill) + '" stroke="' + paint(el.stroke) +
    '" stroke-width="' + num(el.strokeWidth) + '" stroke-linejoin="round" stroke-linecap="round"';
  switch (el.type) {
    case 'rect': return '<rect x="' + num(el.rx) + '" y="' + num(el.ry) + '" width="' + num(el.rw) +
      '" height="' + num(el.rh) + '" rx="' + num(el.radius) + '"' + attrs + '/>';
    case 'ellipse': return '<ellipse cx="' + num(el.cx) + '" cy="' + num(el.cy) + '" rx="' +
      num(el.radiusX) + '" ry="' + num(el.radiusY) + '"' + attrs + '/>';
    case 'line': return '<line x1="' + num(el.x1) + '" y1="' + num(el.y1) + '" x2="' + num(el.x2) +
      '" y2="' + num(el.y2) + '" pathLength="1"' + (el.dash ? ' stroke-dasharray="0.035 0.035"' : '') +
      attrs + '/>' + arrow(el);
    case 'path': return '<path d="' + xml(el.d) + '" pathLength="1"' + attrs + '/>';
    case 'icon': return '<path d="' + xml(el.d) + '" transform="translate(' + point(el.ix, el.iy) +
      ') scale(' + num(el.size / 24) + ')" pathLength="1"' + attrs + '/>';
    case 'text': return textLines(el);
    default: return '';
  }
}

/** @param {SceneElement} el @returns {string} */
export function renderElement(el) {
  return '<g class="uas-el" data-id="' + xml(el.id) + '" data-group="' + xml(el.group) +
    '" data-step="' + num(el.step) + '" data-anim="' + xml(el.anim) + '" opacity="' +
    num(el.opacity) + '">' + shape(el) + '</g>';
}

/** @param {Scene} scene @param {{className?:string,maxStep?:number}} [options] @returns {string} */
export function renderSceneSvg(scene, { className = '', maxStep = Infinity } = {}) {
  const cls = xml(('uas-slide ' + className).trim());
  const content = scene.elements.filter(el => el.step <= maxStep).map(renderElement).join('');
  return '<svg xmlns="http://www.w3.org/2000/svg" class="' + cls + '" viewBox="0 0 ' +
    num(STAGE_W) + ' ' + num(STAGE_H) + '"><rect width="' + num(STAGE_W) + '" height="' +
    num(STAGE_H) + '" fill="' + paint(scene.bg) + '"/>' + content + '</svg>';
}
