import { readdirSync } from 'node:fs'
import { institutionKey } from './institutions.mjs'
import { CHECKS } from './checks.mjs'
import { dictated, dictatedSpans, evidence, extractFacts, modelNames, protectedSpans } from './facts.mjs'
import { checkPrivacy, redact } from './privacy.mjs'
import { fixedSpans, mask, sentences, styleHits } from './style.mjs'

export { CHECKS, checkPrivacy, dictated }

/**
 * @typedef {{rule:string,group:'rule'|'style'|'help', severity:string,where:object,
 *   text:string,message:string,suggest:string|null,source:object|null}} Finding
 * @typedef {{kind:string,text:string,where:object,at?:string,style?:boolean,flow?:boolean}} Passage
 */

function list(data) {
  if (Array.isArray(data)) return data
  if (Array.isArray(data?.rules)) {
    if (!data.fixed && !data.figure) return data.rules
    return data.rules.map(r => ({ ...r, fixed: data.fixed, figure: data.figure }))
  }
  return data ? [data] : []
}

/** @param {...(object[]|{fixed:string[],figure:string,rules:object[]})} inputs */
export function loadRules(...inputs) {
  const seen = new Set()
  const result = []
  for (const data of inputs) {
    if (!Array.isArray(data) && !Array.isArray(data?.rules)) throw new TypeError('규칙 목록을 전달하십시오.')
    for (const rule of list(data)) {
      if (!rule.id || seen.has(rule.id)) throw new Error('규칙 번호가 없거나 중복됩니다.')
      const src = rule.source
      if (![src?.name, src?.place, src?.url, src?.effective].every(s => typeof s === 'string' && s.trim())) {
        throw new Error('규칙의 근거, 위치, 주소와 시행일을 확인하십시오.')
      }
      seen.add(rule.id)
      result.push(rule)
    }
  }
  return result
}

function applies(rule, model, options) {
  const type = model?.type ?? options.type
  const kind = model?.institution?.kind ?? options.institution?.kind ?? options.kind
  const org = model?.institution?.name ?? options.institution?.name
  function includes(values, key) {
    return !values?.length || values.includes('*') || values.includes('all') || values.includes(key)
  }
  if (rule.institutions?.length && !rule.institutions.some(name => institutionKey(name) === institutionKey(org))) return false
  if (rule.group === 'style') return true
  if (type && !includes(rule.types, type)) return false
  if (kind === 'private' && rule.id === 'R086') return false
  return !kind || includes(rule.scope, kind)
}

function addBlock(parts, block, index) {
  const where = { block: block.id }
  if (block.t !== 'table') {
    const kind = block.t === 'heading' && block.level === 2 ? 'subtitle' : block.t
    parts.push({ kind, where, text: block.text, style: true, at: block.id,
      flow: ['para', 'item', 'note'].includes(block.t) })
    return
  }
  const base = 'body.' + index + '.'
  if (block.caption) parts.push({ kind: 'caption', text: block.caption, where: { ...where, path: base + 'caption' } })
  for (const [c, text] of (block.head ?? []).entries()) {
    parts.push({ kind: 'column', text, where: { ...where, path: base + 'head.' + c } })
  }
  for (const [r, row] of (block.rows ?? []).entries()) {
    for (const [c, text] of row.entries()) {
      parts.push({ kind: 'cell', text, where: { ...where, path: base + 'rows.' + r + '.' + c },
        at: block.id + ':' + r + ':' + c, style: true })
    }
  }
}

/** One address book shared by checking and editing. */
export function modelPassages(model, map) {
  const parts = []
  function field(key, text, kind, at, style = false) {
    if (typeof text === 'string') parts.push({ kind, text, where: { field: key }, at, style })
  }
  const form = model.type === 'form' || Boolean(model.form)
  if (!form) {
    field('institution.name', model.institution?.name, 'institution')
    model.head?.to?.forEach((t, i) => field('head.to.' + i, t, 'to'))
    field('head.via', model.head?.via, 'via')
    field('title', model.title, 'title', 'title', true)
  }
  if (!form || !map || map.fields?.some(f => f.kind === 'body')) {
    model.body?.forEach((block, index) => addBlock(parts, block, index))
  }
  if (form) {
    for (const [key, value] of Object.entries(model.form?.values ?? {})) {
      const def = map?.fields?.find(f => f.key === key)
      if (def && (def.action === 'none' || ['human', 'choice'].includes(def.kind))) continue
      if (map && !def) continue
      const edit = def?.kind === 'text'
      field('form.values.' + key, value, 'value', edit ? 'value:' + key : undefined, edit || !map)
    }
  } else {
    model.attachments?.forEach((a, i) => field('attachments.' + i + '.title', a.title, 'attachment'))
    for (const [k, v] of Object.entries(model.foot ?? {})) {
      if (Array.isArray(v)) v.forEach((t, i) => field('foot.' + k + '.' + i, t, k))
      else field('foot.' + k, v, k)
    }
    for (const [k, v] of Object.entries(model.info ?? {})) field('info.' + k, v, k)
  }
  field('meta.summary', model.meta?.summary, 'summary', 'summary', true)
  model.meta?.keywords?.forEach((k, i) => field('meta.keywords.' + i, k, 'keyword'))
  return parts.filter(p => typeof p.text === 'string')
}

// Only reassemble labelled rows for letter-field checks. Cells remain individual
// passages, and a body data table still counts as a table at the end of a letter.
function tableRows(node, where) {
  const rows = new Map()
  for (const cell of node.cells) {
    const value = cell.content.map(p => p.text?.trim()).filter(Boolean).join(' ')
    if (!value) continue
    if (!rows.has(cell.r)) rows.set(cell.r, [])
    rows.get(cell.r).push(value)
  }
  const fields = [...rows.values()].map(cells => ({ where, text: cells.join(' ') }))
  const labels = new Set([...rows.values()].map(cells => cells[0].replace(/[\s:：]/gu, '')))
  const layoutTable = ['header', 'footer'].includes(node.where)
    || (labels.has('수신') && labels.has('제목'))
    || (labels.has('시행') && (labels.has('전화') || labels.has('협조자')))
  return { fields, layoutTable }
}

function flatten(content, path = 'content', lines = [], texts = [], tables = []) {
  for (const [index, node] of content.entries()) {
    const key = path + '.' + index
    const where = { path: key }
    if (node.kind === 'table') {
      tables.push(node)
      lines.push({ kind: 'table', table: node, text: '', where, region: node.where, ...tableRows(node, where) })
      for (const [i, cell] of node.cells.entries()) {
        flatten(cell.content, key + '.cells.' + i + '.content', [], texts, tables)
      }
    } else {
      const part = { kind: 'para', text: node.text, where, region: node.where, generated: node.generated,
        style: true, flow: path === 'content' }
      lines.push(part)
      texts.push(part)
    }
  }
  return { lines, texts, tables }
}

function literalText(text, model) {
  return text.replace(/\[\[q:([^\]]+)\]\]/gu, (token, id) => {
    const q = model.questions?.find(item => item.id === id)
    if (!q) return token
    return model.form ? '' : '〔확인 필요: ' + q.label + '〕'
  })
}

function filePassages(model, map, flat, properties) {
  const meta = properties ?? { summary: '', keywords: [] }
  if (!model) {
    const metadata = modelPassages({ meta })
    return [...flat.texts, ...metadata]
  }
  const parts = modelPassages({ ...model, meta }, map)
  const exact = new Map()
  for (const part of flat.texts) {
    if (!exact.has(part.text)) exact.set(part.text, [])
    exact.get(part.text).push(part)
  }
  const paragraphs = flat.texts.filter(t => t.flow)
  const printed = model.form ? flat.texts.map(p => p.text).join('\n') : ''
  const visible = []
  const used = new Set()
  for (const p of parts) {
    if (!p.text || ['keyword', 'summary'].includes(p.kind)) {
      visible.push(p)
      continue
    }
    const literal = literalText(p.text, model)
    if (!literal) continue
    const actual = exact.get(literal)?.pop()
    if (actual) {
      used.add(actual)
      visible.push(p)
      continue
    }
    if (model.form) {
      if (printed.includes(literal)) visible.push(p)
      continue
    }
    if (p.kind === 'cell' || p.kind === 'column') continue
    const decorated = paragraphs.find(t => t.text.includes(literal))
    if (decorated) {
      used.add(decorated)
      visible.push(p)
    }
  }
  // Printed form text is immutable. Unmatched prose in a free file can be a changed paragraph.
  if (!model.form && model.type !== 'form') {
    for (const p of flat.texts) {
      if (used.has(p) || p.region !== 'body' || !p.text.trim()) continue
      if (/^\s*(?:수\s*신|제\s*목|\(경유\)|붙임|시행|접수|우\s*\d{5}|전화|공개|부분공개|비공개|협조|끝\.|\d+\.\s+.*\d+부\.)/u.test(p.text)) continue
      if (p.flow && parts.some(part => part.text && !part.style && p.text.includes(part.text))) continue
      visible.push(p)
    }
  }
  return visible
}

function help(id, part, message, text = '') {
  return { rule: id, group: 'help', severity: 'warning', where: part?.where ?? {},
    text: redact(text), message, suggest: null, source: null }
}

function styleFindings(rule, doc) {
  const history = []
  const results = []
  for (const part of doc.texts) {
    if (!part.flow) history.length = 0
    if (!part.style || !part.text) continue
    const verbatim = doc.verbatim.get(part) ?? []
    const cached = doc.styleCache.get(part)
    if (!cached || cached.fixed !== rule.fixed) {
      const hidden = [...verbatim, ...protectedSpans(part.text, doc.names), ...fixedSpans(part.text, rule.fixed)]
      doc.styleCache.set(part, { fixed: rule.fixed, pieces: sentences(part.text, mask(part.text, hidden)) })
    }
    for (const hit of styleHits(rule, doc.styleCache.get(part).pieces, history)) {
      // Whole-sentence suggestions may extend beyond their triggering word.
      if (verbatim.some(v => hit.index < v.index + v.text.length && v.index < hit.index + hit.text.length)) continue
      results.push({ ...hit, where: part.where })
    }
    if (!part.flow) history.length = 0
  }
  return results
}

export const editableFindings = new WeakSet()

function finding(rule, issue, scoped) {
  if (rule.check === 'money' && issue.group === 'help') {
    return { ...help(rule.id, issue, issue.message, issue.text), severity: 'info', source: rule.source }
  }
  const group = rule.group ?? 'rule'
  const omittedContact = rule.id === 'R043' && issue.severity === 'info'
  const severity = !scoped || omittedContact ? 'info' : group === 'style' ? 'warning' : rule.severity
  const other = rule.otherSource ?? rule.params?.otherSource
  const note = typeof other === 'string' ? other : [other?.name, other?.place].filter(Boolean).join(' ')
  let message = issue.message
  if (note) message += ' 다른 기준은 ' + note + '을 참고하십시오.'
  if (!scoped) message += ' 기관 종류에 따라 적용 여부가 달라집니다.'
  const result = { rule: rule.id, group, severity, where: issue.where, text: redact(issue.text ?? ''),
    message: redact(message), suggest: scoped && typeof issue.suggest === 'string' ? redact(issue.suggest) : null, source: rule.source }
  if (rule.edit && scoped) editableFindings.add(result)
  return result
}

let exchangeAlphabet
function charset(text) {
  if (!exchangeAlphabet) {
    // TextDecoder also accepts the Windows extension. Only the KS X 1001 grid belongs here.
    const decoder = new TextDecoder('euc-kr')
    const chars = new Set()
    for (let i = 0xa1; i <= 0xfd; i++) {
      if (i === 0xad || i === 0xae || i === 0xaf || i === 0xc9) continue
      for (let j = 0xa1; j <= 0xfe; j++) chars.add(decoder.decode(Uint8Array.of(i, j)))
    }
    chars.delete('\uFFFD')
    exchangeAlphabet = chars
  }
  return [...new Set([...text].filter(c => c.codePointAt(0) > 127 && !exchangeAlphabet.has(c)))]
}

let systemFonts
function fontKey(value) {
  return value.replace(/[\s_-]/gu, '').toLowerCase()
}

function installedFonts() {
  if (systemFonts) return systemFonts
  const directories = {
    darwin: ['/System/Library/Fonts', '/Library/Fonts'],
    linux: ['/usr/share/fonts', '/usr/local/share/fonts'],
    win32: ['C:/Windows/Fonts'],
  }
  systemFonts = new Set()
  for (const dir of directories[process.platform] ?? []) {
    try {
      for (const path of readdirSync(dir, { recursive: true })) {
        const file = path.split(/[\\/]/u).pop()
        if (/\.(?:tt[fc]|ot[fc])$/iu.test(file)) systemFonts.add(fontKey(file.slice(0, -4)))
      }
    } catch {
      // System folders can be absent or inaccessible. No user folders are read.
    }
  }
  return systemFonts
}

function missingFonts(doc, options) {
  const used = doc.reading?.layout?.fonts
  if (!used?.length) return []
  const available = options.availableFonts ? new Set(Array.from(options.availableFonts, fontKey)) : installedFonts()
  if (!options.availableFonts && !available.size) return []
  const aliases = { 맑은고딕: 'malgun', 바탕: 'batang', 굴림: 'gulim', 돋움: 'gulim', 궁서: 'batang',
    나눔고딕: 'nanumgothic', 나눔명조: 'nanummyeongjo', 함초롬바탕: 'hanbatang', 함초롬돋움: 'handotum' }
  return [...new Set(used)].filter(s => {
    const key = fontKey(s)
    if (!key || available.has(key)) return false
    const prefix = Object.hasOwn(aliases, key) ? aliases[key] : key
    return ![...available].some(v => v.startsWith(prefix))
  })
}

function assistance(doc, options) {
  const issues = []
  const kind = doc.model?.institution?.kind ?? options.kind ?? options.institution?.kind
  if (!kind) {
    issues.push(help('institution-kind', { where: { field: 'institution.kind' } }, '적용할 기준을 정하려면 기관 종류를 알려 주십시오.'))
  }
  if (['court', 'assembly', 'constitutional'].includes(kind) && ['letter', 'internal'].includes(doc.model?.type ?? options.type)) {
    issues.push(help('institution-form', null, '이 기관의 기안문 서식을 찾지 못했습니다. 소속 기관의 서식을 확인하십시오.'))
  }
  const outside = new Set()
  let firstOutside
  const supported = options.supported ?? (typeof options.given === 'string' ? evidence(options.given) : null)
  for (const p of doc.texts) {
    if (!p.text) continue
    if (supported && !['keyword', 'column'].includes(p.kind)) {
      const privateText = redact(p.text)
      const facts = extractFacts(p.text)
      for (const fact of facts) {
        if (supported(fact)) continue
        const text = privateText.slice(fact.index, fact.index + fact.text.length)
        issues.push(help('unsupported-fact', p, '요청에서 확인되지 않습니다. 근거를 확인하십시오.', text))
      }
    }
    if ((doc.model?.type ?? options.type) === 'letter') {
      for (const c of charset(p.text)) {
        firstOutside ??= p
        outside.add(c)
      }
    }
    if (p.kind === 'attachment' && /\.hwp$/iu.test(p.text.trim())) {
      issues.push(help('hwp-attachment', p, '붙임 파일을 개방형 문서로 바꿀 수 있는지 확인하십시오.', p.text))
    }
    if (p.kind === 'value') {
      const def = doc.map?.fields?.find(f => 'form.values.' + f.key === p.where.field)
      if (def?.max && [...p.text].length > def.max) issues.push(help('form-length', p, '입력한 글이 칸보다 깁니다. 길이를 확인하십시오.'))
    }
  }
  if (outside.size) {
    const examples = [...outside].slice(0, 8).join(' ')
    const message = '교환용 문자 범위 밖의 문자가 ' + outside.size + '종 있습니다. 대체 문자를 확인하십시오.'
    issues.unshift(help('exchange-charset', firstOutside, message, examples))
  }
  for (const font of missingFonts(doc, options)) {
    issues.push(help('font-missing', { where: { field: 'layout.fonts' } }, '시스템에서 글꼴을 찾지 못했습니다. 설치 여부를 확인하십시오.', font))
  }
  return issues
}

function execute(doc, options) {
  const results = []
  const rules = list(options.rules)
  doc.styleCache = new Map()
  doc.verbatim = new Map()
  const words = options.dictated ?? dictated(options.given)
  if (words.length) {
    const missing = new Set(words.map(s => s.replace(/\s+/gu, ' ')))
    for (const part of doc.texts) {
      const spans = dictatedSpans(part.text, words)
      if (!spans.length) continue
      doc.verbatim.set(part, spans)
      for (const span of spans) missing.delete(span.text.replace(/\s+/gu, ' '))
    }
    if (missing.size && !doc.local) {
      const message = '그대로 넣어 달라고 한 문장이 문서에 없습니다'
      results.push(help('dictated-missing', null, message, message))
    }
  }
  const kind = doc.model?.institution?.kind ?? options.kind ?? options.institution?.kind
  const visible = doc.texts.map(p => ({ ...p, text: p.text.replace(/〔확인 필요:[^〕]*〕|\[\[q:[^\]]+\]\]/gu, ' ') }))
  const type = doc.model?.type ?? options.type
  const checked = { ...doc, type, kind, texts: visible }
  const notice = rules.find(r => (r.check === 'privacy' || r.id === 'R094') && applies(r, doc.model, options))
  for (const hit of checkPrivacy(visible, doc.model?.foot)) {
    results.push(notice ? finding({ ...notice, severity: 'warning' }, hit, Boolean(kind)) : hit)
  }
  let checkedMoney = false
  for (const original of rules) {
    const advisory = ['announcement', 'report'].includes(type) && original.id === 'R015'
    const rule = advisory && original.severity === 'error' ? { ...original, severity: 'warning' } : original
    if (!rule.check || rule.check === 'privacy' || !applies(rule, doc.model, options)) continue
    if (rule.check === 'money' && checkedMoney) continue
    const scoped = Boolean(kind || rule.group === 'style' || !rule.scope?.length)
    const issues = rule.group === 'style' ? styleFindings(rule, doc)
      : Object.hasOwn(CHECKS, rule.check) ? CHECKS[rule.check].run(checked, rule.params ?? {}) : []
    for (const issue of issues) results.push(finding(rule, issue, scoped))
    // A lint match lacks the context of a payment and of repeated amounts.
    if (rule.check === 'money') {
      checkedMoney = true
      continue
    }
    // The async adapter may supply lint results to this synchronous interface.
    for (const item of options.lint ?? []) {
      if (!rule.kordoc?.includes(item.rule) || !item.match || rule.group === 'style') continue
      const p = doc.texts[item.line - 1]
      if (!p?.text.includes(item.match)) continue
      results.push(finding(rule, { where: p.where, text: item.match,
        message: rule.title + ' 항목을 확인하십시오.', suggest: item.suggest }, scoped))
    }
  }
  if (!doc.model && rules.some(rule => rule.group === 'style')) {
    results.push({ ...help('printed-text', null, '원본 모델이 없어 서식의 인쇄 문구도 문체 검사에 포함될 수 있습니다.'), severity: 'info' })
  }
  results.push(...assistance(checked, options))
  const seen = new Set()
  return results.filter(hit => {
    if (hit.group === 'style') return true
    const key = JSON.stringify([hit.rule, hit.where, hit.text, hit.message])
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** @returns {Finding[]} */
export function checkModel(model, options = {}) {
  return checkPassages(model, options, modelPassages(model, options.map))
}

/** Local text checks retain the document outline for list and attachment rules. */
export function checkPassages(model, options, texts, outline = texts) {
  const lines = outline.filter(p => ['para', 'item', 'note', 'heading', 'subtitle'].includes(p.kind))
  return execute({ model, map: options.map, names: modelNames(model), texts, lines, local: options.local }, options)
}

/** @returns {Finding[]} */
export function checkContent(reading, options = {}) {
  const { content, properties } = reading
  const { model, map } = options
  const flat = flatten(content)
  const form = model?.form || (model?.type ?? options.type) === 'form'
  // Keep table coordinates for the list-end check, never use the template's
  // printed captions, headings and examples as authored paragraphs.
  const texts = form && !model ? [] : filePassages(model, map, flat, properties)
  const lines = form ? texts.filter(p => p.flow || ['heading', 'subtitle', 'value'].includes(p.kind)) : flat.lines
  return execute({ model, map, reading, content, tables: flat.tables, names: modelNames(model), texts, lines }, options)
}
