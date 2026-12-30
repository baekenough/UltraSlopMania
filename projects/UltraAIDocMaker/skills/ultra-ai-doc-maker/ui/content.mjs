import { blockText } from './state.mjs';

// Keep the model and the submitted answers intact. Replace markers only in display text.
/** @param {string} text @param {Array<{id:string,label:string}>} [questions] */
export function displayText(text, questions = []) {
  if (typeof text !== 'string' || !text.includes('[[q:')) return text;
  return text.replace(/\[\[q:([^\s[\]]+)\]\]/gu, (_, id) => {
    const label = questions.find(item => item.id === id)?.label?.trim();
    return label && !label.includes('[[q:') ? '(' + label + ' 확인 필요)' : '(확인 필요)';
  });
}

// Messages about a form name the field of its map in brackets, for the chat. Readers know only the printed name.
/** @param {string} text @param {Set<string>} [names] */
export function withoutFieldNames(text, names = new Set()) {
  if (typeof text !== 'string') return text;
  return text.replace(/\(([A-Za-z][\w.-]*)\)(?= 항목)/gu, (all, name) =>
    names.has(name) || /^(?:field\d+|[a-z]+[A-Z]\w*)$/.test(name) ? '' : all);
}

/** @param {object} state @param {object} context */
export function fieldNames(state, context) {
  const names = new Set([...state.blocks.keys(), ...(state.checks?.human ?? []).map(place => place.key)]);
  for (const key of context.model?.blocks.keys() ?? []) if (key.startsWith('value:')) names.add(key.slice(6));
  for (const finding of state.checks?.findings ?? []) if (finding.where?.field) names.add(finding.where.field);
  return names;
}

/** A link to a public page, or null if the address is not one. @param {Document} document */
export function webLink(document, label, address) {
  try {
    const url = new URL(address);
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    const link = node(document, 'a', label + ' (새 창)');
    link.href = url.href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.referrerPolicy = 'no-referrer';
    return link;
  } catch {
    return null;
  }
}

/** @param {Document} document @param {string} tag @param {string} text */
export function node(document, tag, text = '', className = '') {
  const element = document.createElement(tag);
  element.textContent = displayText(text);
  if (className) element.className = className;
  return element;
}

/** @param {Document} document @param {object[]} content */
export function readingNodes(document, content) {
  return content.map(part => {
    if (part.kind === 'table') return tableNode(document, part);
    const paragraph = node(document, 'p', part.text);
    if (part.where === 'header') paragraph.setAttribute('aria-label', '머리말');
    if (part.where === 'footer') paragraph.setAttribute('aria-label', '꼬리말');
    return paragraph;
  });
}

function tableNode(document, part) {
  const wrapper = node(document, 'div', '', 'table-wrap');
  wrapper.tabIndex = 0;
  wrapper.setAttribute('role', 'region');
  wrapper.setAttribute('aria-label', '표');
  const table = node(document, 'table');
  const rows = Array.from({ length: part.rows }, () => node(document, 'tr'));
  for (const cell of [...part.cells].sort((a, b) => a.r - b.r || a.c - b.c)) {
    const td = node(document, 'td');
    td.rowSpan = cell.rs;
    td.colSpan = cell.cs;
    td.append(...readingNodes(document, cell.content));
    rows[cell.r].append(td);
  }
  table.append(...rows);
  wrapper.append(table);
  return wrapper;
}

/** @param {object[]} content @returns {string[]} */
export function paragraphs(content) {
  return content.flatMap(part => part.kind === 'p'
    ? [part.text]
    : part.cells.flatMap(cell => paragraphs(cell.content)));
}

// Use the final model for metadata and finding context only. Reading uses the file.
/** @param {string} lines */
export function contextFrom(lines) {
  const blocks = new Map();
  const tables = new Map();
  let header;
  let summary = '';
  let keywords = [];
  let restricted = false;
  for (const line of lines.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const data = JSON.parse(line);
    if (data.t === 'meta') {
      summary = data.summary ?? summary;
      keywords = data.keywords ?? keywords;
      blocks.set('summary', summary);
    } else if (data.t === 'doc') {
      header = { ...header, ...data };
      blocks.set('title', header.title);
    } else if (data.t === 'foot') {
      restricted = ['partial', 'closed'].includes(data.disclosure?.level);
    } else if (data.t === 'value') {
      blocks.set('value:' + data.key, String(data.value));
    } else if (data.t === 'table') {
      tables.set(data.id, data);
    } else if (data.t === 'rows') {
      const table = tables.get(data.id);
      if (table) {
        for (const row of data.rows) table.rows.push(row);
      }
    } else if (data.t === 'del') {
      blocks.delete(data.id);
      tables.delete(data.id);
    } else if (data.t !== 'question' && data.id) {
      blocks.set(data.id, blockText(data));
    }
  }
  for (const table of tables.values()) blocks.set(table.id, blockText(table));
  return { header, summary, keywords, blocks, tables, restricted };
}

/** @param {object} finding */
export function address(finding) {
  const where = finding.where ?? {};
  if (where.field) return 'value:' + where.field;
  return where.block ?? where.path ?? '';
}

/** @param {object} finding @param {object} state @param {object} context */
export function blockFor(finding, state, context) {
  const key = address(finding);
  const place = state.checks?.places?.find(item => item.at === key);
  const known = place?.text || context.model?.blocks.get(key) || state.blocks.get(key);
  if (known && known !== key) return known;
  const paragraph = finding.text && context.paragraphs.find(line => line.includes(finding.text));
  return paragraph || finding.text || finding.message;
}

/** @param {object[]} parts */
export function closingLabels(parts) {
  const table = parts.findLast(part => part.kind === 'table' && part.where === 'body');
  if (!table) return null;
  const cells = table.cells.map(cell => ({
    r: cell.r, c: cell.c, text: paragraphs(cell.content).join('').trim(),
  }));
  const named = label => cells.find(cell => cell.text.replace(/\s/g, '') === label);
  const cooperator = named('협조자');
  const issue = named('시행');
  const receipt = named('접수');
  if (!cooperator || !issue || !receipt || cooperator.r >= issue.r ||
      issue.r !== receipt.r || issue.c >= receipt.c) return null;
  const sender = cells.find(cell => cell.r === 0 && cell.text)?.text;
  const printed = new Set(cells.map(cell => cell.text.replace(/\s/g, '')));
  return { cooperator: cooperator.text, issue: issue.text, receipt: receipt.text, sender, printed };
}
