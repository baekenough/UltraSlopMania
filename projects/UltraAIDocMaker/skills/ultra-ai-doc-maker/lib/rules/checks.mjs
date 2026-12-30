import { checkPrivacy } from './privacy.mjs'

/** @typedef {{text:string, where:object, kind:string, at?:string}} Passage */
/** @typedef {{model?:object, map?:object, content?:Array<object>, texts:Passage[], lines:Passage[]}} Document */

function entry(ids, params, run) {
  return Object.freeze({ ids, params, run })
}

function problem(part, message, text = part.text, suggest = null) {
  return { where: part.where, text, message, suggest }
}

function field(path, message, text = '') {
  return problem({ where: { field: path }, text }, message)
}

function scan(doc, fn) {
  return doc.texts.flatMap(part => fn(part) ?? [])
}

function matches(part, pattern, message, test = () => true) {
  const issues = []
  for (const match of part.text.matchAll(pattern)) {
    if (test(match)) issues.push(problem(part, message, match[0]))
  }
  return issues
}

function patternCheck(pattern, message) {
  return doc => scan(doc, p => matches(p, pattern, message))
}

function metadata({ model, reading }) {
  const meta = reading ? reading.properties : model?.meta
  const issues = []
  if (!meta?.summary?.trim()) issues.push(field('meta.summary', '문서요지가 없습니다. 요점을 적으십시오.'))
  if (!meta?.keywords?.some(s => s.trim())) issues.push(field('meta.keywords', '키워드가 없습니다. 핵심 낱말을 적으십시오.'))
  return issues
}

function attachmentFormat(doc, { extensions = ['hwp'] }) {
  const issues = []
  for (const part of doc.texts) {
    if (part.kind !== 'attachment' && !/(?:붙임|별첨|첨부)/u.test(part.text)) continue
    issues.push(...matches(part, /\.[a-z0-9]{2,5}(?![a-z0-9])/giu,
      '붙임 파일의 형식을 확인하고 개방형 문서로 제공하십시오.',
      m => extensions.includes(m[0].slice(1).toLowerCase())))
  }
  return issues
}

function simpleTable(doc) {
  const issues = scan(doc, p => matches(p, /[\uE000-\uF8FF]/gu, '전용 문자를 일반 유니코드 문자로 바꾸십시오.'))
  if (doc.model?.form) return issues
  for (const part of doc.lines) {
    if (part.layoutTable) continue
    const cells = part.table?.cells ?? []
    if (cells.some(c => c.cs > 1 || c.rs > 1 || c.content.some(x => x.kind === 'table'))) {
      issues.push(problem(part, '병합한 칸이나 칸 안의 표가 있습니다. 표를 단순하게 나누십시오.'))
    }
  }
  return issues
}

function hangul(doc) {
  return scan(doc, part => {
    if (['address', 'email', 'site', 'attachment'].includes(part.kind)) return []
    return matches(part, /(?<![(A-Za-z])(?:[A-Za-z]{2,}|[\p{Script=Han}]+)\([가-힣 ]+\)|(?<![(\p{Script=Han}])[\p{Script=Han}]{2,}(?![\p{Script=Han})])/gu,
      '한글을 먼저 쓰고 필요한 원어는 괄호에 넣으십시오.')
  })
}

function terms(doc, { words = [] }) {
  return scan(doc, p => words.filter(word => word && p.text.includes(word))
    .map(word => problem(p, '낯선 말이나 표기를 쉬운 우리말로 고치십시오.', word)))
}

// A group of numeric syllables is not necessarily a number. Require a magnitude
// and an independent measure word, never the first syllable of a place name.
const quantityWord = /(?<![가-힣(\d])(?:[일이삼사오육칠팔구]?[십백천만억][영일이삼사오육칠팔구십백천만억]{0,15}|[一二三四五六七八九十百千萬零]+|[０-９]+)(?=\s*(?:년|월|일|명|개소|개|건|원|회|부|분|쪽)(?:[이가을를의은는과와에로]|부터|까지|입니다|중|[,\s.)]|$))/gu

function arabic(doc) {
  return scan(doc, p => {
    if (/^\s*(?:\(예\)|예시?[:：]|보기[:：]).*(?:→|⇒)/u.test(p.text)) return []
    return matches(p, quantityWord, '수량을 아라비아 숫자로 쓰십시오.', m => {
      const tail = p.text.slice(m.index + m[0].length)
      if (/^\s*회의/u.test(tail)) return false
      if (/^[십백천만억]+$/u.test(m[0])) {
        // Place-value units can stand alone in a currency heading or follow digits.
        if (/^\s*원/u.test(tail) || /\d\s*$/u.test(p.text.slice(0, m.index))) return false
      }
      return true
    })
  })
}

const dateNotation = patternCheck(/(?<!\d)(?:\d{4}\s*[-/]\s*\d{1,2}\s*[-/]\s*\d{1,2}|\d{4}년\s*\d{1,2}월\s*\d{1,2}일)(?!\d)/gu,
  '연월일 뒤에 온점을 찍으십시오.')

const dotted = /(?<![\d.])(\d{4})\.(\s*)(\d{1,2})\.(\s*)(\d{1,2})(?!\d)(\.?)(?:(\s*)\(([일월화수목금토])(?:요일)?\))?/gu

function dateFormat(doc) {
  return scan(doc, p => matches(p, dotted, '온점 뒤를 한 칸 띄우고 월·일 앞의 0을 빼십시오.',
    m => {
      if (/(?:지법|고법|행법|법원|헌재)\s*$/u.test(p.text.slice(0, m.index))
          && /^\s*,?\s*(?:선고\s*)?\d{2,4}[가-힣]{1,4}\d+/u.test(p.text.slice(m.index + m[0].length))) return false
      return m[2] !== ' ' || m[4] !== ' ' || /^0/u.test(m[3]) || /^0/u.test(m[5])
    }))
}

function dateEnd(doc) {
  return scan(doc, p => matches(p, dotted, '날짜 끝에 온점을 찍고 요일을 확인해 괄호로 붙이십시오.', m => {
    const day = new Date(Date.UTC(+m[1], +m[3] - 1, +m[5]))
    return !m[6] || Boolean(m[7]) || day.getUTCMonth() + 1 !== +m[3] || day.getUTCDate() !== +m[5]
      || Boolean(m[8] && m[8] !== '일월화수목금토'[day.getUTCDay()])
  }))
}

function ratio(part, match) {
  const prefix = part.text.slice(Math.max(0, match.index - 24), match.index)
  return /(?:경쟁률|성비|비율|배율|비례|혼합비|구성비|축척|비중|점수|스코어|종횡비|화면비|비교)[^,.\n]{0,14}$/u.test(prefix)
}

function correction(issue, text) {
  if (!text || text === issue.text) return issue
  return { ...issue, suggest: text, message: issue.message + ' ‘' + text + '’으로 적으십시오.' }
}

function clockSuggestion(value) {
  const match = /^(오전|오후)?\s*(\d{1,2})\s*(?:시|:)\s*(\d{1,2})?분?$/u.exec(value)
  if (!match) return null
  const [, period, hours, minutes = '00'] = match
  if (period && (+hours > 12 || +hours === 0)) return null
  const hour = period ? +hours % 12 + (period === '오후' ? 12 : 0) : +hours
  if (hour > 24 || +minutes > 59 || (hour === 24 && +minutes)) return null
  return String(hour).padStart(2, '0') + ':' + minutes.padStart(2, '0')
}

function timeNotation(doc) {
  const message = '시각을 24시간제로 쓰고 시와 분 사이에 쌍점을 붙이십시오.'
  return scan(doc, part => {
    const prose = matches(part, /(?<![\d제])(?:(?:오전|오후)\s*)?\d{1,2}\s*시(?:\s*\d{1,2}\s*분)?(?=\s|[,.~()에부까정이]|$)/gu, message)
    const clock = matches(part, /(?<![\d:])((?:오전|오후)\s*)?(\d{1,2})(\s*:\s*)(\d{1,2})(?![\d:])/gu, message, m => {
      if (ratio(part, m) || (m[2].length === 1 && m[4].length === 1 && !m[1])) return false
      return Boolean(m[1]) || m[3] !== ':' || +m[4] >= 60 || +m[2] > 24 || (+m[2] === 24 && +m[4] !== 0)
    })
    return prose.concat(clock).map(issue => correction(issue, clockSuggestion(issue.text)))
  })
}

function timeFormat(doc) {
  return scan(doc, p => matches(p, /(?<![\d:])(?:\d:\d{2}|\d{2}:\d)(?![\d:])/gu,
    '시와 분을 각각 두 자리로 쓰십시오.', m => !ratio(p, m)))
}

function koreanAmount(digits) {
  const units = ['', '십', '백', '천']
  const groups = ['', '만', '억', '조', '경']
  if (digits.length > groups.length * 4) return null
  let amount = ''
  let nonzero = false
  for (let i = 0; i < digits.length; i++) {
    const exponent = digits.length - i - 1
    if (+digits[i]) {
      amount += '영일이삼사오육칠팔구'[+digits[i]] + units[exponent % 4]
      nonzero = true
    }
    if (exponent % 4 === 0 && nonzero) {
      amount += groups[exponent / 4]
      nonzero = false
    }
  }
  return amount || '영'
}

// Keep the context tests aligned with core/normalise.mjs. Only its document
// normaliser is public, and it emits fallback advice for unknown institutions.
function estimated(text) {
  return /예상|예정|추정|한도|상한|하한|최대|최소|최고|최저|[~～∼]/u.test(text)
}

function paymentLabel(text) {
  return !estimated(text) && /(?:지급|계약)[ \t]*(?:금액|대금|금|액)(?:은|는)?[ \t]*[:：]?$/u.test(text)
}

function fixedPayment(before, after, labelled) {
  if (/[십백천만억조경.]$|(?:^|\s)약$/u.test(before) || estimated(before) || estimated(after)) return false
  if (/^(?:-|부터|까지|에서|이내|미만|이상|이하|초과|상당|가량|정도|안팎)/u.test(after)) return false
  const label = before.replace(/금$/u, '').trimEnd()
  return paymentLabel(before) || paymentLabel(label) || (!label && labelled)
    || /^(?:을|를)[ \t]*지급(?:한다|합니다|함|하기로)/u.test(after)
    || /^으로[ \t]*계약(?:을)?[ \t]*체결(?:한다|합니다|함)/u.test(after)
}

// Without a model, identify the value cells from the actual row/column labels.
function paymentCells(content, path = 'content', labelled = new Set()) {
  for (const [i, node] of content.entries()) {
    if (node.kind !== 'table') continue
    const columns = new Set()
    const rows = new Set()
    for (const cell of node.cells) {
      if (cell.r && cell.c) continue
      const label = cell.content.map(p => p.text).join(' ').trim()
      if (!paymentLabel(label)) continue
      if (!cell.r) columns.add(cell.c)
      if (!cell.c && node.cols === 2) rows.add(cell.r)
    }
    for (const [j, cell] of node.cells.entries()) {
      const key = path + '.' + i + '.cells.' + j + '.content'
      if ((cell.r && columns.has(cell.c)) || (cell.c === 1 && rows.has(cell.r))) labelled.add(key)
      paymentCells(cell.content, key, labelled)
    }
  }
  return labelled
}

function paymentCell(model, part, cells) {
  const path = part.where.path ?? ''
  if (!model) return cells.has(path.replace(/\.\d+$/u, ''))
  if (part.kind !== 'cell') return false
  const [, i, , r, c] = path.split('.')
  const table = model.body[i]
  const row = table?.rows?.[r]
  return paymentLabel(table?.head?.[c]?.trim() ?? '')
    || (c === '1' && row?.length === 2 && paymentLabel(row[0].trim()))
}

function paymentProblem(part, text, digits, expected, space) {
  const issue = problem(part, '금액의 숫자와 괄호 속 한글 금액, ‘금’ 뒤 띄어쓰기를 확인하십시오.', text)
  if (!expected) return issue
  const amount = digits.replace(/\B(?=(\d{3})+(?!\d))/gu, ',')
  return correction(issue, (space ? '금 ' : '금') + amount + '원(금' + expected + '원)')
}

function money(doc, { space = false }) {
  const type = doc.model?.type ?? doc.type
  const kind = doc.model?.institution?.kind ?? doc.kind
  const formal = ['letter', 'internal', 'announcement'].includes(type)
  const cells = formal && !doc.model ? paymentCells(doc.content ?? []) : new Set()
  const amounts = new Map()
  const won = /(?<!\d)(?<!\d[,.])(?:(?<![가-힣])금([ \t]*))?(\d+(?:,\d+)*)[ \t]*원(?:[ \t]*\([ \t]*([가-힣][가-힣 \t]*)원[ \t]*\))?/gu
  for (const part of doc.texts) {
    if (!part.text.includes('원')) continue
    const body = ['para', 'item', 'note', 'cell'].includes(part.kind) && (!part.region || part.region === 'body')
    const labelled = formal && paymentCell(doc.model, part, cells)
    const text = part.text.replace(/(?:https?|ftp):\/\/\S+|mailto:\S+|[A-Za-z]:\\\S+/giu, '\n')
    for (const match of text.matchAll(won)) {
      // The gap between a scale and the remaining won can exceed the
      // context window, especially when the source is an imported table.
      let start = match.index
      while (start && /[ \t]/u.test(text[start - 1])) start--
      const prefix = text.slice(Math.max(0, start - 2), start)
      if (/(?:^|[^가-힣]|[일이삼사오육칠팔구십백천만억조경])[십백천만억조경]$/u.test(prefix)) continue
      const before = text.slice(Math.max(0, match.index - 64), match.index).split(/[,。\n]/u).at(-1).trimEnd()
      const digits = match[2].replaceAll(',', '').replace(/^0+(?=\d)/u, '')
      const expected = koreanAmount(digits)
      const reading = match[3]?.replace(/[ \t]/gu, '').replace(/^금/u, '')
      const spacing = !kind || match[1] === undefined || match[1] === (space ? ' ' : '')
      const entry = amounts.get(digits) ?? {}
      amounts.set(digits, entry)
      if (spacing && reading && (!expected || expected === reading || expected.replace(/일(?=[십백천])/gu, '') === reading)) {
        entry.paired = true
        continue
      }
      const end = match.index + match[0].length
      const after = text.slice(end, end + 64).split(/[,.。\n]/u, 1)[0].trimStart()
      if (type === 'form' || (formal && body && fixedPayment(before, after, labelled))) {
        const issue = paymentProblem(part, match[0], digits, expected, space)
        if (reading) entry.conflict ??= issue
        else entry.required ??= issue
      } else {
        entry.advice ??= { ...problem(part, '지급하거나 계약하는 금액이면 한글을 함께 적을 수 있습니다', match[0]), group: 'help' }
      }
    }
  }
  const issues = []
  for (const entry of amounts.values()) {
    // A valid reading covers repetitions, but cannot cure an explicit mismatch.
    const issue = entry.conflict ?? (entry.paired ? null : entry.required ?? entry.advice)
    if (issue) issues.push(issue)
  }
  return issues
}

function punctuation(doc) {
  return scan(doc, p => matches(p, /[가-힣A-Za-z)]\s+:(?!\/\/)|[가-힣A-Za-z)]:(?![\s/]|$)|(?<!\s)\s+~\s*|~\s+|(?<=\d\.)\s*[-–]\s*(?=\d{1,4}\.)/gu,
    '쌍점 뒤만 한 칸 띄우고 기간은 물결표를 붙여 쓰십시오.', m => {
      if (!m[0].includes(':')) return true
      if (ratio(p, m)) return false
      return !/^(?:남\s*:\s*여|여\s*:\s*남|갑\s*:\s*을|[A-Z]\s*:\s*[A-Z])/u.test(p.text.slice(m.index))
    }))
}

function paper(doc, { width = 210, height = 297, tolerance = 0.5 } = {}) {
  const issues = []
  for (const [i, page] of (doc.reading?.layout?.pages ?? []).entries()) {
    if (Math.abs(page.width - width) <= tolerance && Math.abs(page.height - height) <= tolerance) continue
    issues.push(field('layout.pages.' + i, '용지 크기를 가로 ' + width + 'mm, 세로 ' + height + 'mm로 확인하십시오.'))
  }
  return issues
}

function margins(doc, { margins = {}, tolerance = 0.5, largePrint = false }) {
  if (largePrint) {
    const identified = doc.map?.largePrint === true || doc.model?.form?.largePrint === true
      || [doc.map?.title, doc.map?.name, doc.model?.title].some(title => /큰\s*글자\s*(?:서식|양식|용)/u.test(title))
    if (!identified) return []
  }
  const labels = { top: '위', bottom: '아래', left: '왼쪽', right: '오른쪽', header: '머리말', footer: '꼬리말' }
  const issues = []
  for (const [i, page] of (doc.reading?.layout?.pages ?? []).entries()) {
    for (const [key, mm] of Object.entries(margins)) {
      const actual = page.margins?.[key]
      if (!Number.isFinite(actual) || !labels[key] || Math.abs(actual - mm) <= tolerance) continue
      issues.push(field('layout.pages.' + i + '.margins.' + key, labels[key] + ' 여백을 ' + mm + 'mm로 확인하십시오.'))
    }
  }
  return issues
}

function courtText(doc, params) {
  return [hangul, arabic, dateNotation, timeNotation].flatMap(check => check(doc)).concat(paper(doc, params))
}

const markers = [/^\d+\./u, /^[가-힣]\./u, /^\d+\)/u, /^[가-힣]\)/u, /^\(\d+\)/u, /^\([가-힣]\)/u, /^[①-⑳]/u, /^[㉮-㉻]/u]
const roman = /^[Ⅰ-Ⅻ]\./u

function itemParts(doc) {
  const results = []
  for (const p of doc.lines) {
    if (p.kind === 'table' || p.where?.region === 'footer') continue
    if (attachmentLabel(p.text)) break
    const line = p.text.trimStart()
    if (/^\d{3,}\.|^\d+\.\d|^\d{1,2}\.\s*\d{1,2}\.|^[가-힣]\.$/u.test(line)) continue
    const level = markers.findIndex(re => re.test(line)) + 1
    const symbol = line.match(level ? markers[level - 1] : /^[Ⅰ-Ⅻ]\.|^[□○ㆍ-](?=\s)/u)?.[0]
    if (!symbol) continue
    const rest = line.slice(symbol.length)
    results.push({ p, symbol, level, indent: p.text.length - line.length, rest })
  }
  return results
}

function itemOrder(doc, { report = false }) {
  const message = '항목 기호의 단계가 맞지 않습니다. 앞 항목에 이어 순서대로 쓰십시오.'
  const issues = []
  let prior = 0
  if (!doc.content && doc.model) {
    for (const b of doc.model.body ?? []) {
      if (b.t !== 'item') continue
      if (b.level > prior + 1 || b.level < 1 || b.level > (report ? 5 : 8)) {
        issues.push(problem({ where: { block: b.id }, text: b.text }, message))
      }
      prior = b.level
    }
  }
  for (const item of itemParts(doc)) {
    let level = item.level
    const isRoman = roman.test(item.symbol)
    if (!level && !isRoman && !report) continue
    if (isRoman && doc.model?.type === 'report' && !report) continue
    if (report && level) level++
    if (report && isRoman) level = 1
    if (!level || level > prior + 1 || (report && level > 5)) issues.push(problem(item.p, message, item.symbol))
    prior = level
  }
  return issues
}

function hangulOrder(doc) {
  const issues = []
  let expected = ''
  for (const { p, symbol, level } of itemParts(doc)) {
    if (level === 1) expected = ''
    if (level !== 2) continue
    if (expected && symbol !== expected) issues.push(problem(p, '하. 다음은 거., 너. 순서로 쓰십시오.', symbol))
    expected = symbol === '하.' ? '거.' : symbol === '거.' ? '너.' : ''
  }
  return issues
}

function indent(doc, { spaces = 2 }) {
  return itemParts(doc).filter(({ p, level, rest, indent }) => {
    if (!level) return false
    // Paragraph settings are missing from Reading. The writer uses tab stops
    // and paragraph indentation, so zero leading characters do not prove a fault.
    const formatted = p.generated || rest.startsWith('\t') || doc.reading?.layout?.pages?.length
    if (!indent && level > 1 && formatted) return false
    const prefix = p.text.slice(0, indent).replaceAll('\t', ' '.repeat(spaces))
    return prefix.length !== (level - 1) * spaces
  })
    .map(item => problem(item.p, '첫 항목은 왼쪽에 맞추고 단계마다 두 칸씩 들여쓰십시오.'))
}

function continuation(doc) {
  let mode
  const issues = []
  for (const { p, indent, symbol, rest } of itemParts(doc)) {
    for (const line of rest.split('\n').slice(1).filter(s => s.trim())) {
      const offset = line.length - line.trimStart().length
      const next = offset === 0 ? 'left' : offset === indent + symbol.length + 1 ? 'text' : null
      if (!next || (mode && next !== mode)) issues.push(problem(p, '이어진 줄의 시작을 본문 첫 글자나 왼쪽에 통일하십시오.', line))
      mode = next
    }
  }
  return issues
}

function itemSpace(doc) {
  const issues = []
  const groups = new Map()
  for (const { p, symbol, level, rest } of itemParts(doc)) {
    // The reader exposes a tab as one separator, without the rendered tab stop.
    if (!/^[ \t]\S/u.test(rest)) issues.push(problem(p, '항목 기호 뒤에 공백이나 탭을 하나만 넣으십시오.'))
    if (!level) continue
    for (const key of groups.keys()) {
      if (key > level) groups.delete(key)
    }
    const single = groups.get(level)
    if (single) {
      single.cancelled = true
    } else {
      const issue = problem(p, '같은 단계의 항목이 하나뿐입니다. 기호를 빼십시오.', symbol)
      issues.push(issue)
      groups.set(level, issue)
    }
  }
  return issues.filter(issue => !issue.cancelled)
}

function letterLines(doc) {
  return doc.lines.flatMap(p => p.fields ?? [p])
}

function printedRecipient(doc) {
  if (!doc.content) return null
  const row = letterLines(doc).find(p => /^\s*수\s*신(?!자)/u.test(p.text))
  return row?.text.replace(/^\s*수\s*신\s*[:：]?\s*/u, '').trim() ?? null
}

function header(doc) {
  const issues = []
  if (doc.model) {
    const { institution, type, head } = doc.model
    if (!institution?.name?.trim()) issues.push(field('institution.name', '두문에 기관명을 넣으십시오.'))
    if (type !== 'internal' && (!head?.to?.some(t => t.trim()) || printedRecipient(doc) === '')) {
      issues.push(field('head.to', '두문에 수신자를 넣으십시오.'))
    }
  } else if (!letterLines(doc).some(p => /^\s*수\s*신/u.test(p.text))) {
    issues.push(field('head.to', '수신란이 보이지 않습니다. 두문을 확인하십시오.'))
  }
  return issues
}

function body(doc) {
  const issues = []
  if (doc.model) {
    if (!doc.model.title?.trim()) issues.push(field('title', '문서 제목을 넣으십시오.'))
    if (!doc.model.body?.some(b => b.text?.trim() || b.rows?.length)) issues.push(field('body', '본문 내용을 넣으십시오.'))
  } else if (!letterLines(doc).some(p => /^\s*제\s*목\s*[:：]?\s*\S/u.test(p.text))) {
    issues.push(field('title', '제목이 보이지 않습니다. 본문을 확인하십시오.'))
  }
  return issues
}

function recipients(doc) {
  if (doc.model) return doc.model.head?.to ?? []
  return letterLines(doc).filter(p => /^\s*수\s*신(?!자)/u.test(p.text)).map(p => p.text.replace(/^\s*수\s*신\s*[:：]?\s*/u, ''))
}

function internal(doc) {
  const printed = printedRecipient(doc)
  const to = printed === null ? recipients(doc) : [printed]
  if (to.length === 1 && to[0].trim() === '내부결재') return []
  return [field('head.to', '내부결재문서의 수신란에는 ‘내부결재’를 쓰십시오.')]
}

function assistant(doc) {
  const printed = printedRecipient(doc)
  const values = printed && printed !== '수신자 참조' ? [printed] : recipients(doc)
  // A direct internal addressee can itself be the responsible department.
  const head = /(?:시장|군수|구청장|도지사|교육감|교육장|장관|청장|위원장|의장|원장|이사장|총장|총리|대통령)(?:\s*\(\s*\)|\s+[가-힣]+장)?$/u
  return values.filter(t => head.test(t.trim()))
    .map(t => field('head.to', '수신자 뒤 괄호에 처리할 부서의 장을 적으십시오.', t))
}

function multiple(doc) {
  // A list in the recipient line is valid. Only a cross-reference needs a list below.
  const headerValue = printedRecipient(doc)
  if (!headerValue || !/^수신자\s*참조$/u.test(headerValue)) return []
  const lines = letterLines(doc)
  const i = lines.findIndex(p => /^\s*수\s*신\s*[:：]?\s*수신자\s*참조/u.test(p.text))
  const rest = lines.slice(i + 1)
  const at = rest.findIndex(p => /^\s*수\s*신\s*자(?:\s+|\s*[:：]\s*)(?!참조\s*$)[^:：\s]/u.test(p.text))
  if (at >= 0) return []
  return [field('head.to', '‘수신자 참조’에 해당하는 수신자 명단을 발신 명의 아래에 적으십시오.')]
}

function civilReply(doc, { civil = false }) {
  const reply = civil || /민원.*(?:회신|답변)/u.test(doc.model?.title ?? '')
  return recipients(doc).filter(t => {
    if (!reply && !/\((?:\d{5}|[^()]*[로길]\s*\d)/u.test(t)) return false
    return !/^[^(]+\(\s*\d{5}\s+[^)]*[로길]\s*\d+[^)]*\)/u.test(t)
  }).map(t => field('head.to', '성명 뒤 괄호에 우편번호와 도로명주소를 적으십시오.', t))
}

function via(doc) {
  const value = doc.model?.head?.via ?? doc.lines.find(p => /^\s*\(경유\)/u.test(p.text))?.text.replace(/^\s*\(경유\)/u, '')
  if (!value?.trim() || /^이 문서의 (?:제1차 )?경유기관의 장은 .+최종 수신기관의 장은 .+입니다\.$/u.test(value.trim())) return []
  return [field('head.via', '경유기관이 없으면 비우고 있으면 경유기관과 최종 수신기관의 장을 문장으로 적으십시오.', value)]
}

function related(doc) {
  return scan(doc, part => {
    if (!/^(?:\s*\d+\.\s*)?관련(?:\s*문서)?\s*[:：]/u.test(part.text)) return []
    if (/[가-힣]{2,}-\d+\s*\(\d{4}\.\s*\d{1,2}\.\s*\d{1,2}\.\s*,?\s*[^)\s]+[^)]*\)/u.test(part.text)) return []
    return [problem(part, '관련 문서의 기관과 등록번호 뒤 괄호에 생산일과 제목을 적으십시오.')]
  })
}

function attachmentLabel(text) {
  const value = text.trim().replace(/\s+끝\.$/u, '')
  if (!/^(?:붙임|별첨)(?=[\s\d.:：]|$)/u.test(value)) return false
  if (/^(?:붙임|별첨)[:：.]|(?:^|\s)\d+\s*(?:부|매|개|건|권|장|식)\.?(?:\s|$)/u.test(value)) return true
  return !/(?:[다요오음함]|바람|참고|참조|확인|검토|활용|따라|하여|하고|하며)[.!?…]*$/u.test(value)
    && !/^(?:붙임|별첨)\s+\S+(?:을|를|에|에서|으로|와|과)\s+/u.test(value)
}

function attachmentLines(doc) {
  const lines = doc.lines
  const first = lines.findIndex(p => attachmentLabel(p.text))

  if (first < 0) return []
  const result = [lines[first]]
  for (const line of lines.slice(first + 1)) {
    if (!/^\s*\d+[.)]\s*/u.test(line.text)) break
    result.push(line)
  }
  return result
}

function attachments(doc) {
  const message = '본문 다음 줄에 붙임 이름과 수량을 쓰고 여러 개면 번호를 붙이십시오.'
  const issues = []
  const entries = doc.model?.attachments ?? []
  for (const [i, a] of entries.entries()) {
    if (!a.title?.trim() || !Number.isInteger(a.count) || a.count <= 0 || !a.unit?.trim()) {
      issues.push(field('attachments.' + i, message, a.title))
    }
  }
  const parts = attachmentLines(doc)
  if (doc.content && entries.length && entries.length !== parts.length) issues.push(field('attachments', message))
  for (const [i, part] of parts.entries()) {
    const text = part.text.replace(/^\s*(?:붙임|별첨)?\s*[:：.]?\s*/u, '')
    const sequence = text.match(/^(\d+)[.)]\s*/u)
    if ((parts.length === 1 ? sequence : +sequence?.[1] !== i + 1)
        || !/\S\s+(?:각\s*)?\d+\s*[가-힣]+/u.test(text.replace(/^\d+[.)]\s*/u, ''))) {
      issues.push(problem(part, message))
    }
  }
  return issues
}

function attachmentSpacing(doc) {
  return doc.lines.filter(p => attachmentLabel(p.text) && !/^\s*붙임  \S/u.test(p.text))
    .map(p => problem(p, '‘붙임’ 뒤에 부호를 쓰지 말고 두 칸 띄우십시오.'))
}

function finalLines(doc) {
  const parts = []
  const sender = doc.model?.foot?.sender?.replace(/\s/gu, '')
  for (const part of doc.lines) {
    if (part.layoutTable || (part.region && part.region !== 'body')) continue
    if (part.kind !== 'table' && !part.text.trim()) continue
    if (parts.length && (/^\s*(?:시행\s|접수\s|우\s*\d{5}|발신\s*명의|수신자\s|협조자\s|전화\s|공개\s*구분)/u.test(part.text)
        || (sender && part.text.replace(/\s/gu, '') === sender))) break
    parts.push(part)
    if (/끝\.?\s*$/u.test(part.text)) break
  }
  return parts
}

function endMark(doc, { dot = false } = {}) {
  const parts = finalLines(doc)
  const last = parts.at(-1)
  if (!last || last.table || (!doc.content && !/끝\.?\s*$/u.test(last.text))) return []
  if (parts.at(-2)?.table && /^\s*끝\.?\s*$/u.test(last.text) && !dot) return []
  if (dot && !/끝\.?\s*$/u.test(last.text)) return []
  if (/(?:^|\S)  끝\.\s*$/u.test(last.text) || (!dot && /(?:^|\S)  끝\s*$/u.test(last.text))) return []
  return [problem(last, '본문이나 마지막 붙임 뒤 두 칸을 띄우고 ‘끝.’을 쓰십시오.')]
}

function formListEnd(doc) {
  const groups = new Map()
  const issues = []
  for (const field of doc.map?.fields ?? []) {
    if (field.kind === 'human' || field.action === 'none' || !Number.isInteger(field.at?.table)) continue
    if (!field.group || !Number.isInteger(field.index)) continue
    if (!groups.has(field.group)) groups.set(field.group, [])
    groups.get(field.group).push(field)
  }
  const values = doc.model.form.values
  for (const fields of groups.values()) {
    const used = fields.filter(f => {
      const value = values[f.key]
      return Array.isArray(value) ? value.length > 0 : Boolean(value)
    })
    const last = Math.max(-1, ...used.map(f => f.index))
    const next = fields.filter(f => f.index === last + 1).sort((a, b) => a.at.col - b.at.col)[0]
    if (!next || next.at.section) continue
    const table = doc.tables[next.at.table]
    const cell = table?.cells.find(c => c.r === next.at.row && c.c === next.at.col)
    if (!cell) continue
    const text = cell.content.map(p => p.text ?? '').join('')
    if (!/이하\s*빈칸/u.test(text)) {
      issues.push(field('form.values.' + next.key, '목록이 끝난 다음 칸에 ‘이하 빈칸’을 쓰십시오.'))
    }
  }
  return issues
}

function tableEnd(doc) {
  if (!doc.content) return []
  if (doc.model?.form) return formListEnd(doc)
  const parts = finalLines(doc)
  const last = parts.at(-1)
  const hasEnd = last && /^\s*끝\.?\s*$/u.test(last.text)
  const part = hasEnd ? parts.at(-2) : last
  if (!part?.table || !part.table.cells.length) return []
  const cells = part.table.cells.map(c => c.content.map(p => p.text ?? '').join('').trim())
  const tail = cells.findLastIndex(t => t && !/^이하\s*빈칸$/u.test(t))
  if (tail === cells.length - 1 && hasEnd && /^  끝\.\s*$/u.test(last.text)) return []
  if (tail < cells.length - 1 && /^이하\s*빈칸$/u.test(cells[tail + 1]) && !hasEnd) return []
  return [problem(part, '표가 차면 아래에 두 칸 띄워 ‘끝.’을 쓰고 남으면 다음 칸에 ‘이하 빈칸’을 쓰십시오.')]
}

function electionEnd(doc) {
  return [...endMark(doc), ...tableEnd(doc), ...endMark(doc, { dot: true })]
}

const contactLabels = { zip: '우편번호', address: '주소', site: '누리집', phone: '전화', fax: '팩스', email: '전자우편' }

function footer({ model }, { required = ['zip', 'address', 'site', 'phone', 'fax', 'email', 'disclosure'] }) {
  if (!model) return []
  const labels = { zip: '우편번호', address: '주소', site: '누리집', phone: '전화번호', fax: '팩스 번호',
    email: '전자우편 주소', disclosure: '공개 구분', sender: '발신 명의' }
  const letter = model.type === 'letter' && ['central', 'local', 'education', 'military'].includes(model.institution?.kind)
  const issues = []
  for (const key of required) {
    if (!Object.hasOwn(labels, key)) continue
    const raw = model.foot?.[key]
    const contact = letter && Object.hasOwn(contactLabels, key)
    const value = contact && typeof raw === 'string' ? raw.trim() : raw
    if (!value) {
      issues.push(field('foot.' + key, '결문에 ' + labels[key] + ' 항목을 채우십시오.'))
    } else if (contact && value === '없음') {
      const message = contactLabels[key] + ' 항목은 없다고 확인해 생략했습니다.'
      issues.push({ ...field('foot.' + key, message, value), severity: 'info' })
    }
  }
  return issues
}

function sender({ model }) {
  if (!model) return []
  const value = model.foot?.sender?.trim()
  if (model.type === 'internal') {
    return value ? [field('foot.sender', '내부결재문서에서는 발신 명의를 빼십시오.', value)] : []
  }
  return value ? [] : [field('foot.sender', '발신 명의를 확인해 넣으십시오.')]
}

function disclosure(doc) {
  const d = doc.model?.foot?.disclosure
  const message = '공개 구분을 확인하고 부분공개나 비공개면 사유 번호를 괄호에 적으십시오.'
  const issues = []
  if (d) {
    const validReasons = d.reasons?.length && d.reasons.every(n => Number.isInteger(n) && n >= 1 && n <= 8)
    if (!(d.level === 'public' ? d.reasons?.length === 0 : ['partial', 'closed'].includes(d.level) && validReasons)) {
      issues.push(field('foot.disclosure', message))
    }
  }
  for (const p of doc.lines) {
    const value = p.text.trim().replace(/^공개\s*구분\s*[:：]?\s*/u, '')
    if (!/^(?:대국민공개|부분공개|비공개)(?:\s*\([^)]*\))?$/u.test(value)) continue
    if (!/^(?:부분공개|비공개)\s*\(\s*[1-8](?:\s*[,·]\s*[1-8])*\s*\)$/u.test(value)) {

      issues.push(problem(p, message))
    }
  }
  return issues
}

function approvalDate(doc) {
  return doc.lines.filter(p => /^\s*(?:전결|대결|결재권자)\s*[:：]?\s*[가-힣]{2,4}\s*(?:서명|\(서명\))\s*$/u.test(p.text))
    .map(p => problem(p, '서명 날짜가 보이지 않습니다. 결재할 때 확인하십시오.'))
}

function roleSymbol(doc) {
  const issues = []
  for (const p of doc.lines) {
    const role = /^\s*(발의자|보고자)\s*[:：]\s*(\S.*)/u.exec(p.text)
    if (!role) continue
    const mark = role[1] === '발의자' ? '★' : '⊙'
    if (!role[2].includes(mark)) issues.push(problem(p, role[1] + ' 표시 ‘' + mark + '’를 결재할 때 확인하십시오.'))
  }
  return issues
}

function pageNumber(doc) {
  return doc.lines.filter(p => p.region === 'header' && /^\s*(?:-\s*\d+\s*-|\d+\s*쪽|\d+\s*-\s*\d+)\s*$/u.test(p.text))
    .map(p => problem(p, '머리말의 쪽 번호를 아래쪽으로 옮기십시오.'))
}

function registrationField(doc) {
  return doc.texts.flatMap(p => matches(p, /^\s*(?:신청인\s*)?주민\s*등록\s*번호(?:란)?(?=\s*(?:[:：(_]|$))/gmu,
    '주민등록번호란이 있습니다. 생년월일로 대신할 수 있는지 확인하십시오.'))
}

function privacy(doc) {
  return checkPrivacy(doc.texts, doc.model?.foot)
}

function formChoice(doc, { allowed, denied = [], ids = [] }) {
  const id = doc.model?.form?.id
  const issues = []
  if (id && ids.length && !ids.includes(id)) issues.push(field('form.id', '이 문서에 맞는 서식인지 확인하십시오.', id))
  for (const p of doc.lines) {
    const number = /별지\s*제?(\d+)호(?:의(\d+))?\s*서식/u.exec(p.text)
    if (!number) continue
    const key = number[1] + (number[2] ? '-' + number[2] : '')
    if (denied.map(String).includes(key) || (allowed && !allowed.map(String).includes(key))) {
      issues.push(problem(p, '문서 종류와 결재 대상에 맞는 기안문 서식을 확인하십시오.', number[0]))
    }
  }
  return issues
}

function documentType({ model }, { types = ['letter', 'internal', 'report', 'plan', 'announcement', 'minutes', 'press', 'form'] }) {
  return model && !types.includes(model.type) ? [field('type', '문서 종류를 확인하십시오.')] : []
}

function subtitle(doc, { max = 20 }) {
  return doc.texts.filter(p => (p.kind === 'subtitle' || /^부제\s*[:：]/u.test(p.text))
    && [...p.text.replace(/^부제\s*[:：]\s*/u, '')].length > max)
    .map(p => problem(p, '부제가 깁니다. ' + max + '자 이내로 줄이십시오.'))
}

function press({ model, texts }, { max = 2 }) {
  if (!model) return []
  const issues = []
  if (!model.title || !model.institution?.name || !model.body?.some(b => b.t === 'para')) {
    issues.push(field('title', '기관명, 표제와 본문을 확인하십시오.'))
  }
  if (!model.info?.date || !model.info.dept || !model.info.contact || !model.foot?.phone) {
    issues.push(field('info', '보도·배포 일시, 담당 부서와 담당자 연락처를 확인하십시오.'))
  }
  if (texts.filter(p => p.kind === 'subtitle').length > max) issues.push(field('body', '부제는 두 개까지 쓰십시오.'))
  return issues
}

function nonPublic({ model }) {
  if (!['closed', 'partial'].includes(model?.foot?.disclosure?.level)) return []
  return [field('foot.disclosure', '상용 AI에는 공개할 수 있는 자료만 넣어 주십시오')]
}

/** Keys are the values of Rule.check. Params describe optional defaults for data authors. */
export const CHECKS = Object.freeze({
  'metadata': entry(['R003'], {}, metadata),
  'attachment-format': entry(['R004', 'R005'], { extensions: ['hwp'] }, attachmentFormat),
  'simple-table': entry(['R006'], {}, simpleTable),
  'paper': entry(['R021'], { width: 210, height: 297, tolerance: 0.5 }, paper),
  'margins': entry(['R065', 'R069', 'R083'], { margins: {}, tolerance: 0.5, largePrint: false }, margins),
  'item-order': entry(['R008', 'R022', 'R071'], { report: false }, itemOrder),
  'hangul': entry(['R009', 'R086', 'R088'], {}, hangul),
  'terms': entry(['R010', 'R086'], { words: [] }, terms),
  'arabic-number': entry(['R011'], {}, arabic),
  'date-notation': entry(['R012'], {}, dateNotation),
  'date-format': entry(['R013'], {}, dateFormat),
  'date-end': entry(['R014'], {}, dateEnd),
  'time-notation': entry(['R015'], {}, timeNotation),
  'time-format': entry(['R016'], {}, timeFormat),
  'money': entry(['R017', 'R074'], { space: false }, money),
  'thousand-won': entry(['R018'], {}, patternCheck(/(?<![\d,])\d[\d,]*\d\s*천\s*원/gu, '천 원 단위를 만 단위로 풀어 쓰십시오.')),
  'punctuation': entry(['R019'], {}, punctuation),
  'hangul-order': entry(['R023'], {}, hangulOrder),
  'item-indent': entry(['R024'], { spaces: 2 }, indent),
  'continuation-indent': entry(['R025'], {}, continuation),
  'item-space': entry(['R026'], {}, itemSpace),
  'header': entry(['R028'], {}, header),
  'body': entry(['R029'], {}, body),
  'internal': entry(['R031'], {}, internal),
  'recipient': entry(['R032'], {}, assistant),
  'multiple-recipients': entry(['R033'], {}, multiple),
  'civil-reply': entry(['R034'], { civil: false }, civilReply),
  'via': entry(['R035'], {}, via),
  'related': entry(['R037'], {}, related),
  'attachments': entry(['R038'], {}, attachments),
  'attachment-space': entry(['R039'], {}, attachmentSpacing),
  'end-mark': entry(['R040', 'R042'], { dot: false }, endMark),
  'table-end': entry(['R041'], {}, tableEnd),
  'footer': entry(['R043'], { required: ['zip', 'address', 'site', 'phone', 'fax', 'email', 'disclosure'] }, footer),
  'sender': entry(['R044'], {}, sender),
  'approval-date': entry(['R045'], {}, approvalDate),
  'role-symbol': entry(['R046'], {}, roleSymbol),
  'acting-title': entry(['R047'], {}, patternCheck(/^(?:권한대행|직무대리)\s+[가-힣]{2,4}$/gmu, '권한대행이나 직무대리 앞에 직위를 적으십시오.')),
  'disclosure': entry(['R049'], {}, disclosure),
  'form-choice': entry(['R050', 'R051', 'R073', 'R078'], { allowed: null, denied: [], ids: [] }, formChoice),
  'batch-label': entry(['R054'], {}, patternCheck(/^\s*[\[(]?제\s*\d+\s*안(?=[\s.:)\]]|$)(?!.*(?:제\s*\d+\s*안|비교|검토|[다요]\.?$))/gmu, '일괄기안 문서에서 안 번호를 빼십시오.')),
  'document-type': entry(['R056'], { types: ['letter', 'internal', 'report', 'plan', 'announcement', 'minutes', 'press', 'form'] }, documentType),
  'page-number': entry(['R063'], {}, pageNumber),
  'registration-field': entry(['R066'], {}, registrationField),
  'election-end': entry(['R072'], {}, electionEnd),
  'court-text': entry(['R075'], { width: 210, height: 297, tolerance: 0.5 }, courtText),
  'subtitle': entry(['R081'], { max: 20 }, subtitle),
  'press': entry(['R085'], { max: 2 }, press),
  'privacy': entry(['R094'], {}, privacy),
  'non-public': entry(['R096'], {}, nonPublic),
})
