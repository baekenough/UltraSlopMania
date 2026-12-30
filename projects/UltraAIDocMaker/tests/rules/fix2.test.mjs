import test from 'node:test'
import assert from 'node:assert/strict'
import { checkModel, checkContent, loadRules } from '../../skills/ultra-ai-doc-maker/lib/rules/engine.mjs'
import { compareFacts } from '../../skills/ultra-ai-doc-maker/lib/rules/facts.mjs'
import { readFileSync } from 'node:fs'
import { model, withBody, makeRule, reading, lines, table, styles, proposal } from './fixture.mjs'

const official = JSON.parse(readFileSync(new URL('../../skills/ultra-ai-doc-maker/data/rules.json', import.meta.url)))
const rules = loadRules(official, styles)
const only = (...ids) => rules.filter(r => ids.includes(r.id))

for (const value of ['25만 원', '3만 5천 원', '7,341억 원', '2억 6천만 원', '천만 원 이하', '단위: 천원',
  '2.5만 명', '25 만 원', '이만 회의장을 나갑니다.']) {
  test('R011 allows a magnitude, unit or ordinary word in ' + value, () => {
    const options = { rules: only('R011') }
    assert.deepEqual(checkModel(model(value), options), [])
    assert.equal(checkModel(model('모집 인원은 이십 명입니다.'), options).length, 1)
  })
}

for (const value of ['이번에는 별첨 서류가 없습니다.', '별첨 자료는 없습니다.', '첨부한 별첨 문서를 확인합니다.']) {
  test('R039 distinguishes an attachment label from ' + value, () => {
    const options = { type: 'letter', kind: 'local', rules: only('R038', 'R039') }
    assert.deepEqual(checkContent(reading(lines(value)), options), [])
    assert.ok(checkContent(reading(lines('별첨  신청서 1부.')), options).some(h => h.rule === 'R039'))
  })
}

function compareBoth(before, after, expected) {
  for (const [a, b] of [[before, after], [after, before]]) {
    if (expected) assert.ok(compareFacts(a, b).same, a)
    else {
      const reason = proposal(a, b).rejected[0]?.reason
      assert.ok(['new-word', 'order', 'date', 'number', 'binding'].includes(reason), a + ' → ' + b + ' ' + reason)
    }
  }
}

for (const [a, b] of [
  ['강좌별 인원을 8명 늘립니다.', '강좌별 인원을 8명 줄입니다.'],
  ['증원을 2명 늘리는 계획', '증원을 2명 줄이는 계획'],
  ['인력을 늘려서 배치합니다.', '인력을 줄여서 배치합니다.'],
  ['직원 수가 많습니다.', '직원 수가 적습니다.'],
  ['인원이 많은 곳', '인원이 적은 곳'],
  ['전년보다 1.5배 많아졌습니다.', '전년보다 1.5배 적어졌습니다.'],
  ['7일 앞당깁니다.', '7일 늦춥니다.'], ['마감을 앞당겨서', '마감을 늦춰서'],
  ['기한을 앞당길 계획입니다.', '기한을 늦출 계획입니다.'],
  ['요금을 면제합니다.', '요금을 부과합니다.'], ['요금이 면제되면', '요금이 부과되면'],
  ['검진을 권고합니다.', '검진을 명령합니다.'], ['회신을 권고하고', '회신을 명령하고'],
  ['지원금의 절반', '지원금의 전부'], ['상위 10개 기관', '하위 10개 기관'],
  ['선착순 50명', '추첨으로 50명'], ['동쪽 출입구', '서쪽 출입구'], ['남쪽 문', '북쪽 문'],
  ['판매액이 구매액보다 75만 원 많습니다.', '구매액이 판매액보다 75만 원 많습니다.'],
  ['1차 검사는 6. 8., 2차 검사는 6. 22.입니다.', '1차 검사는 6. 22., 2차 검사는 6. 8.입니다.'],
  ['1차 심사 10명, 2차 심사 20명', '1차 심사 20명, 2차 심사 10명'],
  ['월요일부터 수요일까지', '화요일부터 수요일까지'], ['휴관일은 금요일입니다.', '휴관일은 토요일입니다.'],
  ['1차 심사 월요일, 2차 심사 금요일', '1차 심사 금요일, 2차 심사 월요일'],
  ['월요일과 수요일', '월요일과 일요일'],
]) test('Preserve the meaning of ' + a, () => compareBoth(a, b, false))

test('Move a numbered review with its date and keep its ordinal attached', () => {
  const original = '1차 심사 4. 5., 2차 심사 4. 9.'
  compareBoth(original, '2차 심사 4. 9., 1차 심사 4. 5.', false)
  compareBoth(original, '2차 심사 4. 5., 1차 심사 4. 9.', false)
})

test('Keep prerequisite order without treating it as an accomplished fact', () => {
  compareBoth('대장 작성을 완료한 뒤 보관하십시오.', '대장을 작성한 뒤 보관하십시오.', true)
  compareBoth('검토를 완료한 후 회신합니다.', '검토한 후 회신합니다.', true)
  compareBoth('작성을 완료했습니다.', '작성합니다.', false)
  compareBoth('작성을 완료한 뒤 제출합니다.', '작성하기 전에 제출합니다.', false)
})

for (const char of [' ', '\t']) {
  test('Handle long runs of ' + (char === ' ' ? 'spaces' : 'tabs') + ' in linear time', () => {
    const doc = withBody(...Array(40).fill(char.repeat(3999) + '가'))
    const start = process.cpuUsage()
    checkModel(doc, { rules, given: '점검' })
    compareFacts(char.repeat(4000), char.repeat(3999) + '나')
    const cost = process.cpuUsage(start)
    assert.ok(cost.user + cost.system < 700000, '0.7 CPU seconds exceeded')
  })
}

for (const role of ['재무과장', '행정지원팀장', '시설관리국장', '안전기획실장']) {
  test('R032 recognizes a department as the addressee ' + role, () => {
    const options = { rules: only('R032'), kind: 'local', type: 'letter' }
    const receiver = name => model('', { head: { to: [name], via: '' } })
    assert.deepEqual(checkModel(receiver(role), options), [])
    assert.deepEqual(checkContent(reading(lines('수신  ' + role)), options), [])
    assert.equal(checkModel(receiver('해든군수'), options).length, 1)
    assert.deepEqual(checkModel(receiver('해든군수(' + role + ')'), options), [])
  })
}

function formOptions(values = {}) {
  const doc = model('', { type: 'form', form: { id: 'F0000', values }, body: [] })
  const fields = [
    { key: 'subject', kind: 'text', action: 'put', at: { table: 0, row: 0, col: 0 } },
    { key: 'approval', group: 'approvers', index: 0, kind: 'human', action: 'none', at: { table: 0, row: 0, col: 1 } },
  ]
  return { rules, model: doc, map: { fields } }
}

test('Only supplied values receive writing checks on a printed form', () => {
  const options = formOptions({ subject: '2027/04/05' })
  options.rules = only('R011', 'R012', 'R022', 'R024', 'R026', 'R066', 'S01')
  const form = reading(lines('Ⅰ. 기록', 'Ⅱ. 인쇄된 제목', '가.인쇄 항목', table('2027/04/05', '주민등록번호', '이십 명', '혁신적인 계획')))
  const hits = checkContent(form, options)
  assert.deepEqual(hits.map(h => [h.rule, h.where.field]), [['R012', 'form.values.subject']])
  assert.deepEqual(checkModel(options.model, options), hits)
})

test('R041 does not require an end marker in an approval box', () => {
  const options = formOptions({ subject: '자료' })
  options.rules = only('R041')
  assert.deepEqual(checkContent(reading(lines(table('자료', ''))), options), [])
})

test('R065 uses its large print condition on confirmed large print forms only', () => {
  const options = formOptions()
  options.rules = only('R065')
  const form = reading(lines('신청서'), model().meta,
    { pages: [{ width: 210, height: 297, margins: { top: 30, left: 20, right: 20, bottom: 15 } }], fonts: [] })
  assert.deepEqual(checkContent(form, options), [])
  options.map.largePrint = true
  assert.equal(checkContent(form, options).length, 4)
  delete options.map.largePrint
  options.model.title = '자료 신청서(큰글자 서식)'
  assert.equal(checkContent(form, options).length, 4)
})
