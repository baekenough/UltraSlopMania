import test from 'node:test'
import assert from 'node:assert/strict'
import { compareFacts } from '../../skills/ultra-ai-doc-maker/lib/rules/facts.mjs'
import { checkModel } from '../../skills/ultra-ai-doc-maker/lib/rules/engine.mjs'
import { prosePortions } from '../../skills/ultra-ai-doc-maker/lib/rules/edit.mjs'
import { model, styles, proposal, judgeEdits } from './fixture.mjs'

function both(before, after, expected) {
  for (const [a, b] of [[before, after], [after, before]]) {
    if (expected) assert.ok(compareFacts(a, b).same, a + ' → ' + b)
    else {
      const reason = proposal(a, b).rejected[0]?.reason
      assert.ok(['new-word', 'order', 'binding', 'number', 'date', 'lost'].includes(reason), a + ' → ' + b + ' ' + reason)
    }
  }
}

test('Allow the field confirmation edit while preserving each quantity and deadline', () => {
  const before = '해든군은 자전거 보관대 12개에 대한 현장 확인을 실시하여 2027. 5. 7.까지 결과를 알려 주시기 바랍니다.'
  const after = '해든군은 자전거 보관대 12개를 현장에서 확인하여 2027. 5. 7.까지 결과를 알려 주시기 바랍니다.'
  both(before, after, true)
  both(before, after.replace('12개', '21개'), false)
  both(before, after.replace('까지', '부터'), false)
  const doc = model(before)
  const { portions } = prosePortions(doc, checkModel(doc, { rules: styles }))
  const answer = judgeEdits(doc, JSON.stringify({ at: 'b', t: 'fix', rule: 'S05', text: after }), { rules: styles, portions })
  assert.equal(answer.edited.length, 1, JSON.stringify(answer.rejected))
})

const lexical = [
  ['확인하여', '확인해'], ['승인하고', '승인한 뒤'], ['원인을 확인합니다.', '원인을 살핍니다.'],
  ['폭우로 인하여', '폭우 때문에'], ['인상적인 기록', '눈에 띄는 기록'], ['인상 깊은 행사', '기억에 남는 행사'],
  ['개인상 수상자', '개인 부문 수상자'], ['수상소감소개', '수상 소감 소개'],
  ['보상승인 절차', '보상 승인 절차'], ['신분증가방', '신분증 가방'], ['지하락커', '지하 보관함'],
  ['3건 이전합니다.', '3건 옮깁니다.'], ['사무실을 이전하다', '사무실을 옮기다'],
  ['10명 전산 등록', '10명 등록'], ['10명 후원', '10명 지원'],
  ['3명 이상 없음', '3명 문제 없음'], ['이상 없음', '문제 없음'], ['이하 빈칸', '남은 칸'],
  ['3건 이하 빈칸', '3건 빈칸'], ['3건 전후반 구분', '3건 구분'],
  ['10명 이상적인 구성', '10명 바람직한 구성'], ['20명 이후보 측', '20명 후보 측'],
  ['3건 이내역', '3건 내역'], ['3건 초과근무', '3건 시간 외 근무'],
  ['3건 미만성 질환', '3건 질환'], ['5명 이외수당', '5명 별도 수당'],
  ['2명 정도관리', '2명 품질 관리'], ['5명 내외빈', '5명 손님'],
  ['등록 전후 사정', '등록 경위'], ['일부러 점검합니다.', '일부러 확인합니다.'],
  ['국제외교 행사', '외교 행사'], ['상품가격표를 바꿉니다.', '가격표를 바꿉니다.'],
  ['자료를 포함하여', '자료를 포함해'], ['자료를 제외하여', '자료를 제외해'],
  ['5월 이전에는', '5월 이전에'], ['30일까지도', '30일까지'], ['30일부터도', '30일부터'],
  ['5일 전후로', '5일 전후에'], ['오늘날', '요즘'], ['공개념', '공적 개념'],
]
for (const [a, b] of lexical) test('No semantic change inside ' + a, () => both(a, b, true))

for (const [a, b] of [
  ['가격을 3% 인하합니다.', '가격을 3% 인상합니다.'], ['요금인하', '요금인상'],
  ['5명 증가', '5명 감소'], ['5명 늘었습니다.', '5명 줄었습니다.'],
  ['5% 상승률', '5% 하락률'], ['5% 상승', '5% 하락'], ['5명 늘어납니다.', '5명 줄어듭니다.'],
  ['직원 3명 이상', '직원 3명 이하'], ['3명 초과', '3명 미만'], ['신청 이전에', '신청 이후에'],
  ['5월 이전에', '5월 이내에'], ['5월 이전까지', '5월 이후까지'], ['5월 전', '5월 후'],
  ['10명 전후', '10명 이상'], ['등록 전까지', '등록 후까지'], ['5월부터도', '5월까지도'],
  ['이상 없음', '이상 있음'], ['수수료 포함하여', '수수료 제외하여'], ['자료 공개', '자료 비공개'],
  ['10명 이외', '10명 이내'], ['3일 안에', '3일 후'], ['5명가량', '5명'],
  ['10명 정도', '10명'], ['10명 내외', '10명'], ['3일 넘게', '3일'],
  ['지출액 3만 원 인하, 수입 2만 원 인상', '지출액 3만 원 인상, 수입 2만 원 인하'],
]) test('Retain the semantic distinction in ' + a, () => both(a, b, false))

for (const prefix of ['최소', '최대', '최장', '최단', '약', '대략', '적어도', '많아야', '최저', '최고', '평균', '총']) {
  test('Bind a complete modifier ' + prefix + ' to its quantity', () => {
    assert.equal(proposal(prefix + ' 3명', '3명', 'limit').rejected[0]?.reason, 'lost')
    both('계약 3건', '협약 3건', true)
  })
}

test('Preserve a temporal limit next to a distinct quantity', () => {
  both('대상 3명은 등록 전까지 제출합니다.', '대상 3명은 등록 후까지 제출합니다.', false)
  both('명단 2부는 접수일부터 보관합니다.', '명단 2부는 접수일까지 보관합니다.', false)
  both('신청인 3명은 사무실을 이전합니다.', '신청인 3명은 사무실을 옮깁니다.', true)
})

test('An intervening verb does not become the label of the next date', () => {
  both('4월 5일에 현장 확인을 실시하여 5월 7일까지 알립니다.',
    '4월 5일에 현장에서 확인하여 5월 7일까지 알립니다.', true)
  both('4월 5일에 현장 확인을 실시하여 5월 7일까지 알립니다.',
    '5월 7일에 현장에서 확인하여 4월 5일까지 알립니다.', false)
})

test('Recognize prohibitions and relevance only at meaningful boundaries', () => {
  both('대금지급 요청', '대금 지급 요청', true)
  both('사무관입니다.', '담당자입니다.', true)
  both('출입 금지', '출입 허용', false)
  both('사업과 무관합니다.', '사업과 관련 있습니다.', false)
})
