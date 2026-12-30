import { readFileSync } from 'node:fs'
import { applyEdits, checkEdits, prosePortions } from '../../skills/ultra-ai-doc-maker/lib/rules/edit.mjs'
import { loadRules } from '../../skills/ultra-ai-doc-maker/lib/rules/engine.mjs'

export const cases = JSON.parse(readFileSync(new URL('style-cases.json', import.meta.url)))
export const styles = loadRules(JSON.parse(readFileSync(new URL('../../skills/ultra-ai-doc-maker/data/style.json', import.meta.url))))

export function makeRule(check, id = 'R003', params = {}) {
  return {
    id, check, institutions: [], group: 'rule', title: '시험 항목', severity: 'error', params,
    scope: ['central', 'local', 'education', 'military'], types: [], kordoc: [], fix: false,
    source: { name: '시험용 근거', place: '시험 항목', url: 'https://example.invalid/', effective: '2026-01-01' },
  }
}

export function model(text = '대상 시설을 점검합니다.', patch = {}) {
  return {
    v: 1, type: 'letter', title: '시설 점검 요청', institution: { name: '가온시', kind: 'local', id: null },
    form: null, head: { to: ['해든군수(시설과장)'], via: '' },
    body: [{ t: 'para', id: 'b', text }], attachments: [],
    foot: {
      sender: '가온시장', zip: '00000', address: '가온시 새길 12', site: 'https://gaon.example.invalid',
      phone: '000-0000-0000', fax: '000-0000-0000', email: 'office@gaon.example.invalid',
      cooperators: [], disclosure: { level: 'public', reasons: [] },
    },
    meta: { summary: '시설 점검', keywords: ['점검'] },
    info: { date: '2027. 3. 2.', dept: '시설과', contact: '김가온' }, questions: [],
    ...patch,
  }
}

export function paragraph(text, where = 'body') {
  return { kind: 'p', where, text }
}

export function table(...texts) {
  const cells = texts.map((s, c) => ({ r: 0, c, rs: 1, cs: 1, content: [typeof s === 'string' ? paragraph(s) : s] }))
  return { kind: 'table', where: 'body', rows: 1, cols: cells.length, cells }
}

export function reading(content, properties = model().meta, layout = { pages: [], fonts: [] }) {
  return { content, unread: [], properties, layout }
}

export function lines(...texts) {
  return texts.map(s => typeof s === 'string' ? paragraph(s) : s)
}

export function withBody(...texts) {
  return model('', { body: texts.map((text, i) => ({ id: 'b' + i, t: 'para', text })) })
}

/** Stand in for a judge with a known answer. No engine or network is involved. */
export function judgeEdits(doc, ndjson, options, lost = null) {
  const checked = checkEdits(doc, ndjson, options)
  const lines = checked.edits.map(({ pair }) => JSON.stringify({
    t: 'verdict', pair, say: lost ? 'keep' : 'drop', lost, why: lost ? '내용이 달라집니다.' : '꾸밈말입니다.',
  }))
  return applyEdits(doc, checked, lines.join('\n'), options)
}

export function proposal(before, text, lost = 'fact') {
  const doc = model(before)
  const { portions } = prosePortions(doc, [], { rules: styles })
  const line = JSON.stringify({ t: 'fix', at: 'b', rule: 'S01', text })
  return judgeEdits(doc, line, { portions, rules: styles }, lost)
}
