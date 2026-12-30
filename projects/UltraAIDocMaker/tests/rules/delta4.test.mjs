import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { checkEdits, prosePortions } from '../../skills/ultra-ai-doc-maker/lib/rules/edit.mjs'
import { compareFacts, evidence, extractFacts } from '../../skills/ultra-ai-doc-maker/lib/rules/facts.mjs'
import { model, withBody } from './fixture.mjs'

function inspect(doc, changes, portions = prosePortions(doc, []).portions) {
  const lines = changes.map(([at, text]) => JSON.stringify({ t: 'fix', at, rule: 'S01', text }))
  return checkEdits(doc, lines.join('\n'), { portions })
}

function pair(doc, text = '', at = 'b') {
  const checked = inspect(doc, [[at, text]])
  assert.deepEqual(checked.rejected, [])
  return checked.reviews[0].pairs[0]
}

test('A21 only names removed content in order and keeps the original predicate spelling', () => {
  const doc = model('어린이와 함께하는 마음으로 처음 오는 주민을 돕습니다.')
  doc.title = '어린이 안전'
  const after = '주민을 돕습니다.'
  const review = inspect(doc, [['b', after]]).reviews[0]
  const pairs = [{ pair: 101, marked: '⟦어린이와 함께하는 마음으로 처음 오는⟧ ' + after,
    after, added: [], only: ['함께하는', '마음', '처음', '오는'] }]
  assert.deepEqual(review.pairs, pairs)
  const digest = value => createHash('sha256').update(JSON.stringify(doc)).update(JSON.stringify(value)).digest('hex').slice(0, 12)
  assert.equal(review.key, digest(pairs))
  const [{ only, ...old }] = pairs
  assert.notEqual(review.key, digest([old]))
  assert.equal(only.length, 4)
})

test('A21 the whole original document supplies context even outside prose and the current portion', () => {
  const doc = withBody('쉼터에서 주민과 함께 현수막을 다리까지 옮깁니다.', '가'.repeat(3900), '나'.repeat(3900), '다리에서 만납니다.')
  doc.title = '주민의 모임'
  doc.meta.summary = '현수막은 반납합니다.'
  doc.foot.address = '가온시 쉼터 옆'
  const portions = prosePortions(doc, []).portions
  assert.equal(portions.length, 2)
  const all = inspect(doc, [['b0', '옮깁니다.'], ['b3', '만납니다.']], portions)
  assert.deepEqual(all.rejected, [])
  assert.deepEqual(all.reviews.map(r => r.pairs[0].only), [['함께'], []])
  const first = inspect(doc, [['b0', '옮깁니다.']], [portions[0]])
  assert.deepEqual(first.reviews, [all.reviews[0]])
  doc.foot.address = '가온시 고개 옆'
  assert.deepEqual(pair(doc, '옮깁니다.', 'b0').only, ['쉼터', '함께'])
})

test('A21 the document index covers noneditable labels, cells, attachments, keywords and form values', () => {
  const text = '들판에서 차를 농가로 골목까지 이웃에게 배달합니다.'
  const doc = model(text)
  doc.body.push({ t: 'table', id: 'grid', caption: '들판', head: ['차'], rows: [['농가에']] })
  doc.attachments = [{ title: '골목 위치도' }]
  doc.meta.keywords = ['이웃']
  assert.deepEqual(pair(doc, '배달합니다.').only, [])
  const form = model('', { type: 'form', form: { values: { a: '대기실에서 순서를 정합니다.', b: '대기실은 닫습니다.' } } })
  const map = { fields: ['a', 'b'].map(key => ({ key, kind: 'text', action: 'put' })) }
  const { portions } = prosePortions(form, [], { map })
  const line = JSON.stringify({ t: 'fix', at: 'value:a', rule: 'S01', text: '정합니다.' })
  assert.deepEqual(checkEdits(form, line, { portions, map }).reviews[0].pairs[0].only, ['순서'])
})

test('A21 compare particles and predicate endings, not substrings or similar looking words', () => {
  const doc = withBody('우물에서만 물을 검사하고 나무를 지키며 산책길에 심습니다.',
    '우물까지 걸어옵니다. 물과 나무는 검사합니다. 숲을 지킵니다. 산책길목을 정리합니다.')
  assert.deepEqual(pair(doc, '심습니다.', 'b0').only, ['산책길'])
  const nearby = withBody('마을의 구름과 하늘을 그립니다.', '마을에는 구름이 있습니다. 하늘은 맑습니다.')
  assert.deepEqual(pair(nearby, '그립니다.', 'b0').only, [])
  const repeated = model('서류를 확인한 뒤 서류와 메모를 확인합니다.')
  assert.deepEqual(pair(repeated, '서류와 메모를 확인합니다.').only, ['뒤'])
})

test('A21 repeated removed words count once, whole deletions and the limit of eight are per pair', () => {
  const doc = model('구름을 구름과 벚꽃을 바람에 은행잎을 햇살과 안개를 들녘까지 산새와 낙엽을 모읍니다.')
  assert.deepEqual(pair(doc).only, ['구름', '벚꽃', '바람', '은행잎', '햇살', '안개', '들녘', '산새'])
  const same = model('밤과 낮에 밤을 기록합니다.')
  assert.deepEqual(pair(same, '밤을 기록합니다.').only, ['낮'])
  const changed = pair(model('서류를 제출합니다.'), '서류를 냅니다.')
  assert.deepEqual(changed, { pair: 101, marked: '서류를 ⟦제출합니다⟧.', after: '서류를 냅니다.',
    added: ['냅니다'], only: ['제출합니다'] })
})

test('A21 numbers, names and dates remain protected and do not enter only', () => {
  const original = '가온시는 2028. 4. 3.에 웃으며 꽃씨 13개를 보냅니다.'
  const doc = model(original)
  assert.deepEqual(pair(doc, original.replace('웃으며 ', '')).only, ['웃으며'])
  for (const value of ['가온시는 ', '2028. 4. 3.에 ', '13개를 ']) {
    const changed = inspect(doc, [['b', original.replace(value, '')]])
    assert.equal(changed.reviews.length, 0)
    assert.ok(changed.rejected.length)
  }
})

test('A21 ordinary Korean nouns and unit prefixes are not protected counts', () => {
  for (const text of ['세대', '세대의', '세부', '두부를', '한 부서', '한 명단', '두 개념', '한 대책', '천장']) {
    assert.deepEqual(extractFacts(text, [], true), [], text)
    assert.deepEqual(extractFacts(text), [], text)
    assert.ok(compareFacts(text, '').same, text)
  }
  const doc = model('세대 간 화합을 앞세워 합창합니다.')
  assert.deepEqual(pair(doc, '합창합니다.').only, ['세대', '간', '화합', '앞세워'])
  assert.equal(evidence('세대와 세부')({ kind: 'number', text: '3대' }), false)
})

test('A21 unambiguous Korean quantities stay intact in the edit and the evidence routes', () => {
  for (const [value, number] of [['세 대', '3대'], ['세 명', '3명'], ['두 곳', '2곳'], ['서른 명', '30명'],
    ['스물세 부', '23부'], ['한 시간 반', '90분'], ['십오만 원', '150000원'], ['한 개월', '1개월']]) {
    assert.ok(evidence(value)({ kind: 'number', text: number }), value)
    for (const [a, b] of [[value, ''], ['', value]]) {
      assert.equal(compareFacts(a, b).differences[0]?.kind, 'number', value)
    }
    const result = inspect(model(value + ' 신청합니다.'), [['b', '신청합니다.']])
    assert.equal(result.rejected[0]?.reason, 'number', value)
  }
})

test('A21 retain uncertain words and remove compound particles without truncating names of places', () => {
  const first = '우물가에서부터 화단까지도 야간에는 우산만을 들고 모이려고 출발합니다.'
  const doc = withBody(first, '우물가는 화단과 가깝습니다. 야간에 우산을 들며 모입니다.')
  assert.deepEqual(pair(doc, '출발합니다.', 'b0').only, [])
  const extra = model('공원으로서 중심으로써 지킴이로서는 역할을 합니다.')
  assert.deepEqual(pair(extra, '역할을 합니다.').only, ['공원', '중심', '지킴이'])
  const words = model('地圖를 도면과 맞춥니다.')
  assert.deepEqual(pair(words, '도면과 맞춥니다.').only, ['地圖'])
})

test('A21 an amount in parentheses is protected even after a scaled or Hangul amount', () => {
  for (const value of ['3만 원', '삼만 원', '금30,000원']) {
    const source = value + '(금삼만원)'
    for (const after of [value, value + '(금사만원)']) {
      assert.equal(compareFacts(source, after).differences[0]?.kind, 'number', source)
    }
    const supported = evidence(source)
    assert.ok(supported({ kind: 'number', text: '30000원' }))
    assert.ok(!supported({ kind: 'number', text: '60000원' }))
  }
})
