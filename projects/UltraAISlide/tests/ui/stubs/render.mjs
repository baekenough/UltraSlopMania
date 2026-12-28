const escape = s => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** @param {import('../../../skills/ultra-ai-slide/lib/core/types.mjs').SceneElement} el */
export function renderElement(el) {
  const body = el.type === 'text' ? el.lines.map(line =>
    `<text x="${el.x}" y="${line.y}" font-size="${el.size}">` +
    line.runs.map(r => `<tspan fill="${r.fill}" font-weight="${r.weight}">${escape(r.text)}</tspan>`).join('') +
    '</text>').join('') :
    `<rect x="${el.x}" y="${el.y}" width="${el.w}" height="${el.h}" rx="${el.radius}" fill="${el.fill}"/>`;
  return `<g class="uas-el" data-id="${el.id}">${body}</g>`;
}

/** @param {import('../../../skills/ultra-ai-slide/lib/core/types.mjs').Scene} scene */
export function renderSceneSvg(scene) {
  return `<svg class="uas-slide" viewBox="0 0 1280 720"><rect width="1280" height="720" fill="${scene.bg}"/>` +
    scene.elements.map(renderElement).join('') + '</svg>';
}
