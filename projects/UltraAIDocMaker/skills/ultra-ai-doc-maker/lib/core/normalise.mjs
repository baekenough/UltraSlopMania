import { INSTITUTION_KINDS } from './constants.mjs';
import { validateModel } from './model.mjs';

/** @typedef {import('./types.mjs').DocModel} DocModel */
/** @typedef {import('./types.mjs').Rule} Rule */
/** @typedef {import('./types.mjs').Fix} Fix */
/** @typedef {import('./types.mjs').Finding} Finding */

function matches(list, key) {
  if (list == null) return true;
  if (!Array.isArray(list)) return false;
  if (!list.length || list.includes('*') || list.includes('all')) return true;
  return key != null && list.includes(key);
}

function applies(rule, model) {
  if (rule?.fix !== true || !matches(rule.types, model.type)) return false;
  const { kind, name } = model.institution;
  if (!matches(rule.scope, kind)) return false;
  if (!rule.institutions?.length) return true;
  return kind !== null && rule.institutions.includes(name);
}

function validDate(year, month, day) {
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return year > 0 && day > 0 && day <= days[month - 1];
}

function writtenDatePattern() {
  return /(?<![\d./-])(\d{4})년[ \t]*(\d{1,2})월[ \t]*(\d{1,2})일(?!\d{4}[년./-])(?:[ \t]*\.)?/gu;
}

function numericDatePattern() {
  return /(?<![\dA-Za-z_./제-])(\d{4})[ \t]*([./-])[ \t]*(\d{1,2})[ \t]*\2[ \t]*(\d{1,2})(?![\dA-Za-z_호/-]|\.[\dA-Za-z_])(?:[ \t]*\.)?/gu;
}

function clockPattern() {
  return /(?<![\dA-Za-z_/-]|\d:)(?:(오전|오후)[ \t]*)?(\d{1,2})[ \t]*(?:시[ \t]*(\d{1,2})[ \t]*분(?![\d율의간:])|:[ \t]*(\d{1,2})(?![\d/-]|:\d))/gu;
}

function koreanDates(text) {
  return text.replace(writtenDatePattern(), (raw, year, month, day) => {
    if (!validDate(+year, +month, +day)) return raw;
    return year + '. ' + Number(month) + '. ' + Number(day) + '.';
  });
}

function dates(text, notation) {
  return text.replace(numericDatePattern(), (raw, year, separator, month, day) => {
    if (!validDate(+year, +month, +day)) return raw;
    if (notation === 'separator' && separator === '.') return raw;
    if (notation === 'spacing') {
      if (separator !== '.') return raw;
      return year + '. ' + Number(month) + '. ' + Number(day) + (raw.endsWith('.') ? '.' : '');
    }
    return year + '. ' + Number(month) + '. ' + Number(day) + '.';
  });
}

function weekdays(text) {
  const pattern = /(?<![\dA-Za-z_./제-])((\d{4})\.[ \t]*(\d{1,2})\.[ \t]*(\d{1,2}))(?![\dA-Za-z_호/-]|\.[\dA-Za-z_])(?:[ \t]*\.)?(?:[ \t]*(\([월화수목금토일](?:요일)?\)))?/gu;
  return text.replace(pattern, (raw, date, year, month, day, weekday) => {
    if (!validDate(+year, +month, +day)) return raw;
    return date + '.' + (weekday ?? '');
  });
}

function clockTime(text) {
  return text.replace(clockPattern(), (raw, period, hour, written, digits) => {
    if (digits && !period) return raw;
    const minute = written ?? digits;
    if (+minute > 59 || +hour > 23) return raw;
    if (period) {
      if (+hour < 1 || +hour > 12) return raw;
      hour = String(+hour % 12 + (period === '오후' ? 12 : 0));
    }
    return hour + ':' + minute.padStart(2, '0');
  });
}

function padTime(text) {
  return text.replace(/(?<![\dA-Za-z_/-]|\d:)(\d):(\d{2})(?![\d:/-])/gu,
    (raw, hour, minute) => +minute > 59 ? raw : '0' + hour + ':' + minute);
}

// Negative evidence applies across the sentence, even after a range.
// Test each sentence once, never a growing prefix for every number.
function conflictingContext(text) {
  const contact = /전화|문의|연락처|팩스|번호|주소|지번|식별자|코드|내선|콜센터|\b(?:tel|fax)\b|(?<!\d)1[568]\d{2}(?:\d{4})?(?!\d)/iu;
  const ratio = /비율|비례|성비|남녀비|배율|경쟁[률율]|축척|혼합비|배합비|종횡비|가로세로비|비중|대비|찬반|득표|점수|항목|문항|조항|축소|확대|도면/u;
  return contact.test(text) || ratio.test(text);
}

function hasLabel(text, offset, kind, heading) {
  const before = text.slice(Math.max(0, offset - 80), offset).trimEnd();
  const label = (before || heading).replace(/:$/u, '').trimEnd();
  if (/(?:일시|기간|시행|기한)(?:은|는)?$/u.test(label)) return true;
  return kind === 'date'
    ? /(?:날짜|일자|시행일|점검일|작성일|접수일|공고일|기준일|마감일)(?:은|는)?$/u.test(label)
    : /(?:시각|시간|오전|오후)(?:은|는)?$/u.test(label) || /\([월화수목금토일](?:요일)?\)$/u.test(label);
}

function dateToken(match, text, written) {
  const year = +match[1];
  const month = +match[written ? 2 : 3];
  const day = +match[written ? 3 : 4];
  const end = match.index + match[0].length;
  const weekday = /^[ \t]*\([월화수목금토일](?:요일)?\)/u.exec(text.slice(end, end + 48));
  return {
    start: match.index, end: end + (weekday?.[0].length ?? 0), kind: 'date',
    valid: year >= 1900 && year <= 2199 && validDate(year, month, day),
    proof: written || Boolean(weekday), rule: written ? 'R012' : 'R013',
  };
}

function timeToken(match) {
  const [raw, period, hour, written, digits] = match;
  const explicit = Boolean(period || written);
  return {
    start: match.index, end: match.index + raw.length, kind: 'time',
    valid: (period ? +hour >= 1 && +hour <= 12 : +hour <= 23) &&
      +(written ?? digits) <= 59 && (explicit || /^\d{1,2}:\d{2}$/u.test(raw)),
    proof: explicit, rule: explicit ? 'R015' : 'R016',
  };
}

// Group date/time pairs and range endpoints before any edits change offsets.
// A label or a weekday can prove the whole range. One bad endpoint vetoes it.
function temporalGroups(text, heading) {
  if (!/\d/u.test(text)) return [];
  const tokens = new Array(text.length);
  for (const match of text.matchAll(numericDatePattern())) tokens[match.index] = dateToken(match, text, false);
  for (const match of text.matchAll(writtenDatePattern())) tokens[match.index] = dateToken(match, text, true);
  for (const match of text.matchAll(clockPattern())) tokens[match.index] = timeToken(match);

  const groups = [];
  let group;
  for (const token of tokens) {
    if (!token || (group && token.start < group.end)) continue;
    const gap = group ? text.slice(group.end, token.start) : '';
    const pair = group?.last === 'date' && token.kind === 'time' && /^[ \t]+$/u.test(gap);
    const range = group && /^[ \t]*(?:~|부터)[ \t]*$/u.test(gap);
    // Converting one of two run-together clocks can hide the other
    // from the next pass by putting a digit immediately after "분".
    const joined = group?.last === token.kind && !gap;
    if (joined) group.valid = false;
    if (!pair && !range && !joined) {
      group = { start: token.start, proof: false, valid: true, tokens: [] };
      groups.push(group);
    }
    if (range) {
      group.endpoint ??= group.last;
      group.valid &&= group.endpoint === group.last;
    }
    const after = text.slice(token.end, token.end + 48);
    const suffix = /^[ \t]*(?:부터|까지)/u.test(after);
    const unit = /^[ \t]*(?:[℃㎡㎥％%]|kg|km|cm|mm|mg|번지|지도(?:\s|$))/iu.test(after);
    group.proof ||= pair || token.proof || suffix || hasLabel(text, token.start, token.kind, heading);
    group.valid &&= token.valid && !unit && (token.proof || suffix || /^(?:$|[\s,.;~)\]]|경|에|입니다)/u.test(after));
    group.end = token.end;
    group.last = token.kind;
    group.tokens.push(token);
  }
  return groups;
}

// Do not convert only the numeric half of a mixed written/numeric range
// when a required rule is disabled. An already correct endpoint is fine.
function compatibleRange(group, text, ids) {
  if (!group.endpoint) return true;
  if (group.endpoint !== group.last) return false;
  const formats = { R012: koreanDates, R013: dates, R015: clockTime, R016: padTime };
  const first = {};
  for (const token of group.tokens) {
    first[token.kind] ??= token.rule;
  }
  const mixed = group.tokens.some(token => first[token.kind] !== token.rule);
  if (!mixed) return true;
  return group.tokens.every(token => {
    if (ids.has(token.rule)) return true;
    const raw = text.slice(token.start, token.end);
    return formats[token.rule](raw) === raw;
  });
}

function tilde(text, start, step) {
  let offset = start;
  while (text[offset] === ' ' || text[offset] === '\t') offset += step;
  return text[offset] === '~' ? offset : -1;
}

function temporalPlan(text, ids, heading = '') {
  // Keep positions stable across URLs and question markers without treating
  // their contents as evidence or as sentence boundaries.
  const masked = text.replace(protectedSpans(), span => '\ufffc'.repeat(span.length));
  const tokens = [];
  const header = heading.trimEnd();
  const blockedHeader = conflictingContext(header);
  let start = 0;
  const boundaries = /[!?。！？\r\n]|(?:(?<![\d \t])|(?<=\d:\d\d))\.(?=\s)/gu;
  for (const boundary of (masked + '\n').matchAll(boundaries)) {
    const sentence = masked.slice(start, boundary.index + (boundary[0] === '.' ? 1 : 0));
    const blocked = blockedHeader || conflictingContext(sentence);
    const groups = temporalGroups(sentence, header);
    for (const group of groups) {
      const incomplete = tilde(sentence, group.start - 1, -1) >= 0 || tilde(sentence, group.end, 1) >= 0;
      const allow = group.valid && group.proof && !blocked && !incomplete && compatibleRange(group, sentence, ids);
      for (const token of group.tokens) {
        token.start += start;
        token.end += start;
        token.allow = allow;
        token.uncertainRange = !allow && Boolean(group.endpoint || incomplete);
        token.text = text.slice(token.start, token.end);
        tokens.push(token);
      }
    }
    start = boundary.index + 1;
  }
  return tokens;
}

function renderTokens(source, tokens) {
  const parts = [];
  let last = 0;
  for (const token of tokens) {
    parts.push(source.slice(last, token.start), token.text);
    last = token.end;
  }
  parts.push(source.slice(last));
  return parts.join('');
}

function correctTokens(tokens, warnings, rule, kind, transform) {
  let changed = false;
  for (const token of tokens) {
    if (token.kind !== kind) continue;
    const after = transform(token.text);
    if (!token.allow) {
      const invalidEndpoint = token.uncertainRange && !token.valid && token.rule === rule;
      if ((after !== token.text || invalidEndpoint) && !warnings.has(kind)) warnings.set(kind, rule);
      continue;
    }
    if (after !== token.text) {
      token.text = after;
      changed = true;
    }
  }
  return changed;
}

// R019 is independent of date and time spelling. Protect only the tilde
// of a doubtful range, using its position after preceding edits.
function unchangedTildes(source, tokens) {
  const keep = new Set();
  if (!source.includes('~')) return keep;
  let shift = 0;
  for (const token of tokens) {
    if (token.uncertainRange) {
      const left = tilde(source, token.start - 1, -1);
      const right = tilde(source, token.end, 1);
      if (left >= 0) keep.add(left + shift);
      if (right >= 0) keep.add(right + shift);
    }
    shift += token.text.length - (token.end - token.start);
  }
  return keep;
}

function punctuation(text, keep, start) {
  // Colons within a time, a ratio, or a URI are not sentence punctuation.
  const pattern = /(?<!\d)\d+(?:[ \t]*:[ \t]*\d+)+|(?:(?<![ \t])[ \t]+)?[:~][ \t]*/gu;
  return text.replace(pattern, (raw, offset) => {
    if (/^\d/u.test(raw)) return raw;
    if (raw.includes('~')) return keep.has(start + offset + raw.indexOf('~')) ? raw : '~';
    const next = text[offset + raw.length];
    return !next || /[\n\r:]/u.test(next) ? ':' : ': ';
  });
}

function protectedSpans() {
  return /(\[\[q:[^\s[\]]+\]\]|(?:https?|ftp):\/\/[^\s]+|mailto:[^\s]+|[A-Za-z]:\\[^\s]+)/giu;
}

function prose(text, transform, keep) {
  let end = 0;
  return text.split(protectedSpans()).map((part, i, parts) => {
    const start = end;
    end += part.length;
    if (i % 2) return part;
    const result = transform(part, keep, start);
    if (transform !== punctuation) return result;
    // Keep a separator after a URL so a range or a label cannot become part of the link.
    const boundary = i && !parts[i - 1].startsWith('[[') && /^[ \t]+[:~]/u.test(part) &&
      !/^[ \t]/u.test(result) ? ' ' : '';
    const next = parts[i + 1];
    const trailing = next && (result.endsWith(':') || (result.endsWith('~') && !next.startsWith('[['))) ? ' ' : '';
    return boundary + result + trailing;
  }).join('');
}

function kindIssue() {
  const choices = Object.entries(INSTITUTION_KINDS).map(([code, label]) => ({ code, label }));
  return {
    rule: 'institution-kind', group: 'help', severity: 'warning', where: { field: 'institution.kind', path: 'doc.kind' },
    text: '', suggest: null, source: null, choices,
    message: '기관 종류를 골라 주십시오(' + choices.map(choice => choice.label).join(', ') + ').',
  };
}

function estimated(text) {
  return /예상|예정|추정|한도|상한|하한|최대|최소|최고|최저|[~～∼]/u.test(text);
}

function paymentLabel(text) {
  return !estimated(text) && /(?:지급|계약)[ \t]*(?:금액|대금|금|액)(?:은|는)?[ \t]*[:：]?$/u.test(text);
}

function fixedPayment(text, match, labelled) {
  const before = text.slice(Math.max(0, match.index - 64), match.index).split(/[,。\n]/u).at(-1).trimEnd();
  const end = match.index + match[0].length;
  const after = text.slice(end, end + 64).split(/[,.。\n]/u, 1)[0].trimStart();
  // A trailing group in e.g. 4만 500원 is not a separate payment.
  if (/[십백천만억조경.]$|(?:^|\s)약$/u.test(before) || estimated(before) || estimated(after)) return false;
  if (/^(?:-|부터|까지|에서|이내|미만|이상|이하|초과|상당|가량|정도|안팎)/u.test(after)) return false;
  const label = before.replace(/금$/u, '').trimEnd();
  if (paymentLabel(before) || paymentLabel(label) || (!label && labelled)) return true;
  return /^(?:을|를)[ \t]*지급(?:한다|합니다|함|하기로)/u.test(after) ||
    /^으로[ \t]*계약(?:을)?[ \t]*체결(?:한다|합니다|함)/u.test(after);
}

// The model has no record of which spelling the writer dictated. Offer a
// reminder only, once per amount, even if the paired text comes later.
function paymentIssues(model, rule, issues) {
  if (!rule || !['letter', 'internal', 'announcement', 'form'].includes(model.type)) return;
  const amounts = new Map();
  function collect(value, path, labelled = false) {
    const text = value.replace(protectedSpans(), '\n');
    // Require the first syllable before allowing any internal spaces.
    const won = /(?<![\d,])(\d[\d,]*)[ \t]*원([ \t]*\([ \t]*[가-힣][가-힣 \t]*원[ \t]*\))?/gu;
    for (const match of text.matchAll(won)) {
      if (!fixedPayment(text, match, labelled)) continue;
      const digits = match[1].replaceAll(',', '');
      if (match[2]) amounts.set(digits, null);
      else if (!amounts.has(digits)) amounts.set(digits, path);
    }
  }

  // On forms inspect only supplied values, never the printed labels or examples.
  if (model.type === 'form') {
    Object.values(model.form.values).forEach((value, i) => {
      const path = 'form.values[' + i + ']';
      if (Array.isArray(value)) value.forEach((part, j) => collect(part, path + '[' + j + ']', true));
      else if (typeof value === 'string') collect(value, path, true);
    });
  }

  model.body.forEach((block, i) => {
    const path = 'body[' + i + ']';
    if (['para', 'item', 'note'].includes(block.t)) collect(block.text, path + '.text');
    if (block.t !== 'table') return;
    const columns = block.head.map(label => paymentLabel(label.trim()));
    block.rows.forEach((row, j) => {
      const pair = row.length === 2 && paymentLabel(row[0].trim());
      row.forEach((value, col) => {
        const labelled = columns[col] || (pair && col === 1);
        collect(value, path + '.rows[' + j + '][' + col + ']', labelled);
      });
    });
  });

  for (const path of new Set(amounts.values())) {
    if (!path) continue;
    issues.push({
      rule: rule.id, group: rule.source ? 'rule' : 'help', severity: 'warning', where: { path },
      text: '', suggest: null, source: rule.source ?? null,
      message: '지급액이나 계약 금액을 한글로 괄호에 한 번 덧붙일지 확인해 주십시오. 지정한 표기는 유지하십시오.',
    });
  }
}

// Offer fallback advice only while the institution kind is unknown.
function notationAdvice(id, text) {
  switch (id) {
    case 'R012':
      if (koreanDates(text) !== text || dates(text, 'separator') !== text) return '연월일은 온점으로 구분해 보십시오.';
      break;
    case 'R013':
      if (dates(text, 'spacing') !== text) return '날짜의 온점 뒤를 한 칸 띄우고 월과 일 앞의 0을 빼 보십시오.';
      break;
    case 'R014':
      if (weekdays(text) !== text) return '일 뒤에 온점을 찍고 요일 괄호를 붙여 보십시오.';
      break;
    case 'R015':
      if (clockTime(text) !== text) return '시각은 24시각제로 쓰고 시와 분을 쌍점으로 구분해 보십시오.';
      break;
    case 'R016':
      if (padTime(text) !== text) return '시와 분을 두 자리씩 써 보십시오.';
      break;
    case 'R018':
      if (/(?<![\d,])\d[\d,]*\d[ \t]*천[ \t]*원/u.test(text)) return '천 원 단위를 만 원 단위로 풀어 쓸지 확인해 주십시오.';
      break;
  }
}

function notationIssues(issues, rules, value, path) {
  if (!value || !rules.length) return;
  const text = value.replace(protectedSpans(), '\n');
  for (const rule of rules) {
    const message = notationAdvice(rule.id, text);
    if (!message) continue;
    issues.push({
      rule: rule.id, group: rule.source ? 'rule' : 'help', severity: 'warning', where: { path },
      text: '', message, suggest: null, source: rule.source ?? null,
    });
  }
}

function itemSymbol(text) {
  const marker = /^[ \t]*(?:(?:(?:[1-9]\d{0,2}|[가나다라마바사아자차카타파하거너더러머버서어저처커터퍼허])[.)]|\((?:[1-9]\d{0,2}|[가나다라마바사아자차카타파하거너더러머버서어저처커터퍼허])\)|[①-⑳㉮-㉻□○ㆍ]|-(?![ \t]*\d))[ \t]+)+/u;
  return text.replace(marker, '');
}

function attachmentLabel(text) {
  return text.replace(/^[ \t]*(?:붙임(?:[ \t]*[:.][ \t]*|[ \t]+))+/u, '');
}

function endMark(text) {
  let cursor = text.trimEnd().length;
  let cut = text.length;
  while (text.endsWith('끝.', cursor)) {
    const mark = cursor - 2;
    cursor = mark;
    while (cursor && /\s/u.test(text[cursor - 1])) cursor--;
    const separator = mark - cursor;
    // A single space after an ordinary word can introduce the noun "end".
    if (cursor && separator < 2 && !/[.:]/u.test(text[cursor - 1]) &&
        !(separator === 1 && /[\r\n]/u.test(text[cursor]))) break;
    cut = cursor;
  }
  return text.slice(0, cut);
}

function pageNumber(text) {
  let end = text.length;
  while (end > 0) {
    const split = text.lastIndexOf('\n', end - 1);
    if (!/^[ \t]*-[ \t]*\d+[ \t]*-[ \t]*$/u.test(text.slice(split + 1, end))) break;
    end = Math.max(0, split);
    if (end && text[end - 1] === '\r') end--;
  }
  return text.slice(0, end);
}

function singleItems(body) {
  // Each parent starts a new list at the next level.
  const singles = new Set();
  const stack = [];
  for (const block of body) {
    if (block.t === 'heading') stack.length = 0;
    if (block.t !== 'item') continue;
    const { level } = block;
    stack.length = level + 1;
    if (stack[level]) singles.delete(stack[level]);
    else {
      stack[level] = block;
      singles.add(block);
    }
  }
  return singles;
}

/**
 * @param {DocModel} model
 * @param {Rule[]|{rules:Rule[]}} rules
 * @returns {{model:DocModel, fixes:Fix[], issues?:Finding[]}}
 */
export function normaliseModel(model, rules) {
  const result = structuredClone(model);
  const fixes = [];
  const entries = Array.isArray(rules) ? rules : rules?.rules ?? [];
  const unknown = model.institution.kind === null;
  const issues = unknown ? [kindIssue()] : [];
  const fallback = unknown ? entries.filter(rule => /^R01[2-8]$/u.test(rule?.id) &&
    !rule.institutions?.length && matches(rule.types, model.type)) : [];
  const active = model.type === 'form' ? [] : entries.filter(rule => applies(rule, model) && !fallback.includes(rule));
  paymentIssues(model, fallback.find(rule => rule.id === 'R017'), issues);
  const advice = fallback.filter(rule => rule.id !== 'R017');
  const output = { model: result, fixes };
  if (issues.length) output.issues = issues;
  if (!active.length && !advice.length) return output;

  const ids = new Set(active.map(rule => rule.id));
  const temporal = [
    ['R012', 'date', koreanDates], ['R013', 'date', dates], ['R014', 'date', weekdays],
    ['R015', 'time', clockTime], ['R016', 'time', padTime],
  ].filter(([id]) => ids.has(id));
  const nfc = active.find(rule => rule.check === 'nfc' || rule.id === 'NFC');
  const singles = singleItems(result.body);
  const first = (...choices) => choices.find(id => ids.has(id));

  function review(rule, path, message) {
    const source = active.find(entry => entry.id === rule)?.source ?? null;
    issues.push({
      rule, group: source ? 'rule' : 'help', severity: 'warning', where: { path },
      text: '', message, suggest: null, source,
    });
  }

  function fix(object, key, path, context, heading) {
    notationIssues(issues, advice, object[key], path);
    if (!active.length) return;
    const original = object[key];
    const start = fixes.length;
    function apply(rule, transform) {
      if (!ids.has(rule)) return;
      const before = object[key];
      const after = transform(before);
      if (before === after) return;
      fixes.push({ rule, path, before, after });
      object[key] = after;
    }

    if (nfc) apply(nfc.id, text => prose(text, part => part.normalize('NFC')));
    if (context === 'attachment') apply(first('R039', 'R038'), attachmentLabel);
    if (context === 'item' || context === 'single') {
      const rule = context === 'single' ? first('R026', 'R022', 'R071') : first('R022', 'R071');
      apply(rule, itemSymbol);
    }
    const source = object[key];
    const tokens = temporal.length ? temporalPlan(source, ids, heading) : [];
    const warnings = new Map();
    for (const [rule, kind, transform] of temporal) {
      if (correctTokens(tokens, warnings, rule, kind, transform)) {
        apply(rule, () => renderTokens(source, tokens));
      }
    }
    if (warnings.has('date')) {
      review(warnings.get('date'), path, '날짜와 번호를 구별하기 어려워 원문을 유지했습니다. 표기를 확인해 주십시오.');
    }
    const ending = context && first('R042', 'R040');
    if (context) {
      // A pasted footer may have either order. Both operations only shorten the suffix.
      let length;
      do {
        length = object[key].length;
        apply(ending, endMark);
        apply('R063', pageNumber);
      } while (object[key].length < length);
      if (context === 'attachment' && !object[key].trim() && fixes.length > start) {
        const rule = fixes[start].rule;
        object[key] = original;
        fixes.length = start;
        review(rule, path, '표시를 빼면 붙임 제목이 비게 됩니다. 제목을 확인해 주십시오.');
        return;
      }
    }
    apply('R019', text => prose(text, punctuation, unchangedTildes(source, tokens)));
    if (warnings.has('time')) {
      review(warnings.get('time'), path, '시각과 비율을 구별하기 어려워 원문을 유지했습니다. 표기를 확인해 주십시오.');
    } else if (ids.has('R016') && /(?<!\d)\d{1,2}(?:[ \t]+:[ \t]*|:[ \t]+)[0-5]\d(?![\d가-힣%％])/u.test(object[key])) {
      review('R016', path, '쌍점 앞뒤가 띄어져 있어 시각인지 확인이 필요합니다.');
    }
    if (ending && /[ \t]끝\.$/u.test(object[key].trimEnd())) {
      review(ending, path, '문장의 마지막 단어가 끝 표시인지 확인해 주십시오.');
    }
  }

  function cells(row, path, head) {
    row.forEach((_, col) => fix(row, col, path + '[' + col + ']', undefined, head?.[col]));
  }

  // Keep the original addressees and item levels. The renderer owns their printed layout.
  fix(result, 'title', 'title');
  fix(result.info, 'date', 'info.date', undefined, '날짜');
  fix(result.meta, 'summary', 'meta.summary');
  result.body.forEach((block, i) => {
    const path = 'body[' + i + ']';
    if (block.t !== 'table') {
      fix(block, 'text', path + '.text', singles.has(block) ? 'single' : block.t);
      return;
    }
    fix(block, 'caption', path + '.caption');
    cells(block.head, path + '.head');
    block.rows.forEach((row, j) => cells(row, path + '.rows[' + j + ']', block.head));
  });
  result.attachments.forEach((item, i) => fix(item, 'title', 'attachments[' + i + '].title', 'attachment'));
  if (result.form && advice.length) {
    Object.values(result.form.values).forEach((value, i) => {
      const path = 'form.values[' + i + ']';
      if (Array.isArray(value)) cells(value, path);
      else if (typeof value === 'string') notationIssues(issues, advice, value, path);
    });
  }
  // Even a correct expansion can exceed the text, record or model byte budget.
  if (fixes.length) {
    const [problem] = validateModel(result, { pending: true });
    if (problem?.code === 'too-large') {
      issues.push({
        rule: 'normalisation-limit', group: 'help', severity: 'warning', where: { path: problem.path },
        text: '', message: '표기를 바꾸면 크기 한도를 넘어 원문을 유지했습니다.', suggest: null, source: null,
      });
      return { model: structuredClone(model), fixes: [], issues };
    }
  }
  if (issues.length) output.issues = issues;
  return output;
}
