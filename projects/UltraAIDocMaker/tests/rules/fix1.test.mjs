import test from 'node:test'
import assert from 'node:assert/strict'
import { checkModel, checkContent, checkPrivacy } from '../../skills/ultra-ai-doc-maker/lib/rules/engine.mjs'
import { compareFacts } from '../../skills/ultra-ai-doc-maker/lib/rules/facts.mjs'
import { prosePortions } from '../../skills/ultra-ai-doc-maker/lib/rules/edit.mjs'
import { model, withBody, makeRule, styles, reading, lines, proposal, judgeEdits } from './fixture.mjs'

function check(check, text) {
  return checkModel(model(text), { rules: [makeRule(check, 'X')] }).filter(h => h.rule === 'X' && h.where.block)
}

function printed(check, ...texts) {
  const options = { rules: [makeRule(check, 'X')], type: 'letter', kind: 'local' }
  return checkContent(reading(lines(...texts)), options).filter(h => h.rule === 'X')
}

const ordinary = [
  ['arabic-number', '이천시장에게 보냅니다.'], ['arabic-number', '사천시와 협의합니다.'],
  ['arabic-number', '영천시가 참여합니다.'], ['arabic-number', '이사 회의를 엽니다.'],
  ['arabic-number', '이사 명단입니다.'], ['arabic-number', '기관 사이 분쟁을 조정합니다.'],
  ['arabic-number', '일일 일정을 알립니다.'], ['time-notation', '제3시험장에서 봅니다.'],
  ['time-notation', '오전 30명, 오후 25명이 참석합니다.'], ['time-notation', '18 시군이 참여합니다.'],
  ['time-notation', '제2시청각실에서 엽니다.'], ['time-notation', '운영 시간: 09:00~24:00'],
  ['time-notation', '경쟁률은 3 : 1입니다.'], ['time-format', '경쟁률은 3:1입니다.'],
  ['time-format', '축척 1:50 도면'], ['punctuation', '성비(남:여)는 같습니다.'],
  ['thousand-won', '2,134만 5천 원'], ['thousand-won', '입장료는 5천 원입니다.'],
  ['date-notation', '’26. 1. 5.까지 제출'], ['batch-label', '제1안 신설, 제2안 이전을 비교합니다.'],
  ['registration-field', '주민등록번호는 받지 않습니다.'],
]
for (const [name, text] of ordinary) {
  test('No false error for ' + name + ' ' + text, () => assert.deepEqual(check(name, text), []))
}
for (const [name, text] of [
  ['multiple-recipients', '수신  해든군수, 가온시장'],
  ['item-space', '4. 9.(금)에 엽니다.'],
  ['attachment-space', '붙임 자료를 참고하여 회신하여 주시기 바랍니다.  끝.'],
  ['attachments', '붙임 자료를 참고하여 회신하여 주시기 바랍니다.  끝.'],
  ['disclosure', '비공개 회의로 진행합니다.'],
]) {
  test('Prose and permitted forms ' + name, () => assert.deepEqual(printed(name, text), []))
}

const altered = [
  ['솔내에 20대, 한들에 35대를 둡니다.', '솔내에 35대, 한들에 20대를 둡니다.'],
  ['솔내 20대, 한들 35대', '한들 20대, 솔내 35대'],
  ['접수는 4. 1.부터, 심사는 4. 9.부터 합니다.', '접수는 4. 9.부터, 심사는 4. 1.부터 합니다.'],
  ['인원은 20명 이상입니다.', '인원은 20명 이하입니다.'],
  ['20명 이상, 10명 이하', '20명 이하, 10명 이상'],
  ['접수일부터 7일 이내', '접수일부터 7일 이후'],
  ['4. 9.까지 제출합니다.', '4. 9.부터 제출합니다.'],
  ['최소 5명', '최대 5명'], ['약 300명', '300명'],
  ['신고가 63건 늘었습니다.', '신고가 63건 줄었습니다.'],
  ['신고는 6건 증가, 문의는 2건 감소', '신고는 6건 감소, 문의는 2건 증가'],
  ['회의록은 공개합니다.', '회의록은 비공개합니다.'],
  ['20명 초과', '20명 미만'], ['신청 2일 전', '신청 2일 후'],
  ['배송비 포함, 수수료 제외', '배송비 제외, 수수료 포함'], ['유료입니다.', '무료입니다.'],
  ['신청을 허용합니다.', '신청을 거부합니다.'], ['미제출 기관', '제출 기관'],
  ['본 사업과 무관합니다.', '본 사업과 관련 있습니다.'],
  ['서류를 냅니다.', '서류를 내야 합니다.'], ['모두 참석합니다.', '일부 참석합니다.'],
  ['방문 또는 우편', '방문 및 우편'],
  ['해든군수가 비용을 부담하고 가온시장이 장비를 제공합니다.', '가온시장이 비용을 부담하고 해든군수가 장비를 제공합니다.'],
  ['담당은 김가온입니다.', '담당은 김해든입니다.'], ['김가온 씨가 발표합니다.', '김해든 씨가 발표합니다.'],
  ['가온시와 협의합니다.', '해든군과 협의합니다.'], ['중앙공원에서 엽니다.', '한빛공원에서 엽니다.'],
  ['내년에 시행합니다.', '올해 시행합니다.'], ['상반기에 시행합니다.', '하반기에 시행합니다.'],
  ['매월 점검합니다.', '매주 점검합니다.'],
]
for (const [a, b] of altered) {
  test('Reject meaning change ' + a, () => {
    for (const [before, after] of [[a, b], [b, a]]) {
      const reason = proposal(before, after).rejected[0]?.reason
      if (before === '약 300명') assert.equal(reason, 'lost')
      else assert.ok(['order', 'new-word', 'binding', 'number', 'date', 'name'].includes(reason), before + ' ' + reason)
    }
  })
}

test('Allow only spacing in an unchanged amount', () => {
  assert.ok(compareFacts('예산 480만원', '예산 480만 원').same)
  assert.ok(!compareFacts('예산 480만원', '예산 480천 원').same)
})

const ornament = [
  ['S01', ['차별화된 방식', '다채로운 행사', '풍성한 행사', '내실 있는 교육', '효율적으로 업무를 처리합니다',
    '적극적으로 홍보하겠습니다', '선제적으로 대응합니다', '지속적으로 관리하겠습니다',
    '원활한 행사 진행을 위하여', '최적의 환경', '쾌적한 환경', '세심하게 점검합니다',
    '철저히 점검하여 주시기 바랍니다', '심도 있는 논의', '뜻깊은 행사', '성황리에 마쳤습니다']],
  ['S02', ['4차 산업혁명 시대를 맞아 업무를 바꿉니다', '저출생 고령화 시대에 발맞추어 업무를 바꿉니다',
    '총력을 기울이겠습니다', '박차를 가하겠습니다', '행사 준비에 심혈을 기울였습니다',
    '시민 만족도 제고에 기여하겠습니다', '더 나은 내일을 열어 가겠습니다', '시민과 함께 도약하는 한 해가 되겠습니다',
    '귀 기관의 무궁한 발전을 기원합니다', '적극행정을 실현하겠습니다']],
  ['S03', ['이번 점검은 현황을 파악했다는 데 의의가 있습니다', '종합하면 예산이 부족합니다']],
]
for (const [id, items] of ornament) {
  for (const value of items) {
    test('Find ' + id + ' ' + value, () => {
      const hit = checkModel(model(value + '.'), { rules: styles }).find(h => h.rule === id)
      assert.equal(typeof hit?.suggest, 'string')
    })
  }
}

test('At least 80 distinct ornament entries with explicit proposals', () => {
  const entries = styles.slice(0, 2).flatMap(rule => rule.params.entries)
  assert.ok(new Set(entries.map(e => e.pattern)).size >= 80)
  assert.ok(entries.every(e => typeof e.suggest === 'string'))
})
for (const text of ['▪ 안내', '▶ 항목', '공개될 경우 직무수행을 현저히 곤란하게 하는 정보']) {
  test('Protect legal language and symbols ' + text, () => {
    assert.deepEqual(checkModel(model(text), { rules: styles }).filter(h => h.group === 'style'), [])
  })
}

test('One exchange character notice across the whole letter', () => {
  const hits = checkModel(withBody('• 내용', '⇨ 설명', '• 보충'), { rules: [] })
  assert.equal(hits.filter(h => h.rule === 'exchange-charset').length, 1)
})

for (const text of ['사업자등록번호 123-45-67890', '고유번호 123-12-12345', '관리번호 2027-01-000123', '계약번호 2027-0409-123456']) {
  test('Do not treat a public identifier as an account ' + text.split(' ')[0], () => {
    assert.deepEqual(checkPrivacy([text]), [])
  })
}

for (const value of ['210101-3000002', '０００２２９－３０００００１', '210101 - 3000001']) {
  test('Warn on a valid domestic date and gender, including separated or wide digits ' + value.length, () => {
    const hits = checkPrivacy([value])
    assert.equal(hits[0]?.rule, 'privacy-registration')
    assert.doesNotMatch(hits[0].text, /[0-9０-９]/u)
  })
}

test('Editing checks stay local for a large document', () => {
  const prose = '가온시는 2027. 4. 9.까지 시설 점검 결과를 정리해 해든군수에게 알리고, 문제가 있으면 다시 점검할 예정입니다. '.repeat(24)
  const doc = withBody(...Array.from({ length: 399 }, (_, i) => i < 60 ? i + '번 창구의 결과가 공개되어질 예정입니다.' : prose))
  const { portions } = prosePortions(doc, checkModel(doc, { rules: styles }))
  const edits = portions.flatMap(p => p.places).filter(p => p.findings.length).map(p => JSON.stringify({ t: 'fix', rule: 'S06', at: p.at, text: p.text.replace('되어질', '될') }))
  const start = process.cpuUsage()
  const result = judgeEdits(doc, edits.join('\n'), { rules: styles, portions })
  const cost = process.cpuUsage(start)
  assert.equal(result.edited.length, 60)
  assert.ok(cost.user + cost.system < 3500000, '3.5 CPU seconds exceeded')
})

for (const char of ['1', '“']) {
  test('Avoid quadratic work on long runs of ' + char, () => {
    const doc = withBody(...Array(40).fill(char.repeat(4000)))
    const start = process.cpuUsage()
    checkModel(doc, { rules: styles, given: '요청' })
    const cost = process.cpuUsage(start)
    assert.ok(cost.user + cost.system < 1500000, '1.5 CPU seconds exceeded')
  })
}

test('Do not mark a number in a teaching example or a judgment reference as a writing error', () => {
  assert.deepEqual(check('arabic-number', '(예) 사십명 → 사십 명'), [])
  assert.deepEqual(check('date-format', '참고(가온지법 2027.4.9., 2027구합10000)'), [])
})

test('Distinguish calendar identifiers from passport labels', () => {
  assert.deepEqual(checkPrivacy('관리 기호 M20270409'), [])
  assert.equal(checkPrivacy('여권번호 M20270409')[0].rule, 'privacy-passport')
})

test('Keep bounds in text with and without a numeric date', () => {
  for (const [a, b] of [
    ['신청일부터 계산합니다.', '신청일까지 계산합니다.'],
    ['등록 전 확인합니다.', '등록 후 확인합니다.'],
    ['공고일 이후', '공고일 이내'],
    ['30건 초과, 40건 미만', '30건 미만, 40건 초과'],
    ['공사비 포함, 수수료 제외', '수수료 포함, 공사비 제외'],
    ['30개는 솔내, 10개는 한들', '30개는 한들, 10개는 솔내'],
  ]) assert.ok(['order', 'new-word', 'lost'].includes(proposal(a, b).rejected[0]?.reason), a)
})

test('Apply spacing alone in an amount while correcting a style signal', () => {
  const doc = model('결론적으로 예산은 480만원입니다.')
  const { portions } = prosePortions(doc, checkModel(doc, { rules: styles }))
  const result = judgeEdits(doc, JSON.stringify({ t: 'fix', rule: 'S05', at: 'b', text: '예산은 480만 원입니다.' }), { rules: styles, portions })
  assert.equal(result.edited.length, 1)
})

test('Suggestion for ornament respects names, titles, laws and technical terms', () => {
  const doc = withBody('차별화된 서비스로 적극적인 참여를 이끌겠습니다.', '내실 있는 협동조합이 주최합니다.',
    '다채로운 행사 안내를 보냅니다.', '「선제적으로 대응하는 시설 관리 조례」에 따릅니다.',
    '효율적인 경우에만 허용합니다.', '체계적인 처리를 위하여 개발한 시스템을 말합니다.',
    '비효율적인 운영을 중단합니다.', '현저히 곤란하게 하는 정보는 제외합니다.')
  doc.head.to = ['내실 있는 협동조합']
  doc.attachments = [{ title: '다채로운 행사 안내', count: 1, unit: '부' }]
  assert.deepEqual(checkModel(doc, { rules: styles }).filter(h => h.group === 'style')
    .map(h => [h.where.block, h.text]), [['b0', '차별화된'], ['b0', '적극적인']])
})

test('Suggest trimming a routine pledge without swallowing a concrete preceding request', () => {
  const text = '예약 대장을 작성하고, 행사 준비에 적극 노력하겠습니다.'
  const found = checkModel(model(text), { rules: styles }).find(h => h.rule === 'S02')
  assert.equal(found?.text, '행사 준비에 적극 노력하겠습니다.')
  assert.equal(found.suggest, '')
})

test('Separate multiple procedural steps even when one asks for revision if needed', () => {
  const text = '담당 부서는 신청 내용을 확인하고 필요한 경우에는 신청인에게 안내하여 ' +
    '자료를 다시 받으며 담당자는 내용을 검토하고 그 결과를 관계 부서와 공유하여 ' +
    '각 부서의 의견을 받은 뒤 신청인에게 결과와 문의 방법을 알리고 담당 부서의 기록 대장에 일자와 내용을 적습니다.'
  assert.ok(checkModel(model(text), { rules: styles }).some(h => h.rule === 'S08'))
})

test('Tie each value to the distinguishing part of an item with a shared noun', () => {
  const before = '솔내 주차장 20대, 한들 주차장 35대'
  assert.equal(proposal(before, '솔내 주차장 35대, 한들 주차장 20대').rejected[0].reason, 'order')
  assert.equal(proposal(before, '한들 주차장 20대, 솔내 주차장 35대').rejected[0].reason, 'order')
  assert.ok(!compareFacts(before, '한들 주차장 35대, 솔내 주차장 20대').same)
})

test('An unrelated list is not evidence of the kinds being advertised', () => {
  const doc = withBody('다양한 방법으로 도로·하천을 관리합니다.', '다양한 시설을 점검합니다. 학교·공원은 닫습니다.',
    '다양한 물품(종이·연필)을 나눕니다.', '학교·공원 등 다양한 시설을 관리합니다.')
  const hits = checkModel(doc, { rules: styles }).filter(h => h.rule === 'S01')
  assert.deepEqual(hits.map(h => h.where.block), ['b0', 'b1'])
})

test('A count of facilities does not qualify an ornamental description of the method', () => {
  const doc = model('획기적인 방식으로 창구 3곳을 운영합니다.')
  const { portions } = prosePortions(doc, checkModel(doc, { rules: styles }))
  assert.equal(portions[0].places.filter(p => p.findings.length).length, 1)
  const after = '창구 3곳을 운영합니다.'
  const answer = judgeEdits(doc, JSON.stringify({ t: 'fix', rule: 'S05', at: 'b', text: after }), { rules: styles, portions })
  assert.equal(answer.edited.length, 1)
})

test('Reject only the deletion that creates a new connective warning across adjacent paragraphs', () => {
  const doc = withBody('또한 시설을 확인합니다.', '가온시는 현장을 찾습니다.', '총력을 기울이겠습니다.',
    '한편 다른 시설을 조사합니다.', '다채로운 행사입니다.')
  const { portions } = prosePortions(doc, checkModel(doc, { rules: styles }))
  const changes = [{ t: 'fix', rule: 'S02', at: 'b2', text: '' }, { t: 'fix', rule: 'S01', at: 'b4', text: '행사입니다.' }]
  const result = judgeEdits(doc, changes.map(x => JSON.stringify(x)).join('\n'), { rules: styles, portions })
  assert.equal(result.rejected[0].reason, 'new-finding')
  assert.match(result.rejected[0].message, /S07/u)
  assert.equal(result.edited[0].at, 'b4')
  assert.equal(result.model.body.length, 5)
})

test('R026 accepts a single tab or space after the marker and keeps single-item checks', () => {
  const rows = Array.from({ length: 66 }, (_, i) => (i + 1) + '.\t점검 대상')
  assert.equal(printed('item-space', ...rows).length, 0)
  assert.deepEqual(printed('item-space', '1. 대상', '  가.\t시설', '  나. 장비', '2.\t기간'), [])
  for (const gap of ['', '  ', '\t ', ' \t', '\t\t', '\n', '\u3000']) {
    const hits = printed('item-space', '1.' + gap + '대상', '2.\t기간')
    assert.equal(hits.length, 1)
    assert.equal(hits[0].where.path, 'content.0')
  }
  const single = printed('item-space', '1.\t대상')
  assert.equal(single.length, 1)
  assert.match(single[0].message, /하나/u)
})

test('Keep an obligatory statutory procedure and a named technical process', () => {
  const doc = withBody('기관의 장은 안전 점검을 실시하고 그 결과를 제출하여야 한다.',
    '연계 시스템은 송신처리를 수행한다.', '시설 점검을 실시합니다.')
  const hits = checkModel(doc, { rules: styles }).filter(h => h.rule === 'S05')
  assert.deepEqual(hits.map(h => h.where.block), ['b2'])
})

test('Trim praise without removing a factual purpose or an operational classification', () => {
  const doc = withBody('입주할 수 있도록 적극 노력하겠습니다.', '과제별로 체계적으로 분류합니다.',
    '사업에 작게나마 기여할 수 있을 것으로 기대합니다.')
  const signals = checkModel(doc, { rules: styles }).filter(h => h.rule === 'S01' || h.rule === 'S02')
  assert.deepEqual(signals.map(h => [h.where.block, h.text]), [['b0', '적극'], ['b2', '작게나마']])
})

test('S02 deletes only padding before a fixed request ending', () => {
  const doc = model('준비에 만전을 기하여 주시기 바랍니다.')
  const hits = checkModel(doc, { rules: styles })
  const hit = hits.find(h => h.rule === 'S02')
  assert.equal(hit?.suggest, '')
  const text = doc.body[0].text.replace(hit.text, hit.suggest)
  assert.equal(text, '준비하여 주시기 바랍니다.')
  const { portions } = prosePortions(doc, hits)
  const result = judgeEdits(doc, JSON.stringify({ at: 'b', t: 'fix', rule: 'S05', text }), { rules: styles, portions })
  assert.equal(result.edited.length, 1)
})
