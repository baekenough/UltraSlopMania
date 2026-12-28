import { FONT_METRICS as font } from '../../vendor/pretendard/metrics.mjs';

/** @typedef {import('./types.mjs').Run} Run */
const round = value => Math.round(value * 100) / 100;

/** @param {number} size @returns {number} */
export function capHeight(size) {
  return size * font.capHeight / font.unitsPerEm;
}

function advance(cp, weight) {
  const rows = font.advances[weight];
  let lo = 0;
  let hi = rows.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const [first, last, width] = rows[mid];
    if (cp < first) hi = mid - 1;
    else if (cp > last) lo = mid + 1;
    else return width;
  }
  return null;
}

function ems(text, weight, tracking) {
  let width = 0;
  for (const c of text) {
    if (c === '\n' || c === '\r') continue;
    width += (advance(c.codePointAt(0), weight) ?? font.missing) / font.unitsPerEm + tracking;
  }
  return width;
}

/** @param {string} text @param {{size:number, weight:500|700|800, tracking?:number}} style @returns {number} */
export function measureText(text, { size, weight, tracking = 0 }) {
  let width = 0;
  for (const line of text.split(/\r\n|[\r\n]/)) width = Math.max(width,ems(line,weight,tracking));
  return round(width*size);
}

/** @param {string} text @returns {string[]} */
export function uncoveredChars(text) {
  return [...new Set(text)].filter(c => !/[\n\r\t]/.test(c) && advance(c.codePointAt(0), 500) == null);
}

// Match a counter and its particles as one token, avoiding partial matches such as 원인.
const unit = /^(?:[%‰℃°₩$€]|(?:초|분|시간|일|주|개월|달|년|시|원|[천만억조]+원?|달러|엔|유로|위안|명|인|개|건|대|장|곳|회|번|차|배|점|쪽|줄|잔|권|통|단계|분기|월|주일|살|세|팀|종|부|병|박|층|위|톤|미터|킬로|퍼센트|[kcmμ]?m|[km]?g|m?l|[kmgt]?b|ms|px|pt|kg|hz|fps|kw|kwh|usd|krw)(?:[은는이가을를의에와과도씩만당로]|부터|까지|으로|이나|입니다|이면|보다|에서|마다|짜리|간|인데|이라|이며|정도|에게|째|였다|이고|뿐)*[.,!?…:;”’"')\]}]*)$/iu;
const amountEnd = /\d[천만억조]*$/u;
const scaleOnly = /^[천만억조]+$/u;
const scaleThenUnit = /^[천만억조]+(?=.)/u;
const shortWord = /^(?=.*[가-힣])[가-힣\d]{1,4}[.,!?…’”]*$/u;

// First and second nouns in a common compound. Permit the second noun
// to carry a particle. Avoid tying a postposition to the next subject.
function nounPair(prev,next) {
  if (!/^[가-힣]{1,6}$/u.test(prev) || /[은는이가을를의와과에신린운던할]$/u.test(prev)) return false;
  if (/^(?:장기|단기|신규|기존|예상|실제|누적|추가|평균|최대|최소|최종)$/u.test(prev))
    return /^[가-힣]{2,}/u.test(next);
  return /^(?:폭|가치|권한|배정|비중|방식|비율|규모|비용|금액|단가|기간|목표|범위|기한|수량|가격|기준|차이|속도|부담|시간|인상|인하|인력|일정)(?:[은는이가을를의에와과도만로]|으로|에서|마다|보다|부터|까지|입니다|이면)*[.,!?…]*$/u.test(next);
}

const closer = /^[,.:;!?%…。，、？！〉》」』】〕”’)\]}›»]/u;
// These are preferences, unlike the required numeric-unit and punctuation
// constraints. Allow the break if the line would otherwise overflow.
const boundNoun = /^(?:것|수|때|곳|줄|중|만큼|대로|뿐|등|데|적)(?:[은는이가을를의에와과도만로]|이나|부터|까지|으로|에서|마다|이라|보다|처럼|조차|마저|이다|입니다|이고|인|일|임)*[.,!?…”’"')\]}]*$/u;
const nativeNumber = /^(?:한|두|세)$/u;
const nativeCounter = /^(?:가지|사람|마리|벌|켤레|차례|걸음|군데|송이|자루|상자|해)(?:[은는이가을를의에와과도씩만로]|부터|까지|으로|입니다|에서|마다)*[.,!?…”’"')\]}]*$/u;
// Soft links only. "보다" in "직접 보다" need not be an auxiliary,
// whereas the endings in "해 보다" or "하고 싶다" indicate a phrase.
const duration = /^(?:동안|동안은|동안에|동안에도|동안의|동안만|동안이나|동안을)[.,!?…”’"')\]}]*$/u;
const timeWord = /^(?:\d+(?:\.\d+)?)?(?:초|분|시간|일|주|주일|달|개월|년)$/u;
function predicate(prev, word) {
  if (/[아어해여가와줘워봐려춰켜돼내써펴쳐둬서겨러]$/u.test(prev) &&
      /^(?:주[다기고는실신시어었세셔십]|줄|준|줘|줍|줬|보[다기고는실신시세셔십]|볼|본|봐|봅|봤|오[다기고는실신시셨세셔십며]|온|올|왔|옵니다|드리[다기고는며]|드린|드릴|드렸|드려|드립니다|드림)/u.test(word)) return true;
  if (/고$/u.test(prev) && /^싶/u.test(word)) return true;
  if (/^(?:못|안|잘)$/u.test(prev)) return true;
  if (/(?:고|아|어|해|돼|수|수가)$/u.test(prev) && /^있/u.test(word)) return true;
  if (/(?:야|려고|기로|게|고)$/u.test(prev) && /^(?:하[다기고는실신시세셔십]|할|한|합|해|했)/u.test(word)) return true;
  return /[이가]$/u.test(prev) && /(?:지면|되면|나면)$/u.test(word);
}
const shortVerb = /^(?:[가-힣]니다|[가-힣]세요|한다|된다|하자|해요|돼요)[.!?…”’"')\]}]*$/u;
const shortCondition = /^[가-힣]{1,3}면$/u;
const single = /^[가-힣][.!?…,”’"')\]}]*$/u;

function append(runs, run, text) {
  const last = runs.at(-1);
  if (last && last.fill === run.fill && last.weight === run.weight) last.text += text;
  else runs.push({ text, fill: run.fill, weight: run.weight });
}

// An eojeol may contain more than one colour. Keep run fragments and the exact
// space before each word so measuring a candidate does not need re-tokenising.
function tokenize(runs, tracking) {
  const words = [];
  let space;
  for (const run of runs) {
    // The layout knows which spans were marked. Direct callers supply only
    // styled runs, so protect an interior run or a short edge run as well.
    const shortRun = run.text.trim().split(/\s+/u).length<=3;
    const emphasis = run.em ?? (runs.length>1 && !run.text.includes('\n') &&
      ((run!==runs[0] && run!==runs.at(-1)) || shortRun));
    for (const token of run.text.match(/\s+|\S+/gu) ?? []) {
      if (/^\s/u.test(token)) {
        space = { run, breaks:(space?.breaks ?? 0)+(token.match(/\r\n|[\r\n]/g)?.length ?? 0) };
        continue;
      }
      if (!words.length || space) {
        const before = words.at(-1);
        const gap = space?.run ?? run;
        words.push({
          text: '', pieces: [], preceding: gap, gap: ems(' ', gap.weight, tracking),
          width: 0, preferred: before ? space?.breaks ?? 0 : 0,
          inside: !!before && gap === run && before.lastRun === run && emphasis && shortRun
        });
      }
      space = null;
      const word = words.at(-1);
      word.text += token;
      word.width += ems(token, run.weight, tracking);
      word.lastRun = run;
      append(word.pieces, run, token);
    }
  }
  words.forEach((word, i) => {
    const prev = words[i - 1]?.text ?? '';
    word.phrase = i>0 && ((duration.test(word.text) && timeWord.test(prev)) || predicate(prev,word.text));
    const numbered = /^[가-힣A-Za-z]+$/u.test(prev) && /^[+-]?\d/u.test(word.text) &&
      !word.phrase && !(timeWord.test(word.text) && duration.test(words[i+1]?.text ?? ''));
    word.pair = i>0 && nounPair(prev,word.text);
    word.attached = i>0 && (numbered || word.pair || word.phrase || boundNoun.test(word.text) ||
      (nativeNumber.test(prev) && (unit.test(word.text) || nativeCounter.test(word.text))));
    // Keep "33만 원에서", "3 천 만 원" and "2억 3천만 원" intact,
    // including across emphasis runs and explicit newline characters.
    const afterNumber = !!words[i-1]?.amount;
    const continued = afterNumber && (unit.test(word.text) ||
      unit.test(word.text.replace(scaleThenUnit,'')) ||
      (/[천만억조]$/u.test(prev) && /^[+-]?[\d,.]+[천만억조]+/u.test(word.text)));
    word.amount = amountEnd.test(word.text) || (afterNumber && scaleOnly.test(word.text));
    word.blocked = i > 0 && (closer.test(word.text) || /[(\[{'‘“〈《「『【]$/u.test(prev) ||
      continued || (/^[“‘"']$/.test(prev)));
  });
  return words;
}

// Shortest path over legal break positions. At equal line counts minimising
// squared slack favours even lines. A forced newline closes the current line.
function breakLines(words, width, maxLines, forced, protect = false) {
  const count = words.length;
  let active = new Map([[0, { cost: 0, lines: [] }]]);
  for (let line = 0; line < maxLines && active.size; line++) {
    const next = new Map();
    for (const [start, state] of active) {
      let length = 0;
      for (let end = start; end < count; end++) {
        const word = words[end];
        if (end > start && forced && word.preferred) break;
        length += word.width + (end > start ? word.gap : 0);
        if (length > width + 1e-8) break;
        const after = words[end + 1];
        if (after?.blocked || (protect && after?.inside) || (!after && start && start === end && single.test(word.text))) continue;
        const loneVerb = start>0 && start===end && (after ? shortCondition : shortVerb).test(word.text);
        const orphan = start===end && (start>0 || after) && shortWord.test(word.text);
        const isolated = line===1 && !after && start===end && start>=3 && /^[가-힣]{3,}니다[.!?…]*$/u.test(word.text);
        const cost = state.cost + (isolated ? 2 : 0) + (1 - length / width) ** 2 + (after?.inside ? 2 : 0) +
          (after?.phrase || after?.pair ? 2.6 : after?.attached ? 1.6 : 0) + (orphan ? 0.7 : 0) + (loneVerb ? 1 : 0);
        const old = next.get(end + 1);
        if (!old || cost < old.cost) {
          next.set(end + 1, { cost, lines: [...state.lines, { start, end, length }] });
        }
      }
    }
    if (next.has(count)) return next.get(count).lines;
    active = next;
  }
  return null;
}

// Short action labels need a useful ending even after a fit fails. Never
// leave a bare particle, modifier, conjunction or adverb before the ellipsis.
const dependent = /(?:[을를은는의와과에]|으로|에서|에게|부터|까지|므로|하고|하려고|했다고|하면|해서|으며|지만|거나|도록|위해|수록|대한|위한|중인|해야|해야만|[,;:·/])$|^(?:다시|직접|먼저|바로|미리|함께|가장|모든|다음|각|및|또는|후|더|잘|수|때|새|할|한|할지|그리고|통해|따라|맞춰|필요한)$/u;

/**
 * @param {Object} options
 * @param {Run[]} options.runs
 * @param {number} options.maxWidth
 * @param {number} options.maxHeight
 * @param {number} options.maxLines
 * @param {number} options.size
 * @param {number} options.minSize
 * @param {number} options.lineHeight
 * @param {number} [options.tracking]
 * @param {boolean} [options.phrase] Keep a complete phrase in a short label.
 * @returns {{size:number, lineHeight:number, height:number, truncated:boolean, lines:Array<{w:number, baseline:number, runs:Run[]}>}}
 */
export function fitText(options) {
  const { runs, maxWidth, maxHeight, maxLines, size, minSize, lineHeight, tracking = 0, phrase:label = false } = options;
  const words = tokenize(runs, tracking);
  const preferred = words.some(w => w.preferred);
  const blanks = words.reduce((n,w)=>n+Math.max(0,w.preferred-1),0);
  const leading = s => round(s * lineHeight);
  const capacity = s => Math.min(maxLines, Math.floor((maxHeight + 1e-8) / leading(s)));
  function compose(parts, s, truncated) {
    const lh = leading(s);
    // Centre the ascent/descent interval around the centre of each line box.
    const offset = (lh + s * (font.ascent - font.descent) / font.unitsPerEm) / 2;
    const lines = parts.map(({start, end, length}, i) => {
      const spans = [];
      for (let j = start; j <= end; j++) {
        const word = words[j];
        if (j !== start) append(spans, word.preceding, ' ');
        for (const piece of word.pieces) append(spans, piece, piece.text);
      }
      return { w: round(length * s), baseline: round(i * lh + offset), runs: spans };
    });
    return { size: s, lineHeight: lh, height: round(parts.length * lh), truncated, lines };
  }
  if (!words.length) return compose([], size, false);
  const widest = words.reduce((max, word) => Math.max(max, word.width), 0);
  const total = words.reduce((sum, word) => sum + word.width, 0);
  // Breaking a highlighted phrase is a last resort, even when an intact
  // phrase needs another line or a smaller headline.
  for (const protect of words.some(w=>w.inside) ? [true,false] : [false]) {
    for (const forced of preferred ? [true,false] : [false]) {
      let fallback;
      for (let s=size; s>=minSize; s=s===minSize ? s-1 : Math.max(minSize,s-1)) {
        const limit = capacity(s)-(forced ? blanks : 0);
        const width = maxWidth/s;
        if (limit<1 || widest>width+1e-8 || total>width*limit+1e-8) continue;
        const parts = breakLines(words,width,limit,forced,protect);
        if (!parts) continue;
        // At headline sizes also consider a modest reduction if every
        // arrangement at this size leaves a dependent word or verb alone.
        if (!forced && minSize>=36 && parts.length>1) {
          const last = parts.at(-1);
          const lone = parts.some(p=>p.start>0 && p.start===p.end &&
            (p===last ? shortVerb : shortCondition).test(words[p.start].text));
          const orphan = parts.some(p=>p.start===p.end && shortWord.test(words[p.start].text));
          const isolated = parts.length===2 && last.start===last.end && last.start>=3 &&
            /^[가-힣]{3,}니다[.!?…]*$/u.test(words[last.start].text);
          const poor = isolated || orphan || lone || parts.some(p=>words[p.start].attached);
          if (poor) {
            const penalty = parts.reduce((sum,p)=>sum + (words[p.start].phrase || words[p.start].pair ? 4 :
              words[p.start].attached ? 2 : 0) + Number(p.start===p.end && shortWord.test(words[p.start].text)),lone ? 2 : 0);
            if (!fallback || penalty<fallback.penalty) fallback={parts,s,penalty,initial:fallback?.initial ?? s};
            // A large three-line title can give up some size to recover
            // two complete lines without splitting the emphasized run.
            const split = parts.some(p=>words[p.start].pair || words[p.start].phrase ||
              (words[p.start].attached && words[p.start-1]?.phrase));
            const floor = size<88 ? (orphan || split ? 0.8 : 0.88) : split || lone ? 0.62 : orphan && parts.length>2 ? 0.7 : 0.88;
            if (s>Math.max(minSize,fallback.initial*floor)) continue;
            break;
          }
        }
        if (forced && blanks) {
          const spaced = [];
          for (const part of parts) {
            for (let i=1;i<words[part.start].preferred;i++) spaced.push({start:0,end:-1,length:0});
            spaced.push(part);
          }
          return compose(spaced,s,false);
        }
        return compose(parts,s,false);
      }
      if (fallback) return compose(fallback.parts,fallback.s,false);
    }
  }
  // Remove whole words (including attached units) before introducing an ellipsis.
  const limit = capacity(minSize);
  const width = maxWidth / minSize;
  // If a Korean action will not fit in full, keep its predicate and as
  // much of the preceding phrase as possible, without splitting counters.
  if (label && /(?:기|니다|세요|시오)$/u.test(words.at(-1).text) && limit>0) {
    const first = words.at(-1).pieces[0];
    const dots = ems('…',first.weight,tracking);
    let used = dots;
    let best, clause;
    for (let start=words.length-1;start>0;start--) {
      const word = words[start];
      used+=word.width;
      if (used>limit*width+1e-8 || word.width>width+1e-8) break;
      if (start===words.length-1 && shortVerb.test(word.text)) continue;
      if (!word.blocked && !word.attached && word.width+dots<=width+1e-8) {
        const rest = words.slice(start);
        rest[0]={...word,width:word.width+dots};
        const parts = breakLines(rest,width,limit,false);
        if (parts) {
          best={parts,start};
          // Prefer a complete clause after a conjunction over an arbitrary
          // tail, provided there is more than the final verb to keep.
          if (rest.length>1 && /(?:고|고서|해서|하면|하지만|다음|이후|위해|뒤|[,;:])$/u.test(words[start-1].text)) clause=best;
        }
      }
    }
    if (best) {
      const {start,parts} = clause ?? best;
      const first = words[start].pieces[0];
      first.text='…'+first.text;
      return compose(parts.map(p=>({...p,start:p.start+start,end:p.end+start})),minSize,true);
    }
  }
  let remaining = total;
  while (words.length && limit > 0) {
    const omitted = words.pop();
    remaining-=omitted.width;
    if (remaining>width*limit+1e-8) continue;
    if (omitted.blocked) continue;
    const last = words.at(-1);
    const style = last?.pieces.at(-1) ?? omitted.pieces[0];
    const delta = ems('…', style.weight, tracking);
    if (!last) {
      if (delta <= width) {
        words.push({ pieces: [{ ...style, text: '…' }] });
        return compose([{ start: 0, end: 0, length: delta }], minSize, true);
      }
      break;
    }
    if (label) {
      if (dependent.test(last.text) || (words.length===1 && last.text.length<2)) continue;
      // A compound object cut just before its particle does not stand alone.
      if (/(?:으로|에서|에게|을|를)$/u.test(omitted.text) &&
          (words.length===1 || /^(?:뒤|후|다음|이후|및|또는)$/u.test(words.at(-2).text))) continue;
    }
    last.width += delta;
    append(last.pieces, style, '…');
    const parts = breakLines(words, width, limit, false);
    if (parts) return compose(parts, minSize, true);
    remaining+=delta;
  }
  return compose([], minSize, true);
}
