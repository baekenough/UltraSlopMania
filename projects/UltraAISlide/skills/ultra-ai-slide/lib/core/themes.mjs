/** @typedef {import('./types.mjs').Color} Color */
/** @typedef {import('./types.mjs').Tone} Tone */
/** @typedef {import('./types.mjs').ThemeId} ThemeId */
/** @typedef {{bg:Color, ink:Color, muted:Color, accent:Color, onAccent:Color, card:Color, cardInk:Color, cardMuted:Color, line:Color, decor:Color}} Palette */
/** @typedef {{id:ThemeId, label:string, hint:string, tones:Record<Tone,Palette>}} Theme */

function rgb(color) {
  return color.slice(1).match(/../g).map(part => parseInt(part, 16));
}

function mix(a, b, amount) {
  const end = rgb(b);
  return '#' + rgb(a).map((c, i) => Math.round(c + amount * (end[i] - c))
    .toString(16).padStart(2, '0')).join('').toUpperCase();
}

function luminance(color) {
  const [r, g, b] = rgb(color).map(c => c / 255)
    .map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.05 + 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function ratio(a, b) {
  const r = luminance(a) / luminance(b);
  return Math.max(r, 1 / r);
}

// Keep the hue of the paper even in secondary text and high-contrast surfaces.
function readable(fg, bg, toward, threshold = 4.55) {
  for (let i = 0; i < 100; i++) {
    const color = mix(fg, toward, i / 100);
    if (ratio(color, bg) >= threshold) return color;
  }
  return toward;
}

function palette(bg, ink, accent, card) {
  const black = '#000000';
  const white = '#FFFFFF';
  const end = color => ratio(white, color) > ratio(black, color) ? white : black;
  ink = readable(ink, bg, end(bg));
  accent = readable(accent, bg, end(bg), 3.25);
  const cardInk = readable(ink, card, end(card));
  return {
    bg, ink, muted: readable(mix(ink, bg, 0.32), bg, ink, 5.5),
    accent, onAccent: readable(mix(end(accent), bg, 0.2), accent, end(accent)),
    card, cardInk, cardMuted: readable(mix(cardInk, card, 0.29), card, cardInk),
    line: mix(bg, ink, 0.32), decor: mix(bg, ink, 0.13)
  };
}

function theme(id, label, hint, dark, strong, paper, tint, bright, signal, inverse) {
  const white = mix(paper, '#FFFFFF', 0.86);
  const ink = mix(dark, '#000000', 0.32);
  const reverse = ratio(strong, '#FFFFFF') > ratio(strong, '#000000');
  return { id, label, hint, tones: {
    dark: palette(dark, paper, bright, mix(dark, tint, 0.1)),
    accent: palette(strong, reverse ? white : ink, inverse, mix(strong, reverse ? paper : dark, 0.11)),
    light: palette(paper, dark, signal, mix(paper, dark, 0.075)),
    tint: palette(tint, dark, signal, white)
  } };
}

/** @type {Record<ThemeId, Theme>} */
export const THEMES = {
  harbor: theme('harbor', '항구', 'Practical advice, collaboration and everyday work.',
    '#12303B', '#BD501B', '#F6F3EB', '#F9E3D0', '#FFA461', '#BC4A13', '#071E27'),
  forest: theme('forest', '숲', 'Health, ecology, sustainable work and outdoor activities.',
    '#14392D', '#176A46', '#F4F4EB', '#D9EDDE', '#BDE975', '#176842', '#D0FA82'),
  cobalt: theme('cobalt', '코발트', 'Technical explanations, analytics and product launches.',
    '#101E40', '#2452D6', '#F4F6FA', '#DEE8FF', '#8AB7FF', '#224ECD', '#A8F2FF'),
  clay: theme('clay', '황토', 'Craft, food, local businesses and personal stories.',
    '#3A241C', '#A94022', '#FAF1E6', '#F4DCCB', '#FFA477', '#AC401E', '#FFDB97'),
  plum: theme('plum', '자두', 'Culture, creative work, celebrations and gratitude.',
    '#35182F', '#98295F', '#FAF3F5', '#F5DEEA', '#FF9ECA', '#9C255F', '#FFDA91'),
  honey: theme('honey', '꿀빛', 'Optimistic proposals, workshops and events.',
    '#302713', '#EDB52A', '#FAF5E8', '#F9E9B7', '#FFCA43', '#925500', '#793507'),
  graphite: theme('graphite', '흑연', 'Executive briefings, operations and financial results.',
    '#1D2023', '#414951', '#F5F5F3', '#E1E6E8', '#C1F158', '#426C17', '#C1F158')
};
/** @type {ThemeId[]} */
export const THEME_IDS = /** @type {ThemeId[]} */ (Object.keys(THEMES));

/** @param {string|undefined} id @returns {Theme} */
export function getTheme(id) {
  return Object.hasOwn(THEMES, id) ? THEMES[id] : THEMES.harbor;
}
