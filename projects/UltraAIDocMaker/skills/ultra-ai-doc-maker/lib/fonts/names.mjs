// Shared with the page: no Node modules here.

/**
 * A free font (SIL OFL 1.1) drawn where a named font is not installed.
 * It always keeps its own name. A document never calls it by the name it replaces.
 * `panose` describes the class of the named font. The font files leave it empty.
 * @typedef {{face:string, latin:string, generic:'serif'|'sans', panose:string,
 *   regular:string, bold:string|null}} Replacement
 */

/** @type {Readonly<Record<'myeongjo'|'gothic'|'headline', Replacement>>} */
export const replacements = Object.freeze({
  myeongjo: Object.freeze({ face: '나눔명조', latin: 'NanumMyeongjo', generic: 'serif',
    panose: '02020603020101020101', regular: 'NanumMyeongjo-Regular.ttf', bold: 'NanumMyeongjo-Bold.ttf' }),
  gothic: Object.freeze({ face: '나눔고딕', latin: 'NanumGothic', generic: 'sans',
    panose: '020D0604000000000000', regular: 'NanumGothic-Regular.ttf', bold: 'NanumGothic-Bold.ttf' }),
  // A family of its own with one weight. Bold text uses the same file.
  headline: Object.freeze({ face: 'Gothic A1 Black', latin: 'GothicA1-Black', generic: 'sans',
    panose: '020D0A04000000000000', regular: 'GothicA1-Black.ttf', bold: null }),
});

const names = {
  myeongjo: ['휴먼명조', '바탕', '바탕체', '함초롬바탕', '한컴바탕', 'Batang', 'BatangChe', 'HCR Batang'],
  gothic: ['돋움', '돋움체', '굴림', '굴림체', '함초롬돋움', '한컴돋움', '맑은 고딕',
    'Dotum', 'DotumChe', 'Gulim', 'GulimChe', 'HCR Dotum', 'Malgun Gothic'],
  headline: ['HY헤드라인M', 'HY견고딕', 'HYHeadLine M', 'HYGothic-Extra'],
};

function key(name) {
  return name.replace(/[\s_-]/gu, '').toLowerCase();
}

const byName = new Map(Object.entries(names)
  .flatMap(([kind, list]) => list.map(name => [key(name), replacements[kind]])));

/** @param {string} name Font name in a document. @returns {Replacement|null} Null for every other font. */
export function replacement(name) {
  return byName.get(key(name)) ?? null;
}

const serif = /명조|바탕|궁서|myeongjo|myungjo|batang|gungsuh|serif|times/i;

/** The shipped font that the preview draws for any name. @param {string} name @returns {Replacement} */
export function drawnFont(name) {
  return replacement(name) ?? (serif.test(name) && !/sans/i.test(name) ? replacements.myeongjo : replacements.gothic);
}
