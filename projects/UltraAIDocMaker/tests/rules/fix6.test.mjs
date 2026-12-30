import test from 'node:test'
import assert from 'node:assert/strict'
import { checkModel } from '../../skills/ultra-ai-doc-maker/lib/rules/engine.mjs'
import { evidence, extractFacts } from '../../skills/ultra-ai-doc-maker/lib/rules/facts.mjs'
import { model } from './fixture.mjs'

function unsupported(given, text) {
  return checkModel(model(text, { info: {}, foot: {}, meta: {} }), { given, rules: [] })
    .filter(h => h.rule === 'unsupported-fact' && h.where.block).map(h => h.text)
}

function pair(given, expected, wrong) {
  assert.deepEqual(unsupported(given, expected), [], given + ' → ' + expected)
  for (const text of wrong) assert.deepEqual(unsupported(given, text), [text], given + ' → ' + text)
}

test('A13 infer the end of an explicit half-day range once, including noon', () => {
  pair('오후 3시부터 5시까지', '15:00~17:00', ['05:00', '03:00', '16:00'])
  pair('오후 3:15 ~ 5:45', '15:15~17:45', ['05:45', '17:15'])
  pair('오전 10시부터 12시', '10:00~12:00', ['00:00', '22:00'])
  pair('오전 11시부터 1시', '11:00~13:00', ['01:00', '23:00'])
  pair('오전 11시 50분∼1시 10분', '11:50~13:10', ['01:10', '13:50'])
  pair('오후 12시～3시', '12:00~15:00', ['00:00', '03:00'])
  pair('정오부터 2시', '12:00~14:00', ['02:00'])
})

test('A13 do not retain the literal hour of a resolved endpoint', () => {
  assert.deepEqual(unsupported('오후 1시~3시', '03:00'), ['03:00'])
  assert.deepEqual(unsupported('오전 11시부터 2시 20분', '02:20'), ['02:20'])
  assert.deepEqual(unsupported('오후 5시 반부터 7시 반', '17:00, 07:00, 19:00'), ['17:00', '07:00', '19:00'])
})

test('A13 respect explicit periods, independent clocks and complete 24-hour values', () => {
  pair('오후 4시부터 오전 5시까지', '16:00~05:00', ['17:00'])
  pair('오후 4시부터 18시 30분까지', '16:00~18:30', ['06:30'])
  pair('오후 4시, 5시', '16:00, 05:00', ['17:00'])
  pair('오후 4시부터 운영합니다. 5시에 닫습니다.', '16:00, 05:00', ['17:00'])
  pair('오후 4시부터 5시까지, 다음 회차 6시', '16:00~17:00, 06:00', ['18:00'])
  pair('4시부터 5시까지', '04:00~05:00', ['16:00', '17:00'])
  pair('오전 11시부터 오전 1시까지', '11:00~01:00', ['13:00'])
})

test('A13 clock words, spoken hours and half hours', () => {
  pair('정오에 시작', '12:00', ['00:00', '12:30'])
  pair('자정까지 접수', '00:00', ['12:00'])
  pair('오후 두 시 반부터 네 시 반까지', '14:30~16:30', ['14:00', '04:30', '16:00'])
  pair('오전 열한 시 반부터 한 시까지', '11:30~13:00', ['01:00', '11:00'])
  pair('2시 반', '02:30', ['02:00', '14:30'])
  pair('오후 3 시 5 분', '15:05', ['03:05', '15:50'])
  pair('오후 3시 반납', '15:00', ['15:30'])
})

test('A13 amounts use one value in won, even with a mixed notation', () => {
  for (const given of ['만 오천 원', '일만오천원', '1만 5천 원', '1만5천원', '1.5만 원']) {
    pair(given, '금15,000원(금일만오천원)', ['5,000원', '10,000원', '15원', '15,000명'])
  }
  pair('사업비 2억 3,400만 원', '234,000,000원', ['34,000,000원', '200,000,000원'])
  pair('일억 이천삼백만 사천오백 원', '123,004,500원', ['123,000,000원'])
  pair('회의비 15,000원', '1만 5천 원', ['1만 6천 원'])
  pair('제작비는 삼십만 원', '30만 원', ['3만 원'])
  pair('비용은 3천 원과 만 원', '합계 13,000원', ['14,000원'])
})

test('A13 do not let a component of one sum justify a separate amount', () => {
  assert.deepEqual(unsupported('인쇄비 8만 5천 원', '5천 원'), ['5천 원'])
  assert.deepEqual(unsupported('참가자 만 오천 명', '오천 명'), ['오천 명'])
  assert.deepEqual(unsupported('서른 명', '세 명'), ['세 명'])
})

test('A13 native and Sino-Korean counts retain their units', () => {
  pair('서른 명', '30명', ['13명', '30건'])
  pair('스물두 명', '22명', ['2명', '20명'])
  pair('열세 곳', '13곳', ['3곳', '13명'])
  pair('스무 부', '20부', ['20개'])
  pair('마흔한 권', '41권', ['40권'])
  pair('일흔여덟 장', '78장', ['18장'])
  pair('백이십 명', '120명', ['12명'])
  pair('만 오천 명', '15,000명', ['5,000명'])
  pair('두 곳과 열한 곳', '13곳', ['13명'])
  pair('한 시간', '1시간', ['01:00'])
  pair('참여율 12.5퍼센트', '12.5%', ['12.5%p'])
  pair('증가 폭 5퍼센트포인트', '5%p', ['5%'])
})

test('A13 explicit calendar shorthand and full-width digits', () => {
  pair('2028년 3월 1~3일', '2028. 3. 1.(수)~3. 3.(금)', ['2028. 3. 2.', '2028. 3. 1.(금)'])
  pair('2028년 3월 1, 2, 3일', '2028. 3. 1., 3. 2., 3. 3.', ['2028. 3. 4.'])
  pair('2028년 3/1(수)', '2028. 3. 1.(수)', ['2028. 3. 2.'])
  pair('２０２８년 ３월 １일', '2028. 3. 1.', ['2029. 3. 1.'])
})

test('A13 do not supply invented anchors or read homographs as dates, times or counts', () => {
  for (const [given, target] of [
    ['다음 달에 공고', '2028년 3월'], ['다음 달 5일', '2028. 3. 5.'], ['내일 정오', '2028. 3. 1.'],
    ['오는 수요일', '2028. 3. 1.'], ['전체의 3/4', '2028. 3. 4.'], ['2시간 반', '02:30'],
    ['정오표를 첨부', '12:00'], ['한시적 개방', '01:00'], ['시민 두세 명', '3명'],
    ['서른여 명', '30명'], ['수십만 원', '100,000원'], ['세 명단', '3명'], ['한 부서', '1부'],
    ['스무 개월', '20개'], ['다음 달', '1개월'], ['이천시 사무실', '2000명'],
  ]) {
    const facts = extractFacts(target)
    assert.equal(facts.length, 1)
    assert.equal(evidence(given)(facts[0]), false, given)
  }
})

test('A13 abbreviated hour ranges and full-width clock punctuation', () => {
  pair('오후 1~4시', '13:00~16:00', ['01:00', '04:00'])
  pair('오전 １１：１５부터 １：３０까지', '11:15~13:30', ['01:30'])
  pair('오후 열두 시 삼십 분', '12:30', ['12:00'])
  pair('오후에 두 시 반', '14:30', ['02:30'])
  pair('접수는 오전 8시부터 9시, 면담은 오후 1시부터 3시', '08:00~09:00, 13:00~15:00', ['03:00', '21:00'])
})

test('A13 a counter in a preceding word cannot consume the number of the next item', () => {
  pair('운영 인원은 세 명이고 예산은 오천 원입니다.', '3명, 5,000원', ['4명', '50,000원'])
  pair('한 명당 3천 원', '1명, 3,000원', ['3명'])
  pair('본관 서른명,마흔명은 별관', '30명, 40명', ['50명'])
  pair('총25만원을 지급합니다.', '250,000원', ['25원'])
  pair('0만 원', '0원', ['10,000원'])
  pair('예산은 2,134만 5천 원', '21,345,000원', ['2,134원', '5,000원'])
  pair('서류는 스물 세 부', '23부', ['3부'])
  pair('만 원짜리 교재', '10,000원', ['1,000원'])
})

test('A13 distinguish units of duration from a clock and keep the complete duration', () => {
  pair('한 시간 반 동안 교육합니다.', '90분', ['01:30', '30분', '1시간'])
  pair('두 시간 반', '2시간 30분', ['02:30', '30분'])
  pair('1시간 15분', '75분', ['01:15', '15분'])
  pair('90분', '1시간 30분', ['1시간 15분'])
})

test('A13 no accidental quantity from an ordinary word, parenthesis or relative date', () => {
  for (const [given, text] of [['세부 계획', '3부'], ['두부를 배식합니다.', '2부'], ['세대 간 대화', '3대'],
    ['교실 천장 보수', '1,000장'], ['만점 기준', '10,000점']]) {
    assert.deepEqual(unsupported(given, text), [text])
    assert.deepEqual(unsupported('회의 개최', given), [])
  }
  assert.deepEqual(unsupported('금 15,000원 (금일만오천원)', '30,000원'), ['30,000원'])
  const list = '2028년 3월 1일 정리, 다음 달 2일 목요일 점검'
  assert.deepEqual(unsupported(list, '2028. 3. 2., 2028. 4. 2.'), ['2028. 3. 2.', '2028. 4. 2.'])
})
