// Gate G8. Lines come from the rendered page; whether a break split an eojeol needs the source text.
const UNIT = '(?:개월|개|명|분기|분|시간|시|초|일|주|월|년|원|만|억|천|배|번|장|건|곳|층|권|대|회|차|살|도|점|위|퍼센트|킬로|미터|%|％|km|kg|cm|mm|ms|GB|MB|KB|TB|m|g|L)';
const PARTICLE = '(?:이|가|은|는|을|를|의|에|로|으로|만|도|과|와|까지|부터|마다|씩|간|입니다|이면|면|짜리|보다|이상|이하|정도|쯤)?';
const endsNumber = /(?:^|[\s(])[₩$]?\d[\d,.]*$/u;
const startsUnit = new RegExp('^' + UNIT + PARTICLE + '(?:[\\s.,!?…]|$)', 'u');
const nativeNumber = /(?:^|\s)(?:한|두|세|네|다섯|여섯|일곱|여덟|아홉|열|스무)$/u;
const nativeUnit = /^(?:개|명|장|번|가지|곳|시간|달|살|권|대|잔|단계|칸|줄|사람|자리)/u;
const closing = /^[.,!?…:;%)\]}>”’」』》〉·]/u;
const squash = s => s.normalize('NFC').replace(/\s+/gu, '');

/** @param {{text:string, spaceBefore?:boolean|null}[]} lines  @returns {{failures:object[], warnings:object[]}} */
export function lineProblems(lines, where = {}) {
  const failures = [], warnings = [];
  const list = lines.map(l => ({ ...l, text: l.text.trim() })).filter(l => l.text);
  list.forEach(({ text, spaceBefore }, i) => {
    if (!i) return;
    const before = list[i - 1].text, at = { ...where, before, after: text };
    if (spaceBefore === false) failures.push({ code: 'break-inside-eojeol', ...at });
    if (closing.test(text)) failures.push({ code: 'line-starts-with-closing-punctuation', ...at });
    if (endsNumber.test(before) && startsUnit.test(text)) failures.push({ code: 'number-separated-from-unit', ...at });
    if (nativeNumber.test(before) && nativeUnit.test(text)) warnings.push({ code: 'native-number-separated-from-unit', ...at });
    if (i === list.length - 1 && [...text.replace(/[^\p{L}\p{N}]/gu, '')].length <= 1) failures.push({ code: 'single-syllable-last-line', ...at });
  });
  return { failures, warnings };
}

export const spokenStrings = value => typeof value === 'string' ? [value.replaceAll('*', '')]
  : value && typeof value === 'object' ? Object.values(value).flatMap(spokenStrings) : [];
export const specStrings = text => text.split('\n').flatMap(line => { try { return spokenStrings(JSON.parse(line)); } catch { return []; } });

/** Adds spaceBefore to rendered lines by finding them in the source. Returns null when the source is unknown. */
export function matchSource(lines, sources) {
  const parts = lines.map(l => squash(l).replace(/…$/u, ''));
  const whole = parts.join('');
  for (const source of sources) {
    const at = squash(source).indexOf(whole);
    if (at < 0) continue;
    const spaced = new Set();
    let n = 0;
    for (const ch of source.normalize('NFC')) if (/\s/u.test(ch)) spaced.add(n); else n += ch.length;
    let offset = at;
    return lines.map((text, i) => { const spaceBefore = i === 0 || spaced.has(offset); offset += parts[i].length; return { text, spaceBefore }; });
  }
  return null;
}

// ---- Periods -------------------------------------------------------------------------------------
// Generated text has no period at the end of a sentence. These dots are something else and stay.
const ABBREVIATION = /^(?:etc|vs|dr|mrs?|ms|prof|no|inc|ltd|co|corp|jr|sr|st|fig|vol|pp?|ed|al|cf|ca|approx|dept|est|min|max|ph\.d)$/i;
const INITIALS = /^(?:\p{Script=Latin}\.)*\p{Script=Latin}$/u;             // e.g. i.e. U.S. a.m. J.
const DATE = /(?<![\d.])(?:(?:\d{4}|['’]?\d{2})\.\s*(?:0?[1-9]|1[0-2])\.(?:\s*(?:0?[1-9]|[12]\d|3[01])\.)?|(?:0?[1-9]|1[0-2])\.\s+(?:0?[1-9]|[12]\d|3[01])\.)(?!\d)/gu;

/** Every period that ends a sentence, with the text up to it. @param {string} text @returns {string[]} */
export function sentencePeriods(text) {
  const found = [];
  for (const line of String(text).normalize('NFC').split(/\r?\n/u)) {
    const fine = new Set();
    for (const m of line.matchAll(DATE)) for (let i = 0; i < m[0].length; i++) if (m[0][i] === '.') fine.add(m.index + i);
    for (const m of line.matchAll(/\.{3,}/gu)) for (let i = 0; i < m[0].length; i++) fine.add(m.index + i);
    let number = 0;
    for (const { index: i } of line.matchAll(/[.。．]/gu)) {
      if (fine.has(i)) continue;
      if (alone(line, i)) continue;
      const before = line.slice(0, i), after = line.slice(i + 1), token = /[^\s("'“‘「『\[]*$/u.exec(before)[0];
      const add = () => found.push(line.slice(Math.max(0, i - 40), i + 1).trim());
      if (/^[^\s)"'”’」』\].,!?…·。．]/u.test(after)) {
        // Inside a word: decimal, version, file name, address. Only a missing space after a sentence is wrong.
        if (/[다요죠까]$/u.test(before) && /^[가-힣]/u.test(after)) add();
        continue;
      }
      const lead = before.slice(0, before.length - token.length), counted = /^\d{1,2}$/.test(token) ? Number(token) : 0;
      // Numbering stands first on its line, or goes on counting inside it.
      if (/^[\s(\[]*$/u.test(lead) && (/^\d{1,2}(?:\.\d{1,2})*$/.test(token) || /^(?:[가나다라마바사아자차카타파하]|[A-Za-z]|[ivxIVX]+)$/.test(token)) && (/^\s+\S/u.test(after) || !after.trim())) { number = counted; continue; }
      if (number && counted === number + 1 && /^\s+\S/u.test(after)) { number = counted; continue; }
      if (ABBREVIATION.test(token) || INITIALS.test(token)) continue;
      add();
    }
  }
  return found;
}

/** A character that the text talks about: '.' or (·). */
const alone = (line, i) => /["'“‘「『(\[]/u.test(line[i - 1] ?? '') && /["'”’」』)\]]/u.test(line[i + 1] ?? '');

/** Middle dots that should be a comma. They stay inside a number or a unit: 3·1, N·m. @param {string} text @returns {string[]} */
export function middleDots(text) {
  const found = [];
  for (const line of String(text).normalize('NFC').split(/\r?\n/u)) for (const { index: i } of line.matchAll(/[·ㆍ・]/gu)) {
    const a = line[i - 1] ?? '', b = line[i + 1] ?? '';
    if ((/\d/.test(a) && /\d/.test(b)) || (/[A-Za-zΩμ°²³]/u.test(a) && /[A-Za-zΩμ°]/u.test(b)) || alone(line, i)) continue;
    found.push(line.slice(Math.max(0, i - 20), i + 20).trim());
  }
  return found;
}

/** Two sentences on one line with nothing between them: what is left when periods go and line breaks are lost. */
export function runTogether(line) {
  const m = /[가-힣]*(?:니다|니까|세요|십시오|시오|시죠|네요|군요|어요|아요|해요|예요|에요)\s+(?!(?:라고|라는|라며|하고|하는|하며|라면)(?:\s|$))(?=[가-힣A-Za-z\d])/u.exec(line);
  return m ? line.slice(Math.max(0, m.index - 10), m.index + m[0].length + 15).trim() : null;
}

/** Notes hold one sentence per line, so nothing follows a sentence end, whatever its sign. */
export function twoSentences(line) {
  const m = /[?!…]\s+(?=\S)/u.exec(line) ?? /\.{3}\s+(?=\S)/u.exec(line);
  return runTogether(line) ?? (m ? line.slice(Math.max(0, m.index - 20), m.index + 20).trim() : null);
}

/** Text lines of generated content in a spec, with the slide they belong to. */
export function specTexts(text) {
  let n = 0;
  return text.split('\n').flatMap((line, i) => {
    let row; try { row = JSON.parse(line); } catch { return []; }
    if (row?.t === 'slide' || row?.n) n = Number(row.n) || n;
    return Object.entries(row ?? {}).filter(([k, v]) => typeof v === 'string' && !['t', 'icon', 'theme', 'kind', 'tone', 'side', 'mark', 'lang'].includes(k) && !(row.t === 'art'))
      .map(([field, value]) => ({ slide: n, line: i + 1, type: row.t, field, text: value.replaceAll('*', '') }));
  });
}
