import { readFileSync } from 'node:fs';
import { INSTITUTION_KINDS } from '../core/constants.mjs';
import { DocError } from '../core/types.mjs';
import { replacement } from '../fonts/table.mjs';
import { institutionKey } from '../rules/institutions.mjs';

/** @typedef {import('../core/types.mjs').DocModel} DocModel */
/** @typedef {{font:string, size:number, long?:number, bold?:boolean, color?:string}} Look
 *  Sizes in points, `long` for a title that does not fit on one line. */
/** @typedef {{rules:string[], type:string, spacing:number, title:Look, heading:Look, body:Look, note:Look}} Profile */

// The first profile that applies wins: the form of an institution comes before
// the general recommendation for press releases. A rule that gives no font for
// notes treats them as body text. R079 allows 20 to 22 points for the title and
// names no code for its blue.
/** @type {Profile[]} */
const profiles = [
  {
    rules: ['R081'], type: 'press', spacing: 160,
    title: { font: '함초롬돋움', size: 26, bold: true },
    heading: { font: '함초롬바탕', size: 14 },
    body: { font: '바탕', size: 14 },
    note: { font: '바탕', size: 14 },
  },
  {
    rules: ['R083', 'R084'], type: 'press', spacing: 180,
    title: { font: 'HY헤드라인M', size: 20, bold: true },
    heading: { font: 'HY헤드라인M', size: 15 },
    body: { font: '휴먼명조', size: 14 },
    note: { font: '돋움', size: 12 },
  },
  {
    rules: ['R079'], type: 'report', spacing: 170,
    title: { font: 'HY헤드라인M', size: 22, long: 20 },
    heading: { font: 'HY헤드라인M', size: 17, color: '#0000FF' },
    body: { font: '휴먼명조', size: 15 },
    note: { font: '휴먼명조', size: 15 },
  },
];

let rules;
function rule(id) {
  rules ??= new Map(JSON.parse(readFileSync(new URL('../../data/rules.json', import.meta.url), 'utf8'))
    .map(item => [item.id, item]));
  return rules.get(id);
}

function covers({ scope, institutions, params }, { name, kind }) {
  const named = list => list.some(item => institutionKey(item) === institutionKey(name));
  if (institutions.length && !named(institutions)) return false;
  if (named(params.excludeInstitutions ?? [])) return false;
  if (kind) return scope.includes(kind);
  // Without a kind only the name or a rule for all institutions is certain.
  return institutions.length > 0 || Object.keys(INSTITUTION_KINDS).every(item => scope.includes(item));
}

/** @param {DocModel} model @returns {Profile|null} Null where no rule names a font. */
export function guideFonts({ type, institution }) {
  return profiles.find(item => item.type === type && item.rules.every(id => covers(rule(id), institution))) ?? null;
}

function elements(node, name) {
  return Array.from(node.getElementsByTagNameNS('*', name));
}

function children(node, name) {
  return Array.from(node.childNodes).filter(child => child.localName === name);
}

// Every script has its own list, but the generator keeps them alike.
function fontIds(header) {
  const faces = elements(header, 'fontface');
  return face => {
    let id;
    for (const list of faces) {
      const fonts = children(list, 'font');
      const same = fonts.find(font => font.getAttribute('face') === face);
      const next = same?.getAttribute('id') ??
        String(Math.max(...fonts.map(font => Number(font.getAttribute('id')))) + 1);
      id ??= next;
      if (next !== id) throw new DocError('hwpx-invalid', '글꼴 목록을 확인하지 못했습니다.');
      if (same) continue;
      const font = fonts[0].cloneNode(false);
      font.setAttribute('id', id);
      font.setAttribute('face', face);
      list.appendChild(font);
      list.setAttribute('fontCnt', String(fonts.length + 1));
    }
    return id;
  };
}

function ownRuns(paragraph) {
  return children(paragraph, 'run').filter(run => children(run, 't').length);
}

// The text of a nested table belongs to the paragraphs of the table.
function ownText(paragraph) {
  return ownRuns(paragraph).flatMap(run => children(run, 't')).map(t => t.textContent).join('').replace(/\s+/gu, '');
}

// The generator numbers its own tables 9300001 (masthead) and 9300002 (contact)
// and those of the user from 1001. No rule names a font for them.
function fixed(node) {
  return node.localName === 'tbl' && /^(?:930000[12]|1\d{3})$/.test(node.getAttribute('id'));
}

function outline(section) {
  const list = [];
  let page = 0;
  for (const paragraph of elements(section, 'p')) {
    if (paragraph.parentNode === section.documentElement && paragraph.getAttribute('pageBreak') === '1') page++;
    let node = paragraph.parentNode;
    while (node && !fixed(node)) node = node.parentNode;
    const text = ownText(paragraph);
    if (!node && text) list.push({ paragraph, text, page });
  }
  return list;
}

const marker = /^(?:[\u2160-\u2188]+\.|\d+[.)]|\(\d+\)|[가-힣][.)]|\([가-힣]\)|[^\p{L}\p{N}])?$/u;

function matches(line, text) {
  return line.text.endsWith(text) && marker.test(line.text.slice(0, line.text.length - text.length));
}

/** Pair the printed lines with the parts of the rule. */
function assign(section, model, expand) {
  const lines = outline(section);
  const clean = text => expand(text).replace(/\s+/gu, '');
  const title = clean(model.title);
  const start = lines.findIndex(line => line.text === title);
  const missed = start < 0 && title ? ['title'] : [];
  if (start >= 0) lines[start].part = 'title';
  // A cover has a page of its own. Its date and names are not body text.
  const cover = model.type === 'report' && model.info.date ? lines[Math.max(start, 0)]?.page : -1;
  let next = lines.findIndex((line, i) => i > start && line.page !== cover);
  if (next < 0) next = lines.length;
  for (const line of lines.slice(next)) line.part = 'body';
  for (const block of model.body) {
    if (block.t === 'table' || !clean(block.text)) continue;
    const at = lines.findIndex((line, i) => i >= next && matches(line, clean(block.text)));
    if (at < 0) {
      if (block.t === 'heading' || block.t === 'note') missed.push(block.id);
      continue;
    }
    if (block.t === 'heading' || block.t === 'note') lines[at].part = block.t;
    next = at + 1;
  }
  return { lines: lines.filter(line => line.part), missed };
}

function setCharacter(style, look, id) {
  style.setAttribute('height', String(look.size * 100));
  if (look.color) style.setAttribute('textColor', look.color);
  // The generator squeezes a long title. The rules know only normal width.
  if (look.normal) {
    for (const [name, value] of [['ratio', '100'], ['spacing', '0']]) {
      for (const item of Array.from(children(style, name)[0].attributes)) item.value = value;
    }
  }
  const [ref] = elements(style, 'fontRef');
  for (const attribute of Array.from(ref.attributes)) ref.setAttribute(attribute.name, id);
  // The generator writes bold as an attribute and as an element.
  style.removeAttribute('bold');
  for (const mark of children(style, 'bold')) style.removeChild(mark);
  if (!look.bold) return;
  style.setAttribute('bold', '1');
  const [offset] = children(style, 'offset');
  style.insertBefore(style.ownerDocument.createElementNS(style.namespaceURI, 'hh:bold'), offset.nextSibling);
}

// Generous widths in em, so that the replacement fits as well.
function textWidth(text) {
  let width = 0;
  for (const char of text) {
    if (char === ' ') width += 0.5;
    else if (char.codePointAt(0) > 0x2000) width += 1.02;
    else width += /[A-Z@%&]/.test(char) ? 0.8 : 0.62;
  }
  return width;
}

function countLines(text, room) {
  let lines = 1;
  let used = 0;
  for (const word of text.trim().split(/\s+/u)) {
    const width = textWidth(word);
    if (used && used + 0.5 + width > room) {
      lines++;
      used = 0;
    }
    used += (used ? 0.5 : 0) + width;
    // A word longer than the line continues on the next ones.
    const extra = Math.ceil(used / room) - 1;
    lines += extra;
    used -= extra * room;
  }
  return lines;
}

/** The title stands in a box of fixed height, which has to grow with its lines. */
function fitTitle(paragraph, look, spacing) {
  let cell = paragraph.parentNode;
  while (cell && cell.localName !== 'tc') cell = cell.parentNode;
  const table = cell?.parentNode.parentNode;
  if (!look.long || table?.localName !== 'tbl') return { look, lines: 1 };
  const [size] = children(cell, 'cellSz');
  const [margin] = children(table, 'inMargin');
  const inner = side => Number(margin?.getAttribute(side) ?? 0);
  const width = Number(size.getAttribute('width')) - inner('left') - inner('right');
  const text = ownRuns(paragraph).flatMap(run => children(run, 't')).map(t => t.textContent).join('');
  const linesAt = points => countLines(text, width / (points * 100));
  if (linesAt(look.size) === 1) return { look, lines: 1 };
  const lines = linesAt(look.long);
  const height = Number(size.getAttribute('height'));
  // One line more of air keeps the text clear of the rules above and below.
  const needed = Math.max(height, Math.round((lines + 0.5) * look.long * spacing) + inner('top') + inner('bottom'));
  size.setAttribute('height', String(needed));
  const [outer] = children(table, 'sz');
  outer.setAttribute('height', String(Number(outer.getAttribute('height')) + needed - height));
  return { look: { ...look, size: look.long }, lines };
}

function setParagraph(style, spacing, scale) {
  for (const line of elements(style, 'lineSpacing')) {
    line.setAttribute('type', 'PERCENT');
    line.setAttribute('value', String(spacing));
  }
  // A hanging indent has the width of the marker, which follows the size.
  for (const indent of elements(style, 'intent')) {
    const value = Number(indent.getAttribute('value'));
    if (value < 0) indent.setAttribute('value', String(Math.round(value * scale)));
  }
}

/**
 * Set the fonts, sizes, colour and line spacing of the rule that applies.
 * @param {{header:Document, section:Document, model:DocModel, expand:(text:string)=>string,
 *   variants:Function}} input
 * @returns {{rules:string[], missed:string[], titleLines:number}} Rules applied, parts without a
 *   printed line and the expected number of lines of the title.
 */
export function applyGuideFonts({ header, section, model, expand, variants }) {
  const profile = guideFonts(model);
  if (!profile) return { rules: [], missed: [], titleLines: 0 };
  const { lines, missed } = assign(section, model, expand);
  const fontId = fontIds(header);
  const character = variants(header, 'charPr');
  const paragraph = variants(header, 'paraPr');
  const heights = new Map(elements(header, 'charPr')
    .map(style => [style.getAttribute('id'), Number(style.getAttribute('height'))]));
  let titleLines = 0;
  for (const line of lines) {
    let look = profile[line.part];
    if (line.part === 'title') {
      const fitted = fitTitle(line.paragraph, look, profile.spacing);
      look = { ...fitted.look, normal: true };
      titleLines = fitted.lines;
    }
    const id = fontId(look.font);
    const runs = ownRuns(line.paragraph);
    const scale = look.size * 100 / heights.get(runs.at(-1).getAttribute('charPrIDRef'));
    for (const run of runs) {
      run.setAttribute('charPrIDRef', character(run.getAttribute('charPrIDRef'), line.part,
        style => setCharacter(style, look, id)));
    }
    line.paragraph.setAttribute('paraPrIDRef', paragraph(line.paragraph.getAttribute('paraPrIDRef'),
      'guide-' + scale, style => setParagraph(style, profile.spacing, scale)));
  }
  return { rules: profile.rules, missed, titleLines };
}

/** Name the free replacement for a computer without the font. @param {Document} header */
export function declareSubstitutes(header) {
  for (const font of elements(header, 'font')) {
    const free = replacement(font.getAttribute('face'));
    if (!free || children(font, 'substFont').length) continue;
    const substitute = header.createElementNS(font.namespaceURI, 'hh:substFont');
    for (const [name, value] of [['face', free.face], ['type', 'TTF'], ['isEmbedded', '0'], ['binaryItemIDRef', '']]) {
      substitute.setAttribute(name, value);
    }
    font.insertBefore(substitute, font.firstChild);
  }
}
