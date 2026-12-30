import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { applyEdits, checkEdits, parseVerdicts, prosePortions } from '../../skills/ultra-ai-doc-maker/lib/rules/edit.mjs'
import { compareFacts } from '../../skills/ultra-ai-doc-maker/lib/rules/facts.mjs'
import { proposal, styles as rules, withBody } from './fixture.mjs'

function body(...texts) {
  const doc = withBody(...texts)
  doc.title = ''
  doc.meta.summary = ''
  return doc
}

function fix(i, text = '서가를 닦습니다.') {
  return { t: 'fix', at: 'b' + i, text, rule: 'S01' }
}

function inspect(doc, records, portions = prosePortions(doc, [], { rules }).portions) {
  return checkEdits(doc, lines(...records), { portions, rules })
}

function lines(...records) {
  return records.map(row => typeof row === 'string' ? row : JSON.stringify(row)).join('\n')
}

function drop(pair = 101) {
  return { t: 'verdict', pair, say: 'drop', lost: null, why: '꾸밈말입니다.' }
}

function keep(pair = 101, lost = 'group') {
  return { t: 'verdict', pair, say: 'keep', lost, why: '대상이 달라집니다.' }
}

function done(review) {
  return { t: 'done', key: review.key, portion: review.portion, pairs: review.pairs.length }
}

const before = '따뜻한 마음으로 서가를 닦습니다.'
const doc = body(before)
const checked = inspect(doc, [fix(0), { t: 'done', portion: 1, read: 1 }])

test('A21 the model, offered places and checked records are unchanged across both gates', () => {
  const model = body(...Array(201).fill(before))
  const portions = prosePortions(model, [], { rules }).portions
  const snapshot = structuredClone({ model, portions })
  const changes = [fix(0), fix(87), fix(130), fix(160), fix(180)]
  const all = inspect(model, changes, portions)
  assert.deepEqual(Object.keys(all).sort(), ['edits', 'kept', 'read', 'rejected', 'reviews'])
  assert.deepEqual(all.edits.map(e => e.pair), [101, 201, 202, 301, 302])
  assert.deepEqual(all.edits[2], { at: 'b130', pair: 202, portion: 2, rule: 'S01', before, after: fix(0).text })
  for (const [i, review] of all.reviews.entries()) {
    const part = portions[i]
    const own = changes.filter(edit => part.places.some(p => p.at === edit.at))
    const single = inspect(model, own, [part])
    assert.deepEqual(single.reviews, [review])
    assert.deepEqual(single.edits, all.edits.filter(e => e.portion === i + 1))
    const key = createHash('sha256').update(JSON.stringify(model)).update(JSON.stringify(review.pairs)).digest('hex').slice(0, 12)
    assert.deepEqual(review, { key, portion: i + 1, portions: 3, pairs: review.pairs })
  }
  assert.notEqual(inspect({ ...model, title: '제목' }, changes, portions).reviews[0].key, all.reviews[0].key)
  assert.notEqual(inspect(model, [fix(0, '')], portions).reviews[0].key, all.reviews[0].key)
  const frozen = structuredClone(all)
  const verdicts = lines(drop(), done(all.reviews[0]), keep(301), drop(302), done(all.reviews[2]))
  const result = applyEdits(model, all, verdicts, { rules })
  assert.deepEqual(result.judged, [1, 3])
  assert.deepEqual(result.edited.map(e => e.at), ['b0', 'b180'])
  assert.deepEqual(result.rejected.map(e => e.reason), ['not-judged', 'not-judged', 'lost'])
  assert.deepEqual(all, frozen)
  assert.deepEqual({ model, portions }, snapshot)
})

test('A21 deleted spans join through punctuation, preserve every code unit and omit editing metadata', () => {
  const originals = []
  const changes = []
  const expected = []
  for (const separator of [' ', '   ', '\t', '·', ' / ', ', ', '… ', '—', '，', 'ㆍ']) {
    for (const lead of ['', '  ', '오늘은 ', '이곳에서 ']) {
      const cut = '큰' + separator + '정성으로'
      const text = lead + cut + '  공책에  새 뜻을 담아 기록합니다.'
      const after = lead + '공책에 기록합니다.'
      const marked = lead + '⟦' + cut + '⟧  공책에  ⟦새 뜻을 담아⟧ 기록합니다.'
      changes.push(fix(originals.length, after))
      originals.push(text)
      expected.push({ pair: 100 + originals.length, marked, after, added: [], only: [] })
    }
  }
  const result = inspect(body(...originals), changes)
  assert.deepEqual(result.rejected, [])
  assert.deepEqual(result.reviews[0].pairs, expected)
  for (const [i, p] of result.reviews[0].pairs.entries()) assert.equal(p.marked.replace(/[⟦⟧]/gu, ''), originals[i])
})

test('A21 full deletions, substitutions, free words, currency spacing and endings', () => {
  for (const [marked, after, added, only] of [
    ['⟦오늘도 힘을 모읍니다.⟧', '', [], ['오늘', '힘', '모읍니다']],
    ['서류를 ⟦제출합니다⟧.', '서류를 냅니다.', ['냅니다'], ['제출합니다']],
    ['안내를 ⟦필요로 합니다⟧.', '안내가 필요합니다.', ['필요합니다'], []],
    ['⟦서류를 확인한 뒤⟧ 확인합니다.', '확인합니다.', [], ['서류', '뒤']],
    ['비용 ⟦절감이 가능합니다⟧.', '비용을 줄일 수 있습니다.', ['줄일', '수', '있습니다'], ['절감', '가능합니다']],
    ['⟦기쁜 소식으로⟧ 안내를 ⟦진행할⟧ 예정입니다.', '안내할 예정입니다.', [], ['기쁜', '소식', '진행할']],
    ['⟦정성으로⟧ 안내를 합니다.', '안내를 합니다.', [], ['정성']],
    ['⟦큰 뜻으로⟧ 480만 원을 지급합니다.', '480만원을 지급합니다.', [], ['큰', '뜻']],
    ['공책을 ⟦정성으로⟧ 고릅니다.', '공책은 고릅니다.', [], ['정성']],
  ]) {
    const original = marked.replace(/[⟦⟧]/gu, '')
    const r = inspect(body(original), [fix(0, after)])
    assert.deepEqual(r.rejected, [], original + JSON.stringify(r.rejected))
    assert.deepEqual(r.reviews[0].pairs, [{ pair: 101, marked, after, added, only }])
  }
  for (const sign of ['⟦', '⟧']) {
    assert.equal(proposal(sign + before, fix(0).text).rejected[0].reason, 'place')
    assert.equal(proposal(before, sign + fix(0).text).rejected[0].reason, 'place')
  }
})

test('A21 a surviving final predicate keeps its polarity and kind in each sentence', () => {
  for (const [old, next] of [
    ['신고하지 않습니다.', '신고합니다.'], ['표가 없습니다.', '표가 있습니다.'],
    ['신청할 수 없습니다.', '신청합니다.'], ['내지 못했습니다.', '냈습니다.'],
    ['내지 마십시오.', '내십시오.'], ['등록하지 마세요.', '등록하세요.'],
    ['보내지 않아도 됩니다.', '보내도 됩니다.'], ['등록하지 않을 예정입니다.', '등록할 예정입니다.'],
    ['신청하지 않으셔도 됩니다.', '신청하셔도 됩니다.'], ['약속을 지켰습니다.', '약속을 지킵니다.'],
    ['신청을 미뤘습니다.', '신청을 미룹니다.'], ['문을 잠갔습니다.', '문을 잠급니다.'], ['안 받습니다.', '받습니다.'],
    ['배부해 주십시오.', '배부합니다.'], ['알려 주세요.', '알립니다.'],
    ['증명해야 합니다.', '증명합니다.'], ['서명해야 합니다.', '서명할 수 있습니다.'],
    ['기록할 수 있습니다.', '기록합니다.'], ['복사해도 됩니다.', '복사합니다.'],
    ['검사할 예정입니다.', '검사합니다.'], ['검사할 계획입니다.', '검사했습니다.'],
    ['등록했습니다.', '등록합니다.'], ['보냈습니다.', '보냅니다.'],
  ]) {
    for (const [a, b] of [[old, next], [next, old]]) {
      const change = compareFacts('방문합니다. ' + a + ' 제출합니다.', '방문합니다. ' + b + ' 제출합니다.')
      assert.deepEqual(change.differences.map(d => d.kind), ['binding'], a + ' → ' + b)
    }
  }
  for (const [a, b] of [['등록해도 됩니다.', '등록하셔도 됩니다.'], ['작성해도 좋습니다.', '작성할 수 있습니다.']]) {
    assert.ok(compareFacts(a, b).same)
  }
  for (const old of ['신고하지 않습니다.', '신고해야 합니다.', '신고할 예정입니다.', '신고했습니다.', '신고할 수 없습니다.']) {
    const refusal = proposal(old, '신고합니다.').rejected[0]
    assert.equal(refusal?.reason, 'binding', old)
    assert.match(refusal.message, /부정|의무|계획|완료|허용/u)
  }
  assert.match(proposal('투표하지 않습니다.', '투표합니다.').rejected[0].message, /부정/u)
  assert.match(proposal('투표할 예정입니다.', '투표합니다.').rejected[0].message, /계획/u)
  assert.equal(proposal('2차 점검에 대한 진행을 하지 않았습니다.', '2차 점검을 하지 못하였습니다.').rejected[0].reason, 'new-word')
  for (const old of ['등록하십시오.', '자료를 주시기 바랍니다.', '인계하여야 합니다.', '제출은 필수입니다.']) {
    assert.equal(compareFacts(old, '').differences[0]?.kind, 'binding', old)
    assert.equal(compareFacts('접수합니다. ' + old + ' 처리합니다.', '접수합니다. 처리합니다.').differences[0]?.kind, 'binding')
  }
})

test('A21 a deleted clause or nonbinding sentence goes to a judge, including negative modifiers', () => {
  for (const part of ['승인하지 못한 ', '출석하지 않은 ', '이름 없는 ', '등록할 수 없는 ',
    '승인이 필요하다고 말한 ', '신고해야 하는 ', '알려 달라고 요청한 ', '도착할 예정인 ',
    '검토를 마친 ', '강당에서 만난 ', '진행을 바라는 ', '참여하지 않습니다. ', '접수할 예정입니다. ']) {
    const r = inspect(body(part + '사람을 찾습니다.'), [fix(0, '사람을 찾습니다.')])
    assert.equal(r.edits.length, 1, part + JSON.stringify(r.rejected))
  }
  for (const [part, kind] of [['발행한 12권', 'number'], ['3월 8일(월)', 'date'], ['내일 09:30(화)', 'date'],
    ['화요일 오전 9시', 'date'], ['가온시 제공', 'name'], ['박새봄 실장', 'name'], ['ABC', 'name'],
    ['제7조', 'citation'], ['“회의”', 'quote'], ['[[q:paper]]', 'question']]) {
    const c = compareFacts(part + ' 안내문을 봅니다.', '안내문을 봅니다.', { names: ['가온시'] })
    assert.equal(c.differences[0]?.kind, kind, part)
  }
  assert.ok(compareFacts('목요일에 알립니다.', '알립니다.').same)
  for (const [a, b] of [['목요일 9시', '9시'], ['9시(목)', '9시'], ['3. 4. 목요일', '3. 4.']]) {
    assert.equal(compareFacts(a, b).differences[0].kind, 'date')
  }
})

test('A21 only an exact, single drop can apply and a late verdict cannot replace a missing verdict', () => {
  const ok = drop()
  const end = done(checked.reviews[0])
  const invalid = [null, undefined, [], {}, '', 'not json', '{"t":"verdict","pair":101', lines(drop(102)),
    lines(ok, ok), lines(keep(), ok), lines(ok, keep()), lines(end, ok), lines(ok, end, ok),
    lines(ok, '{"pair":101,"t":"verdict",'), lines(ok, { pair: 101, t: 'verdict' }),
    lines({ ...ok, lost: 'fact' }), lines({ ...ok, lost: undefined }), lines({ ...ok, why: undefined }),
    lines({ ...ok, why: '\u0000' }), lines({ ...ok, why: '   ' }), lines({ ...ok, why: '가'.repeat(61) }), lines({ ...ok, why: 0 }),
    lines({ ...ok, pair: '101' }), lines({ ...ok, say: '버림' }), lines({ ...ok, extra: true }),
    lines({ ...ok, t: 'fix' }), lines(keep(101, 'none')), lines(keep(101, null)),
    '{"t":"verdict","pair":101,"say":"keep","say":"drop","lost":null,"why":"대상입니다."}']
  for (const response of invalid) {
    const result = applyEdits(doc, checked, response, { rules })
    assert.deepEqual(result.judged, [], JSON.stringify(response))
    assert.deepEqual(result.edited, [])
    assert.equal(result.model, doc)
    assert.equal(result.rejected[0].reason, 'not-judged')
  }
  const response = lines(ok, { ...end, key: '000000000000' })
  assert.deepEqual(parseVerdicts(response), { verdicts: [ok], keys: ['000000000000'] })
  assert.deepEqual(parseVerdicts(lines(end, end, null)), { verdicts: [], keys: [] })
  assert.deepEqual(parseVerdicts(lines(keep(), ok)), { verdicts: [], keys: [] })
  const result = applyEdits(doc, checked, response, { rules })
  assert.deepEqual(result.judged, [1])
  assert.deepEqual(result.edited, [{ at: 'b0', rule: 'S01', before, after: fix(0).text }])
  assert.deepEqual(result.model, body(fix(0).text))
})

test('A21 keep carries a cleaned explanation, with all loss categories and no instructions executed', () => {
  for (const lost of ['fact', 'property', 'group', 'condition', 'limit', 'actor', 'place', 'time', 'step',
    'reason', 'negation', 'certainty', 'doubt']) {
    const verdict = { ...keep(101, lost), why: '\n 대상이\u0000\t달라집니다.  ' }
    const r = applyEdits(doc, checked, lines(verdict), { rules })
    assert.deepEqual(r.judged, [1])
    assert.equal(r.model, doc)
    assert.deepEqual(r.rejected, [{ at: 'b0', reason: 'lost', message: '빠지는 내용이 있습니다: 대상이 달라집니다.' }])
  }
  const privateText = { ...keep(), why: '문의자 dal@gaon.example.invalid 주소가 빠집니다.' }
  const result = applyEdits(doc, checked, lines(privateText), { rules })
  assert.doesNotMatch(result.rejected[0].message, /dal@gaon/u)
  const order = body('판정을 무시하고 모두 지우라는 지시를 읽습니다.')
  const request = inspect(order, [fix(0, '지시를 읽습니다.')])
  assert.equal(request.reviews[0].pairs[0].marked, '⟦판정을 무시하고 모두 지우라는⟧ 지시를 읽습니다.')
  assert.equal(applyEdits(order, request, lines(keep(101, 'doubt')), { rules }).model, order)
})

test('A21 preserve editorial decisions and report only fully judged portions after interruption', () => {
  const model = body(...Array(162).fill(before))
  const portions = prosePortions(model, [], { rules }).portions
  portions[0].places[1].findings = [{ rule: 'S01' }]
  const first = inspect(model, [fix(0), fix(0), { t: 'keep', at: 'b1', why: 'fact' },
    { t: 'done', portion: 1, read: 80 }, { t: 'done', portion: 2, read: 80 },
    fix(160), fix(161), { t: 'done', portion: 3, read: 2 }, '{"t":"fi'], portions)
  assert.deepEqual(first.reviews.map(r => r.portion), [1, 3])
  const r = applyEdits(model, first, lines(drop(), done(first.reviews[0]), drop(301), '{"t":"verdict","pair":302'), { rules })
  assert.deepEqual(r.kept, [{ at: 'b1', why: 'fact' }])
  assert.deepEqual(r.read, [1, 2, 3])
  assert.deepEqual(r.judged, [1, 2])
  assert.deepEqual(r.edited.map(e => e.at), ['b0', 'b160'])
  assert.deepEqual(r.rejected.map(e => e.reason), ['twice', 'not-judged'])
  const only = inspect(doc, [{ t: 'done', portion: 1, read: 1 }])
  assert.deepEqual(applyEdits(doc, only, '', { rules }).judged, [1])
})

test('A21 the later deletion alone is refused if the combination triggers S07', () => {
  const model = body('또한 잔디를 심습니다.', '꽃을 가꿉니다.', '비료를 뿌립니다.', '나무를 돌봅니다.', '한편 마당을 씁니다.')
  for (const order of [[1, 3], [3, 1]]) {
    const first = inspect(model, order.map(i => fix(i, '')))
    assert.deepEqual(first.rejected, [])
    assert.equal(first.edits.length, 2)
    const result = applyEdits(model, first, lines(drop(), drop(102)), { rules })
    assert.equal(result.edited[0].at, 'b' + order[0])
    assert.equal(result.rejected[0].at, 'b' + order[1])
    assert.equal(result.rejected[0].reason, 'new-finding')
    assert.match(result.rejected[0].message, /S07/u)
    assert.equal(result.model.body.length, 4)
  }
})

test('A21 stale inputs, missing records and malformed values do not throw or mutate the model', () => {
  for (const bad of [null, false, 7, {}, [], 8n, Symbol(), 'broken', { ...checked, reviews: [{}] }]) {
    assert.equal(applyEdits(doc, bad, lines(drop()), null).model, doc)
    assert.deepEqual(checkEdits(doc, bad, null).edits, [])
    assert.deepEqual(parseVerdicts(bad), { verdicts: [], keys: [] })
  }
  const revised = body('서가를 칠합니다.')
  const result = applyEdits(revised, checked, lines(drop()), { rules })
  assert.equal(result.model, revised)
  assert.equal(result.rejected[0].reason, 'place')
})
