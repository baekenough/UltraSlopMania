import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { normaliseModel } from '../../skills/ultra-ai-doc-maker/lib/core/normalise.mjs'
import { checkModel, checkContent, loadRules } from '../../skills/ultra-ai-doc-maker/lib/rules/engine.mjs'
import { composeHwpx } from '../../skills/ultra-ai-doc-maker/lib/hwpx/compose.mjs'
import { readHwpxContent } from '../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs'
import { model, withBody, reading, lines, table, paragraph } from './fixture.mjs'

const data = JSON.parse(readFileSync(new URL('../../skills/ultra-ai-doc-maker/data/rules.json', import.meta.url)))
const ids = ['R017', 'R074']
const rules = loadRules(data).filter(r => ids.includes(r.id))
const formal = ['letter', 'internal', 'announcement']
const narrative = ['press', 'plan', 'report', 'minutes']
const message = '지급하거나 계약하는 금액이면 한글을 함께 적을 수 있습니다'
const amount = '84,000원'
const full = '금84,000원(금팔만사천원)'

function money(hits) {
  return hits.filter(h => ids.includes(h.rule))
}

function check(doc, options = {}) {
  return money(checkModel(doc, { rules, ...options }))
}

function variants(doc, options = {}) {
  const file = reading(lines(...doc.body.map(b => b.text)), doc.meta)
  return [check(doc, options), money(checkContent(file, { model: doc, rules, ...options })),
    money(checkContent(file, { kind: doc.institution.kind, type: doc.type, rules, ...options }))]
}

function help(hit, id = 'R017') {
  assert.deepEqual([hit.rule, hit.group, hit.severity, hit.message, hit.suggest], [id, 'help', 'info', message, null])
  assert.deepEqual(hit.source, rules.find(r => r.id === id).source)
}

for (const [kind, id, fixed] of [['local', 'R017', full], ['election', 'R074', full.replace('금8', '금 8')]]) {
  for (const type of [...narrative, ...formal]) {
    test('A12 descriptive and fixed amounts in ' + type + ' for ' + id, () => {
      const institution = { name: '가온시', kind }
      for (const label of ['전체 예산은 ', '계약 금액은 ']) {
        const doc = model(label + amount, { type, institution })
        for (const hits of variants(doc)) {
          assert.equal(hits.length, 1)
          if (formal.includes(type) && label.startsWith('계약')) {
            assert.deepEqual([hits[0].rule, hits[0].group, hits[0].severity, hits[0].suggest], [id, 'rule', 'error', fixed])
            assert.ok(hits[0].message.includes(fixed))
          } else help(hits[0], id)
        }
        for (const correct of [fixed, '84,000원(팔만사천 원)']) {
          const paired = model(label + correct, { type, institution })
          for (const hits of variants(paired)) assert.deepEqual(hits, [])
        }
      }
    })
  }

  test('A12 no trailing digits or imported lint from a mixed amount for ' + id, () => {
    for (const type of [...narrative, ...formal]) {
      const doc = withBody('지급액 9,800만 원', '계약액 2억 7천만 원', '4만 350원을 지급합니다.',
        '지급액 8만500원', '계약액 3억 4만 2,000원', '계약액 0.5억 원', '수당 1억 250원으로 계약을 체결합니다.')
      doc.type = type
      doc.institution.kind = kind
      const lint = [{ rule: 'MONEY_NO_HANGUL', line: 3, match: '350원', suggest: '금350원(금삼백오십원)' }]
      for (const hits of variants(doc, { lint })) assert.deepEqual(hits, [])
      const single = model('계약액 5만 350원, 사업비 350원', { type, institution: doc.institution })
      const hits = check(single)
      assert.equal(hits.length, 1)
      help(hits[0], id)
      assert.equal(hits[0].text, '350원')
    }
  })
}

test('A12 fixed payments follow the core recogniser, including plans, ranges, and estimates', () => {
  const samples = ['지급금 12,000원', '지급 금액은 금13,000원', '계약 대금 14,000원', '15,000원을 지급합니다.',
    '16,000원으로 계약을 체결합니다.', '계약금 17,000원', '18,000원을 지급하기로 했습니다.',
    '사업비 19,000원', '지급액 20,000원 이하', '지급액 21,000원부터', '지급액 22,000원 미만',
    '지급액은 약 23,000원', '예상 계약액 24,000원', '계약액 25,000원 이내', '지급액 26,000원 지급 예정',
    '최대 27,000원을 지급합니다.', '28,000원 상당', '지급액 29,000원~30,000원', '수당 31,000원을 지급할 계획입니다.']
  for (const type of formal) {
    const doc = withBody(...samples)
    doc.type = type
    const candidate = structuredClone(doc)
    candidate.institution.kind = null
    const reference = normaliseModel(candidate, rules).issues.filter(h => h.rule === 'R017').map(h => h.where.path)
    const hits = check(doc)
    assert.equal(reference.length, 7)
    assert.deepEqual(hits.filter(h => h.severity === 'error').map(h => 'body[' + h.where.block.slice(1) + '].text'), reference)
    assert.equal(hits.length, samples.length + 1)
    for (const hit of hits.filter(h => h.severity !== 'error')) help(hit)
  }
})

test('A12 repeats count once, the payment takes priority and a correct reading covers either order', () => {
  const description = '사업비 84000원'
  const payment = '계약액 ' + amount
  const paired = '지급액 ' + full
  for (const texts of [[description, payment, payment], [payment, description, payment]]) {
    const doc = withBody(...texts)
    const hits = check(doc)
    assert.deepEqual(hits.map(h => [h.where.block, h.severity]), [['b' + texts.indexOf(payment), 'error']])
    for (const entries of [[paired, ...texts], [...texts, paired]]) {
      for (const result of variants(withBody(...entries))) assert.deepEqual(result, [])
    }
  }
  for (const hits of variants(withBody(description, '예산 ' + amount, '추정액 84,000 원'))) {
    assert.equal(hits.length, 1)
    help(hits[0])
  }
  const conflict = check(withBody(paired, '계약액 금84,000원(금팔만원)'))
  assert.equal(conflict.length, 1)
  assert.equal(conflict[0].suggest, full)
  assert.equal(conflict[0].where.block, 'b1')
  const large = check(withBody('지급액 9007199254740992원', '지급액 9007199254740993원'))
  assert.equal(large.length, 2)
})

test('A12 the raw lint adapter cannot restore money proposals or repeat a finding', () => {
  for (const type of ['press', 'letter']) {
    const doc = model('지급액 ' + amount, { type })
    const lint = rules[0].kordoc.map(rule => ({ rule, match: amount, suggest: full, line: 4 }))
    for (const hits of variants(doc, { lint })) {
      assert.equal(hits.length, 1)
      if (type === 'press') help(hits[0])
      else assert.equal(hits[0].severity, 'error')
    }
  }
})

test('A12 choose one rule when the institution is unknown and keep all other scopes', () => {
  for (const kind of [null, 'private', 'public']) {
    const doc = model('연간 예산 ' + amount, { type: 'minutes', institution: { name: '가온시', kind } })
    const hits = check(doc)
    assert.equal(hits.length, kind === null ? 1 : 0)
    if (!kind) help(hits[0])
  }
  const form = model('', { type: 'form', form: { values: { price: amount } }, body: [] })
  assert.deepEqual(check(form).map(h => [h.where.field, h.severity]), [['form.values.price', 'error']])
  assert.deepEqual(money(checkContent(reading(lines('지급액 1,000원')), { model: form, rules })), [])
})

test('A12 recognize payment columns and two-cell rows in the model and produced file', async () => {
  const doc = withBody('집행 계획을 알립니다.')
  doc.body.push({ t: 'heading', id: 'h', level: 1, text: '지급액 11,000원' },
    { t: 'table', id: 'a', head: ['항목', '지급액', '예상 지급액'], caption: '지급액 12,000원',
      rows: [['점검비', '13,000원', '14,000원'], ['운송비', '2만 100원', '15,000원']], align: ['left', 'right', 'right'] },
    { t: 'table', id: 'b2', head: ['항목', '금액'], rows: [['계약 금액', '16,000원']], align: ['left', 'right'] })
  const before = structuredClone(doc)
  const { bytes } = await composeHwpx(doc)
  const printed = await readHwpxContent(bytes)
  for (const hits of [check(doc), money(checkContent(printed, { rules, model: doc }))]) {
    assert.deepEqual(hits.filter(h => h.severity === 'error').map(h => h.text), ['13,000원', '16,000원'])
    assert.deepEqual(hits.filter(h => h.group === 'help').map(h => h.text), ['11,000원', '12,000원', '14,000원', '15,000원'])
  }
  assert.deepEqual(doc, before)
  const raw = table('분류', '계약금액')
  raw.rows = 2
  raw.cells.push({ r: 1, c: 0, content: [paragraph('재료비')] }, { r: 1, c: 1, content: [paragraph('18,000원')] })
  const hits = money(checkContent(reading([raw, table('지급액', '19,000원')]), { rules, kind: 'local', type: 'letter' }))
  assert.deepEqual(hits.map(h => [h.text, h.severity]), [['18,000원', 'error'], ['19,000원', 'error']])
})

test('A12 money rules distinguish the handbook principle from the scope of this tool', () => {
  for (const rule of rules) {
    assert.match(rule.text, /편람/u)
    assert.match(rule.text, /원칙/u)
    assert.match(rule.text, /프로그램/u)
    assert.match(rule.text, /지급/u)
    assert.match(rule.text, /계약/u)
    assert.equal(rule.edit, false)
    assert.equal(rule.fix, false)
  }
})

test('A12 keep the applicable spacing rule only for a fixed amount, including an actual mismatch', () => {
  for (const [kind, id, expected, wrong] of [['local', 'R017', full, full.replace('금8', '금 8')],
    ['election', 'R074', full.replace('금8', '금 8'), full]]) {
    const institution = { name: '가온시', kind }
    for (const amountText of [wrong, expected.replace('사천', '오천')]) {
      const text = '계약액 ' + amountText
      const required = check(model(text, { type: 'announcement', institution }))
      assert.deepEqual(required.map(h => [h.rule, h.severity, h.suggest]), [[id, 'error', expected]])
      const optional = check(model(text, { type: 'plan', institution }))
      assert.equal(optional.length, 1)
      help(optional[0], id)
    }
  }
})

test('A12 long spaces cannot detach a mixed amount, and adjacent prices remain distinct', () => {
  for (const unit of ['만', '억']) {
    const text = '수당 4' + unit + ' '.repeat(200) + '590원을 지급합니다.'
    for (const hits of variants(model(text))) assert.deepEqual(hits, [])
  }
  const doc = model('사용료 5,000원,6,000원, 5,000원')
  for (const hits of variants(doc)) assert.deepEqual(hits.map(h => h.text), ['5,000원', '6,000원'])
})
