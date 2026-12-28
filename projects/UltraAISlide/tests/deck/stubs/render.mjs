import { escapeXml } from './text.mjs';

export function renderSceneSvg(scene) {
  const groups = scene.elements.map(el => {
    const body = el.type === 'text'
      ? el.lines.map(line => `<text x="${el.x}" y="${line.y}">${line.runs.map(r => `<tspan>${escapeXml(r.text)}</tspan>`).join('')}</text>`).join('')
      : `<rect x="${el.x}" y="${el.y}" width="${el.w}" height="${el.h}"/>`;
    return `<g class="uas-el" data-id="${el.id}" data-group="${el.group}" data-step="${el.step}" data-anim="${el.anim}">${body}</g>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" class="uas-slide" viewBox="0 0 1280 720"><rect width="1280" height="720" fill="${scene.bg}"/>${groups.join('')}</svg>`;
}
