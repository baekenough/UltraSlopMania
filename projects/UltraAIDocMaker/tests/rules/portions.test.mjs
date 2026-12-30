import test from 'node:test'
import assert from 'node:assert/strict'
import { model, styles, withBody, judgeEdits } from './fixture.mjs'
import { prosePortions, editPlaces } from '../../skills/ultra-ai-doc-maker/lib/rules/edit.mjs'
import { checkModel } from '../../skills/ultra-ai-doc-maker/lib/rules/engine.mjs'
import { styleData } from '../../skills/ultra-ai-doc-maker/lib/rules/style.mjs'

const rules = styles

function body(...texts) {
  const doc = withBody(...texts)
  doc.title = ''
  doc.meta.summary = ''
  return doc
}

function prepare(doc, answers = [], map) {
  return prosePortions(doc, checkModel(doc, { rules, map }), { rules, map, answers })
}

function apply(doc, lines, { portions = prepare(doc).portions, map } = {}) {
  return judgeEdits(doc, lines.map(line => typeof line === 'string' ? line : JSON.stringify(line)).join('\n'),
    { rules, portions, map })
}

function fix(at, text, rule = 'S01') {
  return { t: 'fix', at, text, rule }
}

function done(portion, read) {
  return { t: 'done', portion, read }
}

for (const n of [80, 81, 640, 641, 703]) {
  test('A21 portions preserve order and count unsent places at ' + n, () => {
    const doc = body(...Array(n).fill('책을 읽습니다.'))
    const { places, portions } = prepare(doc)
    const count = Math.min(8, Math.ceil(n / 80))
    assert.equal(places, n)
    assert.equal(portions.length, count)
    for (const [i, part] of portions.entries()) {
      assert.equal(part.portion, i + 1)
      assert.equal(part.portions, count)
      assert.equal(part.places.length, Math.min(80, n - i * 80))
      assert.equal(part.places[0].at, 'b' + i * 80)
    }
    if (n > 640) {
      assert.equal(apply(doc, [fix('b640', '')], { portions }).rejected[0].reason, 'place')
    }
  })
}

for (const n of [4000, 6000, 6001]) {
  test('A21 whole places and characters at ' + n, () => {
    const texts = ['가'.repeat(4000)]
    if (n > 4000) texts.push('나'.repeat(n - 4000))
    const { places, portions } = prepare(body(...texts))
    assert.equal(portions.length, n > 6000 ? 2 : 1)
    assert.equal(places, texts.length)
    assert.deepEqual(portions.flatMap(p => p.places.map(v => v.text)), texts)
  })
}

test('A21 all protected places and user answers stay out, partial spans appear once in text order', () => {
  const text = '“열람”과 「자료 관리 규칙」 제8조를 가온시에서 다음과 같이 새 안내판에 새 안내판과 함께 표시합니다.'
  const doc = body(text, '전체 답변입니다.', '가온시', '[[q:when]] 안내', '〔확인 필요: 시간〕 안내',
    '‘공람’', '다음과 같이', 'kimgaon@example.invalid에 문의합니다.', '시설 점검', '담당 부서')
  const findings = [{ rule: 'R094', group: 'rule', where: { block: 'b9' } }]
  const answers = ['새 안내판', '전체 답변입니다.']
  const result = prosePortions(doc, findings, { rules, answers })
  assert.deepEqual(result, { places: 2, portions: [
    { portion: 1, portions: 1, type: 'letter', institution: '가온시', places: [
      { at: 'b0', text, fixed: ['“열람”', '「자료 관리 규칙」', '제8조', '가온시', '다음과 같이', '새 안내판'], findings: [] },
      { at: 'b8', text: '시설 점검', fixed: [], findings: [] },
    ] },
  ] })
  const change = apply(doc, [fix('b0', text.replace('새 안내판에 ', ''))], result)
  assert.equal(change.rejected[0].reason, 'place')
  assert.deepEqual(prepare(body('‘도서’', '가온시', '자료'), ['자료']), { places: 0, portions: [] })
})

test('A21 send only the four hint fields, keep the page view and accept unflagged prose', () => {
  const doc = body('획기적인 사업입니다.', '봄을 닮은 고운 소식을 알립니다.', '봄빛 같은 소식을 알립니다.')
  const hits = checkModel(doc, { rules })
  const { portions } = prepare(doc)
  const page = editPlaces(doc, hits, { rules })
  assert.deepEqual(page.map(p => p.at), ['b0'])
  assert.deepEqual(page[0].findings[0].where, { block: 'b0' })
  assert.deepEqual(Object.keys(portions[0].places[0].findings[0]).sort(), ['message', 'rule', 'suggest', 'text'])
  const result = apply(doc, [
    { t: 'keep', at: 'b0', why: 'term' }, { t: 'keep', at: 'b1', why: 'term' },
    fix('b2', '소식을 알립니다.'), done(1, 3),
  ], { portions })
  assert.deepEqual(result.kept, [{ at: 'b0', why: 'term' }])
  assert.deepEqual(result.edited, [{ at: 'b2', before: doc.body[2].text, after: '소식을 알립니다.', rule: 'S01' }])
  assert.deepEqual(result.read, [1])
  assert.equal(result.rejected[0].reason, 'place')
  assert.match(result.rejected[0].message, /[가-힣]/u)
})

test('A21 close portions independently and retain complete lines after an interrupted edit', () => {
  const doc = body(...Array(81).fill('따스한 마음으로 안내합니다.'))
  const first = fix('b0', '안내합니다.')
  const last = fix('b80', '안내합니다.')
  const result = apply(doc, [first, done(1, 80), done(1, 80), last, done(2, 1)])
  assert.deepEqual(result.read, [1, 2])
  assert.deepEqual(result.edited.map(item => item.at), ['b0', 'b80'])
  const part = apply(doc, [first, done(1, 71), last, done(2, 1), '{"t":"fix",'])
  assert.deepEqual(part.read, [2])
  assert.equal(part.edited.length, 2)
  assert.deepEqual(apply(doc, [first]).read, [])
  assert.deepEqual(apply(doc, [done(3, 1), done('1', 80), done(2, '1'), done(1, -1), { t: 'done' }]).read, [])
  assert.equal(apply(doc, [done(1, 80), first]).edited.length, 0)
})

test('A21 missing, foreign and malformed rules are refused with messages', () => {
  const doc = body(...Array(8).fill('가을빛으로 물든 행사를 엽니다.'))
  const lines = ['', 'S00', 'S11', 'R011', 5, ['S01'], 's01'].map((rule, i) => fix('b' + i, '행사를 엽니다.', rule))
  lines.push({ t: 'fix', at: 'b7', text: '행사를 엽니다.' })
  const result = apply(doc, lines)
  assert.equal(result.rejected.length, 8)
  assert.ok(result.rejected.every(r => r.reason === 'rule' && r.message.includes('S01')))
})

test('A21 title, summary, table cells and filled text cannot be erased', () => {
  const text = '눈부신 출발'
  const doc = model('', { title: text, meta: { summary: text }, body: [
    { t: 'table', id: 't', head: [text], rows: [[text]], caption: text },
  ] })
  const options = prepare(doc)
  assert.deepEqual(options.portions[0].places.map(p => p.at), ['title', 't:0:0', 'summary'])
  const result = apply(doc, options.portions[0].places.map(p => fix(p.at, '')), options)
  assert.deepEqual(result.rejected.map(r => r.reason), ['place', 'place', 'place'])
  assert.deepEqual(result.model, doc)
  const form = model('', { type: 'form', meta: {}, body: [], form: {
    id: 'F0000', values: { note: text, time: text, sign: text },
  } })
  const map = { fields: [{ key: 'note', kind: 'text', action: 'put' },
    { key: 'time', kind: 'date', action: 'put' }, { key: 'sign', kind: 'human', action: 'none' }] }
  const { portions } = prepare(form, [], map)
  assert.deepEqual(portions[0].places.map(p => p.at), ['value:note'])
  assert.equal(apply(form, [fix('value:note', '')], { portions, map }).rejected[0].reason, 'place')
})

test('A21 the free list is closed and conditional substitutions cannot introduce an ungrounded fact', () => {
  const free = new Set(['하', '되', '있'])
  for (const stem of styleData.plain.free) {
    assert.ok(free.has(stem), stem)
    assert.doesNotMatch(stem, /늘|줄|많|적|면제|부과|권고|명령|상위|하위|선택|먼저|나중/u)
  }
  for (const [from, replacements] of Object.entries(styleData.plain.for)) {
    for (const stem of replacements) {
      if (free.has(stem)) continue
      const answer = apply(body('행사 안내'), [fix('b0', '행사 ' + stem)])
      assert.equal(answer.rejected[0]?.reason, 'new-word', from + ' → ' + stem)
    }
  }
  const doc = body('시간 절감과 비용 검토', '행사 안내')
  assert.equal(apply(doc, [fix('b0', '시간 비용 줄이')]).rejected[0].reason, 'order')
  assert.equal(apply(doc, [fix('b1', '행사 계획')]).rejected[0].reason, 'new-word')
})
