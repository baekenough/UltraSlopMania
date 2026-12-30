import test from 'node:test'
import assert from 'node:assert/strict'
import { CHECKS, checkContent, checkModel, loadRules } from '../../skills/ultra-ai-doc-maker/lib/rules/engine.mjs'
import { makeRule, model, lines, table, paragraph, reading } from './fixture.mjs'

const fixtures = []
const m = patch => model(undefined, patch)
const to = (...to) => m({ head: { to, via: '' } })
const via = via => m({ head: { to: ['해든군수'], via } })
const internal = value => ({ ...to(value), type: 'internal' })
const file = (...texts) => reading(lines(...texts))
const page = (width, height, top) => reading([], model().meta, { pages: [{ width, height, margins: { top } }], fonts: [] })
const foot = patch => m({ foot: { ...model().foot, ...patch } })
const dis = (level, ...reasons) => foot({ disclosure: { level, reasons } })
const fmt = title => m({ attachments: [{ title, count: 1, unit: '부' }] })
const press = n => m({ type: 'press', body: [model().body[0], ...Array.from({ length: n },
  (_, i) => ({ t: 'heading', level: 2, text: '점검 자료', id: 'h' + i }))] })

function inspect(input, rules) {
  if (input.content) return checkContent(input, { kind: 'local', rules })
  return checkModel(typeof input === 'string' ? model(input) : input, { rules })
}

function example(check, bad, good, other, params = {}) {
  const entry = CHECKS[check]
  const rule = makeRule(check, entry.ids[0], params)
  fixtures.push({ ...rule, bad, good })
  test('A12 ' + check, () => {
    const hits = inspect(bad, [rule]).filter(hit => hit.rule === rule.id)
    assert.ok(hits.length, JSON.stringify(bad))
    for (const hit of hits) {
      assert.equal(hit.source, rule.source)
      assert.match(hit.message, /[가-힣]/u)
      assert.equal(hit.group, 'rule')
    }
    for (const ok of [good, other]) {
      assert.deepEqual(inspect(ok, [rule]).filter(hit => hit.rule === rule.id), [], JSON.stringify(ok))
    }
  })
}

example('paper', page(220, 300), page(210, 297), page(210.01, 296.99))
example('margins', page(210, 297, 12), page(210, 297, 30), page(210, 297, 29.9), { margins: { top: 30 } })
example('metadata', m({ meta: { summary: '', keywords: [] } }), m(), m({ type: 'form' }))
example('attachment-format', fmt('점검.hwp'), fmt('점검.hwpx'), fmt('안내.docx'))
example('simple-table', file(table(table('자료'))), file(table('대상', '일자')), '가온시의 표입니다.')
example('item-order', file('1. 사업', '1) 준비'), file('1. 사업', '  가. 준비'), file('□ 점검', '○ 장비'))
example('hangul', 'AI(인공지능)를 씁니다.', '인공지능(AI)을 씁니다.', '가온시에 알립니다.')
example('terms', '몇일간 쉽니다.', '며칠간 쉽니다.', '이틀간 쉽니다.', { words: ['몇일'] })
example('arabic-number', '인원은 십이 명입니다.', '인원은 12명입니다.', '금12원(금일십이원)')
example('date-notation', '2027-02-01', '2027. 2. 1.', '시설과-123')
example('date-format', '2027.02.01.', '2027. 2. 1.', '2027. 12. 10.')
example('date-end', '2027. 2. 1 (화)', '2027. 2. 1.(월)', '2027. 12. 1.')
example('time-notation', '오후 3시', '15:00', '조사에는 3시간이 걸립니다.')
example('time-format', '회의는 9:00입니다.', '회의는 09:00입니다.', '시각은 10:09입니다.')
example('money', '지급액 금113,560원(금일십일만삼천오백오십원)', '지급액 금113,560원(금일십일만삼천오백육십원)', '금10원(금십원)')
example('thousand-won', '예산은 113천원입니다.', '금113,000원', '예산은 12만 원입니다.')
example('punctuation', '신청 :오늘', '신청: 오늘', '09:00~11:00')
example('hangul-order', file('하. 자료', '가. 장비'), file('하. 자료', '거. 장비', '너. 점검'), '하반기 공사')
example('item-indent', file(' 1. 준비'), file('1. 준비', '  가. 장비'), file('    1) 자료'))
example('continuation-indent', file('1. 점검\n  대상'), file('1. 점검\n   대상'), file('1. 점검\n대상'))
example('item-space', file('1. 단일 항목'), file('1. 대상', '2. 기간'), '단일 항목')
example('header', to(), to('해든군수'), m())
example('body', m({ body: [] }), m(), m({ title: '점검 기간' }))
example('internal', internal('해든군수'), internal('내부결재'), internal('내부결재 '))
example('recipient', to('해든군수'), to('해든군수(시설과장)'), to('가온시의회'))
example('multiple-recipients', file('수신 수신자 참조', '제목 안내'), file('수신 수신자 참조', '가온시장', '수신자 해든군수, 가온시장'), to('해든군수'))
example('civil-reply', to('김가온(00000)'), to('김가온(00000 가온시 새길 12)'), to('김해든(00000 해든군 큰길 3)'), { civil: true })
example('via', via('해든군'), via(''), via('이 문서의 경유기관의 장은 해든군수이고 최종 수신기관의 장은 가온시장입니다.'))
example('related', '관련: 해든군', '관련: 가온시 시설과-123(2027. 2. 1., “점검”)호', '기타 자료')
example('attachments', file('붙임  계획'), file('붙임  조사서 1부.  끝.'), file('붙임  1. 자료 2부.', '2. 설문지 1부.  끝.'))
example('attachment-space', '붙임: 계획 1부.', '붙임  계획 1부.', '붙임표를 확인합니다.')
example('end-mark', file('완료했습니다. 끝.'), file('마쳤습니다.  끝.'), file('붙임  자료 1부.  끝.'))
example('table-end', file(table('점검', '대상')), file(table('점검', '대상'), '  끝.'), file(table('점검', '이하 빈칸', '')))
example('footer', foot({ zip: '' }), m(), foot({ phone: '000-0000-0000' }))
example('sender', m({ type: 'internal' }), m(), { ...foot({ sender: '' }), type: 'internal' })
example('approval-date', '전결 김가온 서명', '전결 김가온 서명 2027. 2. 1.', '전결')
example('role-symbol', '발의자: 김가온', '발의자: ★김가온', '보고자: ⊙김해든')
example('page-number', file(paragraph('- 3 -', 'header')), file(paragraph('- 3 -', 'footer')), file(paragraph('자료', 'header')))
example('privacy', 'gaon@example.invalid', 'office@example.invalid', '공용 전자우편')
example('acting-title', '직무대리 김가온', '시설과장 직무대리 김가온', '가온시장 권한대행 김해든')
example('disclosure', dis('closed'), dis('partial', 2), dis('public'))
example('form-choice', '별지 제2호서식', '별지 제1호서식', '별지 제3호서식', { denied: [2, 4] })
example('batch-label', '제1안 점검', '대상 점검', '제1조를 확인합니다.')
example('document-type', m({ type: 'unknown' }), m(), m({ type: 'plan' }))
example('registration-field', '주민등록번호', '생년월일', '출생 연도')
example('election-end', file('조사합니다.'), file('조사합니다.  끝.'), file(table('가온시'), '  끝.'))
example('court-text', '2027/2/1', '2027. 2. 1.', '09:00')
example('subtitle', '부제: 봄철 도서관 안전 점검', '부제: 점검', '점검합니다.', { max: 5 })
example('press', press(3), press(1), press(2))
example('non-public', dis('partial', 1), dis('public'), foot({ disclosure: null }))

test('A12 fixture, unique sources, scopes and missing metadata', () => {
  assert.equal(new Set(fixtures.map(r => r.check)).size, Object.keys(CHECKS).length)
  assert.ok(loadRules(fixtures).length >= 20)
  assert.throws(() => loadRules([fixtures[0], fixtures[0]]))
  assert.throws(() => loadRules([{ ...fixtures[0], source: {} }]))
  assert.throws(() => loadRules([{ ...fixtures[0], id: '' }]))
  for (const kind of ['local', 'central', 'education', 'military', 'public', 'court', 'private', 'election', 'assembly', 'constitutional']) {
    for (const meta of [{ summary: '대상', keywords: [] }, { summary: '', keywords: ['점검'] }]) {
      const doc = m({ institution: { kind, name: '가온시' }, meta })
      const rules = [makeRule('metadata')]
      const hits = checkModel(doc, { rules })
      assert.deepEqual(hits, checkContent(reading(lines(doc.body[0].text), meta), { rules, model: doc }))
      assert.equal(hits.filter(h => h.rule === 'R003').length, rules[0].scope.includes(kind) ? 1 : 0)
      if (rules[0].scope.includes(kind)) assert.equal(hits[0].severity, 'error')
    }
  }
})

test('A12 planted text and file defects, institutional variants, other source and lint allowlist', () => {
  const rules = loadRules(fixtures)
  const text = '2027.2.1, 2027. 02. 01., 2027. 2. 1.(화), 15 : 00, 9:00, 원장 : 김가온'
  const hits = inspect(text, rules)
  for (const id of ['R013', 'R014', 'R015', 'R016', 'R019']) assert.ok(hits.some(h => h.rule === id))
  for (const s of ['별첨  계획', '붙임.  계획', '붙임 계획']) assert.ok(inspect(s, rules).some(h => h.rule === 'R039'))
  assert.ok(inspect(file('1.첫째', '2. 둘째'), rules).some(h => h.rule === 'R026'))
  const election = { ...makeRule('money', 'R074', { space: true }), scope: ['election'] }
  const org = { name: '가온시', kind: 'election' }
  assert.equal(inspect(model('금 10원(금십원)', { institution: org }), [election]).length, 0)
  assert.equal(inspect(model('금10원(금십원)', { institution: org }), [election])[0].rule, 'R074')
  const report = makeRule('item-order', 'R008', { report: true })
  assert.equal(inspect(file('Ⅰ. 개요', '1. 사업', '가. 위치'), [report]).length, 0)
  assert.ok(inspect(file('□ 개요'), [report]).length)
  const rule = { ...makeRule('terms', 'R010'), kordoc: ['PLAIN_LANGUAGE'], otherSource: { name: '시험용 근거', place: '시험 2' } }
  const lint = ['SLOP_OTHER', 'BUDGET_TOTAL_MISMATCH', 'PLAIN_LANGUAGE'].map(rule => ({ rule, line: 1, match: '가온시', suggest: null }))
  const result = checkModel(m(), { rules: [rule], lint })
  assert.equal(result.length, 1)
  assert.match(result[0].message, /시험 2/u)
  assert.equal(result[0].rule, 'R010')
})

test('A12 parity on nested cells, missing end and merged cells', () => {
  const nested = table(table('2027.02.01.'))
  const rules = [makeRule('date-format', 'R013'), makeRule('simple-table', 'R006')]
  const hits = inspect(file(nested), rules)
  assert.equal(hits.length, 2)
  assert.match(hits[0].where.path, /cells\.0\.content\.0\.cells/u)
  const merged = table('가온시')
  merged.cells[0].cs = 2
  assert.equal(inspect(file(merged), rules).length, 1)
  const text = '회의는 2027.02.01.입니다.'
  assert.deepEqual(inspect(text, rules), checkContent(file('1. ' + text + '  끝.'), { rules, model: model(text) }))
  assert.equal(inspect(file('문장입니다.', paragraph('쪽', 'footer')), [makeRule('end-mark')]).length, 1)
  assert.equal(inspect(file('문장입니다.  끝'), [makeRule('end-mark', 'R042', { dot: true })]).length, 1)
})

test('A12 check the printed recipient but exclude fixed form labels', () => {
  const doc = internal('내부결재')
  const hit = checkContent(file('수신 해든군수'), { rules: [makeRule('internal', 'R031')], model: doc })
  assert.equal(hit[0].rule, 'R031')
  const form = model('', { type: 'form', form: { id: 'F0000', values: {} } })
  const findings = checkContent(file(table('주민등록번호', '')), { model: form, rules: [makeRule('registration-field', 'R066')] })
  assert.deepEqual(findings, [])
})

test('A12 list end belongs in the next mapped cell and an unrelated printed table is ignored', () => {
  const fields = ['first', 'second'].map((key, index) => ({
    key, group: 'items', index, action: 'put', kind: 'text', at: { table: 0, row: 0, col: index },
  }))
  const doc = model('', { type: 'form', form: { id: 'F0000', values: { first: '가온시' } } })
  const options = { rules: [makeRule('table-end', 'R041')], model: doc, map: { fields } }
  assert.equal(checkContent(file(table('가온시', '')), options)[0].rule, 'R041')
  assert.deepEqual(checkContent(file(table('가온시', '이하 빈칸'), table('서명')), options), [])
  doc.form.values.second = '해든군'
  assert.deepEqual(checkContent(file(table('가온시', '해든군')), options), [])
})

test('A12 compatible checks together on a clean letter, markers and inline attachment terms', () => {
  const rules = fixtures.filter(r => !['internal', 'press', 'court-text', 'election-end', 'civil-reply'].includes(r.check))
  const doc = model()
  const actual = file('가온시', '수신 해든군수(시설과장)', '(경유)', '제목 시설 점검 요청',
    '대상 시설을 점검합니다.  끝.', '가온시장', '우 00000 가온시 새길 12', '전화 000-0000-0000', '공개')
  assert.ok(rules.length >= 20)
  assert.deepEqual(checkModel(doc, { rules }), [])
  assert.deepEqual(checkContent(actual, { rules, model: doc }), [])
  assert.deepEqual(inspect('기간은 [[q:period]]입니다.', rules), [])
  assert.ok(!inspect('내일까지 별첨 서류를 보내십시오.', rules).some(h => h.rule === 'R039'))
})
