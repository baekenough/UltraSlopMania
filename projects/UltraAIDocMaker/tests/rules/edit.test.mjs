import test from 'node:test'
import assert from 'node:assert/strict'
import { compareFacts } from '../../skills/ultra-ai-doc-maker/lib/rules/facts.mjs'
import { checkModel, checkContent } from '../../skills/ultra-ai-doc-maker/lib/rules/engine.mjs'
import { editPlaces, checkEdits, prosePortions } from '../../skills/ultra-ai-doc-maker/lib/rules/edit.mjs'
import { cases, styles, model, makeRule, reading, lines, withBody, judgeEdits } from './fixture.mjs'

const names = ['가온시', '해든군', '김가온']
const rules = [...styles, makeRule('metadata'), makeRule('date-format', 'R013'), makeRule('punctuation', 'R019')]

function prepare(doc, map, active = rules) {
  const findings = checkModel(doc, { rules: active, map })
  const { portions } = prosePortions(doc, findings, { map, rules: active })
  return { rules: active, map, portions }
}

function pagePlaces(doc, map, active = rules) {
  return editPlaces(doc, checkModel(doc, { rules: active, map }), { rules: active, map })
}

function fix(at, text, rule = 'S01') {
  return JSON.stringify({ t: 'fix', at, text, rule })
}

test('A21 all supplied comparisons and applicable edits', () => {
  for (const { before, after, accepted, reason } of cases.edits) {
    const doc = model(before)
    const options = prepare(doc)
    const findings = pagePlaces(doc)[0]?.findings ?? []
    const comparison = compareFacts(before, after, { names, findings })
    assert.equal(comparison.same, accepted, before + JSON.stringify(comparison))
    assert.equal(comparison.differences[0]?.kind, reason)
    if (!findings.length) {
      assert.ok(!accepted)
      continue
    }
    const result = judgeEdits(doc, fix('b', after), options)
    assert.equal(result.edited.length, accepted ? 1 : 0, before + JSON.stringify(result.rejected))
    if (!accepted) assert.ok([reason, 'new-word', 'order'].includes(result.rejected[0]?.reason), before)
    assert.equal(doc.body[0].text, before)
    if (!accepted) continue
    assert.deepEqual(checkModel(result.model, { rules }), [])
    assert.deepEqual(checkContent(reading(lines(after)), { rules, model: result.model }), [])
  }
})

test('A21 multisets, units, quotations, titles, polarity and certainty', () => {
  for (const [kind, before, after] of [
    ['number', '3건, 3건', '3건'], ['number', '3개소', '3곳'], ['number', '금1,000원', '금1000원'],
    ['date', '09:00~11:00', '09:00~11:30'], ['date', '2027년 2월 1일', '2027년 2월 2일'],
    ['name', '가온시와 해든군', '가온시'], ['name', '박해든 과장이', '최해든 과장이'],
    ['name', 'PDF와 DOCX', 'DOCX'], ['citation', '시설관리과-111', '시설관리과-112'],
    ['citation', '제7조제3항', '제7조제1항'], ['quote', '‘두 곳’', '‘한 곳’'],
    ['question', '[[q:time]]', '[[q:date]]'], ['binding', '없습니다.', '있습니다.'],
    ['binding', '아닙니다.', '맞습니다.'],
    ['binding', '제출할 수 있습니다.', '제출해야 합니다.'],
    ['binding', '제출할 예정입니다.', '제출을 기대합니다.'], ['binding', '제출했습니다.', '제출합니다.'],
    ['binding', '제출하여 주시기 바랍니다.', '제출하십시오. 제출해야 합니다.'],
  ]) assert.equal(compareFacts(before, after, { names }).differences[0]?.kind, kind, before)
  assert.ok(!compareFacts('공사 3건과 조사 2건', '조사 2건과 공사 3건', { names }).same)
  assert.ok(compareFacts('신청이 가능합니다.', '신청할 수 있습니다.', { names }).same)
  const vow = '기한을 지키겠습니다.'
  assert.ok(compareFacts(vow, '', { names, findings: [{ text: vow, suggest: '' }] }).same)
  assert.ok(compareFacts(vow, '', { names }).same)
  assert.ok(compareFacts('점검합니다.', '점검하겠습니다.').same)
  assert.ok(compareFacts('하지 않았습니다.', '하지 못했습니다.').same)
  for (const fact of ['3개소', '김가온', '“약속”', '제3조', '2027. 2. 1.', '[[q:who]]']) {
    const text = fact + ' ' + vow
    assert.ok(!compareFacts(text, '', { names, findings: [{ text, suggest: '' }] }).same)
  }
})

test('A21 only named places, one answer each, last complete record, and no structural changes', () => {
  const doc = withBody('혁신적인 계획입니다.', '문서를 효과적으로 관리합니다.', '획기적인 계획입니다.')
  const saved = structuredClone(doc)
  const records = [
    fix('foot.phone', '대체'), fix('b0', '계획입니다.'), fix('b0', '다른 계획입니다.'),
    JSON.stringify({ t: 'keep', at: 'b1', why: 'term' }),
    '{"t":"fix","at":"b2","text":"개',
  ].join('\r\n')
  const result = judgeEdits(doc, records, prepare(doc))
  assert.deepEqual(doc, saved)
  assert.deepEqual(result.edited, [{ at: 'b0', rule: 'S01', before: saved.body[0].text, after: '계획입니다.' }])
  assert.deepEqual(result.rejected.map(h => h.reason), ['place', 'twice'])
  assert.deepEqual(result.kept, [{ at: 'b1', why: 'term' }])
  const tail = '{"t":"done","portion":1,"read":5}\n' + fix('b1', '')
  assert.deepEqual(judgeEdits(doc, tail, prepare(doc)).model, doc)
  for (const s of [null, {}, 1, '[]\nnull\n""\n7', '{', 'bad\n', '{"t":"keep"}']) {
    assert.doesNotThrow(() => judgeEdits(doc, s, prepare(doc)))
  }
})

test('A21 independent edits reject new findings and changed facts, protected words, long and stale records', () => {
  const doc = withBody('다음과 같이 혁신적인 대안을 제시합니다.', '결론적으로 12명입니다.', '획기적인 결과입니다.',
    '효과적으로 관리합니다.', '다양한 제안을 냅니다.', '성공적으로 마쳤습니다.')
  const result = judgeEdits(doc, [
    fix('b0', '대안을 제시합니다.'), fix('b1', ''), fix('b2', '결과입니다!'),
    fix('b3', doc.body[3].text), fix('b4', '가'.repeat(4001)), fix('b5', '마쳤습니다.'),
  ].join('\n'), prepare(doc))
  assert.deepEqual(result.rejected.map(r => r.reason), ['place', 'number', 'new-finding', 'no-change', 'too-long'])
  assert.equal(result.edited[0].at, 'b5')
  const stale = prepare(doc)
  doc.body[2].text = '변경 사항입니다.'
  assert.equal(judgeEdits(doc, fix('b2', ''), stale).rejected[0].reason, 'place')
  const extra = JSON.stringify({ t: 'fix', at: 'b1', text: '12명입니다.', approval: '값' })
  assert.equal(judgeEdits(doc, extra, prepare(doc)).rejected[0].reason, 'place')
})

test('A21 whole deletion is limited to unprotected leaf paragraphs, notes and items', () => {
  const text = '안전한 시설 조성에 만전을 기하겠습니다.'
  for (const t of ['note', 'para', 'item', 'heading']) {
    const doc = model('', { body: [{ t, id: 'b', level: 1, text }] })
    const result = judgeEdits(doc, fix('b', ''), prepare(doc))
    assert.equal(result.edited.length, Number(t !== 'heading'))
  }
  const doc = model('', { body: [
    { t: 'item', id: 'b', level: 1, text },
    { t: 'item', id: 'c', level: 2, text: '검토를 진행합니다.' },
  ] })
  const result = judgeEdits(doc, [fix('b', ''), fix('c', '')].join('\n'), prepare(doc))
  assert.deepEqual(result.rejected.map(h => h.reason), ['place'])
  assert.equal(result.edited[0].at, 'c')
})

test('A21 title, summary, table body and text form values, excluding protected places', () => {
  const text = '혁신적인 계획'
  const doc = model('', {
    title: text, meta: { summary: text, keywords: [text] },
    body: [{ t: 'table', id: 'b5', caption: text, head: [text], rows: [['점검'], ['결과'], [text]], align: ['left'] }],
    head: { to: ['해든군수'], via: '' }, foot: { sender: '가온시장' },
  })
  const options = prepare(doc)
  assert.deepEqual(pagePlaces(doc).map(p => p.at), ['title', 'b5:2:0', 'summary'])
  const result = judgeEdits(doc, pagePlaces(doc).map(p => fix(p.at, '계획')).join('\n'), options)
  assert.equal(result.edited.length, 3)
  assert.equal(result.model.body[0].head[0], text)
  assert.equal(result.model.body[0].rows[2][0], '계획')
  const form = { id: 'F0000', values: { subject: text, date: text, signature: text, choice: [text] } }
  const fields = ['text', 'date', 'human', 'choice'].map((kind, i) => ({ key: Object.keys(form.values)[i], kind, action: 'put' }))
  const formDoc = model('', { type: 'form', form })
  const formOptions = prepare(formDoc, { fields })
  assert.deepEqual(pagePlaces(formDoc, { fields }).map(p => p.at), ['value:subject'])
  const edited = judgeEdits(formDoc, fix('value:subject', '계획'), formOptions)
  assert.equal(edited.model.form.values.subject, '계획')
  assert.equal(edited.model.form.values.signature, text)
})

test('A21 open questions, privacy and help excluded, explicit editable legal rules only', () => {
  const doc = withBody('[[q:date]]에 혁신적인 계획을 냅니다.', '효과적으로 gaon@example.invalid에 알립니다.', '몇일간 쉽니다.')
  const rule = makeRule('terms', 'R010', { words: ['몇일'] })
  assert.deepEqual(pagePlaces(doc, null, [...styles, rule]), [])
  const options = prepare(doc, null, [...styles, { ...rule, edit: true }])
  assert.deepEqual(pagePlaces(doc, null, options.rules).map(p => p.at), ['b2'])
  const correction = fix('b2', '며칠간 쉽니다.')
  assert.equal(judgeEdits(doc, correction, options).rejected[0].reason, 'new-word')
  const hit = options.portions[0].places.find(p => p.at === 'b2').findings[0]
  hit.suggest = '며칠간'
  assert.equal(judgeEdits(doc, correction, options).edited.length, 1)
  assert.deepEqual(editPlaces(doc, [{ rule: 'form-length', group: 'help', where: { block: 'b2' } }]), [])
})

test('A21 deletion respects protected labels, and unrelated vows retain certainty', () => {
  const text = '최선을 다하겠습니다.'
  assert.ok(compareFacts(text, text, { names }).same)
  const before = '획기적인 방안입니다. ' + text
  assert.ok(compareFacts(before, '방안입니다. ' + text, { names }).same)
  const doc = model('혁신적인 방법 : 점검')
  const result = judgeEdits(doc, fix('b', ''), prepare(doc))
  assert.equal(result.rejected[0].reason, 'place')
  assert.equal(judgeEdits(doc, fix('b', '방법: 점검'), { rules, portions: [] }).rejected[0].reason, 'place')
})

test('A21 forecasts and promises go to the judge, institution names and word order stay protected', () => {
  const doc = model('결론적으로 민원이 대폭 줄어들 것으로 기대되며, 아울러 가온시는 공사 관리에 만전을 기하겠습니다.')
  const options = prepare(doc)
  const findings = pagePlaces(doc)[0].findings
  const vow = findings.find(h => h.rule === 'S02')
  assert.equal(vow.text, '아울러 가온시는 공사 관리에 만전을 기하겠습니다.')
  const shorter = '민원이 줄어들 것으로 기대됩니다.'
  const changes = compareFacts(doc.body[0].text, shorter, { names, findings })
  assert.deepEqual(changes.differences.map(d => d.kind), ['name'])
  const missing = judgeEdits(doc, fix('b', shorter), options).rejected[0]
  assert.equal(missing.reason, 'name')
  assert.match(missing.message, /기관명/u)
  const pledge = checkEdits(doc, fix('b', shorter + ' 가온시는 공사를 관리하겠습니다.'), options)
  assert.equal(pledge.rejected[0].reason, 'new-finding')
  assert.match(pledge.rejected[0].message, /S02/u)
  const retained = judgeEdits(doc, fix('b', '가온시는 민원이 줄어들 것으로 기대합니다.'), options)
  assert.equal(retained.rejected[0].reason, 'order')
  const changed = judgeEdits(doc, fix('b', '민원이 줄어들 것으로 가온시는 관리합니다.'), options, 'certainty').rejected[0]
  assert.equal(changed.reason, 'lost')
})

test('A21 project, passive and empty frame edits retain the project facts', () => {
  const doc = withBody(
    '가온시는 급변하는 환경 속에서 시민의 삶의 질 향상에 기여하기 위하여 하천 산책로 정비를 혁신적으로 추진합니다.',
    '정비 구간 2.4km에 대한 안전 점검을 2027. 4. 5.부터 진행할 예정이며, 결과는 시 누리집을 통해 공개되어질 예정입니다.',
    '공사 기간에는 산책로 이용이 불가능하다고 할 수 있으며, 이용자는 우회로를 이용하여 주시기 바랍니다.',
  )
  const edited = judgeEdits(doc, [
    fix('b0', '가온시는 하천 산책로 정비를 추진합니다.'),
    fix('b1', doc.body[1].text.replace('공개되어질', '공개될')),
    fix('b2', doc.body[2].text.replace('불가능하다고 할 수 있으며', '불가능하며')),
  ].join('\n'), prepare(doc))
  assert.deepEqual(edited.rejected, [])
  assert.equal(edited.edited.length, 3)
  assert.deepEqual(checkModel(edited.model, { rules }), [])
  const changed = judgeEdits(doc, fix('b0', '가온시는 하천 산책로를 정비합니다!'), prepare(doc))
  assert.equal(changed.rejected[0].reason, 'new-finding')
  assert.match(changed.rejected[0].message, /S10/u)
})
