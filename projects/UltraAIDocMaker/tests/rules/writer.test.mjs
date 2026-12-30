import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { composeHwpx } from '../../skills/ultra-ai-doc-maker/lib/hwpx/compose.mjs'
import { readHwpxContent } from '../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs'
import { checkContent, checkModel, loadRules } from '../../skills/ultra-ai-doc-maker/lib/rules/engine.mjs'
import { prosePortions } from '../../skills/ultra-ai-doc-maker/lib/rules/edit.mjs'
import { model, styles, reading, lines, table, makeRule, judgeEdits } from './fixture.mjs'

const official = JSON.parse(readFileSync(new URL('../../skills/ultra-ai-doc-maker/data/rules.json', import.meta.url)))
const rules = loadRules(official, styles)
const recipients = ['해든군수(시설과장)', '가온시장(안전과장)']

function document(type, count) {
  const doc = model('', { type })
  doc.head.to = recipients.slice(0, count)
  if (type === 'internal') {
    doc.head.to = ['내부결재']
    doc.foot.cooperators = ['시설과장', '안전과장'].slice(0, count)
    doc.foot.sender = ''
  }
  const text = [
    '「가온시 시설 관리 조례」 제5조에 따라 다음 시설을 점검합니다.',
    '도서관 점검 기간: 2027. 4. 5.(월)~4. 9.(금)',
    '체육관 점검 시간: 09:00~18:00',
    '가온시는 예산 25만 원의 14%인 3만 5천 원을 부담합니다.',
    '담당자: 시설과 김가온 주무관(000-0000-0000)',
    '점검 결과를 시설과에 알립니다.',
  ]
  doc.body = text.map((s, i) => ({ t: 'item', id: 'b' + i, level: [1, 2, 2, 1, 1, 1][i], text: s }))
  doc.body.splice(4, 0, { id: 'fees', t: 'table', caption: '점검 비용', head: ['항목', '금액'],
    rows: [['점검비', '25만 원'], ['분담금', '3만 5천 원']], align: ['left', 'right'] })
  if (type === 'press') doc.body.unshift({ id: 'lead', t: 'para', text: '가온시는 도서관과 체육관을 점검합니다.' })
  return doc
}

for (const type of ['letter', 'internal', 'announcement', 'report', 'plan', 'minutes', 'press']) {
  for (const count of [1, 2]) {
    test('Check actual writer output for ' + type + ' with ' + count + (type === 'internal' ? ' cooperators' : ' recipient inputs'), async () => {
      const doc = document(type, count)
      const { bytes } = await composeHwpx(doc)
      const output = await readHwpxContent(bytes)
      // Font availability is a property of the machine, tested separately.
      const options = { rules, model: doc, availableFonts: output.layout.fonts }
      const printed = JSON.stringify(output.content)
      for (const value of ['25만 원', '3만 5천 원', '2027. 4. 5.(월)~4. 9.(금)', '09:00~18:00',
        '14%', '000-0000-0000', '「가온시 시설 관리 조례」 제5조', '김가온']) {
        assert.ok(printed.includes(value), value)
      }
      assert.deepEqual(checkModel(doc, options).map(h => [h.rule, h.text]), [])
      assert.deepEqual(checkContent(output, options).map(h => [h.rule, h.where, h.text]), [])
    })
  }
}

test('A21 an unflagged correction round-trips through the writer without any findings', async () => {
  const clean = document('letter', 2)
  const doc = structuredClone(clean)
  const item = doc.body.find(b => b.text?.includes('14%'))
  const text = item.text
  item.text = text.replace('예산', '마음을 담아 예산')
  const hits = checkModel(doc, { rules })
  assert.deepEqual(hits, [])
  const { portions } = prosePortions(doc, hits, { rules, answers: ['25만 원'] })
  const place = portions[0].places.find(p => p.at === item.id)
  assert.ok(place.fixed.includes('25만 원'))
  const lines = [{ t: 'fix', at: place.at, rule: 'S01', text },
    { t: 'done', portion: 1, read: portions[0].places.length }]
  const result = judgeEdits(doc, lines.map(v => JSON.stringify(v)).join('\n'), { rules, portions })
  assert.deepEqual(result.read, [1])
  assert.deepEqual(result.rejected, [])
  assert.deepEqual(result.model, clean)
  const { bytes } = await composeHwpx(result.model)
  const output = await readHwpxContent(bytes)
  const options = { rules, model: result.model, availableFonts: output.layout.fonts }
  assert.deepEqual(checkModel(result.model, options), [])
  assert.deepEqual(checkContent(output, options), [])
})

test('Read the actual header and receiver list with or without the original model', async () => {
  const doc = document('letter', 2)
  const { bytes } = await composeHwpx(doc)
  const output = await readHwpxContent(bytes)
  const layout = output.content.filter(p => p.kind === 'table')
  const list = layout.flatMap(t => t.cells).flatMap(c => c.content)
    .find(p => p.text?.includes(recipients[0]) && p.text.includes(recipients[1]))
  assert.ok(list)
  function inspect(model) {
    return checkContent(output, { rules, model, type: 'letter', institution: doc.institution, availableFonts: output.layout.fonts })
      .filter(h => ['R006', 'R024', 'R026', 'R028', 'R029', 'R033'].includes(h.rule)).map(h => h.rule)
  }
  for (const source of [doc, undefined]) {
    const issues = inspect(source)
    assert.ok(!issues.includes('R033'), 'R033 was raised for a visible receiver list')
    assert.deepEqual(issues, [])
  }
  list.text = ''
  for (const source of [doc, undefined]) assert.deepEqual(inspect(source), ['R033'])
})

test('R006 exempts letter layout tables but checks a merged body table', () => {
  const header = table('수신', '해든군수(시설과장)', '제목', '점검')
  header.rows = header.cols = 2
  header.cells.forEach((cell, i) => {
    cell.r = Math.floor(i / 2)
    cell.c = i % 2
  })
  const body = table('점검 대상', '점검 일정')
  header.cells[0].cs = body.cells[0].cs = 2
  const output = reading(lines(header, body))
  const findings = checkContent(output, { rules: [makeRule('simple-table', 'R006')], type: 'letter', kind: 'local' })
  assert.deepEqual(findings.filter(h => h.rule === 'R006').map(h => h.where.path), ['content.1'])
})

test('R024 accepts tab indentation and paragraph indentation but rejects a stray blank', () => {
  const output = reading(lines('1.\t대상', '\t가.\t도서관', '\t\t1)\t열람실', '나.\t체육관', ' 다. 운동장'))
  const hits = checkContent(output, { rules: [makeRule('item-indent', 'R024')], type: 'letter', kind: 'local' })
  assert.deepEqual(hits.filter(h => h.rule === 'R024').map(h => h.where.path), ['content.4'])
})

test('Keep context for shortened dates, a year within a longer date, and equivalent clocks', () => {
  const given = '2027년 2월 1일부터 5일, 2월 8일부터 19일, 9시부터 오후 6시까지. 1월 15일까지 회신.'
  const doc = model('2027. 2. 1.~2. 5., 2027. 2. 8.~2. 19., 09:00~18:00, 2027. 1. 15.(금), 2027년')
  function unknown(text) {
    doc.body[0].text = text
    return checkModel(doc, { given }).filter(h => h.where.block && h.rule === 'unsupported-fact').map(h => h.text)
  }
  // The reply deadline starts another sentence, without a year.
  assert.deepEqual(unknown(doc.body[0].text), ['2027. 1. 15.(금)'])
  assert.deepEqual(unknown('2028. 2. 8., 2027. 3. 19., 09:30'), ['2028. 2. 8.', '2027. 3. 19.', '09:30'])
})

for (const type of ['announcement', 'report']) {
  test('R015 corrects the time and R017 leaves the descriptive ceiling intact in ' + type, () => {
    const text = '21시까지 접수합니다. 지원액은 200,000원 이내입니다.'
    const doc = model(text, { type })
    for (const hits of [checkModel(doc, { rules }), checkContent(reading(lines(text)), { model: doc, rules })]) {
      const found = hits.filter(h => ['R015', 'R017'].includes(h.rule))
      assert.deepEqual(found.map(h => [h.severity, h.suggest]), [
        ['warning', '21:00'], ['info', null],
      ])
      assert.ok(found[0].message.includes(found[0].suggest))
      assert.equal(found[1].group, 'help')
      assert.equal(found[1].message, '지급하거나 계약하는 금액이면 한글을 함께 적을 수 있습니다')
    }
    const letter = checkModel(model(text), { rules })
    assert.deepEqual(letter.filter(h => ['R015', 'R017'].includes(h.rule)).map(h => h.severity), ['error', 'info'])
  })
}

test('R033 finds a receiver list in a table following a plain cross-reference', () => {
  const output = reading(lines('수신  수신자 참조', '제목  시설 점검', '점검합니다.  끝.', table('수신자', recipients.join(', '))))
  const options = { type: 'letter', kind: 'local', rules: [makeRule('multiple-recipients', 'R033')] }
  const count = () => checkContent(output, options).filter(hit => hit.rule === 'R033').length
  assert.equal(count(), 0)
  output.content.at(-1).cells[1].content[0].text = ''
  assert.equal(count(), 1)
})
