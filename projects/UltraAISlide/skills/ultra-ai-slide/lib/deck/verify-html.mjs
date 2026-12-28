import { readFileSync } from 'node:fs';

/* A template in the head holds plain text outside the rendered document.
   Preserve literal ampersands (e.g. "PERMISSION & CONDITIONS"), escaping
   only possible character references and the start of any tag. */
function licenceText(path) {
  const text = readFileSync(new URL('../../' + path, import.meta.url), 'utf8');
  if (!text.trim()) throw new Error('라이선스 원문이 비어 있습니다.');
  return text.replace(/&(?=[a-zA-Z#])/g, '&amp;').replaceAll('<', '&lt;');
}

/** @internal Shared by the writer and the static check. @returns {string} */
export function licenceBlock() {
  const text = [
    '아래 라이선스는 플레이어, 글꼴, 아이콘에만 적용되며 슬라이드 내용에는 적용되지 않습니다',
    '[UltraAISlide 플레이어]\n' + licenceText('LICENSE'),
    '[Pretendard 글꼴]\n' + licenceText('vendor/pretendard/LICENSE.txt'),
    '[Lucide 아이콘]\n' + licenceText('vendor/lucide/LICENSE.txt'),
  ].join('\n\n');
  return '<template id="uas-licences">' + text + '</template>';
}

const entities = {
  colon: ':', sol: '/', bsol: '\\', tab: '\t', newline: '\n', nbsp: ' ', num: '#', equals: '=',
  lpar: '(', rpar: ')', commat: '@', quot: '"', apos: "'", period: '.', lt: '<', gt: '>',
};

function decode(value) {
  return value.replace(/&(?:#(x[\da-f]+|\d+);?|([a-z]+);)/gi, (whole, code, name) => {
    if (!code) return entities[name.toLowerCase()] ?? whole;
    const n = /^x/i.test(code) ? parseInt(code.slice(1), 16) : Number(code);
    return n <= 0x10ffff ? String.fromCodePoint(n) : whole;
  });
}

function attribute(tag, name) {
  const match = new RegExp('\\s' + name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i').exec(tag);
  return match && (match[1] ?? match[2] ?? match[3]);
}

/* Keep opening tags and nested markup in scope, including attributes on text. */
function withoutContent(html) {
  return html
    .replace(/(<script\b[^>]*>)([\s\S]*?)(<\/script\s*>)/gi, (all, open, body, end) =>
      attribute(open, 'type')?.trim().toLowerCase() === 'application/json' && attribute(open, 'id') === 'uas-deck'
        ? open + end : all)
    .replace(/(<(?:text|title)\b[^>]*>)([\s\S]*?)(<\/(?:text|title)\s*>)/gi,
      (_, open, body, end) => open + (body.match(/<[^>]*>/g) ?? []).join('') + end);
}

function hasPolicy(html) {
  const required = [
    "default-src 'none'", "script-src 'unsafe-inline'", "style-src 'unsafe-inline'",
    'font-src data:', 'img-src data:', "base-uri 'none'", "form-action 'none'",
  ];
  const head = html.split(/<\/head\s*>|<body\b/i, 1)[0].replace(/<!--[\s\S]*?-->/g, '');
  return (head.match(/<meta\b[^>]*>/gi) ?? []).some(tag => {
    if (attribute(tag, 'http-equiv')?.trim().toLowerCase() !== 'content-security-policy') return false;
    const rules = (attribute(tag, 'content') ?? '').split(';').map(rule => rule.trim().replace(/\s+/g, ' ')).filter(Boolean);
    return rules.length === required.length && required.every(rule => rules.includes(rule));
  });
}

/** Static self-containment check for the emitted deck format.
 * @param {string} html @returns {{ok:boolean, problems:string[]}} */
export function verifyDeckHtml(html) {
  const problems = [];
  if (Buffer.byteLength(html) > 4_000_000) problems.push('HTML 파일이 4MB를 초과합니다.');
  // Match the complete serialized block before ignoring any user-supplied text.
  let stripped = html;
  try {
    stripped = html.replace(licenceBlock() + '\n</head>', '</head>');
    if (stripped === html || /<\/?template\b/i.test(stripped)) {
      problems.push('라이선스 고지문이 없거나 원문과 다릅니다.');
    }
  } catch {
    problems.push('라이선스 원문을 확인할 수 없습니다.');
  }
  const source = withoutContent(stripped);
  if (!hasPolicy(source)) problems.push('콘텐츠 보안 정책을 확인하십시오.');

  // Remove base64 before looking for protocol-relative addresses inside long payloads.
  const font = /url\(\s*(["']?)data:font\/woff2;base64,[a-z0-9+/]+=*\1\s*\)/gi;
  if (!/<style\b[^>]*>[^<]*@font-face\s*\{[^}]*\bsrc\s*:\s*url\(\s*["']?data:font\/woff2;base64,[a-z0-9+/]+=*["']?\s*\)/i.test(source)) {
    problems.push('내장 글꼴을 확인하십시오.');
  }
  const code = decode(source.replace(font, 'url(data:font)'))
    .replace(/\\(?:u\{([\da-f]{1,6})\}|u([\da-f]{4})|x([\da-f]{2})|([\da-f]{1,6})\s?)/gi,
      (all, a, b, c, d) => {
        const n = parseInt(a || b || c || d, 16);
        return n <= 0x10ffff ? String.fromCodePoint(n) : all;
      })
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/http:\/\/www\.w3\.org\/2000\/svg(?=["'\s)<>]|$)/g, '')
    .replace(/data:[\w.+/-]+;base64,[a-z0-9+/]+=*/gi, 'data:');
  const compact = code.replace(/[\s\u0000-\u001f]+/g, '');
  if (/\b(?:h\s*t\s*t\s*p|w\s*s)\s*s?\s*:|[\\/]\s*[\\/]/i.test(code)) {
    problems.push('외부 주소가 있습니다.');
  }
  if (/(?:^|[\s:/])(?:s\s*r\s*c|h\s*r\s*e\s*f)\s*=\s*(?!\s*["']?\s*(?:data\s*:|#))/i.test(code)) {
    problems.push('외부 파일 참조가 있습니다.');
  }
  if (/url\((?!["']?data:)|@import/i.test(compact)) problems.push('외부 스타일 참조가 있습니다.');
  if (/<(?:link|iframe|object|embed|base)/i.test(compact)) problems.push('허용되지 않는 태그가 있습니다.');
  if (/\bt\s*y\s*p\s*e\s*=\s*["']?\s*m\s*o\s*d\s*u\s*l\s*e\b/i.test(code) ||
      /import\(|fetch\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon/i.test(compact)) {
    problems.push('외부 코드를 불러오거나 통신하는 구문이 있습니다.');
  }
  return { ok: problems.length === 0, problems };
}
