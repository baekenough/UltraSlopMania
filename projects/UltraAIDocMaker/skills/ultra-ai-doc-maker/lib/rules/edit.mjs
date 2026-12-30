import { createHash } from 'node:crypto'
import { checkModel, checkPassages, editableFindings, modelPassages } from './engine.mjs'
import { compareFacts, dictated, dictatedSpans, evidence, modelNames, nameSpans, protectedSpans } from './facts.mjs'
import { checkPrivacy, redact } from './privacy.mjs'
import { fixedSpans, mask, styleData } from './style.mjs'

export { dictated }

/** @typedef {{at:string,text:string,findings:object[],fixed?:string[]}} Place */

function location(where) {
  if (!where) return ''
  const path = where.block && where.path ? where.path.replace(/^body\.\d+\./u, '') : where.path
  return JSON.stringify([where.block, where.field, path])
}

function allowed(hit, rules) {
  if (hit.rule === 'R094' || hit.rule === 'R096' || hit.rule?.startsWith('privacy-')) return false
  if (hit.group === 'style') return true
  return hit.group === 'rule' && (editableFindings.has(hit) || hit.edit === true
    || rules.some(r => r.id === hit.rule && r.edit === true))
}

function writable(model, map, parts = modelPassages(model, map)) {
  const places = new Map()
  for (const p of parts) {
    if (!p.at || !p.text.trim() || !p.style) continue
    if (/\[\[q:|〔확인 필요:/u.test(p.text) || checkPrivacy([p], model.foot).length) continue
    if (p.kind === 'value' && !map) continue
    places.set(p.at, places.has(p.at) ? null : p)
  }
  return places
}

/** @returns {Place[]} */
export function editPlaces(model, findings, { map, rules = [] } = {}) {
  const grouped = new Map()
  for (const hit of findings) {
    if (!allowed(hit, rules.rules ?? rules)) continue
    const key = location(hit.where)
    if (!grouped.has(key)) grouped.set(key, [])
    grouped.get(key).push(hit)
  }
  const places = []
  for (const p of writable(model, map).values()) {
    if (!p) continue
    const hits = grouped.get(location(p.where))
    if (hits?.length) places.push({ at: p.at, text: p.text, findings: hits })
  }
  return places
}

function fixedText(text, names, answers, words) {
  const spans = [...protectedSpans(text, names), ...nameSpans(text, names),
    ...fixedSpans(text), ...fixedSpans(text, answers), ...dictatedSpans(text, words)]
  spans.sort((a, b) => a.index - b.index || b.text.length - a.text.length)
  if (!/[^\s\0\p{P}]/u.test(mask(text, spans))) return null
  return [...new Set(spans.map(span => span.text))]
}

function hints(findings, rules) {
  const grouped = new Map()
  for (const hit of findings) {
    const key = location(hit.where)
    if (hit.rule === 'R094' || hit.rule === 'R096' || hit.rule?.startsWith('privacy-')) {
      grouped.set(key, null)
    } else if (grouped.get(key) !== null && allowed(hit, rules)) {
      if (!grouped.has(key)) grouped.set(key, [])
      const { rule, text, message, suggest = null } = hit
      grouped.get(key).push({ rule, text, message, suggest })
    }
  }
  return grouped
}

/**
 * @typedef {{portion:number, portions:number, type:string, institution:string, places:Place[]}} Portion
 * @param {object} model
 * @param {object[]} findings
 * @param {{map?:object, rules?:object[], answers?:string[], given?:string, dictated?:string[]}} options
 * @returns {{portions:Portion[], places:number}}
 */
export function prosePortions(model, findings, { map, rules = [], answers = [], given, dictated: words = dictated(given) } = {}) {
  const names = modelNames(model)
  const grouped = hints(findings, rules.rules ?? rules)
  const portions = []
  let places = 0
  let used = 0
  let current
  for (const part of writable(model, map).values()) {
    if (!part) continue
    const hits = grouped.get(location(part.where))
    if (hits === null) continue
    const { text, at } = part
    const fixed = fixedText(text, names, answers, words)
    if (!fixed) continue
    places++
    const count = [...text].length
    if (count > 6000) continue
    if (current && (current.places.length === 80 || used + count > 6000)) current = null
    if (!current) {
      if (portions.length === 8) continue
      current = { portion: portions.length + 1, portions: 0, type: model.type,
        institution: model.institution.name, places: [] }
      portions.push(current)
      used = 0
    }
    used += count
    current.places.push({ at, text, fixed, findings: hits ?? [] })
  }
  for (const portion of portions) portion.portions = portions.length
  return { portions, places }
}

function erasable(blocks, index) {
  const block = blocks[index]
  if (!['para', 'note', 'item'].includes(block?.t)) return false
  if (block.t === 'item') {
    const next = blocks.slice(index + 1).find(b => b.t === 'item' || b.t === 'heading')
    if (next?.t === 'item' && next.level > block.level) return false
  }
  return true
}

function replace(model, p, text) {
  if (!text) {
    const i = model.body.findIndex(b => b.id === p.where.block)
    if (!erasable(model.body, i)) return false
    model.body.splice(i, 1)
  } else if (p.where.block) {
    const block = model.body.find(b => b.id === p.where.block)
    if (block.t === 'table') {
      const [r, c] = p.where.path.split('.').slice(-2).map(Number)
      block.rows[r][c] = text
    } else {
      block.text = text
    }
  } else if (p.kind === 'value') {
    const key = p.at.slice('value:'.length)
    if (!Object.hasOwn(model.form.values, key)) return false
    model.form.values[key] = text
  } else if (p.at === 'title') {
    model.title = text
  } else if (p.at === 'summary') {
    model.meta.summary = text
  } else {
    return false
  }
  return true
}

function protectedValues(text, spans) {
  const hidden = spans.filter(s => s.kind === 'protected')
  return [...hidden, ...fixedSpans(text)].map(s => s.text).sort()
}

const word = /(?<=\d)(?:만|억|천|조)\s+원[가-힣]*|[가-힣]+|(?:(?![가-힣])[\p{L}\p{M}])+|\d+(?:,\d{3})*(?:\.\d+)?/gu
const particle = /(?:부터는|까지는|부터|까지|으로부터|에게서|께서는|께서|에서|에게|에는|에도|으로|로서|로써|보다|처럼|이나|라도|이라도|마다|밖에|을|를|이|가|은|는|의|에|께|로|와|과|도|만|씩)$/u
const ending = /(?:하였|했|되었|됐|합|됩|하|되|해|돼|한|할|함|된|될|됨)(?:었|겠|셨|시|여|여야|여서|여도|였다|여지|였|려고|고자|려)?(?:습니다|습니까|니다|니까|세요|시오|십시오|시기|신|실|는|던|고|거나|기|다|다고|며|면|지|자|게|야|지만|도록|여|여서|여야|므로|나|다가|는데|어|어야|여도)?$/u
const copula = /(?:입니다|입니까|이었(?:습니다|다)|였습니다|이었다|이다|이며|이고|이라|이라는|인|임)$/u
const passive = /(?:되어|돼)(?:지(?:는|고|다|며|면|기|겠습니다)?|질|진|짐|집니다|졌습니다)$/u
const jida = /(?:집니다|졌습니다|지(?:고|는|다)|질|진|짐)$/u

function addBase(forms, value, suffix) {
  const stem = value.replace(suffix, '')
  if (stem && stem !== value) forms.add(stem)
}

function formsOf(value) {
  const forms = new Set([value])
  if (!/^[가-힣]/u.test(value)) return forms
  addBase(forms, value, particle)
  addBase(forms, value, copula)
  addBase(forms, value, ending)
  addBase(forms, value, /(?:습니다|습니까|십시오|겠습니까|겠습니다|으며|으면서|지만|거나|면서|고|도록)$/u)
  if (ending.test(value) && !value.replace(ending, '')) forms.add(/^[되됩돼된될됐됨]/u.test(value) ? '되' : '하')
  if (passive.test(value)) forms.add(value.replace(passive, '') || '되어지')
  if (jida.test(value)) forms.add(value.replace(jida, '지'))
  if (/^있(?:습니다|다|으며|는|어|어야|고|음|을|었습니다|겠습니다)?$/u.test(value)) forms.add('있')
  // A vowel stem takes a final consonant in the formal and attributive forms.
  const finite = value.replace(/(?:니다|니까)$/u, '')
  const last = finite.charCodeAt(finite.length - 1)
  const coda = (last - 0xac00) % 28
  if ((finite !== value && coda === 17) || (finite === value && [4, 8].includes(coda))) {
    const stem = finite.slice(0, -1) + String.fromCharCode(last - coda)
    if (finite !== value || ['줄이', '쓰', '내', '보이'].includes(stem)) forms.add(stem)
  }
  return forms
}

const plainPairs = new Map(Object.entries(styleData.plain.for))

function tokens(text) {
  return Array.from(text.matchAll(word), ({ 0: value, index }) => ({
    index, end: index + value.length, value, forms: formsOf(value.replace(/\s+/gu, '')),
  }))
}

function overlaps(forms, set) {
  for (const value of forms) if (set.has(value)) return true
  return false
}

function mark(before, source) {
  let marked = ''
  let cursor = 0
  for (let i = 0; i < source.length; i++) {
    if (source[i].used) continue
    const start = source[i].index
    while (source[i + 1] && !source[i + 1].used) i++
    const end = source[i].end
    marked += before.slice(cursor, start) + '⟦' + before.slice(start, end) + '⟧'
    cursor = end
  }
  return marked + before.slice(cursor)
}

// Match mandatory words first. A free word cannot consume a later required one.
function wordChange(place, text) {
  if (!text) return { marked: '⟦' + place.text + '⟧', added: [] }
  const source = tokens(place.text)
  const target = tokens(text)
  const vocabulary = new Set()
  const free = new Set(styleData.plain.free)
  for (const hit of place.findings) {
    if (typeof hit.suggest !== 'string') continue
    for (const token of tokens(hit.suggest)) for (const form of token.forms) free.add(form)
  }
  for (const token of source) {
    token.allowed = new Set(token.forms)
    for (const stem of token.forms) {
      for (const sub of plainPairs.get(stem) ?? []) token.allowed.add(sub)
    }
    for (const stem of token.allowed) vocabulary.add(stem)
  }
  // Reserve space for the rest of the sentence. If the same stem occurs
  // twice within that space, prefer its unchanged spelling.
  let limit = source.length
  for (const token of [...target].reverse()) {
    token.limit = limit
    if (overlaps(token.forms, free)) continue
    if (!overlaps(token.forms, vocabulary)) return 'new-word'
    while (limit && !overlaps(token.forms, source[limit - 1].allowed)) limit--
    if (!limit) return 'order'
    limit--
  }
  const added = []
  let offset = 0
  for (const token of target) {
    let match
    for (let i = offset; i < token.limit; i++) {
      if (source[i].value === token.value) {
        match = i
        break
      }
      if (match === undefined && overlaps(token.forms, source[i].allowed)) match = i
    }
    if (match === undefined) {
      added.push(token.value)
      continue
    }
    const original = source[match]
    offset = match + 1
    const substitute = (plainPairs.get(original.value) ?? []).some(stem => token.forms.has(stem))
    if (!substitute && overlaps(token.forms, original.forms)) original.used = true
    else added.push(token.value)
  }
  return { marked: mark(place.text, source), added }
}

// Keep the spelling of predicates for the judge. Particle stripping here
// never changes the vocabulary or alignment used to allow or refuse edits.
const contentWord = /\p{Script=Han}+[가-힣]*|[가-힣]+/gu
const attached = /(?:(?:에서|에게서?|한테|께서|(?:으)?로(?:서|써)?|에)(?:부터|까지)?|부터|까지|처럼|보다|마다|만)(?:만|도)?(?:은|는|도|이|가|을|를|의)?$/u
const inflection = /(?:겠습니다|었습니다|았습니다|습니다|습니까|십시오|으면서|으?려고|으며|거나|지만|면서|도록|는|며|고)$/u

function label(value) {
  if (ending.test(value) || copula.test(value)) return value
  const suffix = attached.exec(value) ?? particle.exec(value)
  if (!suffix?.index) return value
  const stem = value.slice(0, suffix.index)
  if (!/[가-힣]$/u.test(stem)) return stem
  const coda = (stem.charCodeAt(stem.length - 1) - 0xac00) % 28
  const tail = suffix[0]
  // Avoid splitting noun stems and attributive endings at a single syllable.
  if (/^[이을은과]$/u.test(tail) && !coda) return value
  if (/^[가를는와]$/u.test(tail) && coda) return value
  if (/^[께는로]$/u.test(tail) && stem.length === 1) return value
  if (tail === '로' && coda && coda !== 8) return value
  return stem
}

function contentTerm(value) {
  const text = label(value)
  const forms = new Set([value, text])
  if (text === value && text.length > 1) {
    const base = text.replace(inflection, '')
    const predicate = text.replace(ending, '')
    if (!predicate || !text.replace(copula, '')) return null
    if (predicate !== text) forms.add(predicate)
    else if (base && base !== text) forms.add(base.replace(ending, '') || base)
    else if (/(?:니다|니까)$/u.test(text)) {
      for (const form of formsOf(text)) forms.add(form)
    } else if (!/[인임]$/u.test(text)) addBase(forms, text, copula)
  }
  return { text, forms }
}

// Count spellings as well as stems: a bare noun may itself end with a
// syllable that looks like a particle. Count each occurrence only once per key.
function documentWords(parts) {
  const cache = new Map()
  function count(text, counts, words) {
    for (const [value] of text.matchAll(contentWord)) {
      if (!cache.has(value)) cache.set(value, contentTerm(value))
      const term = cache.get(value)
      if (!term) continue
      for (const key of term.forms) counts.set(key, (counts.get(key) ?? 0) + 1)
      words?.push(term)
    }
  }
  const all = new Map()
  for (const part of parts) count(part.text, all)
  return (marked, after) => {
    const kept = new Map()
    count(after, kept)
    const cut = new Map()
    const words = []
    for (const [, span] of marked.matchAll(/⟦([^⟧]*)⟧/gu)) count(span, cut, words)
    const only = []
    const seen = new Set()
    for (const term of words) {
      if (overlaps(term.forms, seen) || overlaps(term.forms, kept)) continue
      // Other pairs must not influence this pair, even in the same portion.
      if ([...term.forms].some(key => all.get(key) > cut.get(key))) continue
      only.push(term.text)
      if (only.length === 8) break
      for (const key of term.forms) seen.add(key)
    }
    return only
  }
}

function factMessage({ kind, before, after }, institution) {
  if (kind === 'name' && before.includes(institution) && !after.includes(institution)) {
    return '기관명이 빠졌습니다. 원래 기관명을 남기십시오.'
  }
  if (kind === 'binding') {
    const i = before.findIndex((value, index) => value !== after[index])
    const old = before[i] ?? 'plain'
    const next = after[i < 0 ? before.length : i] ?? 'plain'
    if (old.startsWith('-') !== next.startsWith('-')) return '문장 끝의 긍정·부정을 원문대로 유지하십시오.'
    const kinds = { request: '요청', duty: '의무', permission: '허용', plan: '계획', done: '완료' }
    const required = kinds[old.replace(/^-/, '')]
    return required ? '원문의 ' + required + ' 표현을 유지하십시오.'
      : '원문에 없는 ' + kinds[next] + ' 표현을 빼십시오.'
  }
  const labels = { number: '수치와 단위', date: '날짜와 시각', name: '이름과 영문 표기',
    quote: '인용 문구', citation: '법령·조문·문서번호', question: '확인할 내용' }
  return '원문과 ' + labels[kind] + ' 항목이 다릅니다. 표기와 순서를 지키십시오.'
}

function changesDictation(before, after, words) {
  const original = dictatedSpans(before, words)
  if (!original.length) return false
  const proposed = dictatedSpans(after, words)
  return original.length !== proposed.length || original.some((span, i) => span.text !== proposed[i].text)
}

function unsafeChange(place, text, names, institution, dictatedWords) {
  if (/[⟦⟧]/u.test(place.text) || /[⟦⟧]/u.test(text)) return 'place'
  if (text === place.text) return 'no-change'
  if (text.length > 4000 || Buffer.byteLength(text) > 16384) return 'too-long'
  if (text && (!text.trim() || /[\u0000-\u0008\u000a-\u001f]/u.test(text))) return 'place'
  if (changesDictation(place.text, text, dictatedWords)) return 'place'
  const words = wordChange(place, text)
  if (typeof words === 'string') return words
  const [change] = compareFacts(place.text, text, { names }).differences
  if (change) return { reason: change.kind, message: factMessage(change, institution) }

  const a = protectedValues(place.text, protectedSpans(place.text, names))
  const b = protectedValues(text, protectedSpans(text, names))
  if (a.length !== b.length || a.some((v, i) => v !== b[i])) return 'place'
  const originals = fixedSpans(place.text, place.fixed).sort((x, y) => x.index - y.index)
  const replacements = fixedSpans(text, place.fixed).sort((x, y) => x.index - y.index)
  if (originals.length !== replacements.length || originals.some((v, i) => v.text !== replacements[i].text)) return 'place'
  return words
}

function newFinding(before, after) {
  const remaining = new Map()
  function key(hit) {
    return JSON.stringify([hit.rule, location(hit.where), hit.text])
  }

  for (const hit of before) remaining.set(key(hit), (remaining.get(key(hit)) ?? 0) + 1)
  for (const hit of after) {
    // The one summary moves when its first nonstandard character is removed.
    if (hit.rule === 'exchange-charset' && before.some(old => old.rule === hit.rule
      && [...hit.text].every(char => old.text.includes(char)))) continue
    const n = remaining.get(key(hit))
    if (!n) return hit
    remaining.set(key(hit), n - 1)
  }
  return false
}

function processEdit(state, item) {
  const { at, t } = item
  const entry = state.places.get(at)
  if (typeof at !== 'string' || !entry) return 'place'
  if (state.seen.has(at)) return 'twice'
  if (state.result.read.includes(entry.portion)) return 'place'
  state.seen.add(at)
  const place = entry.place
  const p = state.writable.get(at)
  if (!p || p.text !== place.text || !Array.isArray(place.findings) || !Array.isArray(place.fixed)) return 'place'
  const fields = t === 'keep' ? ['at', 't', 'why'] : ['at', 't', 'text', 'rule']
  if (Object.keys(item).some(k => !fields.includes(k))) return 'place'
  if (t === 'keep' && place.findings.length && ['name', 'quote', 'term', 'fact'].includes(item.why)) {
    state.result.kept.push({ at, why: item.why })
    return null
  }
  if (t !== 'fix' || typeof item.text !== 'string') return 'place'
  if (typeof item.rule !== 'string' || !/^S(?:0[1-9]|10)$/u.test(item.rule)) return 'rule'
  const change = unsafeChange(place, item.text, state.names, state.result.model.institution?.name, state.options.dictated)
  if (typeof change === 'string' || change.reason) return change
  const reason = tryReplacement(state, p, place, item.text, item.rule)
  if (reason) return reason
  const { portion } = entry
  const pairs = state.pairs.get(portion)
  const pair = portion * 100 + pairs.length + 1
  state.only ??= documentWords(state.parts)
  const only = state.only(change.marked, item.text)
  pairs.push({ pair, marked: change.marked, after: item.text, added: change.added, only })
  state.result.edits.push({ pair, portion, at, rule: item.rule, before: place.text, after: item.text })
  return null
}

function windowFor(state, p) {
  const index = state.parts.indexOf(p)
  let start = index
  let end = index + 1
  // One paragraph supplies at least one sentence unless empty. A deletion
  // can change the connective count in each of the next window - 1 sentences.
  for (const step of [-1, 1]) {
    let remaining = state.radius
    for (let i = index + step; remaining && state.parts[i]?.flow; i += step) {
      if (state.parts[i].text.trim()) remaining--
      if (step === -1) start = i
      else end = i + 1
    }
  }
  return { index, start, end }
}

function size(value) {
  return Buffer.byteLength(JSON.stringify(value))
}

function rejection(hit) {
  return { reason: 'new-finding', message: hit.rule + ' 지적이 생겼습니다. ' + hit.message }
}

function checkWindow(state, start, end, outline) {
  const window = state.parts.slice(start, end)
  return checkPassages(state.result.model, { ...state.options, local: true }, window, outline ? state.parts : window)
}

function tryReplacement(state, p, place, text, rule) {
  const model = state.result.model
  const { index, start, end } = windowFor(state, p)
  // Only list markers, attachments, and deletion can restructure distant lines.
  const marker = /^\s*(?:[가-힣\dⅠ-Ⅻ]+[.)]|\(|[①-⑳㉮-㉻□○ㆍ-]|붙임|별첨)|끝\.?\s*$/u
  const outline = !text || marker.test(p.text) || marker.test(text)
  const before = checkWindow(state, start, end, outline)
  const local = before.filter(hit => location(hit.where) === location(p.where))
  const block = text ? -1 : model.body?.findIndex(b => b.id === p.where.block)
  if (!text && !(block >= 0)) return 'place'
  const removed = model.body?.[block]
  const change = text ? size(text) - size(p.text) : -size(removed) - Number(model.body.length > 1)
  if (state.size + change > 2 * 1024 * 1024) return 'too-long'
  if (!replace(model, p, text)) return 'place'
  if (text) p.text = text
  else state.parts.splice(index, 1)
  const after = checkWindow(state, start, text ? end : end - 1, outline)
  const added = newFinding(before, after)
  // Each first-gate check uses the same unedited document.
  if (added || state.pairs) {
    if (text) {
      replace(model, p, place.text)
      p.text = place.text
    } else {
      model.body.splice(block, 0, removed)
      state.parts.splice(index, 0, p)
    }
    return added ? rejection(added) : null
  }
  state.size += change
  if (text) state.baseline.set(location(p.where), { p, place, local })
  state.result.edited.push({ at: place.at, rule, before: place.text, after: text })
  return null
}

function verifyEdits(state) {
  const { result, baseline } = state
  if (!result.edited.length) return
  const current = new Map()
  for (const hit of checkModel(result.model, state.options)) {
    const key = location(hit.where)
    if (!baseline.has(key) || hit.rule === 'exchange-charset') continue
    if (!current.has(key)) current.set(key, [])
    current.get(key).push(hit)
  }
  for (const [key, hits] of current) {
    const { p, place, local } = baseline.get(key)
    const added = newFinding(local, hits)
    if (!added) continue
    replace(result.model, p, place.text)
    result.edited = result.edited.filter(e => e.at !== p.at)
    result.rejected.push({ at: p.at, ...rejection(added) })
  }
}

const messages = {
  'not-judged': '유효한 판정이 없어 원문을 유지했습니다.',
  place: '수정할 수 없는 위치이거나 보호된 문구가 바뀌었습니다. 원문과 답변을 확인하십시오.',
  twice: '같은 위치에 수정안을 한 번만 보내십시오.',
  'too-long': '수정안의 길이가 한도를 넘습니다. 문장을 줄이십시오.',
  'no-change': '수정안이 원문과 같습니다.',
  rule: '수정한 문체 항목을 S01부터 S10까지의 번호로 적으십시오.',
  'new-word': '원문이나 허용된 대안에 없는 단어를 빼십시오.',
  order: '원문의 단어 순서와 사용 횟수를 지키십시오.',
}

function refused(at, reason) {
  if (typeof reason !== 'string') return { at, ...reason }
  return { at, reason, message: messages[reason] }
}

function closePortion(state, item) {
  if (Object.keys(item).some(key => !['t', 'portion', 'read'].includes(key))) return
  const part = state.portions.get(item.portion)
  if (!part || !Number.isInteger(item.read) || item.read <= 0 || state.result.read.includes(item.portion)) return
  // Pass the portion number, never the writer's estimate, to the place counter.
  const actual = part.places.length
  if (Math.abs(actual - item.read) > Math.max(2, actual / 10)) return
  state.result.read.push(item.portion)
}

function prepare(model, result, options) {
  const parts = modelPassages(model, options.map)
  const rules = options.rules?.rules ?? options.rules ?? []
  const radius = Math.max(0, ...rules.filter(r => r.check === 'connective').map(r => r.params.window - 1))
  return {
    options: { ...options, dictated: options.dictated ?? dictated(options.given),
      supported: typeof options.given === 'string' ? evidence(options.given) : null },
    result, seen: new Set(), names: modelNames(model), parts, radius,
    size: size(model), baseline: new Map(), writable: writable(model, options.map, parts),
  }
}

/** @typedef {{pair:number,portion:number,at:string,rule:string,before:string,after:string}} Edit */
/** @typedef {{key:string,portion:number,portions:number,pairs:object[]}} Review */

/**
 * @param {object} model
 * @param {string} ndjson
 * @param {{rules?:object[],portions?:Portion[],map?:object,given?:string,dictated?:string[]}} options
 * @returns {{reviews:Review[],edits:Edit[],kept:object[],rejected:object[],read:number[]}}
 */
export function checkEdits(model, ndjson, options = {}) {
  const result = { reviews: [], edits: [], kept: [], rejected: [], read: [] }
  if (typeof ndjson !== 'string' || !ndjson.trim()) return result
  try {
    const state = prepare(model, { ...result, model: structuredClone(model) }, options)
    state.portions = new Map()
    state.places = new Map()
    state.pairs = new Map()
    for (const part of options.portions ?? []) {
      if (!Number.isInteger(part.portion) || part.portion < 1 || part.portion > 8) continue
      state.portions.set(part.portion, part)
      state.pairs.set(part.portion, [])
      for (const place of part.places) state.places.set(place.at, { place, portion: part.portion })
    }
    for (const line of ndjson.split(/\r?\n/u)) {
      if (!line.trim()) continue
      let item
      try {
        item = JSON.parse(line)
      } catch {
        continue
      }
      if (item?.t === 'done') {
        closePortion(state, item)
        continue
      }
      const at = typeof item?.at === 'string' ? item.at.slice(0, 200) : ''
      const reason = Buffer.byteLength(line) > 16384 ? 'too-long' : processEdit(state, item ?? {})
      if (reason) result.rejected.push(refused(at, reason))
    }
    const prefix = createHash('sha256').update(JSON.stringify(model))
    for (const [portion, pairs] of state.pairs) {
      if (!pairs.length) continue
      const key = prefix.copy().update(JSON.stringify(pairs)).digest('hex').slice(0, 12)
      result.reviews.push({ key, portion, portions: state.portions.get(portion).portions, pairs })
    }
  } catch {
    result.edits = []
    result.reviews = []
    result.rejected.push(refused('', 'place'))
  }
  return result
}

const losses = new Set(['fact', 'property', 'group', 'condition', 'limit', 'actor', 'place',
  'time', 'step', 'reason', 'negation', 'certainty', 'doubt'])

function validVerdict(item) {
  if (item.t !== 'verdict' || Object.keys(item).length !== 5 || !Number.isInteger(item.pair)) return false
  if (typeof item.why !== 'string' || !/[^\p{C}\s]/u.test(item.why) || [...item.why].length > 60) return false
  return item.say === 'drop' ? item.lost === null : item.say === 'keep' && losses.has(item.lost)
}

/** @returns {{verdicts:object[], keys:string[]}} */
export function parseVerdicts(ndjson) {
  const choices = new Map()
  const closed = new Map()
  if (typeof ndjson !== 'string') return { verdicts: [], keys: [] }
  for (const line of ndjson.split(/\r?\n/u)) {
    if (!line.trim()) continue
    let item
    try {
      item = JSON.parse(line)
    } catch {
      const id = /"pair"\s*:\s*(\d+)/u.exec(line)
      if (id) choices.set(Number(id[1]), null)
      continue
    }
    // JSON.parse silently overwrites duplicate keys. Both records are flat.
    const fields = line.replace(/"(?:[^"\\]|\\.)*"/gu, '').split(':').length - 1
    if (item?.t === 'done' && Number.isInteger(item.portion)) {
      const valid = !closed.has(item.portion) && item.portion >= 1 && item.portion <= 8
        && fields === 4 && Object.keys(item).length === 4 && Number.isInteger(item.pairs) && item.pairs > 0 && item.pairs <= 80
        && typeof item.key === 'string' && /^[a-f0-9]{12}$/u.test(item.key)
      closed.set(item.portion, valid ? item.key : null)
      continue
    }
    const pair = item?.pair
    if (!Number.isInteger(pair) || pair < 101 || pair > 880 || pair % 100 < 1 || pair % 100 > 80) continue
    const valid = fields === 5 && !choices.has(pair) && !closed.has(Math.floor(pair / 100)) && validVerdict(item)
    choices.set(pair, valid ? item : null)
  }
  return { verdicts: [...choices.values()].filter(Boolean), keys: [...closed.values()].filter(Boolean) }
}

function decision(state, edit, verdict) {
  if (!verdict) return 'not-judged'
  if (verdict.say === 'keep') {
    const why = redact(verdict.why.replace(/[\p{C}\s]+/gu, ' ').trim())
    return { reason: 'lost', message: '빠지는 내용이 있습니다: ' + [...why].slice(0, 60).join('') }
  }
  const p = state.writable.get(edit.at)
  if (!p || p.text !== edit.before || typeof edit.after !== 'string') return 'place'
  if (changesDictation(edit.before, edit.after, state.options.dictated)) return 'place'
  if (state.seen.has(edit.at)) return 'twice'
  state.seen.add(edit.at)
  return tryReplacement(state, p, { at: edit.at, text: edit.before }, edit.after, edit.rule)
}

/**
 * @param {object} model
 * @param {ReturnType<typeof checkEdits>} checked
 * @param {string} verdicts
 * @param {{rules?:object[],map?:object,given?:string,dictated?:string[]}} options
 */
export function applyEdits(model, checked, verdicts, options = {}) {
  const result = { model, edited: [], kept: [], rejected: [], read: [], judged: [] }
  try {
    result.kept = [...checked.kept]
    result.rejected = [...checked.rejected]
    result.read = [...checked.read]
    const choices = new Map(parseVerdicts(verdicts).verdicts.map(v => [v.pair, v]))
    const pairs = new Map()
    const judged = new Set(result.read)
    for (const review of checked.reviews) {
      for (const pair of review.pairs) pairs.set(pair.pair, pair)
      if (review.pairs.every(p => choices.has(p.pair))) judged.add(review.portion)
      else judged.delete(review.portion)
    }
    result.judged = [...judged].sort((a, b) => a - b)
    if (!checked.edits.length) return result
    const state = prepare(model, result, options)
    result.model = structuredClone(model)
    for (const edit of checked.edits) {
      const pair = pairs.get(edit.pair)
      const matched = pair && pair.after === edit.after && pair.marked.replace(/[⟦⟧]/gu, '') === edit.before
      const reason = decision(state, edit, matched && choices.get(edit.pair))
      if (reason) result.rejected.push(refused(edit.at, reason))
    }
    verifyEdits(state)
    if (!result.edited.length) result.model = model
  } catch {
    result.model = model
    result.edited = []
    result.judged = []
    result.rejected.push(refused('', 'place'))
  }
  return result
}
