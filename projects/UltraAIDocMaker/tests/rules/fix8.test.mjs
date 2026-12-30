import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compareFacts, extractFacts, evidence } from '../../skills/ultra-ai-doc-maker/lib/rules/facts.mjs'
import * as editing from '../../skills/ultra-ai-doc-maker/lib/rules/edit.mjs'
import * as engine from '../../skills/ultra-ai-doc-maker/lib/rules/engine.mjs'
import { model, withBody, styles as rules, reading, lines, table } from './fixture.mjs'

const data = JSON.parse(readFileSync(new URL('../../skills/ultra-ai-doc-maker/data/rules.json', import.meta.url)))
const receiver = engine.loadRules(data).filter(rule => rule.id === 'R032')
const first = '획기적인 공지를 게시합니다.'
const second = '혁신적인 방안을 검토합니다.'
const given = '아래 문구를 글자 그대로 한 줄씩 적어 주세요. "' + first + '" “' + second + '”'

function fix(at, text) {
  return JSON.stringify({ t: 'fix', at, rule: 'S01', text })
}

function style(hits) {
  return hits.filter(h => h.group === 'style')
}

function missing(hits) {
  return hits.filter(h => h.rule === 'dictated-missing')
}

test('A21 recognise only explicit quoted instructions, before or after the text', () => {
  for (const signs of ['""', '“”', '‘’', "''", '「」', '『』']) {
    const literal = signs[0] + '꿈을 키웁니다. 봄을 기다립니다!' + signs[1]
    for (const request of [literal + ' 이 문장 그대로 적으세요.', '적은 그대로 ' + literal + '를 넣어요.',
      '본문에 ' + literal + '를 글자 그대로 넣어 주세요.']) {
      assert.deepEqual(editing.dictated(request), ['꿈을 키웁니다. 봄을 기다립니다!'])
    }
  }
  for (const input of [null, undefined, 7, '', '이 내용을 그대로 사용하세요.', '「예시」를 고쳐 주세요.',
    '"그대로"를 빼세요.', '"원문"을 그대로 쓰지 말고 고치세요.', '그대로 넣지 마세요. “참고”',
    '그대로 적지 않아도 됩니다. "문장"', '그대로 말고 바꾸세요. "다른 예"',
    '“첫 문장”을 확인하세요. 이대로 보냅니다.', '아래를 그대로 넣습니다. "닫지 않은 인용문']) {
    assert.deepEqual(editing.dictated(input), [], String(input))
  }
})

test('A21 a leading instruction extends across a list and stops at the first other word', () => {
  const request = '“제외”를 참고합니다. 문구를 그대로 적으세요.\n 1. "봄." \n 2) “여름!” , ‘가을?’\n• 「겨울」\n- 『다시 봄』 별도 자료 "제외 2"'
  assert.deepEqual(editing.dictated(request), ['봄.', '여름!', '가을?', '겨울', '다시 봄'])
  assert.deepEqual(editing.dictated('그대로 넣어 주세요. "가" "나"\n"다" "라"'), ['가', '나', '다', '라'])
  assert.deepEqual(editing.dictated('그대로 넣어요. “첫째” 이후에 "둘째"를 참고해요. "끝"은 그대로 넣어요.'), ['첫째', '끝'])
  assert.deepEqual(editing.dictated('그대로 적어요. 안내용으로 “보기”를 보냅니다.'), [])
  assert.deepEqual(editing.dictated('그대로 적어요. "하나" "하나"'), ['하나'])
  assert.deepEqual(editing.dictated('그대로 쓰지 말고 줄여요.\n1) "가"\n2) "나"'), [])
})

test('A21 dictated places are not sent or marked by style checks in model or file', () => {
  const doc = withBody(first, second, '획기적인 글을 씁니다.')
  const opts = { given, rules }
  const saved = structuredClone(doc)
  const hits = engine.checkModel(doc, opts)
  assert.deepEqual(style(hits).map(h => h.where.block), ['b2'])
  const content = reading(lines(...doc.body.map(b => b.text)))
  for (const current of [engine.checkContent(content, { ...opts, model: doc }), engine.checkContent(content, opts)]) {
    assert.equal(style(current).length, 1)
    assert.deepEqual(missing(current), [])
  }
  const { portions } = editing.prosePortions(doc, hits, opts)
  assert.deepEqual(portions.flatMap(p => p.places.map(v => v.at)), ['title', 'b2', 'summary'])
  const tried = editing.checkEdits(doc, [fix('b0', ''), fix('b1', '방안을 검토합니다.')].join('\n'), { ...opts, portions })
  assert.deepEqual(tried.edits, [])
  assert.deepEqual(tried.rejected.map(r => r.reason), ['place', 'place'])
  assert.deepEqual(doc, saved)
})

test('A21 count repeated fixed spans with original whitespace and still edit unrelated text', () => {
  const literal = '획기적인\t  공지를 게시합니다.'
  const original = literal + ' ' + literal + ' ' + second
  const doc = model(original)
  const opts = { given: '"' + first + '"을 그대로 넣어요.', rules }
  const findings = engine.checkModel(doc, opts)
  assert.deepEqual(missing(findings), [])
  assert.deepEqual(style(findings).map(h => h.text), ['혁신적인'])
  const { portions } = editing.prosePortions(doc, findings, opts)
  const place = portions[0].places.find(p => p.at === 'b')
  assert.ok(place.fixed.includes(literal))
  const free = original.replace('혁신적인 ', '')
  const allowed = editing.checkEdits(doc, fix('b', free), { ...opts, portions })
  assert.equal(allowed.edits.length, 1, JSON.stringify(allowed.rejected))
  const verdict = JSON.stringify({ t: 'verdict', pair: 101, say: 'drop', lost: null, why: '꾸밈말입니다.' })
  assert.equal(editing.applyEdits(doc, allowed, verdict, opts).model.body[0].text, free)
  for (const text of ['', literal + ' ' + second, original.replace('획기적인\t  ', '')]) {
    for (const offered of [portions, editing.prosePortions(doc, [], { rules }).portions]) {
      const out = editing.checkEdits(doc, fix('b', text), { ...opts, portions: offered })
      assert.equal(out.rejected[0]?.reason, 'place', text)
      assert.equal(out.reviews.length, 0)
    }
  }
})

test('A21 retain only dictated text, not all quoted request examples or negated instructions', () => {
  const doc = model(first)
  for (const request of ['참고용 "' + first + '"', '그대로 쓰지 말고 다음을 줄이세요. "' + first + '"',
    '다른 예를 그대로 씁니다. "없는 예"는 제외하고 참고용으로 "' + first + '"을 줍니다.']) {
    const opts = { given: request, rules }
    const hits = engine.checkModel(doc, opts)
    assert.ok(style(hits).length)
    const { portions } = editing.prosePortions(doc, hits, opts)
    assert.equal(editing.checkEdits(doc, fix('b', ''), { ...opts, portions }).edits.length, 1)
  }
})

test('A21 report missing text once without quoting the request or hiding rule and privacy findings', () => {
  const message = '그대로 넣어 달라고 한 문장이 문서에 없습니다'
  const doc = model(first)
  const opts = { given, rules }
  for (const hits of [engine.checkModel(doc, opts), engine.checkContent(reading(lines(first)), opts)]) {
    const absent = missing(hits)
    assert.equal(absent.length, 1)
    assert.equal(absent[0].group, 'help')
    assert.equal(absent[0].text, message)
    assert.ok(absent[0].message.includes(message))
    assert.doesNotMatch(JSON.stringify(absent), /혁신적인/u)
  }
  const text = '획기적인 민원 접수처는 dal@reader.example.invalid입니다.'
  const privacy = engine.checkModel(model(text), { given: '그대로 적어요. "' + text + '"', rules })
  assert.deepEqual(style(privacy), [])
  assert.equal(missing(privacy).length, 0)
  assert.ok(privacy.some(h => h.rule === 'privacy-email'))
  const law = engine.checkModel(model(first, { head: { to: ['가온시장'] } }), { given, rules: [...rules, ...receiver] })
  assert.ok(law.some(h => h.rule === 'R032'))
})

test('A21 locate dictated text across title, filled forms and table cells with normalised spaces', () => {
  const opts = { given, rules }
  const tab = model('', { title: first, body: [{ t: 'table', id: 'p', head: ['안건'], rows: [[second]] }] })
  assert.deepEqual(style(engine.checkModel(tab, opts)), [])
  assert.deepEqual(missing(engine.checkModel(tab, opts)), [])
  assert.deepEqual(editing.prosePortions(tab, [], opts).portions[0].places.map(p => p.at), ['summary'])
  const file = reading(lines(first, table(second.replace(' ', '  '))))
  assert.deepEqual(missing(engine.checkContent(file, opts)), [])
  const form = model('', { type: 'form', body: [], form: { values: { memo: first + ' ' + second } } })
  const map = { fields: [{ kind: 'text', key: 'memo', action: 'put' }] }
  const hits = engine.checkModel(form, { ...opts, map })
  assert.deepEqual(style(hits), [])
  assert.deepEqual(missing(hits), [])
  assert.ok(!editing.prosePortions(form, hits, { ...opts, map }).portions.flatMap(p => p.places).some(p => p.at === 'value:memo'))
})

test('R032 education office heads only, excluding school principals and words containing a title', () => {
  const options = { rules: receiver, kind: 'education', type: 'letter' }
  for (const [name, n] of [['가온교육지원청교육장', 1], ['해든교육지원청 교육장', 1], ['교육장', 1],
    ['가온교육지원청교육장(학교지원과장)', 0], ['가온초등학교장', 0], ['해든중학교장', 0],
    ['가온고등학교장', 0], ['교육장비지원팀장', 0], ['가온교육장비관리과장', 0], ['재무과장', 0]]) {
    const doc = model('', { institution: { name: '가온시', kind: 'education' }, head: { to: [name] } })
    const hits = engine.checkModel(doc, options).filter(h => h.rule === 'R032')
    assert.equal(hits.length, n, name)
    if (n) assert.deepEqual([hits[0].where.field, hits[0].text], ['head.to', name])
    assert.equal(engine.checkContent(reading(lines('수신  ' + name)), options).filter(h => h.rule === 'R032').length, n, name)
  }
})

test('A21 large batches of facts do not depend on the call stack', () => {
  const n = 140000
  const facts = extractFacts('시각 ' + '1시 '.repeat(n), [], true)
  assert.equal(facts.length, n)
  assert.deepEqual(facts.at(-1), { kind: 'date', text: '1시', index: n * 3 })
  assert.equal(evidence('신청 ' + '3일 '.repeat(10000) + '저녁 7시')({ kind: 'date', text: '19:00' }), true)
})

test('A21 repeated cues, unfinished quotes and long Hangul gaps keep their meaning in one CPU second', () => {
  const start = process.cpuUsage()
  assert.deepEqual(editing.dictated('그대로 '.repeat(49997) + '"참여합니다."'), ['참여합니다.'])
  assert.deepEqual(editing.dictated('그대로 ' + '“가'.repeat(99996)), [])
  assert.deepEqual(editing.dictated('그대로 '.repeat(49990) + '쓰지 말고 "신청"을 고쳐요.'), [])
  assert.equal(compareFacts('달' + ' '.repeat(199990) + '끝', '달 끝').same, true)
  assert.equal(compareFacts('작성하지' + ' '.repeat(199980) + '않습니다.', '작성합니다.').same, false)
  const day = '목요일' + ' '.repeat(199980) + '3월 2일'
  assert.equal(compareFacts(day, '3월 2일').same, false)
  const cpu = process.cpuUsage(start)
  assert.ok(cpu.user + cpu.system < 1_000_000, JSON.stringify(cpu))
})

test('A21 late edits cannot erase dictated text when the first pass lacked the request', () => {
  const doc = model(first)
  const { portions } = editing.prosePortions(doc, [], { rules })
  const checked = editing.checkEdits(doc, fix('b', ''), { rules, portions })
  assert.equal(checked.edits.length, 1)
  const verdict = JSON.stringify({ t: 'verdict', pair: 101, say: 'drop', lost: null, why: '꾸밈말입니다.' })
  const result = editing.applyEdits(doc, checked, verdict, { rules, dictated: editing.dictated(given) })
  assert.deepEqual(result.edited, [])
  assert.equal(result.rejected[0]?.reason, 'place')
  assert.deepEqual(result.model, doc)
})
