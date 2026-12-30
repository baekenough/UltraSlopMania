import test from 'node:test'
import assert from 'node:assert/strict'
import { checkModel, checkContent, loadRules } from '../../skills/ultra-ai-doc-maker/lib/rules/engine.mjs'
import { lookupInstitution, searchInstitutions } from '../../skills/ultra-ai-doc-maker/lib/rules/institutions.mjs'
import { styles, makeRule, model, lines, reading } from './fixture.mjs'

const rows = [
  { id: 'a', name: '가온시 교육청', kind: 'education' },
  { id: 'b', name: '가온시', kind: 'local' },
  { id: 'c', name: '해든군', kind: 'local' },
]
const admin = makeRule('metadata')
const date = makeRule('date-format', 'R013')

test('A12 parsed arrays and style object only, no path interpretation', () => {
  const mix = loadRules([admin], { fixed: ['안내'], figure: '[0-9]', rules: [styles[0]] })
  assert.equal(mix[0].id, 'R003')
  assert.deepEqual(mix[1].fixed, ['안내'])
  assert.equal(mix[1].figure, '[0-9]')
  assert.throws(() => loadRules('rules.json'), TypeError)
  assert.throws(() => loadRules(new URL('file:///style.json')), TypeError)
  assert.throws(() => loadRules([admin], { fixed: [], rules: [admin] }))
})

test('A12 whole names only, NFC and whitespace, partial search with a limit', () => {
  assert.deepEqual(lookupInstitution(' 가 온 시 '.normalize('NFD'), rows), rows[1])
  assert.deepEqual(lookupInstitution('가온시교육청', rows), rows[0])
  assert.equal(lookupInstitution('가온', rows), null)
  assert.equal(lookupInstitution('해든시', rows), null)
  assert.equal(lookupInstitution('해든군청', rows), null)
  assert.equal(lookupInstitution('가온시', rows.concat(rows[1])), null)
  assert.deepEqual(searchInstitutions('가 온 시', 1, rows), [rows[1]])
  assert.deepEqual(searchInstitutions('가온시', 3, rows), [rows[1], rows[0]])
  assert.deepEqual(searchInstitutions('시', 0, rows), [])
  assert.deepEqual(searchInstitutions('든'.normalize('NFD'), 20, rows), [rows[2]])
})

test('A12 institutions, unknown kind and private scope', () => {
  const text = '2027.02.01.'
  const rules = [{ ...date, institutions: ['가 온 시'] }]
  assert.equal(checkModel(model(text, { institution: rows[1] }), { rules })[0].severity, 'error')
  for (const institution of [rows[0], rows[2]]) assert.deepEqual(checkModel(model(text, { institution }), { rules }), [])
  const doc = model(text, { institution: { name: '가온시', id: null, kind: null } })
  const hits = checkModel(doc, { rules })
  assert.equal(hits.find(h => h.rule === 'R013').severity, 'info')
  assert.equal(hits.find(h => h.rule === 'institution-kind').group, 'help')
  assert.deepEqual(checkContent(reading(lines(text)), { rules, model: doc }), hits)
  const privateDoc = model('AI(인공지능)', { institution: { kind: 'private', name: '가온시' } })
  assert.deepEqual(checkModel(privateDoc, { rules: [{ ...makeRule('hangul', 'R086'), scope: ['*'] }] }), [])
  const foreign = checkContent(reading(lines(text)), { rules: [date] })
  assert.equal(foreign.find(h => h.rule === 'R013').severity, 'info')
  assert.ok(foreign.some(h => h.rule === 'institution-kind'))
})

test('A12 file properties take precedence over model metadata, including empty values', () => {
  const options = { model: model(), rules: [admin] }
  const empty = { summary: '', keywords: [] }
  assert.equal(checkContent(reading([], empty), options).length, 2)
  assert.deepEqual(checkContent(reading([]), { ...options, model: model('', { meta: empty }) }), [])
  assert.equal(checkContent(reading([], empty), { rules: [admin], kind: 'local' }).length, 2)
  assert.deepEqual(checkContent(reading([], empty), { rules: [admin], kind: 'public' }), [])
})

test('A12 pages in millimeters, one note on fonts from layout only, optional DOCX layout', () => {
  const pages = [
    { width: 210, height: 297, margins: { top: 30, left: 20, right: 15 } },
    { width: 297, height: 210, margins: { top: 10, left: 20, right: 15 } },
  ]
  const rules = [makeRule('paper', 'R021'), makeRule('margins', 'R069', { margins: { top: 30, left: 20, right: 15 } })]
  const layout = { pages, fonts: ['가온 고딕', '해든 명조', '해든 명조'] }
  const options = { rules, model: model() }
  const hits = checkContent(reading([], model().meta, layout), options)
  assert.deepEqual(hits.map(h => h.rule), ['R021', 'R069', 'font-note'])
  assert.equal(hits[2].severity, 'info')
  assert.ok(hits[2].message.includes('가온 고딕, 해든 명조 글꼴을'))
  assert.deepEqual(checkContent({ content: [], properties: model().meta, unread: [] }, options), [])
  const good = { pages: pages.slice(0, 1), fonts: [] }
  assert.deepEqual(checkContent(reading([], model().meta, good), options), [])
})

test('A13 A20 no style or help from question placeholders, only .hwp attachment titles', () => {
  const label = '혁신적인 계획! 123명🙂'
  const text = '〔확인 필요: ' + label + '〕'
  const doc = model('[[q:period]]', { questions: [{ id: 'period', label, ask: '언제입니까?' }], foot: {}, info: {} })
  const opts = { model: doc, rules: styles, given: '' }
  assert.deepEqual(checkContent(reading(lines(text)), opts), [])
  assert.deepEqual(checkModel(doc, opts), [])
  assert.deepEqual(checkModel(model(text, { foot: {}, info: {} }), opts), [])
  const foreign = checkContent(reading(lines(text)), { rules: styles, kind: 'local', type: 'letter', given: '' })
  assert.deepEqual(foreign.map(hit => hit.rule), ['printed-text'])
  for (const title of ['계획.hwpx', '계획.hwp 사본', '자료.hwp.pdf', '자료.HWP']) {
    const m = model('참고 파일.hwp', { attachments: [{ title, count: 1, unit: '부' }] })
    assert.equal(checkModel(m, { rules: [] }).length, Number(title === '자료.HWP'))
  }
})
