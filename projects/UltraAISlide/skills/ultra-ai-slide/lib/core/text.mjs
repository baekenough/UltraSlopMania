/** @param {unknown} value @param {number} maxChars @returns {string} */
export function sanitizeText(value, maxChars) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  const clean = String(value).normalize('NFC')
    .replace(/[#*\d]\uFE0F?\u20E3|[\p{Extended_Pictographic}\p{Regional_Indicator}\p{Emoji_Modifier}\uFE0E\uFE0F]/gu, '')
    .replace(/\s+/gu, ' ').replace(/[\p{Cc}\p{Cf}\p{Cs}\uFFFE\uFFFF]/gu, '')
    .replace(/ +/g, ' ').trim();
  const chars = Array.from(clean);
  if (chars.length <= maxChars) return clean;
  const prefix = chars.slice(0, Math.max(0, maxChars)).join('');
  const space = prefix.lastIndexOf(' ');
  return chars[maxChars] === ' ' || space < 1 ? prefix.trimEnd() : prefix.slice(0, space);
}

/** @param {string} text @returns {Array<{text:string, em:boolean}>} */
export function parseEmphasis(text) {
  const parts = [];
  let start = 0;
  for (const match of text.matchAll(/\*([^*]+)\*/gu)) {
    const before = text.slice(start, match.index).replaceAll('*', '');
    if (before) parts.push({ text: before, em: false });
    parts.push({ text: match[1], em: true });
    start = match.index + match[0].length;
  }
  const after = text.slice(start).replaceAll('*', '');
  if (after) parts.push({ text: after, em: false });
  return parts;
}

/** @param {string} text @returns {string} */
export function plainText(text) {
  return text.replaceAll('*', '').replace(/\s+/gu, ' ').trim();
}

const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };
/** @param {string} text @returns {string} */
export function escapeXml(text) {
  return text.replace(/[&<>"']/g, ch => entities[ch]);
}
