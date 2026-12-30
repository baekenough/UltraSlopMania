/** @typedef {{text:string, where?:object}} Passage */

function validRegistration(value) {
  const digits = value.replace(/\D/gu, '')
  const code = Number(digits[6])
  const century = code === 0 || code === 9 ? 1800 : [1, 2, 5, 6].includes(code) ? 1900 : 2000
  const year = century + Number(digits.slice(0, 2))
  const month = Number(digits.slice(2, 4))
  const day = Number(digits.slice(4, 6))
  const date = new Date(Date.UTC(year, month - 1, day))
  if (!month || !day || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return false
  // The issue date cannot be inferred from the date of birth. A domestic ID
  // may be newly issued even for an older person, so never require the old digit.
  if (code < 5 || code > 8) return true
  let sum = 0
  for (let i = 0; i < 12; i++) sum += (i % 8 + 2) * Number(digits[i])
  const check = (11 - sum % 11) % 10
  return Number(digits[12]) === (check + 2) % 10
}

function luhn(value) {
  const digits = value.replace(/\D/gu, '')
  if (digits.length < 13 || digits.length > 19 || /^(\d)\1+$/u.test(digits)) return false
  let sum = 0
  for (let i = 0; i < digits.length; i++) {
    const weight = (digits.length - i) % 2 === 0 ? 2 : 1
    const digit = Number(digits[i]) * weight
    sum += digit > 9 ? digit - 9 : digit
  }
  return sum % 10 === 0
}

// A consumer mailbox can appear in the signature of an official letter.
// Provider checks therefore take priority over role names and footer domains.
const personalProvider = /(?:^|\.)(?:naver\.com|hanmail\.(?:net|com)|daum\.net|kakao\.com|nate\.com|dreamwiz\.com|empas\.com|paran\.com|korea\.com|gmail\.com|googlemail\.com|hotmail\.(?:com|co\.kr|net)|outlook\.(?:com|kr|co\.kr)|live\.(?:com|co\.kr)|msn\.com|icloud\.com|me\.com|mac\.com|yahoo\.(?:com|co\.kr|co\.jp)|aol\.com|protonmail\.com|proton\.me|pm\.me|fastmail\.com|mail\.com|gmx\.(?:net|com))$/u
const functionMailbox = /^(?:info|help|helpdesk|office|contact|admin|support|webmaster|no[-_]?reply|safety|security|press|media|news|pr|hr|recruit|jobs|finance|budget|accounting|audit|tax|legal|planning|policy|welfare|education|service|team|inquiry|inquiries|apply|application|registration|notice|report|complaints?|civil|events?|secretariat|general|public|publicity|reception|operations|sales|feedback|dispatch|training|health|environment|transport|traffic)(?:[-_](?:team|office|dept))?$/u

const emailPattern = /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}(?![A-Za-z])/gu

function siteDomain(site) {
  if (!site?.trim()) return ''
  const raw = site.trim()
  try {
    const url = new URL(/^https?:\/\//iu.test(raw) ? raw : 'https://' + raw)
    if (url.username || url.password) return ''
    return url.hostname.replace(/\.$/u, '')
  } catch {
    return ''
  }
}

function officeDomains(passages, foot) {
  const domains = new Set()
  function addEmail(value) {
    for (const [email] of (value ?? '').matchAll(emailPattern)) {
      domains.add(email.split('@')[1].toLowerCase())
    }
  }
  function addSite(value) {
    const domain = siteDomain(value)
    if (!domain) return
    domains.add(domain)
    domains.add(domain.replace(/^www\./u, ''))
  }
  addEmail(foot?.email)
  addSite(foot?.site)
  for (const p of passages) {
    if (p.where?.field === 'foot.email') addEmail(p.text)
    if (p.where?.field === 'foot.site') addSite(p.text)
  }
  return domains
}

function officeEmail(value, domains, inFooter) {
  const [name, domain] = value.toLowerCase().split('@')
  if (personalProvider.test(domain)) return false
  return inFooter || domains?.has(domain) || functionMailbox.test(name)
}

const detectors = [
  {
    id: 'registration', label: '등록번호', valid: validRegistration,
    pattern: /(?<!\d)\d{6}[ \t]*-?[ \t]*\d{7}(?!\d)/gu,
  },
  {
    id: 'passport', label: '여권번호',
    pattern: /(?<![A-Za-z0-9])[MSROD](?:\d{8}|\d{3}[A-Z]\d{4})(?![A-Za-z0-9])/gu,
  },
  {
    id: 'driver', label: '운전면허번호',
    pattern: /(?<!\d)(?:1[1-9]|2[0-68]|서울|부산|경기|인천|대구|광주|대전|울산|강원|충[북남]|전[북남]|경[북남]|제주)[- ]\d{2}[- ]\d{6}[- ]\d{2}(?!\d)/gu,
  },
  {
    id: 'mobile', label: '휴대전화 번호',
    pattern: /(?<!\d)(?:0|\+82[- ]?)1[016789][- .]?\d{3,4}[- .]?\d{4}(?!\d)/gu,
  },
  {
    id: 'account', label: '계좌번호',
    pattern: /(?:계좌(?:번호)?|통장(?:번호)?|은행|입금처)\s*[:：]?\s*(?:[가-힣]{2,10}\s*)?(\d(?:[- ]?\d){9,15})(?!\d)|(?<!\d)(\d{3,6}-\d{2,4}-\d{5,8}(?:-\d{1,3})?)(?!\d)/gu,
  },
  {
    id: 'card', label: '카드번호', valid: luhn,
    pattern: /(?<!\d)[2-6](?:[- ]?\d){12,18}(?!\d)/gu,
  },
  {
    id: 'email', label: '개인 전자우편 주소',
    pattern: emailPattern,
  },
]

function publicIdentifier(text, id, value, index) {
  const label = text.slice(Math.max(0, index - 24), index)
  if (id === 'account') {
    return /(?:사업자\s*등록|고유|계약|공고|관리|문서|법인\s*등록|접수|발급)\s*번호\s*[:：]?\s*$/u.test(label)
  }
  if (id === 'passport' && !/여권/u.test(label) && /^M(?:19|20)\d{6}$/u.test(value)) {
    const date = new Date(Date.UTC(+value.slice(1, 5), +value.slice(5, 7) - 1, +value.slice(7)))
    return date.toISOString().slice(0, 10).replaceAll('-', '') === value.slice(1)
  }
  return false
}

function detect(text, domains, inFooter = false) {
  const spans = []
  // These substitutions preserve the original UTF-16 offsets used by redaction.
  text = text.replace(/[０-９－．＋]/gu, ch => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
  for (const { id, label, pattern, valid } of detectors) {
    if (id === 'email' && !text.includes('@')) continue
    for (const match of text.matchAll(pattern)) {
      const value = match[1] ?? match[2] ?? match[0]
      if (valid && !valid(value)) continue
      if (id === 'email' && officeEmail(value, domains, inFooter)) continue
      const index = match.index + match[0].lastIndexOf(value)
      if (publicIdentifier(text, id, value, index)) continue
      if (spans.some(s => index < s.end && index + value.length > s.index)) continue
      const foreign = id === 'registration' && /[5-8]/u.test(value.replace(/\D/gu, '')[6])
      spans.push({
        index, end: index + value.length, id: foreign ? 'foreign' : id,
        label: id === 'registration' ? (foreign ? '외국인등록번호' : '주민등록번호') : label,
        masked: value.replace(/[^ .@-]/gu, '*'),
      })
    }
  }
  return spans.sort((a, b) => a.index - b.index)
}

export function redact(text) {
  let result = ''
  let offset = 0
  for (const span of detect(text)) {
    result += text.slice(offset, span.index) + span.masked
    offset = span.end
  }
  return result + text.slice(offset)
}

/**
 * @param {Array<string|Passage>|string} texts
 * @param {{email?:string,site?:string}} [foot]
 */
export function checkPrivacy(texts, foot = undefined) {
  const passages = Array.isArray(texts) ? texts : [texts]
  const hasMail = passages.some(p => (typeof p === 'string' ? p : p.text).includes('@'))
  const domains = hasMail ? officeDomains(passages, foot) : undefined
  return passages.flatMap((entry, i) => {
    const text = typeof entry === 'string' ? entry : entry.text
    return detect(text, domains, entry.where?.field === 'foot.email').map(hit => ({
      rule: 'privacy-' + hit.id, group: 'help', severity: 'warning',
      where: entry.where ?? { path: String(i) }, text: hit.masked,
      message: hit.label + '로 보입니다. 꼭 필요한 정보인지 확인하십시오.',
      suggest: null, source: null,
    }))
  })
}
