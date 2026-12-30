import test from 'node:test'
import assert from 'node:assert/strict'
import { checkModel, checkContent } from '../../skills/ultra-ai-doc-maker/lib/rules/engine.mjs'
import { mask, fixedSpans } from '../../skills/ultra-ai-doc-maker/lib/rules/style.mjs'
import { protectedSpans } from '../../skills/ultra-ai-doc-maker/lib/rules/facts.mjs'
import { cases, styles, model, lines, table, withBody, reading } from './fixture.mjs'

const rules = styles
const onlyStyle = hits => hits.filter(hit => hit.group === 'style')

function inspect(text, patch = {}) {
  const doc = model(text, patch)
  const found = onlyStyle(checkModel(doc, { rules }))
  const file = checkContent(reading(lines('1. ' + text + '  끝.')), { rules, model: doc })
  assert.deepEqual(onlyStyle(file), found)
  return found.map(hit => hit.rule)
}

test('A20 supplied bad, good and fixed passages on model and printed content', () => {
  assert.ok(cases.bad.length >= 12 && cases.good.length >= 12)
  for (const { text, must, may } of cases.bad) {
    const actual = inspect(text)
    assert.ok(must.every(id => actual.includes(id)), text + ' ' + actual)
    assert.ok(actual.every(id => [...must, ...may].includes(id)), text + ' ' + actual)
  }
  for (const text of [...cases.good, ...cases.fixed]) assert.deepEqual(inspect(text), [], text)
})

for (const r of rules) {
  test('A20 ' + r.id + ' across types, scopes, quotes and fixed expressions', () => {
    assert.equal(r.severity, 'warning')
    assert.match(r.source.place, /K\d/u)
    assert.ok(inspect(r.bad, { type: 'minutes', institution: { name: '해든군', kind: 'private' } }).includes(r.id))
    assert.deepEqual(inspect(r.good), [])
    assert.deepEqual(inspect('“' + r.bad + '”에 따라 조치합니다.'), [])
    assert.deepEqual(inspect('「' + r.bad + '」 제5조에 따라 조치합니다.'), [])
    assert.deepEqual(inspect('관련: ' + r.bad), [])
  })
}

test('A20 other signals and context controls', () => {
  for (const [id, text] of [
    ['S01', '다양한 사업을 시행합니다.'], ['S01', '업무를 효과적으로 처리합니다.'],
    ['S02', '안전한 내일을 위해 최선을 다하겠습니다.'],
    ['S03', '지원한다는 점에서 의미가 있습니다.'],
    ['S04', '사업에 대한 조사에 대한 자료를 보냅니다.'],
    ['S05', '자료 확인을 진행합니다.'], ['S06', '명단은 공개되어집니다.'],
    ['S07', '또한 신청을 받습니다. 일정을 정합니다. 한편 안내를 시작합니다.'],
    ['S09', '비용이 현저히 줄었습니다.'], ['S10', '계획을 확인하세요.🙂'],
  ]) assert.ok(inspect(text).includes(id), text)
  for (const s of [
    '공사의 성공 여부를 확인합니다.', '교육의 효과를 알아봅니다.', '행사 진행 순서를 안내합니다.',
    '다양한 시설(학교, 도서관, 체육관)을 점검합니다.', '도서관과 학교 등 다양한 시설을 점검합니다.',
    '다양한 물품(가방, 공책 등)을 배부합니다.',
    '누리집을 통하여 접수합니다.', '정문을 통하여 강당으로 갑니다.', '학교 앞에 있어 찾기 쉽습니다.',
    '점검에 대한 의견을 보냅니다.', '처리가 늦어질 수 있습니다.', '비가 오면 연기할 수 있습니다.',
    '지원 신청을 받습니다. 따라서 신청서는 보관합니다.', '검토 진행 상황', '검토를 진행함',
    '새 낱말은 아직 알려지지 않았습니다.', '전문가가 참여한 현장 조사입니다.',
    '주민의 삶의 질 향상에 기여하는 방향으로 운영하여야 합니다.', '서비스 플랫폼을 이용합니다.', '신청 건수가 35%로 크게 늘었습니다.',
    '가온시 조사에 따르면 비용이 대폭 줄었습니다.', '하천을 크게 두 구간으로 나누어 점검합니다.',
    '다음과 같이 진행하고자 합니다.', '신청하여 주시기 바랍니다.',
    '“급변하는 환경”에서 ‘새로운 도약’을 읽었습니다.', '『혁신적인 방식』과 《새로운 도약》을 읽습니다.',
    '가온시의 안내문은 “' + '다양한 방법으로 개선하고 '.repeat(20) + '”입니다.',
  ]) assert.deepEqual(inspect(s), [], s)
})

test('A20 protected indices, personal names, attachment titles, labels and headers', () => {
  const text = '“🙂혁신적인” 다음과 같이 혁신적인 의견을 냅니다.'
  const masked = mask(text, [...protectedSpans(text), ...fixedSpans(text)])
  assert.equal(masked.length, text.length)
  assert.equal(masked.indexOf('혁신적인'), text.lastIndexOf('혁신적인'))
  const doc = model('새로운 도약 계획을 보냅니다.', {
    head: { to: ['혁신적인 방식'], via: '' },
    foot: { sender: '성공적으로' }, attachments: [{ title: '새로운 도약 계획', count: 1, unit: '부' }],
  })
  doc.body.push({ t: 'table', id: 't', caption: '', head: ['다양한 항목'], rows: [['결과']], align: ['left'] })
  assert.deepEqual(onlyStyle(checkModel(doc, { rules })), [])
  assert.deepEqual(onlyStyle(checkContent(reading(lines('새로운 도약 계획을 보냅니다.', table('다양한 항목', '결과'))), { rules, model: doc })), [])
  assert.deepEqual(inspect('혁신적인 사업: 점검'), [])
})

test('A20 original form labels stay out, filled text is checked and foreign files carry a notice', () => {
  const form = { id: 'F0000', values: { subject: '비용이 대폭 늘었습니다.', printed: '새로운 도약' } }
  const doc = model('', { type: 'form', title: '다양한 방법', form })
  const map = { fields: [{ key: 'subject', kind: 'text', action: 'put' }, { key: 'printed', kind: 'human', action: 'none' }] }
  const content = [table('혁신적인 사업', table('새로운 도약', form.values.subject))]
  const found = checkContent(reading(content), { rules, model: doc, map })
  assert.deepEqual(onlyStyle(found).map(h => h.rule), ['S09'])
  assert.deepEqual(onlyStyle(found), onlyStyle(checkModel(doc, { map, rules })))
  const foreign = checkContent(reading(content), { rules })
  assert.ok(foreign.some(h => h.rule === 'printed-text'))
  assert.ok(foreign.some(h => h.rule === 'S01'))
  const changed = checkContent(reading(lines('효과적으로 알립니다.')), { rules, model: model() })
  assert.ok(changed.some(h => h.rule === 'S01'))
})

test('A20 connective window crosses adjacent body paragraphs only', () => {
  const doc = withBody('또한 접수합니다.', '점검합니다.', '그리고 알립니다.')
  const hits = checkModel(doc, { rules })
  assert.equal(hits[0].rule, 'S07')
  assert.equal(hits[0].where.block, 'b2')
  assert.deepEqual(hits, checkContent(reading(lines(...doc.body.map(b => b.text))), { rules, model: doc }))
  assert.deepEqual(inspect('또한 접수합니다. 심사합니다. 기록합니다. 그리고 알립니다.'), [])
})

test('A20 coordinated empty frames and a specific administrative project', () => {
  for (const ending of ['있으며', '있으나', '있고', '있지만']) {
    assert.ok(inspect('산책로 이용이 불가능하다고 할 수 ' + ending + ', 우회로를 이용하십시오.').includes('S03'))
  }
  assert.deepEqual(inspect('비가 오면 행사를 연기할 수 있으며, 신청자는 환불받을 수 있습니다.'), [])
  assert.ok(inspect('정비를 추진합니다.').includes('S05'))
  assert.ok(inspect('가온시는 정비를 추진합니다.').includes('S05'))
  for (const text of [
    '가온시는 하천 산책로 정비를 추진합니다.', '해든군은 도로 정비를 추진합니다.',
    '정비를 추진할 기간은 2027. 4. 5.부터입니다.', '가온시는 내년부터 정비를 추진합니다.',
    '정비를 추진할 구간은 2.4km입니다.', '정비를 추진할 대상은 도서관입니다.',
    '가온시는 공사 기간에 매주 산책로를 점검하겠습니다.',
  ]) assert.deepEqual(inspect(text), [], text)
  const obvious = '가온시는 공사를 관리하겠습니다.'
  const hit = checkModel(model(obvious), { rules }).find(f => f.rule === 'S02')
  assert.equal(hit.suggest, '')
  assert.equal(hit.text, obvious)
  assert.deepEqual(inspect('가온시는 공사를 매일 관리하겠습니다.'), [])
  assert.deepEqual(inspect('가온시는 하천 공사를 관리하겠습니다.'), [])
})
