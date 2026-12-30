import test from 'node:test'
import assert from 'node:assert/strict'
import { model, styles, withBody, judgeEdits } from './fixture.mjs'
import { checkModel } from '../../skills/ultra-ai-doc-maker/lib/rules/engine.mjs'
import { prosePortions } from '../../skills/ultra-ai-doc-maker/lib/rules/edit.mjs'
import { compareFacts } from '../../skills/ultra-ai-doc-maker/lib/rules/facts.mjs'

function propose(before, text, lost) {
  const doc = model(before)
  const rules = styles
  const { portions } = prosePortions(doc, checkModel(doc, { rules }), { rules })
  const line = JSON.stringify({ t: 'fix', at: 'b', rule: 'S02', text })
  const result = judgeEdits(doc, line, { rules, portions }, lost)
  assert.equal(doc.body[0].text, before)
  return result
}

// Brackets delimit the cuts for this test only. The checker sees plain text.
const modifiers = [
  '[아낌없는 정성으로 ]반납함 6개를 닦습니다.',
  '문학관은 [거침없는 기세로 ]동화책을 보급합니다.',
  '[끊임없는 노력으로 ]교구를 마련합니다.',
  '가온시는 [한없는 열의로 ]박물관을 운영합니다.',
  '[변함없는 마음으로 ]독서 모임을 엽니다.',
  '[흔들림 없는 자세로 ]비품을 정리합니다.',
  '[빈틈없는 각오로 ]비상구를 점검하겠습니다.',
  '[다함없는 열정으로 ]요청서를 접수합니다.',
  '[한결같이 쉼 없는 노력으로 ]판화를 보존합니다.',
  '[끝이 없는 열의로 ]소식지 7호를 만듭니다.',
  '같이 읽는 기쁨을 [아낌없이 ]나눕니다.',
  '어린이를 [한없이 ]응원합니다.',
  '[거침없이 ]가을 행사를 엽니다.',
  '시민을 [변함없이 ]맞이하겠습니다.',
  '[쉼 없이 ]자료를 검색합니다.',
  '전시실을 [흠잡을 데 없이 ]꾸몄습니다.',
  '[비길 바 없이 ]알찬 강좌를 소개합니다.',
  '[이루 말할 수 없이 ]기쁩니다.',
  '[아무리 다짐해도 모자라지 않으므로 ]소화기를 점검하십시오.',
  '[아무리 칭찬해도 부족하지 않을 만큼 ]정성껏 만든 도록입니다.',
  '[식지 않는 열정으로 ]분관을 정비합니다.',
  '[시들지 않는 의지로 ]씨앗을 기증합니다.',
  '[지치지 않는 기세로 ]서평을 모집합니다.',
  '[흔들리지 않는 신념으로 ]고문서를 지킵니다.',
  '[먼 꿈까지 품는 마음으로 ]학습실을 엽니다.',
  '[작은 기대까지 담은 정성으로 ]새 책을 고릅니다.',
  '[보이지 않는 희망까지 키우는 자세로 ]시집을 보냅니다.',
  '[가슴 깊은 곳의 울림까지 모아 ]축하 편지를 전합니다.',
  '[산뜻한 시작부터 꿈꾸며 ]안내문을 붙입니다.',
  '[소망부터 차곡차곡 쌓아 ]작업실을 엽니다.',
  '[기쁨부터 나누는 마음으로 ]안내대를 운영합니다.',
  '[작은 배려부터 실천하는 자세로 ]반납을 돕습니다.',
  '[오랜 열망만 담아 ]안내판을 만듭니다.',
  '[진심만 간직한 마음으로 ]도서를 기증합니다.',
  '[정성만 가득한 손길로 ]책갈피를 나눕니다.',
  '[희망만 바라보며 ]별관을 짓습니다.',
  '[낡은 편견도 씻어 내는 마음으로 ]강의실을 엽니다.',
  '[기쁨도 더하는 열정으로 ]독서록을 만듭니다.',
  '가온시는 [열정도 아낌없이 담아 ]윤독회를 엽니다.',
  '[여운까지 남길 정성으로 ]원고를 교정합니다.',
  '가온시가 [힘찬 출발부터 다짐하는 마음으로 ]서가를 교체합니다.',
  '[얼마나 귀한지 말로 다 할 수 없이 ]반갑습니다.',
]

for (const [i, line] of modifiers.entries()) {
  test('A21 remove only the complete manner modifier ' + (i + 1), () => {
    const before = line.replace(/[[\]]/gu, '')
    const text = line.replace(/\[[^\]]+\]/gu, '')
    const result = propose(before, text)
    assert.deepEqual(result.rejected, [], line + ' ' + JSON.stringify(result.rejected))
    assert.equal(result.edited[0].after, text)
    assert.equal(compareFacts(before, text).same, true)
  })
}

const harmful = [
  '자재비는 [우리 군이 ]냅니다.',
  '강사료는 [해당 부서가 ]부담합니다.',
  '[대여자가 ]택배비를 냅니다.',
  '[계약 업체에서 ]수리합니다.',
  '[담당 직원이 ]열람증을 검사합니다.',
  '접수는 [민원팀에서 ]맡습니다.',
  '[귀 기관은 ]원본을 보관합니다.',
  '포스터는 [주최 측이 ]인쇄합니다.',
  '추가 비용은 [수강생이 ]냅니다.',
  '[회원이 ]직접 등록합니다.',
  '[매화천에서 ]오리를 관찰합니다.',
  '독서 모임은 [종달공원에서 ]엽니다.',
  '[다온교 아래에서 ]집결합니다.',
  '[여울강으로 ]이동합니다.',
  '상담은 [보람역에서 ]진행합니다.',
  '유물은 [별관의 ]수장고에 보관합니다.',
  '예비본은 [외부 건물의 ]저장소로 보냅니다.',
  '연습은 [새봄광장에서 ]합니다.',
  '[누리산에서 ]식물을 채집합니다.',
  '[하늘마을에서 ]방문 상담을 합니다.',
  '[주소를 대조한 뒤 ]증서를 발급합니다.',
  '[소속을 확인한 후 ]공간을 빌려줍니다.',
  '[인수증을 받기 전 ]상자를 셉니다.',
  '[도장을 찍은 다음 ]사본을 보냅니다.',
  '[출석을 점검하고 나서 ]강의를 시작합니다.',
  '[행사가 끝나고 ]3일 이내 결과를 통지합니다.',
  '[반납한 날부터 ]8일 안에 대금을 납부합니다.',
  '[접수하기 전에 ]원본을 복사합니다.',
  '[물품 확인 뒤 ]대금을 줍니다.',
  '[신분증을 검사한 다음에 ]입장권을 내줍니다.',
  '이용료는 [초등학생까지 ]면제합니다.',
  '[신입 회원부터 ]배정합니다.',
  '자료[만] 제출합니다.',
  '학생[도] 가입할 수 있습니다.',
  '추천서[도] 보관합니다.',
  '신청서[까지] 제출합니다.',
  '금요일[도] 개방합니다.',
  '45명[도] 가능합니다.',
  '[허가 없이 ]하천을 건넙니다.',
  '[보호자 동의 없이 ]참가합니다.',
  '[서명하지 않은 ]동의서를 보관합니다.',
  '[비용을 받지 않고 ]장비를 빌려줍니다.',
  '[전기를 사용하지 않으므로 ]발전기를 치웁니다.',
  '[아무리 요청해도 승인하지 않으므로 ]모집을 중단합니다.',
  '[추가 요금이 없는 ]강좌입니다.',
  '[돈을 내지 못한 ]사람을 확인합니다.',
  '[예약이 없으면 ]강당을 닫습니다.',
  '[직원만 이용하는 ]문을 교체합니다.',
  '[확인서까지 갖춘 ]회원이 신청합니다.',
  '[미성년자도 이용하는 ]쉼터를 엽니다.',
  '[대기 인원부터 배정하는 ]절차를 안내합니다.',
  '[책을 반납하지 않아 ]대출을 막습니다.',
  '[벌금 없이 ]처리합니다.',
  '[발주처가 ]보험료를 납부합니다.',
  '[김다온이 ]안내장을 나눕니다.',
  '[서명한 뒤 ]계약서에 서명합니다.',
  '[누리저수지에서 ]행사를 엽니다.',
  '[본인이 ]수령합니다.',
  '[시가 ]시범 운영합니다.',
  '[상담사와 확인한 뒤 ]명단을 확인합니다.',
  '[읽을 수 없이 ]손상됐습니다.',
  '[사업주는 ]상시 근로자를 채용합니다.',
  '[관할 구에서 ]직접 심사합니다.',
  '이용자는 [계속 ]전입 기록을 관리합니다.',
  '[주소 확인 뒤 ]명부에 기록합니다.',
  '[신용 조사 ]결과를 알려 드립니다.',
  '안전 검사 결과는 [작업을 마치고 ]9일 안에 발표합니다.',
]

for (const [i, line] of harmful.entries()) {
  test('A21 protect the fact in a shortened main clause ' + (i + 1), () => {
    const before = line.replace(/[[\]]/gu, '')
    const text = line.replace(/\[[^\]]+\]/gu, '')
    const result = propose(before, text, 'fact')
    assert.equal(result.rejected[0]?.reason, 'lost', line)
    assert.equal(result.edited.length, 0, before)
    assert.notEqual(result.rejected[0]?.reason, 'place', line)
    assert.match(result.rejected[0].message, /[가-힣]/u)
  })
}

test('A21 count closed portions within two places or ten percent, never a zero or invented count', () => {
  for (const n of [3, 18, 25, 30, 79, 80]) {
    const doc = withBody(...Array(n - 2).fill('열람실을 엽니다.'))
    const { portions } = prosePortions(doc, [], {})
    assert.equal(portions[0].places.length, n)
    const diff = Math.max(2, Math.floor(n / 10))
    for (const read of [n, n - diff, n + diff, n - 1, n + 1, n - diff - 1, n + diff + 1, 0, 1.5, -1, String(n)]) {
      const done = JSON.stringify({ t: 'done', portion: 1, read })
      const result = judgeEdits(doc, done + '\n' + done, { portions })
      const valid = Number.isInteger(read) && read > 0 && Math.abs(read - n) <= diff
      assert.deepEqual(result.read, valid ? [1] : [], n + ' versus ' + read)
    }
  }
})
