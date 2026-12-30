// Copied from UltraAISlide, lib/core/text.mjs.
const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };
/** @param {string} text @returns {string} */
export function escapeXml(text) {
  return text.replace(/[&<>"']/g, ch => entities[ch]);
}

function visible(text) {
  return text.replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Default_Ignorable_Code_Point}]/gu, '');
}

/** @param {string} text @param {number} [max] @returns {string} */
export function cleanText(text, max = 300) {
  if (typeof text !== 'string' || !Number.isFinite(max) || max < 1) return '';
  max = Math.floor(max);
  const value = visible(text.replace(/\r\n|[\r\n\v\f\u0085\u2028\u2029]/gu, ' '));
  if (value.length <= max) return value;

  // Count the ellipsis in the budget and never split a combining character sequence.
  const segments = new Intl.Segmenter('ko', { granularity: 'grapheme' }).segment(value);
  let count = 0;
  let last = 0;
  for (const { index } of segments) {
    if (++count > max) return value.slice(0, last) + '…';
    last = index;
  }
  return value;
}

function clip(text, budget, fromEnd = false) {
  if (text.length <= budget) return text;
  const segments = new Intl.Segmenter('ko', { granularity: 'grapheme' }).segment(text);
  let edge = fromEnd ? text.length : 0;
  while (budget > 0 && (fromEnd ? edge > 0 : edge < text.length)) {
    const { segment, index } = segments.containing(fromEnd ? edge - 1 : edge);
    budget -= Array.from(segment).length;
    if (budget < 0) break;
    edge = fromEnd ? index : index + segment.length;
  }
  return fromEnd ? text.slice(edge) : text.slice(0, edge);
}

function shorten(name) {
  if (name.length <= 80 || Array.from(name).length <= 80) return name;
  const dot = name.lastIndexOf('.');
  const ending = dot > 0 ? clip(name.slice(dot + 1), 78, true) : '';
  const suffix = ending ? '.' + ending : '';
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const prefix = clip(stem, 80 - Array.from(suffix).length).replace(/(?<![.\s])[.\s]+$/u, '');
  return prefix ? prefix + suffix : '';
}

function filePart(input) {
  if (typeof input !== 'string') return '';
  const leaf = input.slice(1 + Math.max(input.lastIndexOf('/'), input.lastIndexOf('\\')));
  const name = visible(leaf).replace(/[<>:"|?*\u2028\u2029]/gu, '')
    .replace(/^[.\s]+|(?<![.\s])[.\s]+$/gu, '').normalize('NFC');
  const device = /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[1-9¹²³])(?=\s*(?:\.|$))/iu;
  const result = shorten(name);
  return device.test(result) ? shorten('_' + result) : result;
}

/** @param {string} name @param {string} [fallback] @returns {string} */
export function safeFileName(name, fallback) {
  return filePart(name) || filePart(fallback) || '문서';
}
