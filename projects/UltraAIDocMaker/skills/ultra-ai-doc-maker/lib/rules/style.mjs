import { readFileSync } from 'node:fs'

/** @typedef {{text:string, masked:string, start:number}} Sentence */
/** @typedef {{text:string, index:number, message:string, suggest:string|null}} Signal */

export const styleData = JSON.parse(readFileSync(new URL('../../data/style.json', import.meta.url), 'utf8'))
const patterns = new Map()

function regex(source) {
  if (!patterns.has(source)) patterns.set(source, new RegExp(source, 'gu'))
  return patterns.get(source)
}

function matches(text, pattern) {
  return pattern && text.search(regex(pattern)) !== -1
}

/** Mask by UTF-16 code unit, including both halves of a surrogate pair. */
export function mask(text, spans) {
  if (!spans.length) return text
  const result = text.split('')
  for (const { index, text: value } of spans) {
    result.fill('\0', index, index + value.length)
  }
  return result.join('')
}

export function fixedSpans(text, fixed = styleData.fixed) {
  const spans = []
  for (const word of fixed) {
    if (!word) continue
    let index = text.indexOf(word)
    while (index >= 0) {
      spans.push({ index, text: word })
      index = text.indexOf(word, index + word.length)
    }
  }
  return spans
}

/** @returns {Sentence[]} */
export function sentences(text, masked) {
  const result = []
  let start = 0
  function push(end) {
    const part = text.slice(start, end)
    const trimmed = part.trim()
    if (trimmed) {
      const index = start + part.length - part.trimStart().length
      result.push({ start: index, text: trimmed, masked: masked.slice(index, index + trimmed.length) })
    }
    start = end
  }
  for (const match of masked.matchAll(/\n+|[!?！。]+|(?<!\d)\.+(?=\s|$)/gu)) {
    push(match.index + match[0].length)
  }
  push(text.length)
  return result
}

function exception(entry, sentence, params, figure) {
  const { text, masked } = sentence
  if (matches(masked, params.except)) return true
  if (entry.unless === 'project') return false
  if (entry.unless === 'figure') return matches(masked, figure)
  if (entry.unless === 'technical') return matches(masked, figure) || matches(masked, params.technical)
  if (entry.unless === 'source') {
    return matches(masked, figure) || matches(text, params.source) || /[「『《]/u.test(text)
  }
  return entry.unless && matches(masked, params[entry.unless])
}

function signal(params, sentence, match, whole = false) {
  return {
    index: sentence.start + (whole ? 0 : match.index),
    text: whole ? sentence.text : match[0],
    message: params.message,
    suggest: params.suggest ?? null,
  }
}

function longSentence(sentence, params) {
  const visible = sentence.masked.replaceAll('\0', '')
  if ([...visible].length <= params.max || matches(sentence.text, params.exception)) return []
  const cuts = [...sentence.masked.matchAll(regex(params.clause))]
  if (cuts.length < params.min) return []
  const middle = sentence.text.length / 2
  const cut = cuts.reduce((a, b) => Math.abs(a.index - middle) <= Math.abs(b.index - middle) ? a : b)
  const word = sentence.masked.slice(0, cut.index + cut[0].length).trim().split(/[\s\0]+/u).pop()
  const hit = signal(params, sentence, cut, true)
  hit.message = params.message.replace('{cut}', word)
  return [hit]
}

function connective(sentence, params, history) {
  const match = sentence.masked.matchAll(regex(params.pattern)).next().value
  history.push(Boolean(match))
  if (history.length > params.window) history.shift()
  if (!match || history.filter(Boolean).length < params.min) return []
  return [signal(params, sentence, match)]
}

function projectContext(sentence, params, match, figure) {
  if (!matches(match[0], params.project)) return false
  const before = sentence.masked.slice(0, match.index)
  const after = sentence.masked.slice(match.index + match[0].length)
  return matches(sentence.masked, figure) || matches(sentence.masked, params.schedule)
    || matches(before, params.object) || matches(after, params.following)
}

function deletion(params, sentence, match) {
  if (!params.boundary) return signal(params, sentence, match, true)
  const tail = sentence.masked.slice(match.index + match[0].length)
  if (matches(tail, params.purpose)) return signal(params, sentence, match)
  // A coordinated factual clause can precede a stock pledge in the same sentence.
  const boundaries = [...sentence.masked.slice(0, match.index).matchAll(regex(params.boundary))]
  const last = boundaries.at(-1)
  const start = last ? last.index + last[0].length : 0
  return signal(params, sentence, { 0: sentence.text.slice(start), index: start })
}

function phrases(sentence, params, figure) {
  if (params.ending && !matches(sentence.text, params.ending)) return []
  const hits = []
  for (const entry of params.entries) {
    // Only scan for contextual exceptions once a phrase actually occurs.
    let checked = false
    for (const match of sentence.masked.matchAll(regex(entry.pattern))) {
      if (!checked && exception(entry, sentence, params, figure)) break
      checked = true
      const proposal = entry.suggest === undefined ? params : { ...params, suggest: entry.suggest }
      if (!match[0]) continue
      if (match[0].includes('\0') && (!entry.subject || /[“‘「『《"']/u.test(sentence.text))) continue
      if (entry.unless === 'project' && projectContext(sentence, params, match, figure)) continue
      if (entry.whole) {
        const proposed = deletion(proposal, sentence, match)
        if (proposed.text === sentence.text) return [proposed]
        hits.push(proposed)
        continue
      }
      hits.push(signal(proposal, sentence, match))
    }
  }
  return hits
}

/**
 * Consecutive body paragraphs can share a window. Fields and table cells start new ones.
 * @param {object} rule
 * @param {Sentence[]} parts
 * @param {boolean[]} history
 * @returns {Signal[]}
 */
export function styleHits(rule, parts, history = []) {
  return parts.flatMap(part => {
    if (rule.check === 'long-sentence') return longSentence(part, rule.params)
    if (rule.check === 'connective') return connective(part, rule.params, history)
    return phrases(part, rule.params, rule.figure ?? styleData.figure)
  })
}
