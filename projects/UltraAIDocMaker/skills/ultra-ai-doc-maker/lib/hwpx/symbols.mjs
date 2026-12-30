// Verified against rhwp's rendered glyphs and the Hancom glyph tables.
// Brackets distinguish the two seal frames and square numbers from circles.
export const SPECIAL_SYMBOLS = Object.freeze({
  '\uf0e8': '➨',
  '\uf0a7': '▪',
  '\uf09f': '•',
  '\uf53a': '\u1112\u119e\u11ab',
  '\u{f0099}': '(인)',
  '\u{f00e1}': '[인]',
  '\u{f012b}': '(인)',
  '\u{f02ee}': '◆',
  '\u{f02fc}': '►',
  '\u{f03da}': '□',
  '\u{f0806}': '┌',
  '\u{f0808}': '┐',
  '\u{f080c}': '└',
  '\u{f080e}': '┘',
  '\u{f080f}': '─',
  '\u{f0810}': '│',
  '\u{f0827}': '═',
  '\u{f0832}': '═',
  '\u{f0852}': '“',
  '\u{f0853}': '”',
});

/** @param {string} text @returns {string} */
export function readableSymbols(text) {
  // The two-digit form consists of a framed tens glyph and the units glyph.
  return text.replace(/[\u{f02ba}-\u{f02c2}][\u{f02c3}-\u{f02cc}]|\p{Co}/gu, glyph => {
    const code = glyph.codePointAt(0);
    if (glyph.length === 4) return '[' + (code - 0xf02b9) + (glyph.codePointAt(2) - 0xf02c3) + ']';
    if (code >= 0xf02b0 && code <= 0xf02b9) return '[' + (code - 0xf02b0) + ']';
    return SPECIAL_SYMBOLS[glyph] ?? glyph;
  });
}
