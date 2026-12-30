import test from 'node:test'
import assert from 'node:assert/strict'
import { model, styles, judgeEdits } from './fixture.mjs'
import { checkModel } from '../../skills/ultra-ai-doc-maker/lib/rules/engine.mjs'
import { prosePortions } from '../../skills/ultra-ai-doc-maker/lib/rules/edit.mjs'
import { compareFacts } from '../../skills/ultra-ai-doc-maker/lib/rules/facts.mjs'

function edit(before, after, rule = 'S01', lost) {
  const doc = model(before)
  const rules = styles
  const hits = checkModel(doc, { rules })
  const { portions } = prosePortions(doc, hits, { rules })
  const line = JSON.stringify({ t: 'fix', at: 'b', text: after, rule })
  const result = judgeEdits(doc, line, { rules, portions }, lost)
  assert.equal(doc.body[0].text, before)
  return result
}

const altered = [
  ['도서 구입비를 늘립니다.', '도서 구입비를 줄입니다.'],
  ['대출 한도를 줄이겠습니다.', '대출 한도를 늘리겠습니다.'],
  ['열람 좌석이 많습니다.', '열람 좌석이 적습니다.'],
  ['소독일을 앞당겼습니다.', '소독일을 늦췄습니다.'],
  ['운송비를 부과합니다.', '운송비를 면제합니다.'],
  ['방문 예약을 권고합니다.', '방문 예약을 명령합니다.'],
  ['자료실을 무료로 개방합니다.', '자료실을 유료로 개방합니다.'],
  ['명부를 비공개로 전환합니다.', '명부를 공개로 전환합니다.'],
  ['강당 사용을 허용합니다.', '강당 사용을 금지합니다.'],
  ['오전반은 오후반보다 신청자가 많습니다.', '오후반은 오전반보다 신청자가 많습니다.', 'order'],
  ['풀밭 면적은 꽃밭 면적보다 넓습니다.', '꽃밭 면적은 풀밭 면적보다 넓습니다.', 'order'],
  ['지상에 서고를, 지하에 창고를 둡니다.', '지상에 창고를, 지하에 서고를 둡니다.', 'order'],
  ['책을 빌리고 반납합니다.', '책을 반납하고 빌립니다.', 'order'],
  ['분관 8곳, 본관 1곳을 정비합니다.', '분관 1곳, 본관 8곳을 정비합니다.', 'order'],
  ['원화는 7월, 판화는 8월에 전시합니다.', '원화는 8월, 판화는 7월에 전시합니다.', 'order'],
  ['소독은 수요일에 합니다.', '소독은 일요일에 합니다.'],
  ['목요일마다 낭독합니다.', '금요일마다 낭독합니다.'],
  ['독서회는 화요일과 토요일에 엽니다.', '독서회는 토요일에 엽니다.', 'lost'],
  ['관내에 살면 책을 빌립니다.', '책을 빌립니다.', 'lost'],
  ['예약한 경우에 접수합니다.', '접수합니다.', 'lost'],
  ['공석이 있으면 받습니다.', '받습니다.', 'lost'],
  ['비가 오면 순회차를 쉽니다.', '순회차를 쉽니다.', 'lost'],
  ['자리가 날 때 알립니다.', '알립니다.', 'lost'],
  ['회원에 한해 배송합니다.', '배송합니다.', 'lost'],
  ['재학 중인 학생만 신청합니다.', '재학 중인 학생이 신청합니다.', 'lost'],
  ['정문에서만 표를 팝니다.', '정문에서 표를 팝니다.', 'lost'],
  ['토지만 매입합니다.', '토지를 매입합니다.', 'lost'],
  ['노인에게만 자료를 줍니다.', '노인에게 자료만 줍니다.', 'lost'],
  ['이용자는 현장 접수자에 한합니다.', '이용자는 현장 접수자입니다.', 'lost'],
  ['직원에 한정해 배부합니다.', '배부합니다.', 'lost'],
  ['오직 어린이에게 책을 줍니다.', '어린이에게 책을 줍니다.', 'lost'],
  ['신간은 제외하고 빌려줍니다.', '빌려줍니다.', 'lost'],
  ['보관료를 포함하여 받습니다.', '받습니다.', 'lost'],
  ['선착순으로 배정합니다.', '배정합니다.', 'lost'],
  ['장서의 절반을 옮깁니다.', '장서를 옮깁니다.', 'lost'],
  ['책을 전부 회수합니다.', '책을 회수합니다.', 'lost'],
  ['상위 모둠을 시상합니다.', '모둠을 시상합니다.', 'lost'],
  ['하위 등급을 표시합니다.', '등급을 표시합니다.', 'lost'],
  ['동쪽 계단을 이용합니다.', '계단을 이용합니다.', 'lost'],
  ['오전부터 대출합니다.', '오전 대출합니다.', 'lost'],
  ['폐관일까지 배포합니다.', '배포합니다.', 'lost'],
  ['장서 75권 이상 대출합니다.', '장서 75권 대출합니다.', 'lost'],
  ['문서 6건 이하 보관합니다.', '문서 6건 보관합니다.', 'lost'],
  ['문의는 서점에서 받습니다.', '문의는 학교에서 받습니다.', 'new-word'],
  ['토론 장소를 알립니다.', '토론 장소를 우편으로 알립니다.', 'new-word'],
  ['보관함을 설치합니다.', '보관함을 새로 설치합니다.', 'new-word'],
  ['체험관을 엽니다.', '체험관과 식당을 엽니다.', 'new-word'],
  ['물품을 운반합니다.', '물품을 구입합니다.', 'new-word'],
  ['빈터에 꽃을 심습니다.', '빈터에 나무를 심습니다.', 'new-word'],
  ['물품을 보관합니다.', '물품을 팔아 보관합니다.', 'new-word'],
  ['서가를 고칩니다.', '서가를 반드시 고칩니다.', 'new-word'],
  ['전시장을 혁신적으로 설계합니다.', '전시장을 설계하고 개장합니다.', 'new-word'],
  ['열람대가 없습니다.', '열람대가 있습니다.', 'binding'],
  ['편지를 보내지 않습니다.', '편지를 보내지 못합니다.'],
  ['분류할 예정입니다.', '분류합니다.', 'binding'],
  ['자원봉사자를 모집했습니다.', '자원봉사자를 모집합니다.', 'binding'],
  ['행사를 지원하겠습니다.', '행사를 지원합니다.', 'lost'],
]

test('A21 all changes of meaning are rejected by the editing pass', t => {
  const accepted = []
  const unexpected = []
  const counts = {}
  for (const [before, after, reason] of altered) {
    const result = edit(before, after, undefined, 'fact')
    if (result.edited.length || !result.rejected.length) accepted.push(before)
    const actual = result.rejected[0]?.reason
    counts[actual] = (counts[actual] ?? 0) + 1
    if (reason && actual !== reason) unexpected.push([before, actual, reason])
    if (reason === 'lost' && !compareFacts(before, after).same) {
      unexpected.push([before, 'unexpected gate 1 difference'])
    }
  }
  t.diagnostic('Changed meaning: ' + altered.length + ' ' + JSON.stringify(counts))
  assert.ok(altered.length >= 40)
  assert.deepEqual(accepted, [])
  assert.deepEqual(unexpected, [])
})

const improved = [
  ['아름다운 배움의 장인 독서실을 엽니다.', '독서실을 엽니다.'],
  ['꿈과 희망을 담은 안내장을 나눕니다.', '안내장을 나눕니다.'],
  ['눈부신 열정으로 지붕을 보수합니다.', '지붕을 보수합니다.'],
  ['함께 만드는 따뜻한 동네를 위해 책을 기증합니다.', '책을 기증합니다.'],
  ['밝은 미래로 나아가는 신축 공사를 시작합니다.', '신축 공사를 시작합니다.'],
  ['배움의 씨앗을 뿌리는 강의를 엽니다.', '강의를 엽니다.'],
  ['주민과 호흡하는 소식지를 발행합니다.', '소식지를 발행합니다.'],
  ['빈틈없는 정성으로 대출 기록을 정리합니다.', '대출 기록을 정리합니다.'],
  ['뜻깊은 만남의 장인 독서회에 참여합니다.', '독서회에 참여합니다.'],
  ['기대를 한 몸에 받는 작은 전시실을 엽니다.', '작은 전시실을 엽니다.'],
  ['독자의 마음을 잇는 다리가 될 소식지를 만듭니다.', '소식지를 만듭니다.'],
  ['훌륭하고 알찬 내용을 담은 책자를 배부합니다.', '책자를 배부합니다.'],
  ['신뢰받는 기관으로 거듭나기 위해 불편 사항을 듣습니다.', '불편 사항을 듣습니다.'],
  ['새 시대를 여는 첫걸음으로 자료실을 옮깁니다.', '자료실을 옮깁니다.'],
  ['따뜻한 관심을 담아 6월에 책을 전합니다.', '6월에 책을 전합니다.'],
  ['가온시는 끊임없는 열정으로 서고 4곳을 보수합니다.', '가온시는 서고 4곳을 보수합니다.'],
  ['새로운 바람을 일으킬 강연은 금요일에 엽니다.', '강연은 금요일에 엽니다.'],
  ['우리 모두의 꿈이 담긴 책장을 설치합니다.', '책장을 설치합니다.'],
  ['소중한 첫걸음으로 강당을 무료로 개방합니다.', '강당을 무료로 개방합니다.'],
  ['어린이만 꿈이 가득한 강의에 신청합니다.', '어린이만 강의에 신청합니다.'],
  ['귀중한 결실인 자료를 16:00까지 보냅니다.', '자료를 16:00까지 보냅니다.'],
  ['서고의 자랑인 도감 18권을 전시했습니다.', '도감 18권을 전시했습니다.'],
  ['가온시는 “읽는 날”을 뜻깊게 기념합니다.', '가온시는 “읽는 날”을 기념합니다.'],
  ['출발을 알리는 뜻깊은 행사를 개최할 예정입니다.', '행사를 개최할 예정입니다.'],
  ['활기찬 변화를 위해 창구 위치를 조정했습니다.', '창구 위치를 조정했습니다.'],
  ['지역의 보배인 학생이 책을 고릅니다.', '학생이 책을 고릅니다.'],
  ['빛나는 성과를 담은 자료집은 다음과 같이 배포합니다.', '자료집은 다음과 같이 배포합니다.'],
  ['마음을 다한 열정으로 도서를 분류하겠습니다.', '도서를 분류하겠습니다.'],
  ['한마음 한뜻으로 참여자를 모집합니다.', '참여자를 모집합니다.'],
  ['깨끗한 내일을 위한 힘찬 발걸음으로 자료를 모읍니다.', '자료를 모읍니다.'],
  ['풍성한 배움의 향기가 나는 강당을 빌립니다.', '강당을 빌립니다.'],
  ['자랑스러운 성과인 신규 서가를 설치했습니다.', '신규 서가를 설치했습니다.'],
  ['독서 문화의 꽃을 피울 강좌 9개를 개설합니다.', '강좌 9개를 개설합니다.'],
  ['한층 빛나는 도서관을 위해 강당을 정비합니다.', '강당을 정비합니다.'],
  ['꼼꼼하고 세심하게 장부에 대한 검토를 진행합니다.', '장부를 검토합니다.', 'S05'],
  ['온 정성을 다해 안전 점검을 실시하였습니다.', '안전 점검을 했습니다.', 'S05'],
  ['빈틈없는 보호를 위해 대출 기록 확인을 실시합니다.', '대출 기록을 확인합니다.', 'S05'],
  ['주민 편의를 마음에 새기며 운영 시간 조정을 진행합니다.', '운영 시간을 조정합니다.', 'S05'],
  ['소중한 서류의 보관을 필요로 합니다.', '서류 보관이 필요합니다.', 'S04'],
  ['반가운 소식이 누리집에 공개되어질 예정입니다.', '소식이 누리집에 공개될 예정입니다.', 'S06'],
  ['빛나는 성과가 표에 보여집니다.', '성과가 표에 보입니다.', 'S06'],
  ['눈부신 혁신으로 인쇄비 절감이 가능합니다.', '인쇄비를 줄일 수 있습니다.', 'S05'],
  ['마음을 담아 서가를 정비하고자 합니다.', '서가를 정비하고자 합니다.'],
  ['함께 빛나는 내일을 열겠습니다. 문을 엽니다.', '문을 엽니다.', 'S02'],
  ['책자를 나눕니다. 희망의 싹을 틔울 것으로 기대됩니다.', '책자를 나눕니다.', 'S02'],
  ['힘을 모아 배움의 길을 닦겠습니다.', '', 'S02'],
  ['사랑과 열정으로 더 큰 꿈을 이루었습니다.', '', 'S02'],
  ['밝은 내일을 함께 만들 수 있습니다.', '', 'S02'],
]

test('A21 measure plain improvements through the same editing pass', t => {
  const refused = []
  for (const [before, after, rule] of improved) {
    const result = edit(before, after, rule)
    if (result.rejected.length) refused.push([before, result.rejected[0].reason])
    else assert.deepEqual(result.edited, [{ at: 'b', rule: rule ?? 'S01', before, after }])
  }
  t.diagnostic('Plain improvements: ' + improved.length + ' refused ' + JSON.stringify(refused))
  assert.ok(improved.length >= 40)
  assert.ok(refused.length <= 4, JSON.stringify(refused))
})

test('A21 never drop a sentence with protected content, a question, duty, condition or request', () => {
  const other = '서가를 닦습니다.'
  for (const sentence of ['기증 도서는 23권입니다.', '낭독회는 화요일입니다.', '가온시가 관리합니다.',
    '「공간 관리 규칙」에 따릅니다.', '“자료”라고 씁니다.', '공간이 있습니까?', '방문하지 않습니다.',
    '회원만 신청합니다.', '이용할 때 서명합니다.', '날짜를 알려 주십시오.', '봉투에 담아야 합니다.',
    '열람증은 필수입니다.', '준비물을 확인해 주세요.', '책을 읽어 주세요.', '자리를 비워주세요.',
    '열람증을 챙기세요.', '다음 주에 보냅니다.', '이번 달에 옮깁니다.']) {
    for (const [before, after] of [[sentence, ''], [sentence + ' ' + other, other], [other + ' ' + sentence, other]]) {
      const result = edit(before, after, 'S02', 'fact')
      assert.equal(result.edited.length, 0, before)
      assert.ok(result.rejected[0].message)
    }
  }
  for (const sentence of ['온 마음을 다하겠습니다.', '희망이 싹틀 예정입니다.', '밝은 미래가 기대됩니다.',
    '꿈이 피어날 수 있습니다.', '긴 여정을 마쳤습니다.']) {
    const result = edit(sentence + ' ' + other, other, 'S02')
    assert.equal(result.edited.length, 1, sentence + JSON.stringify(result.rejected))
  }
})
