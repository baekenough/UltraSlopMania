import { DocError } from '../core/types.mjs';
import { readZip } from '../adapters/zip.mjs';
import { parseXml } from '../adapters/xml.mjs';

/** @typedef {'body'|'header'|'footer'} Location */
/** @typedef {{r:number,c:number,rs:number,cs:number,content:Content}} Cell */
/** @typedef {Array<({kind:'p',where:Location,text:string,pageNumbers?:Array<{offset:number,format:string}>} |
 * {kind:'table',where:Location,rows:number,cols:number,cells:Cell[],projection?:number[]}) &
 * {note?:'footNote'|'endNote',masterPage?:string}>} Content */

const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const strictWord = 'http://purl.oclc.org/ooxml/wordprocessingml/main';
const decoder = new TextDecoder('utf-8', { fatal: true });

function value(element, name = 'val') {
  return element?.getAttributeNS(word, name) || element?.getAttributeNS(strictWord, name)
    || element?.getAttribute('w:' + name) || '';
}

function append(target, items) {
  for (const item of items) target.push(item);
}

function elements(node, name) {
  return Array.from(node?.childNodes ?? []).filter(item =>
    item.nodeType === 1 && (!name || item.localName === name));
}

const childIndex = new WeakMap();
function child(node, name) {
  if (!node) return;
  let index = childIndex.get(node);
  if (!index) {
    index = new Map();
    for (let item = node.firstChild; item; item = item.nextSibling) {
      if (item.nodeType === 1 && !index.has(item.localName)) index.set(item.localName, item);
    }
    childIndex.set(node, index);
  }
  return index.get(name);
}

function integer(element, fallback) {
  const number = Number(value(element));
  return Number.isSafeInteger(number) && number > 0 ? number : fallback;
}

function pageInstruction(instruction) {
  return /^\s*(?:PAGE|NUMPAGES|SECTIONPAGES)\b/i.test(instruction);
}

// Field markers are siblings, so XML nesting limits do not bound this
// stack. A result is visible only after all enclosing instructions end.
function fieldStack() {
  const stack = [];
  let skipped = 0;
  return {
    get hidden() { return skipped > 0; },
    add(text) {
      const field = stack.at(-1);
      if (field && !field.separated) field.instruction += text;
    },
    transition(element, pageMarker) {
      const type = value(element, 'fldCharType');
      const field = stack.at(-1);
      if (type === 'begin') {
        stack.push({ instruction: '', separated: false, skip: true });
        skipped++;
      } else if (type === 'separate' && field && !field.separated) {
        field.separated = true;
        field.skip = Boolean(pageMarker && pageInstruction(field.instruction));
        if (!field.skip) skipped--;
      } else if (type === 'end' && field) {
        stack.pop();
        if (field.skip) skipped--;
        pageMarker?.(field.instruction);
      }
    },
  };
}

function hiddenRun(run) {
  const properties = child(run, 'rPr');
  return elements(properties).some(item =>
    ['vanish', 'specVanish'].includes(item.localName) && !['0', 'false', 'off'].includes(value(item)));
}

function readParagraph(paragraph, where, unread, notes, grids) {
  const blocks = [];
  let text = '';
  let numbers = [];
  const fields = fieldStack();
  function flush() {
    if (text || numbers.length) {
      const block = { kind: 'p', where, text };
      if (numbers.length) block.pageNumbers = numbers;
      blocks.push(block);
    }
    text = '';
    numbers = [];
  }
  function pageMarker(instruction) {
    if (where === 'body' || !/^\s*PAGE\b/i.test(instruction)) return;
    const forms = { roman: 'ROMAN_SMALL', ROMAN: 'ROMAN_CAPITAL', ALPHABETIC: 'LATIN_CAPITAL', alphabetic: 'LATIN_SMALL' };
    const code = /\\\*\s+(\w+)/.exec(instruction)?.[1];
    numbers.push({ offset: text.length, format: forms[code] || 'DIGIT' });
  }
  function reference(part, kind) {
    const key = kind + ':' + value(part, 'id');
    const note = notes?.get(key);
    if (!note) return unread(kind === 'footNote' ? '각주' : '미주');
    notes.delete(key);
    flush();
    // A note cannot contain another reference. Do not pass the index down.
    for (const block of readBlocks(note, where, unread, grids)) {
      blocks.push({ ...block, note: kind });
    }
  }
  function visit(node) {
    for (const part of elements(node)) {
      switch (part.localName) {
        case 'r':
          if (hiddenRun(part)) {
            if (part.textContent.trim()) unread('숨긴 글자');
          } else visit(part);
          break;
        case 'pPr': case 'rPr': case 'del': case 'moveFrom':
          break;
        case 'fldSimple':
          if (!pageInstruction(value(part, 'instr'))) visit(part);
          else pageMarker(value(part, 'instr'));
          break;
        case 'fldChar':
          fields.transition(part, pageMarker);
          break;
        case 'instrText':
          fields.add(part.textContent);
          break;
        case 't':
          if (part.namespaceURI !== word && part.namespaceURI !== strictWord) {
            if (part.textContent.trim()) unread('그리기 개체의 글자');
          } else if (!fields.hidden) {
            text += part.textContent;
          }
          break;
        case 'tab': case 'ptab': text += '\t'; break;
        case 'br': case 'cr': text += '\n'; break;
        case 'noBreakHyphen': text += '\u2011'; break;
        case 'softHyphen': text += '\u00ad'; break;
        case 'footnoteReference': reference(part, 'footNote'); break;
        case 'endnoteReference': reference(part, 'endNote'); break;
        case 'txbxContent': unread('글상자'); break;
        case 'sym': unread('기호'); break;
        case 'object': unread('삽입 개체'); break;
        case 'AlternateContent':
          visit(child(part, 'Choice') || child(part, 'Fallback'));
          break;
        default: visit(part);
      }
    }
  }
  visit(paragraph);
  flush();
  if (!blocks.length) blocks.push({ kind: 'p', where, text: '' });
  return blocks;
}

// A vertical continuation occupies columns but does not start another logical cell.
function readTable(table, where, unread, grids, notes) {
  const rows = elements(table, 'tr');
  let cols = elements(child(table, 'tblGrid'), 'gridCol').length;
  /** @type {Cell[]} */
  const cells = [];
  let above = new Map();
  for (const [r, row] of rows.entries()) {
    const properties = child(row, 'trPr');
    let c = integer(child(properties, 'gridBefore'), 0);
    const continuing = new Map();
    for (const tc of elements(row, 'tc')) {
      const tcPr = child(tc, 'tcPr');
      const cs = integer(child(tcPr, 'gridSpan'), 1);
      const merge = child(tcPr, 'vMerge');
      const content = readBlocks(tc, where, unread, grids, notes);
      const origin = above.get(c);
      if (merge && value(merge) !== 'restart' && origin && origin.cs === cs) {
        origin.rs++;
        continuing.set(c, origin);
        if (content.some(block => block.kind === 'table' || block.text.trim())) {
          unread('병합을 이어 가는 셀의 글자');
          append(origin.content, content);
        }
      } else {
        if (merge && value(merge) !== 'restart') unread('연결되지 않은 병합 셀');
        const cell = { r, c, rs: 1, cs, content };
        cells.push(cell);
        if (merge) continuing.set(c, cell);
      }
      c += cs;
    }
    cols = Math.max(cols, c + integer(child(properties, 'gridAfter'), 0));
    above = continuing;
  }
  const block = { kind: 'table', where, rows: rows.length, cols, cells };
  const projection = grids.get(table);
  if (projection) block.projection = projection;
  if (cols > 63) unread('Word의 63열 제한을 넘은 표');
  return block;
}

/** @returns {Content} */
function readBlocks(root, where, unread, grids, notes, margins) {
  const blocks = [];
  let section = 0;
  if (margins) append(blocks, margins[0].header);
  for (const element of elements(root)) {
    switch (element.localName) {
      case 'p':
        append(blocks, readParagraph(element, where, unread, notes, grids));
        if (margins && child(child(element, 'pPr'), 'sectPr') && section + 1 < margins.length) {
          append(blocks, margins[section].footer);
          append(blocks, margins[++section].header);
        }
        break;
      case 'tbl':
        blocks.push(readTable(element, where, unread, grids, notes));
        break;
      case 'sdt': case 'sdtContent': case 'customXml': case 'ins': case 'moveTo':
        append(blocks, readBlocks(element, where, unread, grids, notes));
        break;
      case 'AlternateContent':
        append(blocks, readBlocks(child(element, 'Choice') || child(element, 'Fallback'), where, unread, grids, notes));
        break;
      case 'altChunk':
        unread('외부 문서');
        break;
      case 'del': case 'moveFrom': case 'sectPr': case 'tcPr': case 'sdtPr':
        break;
      default:
        if (element.getElementsByTagNameNS('*', 't').length) unread('지원하지 않는 본문 개체');
    }
  }
  if (margins) append(blocks, margins[section].footer);
  return blocks;
}

function relationships(root) {
  const paths = new Map();
  for (const rel of elements(root, 'Relationship')) {
    if (rel.getAttribute('TargetMode') === 'External') continue;
    const target = rel.getAttribute('Target') || '';
    if (target.includes('..') || target.includes(':')) continue;
    const path = target.startsWith('/') ? target.slice(1) : 'word/' + target.replace(/^\.\//, '');
    paths.set(rel.getAttribute('Id'), path);
  }
  return paths;
}

function referenceId(ref) {
  return Array.from(ref.attributes).find(attribute => attribute.localName === 'id')?.value;
}

function coreProperties(root) {
  const summary = child(root, 'description')?.textContent ?? '';
  const keywords = (child(root, 'keywords')?.textContent ?? '')
    .split(',').map(keyword => keyword.trim()).filter(Boolean);
  return { summary, keywords };
}

// Inspect Word XML independently of the HWPX style reader and the writer.
const highlightColors = {
  black: '000000', blue: '0000FF', cyan: '00FFFF', green: '00FF00',
  magenta: 'FF00FF', red: 'FF0000', yellow: 'FFFF00', white: 'FFFFFF',
  darkBlue: '000080', darkCyan: '008080', darkGreen: '008000', darkMagenta: '800080',
  darkRed: '800000', darkYellow: '808000', darkGray: '808080', lightGray: 'C0C0C0',
};

function rgb(value) {
  if (/^[0-9a-f]{6}$/i.test(value)) return value.toUpperCase();
}

function automatic(bg) {
  const [r, g, b] = bg.match(/../g).map(hex => parseInt(hex, 16));
  return r * 299 + g * 587 + b * 114 < 128000 ? 'FFFFFF' : '000000';
}

function paint(props) {
  const shading = child(props, 'shd');
  const pattern = value(shading);
  if (!shading || pattern === 'nil') return;
  const fill = rgb(value(shading, 'fill'));
  const coverage = pattern === 'solid' ? 100 : Number(/^pct(\d+)$/.exec(pattern)?.[1]);
  if (!coverage || coverage > 100) return fill;
  const color = rgb(value(shading, 'color'));
  function mix(bg) {
    const fg = color || automatic(bg);
    return fg.replace(/../g, (channel, i) => {
      const back = parseInt(bg.slice(i, i + 2), 16);
      const mixed = (coverage * parseInt(channel, 16) + (100 - coverage) * back) / 100;
      return Math.round(mixed).toString(16).padStart(2, '0').toUpperCase();
    });
  }
  return fill ? mix(fill) : mix;
}

function ground(props, base) {
  const layer = paint(props);
  return typeof layer === 'function' ? layer(base) : layer;
}

function overrides(props) {
  const changes = {};
  if (!props) return changes;
  const color = value(child(props, 'color'));
  const highlight = value(child(props, 'highlight'));
  if (color === 'auto' || rgb(color)) changes.fg = color === 'auto' ? color : rgb(color);
  if (highlight) changes.highlight = Object.hasOwn(highlightColors, highlight) ? highlightColors[highlight] : undefined;
  for (const [name, key] of [['vanish', 'hidden'], ['specVanish', 'special'], ['webHidden', 'web']]) {
    const property = child(props, name);
    if (property) changes[key] = !['off', 'false', '0'].includes(value(property));
  }
  for (const [name, key] of [['sz', 'size'], ['w', 'scale'], ['spacing', 'spacing'], ['position', 'position']]) {
    const raw = value(child(props, name));
    if (raw && Number.isFinite(+raw)) changes[key] = +raw;
  }
  return changes;
}

function runFormat(props, base) {
  if (!props) return base;
  return { ...base, ...overrides(props), bg: ground(props, base.bg) || base.bg };
}

function paper(section) {
  const size = child(section, 'pgSz');
  const margin = child(section, 'pgMar');
  return {
    width: +value(size, 'w') || 12240, height: +value(size, 'h') || 15840,
    left: +value(margin, 'left'), right: +value(margin, 'right'),
    top: +value(margin, 'top'), bottom: +value(margin, 'bottom'),
  };
}

function paragraphFormat(props, format, page) {
  if (!props) return format;
  const frame = child(props, 'framePr');
  const indent = child(props, 'ind');
  const left = Number(value(indent, 'start') || value(indent, 'left'));
  const first = left + Number(value(indent, 'firstLine')) - Number(value(indent, 'hanging'));
  const x = +value(frame, 'x');
  const y = +value(frame, 'y');
  const width = +value(frame, 'w');
  const height = +value(frame, 'h');
  const spacing = child(props, 'spacing');
  const line = value(spacing, 'lineRule') === 'exact' ? +value(spacing, 'line') : undefined;
  let problem = format.problem;
  if (Math.min(first, left) >= page.width || Math.max(first, left) <= -page.width) {
    problem = '들여쓰기로 용지를 벗어난 글자';
  }
  if ((value(frame, 'hAnchor') === 'page' && (x >= page.width || (width && x + width <= 0)))
    || (value(frame, 'vAnchor') === 'page' && (y >= page.height || (height && y + height <= 0)))) {
    problem = '용지 밖의 글상자';
  }
  if (line <= 20) problem = '1포인트 이하의 고정 줄 높이';
  return { ...format, bg: ground(props, format.bg) || format.bg, line, problem };
}

function printProblem(format) {
  if (format.problem) return format.problem;
  if (format.web) return '웹 보기에서 숨긴 글자';
  if (format.scale <= 1) return '폭이 1퍼센트 이하인 글자';
  if (format.spacing <= -format.size * 10 * format.scale / 100) return '글자가 겹치는 자간';
  if (format.line && Math.abs(format.position) * 10 > format.line + format.size * 10) {
    return '고정 줄 높이를 벗어난 글자 위치';
  }
}

// A front-layer, unwrapped picture can obscure text even if all w:t nodes
// survive. Exclude drawings entirely outside the text area when measurable.
function overlay(drawing, page) {
  const anchor = child(drawing, 'anchor');
  if (!anchor || ['1', 'true'].includes(anchor.getAttribute('behindDoc')) || !child(anchor, 'wrapNone')) return false;
  if (!anchor.getElementsByTagNameNS('*', 'blip').length) return false;
  const extent = child(anchor, 'extent');
  function overlaps(axis, dimension, limit, start, end) {
    const placement = child(anchor, 'position' + axis);
    const size = Number(extent?.getAttribute(dimension)) / 635;
    if (!(size > 0)) return false;
    const offset = child(placement, 'posOffset');
    if (!offset) return true;
    const origin = placement.getAttribute('relativeFrom');
    const position = Number(offset.textContent) / 635;
    if (origin === 'page') return position < limit - end && position + size > start;
    return position < limit && position + size > -limit;
  }
  return overlaps('H', 'cx', page.width, page.left, page.right)
    && overlaps('V', 'cy', page.height, page.top, page.bottom);
}

function wordStyles(styles) {
  const definitions = new Map();
  let standard;
  for (const style of styles?.getElementsByTagNameNS('*', 'style') ?? []) {
    const id = value(style, 'styleId');
    definitions.set(id, style);
    if (value(style, 'type') === 'paragraph' && value(style, 'default') === '1') standard = id;
  }
  // Compile each basedOn link once. The inherited values are overrides,
  // not a resolved run: one style may appear on different cell backgrounds.
  const compiled = new Map();
  function resolve(id) {
    const seen = new Set();
    const chain = [];
    let key = id;
    while (key && !compiled.has(key) && definitions.has(key)) {
      if (seen.has(key)) throw new DocError('bad-file', 'DOCX 스타일이 서로를 순환 참조합니다.');
      seen.add(key);
      chain.push(key);
      key = value(child(definitions.get(key), 'basedOn'));
    }
    let parent = compiled.get(key);
    while (chain.length) {
      key = chain.pop();
      const style = definitions.get(key);
      const props = child(style, 'rPr');
      const changes = { ...parent?.changes, ...overrides(props) };
      let layers = parent?.layers ?? [];
      for (const layer of [paint(child(style, 'pPr')), paint(props)]) {
        if (!layer) continue;
        if (typeof layer === 'string') {
          changes.bg = layer;
          layers = [];
        } else if (changes.bg) {
          changes.bg = layer(changes.bg);
        } else {
          // Only patterns with no fixed background need the caller's colour.
          if (layers.length >= 64) throw new DocError('too-large', 'DOCX 스타일의 배경 무늬가 64겹을 넘습니다.');
          layers = [...layers, layer];
        }
      }
      parent = { changes, layers };
      compiled.set(key, parent);
    }
    return parent;
  }
  return function apply(id, base, paragraph = false) {
    const key = id || (paragraph && standard);
    if (!key) return base;
    const style = compiled.get(key) ?? resolve(key);
    if (!style) return base;
    const result = { ...base, ...style.changes };
    for (const mix of style.layers) result.bg = mix(result.bg);
    return result;
  };
}

/** @param {Element} document @param {Element|null} styles @param {Record<string,number[]>} [projections] */
function wordAppearance(document, styles, projections) {
  const grids = new WeakMap();
  const tableCounts = {};
  const apply = wordStyles(styles);
  const page = rgb(value(child(document, 'background'), 'color')) || 'FFFFFF';
  const defaults = child(child(child(styles, 'docDefaults'), 'rPrDefault'), 'rPr');
  const ink = {};
  const issues = [];
  const sections = Array.from(document.getElementsByTagNameNS('*', 'sectPr'), paper);
  const offsets = {};
  let paragraphs = 0;

  function scan(root, story) {
    let offset = offsets[story] || 0;
    const base = runFormat(defaults, {
      fg: 'auto', bg: page, hidden: false, size: 22, scale: 100, position: 0, spacing: 0,
    });
    let section = 0;
    let bounds = sections[section] ?? paper(null);
    let obscures = false;
    const fields = fieldStack();

    function visit(node, format) {
      const name = node.localName;
      const start = offset;
      switch (name) {
        case 'pPr': case 'rPr': case 'tcPr': case 'tblPr': case 'del': case 'moveFrom':
        case 'instrText': case 'sectPr': case 'txbxContent': return;
        case 'drawing':
          if (overlay(node, bounds)) obscures = true;
          return;
        case 'tr': {
          const height = child(child(node, 'trPr'), 'trHeight');
          if (value(height, 'hRule') === 'exact' && +value(height) <= 20) {
            format = { ...format, problem: '1포인트 이하의 고정 행 높이' };
          }
          break;
        }
        case 'fldSimple':
          if (/^\s*(PAGE|NUMPAGES|SECTIONPAGES)\b/i.test(value(node, 'instr'))) return;
          break;
        case 'fldChar':
          fields.transition(node);
          return;
        case 'AlternateContent': {
          const branch = child(node, 'Choice') || child(node, 'Fallback');
          if (branch) visit(branch, format);
          return;
        }
        case 'tc': case 'tbl': {
          if (name === 'tbl' && projections) {
            const index = tableCounts[story] ?? 0;
            tableCounts[story] = index + 1;
            const projection = projections[story + '.' + index];
            if (projection) grids.set(node, projection);
          }
          const fill = ground(child(node, name + 'Pr'), format.bg);
          if (fill) format = { ...format, bg: fill };
          break;
        }
        case 'p': {
          const props = child(node, 'pPr');
          format = apply(value(child(props, 'pStyle')), format, true);
          format = paragraphFormat(props, format, bounds);
          break;
        }
        case 'r': {
          const props = child(node, 'rPr');
          format = runFormat(props, apply(value(child(props, 'rStyle')), format));
          break;
        }
        case 't': {
          if (fields.hidden) return;
          const length = node.textContent.replace(/\s/gu, '').length;
          if (!length) return;
          const bg = format.highlight || format.bg;
          const fg = format.fg === 'auto' ? automatic(bg) : format.fg;
          const hidden = format.hidden || format.special;
          const problem = printProblem(format);
          if (problem) issues.push({ story, offset, what: problem });
          if (format.size <= 2) {
            issues.push({ story, offset, length, what: '1포인트 이하인 글자', tiny: true });
          }
          if (fg !== '000000' || bg !== 'FFFFFF' || hidden) {
            (ink[story] ??= []).push([offset, offset + length, fg, bg, hidden]);
          }
          offset += length;
          return;
        }
      }
      for (let child = node.firstChild; child; child = child.nextSibling) {
        if (child.nodeType === 1) visit(child, format);
      }
      if (story === 'body' && name === 'p') {
        if (offset > start) paragraphs++;
        if (child(child(node, 'pPr'), 'sectPr')) bounds = sections[++section] ?? bounds;
      }
    }

    visit(root, base);
    if (obscures && (offset || paragraphs)) issues.push({ story, offset: 0, what: '글자를 가릴 수 있는 앞쪽 그림' });
    offsets[story] = offset;
  }

  scan(child(document, 'body'), 'body');
  return { scan, grids, result: { ink, paragraphs, issues } };
}

/** @param {string} value */
function sourceLayout(value) {
  const source = JSON.parse(value);
  if (!source.ink || typeof source.ink !== 'object') throw new Error('색 정보가 없습니다.');
  if (source.paragraphs != null && !Number.isSafeInteger(source.paragraphs)) throw new Error('잘못된 문단 수입니다.');
  for (const ranges of Object.values(source.ink)) {
    if (!Array.isArray(ranges)) throw new Error('잘못된 색 정보입니다.');
    let previous = 0;
    for (const [start, end, fg, bg] of ranges) {
      if (![start, end].every(Number.isSafeInteger) || start < previous || end <= start || !rgb(fg) || !rgb(bg)) {
        throw new Error('잘못된 색 범위입니다.');
      }
      previous = end;
    }
  }
  for (const spans of Object.values(source.small ?? {})) {
    if (!Array.isArray(spans)) throw new Error('잘못된 글자 크기 범위입니다.');
    let previous = 0;
    for (const [a, b] of spans) {
      if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || a < previous || b <= a) {
        throw new Error('잘못된 글자 크기 범위입니다.');
      }
      previous = b;
    }
  }
  for (const map of Object.values(source.grids ?? {})) {
    if (!Array.isArray(map) || map.length <= 64 || map[0] !== 0 || map.at(-1) !== 63
      || map.some((n, i) => i && n !== map[i - 1] && n !== map[i - 1] + 1)) {
      throw new Error('잘못된 열 경계입니다.');
    }
  }
  return source;
}

async function readReference(entries, xml, unread) {
  const path = 'customXml/item1.xml';
  const rels = 'word/_rels/document.xml.rels';
  if (!entries.has(rels)) return;
  const relationship = elements(await xml(rels), 'Relationship').find(rel =>
    rel.getAttribute('Id') === 'rIdSourceLayout' && rel.getAttribute('Type')?.endsWith('/customXml'));
  if (!relationship) return;
  if (relationship.getAttribute('Target') === '../' + path && entries.has(path)) {
    const root = await xml(path);
    if (root.namespaceURI === 'urn:ultra-ai-doc-maker:hwpx:1' && root.localName === 'layout') {
      try {
        return sourceLayout(root.textContent);
      } catch {
        unread('원본 색과 문단 정보');
        return;
      }
    }
  }
  unread('원본 배치 정보');
}

// Shared ancestors include the run containing all blips in a drawing.
function visiblePicture(node, visible) {
  if (!node) return true;
  if (visible.has(node)) return visible.get(node);
  const ok = visiblePicture(node.parentNode, visible)
    && node.localName !== 'del' && node.localName !== 'moveFrom'
    && !(node.localName === 'r' && hiddenRun(node))
    && !(node.localName === 'Fallback' && child(node.parentNode, 'Choice'));
  visible.set(node, ok);
  return ok;
}

async function pictureCount(root, file, entries, xml, unread) {
  const images = Array.from(root.getElementsByTagNameNS('*', 'blip'));
  const visible = new WeakMap();
  const start = file.lastIndexOf('/') + 1;
  if (start === file.length) throw new DocError('bad-file', 'DOCX의 그림 관계 파일 경로가 잘못되었습니다.');
  const relPath = file.slice(0, start) + '_rels/' + file.slice(start) + '.rels';
  const rels = entries.has(relPath) ? await xml(relPath) : null;
  const paths = relationships(rels);
  const linked = new Set();
  let count = 0;
  for (const image of images) {
    const ref = Array.from(image.attributes).find(item => item.localName === 'embed');
    const path = paths.get(ref?.value);
    linked.add(ref?.value);
    if (!visiblePicture(image.parentNode, visible)) continue;
    if (!path || !entries.get(path)?.length) unread('연결이 끊긴 그림');
    else count++;
  }
  for (const rel of elements(rels, 'Relationship')) {
    if (rel.getAttribute('Type')?.endsWith('/image') && !linked.has(rel.getAttribute('Id'))) {
      unread('본문에서 빠진 그림');
    }
  }
  return count;
}

async function indexNotes(entries, xml, unread, rels, paths, appearance) {
  const notes = new Map();
  const scanned = new Set();
  let pictures = 0;
  for (const rel of elements(rels, 'Relationship')) {
    const type = rel.getAttribute('Type')?.split('/').at(-1);
    if (type !== 'footnotes' && type !== 'endnotes') continue;
    const path = paths.get(rel.getAttribute('Id'));
    if (!path || !entries.has(path) || scanned.has(path)) continue;
    const root = await xml(path);
    if (root.localName !== type) continue;
    scanned.add(path);
    const kind = type === 'footnotes' ? 'footNote' : 'endNote';
    const tag = kind.toLowerCase();
    for (const note of elements(root, tag)) {
      if (!['', 'normal'].includes(value(note, 'type'))) continue;
      const id = value(note, 'id');
      const key = kind + ':' + id;
      if (!id || notes.has(key)) unread('잘못된 주석 번호');
      if (!note.getElementsByTagNameNS('*', tag + 'Ref').length) unread('빠진 주석 표시');
      notes.set(key, note);
      appearance.scan(note, kind);
    }
    if (root.getElementsByTagNameNS('*', 'blip').length) {
      pictures += await pictureCount(root, path, entries, xml, unread);
    }
  }
  return { notes, pictures };
}

async function readParts(body, entries, xml, unread, appearance, masters) {
  const relPath = 'word/_rels/document.xml.rels';
  const rels = entries.has(relPath) ? await xml(relPath) : null;
  const paths = relationships(rels);
  const sections = Array.from(body.getElementsByTagNameNS('*', 'sectPr'));
  const margins = sections.map(() => ({ header: [], footer: [] }));
  const parts = [];
  let { notes, pictures } = await indexNotes(entries, xml, unread, rels, paths, appearance);
  const seen = new Set();
  for (const [index, section] of sections.entries()) {
    const titlePage = child(section, 'titlePg');
    const firstPage = titlePage && !['0', 'false', 'off'].includes(value(titlePage));
    for (const where of ['header', 'footer']) {
      const references = elements(section, where + 'Reference');
      let standard;
      for (const ref of references) {
        const variant = value(ref, 'type');
        if (variant === 'first' && !firstPage) continue;
        const path = paths.get(referenceId(ref));
        if (!path || !entries.has(path)) {
          unread(where === 'header' ? '머리말' : '꼬리말');
          continue;
        }
        if (seen.has(path)) continue;
        seen.add(path);
        const root = await xml(path);
        appearance.scan(root, where + '.' + (variant || 'default'));
        const blocks = readBlocks(root, where, unread, appearance.grids);
        const ids = masters?.[index + '.' + where + '.' + (variant || 'default')];
        for (const [i, block] of blocks.entries()) {
          if (typeof ids?.[i] === 'string') block.masterPage = ids[i];
        }
        const count = await pictureCount(root, path, entries, xml, unread);
        if (firstPage && variant !== 'even') {
          // Suppressing PAGE can create a first-page copy of the default part.
          const printed = blocks.filter(block => block.kind !== 'p' || block.text.trim());
          const key = JSON.stringify([printed, count], (key, value) => key === 'pageNumbers' ? undefined : value);
          if (standard && standard.variant !== variant && standard.key === key) continue;
          standard = { variant, key };
        }
        pictures += count;
        for (const block of blocks) {
          if (block.masterPage) margins[index][where].push(block);
          else parts.push(block);
        }
      }
    }
  }
  // Minimal standalone files can omit the relationship part.
  if (!entries.has(relPath) && !seen.size) {
    for (const path of [...entries.keys()].sort()) {
      const match = /^word\/(header|footer)\d*\.xml$/.exec(path);
      if (match) {
        const root = await xml(path);
        appearance.scan(root, match[1] + '.default');
        pictures += await pictureCount(root, path, entries, xml, unread);
        append(parts, readBlocks(root, match[1], unread, appearance.grids));
      }
    }
  }
  return { parts, pictures, notes, margins: sections.length ? margins : undefined };
}

function characterWarnings(blocks, prefix = 'content', warnings = []) {
  for (const [i, block] of blocks.entries()) {
    const path = prefix + '[' + i + ']';
    if (block.kind === 'table') {
      for (const [j, cell] of block.cells.entries()) {
        characterWarnings(cell.content, path + '.cells[' + j + '].content', warnings);
      }
    } else {
      const positions = new Map();
      for (const match of block.text.matchAll(/\p{Co}/gu)) {
        const code = match[0].codePointAt(0);
        if (!positions.has(code)) {
          const what = '전용 문자 U+' + code.toString(16).toUpperCase();
          positions.set(code, { what, where: block.where, path: path + '.text', offset: match.index, count: 0 });
        }
        positions.get(code).count++;
      }
      for (const entry of positions.values()) warnings.push(entry);
    }
  }
  return warnings;
}

/**
 * @param {Uint8Array} bytes
 * @returns {Promise<{content:Content, unread:Array<{what:string,count:number}>,
 * properties:{summary:string, keywords:string[]}, pictures:number, warnings?:object[],
 * appearance:object, originalAppearance?:object}>}
 */
export async function readDocxContent(bytes) {
  const entries = await readZip(bytes);
  let size = 0;
  let marks = 0;
  const cache = new Map();
  async function xml(name) {
    if (cache.has(name)) return cache.get(name);
    try {
      const data = entries.get(name);
      size += data.length;
      if (size > 64_000_000) throw new DocError('too-large', '읽을 DOCX의 XML이 64MB를 넘습니다.');
      for (let i = data.indexOf(60); i >= 0; i = data.indexOf(60, i + 1)) {
        if (++marks > 400_000) {
          throw new DocError('too-large', '읽을 DOCX의 XML에서 여는 꺾쇠가 400,000개를 넘습니다.');
        }
      }
      const root = (await parseXml(decoder.decode(data))).documentElement;
      cache.set(name, root);
      return root;
    } catch (error) {
      if (error instanceof DocError) throw error;
      throw new DocError('bad-file', 'DOCX의 XML을 읽을 수 없습니다.');
    }
  }
  if (!entries.has('word/document.xml')) {
    throw new DocError('bad-file', 'DOCX 본문이 없습니다.');
  }
  const document = await xml('word/document.xml');
  const body = child(document, 'body');
  if (document.localName !== 'document' || !body) {
    throw new DocError('bad-file', 'DOCX 본문을 읽을 수 없습니다.');
  }
  const counts = new Map();
  function unread(what) {
    counts.set(what, (counts.get(what) || 0) + 1);
  }
  const styles = entries.has('word/styles.xml') ? await xml('word/styles.xml') : null;
  const originalAppearance = await readReference(entries, xml, unread);
  const appearance = wordAppearance(document, styles, originalAppearance?.grids);
  const peripherals = await readParts(body, entries, xml, unread, appearance, originalAppearance?.masters);
  const content = readBlocks(body, 'body', unread, appearance.grids, peripherals.notes, peripherals.margins);
  for (const key of peripherals.notes.keys()) {
    unread(key.startsWith('footNote:') ? '연결되지 않은 각주' : '연결되지 않은 미주');
  }
  append(content, peripherals.parts);
  const core = 'docProps/core.xml';
  const properties = coreProperties(entries.has(core) ? await xml(core) : null);
  const pictures = peripherals.pictures + await pictureCount(body, 'word/document.xml', entries, xml, unread);
  if (originalAppearance && originalAppearance.pictures !== pictures) unread('원본과 다른 그림 수');
  const unreadItems = Array.from(counts, ([what, count]) => ({ what, count }));
  const reading = { content, properties, pictures, unread: unreadItems, appearance: appearance.result, originalAppearance };
  const warnings = characterWarnings(content);
  if (warnings.length) reading.warnings = warnings;
  return reading;
}
