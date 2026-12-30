import { isDeepStrictEqual } from 'node:util';
import { addressKey, calendarDate, compact, children, instruction, paragraphFlows, placesOf, publicBody, publicInput, reviewed, sampleOffsets, signatureValue, shortValue, slotOffsets, unsafeText, valueControls } from './map.mjs';

/** @typedef {import('./map.mjs').Content} Content
 * @typedef {import('./map.mjs').Address} Address
 * @typedef {{key:string,at:Address,action:string,before:string,text:string|string[],find?:string,extraBlank?:boolean,wrapped?:number,
 * offset?:{paragraph:number,table:number}}} Change
 * @typedef {{at:Address,before:string,after:string}} Violation
 */

// Paragraph and table numbers in Content are global. For later sections the
// change carries the original offsets, unaffected by any new body paragraphs.
function globalAddress({ at, offset }) {
  if (!addressKey(at)) return null;
  if (!at.section) return at;
  if (!offset) return null;
  return at.paragraph === undefined
    ? { ...at, section: 0, table: at.table + offset.table }
    : { ...at, section: 0, paragraph: at.paragraph + offset.paragraph };
}

export function oneTick(before, text) {
  if (instruction(before)) return false;
  let index = 0;
  while (index < before.length && before[index] === text[index]) index++;
  if (before[index] === '□' && text[index] === '■') {
    return before.slice(index + 1) === text.slice(index + 1);
  }
  if (index === 0 || text[index] !== '√') return false;
  const open = before[index - 1];
  const close = open === '[' ? ']' : open === '［' ? '］' : '';
  if (!close) return false;
  let end = index;
  while (end < before.length && /\s/u.test(before[end])) end++;
  return before[end] === close && before.slice(end) === text.slice(index + 1);
}

// Do not let a value become a prefix or suffix of an existing word, even
// when a genuine gap is immediately next to that word.
function joinsWord(text, at) {
  return /[\p{L}\p{M}]/u.test(text[at - 1] ?? '') && /[\p{L}\p{M}]/u.test(text[at] ?? '');
}

// Verify fixed source spans, including the exact position of repeated
// samples. Edits are applied from right to left in original coordinates.
function insertion(before, text, original, field) {
  if (!field.slots) return !compact(before) && text.startsWith(before) && shortValue(field, text.slice(before.length));
  const offsets = slotOffsets(original.text, field.slots);
  if (!offsets || text.length <= before.length) return false;
  let cursor = 0;
  let pos = 0;
  for (const [index, at] of offsets.entries()) {
    const fixed = before.slice(cursor, at);
    const start = index ? text.indexOf(fixed, pos) : 0;
    if (start < 0 || !text.startsWith(fixed, start) || joinsWord(text, start)) return false;
    if (index && !shortValue(field, text.slice(pos, start))) return false;
    pos = start + fixed.length;
    if (joinsWord(text, pos)) return false;
    cursor = at;
  }
  const tail = before.slice(cursor);
  const stop = text.length - tail.length;
  if (pos > stop || !text.endsWith(tail) || joinsWord(text, stop)) return false;
  if (!shortValue(field, text.slice(pos, stop))) return false;
  if (original.review?.amount) return /^[0-9][0-9,]*원$/u.test(text);
  if (field.kind === 'date' && compact(original.text) === '년월일') {
    const match = /^(\d{4})년(\d{1,2})월(\d{1,2})일$/u.exec(compact(text));
    return match && calendarDate(...match.slice(1));
  }
  return true;
}

function validSampleValue(original, find, value) {
  if (!reviewed(original, 'swap', find)) return true;
  const options = original.review.alternatives?.[find];
  if (options) return options.includes(value);
  const type = original.review.type;
  if (type === 'clause') return /^제12조 제2항 제\d+호$/u.test(value);
  if (type === 'number') return /^\d+$/u.test(value);
  if (type === 'time') return /^\d{1,2}:\d{2}$/u.test(value);
  if (type === 'date' || type === 'embargo') {
    const date = /^\d{4}\.\s*\d{1,2}\.\s*\d{1,2}\./u.exec(value);
    if (!date) return false;
    const rest = value.slice(date[0].length).trimStart().replace(/^\([월화수목금토일]\)/u, '');
    return type === 'date' ? !rest : /^\s*\d{1,2}시(?:\s*\d{1,2}분)?$/u.test(rest);
  }
  return true;
}

function allowed(change, original, prior) {
  const { before, text, action, find } = change;
  if (typeof before !== 'string' || unsafeText(text) || prior.some(c => c.key === change.key)) return false;
  const approved = original.approved?.find(f => f.key === change.key &&
    (f.kind === 'body' ? 'body' : f.action) === action && f.find === find);
  const field = approved ?? publicInput(original);
  if (!approved && signatureValue(text)) return false;
  if (!field || (!approved && (prior.length || before !== original.text || find !== undefined))) return false;
  if (action === 'body') {
    if (!Array.isArray(text) || !text.length || !text.every(s => typeof s === 'string')) return false;
    if (!approved && !publicBody(field)) return false;
    if (text.slice(field.action === 'append' ? 1 : 0).some(s => valueControls(s))) return false;
    if (field.action === 'append') return text.length > 1 && text[0] === before;
    if (field.action === 'put') return !field.slots && !compact(before) && text[0].startsWith(before);
    return approved && field.action === 'swap' && compact(find) === compact(before);
  }
  if (action !== field.action || typeof text !== 'string') return false;
  if (action === 'check') return oneTick(before, text);
  if (action === 'put') return insertion(before, text, original, field);
  if (action === 'append') return text.startsWith(before) && text.length > before.length &&
    (/\s$/u.test(before) || /^ /u.test(text.slice(before.length))) &&
    shortValue(field, text.slice(before.length + (/\s$/u.test(before) ? 0 : 1)));
  if (!approved || !find || !['swap', 'omit'].includes(action)) return false;
  const siblings = original.approved.filter(f => f.action === action && f.find === find);
  const at = action === 'omit' ? original.text.indexOf(find)
    : sampleOffsets(original.text, find, original)[siblings.indexOf(field)];
  if (!(at >= 0) || !before.startsWith(find, at)) return false;
  const tail = before.slice(at + find.length);
  if (text.length < at + tail.length || !text.startsWith(before.slice(0, at)) || !text.endsWith(tail)) return false;
  const value = text.slice(at, text.length - tail.length);
  if (action === 'omit') return value === (original.review?.blankNumber === find ? ' '.repeat(find.length) : '');
  if ((original.review?.alternativeOffice || original.review?.emptyPrompt) && before === find && value === '') return true;
  if (!shortValue(field, value)) return false;
  return !!value.trim() && validSampleValue(original, find, value);
}

// OPF uses both named meta entries and dedicated elements. "text" is
// the property type on a Hancom meta entry, not its value.
const people = new Set(['creator', 'author', 'lastsaveby', 'lastsavedby', 'lastmodifiedby', 'lastauthor']);

export function personProperty(node) {
  const key = node.localName === 'meta' ? node.getAttribute('name') || node.getAttribute('property') : node.localName;
  return people.has((key ?? '').split(':').pop().toLowerCase().replace(/[\s_-]/g, ''));
}

export function personAttribute(attribute) {
  return attribute.name === 'value' || (attribute.name === 'content' && attribute.value !== 'text');
}

// Record the entire manifest, including element order and attribute names.
// Only the specific personal values are projected to empty on the source.
function propertyState(pkg, original) {
  const file = 'Contents/content.hpf';
  if (!pkg.names().includes(file)) return null;
  const state = [];
  function visit(node, metadata, personal) {
    if (node.nodeType === 1) {
      if (metadata && personProperty(node)) personal = true;
      if (node.localName === 'metadata') metadata = true;
    }
    if (personal && (node.nodeType === 3 || node.nodeType === 4) && (original || !node.nodeValue)) return;
    state.push(node.nodeType, node.nodeName, node.nodeValue);
    if (node.attributes) {
      for (const attr of node.attributes) {
        state.push(attr.name, original && personal && personAttribute(attr) ? '' : attr.value);
      }
    }
    state.push(null);
    for (let child = node.firstChild; child; child = child.nextSibling) visit(child, metadata, personal);
    state.push(null);
  }
  visit(pkg.xml(file), false, false);
  return state;
}

// Content carries no paragraph styles. Capture the reader's original node
// positions before editing and compare the references in the saved package.
export function formLayout(pkg, index) {
  const paragraphs = [];
  const borders = [];
  const tables = [];
  const frames = [];
  const tableRefs = new WeakMap();
  const positions = new Map();
  const groups = new Map();
  const floats = new Set();
  const wrappers = new Map();
  const owners = new Map();
  const refs = new WeakMap();
  const cells = new WeakMap();
  const elements = (node, tag) => Array.from(node.getElementsByTagNameNS('*', tag));
  for (const name of pkg.names().filter(name => /^Contents\/section\d+\.xml$/.test(name)).sort()) {
    const doc = pkg.xml(name);
    const owner = child => {
      for (let p = child.parentNode; p; p = p.parentNode) if (p.localName === 'p') return p;
    };
    for (const rect of elements(doc, 'rect')) {
      const line = elements(rect, 'lineShape')[0];
      if (line) owners.set('frame' + frames.length, owner(rect));
      if (line) frames.push({ id: rect.getAttribute('id'), ...Object.fromEntries(Array.from(line.attributes, a => [a.name, a.value])) });
    }
    for (const table of elements(doc, 'tbl')) {
      owners.set('table' + tables.length, owner(table));
      tableRefs.set(table, tables.length);
      tables.push(Object.fromEntries(Array.from(table.attributes, a => [a.name, a.value])));
    }
    for (const p of elements(doc, 'p')) {
      refs.set(p, paragraphs.length);
      const cache = children(p, 'linesegarray');
      if (index && cache.length) {
        const line = children(cache[0], 'lineseg');
        for (const run of children(p, 'run')) {
          for (const obj of children(run)) {
            if (obj.localName !== 'tbl' || line.length !== 1) continue;
            const pos = children(obj, 'pos')[0];
            const offset = Number(pos?.getAttribute('vertOffset'));
            if (obj.getAttribute('textWrap') === 'TOP_AND_BOTTOM' && pos?.getAttribute('treatAsChar') === '0' &&
                pos.getAttribute('vertRelTo') === 'PARA' && pos.getAttribute('vertAlign') === 'TOP' &&
                offset > 0 && offset < Number(line[0].getAttribute('vertsize'))) floats.add(refs.get(p));
          }
        }
      }
      paragraphs.push({
        lines: cache.map(c => c.toString()).join(''),
        style: p.getAttribute('paraPrIDRef'), base: p.getAttribute('styleIDRef'),
        page: p.getAttribute('pageBreak'), column: p.getAttribute('columnBreak'),
      });
    }
    for (const cell of elements(doc, 'tc')) {
      owners.set('border' + borders.length, owner(cell));
      cells.set(cell, borders.length);
      borders.push(cell.getAttribute('borderFillIDRef'));
    }
  }
  if (index) {
    for (const [key, p] of owners) wrappers.set(key, refs.get(p));
    for (const [key, unit] of index.nodes) {
      if (!unit.p) continue;
      if (!groups.has(refs.get(unit.p))) {
        for (const flow of paragraphFlows(unit.p.parentNode)) {
          const indices = flow.map(p => refs.get(p));
          for (const i of indices) groups.set(i, indices);
        }
      }
      const ancestors = [];
      for (let n = unit.p.parentNode; n; n = n.parentNode) {
        if (tableRefs.has(n)) ancestors.push(tableRefs.get(n));
      }
      positions.set(key, { ancestors,
        p: refs.get(unit.p), cell: cells.get(unit.p.parentNode.parentNode),
        children: unit.p.getElementsByTagNameNS('*', 'p').length,
      });
    }
  }
  const styles = new Map();
  const name = 'Contents/header.xml';
  if (pkg.names().includes(name)) {
    for (const style of elements(pkg.xml(name), 'paraPr')) {
      styles.set(style.getAttribute('id'), style.cloneNode(true));
    }
  }
  return { positions, paragraphs, borders, styles, tables, frames, groups, floats, wrappers,
    properties: propertyState(pkg, !!index) };
}

function verifyLayout({ source, result }, changes, places) {
  if (!isDeepStrictEqual(source.properties, result.properties)) return false;
  const tables = source.tables.map(t => ({ ...t }));
  for (const change of changes) {
    if (['omit', 'check'].includes(change.action)) continue;
    for (const i of source.positions.get(addressKey(change.at))?.ancestors ?? []) {
      if (tables[i].pageBreak === 'NONE' && result.tables[i]?.pageBreak === 'CELL') tables[i].pageBreak = 'CELL';
    }
  }
  if (!isDeepStrictEqual(tables, result.tables)) return false;
  const expected = source.paragraphs.map(p => ({ ...p }));
  const cleared = new Set();
  for (const change of changes) {
    const p = source.positions.get(addressKey(change.at))?.p;
    if (p === undefined) return false;
    if (change.action === 'append' && source.floats.has(p)) continue;
    const group = source.groups.get(p);
    if (!group || cleared.has(group)) continue;
    cleared.add(group);
    for (const i of group) expected[i].lines = '';
  }
  const borders = [...source.borders];
  const frames = source.frames.map(f => ({ ...f }));
  const removed = new Set(changes.filter(c => c.action === 'omit').map(c => addressKey(c.at)));
  for (const key of removed) {
    const rule = places.get(key)?.review;
    if (rule?.excluded === 'frame' && key === '0/body/p/19') {
      if (!Array.from({ length: 9 }, (_, i) => '0/body/p/' + (19 + i)).every(k => removed.has(k))) return false;
      const frame = frames.find(f => f.id === '1267674539');
      if (frame?.style !== 'DASH') return false;
      frame.style = 'NONE';
    }
    if (rule?.excluded === 'instruction') {
      // The top rule belongs to the title. Only the dashed edges disappear.
      for (const [at, ref] of [['10/2', '26'], ['11/0', '40'], ['11/2', '40'], ['11/9', '40']]) {
        borders[source.positions.get('0/body/t/0/' + at + '/0').cell] = ref;
      }
    }
    if (rule?.form === 'F0620' && removed.has('0/body/t/0/14/0/0') && removed.has('0/body/t/0/14/0/1')) {
      expected[source.positions.get('0/body/t/0/14/0/2').p].page = '0';
    }
  }
  if (!isDeepStrictEqual(borders, result.borders) || !isDeepStrictEqual(frames, result.frames)) return false;
  // P2 also drops a table or shape anchor's cache if its own
  // attributes (page break, border or outline) were changed.
  for (const [kind, old, next] of [['frame', source.frames, frames], ['border', source.borders, borders],
    ['table', source.tables, tables]]) {
    for (const [i, value] of old.entries()) {
      if (isDeepStrictEqual(value, next[i])) continue;
      const wrapper = source.wrappers.get(kind + i);
      if (wrapper !== undefined) expected[wrapper].lines = '';
    }
  }
  for (const [id, style] of source.styles) {
    if (style.toString() !== result.styles.get(id)?.toString()) return false;
  }
  const body = changes.find(change => change.action === 'body');
  let added = 0;
  const newRefs = new Set();
  for (const change of changes) {
    if (change.action !== 'put' || compact(change.before)) continue;
    const pos = source.positions.get(addressKey(change.at));
    if (!pos) return false;
    const old = expected[pos.p];
    const original = source.styles.get(old.style);
    const align = original?.getElementsByTagNameNS('*', 'align')[0]?.getAttribute('horizontal');
    if (!['DISTRIBUTE', 'DISTRIBUTE_SPACE'].includes(align)) continue;
    const bodyPos = body && source.positions.get(addressKey(body.at));
    let p = pos.p;
    if (bodyPos && bodyPos.p < p) p += Math.max(0, body.text.length - 1 -
      (places.get(addressKey(body.at))?.review?.continuation ?? 0)) - (body.wrapped ?? 0);
    const ref = result.paragraphs[p]?.style;
    if (source.styles.has(ref) || newRefs.has(ref)) return false;
    const copy = original.cloneNode(true);
    copy.setAttribute('id', ref);
    copy.getElementsByTagNameNS('*', 'align')[0].setAttribute('horizontal', 'LEFT');
    if (result.styles.get(ref)?.toString() !== copy.toString()) return false;
    old.style = ref;
    newRefs.add(ref);
    added++;
  }
  if (body) {
    const at = source.positions.get(addressKey(body.at));
    if (!at) return false;
    const old = expected[at.p];
    const original = source.styles.get(old.style);
    const align = original?.getElementsByTagNameNS('*', 'align')[0]?.getAttribute('horizontal');
    const inserted = at.p + at.children + 1;
    const append = !!compact(body.before) && !body.find;
    const alignLeft = align && !['LEFT', 'JUSTIFY'].includes(align);
    const wrap = original?.getElementsByTagNameNS('*', 'breakSetting')[0];
    // A filled anchor retains its source wrapping. Newly inserted paragraphs
    // receive a separate copy, with no unrelated changes to the source style.
    function verifyCopy(position, addedLine) {
      const ref = result.paragraphs[position]?.style;
      if (!ref || source.styles.has(ref) || newRefs.has(ref)) return null;
      const copy = original.cloneNode(true);
      copy.setAttribute('id', ref);
      if (alignLeft) copy.getElementsByTagNameNS('*', 'align')[0].setAttribute('horizontal', 'LEFT');
      if (addedLine && wrap) {
        copy.getElementsByTagNameNS('*', 'breakSetting')[0].setAttribute('breakNonLatinWord', 'BREAK_WORD');
      }
      if (result.styles.get(ref)?.toString() !== copy.toString()) return null;
      newRefs.add(ref);
      added++;
      return ref;
    }
    if (!append && alignLeft) {
      old.style = verifyCopy(at.p, false);
      if (!old.style) return false;
    }
    let ref = old.style;
    if (body.text.length > 1 && (alignLeft || wrap)) {
      ref = verifyCopy(inserted, true);
      if (!ref) return false;
    }
    const extra = body.text.slice(1).map(() => ({ ...old, lines: '', style: ref, page: '0', column: '0' }));
    const capacity = places.get(addressKey(body.at))?.review?.continuation ?? 0;
    expected.splice(inserted, Math.min(capacity, extra.length) + Number(!!body.extraBlank) + (body.wrapped ?? 0), ...extra);
  }
  return source.styles.size + added === result.styles.size && isDeepStrictEqual(expected, result.paragraphs);
}

function describe(block) {
  if (!block) return '';
  return block.kind === 'p' ? block.text : block.rows + '×' + block.cols;
}

/**
 * Walk the old tree in order so that inserted paragraphs cannot shift an
 * address. Undo the edits to each matching run in reverse chronological order.
 * @param {{before:Content,after:Content,changes:Change[],layout?:object}} input
 * @returns {{ok:boolean,violations:Violation[]}}
 */
export function guardForm({ before, after, changes, layout }) {
  const violations = [];
  const byPlace = new Map();
  const reused = new Set();
  const numbers = { body: 0, header: 0, footer: 0 };
  let table = 0;

  function fail(at, old, current) {
    violations.push({ at, before: old, after: current });
  }

  if (!Array.isArray(before) || !Array.isArray(after) || !Array.isArray(changes)) {
    fail({}, '', '');
    return { ok: false, violations };
  }
  const places = placesOf(before);
  for (const change of changes) {
    const key = change && addressKey(globalAddress(change));
    const original = places.get(key);
    if (!original || original.readOnly || !allowed(change, original, byPlace.get(key) ?? [])) {
      fail(change?.at ?? {}, change?.before ?? '', '');
      continue;
    }
    if (change.extraBlank !== undefined &&
        (change.extraBlank !== true || change.action !== 'body' || original.review?.form !== 'F0620' ||
        !(change.text.length <= original.review.continuation) || !changes.some(c => c?.key === 'title') ||
        places.get(addressKey({ ...original.at, p: change.text.length }))?.text !== '')) {
      fail(change.at, original.text, '');
    }
    if (change.wrapped !== undefined && (change.action !== 'body' || !original.parallel || !original.approved ||
        !Number.isInteger(change.wrapped) || change.wrapped <= 0 ||
        !(change.wrapped + change.text.length - 1 <= original.review?.continuation))) {
      fail(change.at, original.text, '');
      continue;
    }
    if (change.action === 'body' && original.review?.continuation) {
      const count = Math.min(change.text.length - 1 + Number(!!change.extraBlank) + (change.wrapped ?? 0),
        original.review.continuation);
      for (let p = 1; p <= count; p++) reused.add(addressKey({ ...original.at, p: original.at.p + p }));
    }
    if (!byPlace.has(key)) byPlace.set(key, []);
    byPlace.get(key).push(change);
  }

  for (const [key, edits] of byPlace) {
    const place = places.get(key);
    if (!place.review?.alternativeOffice || !edits.some(e => e.text === '')) continue;
    const other = place.at.col === 2 ? 0 : 2;
    const at = (row, col) => addressKey({ ...place.at, row, col });
    const outside = [0, 1].map(r => byPlace.get(at(r, place.at.col))?.[0]);
    const inside = [0, 1].map(r => byPlace.get(at(r, other))?.[0]);
    if (!outside.every(c => c?.text === '') || !inside.some(c => c?.text?.trim()) ||
        !byPlace.has('0/body/t/1/0/1/0')) fail(place.at, place.text, '');
  }

  function undo(old, current, start, at) {
    const key = addressKey(at);
    if (reused.has(key) && old.text === '' && !byPlace.has(key)) return 0;
    const edits = byPlace.get(key) ?? [];
    byPlace.delete(key);
    const body = edits.find(e => e.action === 'body');
    const count = body ? body.text.length : 1;
    const blocks = current.slice(start, start + count);
    if (blocks.length !== count || blocks.some(b => b.kind !== 'p' || b.where !== old.where)) {
      fail(at, old.text, describe(current[start]));
      return count;
    }
    if (old.note !== blocks[0].note || old.masterPage !== blocks[0].masterPage ||
        !isDeepStrictEqual(old.pageNumbers, blocks[0].pageNumbers)) fail(at, old.text, blocks[0].text);
    let restored = blocks.map(b => b.text);
    for (let i = edits.length - 1; i >= 0; i--) {
      const edit = edits[i];
      const expected = Array.isArray(edit.text) ? edit.text : [edit.text];
      if (expected.length !== restored.length || expected.some((s, j) => s !== restored[j])) {
        fail(at, expected.join('\n'), restored.join('\n'));
        return count;
      }
      restored = [edit.before];
    }
    if (restored.length !== 1 || restored[0] !== old.text) fail(at, old.text, restored.join('\n'));
    return count;
  }

  function compareTable(old, current) {
    const at = { table: table++ };
    if (current?.kind !== 'table' || old.where !== current.where ||
        old.note !== current.note || old.masterPage !== current.masterPage ||
        old.rows !== current.rows || old.cols !== current.cols || old.cells.length !== current.cells.length) {
      fail(at, describe(old), describe(current));
      return;
    }
    for (const [i, cell] of old.cells.entries()) {
      const next = current.cells[i];
      const address = { ...at, row: cell.r, col: cell.c };
      const coords = c => [c.r, c.c, c.rs, c.cs].join('/');
      if (coords(cell) !== coords(next)) fail(address, coords(cell), coords(next));
      compareList(cell.content, next.content, address);
    }
  }

  function compareList(original, current, cell) {
    let cursor = 0;
    let p = 0;
    for (const old of original) {
      if (old.kind === 'table') {
        compareTable(old, current[cursor++]);
      } else {
        const at = cell ? { ...cell, p: p++ } : { paragraph: numbers[old.where]++ };
        if (old.where !== 'body') at.where = old.where;
        cursor += undo(old, current, cursor, at);
      }
    }
    if (cursor !== current.length) fail(cell ?? {}, '', describe(current[cursor]));
  }

  compareList(before, after);
  for (const edits of byPlace.values()) fail(edits[0].at, edits[0].before, '');
  if (!violations.length && layout && !verifyLayout(layout, changes, places)) fail({}, '', '');
  return { ok: violations.length === 0, violations };
}
