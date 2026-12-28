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

// Keep the independent cues from the locked deck title. A later headline
// can add a second parent or child, but a note or an art descriptor cannot.
export function familyContext(title) {
  const text = plainText(title);
  const parents = /부모(?!\s*(?:프로세스|클래스|요소|노드|객체|폴더))|어버이|\b(?:grand)?parents\b/iu.test(text);
  const mother = parents || /어머니|어머님|엄마|할머[님니]|조모|모친|\b(?:mother|mum|mom|grandmother|grandma)\b/iu.test(text);
  const father = parents || /아버지|아버님|아빠|부친|할아버지|조부|\b(?:father|dad|grandfather|grandpa)\b/iu.test(text);
  // Keep the left boundary for 받아들인 and the right one for 딸기.
  const son = /(?:^|[^가-힣]|우리|외|맏|큰|작은|첫|둘째|막내)(?:아들|아드님)들?(?=(?:인|입니다)?(?![가-힣])|[은는이가을를과와에의도께아야한님딸로만])|\bsons?\b/iu.test(text);
  const daughter = /(?:^|[^가-힣]|우리|외|맏|큰|작은|첫|둘째|막내|아들)(?:딸|따님)들?(?=(?:인|입니다)?(?![가-힣])|[은는이가을를과와에의도께아야한님로만])|\bdaughters?\b/iu.test(text);
  if (father || mother || son || daughter ||
      /가족|자녀|남편|부부|손녀|손주|손자(?!병법)|\b(?:famil(?:y|ies)|parent|grandparent|children|kids?|child)\b/iu.test(text) ||
      /(?:^|[^가-힣]|우리)(?:아내|아이|동생|누나|언니|오빠|형제|자매|남매)(?:들)?(?=$|[^가-힣]|[은는이가을를과와에의도께아야한님])/u.test(text)) {
    return {father,mother,son,daughter};
  }
}

export function pictureCast(slide) {
  const deck = slide.family;
  const head = familyContext(slide.title);
  const named = key=>!!(deck?.[key] || head?.[key]);
  const father = named('father'), mother = named('mother');
  const son = named('son'), daughter = named('daughter');
  return {
    cast:deck || head ? 'family' : 'team',
    parent:father===mother ? 'both' : father ? 'father' : 'mother',
    child:son===daughter ? 'neutral' : son ? 'son' : 'daughter'
  };
}

// Both the deck-wide heading axis and the sequence of compositions are
// functions of the same locked, serialized string.
export function titleHash(title) {
  let hash = 2166136261;
  for (const ch of title) hash = Math.imul(hash ^ ch.codePointAt(0),16777619);
  return hash;
}

export function headingAlignment(title) {
  return titleHash(title)<0 ? 'center' : 'left';
}
