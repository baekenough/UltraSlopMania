import { DocError } from '../core/types.mjs';
import { safeFileName } from '../core/text.mjs';
import { checkStructure, connection, distribution, maxDepth, xmlName } from './check.mjs';
import { entities, models } from './models.mjs';

/**
 * @typedef {import('./check.mjs').Issue} Issue
 * @typedef {import('./check.mjs').XmlNode} XmlNode
 * @typedef {Array<{kind:'p', where:'body', text:string} |
 *   {kind:'table', where:'body', rows:number, cols:number,
 *    cells:Array<{r:number,c:number,rs:number,cs:number,content:Content}>}>} Content
 * @typedef {{role:string,name:string,type:string,size:number,bytes:Uint8Array}} Part
 * @typedef {{title:string,organ:string,content:Content,fields:Record<string,string>}} Publication
 * @typedef {{kind:'pack'|'exchangepack'|'approval-pack'|'pubdoc', valid:boolean,
 *   header:Record<string,string>, document:Publication|null, parts:Part[], issues:Issue[]}} Exchange
 */

const MiB = 1024 * 1024;
const limits = { file: 100 * MiB, decoded: 200 * MiB, parts: 1000 };
const xmlSource = 'XML 1.0 §2, §4';

function bad(message, path = '/', source = xmlSource) {
  const issue = { severity: 'error', path, message, source };
  throw new DocError('bad-file', message, { issues: [issue] });
}

function reserve(budget, size) {
  if (size > budget.remaining) throw new DocError('too-large', '풀어 읽은 내용이 200MB를 넘습니다.');
  budget.remaining -= size;
}

// On error only, narrow the failing block in a second pass with the same
// encoding. Never build another full copy of a large undecodable document.
function failureOffset(bytes, encoding) {
  let start = 0;
  for (const step of [16384, 1]) {
    const probe = new TextDecoder(encoding, { fatal: true });
    let pos = 0;
    try {
      while (pos < bytes.length) {
        const end = Math.min(bytes.length, pos + (pos < start ? 16384 : step));
        probe.decode(bytes.subarray(pos, end), { stream: true });
        pos = end;
      }
      return bytes.length;
    } catch {
      start = pos;
    }
  }
  return start + 1;
}

function decode(bytes, encoding, path, budget) {
  let decoder;
  try {
    decoder = new TextDecoder(encoding, { fatal: true });
  } catch {
    bad('지원하지 않는 문자 인코딩입니다.', path);
  }
  try {
    let text = '';
    const step = 256 * 1024;
    for (let i = 0; i < bytes.length; i += step) {
      const chunk = bytes.subarray(i, i + step);
      const decoded = decoder.decode(chunk, { stream: i + step < bytes.length });
      reserve(budget, Buffer.byteLength(decoded));
      text += decoded;
    }
    return text;
  } catch (error) {
    if (error instanceof DocError) throw error;
    const position = failureOffset(bytes, encoding);
    bad(decoder.encoding + '로 ' + position + '번째 바이트를 읽을 수 없습니다.', path);
  }
}

const declaration = /^<\?xml[ \t\r\n]+version[ \t\r\n]*=[ \t\r\n]*(["'])1\.0\1(?:[ \t\r\n]+encoding[ \t\r\n]*=[ \t\r\n]*(["'])([A-Za-z][A-Za-z0-9._-]*)\2)?(?:[ \t\r\n]+standalone[ \t\r\n]*=[ \t\r\n]*(["'])(yes|no)\4)?[ \t\r\n]*\?>/;

function encodingOf(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le';
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be';
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return 'utf-8';
  // Probe a bounded view before the budgeted decoder runs. Do not mistake
  // an xml-stylesheet instruction for the encoding declaration.
  const head = Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(bytes.byteLength, 4096));
  if (/^<\?xml[ \t\r\n]/.test(head.toString('latin1', 0, 6))) {
    const end = head.indexOf('?>');
    if (end >= 0) return declaration.exec(head.toString('latin1', 0, end + 2))?.[3] ?? 'euc-kr';
    if (bytes.byteLength > head.length) throw new DocError('too-large', 'XML 선언이 4,096바이트를 넘습니다.');
    bad('XML 선언이 끝나지 않았습니다.');
  }
  return 'euc-kr';
}

const forbidden = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/u;

function reference(name) {
  if (Object.hasOwn(entities, name)) return String.fromCodePoint(entities[name]);
  let point;
  if (/^#x[0-9a-fA-F]+$/.test(name)) point = Number.parseInt(name.slice(2), 16);
  else if (/^#[0-9]+$/.test(name)) point = Number(name.slice(1));
  else bad('허용되지 않은 XML 엔티티입니다.');
  if (point > 0x10ffff || forbidden.test(String.fromCodePoint(point))) {
    bad('XML에 쓸 수 없는 문자 참조입니다.');
  }
  return String.fromCodePoint(point);
}

// Substitute once. The result of &amp; is never parsed again.
function unescapeXml(value) {
  let first = value.indexOf('&');
  if (first < 0) return value;
  let start = 0;
  let result = '';
  let chunk = [];
  while (first >= 0) {
    const end = value.indexOf(';', first + 1);
    if (end < 0) bad('XML 엔티티가 끝나지 않았습니다.');
    chunk.push(value.slice(start, first), reference(value.slice(first + 1, end)));
    if (chunk.length >= 8192) {
      result += chunk.join('');
      chunk = [];
    }
    start = end + 1;
    first = value.indexOf('&', start);
  }
  return result + chunk.join('') + value.slice(start);
}

const nameToken = new RegExp(xmlName, 'uy');
const spaces = /[ \t\n]+/y;
const quoted = /"[^"]*"|'[^']*'/y;
const publicId = /^[ \na-zA-Z0-9\-'()+,.\/:=?;!*#@$_%]*$/;

// A single cursor over the input. No DTD, stylesheet or other URI reaches
// a resolver. The tree exposes only the DOM fields the validator uses.
function parseExchangeXml(text, prologLength) {
  let pos = prologLength;
  let root;
  let doctype;
  let parts = 0;
  let nodes = 0;
  const stack = [];

  function syntax() {
    bad('XML 형식이 맞지 않습니다. ' + (pos + 1) + '번째 문자 부근을 확인하십시오.');
  }

  function consume(literal) {
    if (!text.startsWith(literal, pos)) return false;
    pos += literal.length;
    return true;
  }

  function token(pattern, optional = false) {
    pattern.lastIndex = pos;
    const match = pattern.exec(text);
    if (!match) {
      if (optional) return '';
      syntax();
    }
    pos = pattern.lastIndex;
    return match[0];
  }

  function until(mark) {
    const end = text.indexOf(mark, pos);
    if (end < 0) syntax();
    const value = text.slice(pos, end);
    pos = end + mark.length;
    return value;
  }

  function readDoctype() {
    if (root || doctype) syntax();
    token(spaces);
    doctype = token(nameToken);
    if (token(spaces, true)) {
      const isPublic = consume('PUBLIC');
      if (isPublic) {
        token(spaces);
        if (!publicId.test(token(quoted).slice(1, -1))) syntax();
      }
      if (isPublic || consume('SYSTEM')) {
        token(spaces);
        token(quoted);
        token(spaces, true);
      }
    }
    if (!consume('>')) bad('내부 선언이 있거나 잘못된 DOCTYPE입니다.');
  }

  function countNode() {
    // Tiny tags can exhaust the heap long before the byte limit is reached.
    if (++nodes > 500000) throw new DocError('too-large', 'XML 요소와 속성이 너무 많습니다.');
  }

  function append(node) {
    countNode();
    if (stack.length) stack.at(-1).childNodes.push(node);
  }

  function readAttributes() {
    const attributes = [];
    const seen = new Set();
    while (token(spaces, true) && !text.startsWith('>', pos) && !text.startsWith('/', pos)) {
      countNode();
      const name = token(nameToken);
      if (seen.has(name)) syntax();
      seen.add(name);
      token(spaces, true);
      if (!consume('=')) syntax();
      token(spaces, true);
      const raw = token(quoted).slice(1, -1);
      if (raw.includes('<')) syntax();
      attributes.push({ name, value: unescapeXml(raw.replace(/[\t\n]/g, ' ')) });
    }
    return attributes;
  }

  function readElement() {
    if (stack.length >= maxDepth) throw new DocError('too-large', 'XML 깊이가 100단계를 넘습니다.');
    const nodeName = token(nameToken);
    if (nodeName === 'content' && stack.at(-1)?.nodeName === 'contents' && ++parts > limits.parts) {
      throw new DocError('too-large', '파일이 1,000개를 넘습니다.');
    }
    const attributes = readAttributes();
    const empty = consume('/>');
    if (!empty && !consume('>')) syntax();
    const node = { nodeType: 1, nodeName, attributes, childNodes: [] };
    if (!stack.length) {
      if (root || (doctype && doctype !== nodeName)) syntax();
      root = node;
    }
    append(node);
    if (!empty) stack.push(node);
  }

  while (pos < text.length) {
    if (consume('<!--')) {
      until('--');
      if (!consume('>')) syntax();
      if (stack.length) append({ nodeType: 8, nodeName: '#comment' });
    } else if (consume('<?')) {
      const target = token(nameToken);
      if (target.toLowerCase() === 'xml') syntax();
      if (!consume('?>')) {
        token(spaces);
        until('?>');
      }
      if (stack.length) append({ nodeType: 7, nodeName: target });
    } else if (consume('<!DOCTYPE')) {
      readDoctype();
    } else if (consume('<![CDATA[')) {
      if (!stack.length) syntax();
      append({ nodeType: 4, nodeName: '#cdata-section', nodeValue: until(']]>') });
    } else if (consume('</')) {
      if (stack.pop()?.nodeName !== token(nameToken)) syntax();
      token(spaces, true);
      if (!consume('>')) syntax();
    } else if (consume('<')) {
      readElement();
    } else if (stack.length) {
      const end = text.indexOf('<', pos);
      if (end < 0) syntax();
      const raw = text.slice(pos, end);
      if (raw.includes(']]>')) syntax();
      append({ nodeType: 3, nodeName: '#text', nodeValue: unescapeXml(raw) });
      pos = end;
    } else {
      token(spaces);
    }
  }
  if (stack.length || !root) syntax();
  return root;
}

function readXml(bytes, budget, path) {
  if (bytes.length > budget.remaining) throw new DocError('too-large', '풀어 읽은 내용이 200MB를 넘습니다.');
  const encoding = encodingOf(bytes);
  const text = decode(bytes, encoding, path, budget).replace(/\r\n?/g, '\n');
  if (forbidden.test(text)) bad('XML에 쓸 수 없는 문자가 있습니다.', path);
  const prolog = declaration.exec(text);
  if (prolog?.[3] && prolog[3].toLowerCase() !== encoding.toLowerCase()) {
    const label = prolog[3].toLowerCase();
    if (label !== 'utf-16' || !encoding.startsWith('utf-16')) {
      bad('문자 인코딩 선언이 파일의 시작 표시와 다릅니다.', path);
    }
  }
  return { root: parseExchangeXml(text, prolog?.[0].length ?? 0), encoding };
}

function children(node, name) {
  return node?.childNodes.filter(n => n.nodeType === 1 && (!name || n.nodeName === name)) ?? [];
}

function first(node, name) {
  return node?.childNodes.find(n => n.nodeType === 1 && n.nodeName === name);
}

function attr(node, name) {
  return node.attributes.find(a => a.name === name)?.value;
}

function value(node) {
  let result = '';
  for (const n of node?.childNodes ?? []) {
    if (n.nodeType === 3 || n.nodeType === 4) result += n.nodeValue;
  }
  return result;
}

function identify(root) {
  if (!Object.hasOwn(models, root.nodeName)) bad('지원하지 않는 교환 문서입니다.');
  if (root.nodeName === 'pack') {
    const lead = children(first(root, 'header'))[0];
    if (lead?.nodeName === 'type' && attr(lead, 'doc-type') !== undefined) return 'approval-pack';
  }
  return root.nodeName;
}

function issue(state, path, message, source, severity = 'error') {
  state.result.issues.push({ severity, path, message, source });
}

function decodeField(state, data, encoding, path) {
  try {
    return decode(data, encoding, path, state.budget);
  } catch (error) {
    if (error.code !== 'bad-file') throw error;
    issue(state, path, error.message, state.encodingSource);
    return '';
  }
}

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function binary(state, encoded, path) {
  const clean = encoded.replace(/[ \t\r\n]+/g, '');
  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  const last = alphabet.indexOf(clean[clean.length - 1 - padding]);
  const mask = padding === 2 ? 15 : padding === 1 ? 3 : 0;
  // Buffer.from tolerates other alphabets, junk, incomplete groups and pad bits.
  if (clean.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(clean) || (last & mask)) {
    issue(state, path, 'Base64 형식이 맞지 않습니다.', state.encodingSource);
    return null;
  }
  if (state.result.kind === 'exchangepack' && /[A-Za-z0-9+/=]{77}/.test(encoded)) {
    issue(state, path, 'Base64 한 줄이 76자를 넘습니다.', state.encodingSource, 'warning');
  }
  reserve(state.budget, clean.length / 4 * 3 - padding);
  return Buffer.from(clean, 'base64');
}

const encodedHeader = {
  pack: ['send-name', 'title', 'send-gw', 'doc-type/@dept', 'doc-type/@name'],
  exchangepack: ['orgname', 'deptname', 'username', 'userposition', 'sendersystemname',
    'title', 'addendum/@Name', 'addendum/@comment'],
  'approval-pack': ['sender_orgname', 'sender_systemname'],
};

const fieldNames = new Set([
  ...Object.values(models).flatMap(model => Object.keys(model.elements)),
  'sender_userid', 'receiver_userid', 'sender_email', 'sender_orgname', 'sender_systemname', 'administrative_num',
]);

function readHeader(state, root, encoding) {
  const { kind, header } = state.result;
  const prefix = '/' + root.nodeName + '/header/';
  const filename = attr(root, 'filename');
  if (filename !== undefined) header['/' + root.nodeName + '/@filename'] = filename;

  function record(key, field, raw) {
    if (!encodedHeader[kind].includes(field)) {
      header[key] = raw;
      return;
    }
    const bytes = binary(state, raw, prefix + key);
    if (bytes) header[key] = decodeField(state, bytes, encoding, prefix + key);
  }

  // Relative XML paths keep the two organisations and repeated addenda distinct.
  walk(first(root, 'header'), (node, key) => {
    if (!children(node).length) record(key, node.nodeName, value(node));
    for (const a of node.attributes) record(key + '/@' + a.name, node.nodeName + '/@' + a.name, a.value);
  });
  if (kind === 'pack') {
    if (filename !== undefined && !/^[A-Za-z0-9]{14}[0-9]{16}\.xml$/.test(filename)) {
      issue(state, '/pack/@filename', '파일 이름은 부서코드 두 개와 시각, 일련번호로 된 30자에 .xml을 붙입니다.', distribution + ' 19쪽');
    }
    for (const key of ['send-orgcode', 'send-id', 'receive-id']) {
      const format = key === 'receive-id' ? /^[A-Za-z0-9]{7}(;[A-Za-z0-9]{7})*$/ : /^[A-Za-z0-9]{7}$/;
      if (header[key] !== undefined && !format.test(header[key])) {
        issue(state, prefix + key, '기관·부서 코드는 각각 7자리입니다.', distribution + ' 6, 12쪽');
      }
    }
  } else if (kind === 'exchangepack') {
    for (const [key, field] of Object.entries(header)) {
      if (/(?:\/@(?:orgcode|deptcode)|\/maintype)$/.test(key) && !/^[A-Za-z0-9]{7}$/.test(field)) {
        issue(state, prefix + key, '기관·부서·업무 코드는 각각 7자리입니다.', connection + ' 57, 59쪽');
      }
      if (/^server\/(?:send|receive)serverid$/.test(key) && field.length !== 12) {
        issue(state, prefix + key, '시스템 ID는 12자리입니다.', connection + ' 61쪽');
      }
    }
  }
}

// All descendants have already passed the parser's depth bound. Do not
// turn arbitrary element names from a malformed input into record keys.
function walk(parent, visit, prefix = '') {
  const counts = new Map();
  for (const node of children(parent)) {
    const name = node.nodeName;
    if (!fieldNames.has(name)) continue;
    const index = (counts.get(name) ?? 0) + 1;
    counts.set(name, index);
    const key = prefix + name + (index > 1 ? '[' + index + ']' : '');
    visit(node, key);
    walk(node, visit, key + '/');
  }
}

function partName(state, name, index, path) {
  if (Buffer.byteLength(name) <= 255 && !name.includes('..') && safeFileName(name) === name) {
    const key = name.toUpperCase();
    if (!state.names.has(key)) {
      state.names.add(key);
      return name;
    }
  }
  issue(state, path, '안전하지 않거나 중복된 파일 이름을 바꿨습니다.', state.encodingSource);
  let replacement = 'part-' + index + '.bin';
  let serial = 0;
  while (state.names.has(replacement.toUpperCase())) {
    replacement = 'part-' + index + '-' + (++serial) + '.bin';
  }
  state.names.add(replacement.toUpperCase());
  return replacement;
}

// A sepFile contains a link as text or in an HTML attribute. Replace only
// complete references once: a bare ampersand may separate query parameters.
function separateAddress(state, text, path) {
  const link = /(?:^|\s)href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+))/i.exec(text);
  const address = link ? link[1] ?? link[2] ?? link[3] : text.trim();
  const source = distribution + ' 붙임 6 59쪽';
  if (!address || address.length > 4096 || (!link && /[<>\s]/.test(address))) {
    issue(state, path, '별송 주소를 확인할 수 없거나 주소가 너무 깁니다.', source);
    return '';
  }
  try {
    return address.replace(/&(#x[\da-fA-F]+|#\d+|[a-zA-Z]\w*);/g, (raw, name) => {
      if (name[0] === '#' || Object.hasOwn(entities, name)) return reference(name);
      return raw;
    });
  } catch (error) {
    if (error.code !== 'bad-file') throw error;
    issue(state, path, error.message, source);
    return '';
  }
}

function describePart(state, part, path, charset) {
  if (part.role === 'gpki' || part.role === 'seal') {
    const label = part.role === 'gpki' ? '행정전자서명' : '관인 이미지';
    issue(state, path, label + ' 검증하지 않음', distribution + ' 10, 55~56쪽', 'warning');
  }
  if (part.role === 'attach_body' && (/^application\/pdf(?:;|$)/i.test(part.type) || /\.pdf$/i.test(part.name))) {
    issue(state, path, '유통 표준에서 본문 PDF를 공문서 진본으로 봅니다.', distribution + ' 4쪽', 'warning');
  }
  if (part.type === 'sepFile') {
    const text = decodeField(state, part.bytes, charset, path);
    const address = separateAddress(state, text, path);
    const key = path.replace(/\[1\]$/, '') + '/sepFile';
    state.result.header[key] = address;
    if (address) issue(state, path, '별송 링크는 글자로만 표시합니다.', distribution + ' 붙임 6 59쪽', 'warning');
  }
}

function readParts(state, root, encoding) {
  const list = children(first(root, 'contents'), 'content');
  for (const [i, node] of list.entries()) {
    const path = '/' + root.nodeName + '/contents/content[' + (i + 1) + ']';
    const rawRole = attr(node, 'content-role') ?? '';
    const role = state.result.kind === 'pack' ? rawRole.trim() : rawRole;
    const publication = state.result.kind === 'pack' && role === 'pubdoc';
    const transfer = attr(node, 'content-transfer-encoding') ?? 'base64';
    if (transfer.toLowerCase() !== 'base64') {
      issue(state, path + '/@content-transfer-encoding', 'Base64만 읽을 수 있습니다.', state.encodingSource);
      if (publication) state.result.valid = false;
      continue;
    }
    const filename = path + '/@filename';
    const raw = binary(state, attr(node, 'filename') ?? '', filename);
    const original = raw ? decodeField(state, raw, encoding, filename).normalize('NFC') : '';
    const name = partName(state, original, i + 1, filename);
    const type = attr(node, 'content-type') ?? '';
    const bytes = binary(state, value(node), path);
    if (!bytes) {
      if (publication) state.result.valid = false;
      continue;
    }
    const part = { role, name, type, size: bytes.length, bytes };
    state.result.parts.push(part);
    if (original === name && !publication) state.files.add(name);
    describePart(state, part, path, attr(node, 'charset') || encoding);
    if (publication) {
      if (original !== 'pubdoc.xml') issue(state, filename, '본문 파일 이름은 pubdoc.xml입니다.', distribution + ' 11쪽');
      readEmbedded(state, bytes, path);
    }
  }
}

function span(node, key) {
  const n = Number(attr(node, key) ?? 1);
  return Number.isSafeInteger(n) && n > 0 && n <= 0xffffffff ? n : 1;
}

function* rowGroups(table) {
  let direct = [];
  for (const section of children(table)) {
    if (section.nodeName === 'tr') {
      direct.push(section);
    } else if (['thead', 'tfoot', 'tbody'].includes(section.nodeName)) {
      if (direct.length) yield direct;
      direct = [];
      yield children(section, 'tr');
    }
  }
  if (direct.length) yield direct;
}

// Keep sorted, disjoint ranges for the next row. Adjacent spans that
// expire together only need one entry, even for very large colspans.
function keepRange(next, row, range) {
  if (range.until <= row + 1) return;
  const last = next.at(-1);
  if (last?.end === range.start && last.until === range.until) last.end = range.end;
  else next.push(range);
}

function readTable(table) {
  const cells = [];
  let rows = 0;
  let cols = 0;
  let visits = 0;
  for (const group of rowGroups(table)) {
    let active = [];
    for (const [index, row] of group.entries()) {
      visits += active.length;
      if (visits > 5000000) throw new DocError('too-large', '표에서 겹쳐지는 병합 범위가 너무 많습니다.');
      const next = [];
      let cursor = 0;
      let c = 0;
      for (const cell of children(row)) {
        if (cell.nodeName !== 'th' && cell.nodeName !== 'td') continue;
        const rs = Math.min(span(cell, 'rowspan'), group.length - index);
        const cs = span(cell, 'colspan');
        // Find the first gap wide enough for the entire cell.
        while (cursor < active.length && active[cursor].start < c + cs) {
          const range = active[cursor++];
          keepRange(next, rows, range);
          c = range.end;
        }
        cells.push({ r: rows, c, rs, cs, content: readFlow(cell) });
        if (rs > 1) keepRange(next, rows, { start: c, end: c + cs, until: rows + rs });
        c += cs;
      }
      while (cursor < active.length) keepRange(next, rows, active[cursor++]);
      active = next;
      cols = Math.max(cols, c);
      rows++;
    }
  }
  return { kind: 'table', where: 'body', rows, cols, cells };
}

/** @returns {Content} */
function readFlow(container) {
  const blocks = [];
  let text = '';
  function flush(force = false) {
    if (force || /[^ \r\n\t]/.test(text)) blocks.push({ kind: 'p', where: 'body', text });
    text = '';
  }

  function visit(node) {
    if (node.nodeType === 3 || node.nodeType === 4) {
      text += node.nodeValue;
    } else if (node.nodeType === 1) {
      const block = ['p', 'li', 'ul', 'ol', 'caption', 'table'].includes(node.nodeName);
      if (block) flush();
      const start = blocks.length;
      if (node.nodeName === 'table') {
        const caption = first(node, 'caption');
        if (caption) visit(caption);
        blocks.push(readTable(node));
      } else {
        for (const child of node.childNodes) visit(child);
      }
      if (block) flush(start === blocks.length && node.nodeName === 'p');
    }
  }

  for (const node of container?.childNodes ?? []) visit(node);
  flush();
  return blocks;
}

function readPublication(state, root, prefix) {
  const fields = {};
  const body = first(root, 'body');
  walk(root, (node, key) => {
    const path = prefix + '/pubdoc/' + key;
    if (!key.startsWith('body/content') && !children(node).length) fields[key] = value(node);
    for (const { name, value } of node.attributes) {
      fields[key + '/@' + name] = value;
      if (node.nodeName === 'regnumber' && name === 'regnumbercode' && !/^[A-Za-z0-9]{7}\d{6}$/.test(value)) {
        issue(state, path + '/@regnumbercode', '등록번호 코드는 처리기관코드 7자리와 일련번호 6자리입니다.', distribution + ' 16쪽');
      }
      if (node.nodeName === 'publication' && name === 'code' && !/^[123][YN]{8}$/.test(value)) {
        issue(state, path + '/@code', '공개여부 코드는 1, 2, 3 중 하나와 Y 또는 N 여덟 자리입니다.', distribution + ' 17쪽');
      }
      if (node.nodeName === 'img' && name === 'src') {
        state.images.push({ path: path + '/@src', src: value.normalize('NFC') });
        if (key === 'foot/seal/img') issue(state, path, '관인 이미지 검증하지 않음', distribution + ' 15쪽', 'warning');
      }
    }
  });
  state.result.document ??= {
    title: value(first(body, 'title')),
    organ: value(first(first(root, 'head'), 'organ')),
    content: readFlow(first(body, 'content')),
    fields,
  };
}

function readEmbedded(state, bytes, path) {
  try {
    const { root } = readXml(bytes, state.budget, path);
    for (const item of checkStructure(root, 'pubdoc')) {
      state.result.valid = false;
      state.result.issues.push({ ...item, path: path + item.path });
    }
    if (root.nodeName === 'pubdoc') readPublication(state, root, path);
  } catch (error) {
    if (error.code !== 'bad-file') throw error;
    state.result.valid = false;
    issue(state, path, error.message, xmlSource);
  }
}

/**
 * Header and publication keys are relative to their own elements. Paths
 * outside the header start at the XML root. Attributes use /@, and the
 * first occurrence has no index. Only DTD checks set valid. Inspect issues
 * for decoding, names, code lengths and missing images.
 * @param {Uint8Array} bytes
 * @returns {Exchange}
 */
export function readExchange(bytes) {
  if (!(bytes instanceof Uint8Array)) bad('파일을 바이트 배열로 전달하십시오.');
  if (bytes.byteLength > limits.file) throw new DocError('too-large', '교환 파일이 100MB를 넘습니다.');
  const budget = { remaining: limits.decoded };
  const { root, encoding } = readXml(bytes, budget, '/');
  const kind = identify(root);
  const result = { kind, valid: false, header: {}, document: null, parts: [], issues: [] };
  const state = {
    result, budget, images: [], names: new Set(), files: new Set(),
    encodingSource: kind === 'pack' ? distribution + ' 5쪽' : connection + (kind === 'approval-pack' ? ' 69쪽' : ' 54쪽'),
  };
  if (kind === 'approval-pack') {
    issue(state, '/pack', '전자결재연계 파일은 구조를 검사하지 않습니다.', connection + ' 제4장 69쪽', 'warning');
  } else {
    result.issues.push(...checkStructure(root, kind));
    result.valid = result.issues.length === 0;
  }
  if (kind === 'pubdoc') {
    readPublication(state, root, '');
  } else {
    readHeader(state, root, encoding);
    readParts(state, root, encoding);
  }
  for (const { path, src } of state.images) {
    if (kind === 'pubdoc') {
      issue(state, path, '단독 시행문에는 그림 파일이 포함되어 있지 않습니다.', distribution + ' 10~11쪽', 'warning');
    } else if (!state.files.has(src)) {
      issue(state, path, '그림과 같은 이름의 파일이 없습니다.', distribution + ' 10~11쪽');
    }
  }
  return result;
}
