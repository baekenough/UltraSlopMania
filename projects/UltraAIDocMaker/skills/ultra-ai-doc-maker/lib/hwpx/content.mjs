import { DocError } from '../core/types.mjs';
import { openHwpx } from './package.mjs';
import { readableSymbols } from './symbols.mjs';

/** @typedef {'body'|'header'|'footer'} Location
 * @typedef {{offset:number,format:string}} PageNumber
 * @typedef {{kind:'p',where:Location,text:string,generated?:string,note?:'footNote'|'endNote',
 *   masterPage?:string,pageNumbers?:PageNumber[]}} Paragraph
 * @typedef {{r:number,c:number,rs:number,cs:number,content:Content}} Cell
 * @typedef {{kind:'table',where:Location,rows:number,cols:number,cells:Cell[],note?:'footNote'|'endNote',masterPage?:string}} Table
 * @typedef {Array<Paragraph|Table>} Content
 * @typedef {{what:string,count:number,where:Location,path:string,offset:number}} SymbolWarning
 */

const controls = new Map([
  ['tab', '\t'], ['lineBreak', '\n'], ['nbSpace', '\u00a0'], ['fwSpace', '\u2007'], ['hyphen', '-'],
]);

function children(node, name) {
  return Array.from(node.childNodes).filter(child => child.nodeType === 1 && (!name || child.localName === name));
}

// A document-sized collection can exceed the VM's function argument limit.
function append(target, items) {
  for (const item of items) target.push(item);
}

function sections(pkg, hpf) {
  const files = pkg.names().filter(name => /^Contents\/section\d+\.xml$/.test(name));
  if (!files.length) throw new DocError('bad-file', 'HWPX에 본문이 없습니다.');
  files.sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));
  if (!hpf) return files;
  const available = new Set(files);
  const manifest = new Map(Array.from(hpf.getElementsByTagNameNS('*', 'item'),
    item => [item.getAttribute('id'), item.getAttribute('href')]));
  const ordered = new Set();
  for (const item of hpf.getElementsByTagNameNS('*', 'itemref')) {
    const href = manifest.get(item.getAttribute('idref'));
    if (available.has(href)) ordered.add(href);
  }
  for (const file of files) ordered.add(file);
  return [...ordered];
}

function properties(hpf) {
  const result = { summary: '', keywords: [] };
  if (!hpf) return result;
  for (const meta of hpf.getElementsByTagNameNS('*', 'meta')) {
    const name = meta.getAttribute('name')?.toLowerCase();
    const attr = meta.getAttribute('content');
    const value = meta.textContent || (attr && attr !== 'text' ? attr : '');
    if (name === 'description' || name === 'summary') result.summary = value;
    if (name === 'keyword' || name === 'keywords') {
      result.keywords = value.split(',').map(word => word.trim()).filter(Boolean);
    }
  }
  return result;
}

function mm(units) {
  return Math.round(Number(units) * 25.4 / 7200 * 100) / 100;
}

function pageSize(page) {
  let width = mm(page.getAttribute('width'));
  let height = mm(page.getAttribute('height'));
  if (page.getAttribute('landscape') === 'NARROWLY' && width < height) {
    [width, height] = [height, width];
  }
  const margins = {};
  const [margin] = children(page, 'margin');
  for (const key of ['left', 'right', 'top', 'bottom', 'header', 'footer', 'gutter']) {
    if (margin?.hasAttribute(key)) margins[key] = mm(margin.getAttribute(key));
  }
  return { width, height, margins };
}

const scripts = [
  ['hangul', /\p{Script=Hangul}/u], ['latin', /[\p{Script=Latin}\d]/u],
  ['hanja', /\p{Script=Han}/u], ['japanese', /[\p{Script=Hiragana}\p{Script=Katakana}]/u],
  ['symbol', /[\p{S}\p{P}]/u], ['user', /\p{Co}/u],
];

function usedFonts(header, roots) {
  if (!header) return [];
  const faces = new Map();
  for (const group of header.getElementsByTagNameNS('*', 'fontface')) {
    const lang = group.getAttribute('lang')?.toLowerCase();
    faces.set(lang, new Map(children(group, 'font').map(f => [f.getAttribute('id'), f.getAttribute('face')])));
  }
  const refs = new Map();
  for (const style of header.getElementsByTagNameNS('*', 'charPr')) {
    refs.set(style.getAttribute('id'), children(style, 'fontRef')[0]);
  }
  const names = new Set();
  const scriptOf = new Map();
  for (const root of roots) {
    for (const run of root.getElementsByTagNameNS('*', 'run')) {
      const ref = refs.get(run.getAttribute('charPrIDRef') || '0');
      if (!ref) continue;
      const value = children(run, 't').map(t => t.textContent).join('');
      const languages = new Set();
      let previous;
      for (const char of value) {
        if (char === previous) continue;
        previous = char;
        if (!scriptOf.has(char)) {
          const lang = char.trim() && (scripts.find(([, match]) => match.test(char))?.[0] ?? 'other');
          scriptOf.set(char, lang);
        }
        const lang = scriptOf.get(char);
        if (lang) languages.add(lang);
      }
      for (const lang of languages) {
        const name = faces.get(lang)?.get(ref.getAttribute(lang)) ??
          faces.get('hangul')?.get(ref.getAttribute('hangul'));
        if (name) names.add(name);
      }
    }
  }
  return [...names];
}

const syllables = '가나다라마바사아자차카타파하거너더러머버서어저처커터퍼허';

function ordinal(format, n) {
  const strings = {
    HANGUL_SYLLABLE: syllables, HANGUL_JAMO: 'ㄱㄴㄷㄹㅁㅂㅅㅇㅈㅊㅋㅌㅍㅎ',
    CIRCLED_HANGUL_SYLLABLE: '㉮㉯㉰㉱㉲㉳㉴㉵㉶㉷㉸㉹㉺㉻',
    CIRCLED_DIGIT: '①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳',
    LATIN_CAPITAL: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', LATIN_SMALL: 'abcdefghijklmnopqrstuvwxyz',
    ROMAN_CAPITAL: 'ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩⅪⅫ', ROMAN_SMALL: 'ⅰⅱⅲⅳⅴⅵⅶⅷⅸⅹⅺⅻ',
  };
  return strings[format]?.[n - 1] ?? String(n);
}

function numberFormats(definition) {
  const formats = [];
  for (const head of children(definition, 'paraHead')) {
    const index = Number(head.getAttribute('level')) - 1;
    if (!Number.isInteger(index) || index < 0 || index > 9 || formats[index]) continue;
    formats[index] = {
      start: Number(head.getAttribute('start')) || Number(definition.getAttribute('start')) || 1,
      mask: head.textContent.trim() || '^N',
      format: head.getAttribute('numFormat'),
    };
  }
  return formats;
}

function numberText(formats, level, counts) {
  if (!formats[level]) return '';
  const { start, mask } = formats[level];
  counts.length = level + 1;
  counts[level] = (counts[level] ?? start - 1) + 1;
  return mask.replace(/\^(10|[1-9]|N)/g, (_, id) => {
    const index = id === 'N' ? level : Number(id) - 1;
    return ordinal(formats[index]?.format, counts[index] ?? 1);
  });
}

function* printedParagraphs(node) {
  if (node.localName === 'p') yield node;
  if (node.localName === 'switch') {
    const branch = children(node, 'default')[0] ?? children(node, 'case')[0];
    if (branch) yield* printedParagraphs(branch);
    return;
  }
  for (const child of children(node)) yield* printedParagraphs(child);
}

function prefixDefinitions(header) {
  if (!header) return;
  const indexed = name => new Map(Array.from(header.getElementsByTagNameNS('*', name),
    node => [node.getAttribute('id'), node]));
  const headings = new Map();
  for (const [id, property] of indexed('paraPr')) {
    const [heading] = children(property, 'heading');
    if (heading && heading.getAttribute('type') !== 'NONE') headings.set(id, heading);
  }
  if (headings.size) return { headings, numbers: indexed('numbering'), bullets: indexed('bullet'), formats: new Map() };
}

/** @param {Element|null} header @param {Element[]} sections @returns {WeakMap<Element,string>} */
export function generatedPrefixes(header, sections) {
  return prefixesFor(prefixDefinitions(header), sections);
}

function prefixesFor(definitions, sections) {
  const result = new WeakMap();
  if (!definitions) return result;
  const { headings, numbers, bullets, formats } = definitions;
  const counters = new Map();
  for (const section of sections) {
    const outline = section.getElementsByTagNameNS('*', 'secPr')[0]?.getAttribute('outlineShapeIDRef');
    for (const paragraph of printedParagraphs(section)) {
      const heading = headings.get(paragraph.getAttribute('paraPrIDRef'));
      if (!heading) continue;
      const type = heading.getAttribute('type');
      const id = type === 'OUTLINE' && outline ? outline : heading.getAttribute('idRef');
      let prefix = '';
      if (type === 'BULLET') {
        const bullet = bullets.get(id);
        const checked = paragraph.getAttribute('checked') === '1';
        prefix = (checked && bullet?.getAttribute('checkedChar')) || bullet?.getAttribute('char');
      } else if ((type === 'NUMBER' || type === 'OUTLINE') && numbers.has(id)) {
        const key = type + id;
        if (!counters.has(key)) counters.set(key, []);
        if (!formats.has(id)) formats.set(id, numberFormats(numbers.get(id)));
        prefix = numberText(formats.get(id), Number(heading.getAttribute('level')), counters.get(key));
      }
      if (prefix) result.set(paragraph, readableSymbols(prefix.trimEnd()) + ' ');
    }
  }
  return result;
}

/** @param {Element} node @returns {string} */
export function composedText(node) {
  const raw = node.getAttribute('composeText') ?? '';
  // Some HWP fonts store the left and right halves of a circled number separately.
  const left = raw.codePointAt(0);
  const right = raw.codePointAt(2);
  if (raw.length === 4 && left >= 0xf0289 && left <= 0xf028d && right >= 0xf0292 && right <= 0xf029b) {
    const value = (left - 0xf0288) * 10 + right - 0xf0292;
    if (value <= 20) return String.fromCodePoint(0x2460 + value - 1);
    if (value <= 35) return String.fromCodePoint(0x3251 + value - 21);
    if (value <= 50) return String.fromCodePoint(0x32b1 + value - 36);
  }
  return readableSymbols(raw);
}

/** @param {Element} node @returns {string|undefined} */
export function controlText(node) {
  const name = node.localName;
  if (name === 'textart' || name === 'textArt') {
    return readableSymbols(node.getAttribute('text') ?? children(node, 'text')[0]?.textContent ?? '');
  }
  if (name !== 'comboBox') return undefined;
  const selected = node.getAttribute('selectedValue');
  const option = children(node, 'listItem').find(item => selected == null
    ? item.getAttribute('selected') === '1'
    : selected !== '' && item.getAttribute('value') === selected);
  return readableSymbols(option?.getAttribute('displayText') ?? selected ?? option?.getAttribute('value') ?? '');
}

/** @param {Element} node @returns {Element[]} */
export function drawTextLists(node) {
  const lists = [];
  function visit(parent) {
    for (let child = parent.firstChild; child; child = child.nextSibling) {
      if (child.nodeType !== 1) continue;
      if (parent.localName !== 'drawText') visit(child);
      else if (child.localName === 'subList') lists.push(child);
    }
  }
  visit(node);
  return lists;
}

function hasPrintedText(node) {
  if (['shapeComment', 'parameterset'].includes(node.localName)) return false;
  if (node.localName === 'compose') return Boolean(composedText(node));
  if (node.nodeType === 3 || node.nodeType === 4) return Boolean(node.data.trim());
  if (node.nodeType === 1 && controlText(node)?.trim()) return true;
  return Array.from(node.childNodes ?? []).some(hasPrintedText);
}

function coordinate(node, key, min) {
  const value = node?.getAttribute(key);
  if (value == null || !/^\d+$/.test(value) || Number(value) < min || !Number.isSafeInteger(Number(value))) {
    throw new DocError('bad-file', '표의 셀 주소와 크기를 확인하십시오.');
  }
  return Number(value);
}

function readTable(table, where, context) {
  const rows = coordinate(table, 'rowCnt', 1);
  const cols = coordinate(table, 'colCnt', 1);
  const cells = [];
  for (const row of children(table, 'tr')) {
    for (const cell of children(row, 'tc')) {
      const [addr] = children(cell, 'cellAddr');
      const [span] = children(cell, 'cellSpan');
      const r = coordinate(addr, 'rowAddr', 0);
      const c = coordinate(addr, 'colAddr', 0);
      const rs = span ? coordinate(span, 'rowSpan', 1) : 1;
      const cs = span ? coordinate(span, 'colSpan', 1) : 1;
      const content = children(cell, 'subList').flatMap(list => readList(list, where, context));
      cells.push({ r, c, rs, cs, content });
    }
  }
  return { kind: 'table', where, rows, cols, cells };
}

function objectContent(node, where, context) {
  const lists = children(node, 'subList');
  if (!lists.length) context.mark(node);
  return lists.flatMap(list => readList(list, where, context));
}

function tableBlocks(table, where, context) {
  const before = [];
  const after = [];
  for (const caption of children(table, 'caption')) {
    const target = ['BOTTOM', 'RIGHT'].includes(caption.getAttribute('side')) ? after : before;
    append(target, objectContent(caption, where, context));
  }
  return [...before, readTable(table, where, context), ...after];
}

function belowAnchor(table, lineHeight) {
  const [pos] = children(table, 'pos');
  if (pos?.getAttribute('treatAsChar') !== '0' || pos.getAttribute('vertRelTo') !== 'PARA' ||
      pos.getAttribute('vertAlign') !== 'TOP') return false;
  // Negative offsets can be serialized as unsigned 32-bit integers.
  const offset = Number(pos.getAttribute('vertOffset'));
  if (!(offset > 0 && offset <= 0x7fffffff)) return false;
  // With top/bottom wrapping a line that cannot fit above the table is printed below it.
  return table.getAttribute('textWrap') !== 'TOP_AND_BOTTOM' || offset >= lineHeight;
}

function* paragraphItems(parent) {
  for (const node of children(parent)) {
    if (node.localName === 'run' || node.localName === 'ctrl') yield* paragraphItems(node);
    else if (node.localName === 'switch') {
      const branch = children(node, 'default')[0] ?? children(node, 'case')[0];
      if (branch) yield* paragraphItems(branch);
    } else yield node;
  }
}

function printedOrder(p) {
  const items = [...paragraphItems(p)];
  if (!items.some(node => node.localName === 'tbl')) return items;
  // Only visible run text can anchor a floating table. Text in cells, captions
  // and source markers directly under the paragraph does not occupy this line.
  const last = items.findLastIndex(node => node.parentNode !== p &&
    (node.localName === 't' || node.localName === 'compose') && hasPrintedText(node));
  if (last < 1) return items;
  const [lines] = children(p, 'linesegarray');
  const first = lines && children(lines, 'lineseg')[0];
  const height = Number(first?.getAttribute('vertsize')) || 0;
  const inline = [];
  const below = [];
  for (const [i, node] of items.entries()) {
    // A later table already follows the anchor. Keep its cell addresses stable.
    if (i > last && node.localName === 'tbl') return inline.concat(below, items.slice(i));
    if (i < last && node.localName === 'tbl' && belowAnchor(node, height)) below.push(node);
    else inline.push(node);
  }
  return inline.concat(below);
}

function readText(node, mark) {
  let text = '';
  for (const child of node.childNodes) {
    if (child.nodeType === 3 || child.nodeType === 4) text += child.data;
    else if (controls.has(child.localName)) text += controls.get(child.localName);
    else if (child.localName === 'compose') text += composedText(child);
    else if (child.nodeType === 1) {
      const displayed = controlText(child);
      if (displayed === undefined) mark(child);
      else text += displayed;
    }
  }
  return readableSymbols(text);
}

function objectLocation(node, where, context) {
  if (!context.masterPage) return where;
  const [pos] = children(node, 'pos');
  if (!pos || pos.getAttribute('treatAsChar') === '1') return where;
  const align = pos.getAttribute('vertAlign');
  if (align === 'BOTTOM') return 'footer';
  if (align === 'TOP' && context.pageHeight && Number(pos.getAttribute('vertOffset')) > context.pageHeight / 2) {
    return 'footer';
  }
  return where;
}

function readParagraph(p, where, context) {
  const blocks = [];
  const { mark, prefixes } = context;
  let generated = prefixes.get(p);
  let text = generated ?? '';
  let pageNumbers = [];
  function flush() {
    if (text || pageNumbers.length) {
      const paragraph = { kind: 'p', where, text };
      if (generated) paragraph.generated = generated;
      if (pageNumbers.length) paragraph.pageNumbers = pageNumbers;
      blocks.push(paragraph);
    }
    generated = undefined;
    text = '';
    pageNumbers = [];
  }

  function visit(node) {
    const name = node.localName;
    const displayed = controlText(node);
    if (displayed !== undefined) text += displayed;
    else if (name === 't') text += readText(node, mark);
    else if (name === 'compose') text += composedText(node);
    else if (controls.has(name)) text += controls.get(name);
    else if (name === 'header' || name === 'footer') {
      flush();
      for (const list of children(node, 'subList')) append(blocks, readList(list, name, context));
    } else if (name === 'footNote' || name === 'endNote') {
      flush();
      for (const block of objectContent(node, where, context)) {
        blocks.push({ ...block, note: name });
      }
    } else if (context.masterPage && name === 'autoNum' && node.getAttribute('numType') === 'PAGE') {
      const [format] = children(node, 'autoNumFormat');
      // A page field has no fixed digits in the comparison text.
      text += format?.getAttribute('prefixChar') ?? '';
      pageNumbers.push({ offset: text.length, format: format?.getAttribute('type') || 'DIGIT' });
      text += format?.getAttribute('suffixChar') ?? '';
    } else if (name === 'tbl') {
      flush();
      append(blocks, tableBlocks(node, objectLocation(node, where, context), context));
    } else if (!['linesegarray', 'secPr', 'fieldBegin', 'fieldEnd', 'autoNum', 'pageNum'].includes(name)) {
      const lists = drawTextLists(node);
      if (!lists.length) return mark(node);
      flush();
      const location = objectLocation(node, where, context);
      for (const list of lists) append(blocks, readList(list, location, context));
    }
  }

  printedOrder(p).forEach(visit);
  flush();
  if (!blocks.length) blocks.push({ kind: 'p', where, text: '' });
  return blocks;
}

function readList(list, where, context) {
  const blocks = [];
  for (const child of children(list)) {
    if (child.localName !== 'p') {
      context.mark(child);
      continue;
    }
    // Empty caption lines reserve space only. They must not shift form addresses.
    if (list.parentNode?.localName === 'caption' && !context.prefixes.has(child) &&
        !children(child, 'run').some(run => hasPrintedText(run) || children(run, 'tbl').length)) continue;
    append(blocks, readParagraph(child, where, context));
  }
  return blocks;
}

// Only master pages referenced by a section are printed. Resolve references
// against package entries, never against paths outside Contents.
function masterPages(pkg, hpf) {
  const names = pkg.names().filter(name => /^Contents\/masterpage\d+\.xml$/i.test(name));
  const masters = new Map();
  if (!names.length) return masters;
  const files = new Map();
  for (const name of names) {
    const root = pkg.xml(name).documentElement;
    files.set(name, root);
    masters.set(root.getAttribute('id') || name.slice(9, -4), root);
  }
  for (const item of hpf?.getElementsByTagNameNS('*', 'item') ?? []) {
    const href = item.getAttribute('href');
    const root = files.get(href) ?? files.get('Contents/' + href);
    if (root) masters.set(item.getAttribute('id'), root);
  }
  return masters;
}

function readSection(root, context) {
  const body = readList(root, 'body', context);
  const header = [];
  const footer = [];
  const seen = new Set();
  let pageHeight;
  for (const ref of root.getElementsByTagNameNS('*', 'masterPage')) {
    const id = ref.getAttribute('idRef');
    const master = context.masters.get(id);
    if (!master) {
      context.unread('masterPage');
      continue;
    }
    if (seen.has(master)) continue;
    seen.add(master);
    context.usedMasters.add(master);
    pageHeight ??= Number(root.getElementsByTagNameNS('*', 'pagePr')[0]?.getAttribute('height'));
    if (!context.masterPrefixes.has(master)) {
      context.masterPrefixes.set(master, prefixesFor(context.definitions, [master]));
    }
    const local = {
      ...context, masterPage: id, pageHeight, prefixes: context.masterPrefixes.get(master),
    };
    for (const block of objectContent(master, 'header', local)) {
      const target = block.where === 'footer' ? footer : header;
      target.push({ ...block, masterPage: id });
    }
  }
  return header.concat(body, footer);
}

/** @param {Content} content @returns {SymbolWarning[]} */
function symbolWarnings(content) {
  const warnings = [];
  function scan(blocks, path) {
    for (const [i, block] of blocks.entries()) {
      const place = path + '[' + i + ']';
      if (block.kind === 'table') {
        for (const [j, cell] of block.cells.entries()) scan(cell.content, place + '.cells[' + j + '].content');
        continue;
      }
      if (!/\p{Co}/u.test(block.text)) continue;
      const codes = new Map();
      for (const match of block.text.matchAll(/\p{Co}/gu)) {
        const char = match[0];
        if (!codes.has(char)) {
          const what = '전용 문자 U+' + char.codePointAt(0).toString(16).toUpperCase();
          codes.set(char, { what, count: 0, where: block.where, path: place + '.text', offset: match.index });
        }
        codes.get(char).count++;
      }
      append(warnings, codes.values());
    }
  }
  scan(content, 'content');
  return warnings;
}

/**
 * @param {Uint8Array} bytes
 * @returns {Promise<{content:Content,unread:Array<{what:string,count:number}>,warnings?:SymbolWarning[],
 * properties:{summary:string,keywords:string[]},layout:{pages:object[],fonts:string[]}}>}
 */
export async function readHwpxContent(bytes) {
  const pkg = await openHwpx(bytes);
  const counts = new Map();
  function recordUnread(name) {
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  function mark(node) {
    if (hasPrintedText(node)) recordUnread(node.localName);
  }
  const optional = name => pkg.names().includes(name) ? pkg.xml(name).documentElement : null;
  const hpf = optional('Contents/content.hpf');
  const header = optional('Contents/header.xml');
  const roots = sections(pkg, hpf).map(name => pkg.xml(name).documentElement);
  const definitions = prefixDefinitions(header);
  const context = {
    mark, unread: recordUnread, definitions, prefixes: prefixesFor(definitions, roots), masterPrefixes: new WeakMap(),
    masters: masterPages(pkg, hpf), usedMasters: new Set(),
  };
  const content = roots.flatMap(root => readSection(root, context));
  const unread = Array.from(counts, ([what, count]) => ({ what, count }));
  const pages = roots.map(root => root.getElementsByTagNameNS('*', 'pagePr')[0]).filter(Boolean).map(pageSize);
  const layout = { pages, fonts: usedFonts(header, [...roots, ...context.usedMasters]) };
  const reading = { content, unread, properties: properties(hpf), layout };
  const warnings = symbolWarnings(content);
  if (warnings.length) reading.warnings = warnings;
  return reading;
}
