import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { prosePortions } from '../../skills/ultra-ai-doc-maker/lib/rules/edit.mjs'
import { checkModel, checkContent, checkPrivacy, loadRules } from '../../skills/ultra-ai-doc-maker/lib/rules/engine.mjs'
import { model, reading, lines } from './fixture.mjs'

const data = JSON.parse(readFileSync(new URL('../../skills/ultra-ai-doc-maker/data/rules.json', import.meta.url)))
const rules = loadRules(data).filter(rule => rule.id === 'R043')
const fields = { zip: '우편번호', address: '주소', phone: '전화', fax: '팩스', email: '전자우편', site: '누리집' }

function inspect(doc, active = rules) {
  const saved = structuredClone(doc)
  const options = { model: doc, rules: active }
  const result = checkModel(doc, options).filter(f => f.rule === 'R043')
  // The rendering copy has no text for an explicitly omitted contact.
  const file = checkContent(reading(lines('기관 시설 점검')), options).filter(f => f.rule === 'R043')
  assert.deepEqual(file, result)
  assert.deepEqual(doc, saved)
  return result
}

for (const [key, label] of Object.entries(fields)) {
  test('R043 uses a field-specific notice only for a confirmed absent ' + key, () => {
    for (const kind of ['central', 'local', 'education', 'military']) {
      const doc = model()
      doc.institution.kind = kind
      doc.foot[key] = ' \t '
      const missing = inspect(doc)
      assert.equal(missing.length, 1)
      assert.equal(missing[0].severity, 'error')
      assert.deepEqual(missing[0].where, { field: 'foot.' + key })
      assert.deepEqual(missing[0].source, rules[0].source)
      for (const value of ['없음', '  없음\t']) {
        doc.foot[key] = value
        const confirmed = inspect(doc)
        assert.equal(confirmed.length, 1)
        assert.equal(confirmed[0].group, 'rule')
        assert.equal(confirmed[0].severity, 'info')
        assert.deepEqual(confirmed[0].where, missing[0].where)
        assert.deepEqual(confirmed[0].source, missing[0].source)
        assert.ok(confirmed[0].message.includes(label))
        assert.match(confirmed[0].message, /생략/u)
        assert.equal(confirmed[0].suggest, null)
      }
      doc.foot[key] = '해당 사항 없음'
      assert.deepEqual(inspect(doc), [])
    }
  })
}

test('R043 an omission leaves every other missing field and disclosure at error level', () => {
  const doc = model()
  Object.assign(doc.foot, { zip: '', address: '　', site: '\t', phone: '  ', email: '', fax: '없음', disclosure: null })
  const hits = inspect(doc)
  assert.equal(hits.length, 7)
  assert.deepEqual(hits.filter(f => f.severity === 'info').map(f => f.where.field), ['foot.fax'])
  assert.deepEqual(hits.filter(f => f.severity === 'error').map(f => f.where.field).sort(),
    ['foot.address', 'foot.disclosure', 'foot.email', 'foot.phone', 'foot.site', 'foot.zip'])
})

test('R043 six notices preserve the configured requirements, sender and disclosure checks', () => {
  const doc = model()
  for (const key of Object.keys(fields)) doc.foot[key] = '없음'
  const all = inspect(doc)
  assert.equal(all.length, 6)
  assert.ok(all.every(f => f.severity === 'info'))
  assert.deepEqual(inspect(doc, []), [])
  const faxOnly = [{ ...rules[0], params: { required: ['fax'] } }]
  assert.deepEqual(inspect(doc, faxOnly).map(f => f.where.field), ['foot.fax'])
  doc.foot.sender = ''
  doc.foot.disclosure = { level: 'closed', reasons: [] }
  const related = loadRules(data).filter(rule => ['R043', 'R044', 'R049'].includes(rule.id))
  assert.deepEqual(checkModel(doc, { rules: related }).filter(f => f.severity === 'error')
    .map(f => f.where.field).sort(), ['foot.disclosure', 'foot.sender'])
  doc.foot.sender = '없음'
  doc.foot.disclosure = '없음'
  const allKeys = [{ ...rules[0], params: { required: [...Object.keys(fields), 'disclosure', 'sender'] } }]
  assert.deepEqual(inspect(doc, allKeys).filter(f => f.severity === 'info').map(f => f.where.field).sort(),
    Object.keys(fields).map(key => 'foot.' + key).sort())
})

test('R043 does not infer explicit absence from the file or apply it to other documents', () => {
  const doc = model()
  doc.foot.fax = '없음'
  for (const label of ['팩스', '전송']) {
    const content = reading(lines('전화 000-0000-0000 ' + label + ' 000-0000-0000'))
    assert.deepEqual(checkContent(content, { type: 'letter', kind: 'local', rules }), [])
    assert.deepEqual(checkContent(content, { model: model(), rules }), [])
    assert.deepEqual(checkContent(reading(lines(label + ' 없음')), { type: 'letter', kind: 'local', rules }), [])
  }
  for (const kind of ['private', 'public', null]) {
    doc.institution.kind = kind
    assert.deepEqual(inspect(doc), [])
  }
  doc.institution.kind = 'local'
  doc.type = 'internal'
  assert.deepEqual(inspect(doc), [])
  doc.foot.fax = ''
  assert.equal(inspect(doc)[0].severity, 'error')
})

const privacyRules = loadRules(data).filter(rule => rule.id === 'R094')

function mailChecks(text, email, site) {
  const doc = model(text)
  doc.foot.email = email
  doc.foot.site = site
  const options = { rules: privacyRules, model: doc }
  const hits = checkModel(doc, options).filter(f => f.rule === 'R094')
  const printed = reading(lines(text, email, site))
  assert.deepEqual(checkContent(printed, options).filter(f => f.rule === 'R094'), hits)
  const { portions } = prosePortions(doc, hits, options)
  return { hits, sent: portions.some(p => p.places.some(v => v.at === 'b')) }
}

test('R094 recognizes the actual footer address, its domain and the site hostname everywhere', () => {
  const email = 'dept17@post.gaon.example'
  for (const site of ['https://WWW.GAON.EXAMPLE:443/info', 'www.gaon.example/help', 'gaon.example']) {
    const text = '안내는 ' + email + ' 또는 counter@gaon.example, booking@POST.GAON.EXAMPLE로 보냅니다.'
    const { hits, sent } = mailChecks(text, email, site)
    assert.deepEqual(hits, [])
    assert.equal(sent, true)
  }
  const address = 'person@district.example'
  assert.deepEqual(checkPrivacy([{ text: address }, { where: { field: 'foot.email' }, text: address }]), [])
  assert.equal(checkPrivacy(address).length, 1)
  const shared = mailChecks('문의는 staff@district.example로 보냅니다.',
    '자료실 <' + address + '>, ' + email, 'https://www.gaon.example')
  assert.deepEqual(shared.hits, [])
  assert.deepEqual(mailChecks('담당은 user@www.gaon.example입니다.', email, 'www.gaon.example').hits, [])
})

test('R094 a function mailbox is public even without a document model', () => {
  for (const name of ['safety', 'PR', 'contact', 'helpdesk', 'finance', 'hr', 'press', 'support', 'no-reply']) {
    const text = name + '@district.example'
    assert.deepEqual(checkPrivacy(text), [])
    const hits = checkContent(reading(lines(text)), { type: 'letter', kind: 'local', rules: privacyRules })
    assert.ok(!hits.some(h => h.rule === 'R094'))
  }
  assert.equal(checkPrivacy('safety.kim@district.example').length, 1)
})

test('R094 a personal provider always warns, including a function mailbox in the footer', () => {
  for (const domain of ['gmail.com', 'naver.com', 'daum.net', 'hanmail.net', 'nate.com', 'kakao.com',
    'hotmail.com', 'outlook.com', 'icloud.com', 'yahoo.com', 'proton.me']) {
    const text = '문의는 safety@' + domain + '에 보냅니다.'
    const { hits, sent } = mailChecks(text, 'office@' + domain, 'https://www.' + domain)
    assert.deepEqual(hits.map(h => h.where), [{ block: 'b' }, { field: 'foot.email' }], domain)
    assert.ok(hits.every(h => h.severity === 'warning' && h.source === privacyRules[0].source))
    assert.ok(!JSON.stringify(hits).includes(domain))
    assert.equal(sent, false)
  }
})

test('R094 same domain is an exact comparison and leaves other recipients private', () => {
  for (const other of ['xgaon.example', 'gaon.example.other', 'other.gaon.example', 'outside.example']) {
    const text = '새 주소는 newuser@' + other + ', 이전 주소는 olduser@gaon.example입니다.'
    const { hits, sent } = mailChecks(text, 'office@gaon.example', 'https://www.gaon.example/about')
    assert.equal(hits.length, 1)
    assert.deepEqual(hits[0].where, { block: 'b' })
    assert.doesNotMatch(hits[0].text, /[a-z]/iu)
    assert.equal(sent, false)
  }
  assert.equal(mailChecks('담당자는 haedeun@outside.example입니다.', '없음', '잘못된 주소').hits.length, 1)
})
