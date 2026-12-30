import test from 'node:test'
import assert from 'node:assert/strict'
import { checkModel } from '../../skills/ultra-ai-doc-maker/lib/rules/engine.mjs'
import { model } from './fixture.mjs'

function check(given, accepted, refused) {
  const doc = model([...accepted, ...refused].join(', '), { info: {}, foot: {}, meta: {} })
  const findings = checkModel(doc, { given, rules: [] })
  const missing = findings.filter(f => f.rule === 'unsupported-fact' && f.where.block).map(f => f.text)
  assert.deepEqual(missing, refused, given)
}

function clock(hour) {
  return String(hour).padStart(2, '0') + ':00'
}

for (const [period, allowed] of [
  ['새벽', [1, 2, 3, 4, 5, 6]],
  ['아침', [5, 6, 7, 8, 9, 10, 11]],
  ['낮', [12, 13, 14, 15, 16, 17]],
  ['저녁', [17, 18, 19, 20, 21, 22, 23]],
  ['밤', [19, 20, 21, 22, 23]],
]) {
  test('A13 only one reading for each permitted hour of ' + period, () => {
    for (const actual of allowed) {
      const hour = actual % 12 || 12
      check(period + ' ' + hour + '시', [clock(actual)], [clock((actual + 12) % 24)])
    }
  })

  test('A13 never fall back to an unqualified number outside ' + period, () => {
    for (let hour = 0; hour <= 24; hour++) {
      if (allowed.some(actual => (actual % 12 || 12) === hour)) continue
      const wrong = new Set([clock(hour), clock(hour % 12), clock(hour % 12 + 12)])
      check(period + ' ' + hour + '시', [], [...wrong])
    }
  })
}

test('A13 a named half day governs one adjacent range endpoint only', () => {
  check('새벽 5시부터 6시까지', ['05:00', '06:00'], ['17:00', '18:00'])
  check('아침 11시부터 1시까지', ['11:00', '13:00'], ['01:00', '23:00'])
  check('낮 12시 반~2시', ['12:30', '14:00'], ['00:30', '02:00'])
  check('저녁 5~7시, 회의는 8시', ['17:00', '19:00', '08:00'], ['05:00', '07:00', '20:00'])
  check('밤 8:15～10:45', ['20:15', '22:45'], ['08:15', '10:45'])
  check('낮 3시부터 저녁 7시', ['15:00', '19:00'], ['03:00', '07:00'])
  check('밤 10시부터 새벽 2시', ['22:00', '02:00'], ['10:00', '14:00'])
  check('오후 3시부터 밤 1시', ['15:00'], ['01:00', '13:00'])
  check('낮 1시부터 저녁 4시', ['13:00'], ['04:00', '16:00'])
})

test('A13 retain minutes and spoken hours, including invalid expressions', () => {
  check('저녁 일곱 시 반부터 아홉 시까지', ['19:30', '21:00'], ['07:30', '09:00'])
  check('밤 열 시 삼십 분', ['22:30'], ['10:30'])
  check('낮 열두 시', ['12:00'], ['00:00'])
  check('저녁7시 5분', ['19:05'], ['07:05'])
  check('저녁에 7시', ['19:00'], ['07:00'])
  check('밤에 12시', [], ['12:00', '00:00'])
  check('밤 열두 시 반', [], ['00:30', '12:30'])
  check('밤 한 시', [], ['01:00', '13:00'])
  check('저녁 4:45', [], ['04:45', '16:45'])
  check('새벽 7시, 아침 7시', ['07:00'], ['19:00'])
})

test('A13 only a standalone immediately preceding time word qualifies the hour', () => {
  check('저녁반 7시', ['07:00'], ['19:00'])
  check('밤나무 10시', ['10:00'], ['22:00'])
  check('낮은 3시', ['03:00'], ['15:00'])
  check('아침 식사 7시 30분', ['07:30'], ['19:30'])
  check('아침 식사 11시부터 1시', ['11:00', '01:00'], ['13:00'])
  check('저녁 모임은 7시', ['07:00'], ['19:00'])
  check('대낮 3시', ['03:00'], ['15:00'])
  check('저녁\n7시', ['07:00'], ['19:00'])
  check('지난밤 9시', ['09:00'], ['21:00'])
})
