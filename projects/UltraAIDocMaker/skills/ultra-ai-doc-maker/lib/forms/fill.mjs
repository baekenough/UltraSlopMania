import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { openRhwp } from '../adapters/rhwp.mjs';
import { readZip } from '../adapters/zip.mjs';
import { parseXml, writeXml } from '../adapters/xml.mjs';
import { loadDependency, runtimeStatus } from '../setup/runtime.mjs';
import { DocError } from '../core/types.mjs';
import { LIMITS } from '../core/constants.mjs';
import { readableSymbols } from '../hwpx/symbols.mjs';
import { readHwpxContent } from '../hwpx/content.mjs';
import { numericOrder, addressKey, boxes, calendarDate, compact, parallelColumns, placesOf, shortValue, unsafeText, valueControls, children, humanOnly, inspectMap, mismatch, paragraphFlows, signatureValue, reservedName, resolveOmit, slotOffsets, swapPositions } from './map.mjs';
import { openHwpx, packHwpx } from '../hwpx/package.mjs';
import { checkStructure, checkValueSize } from './fetch.mjs';
import { formLayout, guardForm, personAttribute, personProperty } from './guard.mjs';

/** @typedef {import('./map.mjs').FieldMap} FieldMap
 * @typedef {import('./map.mjs').Field} Field
 * @typedef {import('./guard.mjs').Change} Change
 * @typedef {import('../core/types.mjs').Block} Block
 * @typedef {import('../core/types.mjs').Finding} Finding
 * @typedef {string|boolean|string[]} Value
 */

function invalid() {
  throw new DocError('model-invalid', '서식에 입력할 값과 항목을 확인하십시오.');
}

function element(p, name) {
  return p.ownerDocument.createElementNS(p.namespaceURI, p.prefix ? p.prefix + ':' + name : name);
}

function addText(p, value) {
  let run = children(p, 'run').at(-1);
  if (!run) {
    run = element(p, 'run');
    run.setAttribute('charPrIDRef', '0');
    p.insertBefore(run, children(p, 'linesegarray')[0] ?? null);
  }
  const t = element(p, 't');
  t.appendChild(p.ownerDocument.createTextNode(value));
  run.appendChild(t);
}

function insertAt(node, value, after) {
  const parent = node.parentNode;
  const text = node.ownerDocument.createTextNode(value);
  const target = after ? node.nextSibling : node;
  if (parent.localName === 't') parent.insertBefore(text, target);
  else {
    const t = element(parent, 't');
    t.appendChild(text);
    parent.insertBefore(t, target);
  }
}

// A private glyph may occupy two UTF-16 units in XML and one in Content.
export function rawOffset(part, offset) {
  if (part.raw === part.value || !offset) return offset;
  if (offset === part.value.length) return part.raw.length;
  let end = 0;
  let displayed = 0;
  // A framed number can consist of two adjacent private glyphs.
  for (const token of part.raw.matchAll(/[\u{f02ba}-\u{f02c2}][\u{f02c3}-\u{f02cc}]|./gsu)) {
    const glyph = token[0];
    end += glyph.length;
    displayed += glyph.charCodeAt(0) < 0xd800 ? 1 : readableSymbols(glyph).length;
    if (displayed === offset) {
      if (readableSymbols(part.raw.slice(0, end)) !== part.value.slice(0, offset)) mismatch();
      return end;
    }
    if (displayed > offset) break;
  }
  mismatch();
}

// Replace just the matched span, even across several differently styled runs.
// Operations on a paragraph run from right to left in the original offsets.
function replaceRange(unit, start, end, value) {
  const { p, pieces } = unit;
  let pos = unit.generated.length;
  if (start < pos) mismatch();
  let inserted = false;
  for (const part of pieces) {
    const next = pos + part.value.length;
    const node = part.node;
    if (next > start && (pos < end || (!inserted && start === end))) {
      const replacement = inserted ? '' : value;
      if (node.nodeType === 1) {
        if (replacement) insertAt(node, replacement, false);
        if (end > pos) node.parentNode.removeChild(node);
      } else {
        const from = rawOffset(part, Math.max(0, start - pos));
        const count = rawOffset(part, Math.min(next, end) - pos) - from;
        node.replaceData(from, count, replacement);
      }
      inserted = true;
    }
    pos = next;
  }
  if (!inserted && value) {
    if (start !== pos) mismatch();
    const last = pieces.at(-1)?.node;
    if (!last) addText(p, value);
    else if (last.nodeType === 1) insertAt(last, value, true);
    else last.appendData(value);
  }
}

function addParagraphs(p, lines, style) {
  const run = children(p, 'run').find(r => children(r, 't').length) ?? children(p, 'run').at(-1);
  const next = p.nextSibling;
  for (const text of lines) {
    // Clone attributes only. Section settings, drawings and line layout belong to the original.
    const clone = p.cloneNode(false);
    clone.setAttribute('id', '0');
    if (style) clone.setAttribute('paraPrIDRef', style);
    clone.setAttribute('pageBreak', '0');
    clone.setAttribute('columnBreak', '0');
    if (run) clone.appendChild(run.cloneNode(false));
    addText(clone, text);
    p.parentNode.insertBefore(clone, next);
  }
}

function supplied(value) {
  if (Array.isArray(value)) return value.some(supplied);
  if (typeof value === 'string') return !!value.trim();
  return value !== undefined && value !== null;
}

function hasQuestion(text) {
  if (typeof text !== 'string') return false;
  let start = 0;
  while ((start = text.indexOf('[[q:', start)) >= 0) {
    const end = text.indexOf(']', start + 4);
    if (end < 0) return false;
    if (end > start + 4 && text[end + 1] === ']') return true;
    start = end + 1;
  }
  return false;
}

export function unknown(value) {
  return Array.isArray(value) ? value.some(hasQuestion) : hasQuestion(value);
}

function validText(value) {
  if (typeof value !== 'string' || value.length > LIMITS.text ||
      /[^\u0009\u000a\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/u.test(value)) invalid();
  return value;
}

function numberedKey(key) {
  let start = 0;
  for (let i = 0; i < key.length; i++) {
    const c = key.charCodeAt(i);
    if (c < 48 || c > 57) start = i + 1;
  }
  return { prefix: key.slice(0, start), suffix: key.slice(start) };
}

export function unknownKey(map, key) {
  const { prefix, suffix } = numberedKey(key);
  if (suffix && !/[\r\n\u2028\u2029]/u.test(prefix)) {
    const member = map.fields.find(f => f.group && numberedKey(f.key).prefix === prefix);
    if (member) {
      const rows = map.fields.filter(f => f.group === member.group).map(f => f.index);
      const capacity = new Set(rows).size;
      const requested = Number(suffix);
      if (rows.every(n => requested > n)) {
        const group = member.group.replace(/[^\p{L}\p{N} _-]/gu, '').slice(0, 40);
        throw new DocError('model-invalid', group + ' 항목은 ' + capacity + '행까지 입력할 수 있습니다.',
          { group, capacity });
      }
    }
  }
  invalid();
}

function checkValues(map, values) {
  const fields = new Map(map.fields.map(field => [field.key, field]));
  for (const [key, value] of Object.entries(values)) {
    const field = fields.get(key);
    if ((!field && reservedName(key)) || field?.kind === 'human') {
      if (supplied(value)) humanOnly();
    } else if (!field) unknownKey(map, key);
    else if (field.kind === 'body') invalid();
    else if (valueControls(value, field.multiLine)) {
      throw new DocError('model-invalid', field.label + ' 항목에서 줄바꿈과 제어 문자를 지우십시오.', { field: key });
    }
  }
}

function slotValues(field, value) {
  let parts = value;
  if (typeof value === 'string' && field.kind === 'date') {
    const date = /^(\d{4})[.년/\-]\s*(\d{1,2})[.월/\-]\s*(\d{1,2})[.일]?(?:\([월화수목금토일]\))?$/.exec(value.trim());
    if (!date) invalid();
    parts = date.slice(1);
  } else if (typeof value === 'string') parts = [value];
  if (!Array.isArray(parts) || parts.length !== field.slots.length) invalid();
  return parts.map(validText);
}

function mark(field, before, value) {
  const options = field.options;
  const option = Array.isArray(value) && value.length === 1 ? value[0] : value;
  const i = option === true && options.length === 1 ? 0 : options.indexOf(option);
  if (i < 0) invalid();
  const match = boxes(before, options)[i];
  const old = match[0];
  const tick = old === '□' ? '■' : old[0] + '√' + old.at(-1);
  return [{ start: match.index, end: match.index + old.length, value: tick }];
}

function ranges(field, before, value, position, place) {
  if (field.action === 'check') return mark(field, before, value);
  if (field.action === 'put' && field.slots) {
    const parts = slotValues(field, value);
    return slotOffsets(before, field.slots, place).map((start, i) => {
      const suffix = before.slice(start);
      const left = /\p{L}$/u.test(before.slice(0, start)) && /^\p{L}/u.test(parts[i]);
      const right = /^\p{L}/u.test(suffix) && /\p{L}$/u.test(parts[i]);
      const value = (left ? ' ' : '') + parts[i] + (right ? ' ' : '');
      return { start, end: start, value };
    }).reverse();
  }
  const text = validText(value);
  if (field.action === 'swap' || field.action === 'omit') {
    const start = position ?? before.indexOf(field.find);
    const options = place?.review?.alternatives?.[field.find];
    if (options && !options.includes(text)) {
      throw new DocError('model-invalid', field.label + '에 인쇄된 선택지 중 하나를 입력하십시오.', { field: field.key });
    }
    if (place?.review?.type === 'clause') {
      const prefix = '제12조 제2항 ';
      if (!text.startsWith(prefix)) invalid();
      return [{ start: start + prefix.length, end: start + field.find.length, value: text.slice(prefix.length) }];
    }
    return [{ start, end: start + field.find.length, value: text }];
  }
  const space = field.action === 'append' && !/\s$/u.test(before) ? ' ' : '';
  return [{ start: before.length, end: before.length, value: space + text }];
}

function roman(number) {
  const forms = ['Ⅰ', 'Ⅱ', 'Ⅲ', 'Ⅳ', 'Ⅴ', 'Ⅵ', 'Ⅶ', 'Ⅷ', 'Ⅸ', 'Ⅹ', 'Ⅺ', 'Ⅻ'];
  if (number <= forms.length) return forms[number - 1];
  const digits = [[100, 'Ⅽ'], [90, 'ⅩⅭ'], [50, 'Ⅼ'], [40, 'ⅩⅬ'], [10, 'Ⅹ']];
  let label = '';
  for (const [value, mark] of digits) {
    label += mark.repeat(Math.floor(number / value));
    number %= value;
  }
  return label + (forms[number - 1] ?? '');
}

/** @param {number} level @param {number} number @param {{type?:string,institution?:string}} [entry] */
export function itemSymbol(level, number, { type = '', institution = '' } = {}) {
  const letters = '가나다라마바사아자차카타파하';
  const letter = letters[(number - 1) % letters.length].repeat(Math.ceil(number / letters.length));
  const circled = number <= 20 ? String.fromCodePoint(0x245f + number) : '(' + number + ')';
  const hangul = number <= 14 ? String.fromCodePoint(0x326d + number) : '(' + letter + ')';
  const standard = [number + '.', letter + '.', number + ')', letter + ')',
    '(' + number + ')', '(' + letter + ')', circled, hangul];
  let symbols = standard;
  if (/보고서$|계획서$|^(report|plan)$/.test(type)) {
    symbols = institution === '행정안전부' ? [roman(number) + '.', ...standard.slice(0, 4)] : ['□', '○', '-', 'ㆍ'];
  } else if (type === '보도자료' || type === 'press') symbols = ['□', '○', '-'];
  else if (['공고문', '회의록', 'announcement', 'minutes'].includes(type)) symbols = standard.slice(0, 3);
  if (!Number.isInteger(level) || !symbols[level - 1]) invalid();
  return symbols[level - 1];
}

function singleItem(body, i) {
  const level = body[i].level;
  for (const step of [-1, 1]) {
    for (let k = i + step; k >= 0 && k < body.length; k += step) {
      if (body[k].t === 'heading') break;
      if (body[k].t !== 'item') continue;
      if (body[k].level < level) break;
      if (body[k].level === level) return false;
    }
  }
  return true;
}

function finding(rule, field, message) {
  return { rule, group: 'help', severity: 'warning', where: { field }, text: '', message, suggest: null, source: null };
}

function bodyLines(body, field, findings, open, entry) {
  const unresolved = body.some(block => unknown(block.text));
  if (unresolved) open.add(field.key);
  const lines = [];
  const counts = [];
  for (const [i, block] of body.entries()) {
    if (block.t === 'table') {
      findings.push(finding('form-table', field.key, '서식 본문에 표를 넣을 수 없습니다. 내용을 확인하십시오.'));
      open.add(field.key);
      continue;
    }
    if (!['heading', 'para', 'item', 'note'].includes(block.t)) invalid();
    if (valueControls(block.text)) invalid();
    if (unknown(block.text)) continue;
    let prefix = '';
    if (block.t === 'item') {
      const n = (counts[block.level] ?? 0) + 1;
      const symbol = itemSymbol(block.level, n, entry);
      prefix = '  '.repeat(block.level - 1) + (singleItem(body, i) ? '' : symbol + ' ');
      counts[block.level] = n;
      counts.length = block.level + 1;
    } else if (block.t === 'heading') counts.length = 0;
    if (supplied(block.text)) lines.push(prefix + validText(block.text));
  }
  return lines;
}

function listMarkers(fields, values) {
  const groups = new Map();
  for (const field of fields) {
    if (!field.group) continue;
    if (!groups.has(field.group)) groups.set(field.group, []);
    groups.get(field.group).push(field);
  }
  const markers = new Set();
  for (const group of groups.values()) {
    const used = group.filter(f => supplied(values.get(f.key)));
    if (!used.length || used.some(f => unknown(values.get(f.key)))) continue;
    const last = used.reduce((max, f) => Math.max(max, f.index), -1);
    const available = group.filter(f => f.index > last && f.kind === 'text' && f.action === 'put' && !f.slots);
    if (available.length) {
      const first = available.reduce((a, b) => a.index > b.index || (a.index === b.index && a.at.col > b.at.col) ? b : a);
      markers.add(first.key);
    }
  }
  return markers;
}

// The two columns are alternatives. Older clients supplied both levels of
// one organization. Keep its entire reporting chain in one column.
function officeAlternatives(map, values, places) {
  const unused = new Set();
  const fields = map.fields.filter(f => places.get(addressKey(f.at))?.review?.alternativeOffice);
  if (fields.length !== 4 || !fields.every(f => f.action === 'swap')) return unused;
  for (const field of fields) {
    const value = values.get(field.key);
    if (unknown(value)) return unused;
    if (supplied(value) && !shortValue(field, value)) invalid();
  }
  const bureau = values.get('bureau');
  const division = values.get('division');
  const first = values.get('bureauOrg');
  const second = values.get('divisionOrg');
  if (supplied(first) && supplied(second) && first.trim() !== second.trim()) {
    throw new DocError('model-invalid', '보고 기관이 서로 다릅니다. 한 기관의 국 또는 과를 선택하십시오.',
      { field: 'divisionOrg' });
  }
  if (![bureau, division, first, second].some(supplied)) return unused;
  const useLeft = supplied(bureau) || (!supplied(division) && supplied(first));
  const office = [first, second].find(supplied);
  if (office) values.set(useLeft ? 'bureauOrg' : 'divisionOrg', office);
  if (supplied(bureau) && supplied(division)) values.set('bureau', bureau.trim() + ' ' + division.trim());
  for (const f of fields) if (f.at.col === (useLeft ? 2 : 0)) unused.add(f.key);
  return unused;
}

function validDates(field, value, place) {
  if (Array.isArray(value)) return calendarDate(...value);
  if (typeof value !== 'string') return false;
  const abbreviated = place.review?.form === 'F0398' && /^[‘’]\d{2}\./u.test(field.find ?? '');
  const pattern = /(?<!\d)(\d{4}|[‘’']\d{2})[.년/\-]\s*(\d{1,2})[.월/\-]\s*(\d{1,2})(?!\d)/gu;
  const dates = [...value.matchAll(pattern)];
  return dates.length > 0 && dates.every(([, year, month, day]) => {
    if (year.length === 3) {
      if (!abbreviated) return false;
      year = '20' + year.slice(1);
    }
    return calendarDate(year, month, day);
  });
}

function plan(map, input, body, places, open, findings, entry) {
  const values = new Map(Object.entries(input));
  const unused = officeAlternatives(map, values, places);
  const markers = listMarkers(map.fields, values);
  const swaps = swapPositions(map.fields, places);
  const tasks = [];
  if (body.length && !map.fields.some(field => field.kind === 'body')) invalid();
  for (const field of map.fields) {
    if (field.kind === 'human') continue;
    const place = places.get(addressKey(field.at));
    if (unused.has(field.key)) {
      tasks.push({ field, value: '', position: swaps.get(field), place });
      continue;
    }
    let value = values.get(field.key);
    if (field.kind === 'body') value = bodyLines(body, field, findings, open, entry);
    if (unknown(value) || !supplied(value)) {
      if (field.required || unknown(value)) open.add(field.key);
      if (!markers.has(field.key)) continue;
      value = '이하 빈칸';
    }
    if (value === false && field.action === 'check' && field.options.length === 1) {
      if (field.required) open.add(field.key);
      continue;
    }
    if (!shortValue(field, value)) {
      if (!field.short) invalid();
      throw new DocError('model-invalid',
        field.label + ' 항목에는 문장 대신 ' + field.short.maxLength + '자 이내의 짧은 값을 한 줄로 적으십시오.',
        { field: field.key, maxLength: field.short.maxLength });
    }
    if (field.kind === 'date' && !validDates(field, value, place)) {
      throw new DocError('model-invalid', field.label + '에 실제 달력의 날짜를 입력하십시오.', { field: field.key });
    }
    tasks.push({ field, value, position: swaps.get(field), place });
  }
  // Leave all printed hints in an unanswered template.
  if (!tasks.length) return tasks;
  for (const field of map.fields) {
    const place = places.get(addressKey(field.at));
    if (place.review?.emptyPrompt && open.has(field.key) && field.action === 'swap') {
      tasks.push({ field, place, position: swaps.get(field), value: '' });
    }
  }
  for (const [i, item] of map.omit.entries()) {
    const { at, find } = resolveOmit(item, places, map.form);
    const rule = places.get(addressKey(at)).review;
    const value = rule?.blankNumber === find ? ' '.repeat(find.length) : '';
    tasks.push({ field: { key: 'omit' + i, at, action: 'omit', find }, value });
  }
  function position({ field }) {
    const text = places.get(addressKey(field.at)).text;
    if (field.action === 'append') return text.length;
    if (field.slots) return slotOffsets(text, field.slots, places.get(addressKey(field.at)))[0];
    return swaps.get(field) ?? (field.find ? text.indexOf(field.find) : 0);
  }
  let last = 0;
  for (const task of tasks) {
    task.start = position(task);
    last = Math.max(last, task.start);
  }
  return numericOrder(tasks, task => last - task.start);
}

// Weighted Manhattan distance is separable. Propagate each printed
// style in both directions along each axis, keeping source order on ties.
function nearestPrint(options, targets, locations) {
  // Avoid allocating a large coordinate grid for a handful of queries.
  if (Math.min(options.length, targets.length) <= 4) {
    for (const target of targets) {
      const a = target.at;
      let min = Infinity;
      for (const option of options) {
        const b = option.at;
        const d = a.table === undefined ? Math.abs(a.paragraph - b.paragraph) :
          10 * Math.abs(a.row - b.row) + 2 * Math.abs(a.col - b.col) + Math.abs((a.p ?? 0) - (b.p ?? 0));
        if (d < min) {
          target.best = option;
          min = d;
        }
      }
    }
    return;
  }
  let rows = 1;
  let cols = 1;
  let depth = 1;
  for (const { at } of [...options, ...targets]) {
    rows = Math.max(rows, (at.row ?? 0) + 1);
    cols = Math.max(cols, (at.col ?? 0) + 1);
    depth = Math.max(depth, (at.p ?? at.paragraph ?? 0) + 1);
  }
  const size = rows * cols * depth;
  if (!Number.isSafeInteger(size) || size > 2_000_000 || size > 1024 * locations) {
    throw new DocError('too-large', '표의 행·열·문단 조합이 너무 많습니다. 표를 나누거나 비어 있는 영역을 줄이십시오.');
  }
  const index = at => ((at.row ?? 0) * cols + (at.col ?? 0)) * depth + (at.p ?? at.paragraph ?? 0);
  const origin = new Int32Array(size).fill(-1);
  const distance = new Int32Array(size).fill(0x7fffffff);
  for (let i = 0; i < options.length; i++) {
    const k = index(options[i].at);
    if (origin[k] !== -1) continue;
    origin[k] = i;
    distance[k] = 0;
  }
  function relax(to, from, cost) {
    if (origin[from] === -1) return;
    const next = distance[from] + cost;
    if (next < distance[to] || (next === distance[to] && origin[from] < origin[to])) {
      distance[to] = next;
      origin[to] = origin[from];
    }
  }
  for (const [length, step, cost] of [[depth, 1, 1], [cols, depth, 2], [rows, cols * depth, 10]]) {
    if (length === 1) continue;
    for (let base = 0; base < size; base += length * step) {
      const last = base + length * step;
      for (let i = base + step; i < last; i++) relax(i, i - step, cost);
      for (let i = last - step - 1; i >= base; i--) relax(i, i + step, cost);
    }
  }
  for (const target of targets) target.best = options[origin[index(target.at)]];
}

function characterStyles(pkg) {
  const name = 'Contents/header.xml';
  if (!pkg.names().includes(name)) return new Map();
  return new Map(Array.from(pkg.xml(name).getElementsByTagNameNS('*', 'charPr'), n => [
    n.getAttribute('id'), { size: Number(n.getAttribute('height')),
      spacing: Number(children(n, 'spacing')[0]?.getAttribute('hangul')) },
  ]));
}

// Values inherit real print, never the tiny spacer run of a blank line.
// Eligibility and distance are evaluated before any input is inserted.
export function neighboringRuns(pkg, places, tasks, styles = characterStyles(pkg)) {
  const refs = new Map();
  if (!styles.size) return refs;
  const candidates = new Map();
  const locations = new Map();
  const scope = at => [at.section ?? 0, at.where ?? 'body', at.table ?? 'p'].join('/');
  function refOf(place) {
    const run = children(place.unit.p, 'run').find(r => children(r, 't').length) ?? children(place.unit.p, 'run').at(-1);
    return run?.getAttribute('charPrIDRef');
  }
  for (const p of places.values()) {
    if (p) locations.set(scope(p.at), (locations.get(scope(p.at)) ?? 0) + 1);
    if (!p?.unit.p || p.readOnly || !p.text.trim() || p.human) continue;
    if (p.approved?.some(f => f.action === 'omit') || /^\s*(?:※|■|￭|\d+\s*(?:㎜|mm)\s*×)/iu.test(p.text)) continue;
    const ref = refOf(p);
    const style = styles.get(ref);
    if (!style || style.size < 800 || Math.abs(style.spacing) > 12) continue;
    const group = scope(p.at);
    if (!candidates.has(group)) candidates.set(group, []);
    candidates.get(group).push({ at: p.at, ref, size: style.size });
  }
  const groups = new Map();
  for (const { field, place } of tasks) {
    if (!place || place.text.trim() || field.action !== 'put') continue;
    const old = styles.get(refOf(place));
    const at = place.at;
    const group = scope(at);
    if (!candidates.has(group)) continue;
    const sameCell = at.table !== undefined && field.kind === 'body' && old?.size >= 1000;
    const key = sameCell ? group + '/body' : group;
    if (!groups.has(key)) {
      // The map permits one body. Its prepared style may only be
      // replaced by print belonging to the same cell.
      const options = candidates.get(group);
      groups.set(key, { targets: [], locations: locations.get(group), options: sameCell
        ? options.filter(o => o.at.row === at.row && o.at.col === at.col) : options });
    }
    groups.get(key).targets.push({ field, at, old });
  }
  for (const { options, targets, locations } of groups.values()) {
    if (!options.length) continue;
    nearestPrint(options, targets, locations);
    for (const { field, old, best } of targets) {
      if (best && (!old || (Math.abs(old.spacing) > 12 && best.size >= old.size) ||
          (old.size <= 1000 && old.size < best.size * 0.8))) {
        refs.set(field.key, best.ref);
      }
    }
  }
  return refs;
}

const paragraphStyles = new WeakMap();

function styleIndex(pkg) {
  if (paragraphStyles.has(pkg)) return paragraphStyles.get(pkg);
  const name = 'Contents/header.xml';
  const result = { styles: new Map(), counts: new Map(), next: 0 };
  if (pkg.names().includes(name)) {
    for (const node of Array.from(pkg.xml(name).getElementsByTagNameNS('*', 'paraPr'))) {
      const id = node.getAttribute('id');
      if (!result.styles.has(id)) result.styles.set(id, node);
      result.next = Math.max(result.next, Number(id) + 1);
      const owner = node.parentNode;
      result.counts.set(owner, (result.counts.get(owner) ?? 0) + 1);
    }
  }
  paragraphStyles.set(pkg, result);
  return result;
}

// A shared style can also belong to a title. Clone it for the body only.
function bodyStyle(pkg, p, touched, spreadOnly = false, added = false) {
  const name = 'Contents/header.xml';
  const ref = p.getAttribute('paraPrIDRef');
  if (!ref) return ref;
  const index = styleIndex(pkg);
  const original = index.styles.get(ref);
  const alignment = original && children(original, 'align')[0]?.getAttribute('horizontal');
  const alignLeft = alignment && !['LEFT', 'JUSTIFY'].includes(alignment);
  const wrap = added && original && children(original, 'breakSetting')[0];
  if (!alignLeft && !wrap) return ref;
  if (spreadOnly && !['DISTRIBUTE', 'DISTRIBUTE_SPACE'].includes(alignment)) return ref;
  const copy = original.cloneNode(true);
  const id = String(index.next++);
  copy.setAttribute('id', id);
  if (alignLeft) children(copy, 'align')[0].setAttribute('horizontal', 'LEFT');
  if (wrap) children(copy, 'breakSetting')[0].setAttribute('breakNonLatinWord', 'BREAK_WORD');
  const list = original.parentNode;
  list.appendChild(copy);
  index.styles.set(id, copy);
  index.counts.set(list, index.counts.get(list) + 1);
  list.setAttribute('itemCnt', String(index.counts.get(list)));
  touched.add(name);
  return id;
}

// Suppress the four sides of the dashed instruction box, including the
// matching strokes in its three neighbors. The title keeps its solid rule.
function clearInstructionFrame(index) {
  for (const [row, col, style] of [[10, 2, '26'], [11, 0, '40'], [11, 2, '40'], [11, 9, '40']]) {
    const cell = index.nodes.get(addressKey({ table: 0, row, col }))?.p.parentNode.parentNode;
    if (cell?.localName !== 'tc') mismatch();
    cell.setAttribute('borderFillIDRef', style);
  }
}

function hideEditingFrame(index, removed) {
  const keys = Array.from({ length: 9 }, (_, i) => '0/body/p/' + (19 + i));
  if (!keys.every(k => removed.has(k))) mismatch();
  const rect = index.nodes.get(keys[0]).p.parentNode.parentNode.parentNode;
  if (rect.localName !== 'rect' || rect.getAttribute('id') !== '1267674539') mismatch();
  if (keys.some(k => index.nodes.get(k).p.parentNode.parentNode.parentNode !== rect)) mismatch();
  const [line] = children(rect, 'lineShape');
  if (line?.getAttribute('style') !== 'DASH') mismatch();
  line.setAttribute('style', 'NONE');
}

function omittedLayout(places, index, changes) {
  const removed = new Set(changes.filter(c => c.action === 'omit').map(c => addressKey(c.at)));
  for (const key of removed) {
    const rule = places.get(key).review;
    if (rule?.excluded === 'instruction') clearInstructionFrame(index);
    if (rule?.excluded === 'frame' && key === '0/body/p/19') hideEditingFrame(index, removed);
    if (rule?.excluded === 'notes' && rule.form === 'F0620' &&
        removed.has('0/body/t/0/14/0/0') && removed.has('0/body/t/0/14/0/1')) {
      // The final blank belonged to the instruction sheet.
      index.nodes.get('0/body/t/0/14/0/2').p.setAttribute('pageBreak', '0');
    }
  }
}

function addBody(unit, field, before, lines, style, addedStyle, continuation = 0) {
  if (continuation) {
    const ps = children(unit.p.parentNode, 'p');
    const first = ps.indexOf(unit.p) + 1;
    for (const p of ps.slice(first, first + Math.min(continuation, lines.length - 1))) {
      if (p.textContent || children(p, 'run').some(run => children(run).some(el => el.localName !== 't'))) mismatch();
      p.parentNode.removeChild(p);
    }
  }
  if (field.action === 'append') {
    addParagraphs(unit.p, lines, addedStyle);
    return [before, ...lines];
  }
  const [first, ...rest] = lines;
  const [edit] = ranges(field, before, first);
  replaceRange(unit, edit.start, edit.end, edit.value);
  if (style) unit.p.setAttribute('paraPrIDRef', style);
  addParagraphs(unit.p, rest, addedStyle);
  return [before.slice(0, edit.start) + edit.value + before.slice(edit.end), ...rest];
}

function fitWarning(pkg, unit, field, text, findings, styles = characterStyles(pkg)) {
  const cell = unit.p.parentNode?.parentNode;
  if (cell?.localName !== 'tc') return;
  const [size] = children(cell, 'cellSz');
  const width = Number(size?.getAttribute('width'));
  const height = Number(size?.getAttribute('height'));
  if (!(width > 0 && height > 0)) return;
  const ref = children(unit.p, 'run').at(-1)?.getAttribute('charPrIDRef');
  const font = styles.get(ref)?.size || 1000;
  const lines = Array.isArray(text) ? text : [text];
  const needed = lines.reduce((total, line) => {
    const units = Array.from(line).reduce((n, c) => n + (c.codePointAt(0) < 128 ? 0.5 : 1), 0);
    return total + Math.ceil(units * font / width);
  }, 0);
  if (needed > Math.max(1, Math.floor(height / font))) {
    findings.push(finding('form-length', field.key, '칸에 비해 내용이 깁니다. 미리보기에서 확인하십시오.'));
  }
}

// HWPX stores an intentional line break as a control inside hp:t.
function insertLineBreaks(p) {
  for (const run of children(p, 'run')) for (const t of children(run, 't')) {
    for (const n of Array.from(t.childNodes)) {
      if (n.nodeType !== 3 || !n.data.includes('\n')) continue;
      const [first, ...lines] = n.data.split('\n');
      n.data = first;
      const next = n.nextSibling;
      for (const line of lines) {
        t.insertBefore(element(p, 'lineBreak'), next);
        t.insertBefore(p.ownerDocument.createTextNode(line), next);
      }
    }
  }
}

// Cached baseline positions depend on every paragraph in the flow.
export function clearChangedLines(tasks, index) {
  const changed = new Set(tasks.map(({ field }) => index.nodes.get(addressKey(field.at)).p));
  for (const parent of new Set([...changed].map(p => p.parentNode))) {
    for (const flow of paragraphFlows(parent)) {
      if (!flow.some(p => changed.has(p))) continue;
      for (const p of flow) {
        const caches = children(p, 'linesegarray');
        if (caches.length > 32) {
          throw new DocError('too-large', '한 문단에 줄 배치 정보가 32개를 넘습니다. 원본 서식을 다시 저장하십시오.');
        }
        for (const cache of caches) p.removeChild(cache);
      }
    }
  }
}

function applyTask(task, index, current, pkg, findings, touched, refs, styles) {
  const { field, value } = task;
  const key = addressKey(field.at);
  const unit = index.nodes.get(key);
  const before = current.get(key);
  if (!unit || typeof before !== 'string') mismatch();
  if (!before.trim() && field.action === 'put') {
    const ref = refs.get(field.key);
    if (ref) for (const run of children(unit.p, 'run')) run.setAttribute('charPrIDRef', ref);
    if (field.kind !== 'body') {
      const style = bodyStyle(pkg, unit.p, touched, true);
      if (style) unit.p.setAttribute('paraPrIDRef', style);
    }
  }
  let text = before;
  const action = field.kind === 'body' ? 'body' : field.action;
  if (action === 'body') {
    const append = field.action === 'append';
    const base = append ? null : bodyStyle(pkg, unit.p, touched);
    const added = append || value.length > 1 ? bodyStyle(pkg, unit.p, touched, false, true) : null;
    text = addBody(unit, field, before, value, base, added, task.place.review?.continuation);
  } else {
    for (const edit of ranges(field, before, value, task.position, task.place)) {
      replaceRange(unit, edit.start, edit.end, edit.value);
      text = text.slice(0, edit.start) + edit.value + text.slice(edit.end);
    }
  }
  if (field.multiLine && value.includes('\n')) insertLineBreaks(unit.p);
  current.set(key, text);
  if (action !== 'omit' && action !== 'check') fitWarning(pkg, unit, field, text, findings, styles);
  const change = { key: field.key, at: field.at, action, before, text };
  if (field.find) change.find = field.find;
  if (field.at.section) change.offset = unit.offset;
  return { change, name: unit.name };
}

let renderer;
async function pageRenderer() {
  const { dir } = runtimeStatus();
  const module = await loadDependency('@rhwp/core', dir);
  const wasm = await readFile(join(dir, 'node_modules/@rhwp/core/rhwp_bg.wasm'));
  return openRhwp({ module, wasm });
}

// Transform the four corners, including scaled/rotated text and nested groups.
export function matrix(parent, transforms) {
  let current = parent;
  let cursor = 0;
  while (cursor < transforms.length) {
    const open = transforms.indexOf('(', cursor);
    if (open < 0) break;
    const close = transforms.indexOf(')', open + 1);
    if (close < 0) break;
    const name = transforms.slice(cursor, open).trim();
    cursor = close + 1;
    if (open + 1 === close) continue;
    const nums = transforms.slice(open + 1, close).trim().split(/[ ,]+/u).map(Number);
    const [x, y] = nums;
    let local;
    if (name === 'translate') local = [1, 0, 0, 1, x, y ?? 0];
    else if (name === 'scale') local = [x, 0, 0, y ?? x, 0, 0];
    else if (name === 'matrix') local = nums;
    else if (name === 'rotate') {
      const cos = Math.cos(x * Math.PI / 180);
      const sin = Math.sin(x * Math.PI / 180);
      const cx = y ?? 0;
      const cy = nums[2] ?? 0;
      local = [cos, sin, -sin, cos, cx * (1 - cos) + cy * sin, cy * (1 - cos) - cx * sin];
    } else throw new Error('Unsupported transform');
    const [a, b, c, d, e, f] = current;
    const [u, v, w, h, dx, dy] = local;
    current = [a * u + c * v, b * u + d * v, a * w + c * h, b * w + d * h,
      a * dx + c * dy + e, b * dx + d * dy + f];
  }
  return current;
}

// Prefer exact cells when there are enough copies. For the remaining
// values, match all needles together (Aho-Corasick), not once per edit.
// A hit records only the first occurrence in each cell. Stop collecting
// a value once all possible requests for it have a matching cell.
function locateCells(cells, counts, frequency) {
  const exact = new Map();
  for (const cell of cells) {
    if (!counts.has(cell.text)) continue;
    if (!exact.has(cell.text)) exact.set(cell.text, []);
    exact.get(cell.text).push({ cell, start: 0 });
  }
  const matches = new Map();
  const root = { next: new Map() };
  for (const [word, limit] of counts) {
    if ((exact.get(word)?.length ?? 0) >= (frequency.get(word) ?? 1)) {
      matches.set(word, exact.get(word));
      continue;
    }
    let state = root;
    for (let i = 0; i < word.length; i++) {
      const ch = word[i];
      if (!state.next.has(ch)) state.next.set(ch, { next: new Map() });
      state = state.next.get(ch);
    }
    state.length = word.length;
    state.limit = limit;
    state.hits = [];
    matches.set(word, state.hits);
  }
  if (!root.next.size) return matches;
  const queue = [root];
  for (let i = 0; i < queue.length; i++) {
    const parent = queue[i];
    for (const [ch, node] of parent.next) {
      let suffix = parent.fail;
      while (suffix && !suffix.next.has(ch)) suffix = suffix.fail;
      node.fail = suffix?.next.get(ch) ?? root;
      node.output = node.fail.hits ? node.fail : node.fail.output;
      queue.push(node);
    }
  }
  function pending(node, cell) {
    const first = node;
    while (node && (node.last === cell || node.hits.length >= node.limit)) {
      node = node.last === cell ? node.skip : node.output;
    }
    if (first && first !== node) {
      first.last = cell;
      first.skip = node;
    }
    return node;
  }
  for (const cell of cells) {
    let state = root;
    const text = cell.text;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      while (state !== root && !state.next.has(ch)) state = state.fail;
      state = state.next.get(ch) ?? root;
      let hit = pending(state.hits ? state : state.output, cell);
      while (hit) {
        hit.hits.push({ cell, start: i + 1 - hit.length });
        hit.last = cell;
        hit.skip = pending(hit.output, cell);
        hit = hit.skip;
      }
    }
  }
  return matches;
}

// The glyph spans are in source order, including zero-width spans.
// Build an offset index lazily for cells containing a requested value.
function partRange(cell, start, end, indices) {
  if (!indices.has(cell)) {
    const first = new Uint32Array(cell.text.length);
    let offset = 0;
    for (let i = 0; i < cell.parts.length; i++) {
      const stop = Math.min(cell.text.length, cell.parts[i].end);
      while (offset < stop) first[offset++] = i;
    }
    indices.set(cell, first);
  }
  let i = indices.get(cell)[start];
  const result = [];
  for (; i < cell.parts.length && cell.parts[i].start < end; i++) {
    if (cell.parts[i].end > start) result.push(cell.parts[i]);
  }
  return result;
}

// rhwp emits a clip rectangle for each cell. Test the glyphs against the
// rendered rectangle, not a guessed row height: rows may grow or change page.
export function cellOverflows(cells, changes, page) {
  const result = [];
  const occurrences = new Map();
  let inOrder = changes.filter(c => c.at.table !== undefined);
  for (const key of ['p', 'col', 'row', 'table', 'section']) {
    inOrder = numericOrder(inOrder, c => c.at[key] ?? 0);
  }
  const frequency = new Map();
  const counts = new Map();
  const requests = [];
  const indices = new WeakMap();
  function request(line) {
    const value = compact(line);
    if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
    return { line, value };
  }
  for (const change of inOrder) {
    if (typeof change.text === 'string') {
      const key = compact(change.text);
      frequency.set(key, (frequency.get(key) ?? 0) + 1);
    }
    if (change.action === 'omit' || change.action === 'check') continue;
    const lines = Array.isArray(change.text) ? change.text : [change.text];
    const together = lines.length > 1 ? request(compact(lines.join(''))) : null;
    requests.push({ change, together, parts: lines.map(request) });
  }
  const locations = locateCells(cells, counts, frequency);
  for (const { change, together, parts: lines } of requests) {
    const fragments = together && locations.get(together.value)?.length ? [together] : lines;
    for (const { line, value } of fragments) {
      if (!value || line === change.before) continue;
      const candidates = locations.get(value);
      if (!candidates?.length) continue;
      const rank = occurrences.get(value) ?? 0;
      occurrences.set(value, rank + 1);
      const { cell, start } = candidates[rank % candidates.length];
      const parts = partRange(cell, start, start + value.length, indices);
      let delta = 0;
      let side = 'right';
      const baselines = new Map();
      function exceed(amount, edge) {
        if (amount > delta) {
          delta = amount;
          side = edge;
        }
      }
      for (const p of parts) {
        exceed(cell.x - p.x, 'left');
        exceed(p.x + p.w - cell.x - cell.w, 'right');
        exceed(cell.y - p.y, 'top');
        exceed(p.y + p.h - cell.y - cell.h, 'bottom');
        const baseline = Math.round(p.y + p.h * 0.85);
        baselines.set(baseline, Math.max(p.h, baselines.get(baseline) ?? 0));
      }
      let minimum = 0;
      for (const y of baselines.keys()) minimum = Math.min(minimum, y);
      const ys = numericOrder([...baselines.keys()], y => y - minimum);
      for (let i = 1; i < ys.length; i++) {
        const step = ys[i] - ys[i - 1];
        const height = Math.min(baselines.get(ys[i]), baselines.get(ys[i - 1]));
        if (step > height / 2) exceed(height - step, 'overlap');
      }
      if (delta > 1) {
        result.push({ page: page + 1, field: change.key, side, px: Math.ceil(delta), cell: true });
        break;
      }
    }
  }
  return result;
}

function pageBounds(doc, page, changes) {
  const cells = new Map();
  const root = parseXml(doc.svg(page)).documentElement;
  const width = Number(root.getAttribute('width'));
  const height = Number(root.getAttribute('height'));
  if (!(width > 0 && height > 0)) throw new Error('No page bounds');
  const outside = { left: 0, right: 0, top: 0, bottom: 0 };
  let ink = false;
  let letters = 0;
  const rows = new Set();
  function point(m, x, y) {
    const px = m[0] * x + m[2] * y + m[4];
    const py = m[1] * x + m[3] * y + m[5];
    if (!Number.isFinite(px + py)) throw new Error('Invalid page coordinates');
    outside.left = Math.max(outside.left, -px);
    outside.right = Math.max(outside.right, px - width);
    outside.top = Math.max(outside.top, -py);
    outside.bottom = Math.max(outside.bottom, py - height);
  }
  function visit(node, parent, definition = false, cell) {
    const tag = node.localName;
    const m = matrix(parent, node.getAttribute('transform') ?? '');
    const clip = /url\(#(cell-clip-\d+)\)/u.exec(node.getAttribute('clip-path') ?? '');
    if (clip) cell = cells.get(clip[1]);
    const number = name => parseFloat(node.getAttribute(name) ?? '0') || 0;
    if (tag === 'svg' && node !== root) {
      // A bitmap can have a much larger intrinsic size than its SVG viewport.
      const x = number('x');
      const y = number('y');
      point(m, x, y);
      point(m, x + number('width'), y + number('height'));
      ink = true;
      return;
    }
    if (tag === 'defs' || tag === 'clipPath') definition = true;
    if (tag === 'line' && !definition) {
      point(m, number('x1'), number('y1'));
      point(m, number('x2'), number('y2'));
      ink = true;
    } else if (tag === 'rect' || tag === 'text' || tag === 'image') {
      // Include borderless table cells, even when their clip hides all ink.
      if (definition && !node.parentNode.getAttribute('id')?.startsWith('cell-clip-')) return;
      let x = number('x');
      let y = number('y');
      let w = number('width');
      let h = number('height');
      if (tag === 'text') {
        const value = node.textContent;
        if (!value.trim()) return;
        if (!definition) {
          letters += value.replace(/\s/gu, '').length;
          rows.add(Math.round(m[1] * x + m[3] * y + m[5]));
        }
        h = number('font-size');
        y -= h * 0.85;
        w = number('textLength') || Array.from(value).reduce((n, c) => n + (c.codePointAt(0) > 0x10ff ? h : h / 2), 0);
        // Ask the layout engine for exact advances near the page edge.
        if (m[0] * (x + w) + m[4] > width - h && !m[1] && !m[2] && m[0] > 0) {
          const hit = doc.find(value).find(r => r.page === page && Math.abs(r.x - (m[0] * x + m[4])) < 2 &&
            Math.abs(r.y - (m[3] * y + m[5])) < h);
          if (hit) w = hit.w / m[0];
        }
      }
      if (definition && tag === 'rect') {
        cells.set(node.parentNode.getAttribute('id'), { x, y, w, h, text: '', parts: [] });
      } else if (cell && tag === 'text' && !m[1] && !m[2]) {
        const start = cell.text.length;
        cell.text += node.textContent.replace(/\s/gu, '');
        cell.parts.push({ start, end: cell.text.length, x: x * m[0] + m[4], y: y * m[3] + m[5], w: w * m[0], h: h * m[3] });
      }
      if (!definition && (tag !== 'rect' || node.getAttribute('stroke') ||
          (node.getAttribute('fill') && !/^(?:#fff(?:fff)?|white|none)$/iu.test(node.getAttribute('fill'))))) ink = true;
      for (const a of [x, x + w]) for (const b of [y, y + h]) point(m, a, b);
    } else if (['path', 'polygon', 'circle', 'ellipse', 'polyline'].includes(tag) && !definition) ink = true;
    for (const child of children(node)) visit(child, m, definition, cell);
  }
  visit(root, [1, 0, 0, 1, 0, 0]);
  return { outside, ink, letters, cells: [...cells.values()], rows: rows.size, clipped: cellOverflows([...cells.values()], changes, page) };
}

function baseline(part) {
  return part.y + part.h * 0.85;
}

// The left column identifies the pair even if the whole table moved.
// Locate glyphs within the right cell in source order, including duplicates.
function measuredColumns(pages, labels) {
  const text = labels.join('');
  for (const cells of pages) {
    const names = cells.find(c => c.text === text);
    if (!names) continue;
    const values = cells.find(c => Math.abs(c.x - names.x - names.w) < 1 && Math.abs(c.y - names.y) < 1);
    if (!values) continue;
    let offset = 0;
    let cursor = 0;
    const lines = labels.map(label => {
      const start = offset;
      offset += label.length;
      while (cursor < names.parts.length && names.parts[cursor].end <= start) cursor++;
      const part = names.parts[cursor];
      return label && part?.start <= start ? part : undefined;
    });
    return { lines, values };
  }
}

// Compare the relative baselines, not the absolute height of the table.
// For a prepared blank the matching label supplies the baseline, calibrated
// by the preprinted text in the same pair of columns.
export function alignmentProblem(pair, before, after, changes, wraps) {
  const { fields, labels, original } = pair;
  const left = measuredColumns(before, labels);
  const right = measuredColumns(after, labels);
  const byKey = new Map();
  for (const change of changes) if (!byKey.has(change.key)) byKey.set(change.key, change);
  const edits = fields.map(place => {
    const field = place.approved.find(f => f.kind && f.kind !== 'human');
    const change = byKey.get(field.key);
    const p = place.at.p;
    const limit = 1 + (field.kind === 'body' ? place.review?.continuation ?? 0 : 0);
    return { field, change, p, limit };
  }).filter(item => item.change);
  if (!edits.length) return;
  const main = edits.find(item => item.field.kind === 'body') ?? edits[0];
  const message = ({ field, limit }) => field.label + '(' + field.key + ') 항목은 줄바꿈을 반영해 배치한 뒤 ' + limit +
    '줄까지 들어갑니다. 왼쪽 항목명과 오른쪽 내용의 높이가 맞지 않습니다.';
  if (!left || !right) return message(main);
  const origin = original.findIndex((value, p) => left.lines[p] && value.trim());
  const shift = origin < 0 || !left.values.parts.length ? 0 :
    baseline(left.values.parts[0]) - baseline(left.lines[origin]);
  let offset = 0;
  let moved = false;
  const byLine = new Map(edits.map(item => [item.p, item]));
  const indices = new WeakMap();
  for (let p = 0; p < labels.length; p++) {
    const edit = byLine.get(p);
    const filled = edit?.change.text ?? original[p];
    const content = compact(Array.isArray(filled) ? filled.join('') : filled);
    if (!content) continue;
    const start = offset;
    offset += content.length;
    if (!right.values.text.startsWith(content, start)) return message(edit ?? main);
    const parts = partRange(right.values, start, offset, indices);
    if (!parts.length) return message(edit ?? main);
    const rows = new Set(parts.map(part => Math.round(baseline(part))));
    if (edit && (rows.size > edit.limit || (Array.isArray(filled) && filled.length > edit.limit))) return message(edit);
    if (edit?.field.kind === 'body' && rows.size > filled.length) {
      wraps?.set(edit.change, rows.size - filled.length);
    }
    if (!left.lines[p]) continue;
    const delta = baseline(parts[0]) - baseline(right.lines[p]);
    if (Math.abs(delta - shift) > 1) moved = true;
  }
  if (moved) return message(main);
}

async function parallelChecks(map, original, changes) {
  if (!map || !original || !changes.length) return [];
  const touched = new Set(changes.map(c => c.key));
  if (!map.fields.some(f => f.at.p > 0 && f.kind !== 'human') ||
      !map.fields.some(f => f.at.table !== undefined && touched.has(f.key))) return [];
  const { content } = await readHwpxContent(original);
  return parallelColumns(placesOf(content));
}

function longestChange(changes) {
  let size = -1;
  let key = '';
  for (const change of changes) {
    if (change.action === 'omit' || change.action === 'check') continue;
    const lines = Array.isArray(change.text) ? change.text : [change.text];
    const n = lines.join('').length - change.before.length + (change.find?.length ?? 0) + 35 * (lines.length - 1);
    if (n > size) {
      key = change.key;
      size = n;
    }
  }
  return key;
}

/**
 * @param {Uint8Array} hwpx
 * @param {{changes?:Change[],map?:FieldMap,original?:Uint8Array}} [context]
 * @returns {Promise<{ok:boolean,reasons:string[],overflow:object[],emptyPages:number[],titleOnlyPages:number[],pages:number}>}
 */
export async function checkFormPages(hwpx, { changes = [], map, original } = {}, wraps = undefined) {
  let doc;
  let pages = 0;
  const overflow = [];
  const emptyPages = [];
  const titleOnlyPages = [];
  const reasons = [];
  const field = longestChange(changes);
  const label = map?.fields.find(f => f.key === field)?.label;
  const place = label ? label + '(' + field + ')' : field || '서식';
  try {
    // This entry is also called directly, without a prior form inspection.
    checkStructure(readZip(hwpx));
    if (original && original !== hwpx) checkStructure(readZip(original));
    renderer ??= pageRenderer();
    const engine = await renderer;
    doc = engine.open(hwpx);
    pages = doc.pages;
    if (!pages) throw new Error('Missing page');
    const pairs = await parallelChecks(map, original, changes);
    const rendered = [];
    const blank = [];
    let originalPages;
    let originalFirst;
    // A table that moves in one piece can leave only the title on page 1.
    function compareOriginal() {
      if (!original || originalPages !== undefined) return;
      const source = engine.open(original);
      try {
        originalPages = source.pages;
        if (pairs.length) {
          for (let i = 0; i < source.pages; i++) blank.push(pageBounds(source, i, []).cells);
        }
        if (pages > originalPages) originalFirst = pageBounds(source, 0, []);
      } finally {
        source.close();
      }
    }
    for (let i = 0; i < pages; i++) {
      const { outside, ink, clipped, letters, rows, cells } = pageBounds(doc, i, changes);
      if (pairs.length) rendered.push(cells);
      if (i === 0 && pages > 1 && ink && letters <= 50 && rows <= 3) {
        compareOriginal();
        if (originalFirst && originalFirst.letters > Math.max(letters * 3, 30) && originalFirst.rows > rows + 2) {
          titleOnlyPages.push(1);
          reasons.push(place + ' 항목을 줄이십시오. 1쪽에 제목만 남고 본문이 다음 쪽으로 밀렸습니다.');
        }
      }
      for (const hit of clipped) {
        const name = map?.fields.find(f => f.key === hit.field)?.label ?? hit.field;
        const reason = hit.side === 'overlap' ? '줄이 ' + hit.px + 'px 겹칩니다.' : '내용이 칸을 ' + hit.px + 'px 넘었습니다.';
        overflow.push(hit);
        reasons.push((i + 1) + '쪽 ' + name + '(' + hit.field + ') 항목을 줄이십시오. ' + reason);
      }
      if (!ink) {
        compareOriginal();
        if (!original || pages > originalPages) {
          emptyPages.push(i + 1);
          reasons.push(place + ' 항목 뒤에 빈 쪽이 있습니다. ' + (i + 1) + '쪽을 확인하십시오.');
        }
      }
      for (const [side, delta] of Object.entries(outside)) {
        if (delta < 0.01) continue;
        const px = Math.ceil(delta);
        const edge = { bottom: '아래', top: '위', left: '왼쪽', right: '오른쪽' }[side];
        overflow.push({ page: i + 1, field, px, side });
        reasons.push(place + ' 항목을 줄이십시오. ' + (i + 1) + '쪽 ' + edge + ' 경계를 ' + px + 'px 넘었습니다.');
      }
    }
    for (const pair of pairs) {
      compareOriginal();
      const issue = alignmentProblem(pair, blank, rendered, changes, wraps);
      if (issue) reasons.push(issue);
    }
  } catch (error) {
    if (error?.code === 'too-large') throw error;
    reasons.push(place + ' 항목의 쪽 경계를 확인할 수 없습니다.');
  } finally {
    doc?.close();
  }
  return { ok: reasons.length === 0, reasons, overflow, emptyPages, titleOnlyPages, pages };
}

// The draft has nine unused continuation slots in the body cell. A
// wrapped title can consume one of them even with short body paragraphs.
async function useDraftSpace(pkg, index, places, context) {
  const body = context.changes.find(c => c.action === 'body');
  if (!body || !context.changes.some(c => c.key === 'title')) return null;
  const rule = places.get(addressKey(body.at))?.review;
  if (rule?.form !== 'F0620' || !(body.text.length <= rule.continuation)) return null;
  const key = addressKey({ ...body.at, p: body.text.length });
  const unit = index.nodes.get(key);
  if (!unit || places.get(key)?.text !== '' || unit.p.textContent ||
      children(unit.p, 'run').some(r => children(r).some(n => n.localName !== 't'))) return null;
  unit.p.parentNode.removeChild(unit.p);
  pkg.setXml(unit.name, pkg.xml(unit.name));
  const bytes = pkg.save();
  const pages = await checkFormPages(bytes, context);
  if (!pages.ok || pages.pages !== 1) return null;
  body.extraBlank = true;
  return { bytes, pages };
}

// With a floating table, P2 and Word compare the offset to the first
// line height to determine reading order. The package drops stale wraps
// on editing. Rebuild a single line only when the new text still fits.
function anchorLine(task, index) {
  if (task.field.action !== 'append' || task.field.kind === 'body') return null;
  const unit = index.nodes.get(addressKey(task.field.at));
  const [layout] = children(unit.p, 'linesegarray');
  if (!layout) return null;
  const lines = children(layout, 'lineseg');
  if (lines.length !== 1 || lines[0].getAttribute('textpos') !== '0') return null;
  const height = Number(lines[0].getAttribute('vertsize'));
  for (const run of children(unit.p, 'run')) {
    for (const table of children(run, 'tbl')) {
      const [pos] = children(table, 'pos');
      if (table.getAttribute('textWrap') !== 'TOP_AND_BOTTOM' || pos?.getAttribute('treatAsChar') !== '0' ||
          pos.getAttribute('vertRelTo') !== 'PARA' || pos.getAttribute('vertAlign') !== 'TOP') continue;
      const offset = Number(pos.getAttribute('vertOffset'));
      if (offset > 0 && offset < height) return { unit, layout, height, field: task.field };
    }
  }
  return null;
}

async function measuredPackage(pkg, anchors, current) {
  const bytes = pkg.save();
  if (!anchors.length) return bytes;
  checkStructure(readZip(bytes), pkg);
  renderer ??= pageRenderer();
  const doc = (await renderer).open(bytes);
  const updated = new Set();
  try {
    for (const { unit, layout, height, field } of anchors) {
      const line = children(layout, 'lineseg')[0];
      const width = Number(line.getAttribute('horzsize'));
      const hits = doc.find(current.get(addressKey(field.at)).trim());
      // SVG units are 1/96 inch and HWPUNIT is 1/7200 inch.
      if (!hits.length || hits.some(r => r.w * 75 > width || r.h * 75 > height + 8)) {
        throw new DocError('model-invalid', field.label + ' 항목은 표 아래 한 줄에 들어가도록 줄이십시오.',
          { field: field.key });
      }
      // The starting offset, available width and base line are unchanged.
      // No saved wrap positions from a previous multi-line text are reused.
      unit.p.appendChild(layout);
      updated.add(unit.name);
    }
  } finally {
    doc.close();
  }
  // setXml has invalidated the old line layouts. Serialize the measured
  // single-line anchors once, without changing any other package entry.
  const entries = readZip(bytes);
  for (const name of updated) entries.set(name, new TextEncoder().encode(writeXml(pkg.xml(name))));
  return packHwpx(entries);
}

function allowPageBreaks(tasks, index, touched) {
  let changed = false;
  for (const { field } of tasks) {
    if (['omit', 'check'].includes(field.action)) continue;
    const unit = index.nodes.get(addressKey(field.at));
    for (let n = unit.p.parentNode; n; n = n.parentNode) {
      if (n.localName !== 'tbl' || n.getAttribute('pageBreak') !== 'NONE') continue;
      n.setAttribute('pageBreak', 'CELL');
      touched.add(unit.name);
      changed = true;
    }
  }
  return changed;
}

// Scrub only the output DOM. Keep empty elements, type attributes and
// unrelated metadata, including repeated properties in their original order.
function clearPeople(pkg) {
  const file = 'Contents/content.hpf';
  if (!pkg.names().includes(file)) return false;
  const doc = pkg.xml(file);
  let changed = false;
  function clear(node, metadata, personal) {
    if (node.nodeType === 1) {
      personal ||= metadata && personProperty(node);
      metadata ||= node.localName === 'metadata';
      if (personal) {
        for (const attr of node.attributes) {
          if (!personAttribute(attr) || !attr.value) continue;
          attr.nodeValue = attr.value = '';
          changed = true;
        }
      }
    } else if (personal && (node.nodeType === 3 || node.nodeType === 4) && node.data) {
      // Do not remove a sequence of sibling nodes one by one in xmldom.
      node.replaceData(0, node.length, '');
      changed = true;
    }
    for (let child = node.firstChild; child; child = child.nextSibling) clear(child, metadata, personal);
  }
  clear(doc.documentElement, false, false);
  if (changed) pkg.setXml(file, doc);
  return changed;
}

/**
 * @param {{hwpx:Uint8Array,map:FieldMap,values?:Record<string,Value>,body?:Block[]}} input
 * @returns {Promise<{bytes:Uint8Array,changes:Change[],open:string[],findings:Finding[],pages:object}>}
 */
export async function fillForm({ hwpx, map, values = {}, body = [] }) {
  const { pkg, before, index, places, current, map: bound, shipped, origin } = await inspectMap(hwpx, map);
  if (!values || typeof values !== 'object' || Array.isArray(values) || !Array.isArray(body)) invalid();
  for (const value of Object.values(values)) checkValueSize(value);
  for (const block of body) checkValueSize(block?.text);
  if (unsafeText(values) || unsafeText(body)) invalid();
  checkValues(bound, values);
  if (!shipped && (signatureValue(values) || body.some(b => signatureValue(b?.text)))) humanOnly();
  const open = new Set();
  const findings = [];
  const changes = [];
  const touched = new Set();
  const tasks = plan(bound, values, body, places, open, findings, origin);
  const source = formLayout(pkg, index);
  const scrubbed = clearPeople(pkg);
  const styles = tasks.length ? characterStyles(pkg) : new Map();
  const refs = neighboringRuns(pkg, places, tasks, styles);
  const anchors = tasks.map(task => anchorLine(task, index)).filter(Boolean);
  clearChangedLines(tasks, index);
  for (const task of tasks) {
    const { change, name } = applyTask(task, index, current, pkg, findings, touched, refs, styles);
    changes.push(change);
    touched.add(name);
  }
  omittedLayout(places, index, changes);
  for (const name of touched) pkg.setXml(name, pkg.xml(name));
  let bytes = touched.size ? await measuredPackage(pkg, anchors, current) : scrubbed ? pkg.save() : hwpx;
  const context = { changes, map: bound, original: hwpx };
  const wraps = new Map();
  let pages = await checkFormPages(bytes, context, wraps);
  // A paragraph can take several lines. Consume only the corresponding
  // empty continuation paragraphs in the reviewed pair of columns.
  for (const [body, count] of wraps) {
    const rule = places.get(addressKey(body.at))?.review;
    if (!(count + body.text.length - 1 <= rule?.continuation)) continue;
    for (let i = 0; i < count; i++) {
      const key = addressKey({ ...body.at, p: body.at.p + body.text.length + i });
      const unit = index.nodes.get(key);
      if (!unit || places.get(key)?.text !== '' || unit.p.textContent ||
          children(unit.p, 'run').some(r => children(r).some(n => n.localName !== 't'))) mismatch();
      unit.p.parentNode.removeChild(unit.p);
    }
    body.wrapped = count;
    const name = index.nodes.get(addressKey(body.at)).name;
    pkg.setXml(name, pkg.xml(name));
    bytes = await measuredPackage(pkg, anchors, current);
    pages = await checkFormPages(bytes, context);
  }
  if (pages.overflow.some(o => !o.cell) && allowPageBreaks(tasks, index, touched)) {
    for (const name of touched) pkg.setXml(name, pkg.xml(name));
    const candidate = await measuredPackage(pkg, anchors, current);
    const retry = await checkFormPages(candidate, context);
    if (retry.ok || (!retry.overflow.length && retry.titleOnlyPages?.length) ||
        (retry.overflow.length && !retry.emptyPages.length &&
        Math.max(...retry.overflow.map(o => o.px)) < Math.max(...pages.overflow.map(o => o.px)))) {
      bytes = candidate;
      pages = retry;
    }
  }
  if (pages.pages === 2 && pages.emptyPages.includes(2) && !pages.overflow.length) {
    const compacted = await useDraftSpace(pkg, index, places, context);
    if (compacted) ({ bytes, pages } = compacted);
  }
  for (const message of pages.reasons) {
    const field = changes.find(c => message.includes('(' + c.key + ')'))?.key ?? longestChange(changes);
    findings.push(finding('form-length', field, message));
  }
  const after = touched.size ? (await readHwpxContent(bytes)).content : before;
  const layout = { source, result: formLayout(bytes === hwpx ? pkg : await openHwpx(bytes)) };
  if (!guardForm({ before, after, changes, layout }).ok) {
    throw new DocError('form-damaged', '서식의 인쇄 문구나 표가 바뀌어 파일을 만들지 않았습니다.');
  }
  return { bytes, changes, open: [...open], findings, pages };
}
