import { fixedSpans, mask, sentences } from './style.mjs'

/** @typedef {{kind:string, text:string, index:number, normalized?:string}} Fact */

const question = /\[\[q:[^[\]\n]+\]\]|〔확인 필요:[^〔〕]*〕/gu
const quote = /“[^“”]*”|‘[^‘’]*’|"[^"]*"|'[^'\n]*'|〈[^〈〉]*〉|«[^«»]*»/gu
const reference = /｢[^｢｣]*｣|「[^「」]*」|『[^『』]*』|《[^《》]*》|제\s*\d+\s*(?:조|항|호|목|장|절|편)(?:의\s*\d+)?|별(?:표|지)\s*\d+(?:의\d+)?(?:호서식)?|[가-힣A-Za-z][가-힣A-Za-z0-9·]{1,40}-\d+(?:-\d+)*호?|(?<![가-힣])(?!(?:방법|기법|문법|사용법|작성법|표기법|맞춤법)(?:[은는이가을를에의과와\s.,()]|$))[가-힣]{1,30}(?:법률|법시행령|법시행규칙|법|조례|규칙)(?=제\d|[은는이가을를에의과와\s.,()]|$)/gu
const position = /(?<![가-힣])[가-힣]{2,5}(?=\s*(?:주무관|사무관|서기관|담당관|과장|팀장|실장|국장|부장|차장|시장|군수|구청장|위원장|대표|교수|연구원|장관|대리|주사|이사장|원장|담당자))/gu
const latin = /[A-Za-z]+(?:[-_.][A-Za-z]+)*/gu
const date = /(?<!\d)(?:\d{4}\s*(?:년|[./-])\s*)?\d{1,2}\s*(?:월|[./-])\s*\d{1,2}\s*일(?:\s*\([월화수목금토일]\))?|(?<!\d)\d{4}\s*([./-])\s*\d{1,2}\s*\1\s*\d{1,2}(?!\d)\.?(?:\s*\([월화수목금토일]\))?|(?<!\d)\d{1,2}\.\s*\d{1,2}\.(?:\s*\([월화수목금토일]\))?|(?<!\d)\d{4}년(?:\s*\d{1,2}월)?|(?<!\d)\d{1,2}월(?!간)|(?<!\d)(?:(?:오전|오후)\s*)?\d{1,2}(?:\s*:\s*\d{1,2}(?::\d{2})?|시(?!간)(?:\s*\d{1,2}분)?)/gu
const writtenWeekday = /^[ \t]*(?:\([월화수목금토일](?:요일)?\)|[월화수목금토일]요일)/u
const weekdayEnd = /(?:\(([월화수목금토일])(?:요일)?\)|([월화수목금토일])요일)$/u
const phone = /(?<!\d)(?:\+82[ -]?|0)(?:\d{1,3})[ -]?\d{3,4}[ -]?\d{4}(?!\d)/gu
const address = /(?:[가-힣]{1,15}(?:특별자치시|특별시|광역시|도|시|군|구|읍|면|동)\s+){0,4}[가-힣0-9·]{1,30}(?:대로|로|길|동|리)\s+\d+(?:-\d+)?(?![\d년월일시개명회건원분점])/gu
const number = /(?:[+−-]|금\s*)?\d+(?:,\d{3})*(?:\.\d+)?(?:\s*(?:(?:백만|십만|천만|만|천|억|조)\s*)?(?:퍼센트포인트|퍼센트|%p|%|％|원|개월|개소|개교|개사|개국|개관|개팀|시간|일간|주간|년간|명|곳|건|개|부|점|회|팀|톤|대|동|차례|차선|차|층|실|종|권|매|장|쪽|인|분|초|원|주|배|세|살|호|년|월|일|Km|km|cm|mm|kg|mg|m²|m³|m|g|ha|L|ℓ|㎡|㎞|℃|°|만|천|억|조))?(?:\s*\(금?[일이삼사오육칠팔구십백천만억조영공]+원\))?/gu

function find(text, pattern, kind, result = []) {
  for (const match of text.matchAll(pattern)) {
    const value = kind === 'protected' ? match[0].trim() : match[0]
    const index = value === match[0] ? match.index : match.index + match[0].indexOf(value)
    result.push({ kind, text: value, index })
  }
  return result
}

const instructions = /“[^“”]*”|‘[^‘’]*’|"[^"]*"|'[^']*'|「[^「」]*」|『[^『』]*』/gu
const listGap = /^(?:[\s,，、•·ㆍ*○◦□▪▶①-⑳㉮-㉻–—-]|\((?:\d+|[가나다라마바사아자차카타파하])\)|(?:\d+|[가나다라마바사아자차카타파하])[.)])*$/u
const negated = /지\s*(?:말|마(?=세요|십시오|라|요|[.!?\s]|$)|않|못)|(?:면|서는)\s*안\s*(?:되|돼)|안\s*(?:쓰|넣|적|옮기)|말고|아니라|아닌|금지|필요(?:가|는)?\s*없/u

function spaces(text) {
  return text.replace(/\s+/gu, ' ')
}

/** @param {string} given @returns {string[]} */
export function dictated(given) {
  if (typeof given !== 'string' || !given.includes('그대로')) return []
  const quotes = find(given, instructions, 'dictated')
  if (!quotes.length) return []
  const result = new Map()
  let cursor = 0
  let end = -1
  // Punctuation inside a quotation cannot end its enclosing instruction.
  for (const part of sentences(given, mask(given, quotes))) {
    const last = part.start + part.text.length
    const marker = part.masked.indexOf('그대로')
    const positive = marker >= 0 && !negated.test(part.masked.slice(marker + 3))
    if (marker >= 0) end = -1
    while (quotes[cursor]?.index < last) {
      const q = quotes[cursor++]
      if (positive || (end >= 0 && listGap.test(given.slice(end, q.index)))) {
        const value = q.text.slice(1, -1).trim()
        if (value && !result.has(spaces(value))) result.set(spaces(value), value)
        end = q.index + q.text.length
      } else {
        end = -1
      }
    }
    if (positive) end = last
  }
  return [...result.values()]
}

/** Return the literal document slices, including repeated spaces and tabs. */
export function dictatedSpans(text, words) {
  if (!words.length) return []
  const compact = spaces(text)
  const spans = fixedSpans(compact, words.map(spaces))
  if (compact === text || !spans.length) return spans
  // Both mask and String.indexOf use UTF-16 offsets.
  const offsets = []
  for (let i = 0; i < text.length; i++) {
    offsets.push(i)
    if (/\s/u.test(text[i])) while (/\s/u.test(text[i + 1])) i++
  }
  offsets.push(text.length)
  return spans.map(s => ({
    index: offsets[s.index], text: text.slice(offsets[s.index], offsets[s.index + s.text.length]),
  }))
}

function named(text, names) {
  const result = find(text, position, 'name')
  for (const name of new Set(names)) {
    if (typeof name !== 'string' || !name.trim()) continue
    let index = text.indexOf(name)
    while (index >= 0) {
      result.push({ kind: 'name', text: name, index })
      index = text.indexOf(name, index + name.length)
    }
  }
  return result
}

export function nameSpans(text, names = []) {
  return [...named(text, names), ...find(text, latin, 'name')]
}

export function modelNames(model) {
  if (!model) return []
  const foot = model.foot ?? {}
  return [
    model.institution?.name, ...model.head?.to ?? [], model.head?.via,
    ...(model.head?.to ?? []).map(s => s.split('(')[0].trim()),
    ...Object.values(foot).filter(v => typeof v === 'string'), ...foot.cooperators ?? [],
    model.info?.dept, model.info?.contact, ...model.attachments?.map(a => a.title) ?? [],
  ].filter(Boolean)
}

/** @returns {Fact[]} */
export function protectedSpans(text, names = []) {
  const ranges = [
    ...find(text, /^[ \t]*(?:제\s*\d+조(?:의\d+)?\s*\([^)]+\)|[①-⑳]\s+(?=.{0,4000}(?:하여야 한다|할 수 있다|아니한다))).*$/gmu, 'protected'),
    ...find(text, question, 'question'), ...find(text, quote, 'quote'),
    ...find(text, reference, 'citation'), ...named(text, names),
    ...find(text, /^(?:[ \t]*(?:관련\s*[:：]|붙임\s|수신(?:자)?\s|제\s*목\s*[:：]|별지\s*제|【|※\s*출처|출처\s*:).*)|^[ \t]*[^:\n]{1,24}[:：](?=\s)|(?:https?:\/\/|www\.)\S+|(?<![^\s@])[^\s@]+@[^\s@]+/gmu, 'protected'),
  ]
  // Ambiguous, unfinished quotes are left alone.
  const rest = mask(text, ranges)
  return ranges.concat(find(rest, /[“‘｢「『《〈«"'].*$/gmu, 'protected').map(span => ({
    ...span, text: text.slice(span.index, span.index + span.text.length),
  })))
}

/** Dates, telephone numbers, addresses and citations own their digits. */
export function extractFacts(text, names = [], compare = false) {
  const facts = []
  const questions = find(text, question, 'question')
  let rest = mask(text, questions)
  if (compare) {
    for (const fact of questions) facts.push(fact)
    for (const fact of find(rest, /[?？]/gu, 'question')) facts.push(fact)
    for (const fact of find(rest, quote, 'quote')) facts.push(fact)
    for (const fact of nameSpans(rest, names)) facts.push(fact)
  }
  for (const [kind, pattern] of [
    ['citation', reference], ['phone', phone], ['date', date], ['address', address], ['number', number],
  ]) {
    if (compare && kind === 'address') continue
    // Both evidence and edits require the same unambiguous Korean counter.
    if (kind === 'number') {
      const counts = measures(rest)
      for (const fact of counts) {
        // A parenthesised reading is part of the protected amount but never
        // a second amount that can be used in a sum.
        if (compare && fact.text.endsWith('원')) {
          const tail = rest.slice(fact.index + fact.text.length)
          fact.text += /^\s*\(금?[일이삼사오육칠팔구십백천만억조영공]+원\)/u.exec(tail)?.[0] ?? ''
        }
        facts.push(fact)
      }
      return find(mask(rest, counts), pattern, kind, facts)
    }
    const found = find(rest, pattern, kind)
    if (!compare && kind === 'date') {
      for (const fact of found) {
        if (/[시:]|[년월]$|\)$/u.test(fact.text)) continue
        fact.text += writtenWeekday.exec(rest.slice(fact.index + fact.text.length))?.[0] ?? ''
      }
    }
    if (compare && kind === 'date') {
      for (const fact of found) {
        const tail = rest.slice(fact.index + fact.text.length)
        const weekday = /^\s*(?:\([월화수목금토일](?:요일)?\)|[월화수목금토일]요일)/u.exec(tail)
        if (weekday) fact.text += weekday[0]
        // Look back over the adjacent gap, never rescan the whole prefix.
        let start = fact.index
        while (start > 0 && /\s/u.test(rest[start - 1])) start--
        if (start >= 3 && rest[start - 1] === '일' && rest[start - 2] === '요'
            && /[월화수목금토일]/u.test(rest[start - 3]) && (start === 3 || /\s/u.test(rest[start - 4]))) {
          fact.text = rest.slice(start - 3, fact.index) + fact.text
          fact.index = start - 3
        }
      }
    }
    for (const fact of found) facts.push(fact)
    rest = mask(rest, found)
  }
  return facts
}

function canonical(fact) {
  if (fact.normalized) return fact.normalized
  const value = fact.text.replace(/\s+/gu, '')
  if (fact.kind === 'date') {
    const clock = /^(오전|오후)?(\d{1,2})(?:시|:)(\d{1,2})?분?(?::(\d{2}))?$/u.exec(value)
    if (clock) {
      const [, period, hours, minutes = '00', seconds = '00'] = clock
      const hour = period ? +hours % 12 + (period === '오후' ? 12 : 0) : +hours
      return [hour, +minutes, +seconds].join(':')
    }
    return value.replace(weekdayEnd, '').replace(/[년월일./-]/gu, '.')
      .replace(/\.$/u, '').replace(/(^|[.:])0(?=\d)/gu, '$1')
  }
  if (fact.kind === 'phone') return value.replaceAll('-', '')
  if (fact.kind === 'number') return value.replace(/^금/u, '').replaceAll(',', '').replace(/\(.*$/u, '')
    .replace(/퍼센트포인트$/u, '%p').replace(/(?:퍼센트|％)$/u, '%')
  return value.replace(/[｢｣「」『』《》]/gu, '')
}

// Keep unit arithmetic exact even for decimal amounts.
function quantity(value) {
  const match = /^([+\-−]?)(\d{1,40})(?:\.(\d{1,10}))?(.*)$/u.exec(value)
  if (!match) return null
  const amount = BigInt(match[2] + (match[3] ?? '').padEnd(10, '0'))
  return { amount: /[-−]/u.test(match[1]) ? -amount : amount, unit: match[4] }
}

function supportedAmount(amounts, target) {
  if (!amounts) return false
  if (amounts.has(target)) return true
  for (const [n, count] of amounts) {
    for (const other of [target - n, n - target, n + target]) {
      if (amounts.has(other) && (other !== n || count > 1)) return true
    }
  }
  return false
}

function weekdayOf(text) {
  const match = weekdayEnd.exec(text)
  return match?.[1] ?? match?.[2] ?? ''
}

function recordDay(values, year, month, day, weekday) {
  // A yearless February can include the 29th without implying any weekday.
  const date = new Date(Date.UTC(year ?? 2000, month - 1, day))
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return false
  const actual = year ? '일월화수목금토'[date.getUTCDay()] : weekday
  if (weekday && weekday !== actual) return false
  const short = month + '.' + day
  for (const key of year ? [short, year + '.' + short] : [short]) {
    values.add('date:' + key)
    if (actual) values.add('date:' + key + actual)
  }
  return true
}

// Only the preceding calendar entry in this sentence can supply missing fields.
// Day-only entries are numbers elsewhere, so keep the general extractor intact.
function indexDates(given, facts, values) {
  const entries = facts.filter(f => f.kind === 'date' && !/[시:]/u.test(f.text)
    || f.kind === 'number' && /^\d{1,2}\s*일$/u.test(f.text))
  let year, month, day
  let end = 0
  for (const fact of entries.sort((a, b) => a.index - b.index)) {
    const gap = given.slice(end, fact.index)
    if (/[\r\n!?！？。]|[.](?!\d)|(?:다음|지난|이번)[ \t]*(?:달|주|해)|내달|내년/u.test(gap)) {
      year = month = day = undefined
    }
    end = fact.index + fact.text.length
    if (fact.kind === 'number') {
      if (!month) continue
      const tail = given.slice(end)
      if (/^(?:간|째|분|차|정)|^[ \t]*(?:뒤|후|전|이내|동안|이상|이하|만에)(?=$|[^\p{L}]|에|로|까지|부터|입니다)/u.test(tail)) continue
      const label = writtenWeekday.exec(tail)?.[0] ?? ''
      const range = /(?:부터|[~∼～–-])\s*$/u.test(gap)
      if (!range && !label && !/(?:[,，·ㆍ、/]|와|과|및|하고)\s*$/u.test(gap)) continue
      const number = parseInt(fact.text, 10)
      if (range && number < day) continue
      if (recordDay(values, year, month, number, weekdayOf(label))) day = number
      end += label.length
      continue
    }
    const fields = canonical(fact).split('.')
    if (fields[0].length === 4) year = Number(fields.shift())
    month = fields.length ? Number(fields[0]) : undefined
    day = fields.length > 1 ? Number(fields[1]) : undefined
    if (day !== undefined && !recordDay(values, year, month, day, weekdayOf(fact.text))) {
      year = month = day = undefined
      continue
    }
    if (year) values.add('date:' + year)
    if (year && month) values.add('date:' + year + '.' + month)
    if (!day && month) values.add('date:' + month)
  }
}

const ones = ['', '한', '두', '세', '네', '다섯', '여섯', '일곱', '여덟', '아홉']
const tens = ['', '열', '스물', '서른', '마흔', '쉰', '예순', '일흔', '여든', '아흔']

function nativeCount(text) {
  if (text === '스무') return 20
  const ten = tens.findIndex((word, i) => i && text.startsWith(word))
  const one = ones.indexOf(ten > 0 ? text.slice(tens[ten].length) : text)
  if (one < 0) return null
  return Math.max(ten, 0) * 10 + one || null
}

// A single measure can include several places, e.g. 2억 3,400만 원.
// Keep its original span for findings and never count the parts separately.
const single = '(?:' + ones.slice(1).join('|') + ')'
const decade = '(?:' + tens.slice(1).join('|') + ')'
const native = '(?:스무|' + decade + '(?:[ \\t]*' + single + ')?|' + single + ')'
const scaled = /[\d일이삼사오육칠팔구십백천만억조][\d,.일이삼사오육칠팔구십백천만억조 \t]{0,55}/u
const startMeasure = /(?<!\d,)(?:(?<![가-힣\d+−-])|(?<=[가-힣])(?=\d))(?:금[ \t]*)?/u
const measureUnit = /원|개월|개소|개교|개사|개국|개관|개팀|시간|명|곳|건|개|부|점|회|팀|대|차례|층|실|종|권|매|장|쪽|배|세|살/u
const unitEnd = /(?=$|[^가-힣]|[이가을를은는의과와에로씩도만당]|부터|까지|입니다|으로|짜리|중)/u
const counter = /[ \t]*/u.source + '(' + measureUnit.source + ')' + unitEnd.source
const measure = new RegExp(startMeasure.source + '(' + native + '|' + scaled.source + ')' + counter, 'gu')
const scale = { 십: 10n, 백: 100n, 천: 1000n, 만: 10000n, 억: 100000000n, 조: 1000000000000n }

function scaledNumber(raw) {
  if (!/[십백천만억조]/u.test(raw) || /\d[ \t]+\d/u.test(raw)) return null
  const text = raw.replace(/[ \t]/gu, '').replace(/(?<=\d),(?=\d{3}(?:,|[.십백천만억조]|$))/gu, '')
  const decimal = /^(\d+)\.(\d+)([십백천만억조])$/u.exec(text)
  if (decimal) {
    const scaled = BigInt(decimal[1] + decimal[2]) * scale[decimal[3]]
    const divisor = 10n ** BigInt(decimal[2].length)
    return scaled % divisor === 0n ? scaled / divisor : null
  }
  if (!/^[\d일이삼사오육칠팔구십백천만억조]+$/u.test(text)) return null
  let total = 0n
  let group = 0n
  let large = scale.조 + 1n
  let small = scale.만
  let digits = ''
  for (const ch of text) {
    const weight = scale[ch]
    if (!weight) {
      if (/[일이삼사오육칠팔구]/u.test(ch) && digits) return null
      digits += /\d/u.test(ch) ? ch : '영일이삼사오육칠팔구'.indexOf(ch)
    } else if (weight < scale.만) {
      if (weight >= small || digits.length > 1) return null
      group += BigInt(digits || 1) * weight
      small = weight
      digits = ''
    } else {
      if (weight >= large || (total && !digits && !group)) return null
      const implied = !digits && small === scale.만
      total += (implied ? 1n : group + BigInt(digits || 0)) * weight
      group = 0n
      large = weight
      small = scale.만
      digits = ''
    }
  }
  return total + group + BigInt(digits || 0)
}

function measures(text) {
  // Do not try every possible amount prefix in a list with no counter.
  if (!measureUnit.test(text)) return []
  const facts = []
  for (const m of text.matchAll(measure)) {
    const raw = m[1].trim()
    const unit = m[2]
    const digits = /^\d{1,6}$/u.test(raw)
    if (digits && unit !== '시간') continue
    // A short, unspaced string may be a noun rather than a count.
    if (/^[가-힣]$/u.test(raw) && m[0].endsWith(raw + unit) && !/^(?:명|개|곳|원|시간|개월)$/u.test(unit)) continue
    if (unit === '원' && /원[ \t]*\([ \t]*$/u.test(text.slice(Math.max(0, m.index - 32), m.index))) continue
    const count = digits ? BigInt(raw) : nativeCount(raw.replace(/[ \t]/gu, '')) ?? scaledNumber(raw)
    if (count === null) continue
    const fact = { kind: 'number', text: m[0], index: m.index, normalized: String(count) + unit }
    if (unit === '시간') {
      const tail = text.slice(m.index + m[0].length)
      const part = /^[ \t]*(?:(\d{1,2})[ \t]*분|반(?=$|[^가-힣]|에|동안|까지|씩|입니다))/u.exec(tail)
      const minutes = part ? Number(part[1] ?? 30) : 0
      if (minutes >= 60) continue
      fact.text += part?.[0] ?? ''
      fact.normalized = String(BigInt(count) * 60n + BigInt(minutes)) + '분'
    }
    facts.push(fact)
  }
  return facts
}

function requestNotation(text) {
  return text.replace(/[０-９：／．，％]/gu, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/(\d{4}년)[ \t]*(\d{1,2})\/(\d{1,2})(?![\d/])(?:일)?/gu, '$1 $2월 $3일')
    .replace(/(\d{1,2}월[ \t]*)((?:\d{1,2}[ \t]*[~∼～–,·ㆍ][ \t]*)+)(?=\d{1,2}일)/gu,
      (_, month, days) => month + days.replace(/\d+/gu, '$&일'))
    .replace(/(?<![가-힣])(?:정오|자정)(?=$|[^가-힣]|에|부터|까지|쯤|경|으로|를|을|은|는|입니다)/gu,
      raw => raw === '정오' ? '오후 12시' : '오전 12시')
    .replace(/(오전|오후)에[ \t]+/gu, '$1 ')
    .replace(/(?<![\d:])(\d{1,2})(?=[ \t]*[~∼～–][ \t]*\d{1,2}[ \t]*시(?!간))/gu, '$1시')
    .replace(/(?<![가-힣])((?:(?:오전|오후)[ \t]*)?)([가-힣]{1,4})[ \t]*시(?=$|[^가-힣]|에|부터|까지|반|쯤|경|입니다)/gu,
      (raw, period, word) => {
        const hour = nativeCount(word)
        return hour && hour <= 12 ? period + hour + '시' : raw
      })
    .replace(/(?<!\d)(\d{1,2})[ \t]*시[ \t]*([이삼사오]?십[일이삼사오육칠팔구]?)[ \t]*분/gu,
      (_, hour, minute) => hour + '시 ' + scaledNumber(minute) + '분')
    .replace(/(?<!\d)(\d{1,2})[ \t]*시(?!간)(?:[ \t]*(?:(\d{1,2})[ \t]*분|반(?=$|[^가-힣]|에|부터|까지|쯤|경|입니다)))?/gu,
      (raw, hour, minutes) => hour + '시' + (minutes ? minutes + '분' : raw.endsWith('반') ? '30분' : ''))
}

// A word attached to the clock can establish a half day. Invalid combinations
// supply no time at all, even when the digits alone would be a valid hour.
function namedHour(text, index, hour) {
  while (index && /[ \t]/u.test(text[index - 1])) index--
  const prefix = text.slice(Math.max(0, index - 5), index)
  const period = /(?<![\p{L}\p{N}])(새벽|아침|낮|저녁|밤)(?:에)?$/u.exec(prefix)?.[1]
  switch (period) {
    case '새벽': return hour >= 1 && hour <= 6 ? hour : null
    case '아침': return hour >= 5 && hour <= 11 ? hour : null
    case '낮': return hour === 12 ? 12 : hour >= 1 && hour <= 5 ? hour + 12 : null
    case '저녁': return hour >= 5 && hour <= 11 ? hour + 12 : null
    case '밤': return hour >= 7 && hour <= 11 ? hour + 12 : null
    default: return undefined
  }
}

// Resolve only adjacent endpoints. Index the resolved value once, never both
// readings of an unqualified hour. An explicit second period always wins.
function indexClocks(text, facts, values) {
  let previous
  for (const fact of facts) {
    if (fact.kind !== 'date' || !/[시:]/u.test(fact.text)) continue
    const [hour, minute, second] = canonical(fact).split(':').map(Number)
    const explicit = /^(?:오전|오후)/u.test(fact.text)
    const named = explicit ? undefined : namedHour(text, fact.index, hour)
    if (named === null) {
      previous = null
      continue
    }
    const marked = explicit || named !== undefined
    let resolved = named ?? hour
    if (previous && !marked && hour > 0 && hour <= 12 &&
        /^[ \t]*(?:부터|[~∼～–-])[ \t]*$/u.test(text.slice(previous.end, fact.index))) {
      resolved = hour % 12 + (previous.hour >= 12 ? 12 : 0)
      if (resolved * 3600 + minute * 60 + second < previous.seconds) resolved = (resolved + 12) % 24
    }
    values.add('date:' + [resolved, minute, second].join(':'))
    previous = marked ? {
      hour: resolved, seconds: resolved * 3600 + minute * 60 + second, end: fact.index + fact.text.length,
    } : null
  }
}

/** Build the evidence index once per document, never store the request. */
export function evidence(given) {
  const values = new Set()
  const units = new Map()
  const source = requestNotation(given)
  const facts = extractFacts(source)
  indexDates(source, facts, values)
  indexClocks(source, facts, values)
  let previous
  let repeated
  for (const fact of facts) {
    if (fact.kind === 'date') continue
    const key = canonical(fact)
    // Sums and differences need at most two occurrences of the same value.
    if (fact.kind === 'number' && key === repeated) continue
    values.add(fact.kind + ':' + key)
    if (fact.kind !== 'number') continue
    repeated = previous === key ? key : undefined
    previous = key
    const q = quantity(key)
    if (!q) continue
    if (!units.has(q.unit)) units.set(q.unit, new Map())
    const amounts = units.get(q.unit)
    amounts.set(q.amount, (amounts.get(q.amount) ?? 0) + 1)
  }
  const compact = given.replace(/[\s,「」『』《》]/gu, '')
  return function supported(fact) {
    const key = canonical(fact)
    if (fact.kind === 'date') return values.has('date:' + key + weekdayOf(fact.text))
    if (values.has(fact.kind + ':' + key)) return true
    if (fact.kind === 'address' || fact.kind === 'citation') {
      if (/\d/u.test(key)) return false
      return compact.includes(key)
    }
    if (fact.kind !== 'number') return false
    const q = quantity(key)
    if (!q) return true
    if (!q.unit) return [...units.values()].some(values => supportedAmount(values, q.amount))
    return supportedAmount(units.get(q.unit), q.amount) || supportedAmount(units.get(''), q.amount)
  }
}

// The past tense ends in the double consonant ㅆ, even after contraction.
function past(tail) {
  const syllable = /([가-힣])(?:습니다|다|음)$/u.exec(tail)?.[1]
  return syllable && !['있', '겠'].includes(syllable) && (syllable.charCodeAt(0) - 0xac00) % 28 === 20
}

// Inspect only the final predicate. The same endings in a modifier do not bind.
function predicate(sentence) {
  const tail = sentence.replace(/(?<![.!?。！？])[.!?。！？]+$/u, '').trimEnd()
    .replace(/([다라])고\s*(?:할|볼)\s*수\s*있(?:습니다|다|음)$/u, '$1')
  let kind = 'plain'
  if (/(?:십시오|시오|세요|주실\s*것|(?:바랍|바란|요청(?:드립|합|한)|부탁(?:드립|합|한))(?:니다|다)|바람|요청함)$/u.test(tail)) kind = 'request'
  else if (/(?:야\s*(?:합|한|함|됩|된|됨)(?:니다|다)?|(?:의무|필수)(?:입니다|이다|임)?|의무가\s*있(?:습니다|다)|[할될]\s*것)$/u.test(tail)) kind = 'duty'
  else if (/(?:수\s*(?:있|없)(?:습니다|다|음)|가능(?:함|합니다|하다)?|불가(?:합니다|함|하다)?|[아어여해셔]도\s*(?:좋습니다|좋다|된다|됩니다))$/u.test(tail)) kind = 'permission'
  else if (/(?:예정|계획|방침)(?:입니다|이다|임)$|고자\s*(?:합니다|한다|함)$/u.test(tail)) kind = 'plan'
  else if (past(tail) || /완료(?:됨|함)?$/u.test(tail)) kind = 'done'
  const main = tail.replace(/(?:[야도]\s*(?:합니다|한다|됩니다|된다|좋습니다|좋다|함)|(?:예정|계획|방침)입니다|(?:주시기\s*)?바랍니다)$/u, '').trimEnd()
  // Take the last word and its adjacent gap once, including long runs of spaces.
  let word = main.length
  while (word && /[가-힣]/u.test(main[word - 1])) word--
  let gap = word
  while (gap && /\s/u.test(main[gap - 1])) gap--
  const last = main.slice(word)
  const negative = /지(?:않|못|말|마십|마세)|없|아니|아닙|아님|불가/u.test(last)
    || (gap < word && (/(?:^|\s)(?:안|못)$/u.test(main.slice(0, gap))
      || (main[gap - 1] === '지' && /^(?:않|못|말|마십|마세)/u.test(last))))
  return (negative ? '-' : '') + kind
}

function clauses(text) {
  // Without any sentence delimiter there is nothing to disambiguate or mask.
  if (!/[\n!?！。.]/u.test(text)) {
    const sentence = text.trim()
    return sentence ? [{ text: sentence, kind: predicate(sentence) }] : []
  }
  const hidden = [...find(text, quote, 'quote'), ...find(text, question, 'question'), ...find(text, date, 'date')]
  return sentences(text, mask(text, hidden)).map(({ text }) => ({ text, kind: predicate(text) }))
}

function bindings(before, after) {
  const left = clauses(before)
  const right = clauses(after)
  if (left.length === right.length) return [left.map(p => p.kind), right.map(p => p.kind)]
  // Splitting a sentence without introducing a binding ending is permitted.
  if (left.length < right.length) {
    const kinds = parts => parts.map(p => p.kind).filter(kind => kind !== 'plain')
    return [kinds(left), kinds(right)]
  }
  const retained = []
  let i = 0
  for (const [j, target] of right.entries()) {
    const last = left.length - (right.length - j)
    const candidates = left.slice(i, last + 1)
    const end = target.text.split(/\s/u).at(-1)
    const chosen = candidates.find(s => s.text === target.text) ?? candidates.find(s => s.text.endsWith(end))
    while (chosen && left[i] !== chosen) i++
    if (left[i]) retained.push(left[i++])
  }
  const keep = new Set(retained)
  const original = left.filter(s => keep.has(s) || /^-?(?:request|duty)$/u.test(s.kind))
  return [original.map(s => s.kind), right.map(s => s.kind)]
}

function groups(text, names) {
  const result = new Map()
  for (const fact of extractFacts(text, names, true).sort((a, b) => a.index - b.index)) {
    const kind = fact.kind === 'phone' ? 'number' : fact.kind
    if (!result.has(kind)) result.set(kind, [])
    result.get(kind).push(kind === 'number' && fact.text.length > 1 ? fact.text.replace(/\s+/gu, '') : fact.text)
  }
  return result
}

/** @returns {{same:boolean, differences:Array<{kind:string, before:string[], after:string[]}>}} */
export function compareFacts(before, after, { names = [] } = {}) {
  if (before === after) return { same: true, differences: [] }
  const a = groups(before, names)
  const b = groups(after, names)
  const [original, target] = bindings(before, after)
  a.set('binding', original)
  b.set('binding', target)
  const differences = []
  for (const kind of ['question', 'quote', 'citation', 'date', 'name', 'number', 'binding']) {
    const left = a.get(kind) ?? []
    const right = b.get(kind) ?? []
    if (left.length !== right.length || left.some((v, i) => v !== right[i])) {
      differences.push({ kind, before: left, after: right })
    }
  }
  return { same: !differences.length, differences }
}
