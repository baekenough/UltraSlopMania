import test from 'node:test'
import assert from 'node:assert/strict'
import { checkModel, checkContent, checkPrivacy } from '../../skills/ultra-ai-doc-maker/lib/rules/engine.mjs'
import { evidence, extractFacts } from '../../skills/ultra-ai-doc-maker/lib/rules/facts.mjs'
import { model, makeRule, table, styles, reading } from './fixture.mjs'

function unsupported(text, given) {
  const doc = model(text, { info: {}, foot: {}, meta: {} })
  const result = checkModel(doc, { given, rules: [] })
  assert.ok(result.every(hit => hit.group === 'help' && hit.source === null && hit.severity !== 'error'))
  return result.filter(hit => hit.rule === 'unsupported-fact').map(hit => hit.text)
}

test('A13 unsupported number, date, phone, address, law, document number', () => {
  const inputs = [
    ['총 13개소', '총 12개소', '13개소'],
    ['점검일은 2027. 3. 2.', '2027-03-01', '2027. 3. 2.'],
    ['전화 000-0000-0000', '전화번호 미정', '000-0000-0000'],
    ['가온시 새길 12', '가온시 작은길 12', '가온시 새길 12'],
    ['「가온시 안전 조례」 제5조', '「가온시 안전 조례」 제4조', '제5조'],
    ['「가온시 안전 조례」', '「가온시 복지 조례」', '「가온시 안전 조례」'],
    ['시설관리과-123', '시설관리과-12', '시설관리과-123'],
  ]
  for (const [text, given, bad] of inputs) {
    assert.deepEqual(unsupported(text, given), [bad])
    assert.deepEqual(unsupported(text, text), [])
    assert.deepEqual(unsupported(text, '다음과 같이 확인함. ' + text), [])
  }
  assert.deepEqual(unsupported('시설관리과-123', undefined), [])
})

test('A13 sums and differences with units, date normalization and decimals', () => {
  for (const [text, given] of [
    ['신청자 18명, 차이 2명', '신청자 8명과 10명'],
    ['합계 15명', '개별 인원 10, 5'], ['합계 15', '10명과 5명'],
    ['금3,300원(금삼천삼백원)', '1,000원과 2,300원'],
    ['0.3kg', '0.1kg, 0.2kg'],
    ['2027. 3. 2.(화) 09:00', '2027년 3월 2일 9:00'],
    ['전화 000-0000-0000', '00000000000'],
  ]) assert.ok(extractFacts(text).every(evidence(given)), text)
  assert.deepEqual(unsupported('가방 7개', '공책 3개, 담당자 4명'), ['7개'])
  assert.deepEqual(unsupported('종이 2장', '종이 12장'), ['2장'])
})

test('A13 expand a list of days with its latest month and year, checking all weekdays', () => {
  const given = '2028년 2월 22일 화요일 서고, 23일 수요일 강당, 24일(목) 정원, 29일 열람실, 3월 1일 수요일 창고, 2일 목요일 별관.'
  const dates = '2028. 2. 22.(화), 2028. 2. 23.(수), 2028. 2. 24.(목), 2028. 2. 29.(화), 2028. 3. 1.(수), 2028. 3. 2.(목)'
  assert.deepEqual(unsupported(dates, given), [])
  assert.deepEqual(unsupported('2028년 2월 23일 수요일, 2028년 3월 2일', given), [])
  for (const bad of ['2028. 2. 2.', '2028. 3. 23.', '2028. 2. 25.', '2029. 2. 23.', '2028. 2. 27.(일)']) {
    assert.deepEqual(unsupported(bad, given), [bad])
  }
})

test('A13 month-only entries, dotted dates and ranges retain their local calendar context', () => {
  assert.deepEqual(unsupported('2028년 5월, 2028년 6월', '2028년 4월, 5월, 6월에 점검합니다.'), [])
  assert.deepEqual(unsupported('2028. 4. 6.(목)', '2028. 4. 5.(수) 본관, 6일(목요일) 서고.'), [])
  assert.deepEqual(unsupported('2028. 4. 6.(목)', '2028년 4월 5일 회의실, 6일 전시장.'), [])
  assert.deepEqual(unsupported('2028. 2. 24.(목)', '2028년 2월 22일 화요일부터 24일 목요일까지.'), [])
  assert.deepEqual(unsupported('2028. 3. 2.(목)', '2028년 2월 29일, 3월 2일 목요일에 개방합니다.'), [])
})

test('A13 a mismatched weekday in either text cannot establish a calendar date', () => {
  const given = '2028년 2월 22일 화요일 서고, 23일 수요일 강당, 24일 목요일 정원.'
  for (const bad of ['2028. 2. 22.(수)', '2028. 2. 23.(화)', '2028년 2월 24일 금요일', '2. 23.(목)']) {
    assert.deepEqual(unsupported(bad, given), [bad])
  }
  for (const source of ['2028년 2월 22일, 23일 화요일', '2028년 2월 22일~23일(목)', '2028년 2월 23일(월)']) {
    assert.deepEqual(unsupported('2028. 2. 23.(수)', source), ['2028. 2. 23.(수)'])
  }
})

test('A13 no borrowing from other sentences, future dates or a different explicit year', () => {
  for (const source of [
    '2028년 2월 22일 문을 엽니다. 3월 2일은 쉽니다.', '2028년 2월 22일! 3월 2일',
    '2028년 2월 22일\n3월 2일', '3월 2일 정원, 2028년 4월 5일 본관',
    '2028년 2월 22일 자료실, 2029년 3월 1일 정원, 3월 2일 본관',
  ]) assert.deepEqual(unsupported('2028. 3. 2.', source), ['2028. 3. 2.'], source)
  assert.deepEqual(unsupported('2028. 2. 23.', '2028년 2월 22일에 시작합니다. 23일 마칩니다.'), ['2028. 2. 23.'])
  assert.deepEqual(unsupported('2028. 3. 2.', '2028년 3월 1일, 2일간 행사'), ['2028. 3. 2.'])
  assert.deepEqual(unsupported('2028. 3. 2.', '2028년 3월 1일, 2일 뒤 접수'), ['2028. 3. 2.'])
  assert.deepEqual(unsupported('2028. 3. 2.', '2028년 3월 1일 개관, 운영 기간은 2일.'), ['2028. 3. 2.'])
  assert.deepEqual(unsupported('2027. 2. 29.', '2027년 2월 22일, 29일'), ['2027. 2. 29.'])
})

function registration(code) {
  const body = '000229' + code + '00000'
  const sum = [2, 3, 4, 5, 6, 7, 8, 9, 2, 3, 4, 5].reduce((n, v, i) => n + v * +body[i], 0)
  return body.slice(0, 6) + '-' + body.slice(6) + (11 - sum % 11 + (code === 7 ? 2 : 0)) % 10
}

function wrong(value) {
  return value.slice(0, -1) + ((Number(value.at(-1)) + 1) % 10)
}

const placeholder = '000-0000-0000'
const mobile = placeholder.replace(/^000/u, ['0', '1', '0'].join(''))
const card = ['4000', '0000', '0000', '0002'].join('-')
const privacy = [
  ['registration', registration(3), '001301-3000000', '000230-3000000'],
  ['foreign', registration(7), wrong(registration(7)), '001332-7000000'],
  ['passport', 'M000A0000', 'M000A000', 'M000A00000'],
  ['driver', '11-00-000000-00', '00-00-000000-00', '11-00-0000-00'],
  ['account', '계좌번호 000000000000', '자료 000000000000', '계좌 1234'],
  ['card', card, wrong(card), '0000-0000-0000-0000'],
  ['mobile', mobile, placeholder, '00000'],
  ['email', 'gaon@example.invalid', 'office@example.invalid', 'gaon@'],
]
for (const [kind, bad, ...good] of privacy) {
  test('A13 masked ' + kind, () => {
    const where = { block: 'b' }
    const hits = checkPrivacy([{ where, text: bad }])
    assert.equal(hits.length, 1)
    assert.deepEqual(hits[0].where, where)
    assert.equal(hits[0].rule, 'privacy-' + kind)
    assert.equal(hits[0].severity, 'warning')
    assert.doesNotMatch(hits[0].text, /[0-9a-zA-Z]/u)
    assert.ok(!JSON.stringify(hits).includes(bad))
    for (const text of good) assert.deepEqual(checkPrivacy([text]), [])
  })
}

test('A13 privacy warning uses supplied source, including nested content, never leaks in another finding', () => {
  const rule = makeRule(null, 'R094')
  const content = [table(table(mobile))]
  const findings = checkContent(reading(content), { rules: [rule], kind: 'local' })
  assert.equal(findings[0].rule, 'R094')
  assert.equal(findings[0].source, rule.source)
  assert.equal(findings[0].severity, 'warning')
  const doc = model(mobile + '로 문의해 주시면 최선을 다하겠습니다.')
  const hits = checkModel(doc, { rules: styles, given: '' })
  assert.ok(!JSON.stringify(hits).includes(mobile))
  assert.ok(doc.body[0].text.includes(mobile))
})

test('A13 help signals stay advisory', () => {
  const form = { id: 'F0000', values: { name: '해든군' } }
  const map = { fields: [{ key: 'name', kind: 'text', max: 2 }] }
  const filled = reading([table('해든군')], model().meta, { fonts: ['시험 글꼴'], pages: [] })
  const hits = checkContent(filled, { model: model('', { type: 'form', form }), rules: [], map, availableFonts: [] })
  assert.deepEqual(hits.map(h => h.rule), ['form-length', 'font-missing'])
  for (const s of ['일정', '점검']) {
    assert.deepEqual(checkModel(model(s), { rules: [] }), [])
    assert.deepEqual(checkModel(model('', { type: 'form', form }), { rules: [], map: { fields: [{ key: 'name', max: 4 }] } }), [])
  }
  const doc = model('확인🙂', { attachments: [{ title: '안내.hwp', count: 1, unit: '부' }] })
  assert.deepEqual(checkModel(doc, { rules: [] }).map(h => h.rule), ['exchange-charset', 'hwp-attachment'])
})

test('A13 similar identifiers are not substrings, each operand must have evidence', () => {
  assert.deepEqual(unsupported('총 12명입니다.', '6명입니다.'), ['12명'])
  assert.deepEqual(unsupported('총 12명입니다.', '6명과 6명입니다.'), [])
  assert.deepEqual(unsupported('제5조', '제50조'), ['제5조'])
  assert.deepEqual(unsupported('시설과-12', '시설과-123'), ['시설과-12'])
  assert.deepEqual(unsupported('업무 방법을 적습니다.', ''), [])
})

test('A13 unsupported fragments from a sensitive identifier are masked too', () => {
  for (const [kind, text] of privacy) {
    const values = unsupported(text, '')
    for (const value of values) assert.doesNotMatch(value, /\d/u, kind)
  }
})
