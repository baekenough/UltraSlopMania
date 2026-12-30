import { LIMITS } from './constants.mjs';
import { validateModel } from './model.mjs';

/** @typedef {import('./types.mjs').DocModel} DocModel */
/** @typedef {import('./types.mjs').Change} Change */
/** @typedef {import('./types.mjs').Problem} Problem */

/**
 * JSON.parse silently keeps the last of two equal keys. Only strings followed
 * by a colon are keys. Their escapes are decoded, so "id" and "\u0069d" are equal.
 * @param {string} text One JSON value. Malformed text gives false and keeps its own error.
 */
export function repeatedKey(text) {
  try {
    JSON.parse(text);
  } catch {
    return false;
  }
  const stack = [];
  for (const [token] of text.matchAll(/[{}]|"(?:[^"\\]|\\.)*"\s*:?/g)) {
    if (token === '{') stack.push(new Set());
    else if (token === '}') stack.pop();
    else if (token.endsWith(':')) {
      const keys = stack.at(-1);
      const key = JSON.parse(token.slice(0, -1));
      if (keys.has(key)) return true;
      keys.add(key);
    }
  }
  return false;
}

/** @param {string} ndjson @returns {number} The first line with a key given twice, or 0. */
export function repeatedRow(ndjson) {
  return ndjson.split('\n').findIndex(row => row.includes(':') && repeatedKey(row)) + 1;
}

function bytes(value) {
  return new TextEncoder().encode(JSON.stringify(value)).length;
}

function blank() {
  return {
    v: 1, type: null, title: '', institution: { name: '', id: null, kind: null },
    form: null, head: { to: [], via: '' }, body: [], attachments: [],
    foot: {
      sender: '', zip: '', address: '', site: '', phone: '', fax: '', email: '',
      cooperators: [], disclosure: null,
    },
    meta: { summary: '', keywords: [] },
    info: { date: '', dept: '', contact: '' },
    questions: [],
  };
}

function refused(reason, field = null) {
  return { type: 'refused', reason, field };
}

function reject(issue) {
  const field = issue.path === '$' ? null : issue.path.split('.').pop().split('[')[0];
  return refused(issue.code, field);
}

function header(model, fields) {
  const { type, title, institution, form } = model;
  const old = { type, title, institution, form };
  const { kind, v, ...patch } = fields;
  const next = { ...old, ...patch };
  if (!next.type) return refused('model-invalid', 'type');
  if (typeof next.institution === 'string') {
    next.institution = { name: next.institution, id: null, kind: kind ?? null };
  } else if (kind !== undefined) {
    if (patch.institution && kind !== patch.institution.kind) return refused('kind-conflict', 'kind');
    next.institution = { ...next.institution, kind };
  }
  if (typeof next.form === 'string') {
    next.form = next.form === form?.id ? form : { id: next.form, values: {} };
  }
  if ((next.type === 'form') !== (next.form !== null)) return refused('model-invalid', 'form');
  return {
    delta: bytes(next) - bytes(old),
    apply() { Object.assign(model, next); },
  };
}

function editList(items, value, after) {
  const index = value.id === undefined ? -1 : items.findIndex(item => item.id === value.id);
  if (index !== -1) {
    if (after !== undefined) return refused('model-invalid', 'after');
    return {
      delta: bytes(value) - bytes(items[index]),
      apply() { items[index] = value; },
    };
  }
  let position = items.length;
  if (after !== undefined) {
    const anchor = items.findIndex(item => item.id === after);
    if (anchor === -1) return refused('model-invalid', 'after');
    position = anchor + 1;
  }
  return {
    delta: bytes(value) + (items.length ? 1 : 0),
    apply() { items.splice(position, 0, value); },
  };
}

function removeBlock(body, id) {
  const index = body.findIndex(block => block.id === id);
  if (index < 0) return refused('model-invalid', 'id');
  return {
    delta: -bytes(body[index]) - (body.length > 1 ? 1 : 0),
    apply() { body.splice(index, 1); },
  };
}

function resolveQuestion(model, id, answer) {
  const index = model.questions.findIndex(question => question.id === id);
  if (index < 0) return refused('question-not-found', 'id');

  const marker = '[[q:' + id + ']]';
  const value = answer ?? '';
  const growth = bytes(value) - bytes(marker);
  const next = structuredClone(model);
  next.questions.splice(index, 1);
  let matches = 0;

  // Work on a snapshot. Bound expansion before allocating a repeated answer.
  function replace(container, key) {
    const part = container[key];
    if (typeof part === 'string' && part.includes(marker)) {
      const pieces = part.split(marker);
      matches += pieces.length - 1;
      if (matches * growth > LIMITS.modelBytes || (pieces.length - 1) * value.length > 2 * LIMITS.text) {
        return refused('too-large', 'value');
      }
      // Mask only intact markers before joining. A new prefix can span either
      // edge of the answer, even if it names an existing question.
      const masked = pieces.map(piece => piece.replace(/\[\[q:[^\s[\]]+\]\]/gu, ' '));
      if (masked.join(value).includes('[[q:')) {
        return answer === undefined ? refused('model-invalid', 'id') : refused('invalid-answer', 'value');
      }
      container[key] = pieces.join(value);
    } else if (part && typeof part === 'object') {
      for (const child of Object.keys(part)) {
        const issue = replace(part, child);
        if (issue) return issue;
      }
    }
  }

  // Match checkQuestions: the question prompts are not document content.
  for (const key of ['title', 'body', 'head', 'foot', 'attachments', 'meta', 'info']) {
    const issue = replace(next, key);
    if (issue) return issue;
  }
  const error = replace(next.institution, 'name') || (next.form && replace(next.form, 'values'));
  if (error) return error;
  if (answer !== undefined && !matches) return refused('question-marker-missing', 'id');
  const [issue] = validateModel(next, { pending: true });
  if (issue) return reject(issue);
  return {
    delta: bytes(next) - bytes(model),
    apply() { Object.assign(model, next); },
  };
}

function remove(model, { id, target }) {
  const question = model.questions.some(item => item.id === id);
  if (!target && question && model.body.some(block => block.id === id)) {
    return refused('ambiguous-id', 'id');
  }
  if (target === 'question' || (!target && question)) return resolveQuestion(model, id);
  return removeBlock(model.body, id);
}

function appendRows(body, id, rows) {
  const table = body.find(block => block.id === id);
  if (table?.t !== 'table') return refused('model-invalid', 'id');
  if (table.rows.length + rows.length > LIMITS.rows) return refused('too-large', 'rows');
  if (rows.some(row => row.length !== table.head.length)) return refused('model-invalid', 'rows');
  // Drop the outer brackets and count the comma between non-empty arrays.
  const delta = bytes(rows) - 2 + (table.rows.length && rows.length ? 1 : 0);
  return {
    delta,
    apply() { table.rows.push(...rows); },
  };
}

function editAttachment(items, fields, indices) {
  // Attachment ids address earlier lines in this stream. DocModel stores only the printed fields.
  const { id, ...item } = fields;
  const position = indices.get(id) ?? items.length;
  if (position >= LIMITS.attachments) return refused('too-large', 'attachments');
  const previous = items[position];
  const delta = previous ? bytes(item) - bytes(previous) : bytes(item) + (position ? 1 : 0);
  return {
    delta,
    apply() {
      if (id !== undefined) indices.set(id, position);
      items[position] = item;
    },
  };
}

function setValue(form, key, value, hasValues) {
  if (form === null) return refused('model-invalid', 'key');
  const { values } = form;
  const delta = Object.hasOwn(values, key)
    ? bytes(value) - bytes(values[key])
    : bytes(key) + 1 + bytes(value) + (hasValues ? 1 : 0);
  return {
    delta,
    apply() { values[key] = value; },
  };
}

// Size the changed part before committing. A refused line must leave the last snapshot intact.
function plan(model, line, hasValues, attachmentIndices) {
  const { t, ...fields } = line;
  if (!model.type && t !== 'doc') return refused('doc-first', 't');
  switch (t) {
    case 'doc':
      return header(model, fields);
    case 'head':
    case 'foot':
    case 'meta':
    case 'info': {
      const next = { ...model[t], ...fields };
      return {
        delta: bytes(next) - bytes(model[t]),
        apply() { model[t] = next; },
      };
    }
    case 'rows':
      return appendRows(model.body, fields.id, fields.rows);
    case 'attach':
      return editAttachment(model.attachments, fields, attachmentIndices);
    case 'question':
      return editList(model.questions, fields);
    case 'answer':
      return resolveQuestion(model, fields.id, fields.value);
    case 'value':
      return setValue(model.form, fields.key, fields.value, hasValues);
    case 'del':
      return remove(model, fields);
    case 'end':
      return { delta: 0, apply() {} };
    default: {
      const { after, ...block } = line;
      if (model.body.length >= LIMITS.blocks && !model.body.some(item => item.id === block.id)) {
        return refused('too-large', 'body');
      }
      if (t === 'table') {
        block.caption ??= '';
        block.align ??= block.head.map(() => 'left');
      }
      return editList(model.body, block, after);
    }
  }
}

/**
 * @param {DocModel} [initial]
 * @returns {{push(line:string):Change, model():DocModel, problems():Problem[]}}
 */
export function createModelBuilder(initial) {
  let current;
  let size;
  try {
    current = initial == null ? blank() : structuredClone(initial);
    size = bytes(current);
  } catch {
    current = blank();
    size = bytes(current);
  }
  let hasValues = Object.keys(current?.form?.values ?? {}).length > 0;
  const attachmentIndices = new Map();
  const encoder = new TextEncoder();

  function push(line) {
    if (typeof line !== 'string') return refused('invalid-json');
    const raw = line.replace(/\r?\n$|\r$/, '');
    if (raw.length > LIMITS.lineBytes || encoder.encode(raw).length > LIMITS.lineBytes) {
      return refused('too-large');
    }
    if (/[\r\n]/u.test(raw)) return refused('invalid-json');
    try {
      const row = JSON.parse(raw);
      const [issue] = validateModel(row, { line: true });
      if (issue) return reject(issue);
      const change = plan(current, row, hasValues, attachmentIndices);
      if (change.type === 'refused') return change;
      if (size + change.delta > LIMITS.modelBytes) return refused('too-large');
      const previousForm = current.form;
      change.apply();
      if (previousForm !== current.form) hasValues = Object.keys(current.form?.values ?? {}).length > 0;
      if (row.t === 'value') hasValues = true;
      size += change.delta;
      return { type: 'accepted', id: row.id ?? null };
    } catch {
      return refused('invalid-json');
    }
  }

  return {
    push,
    model() { return structuredClone(current); },
    problems() { return validateModel(current); },
  };
}

// Adapted from UltraAISlide, lib/core/spec.mjs. Keep at most one line and a possible CR.
// Stream the decoder across chunks and flush it at each line boundary.
function createLineSplitter(onLine) {
  let buffer = '';
  let dropping = false;
  let invalid = false;
  let decoding = false;
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

  function append(text) {
    if (buffer.length + text.length > LIMITS.lineBytes + 1) dropping = true;
    if (!dropping) buffer += text;
  }

  function decode(data) {
    try {
      decoding = data !== undefined;
      append(decoder.decode(data, { stream: decoding }));
    } catch {
      invalid = true;
      decoding = false;
    }
  }

  function emit() {
    if (decoding) decode();
    if (dropping) onLine(null, 'too-large');
    else if (invalid) onLine(null, 'invalid-json');
    else onLine(buffer.replace(/\r$/, ''));
    buffer = '';
    dropping = false;
    invalid = false;
  }

  function push(chunk) {
    const string = typeof chunk === 'string';
    if (!string && !(chunk instanceof Uint8Array)) {
      invalid = true;
      return;
    }
    if (string && decoding) decode();
    let start = 0;
    while (start < chunk.length) {
      const at = chunk.indexOf(string ? '\n' : 10, start);
      const end = at === -1 ? chunk.length : at;
      if (end - start > LIMITS.lineBytes + 1) dropping = true;
      if (!dropping && !invalid) {
        if (string) append(chunk.slice(start, end));
        else decode(chunk.subarray(start, end));
      }
      if (at === -1) break;
      emit();
      start = at + 1;
    }
  }

  function end() {
    if (buffer || dropping || invalid || decoding) emit();
  }
  return { push, end };
}

/**
 * @param {string|Uint8Array|Iterable<string|Uint8Array>} ndjson
 * @returns {{model:DocModel, refused:Array<{line:number,reason:string,field:string|null}>}}
 */
export function parseModel(ndjson) {
  const builder = createModelBuilder();
  const failures = [];
  let line = 0;
  const splitter = createLineSplitter((raw, error) => {
    line++;
    const change = error ? refused(error) : builder.push(raw);
    if (change.type === 'refused') failures.push({ line, reason: change.reason, field: change.field });
  });
  try {
    if (typeof ndjson === 'string' || ndjson instanceof Uint8Array) splitter.push(ndjson);
    else for (const chunk of ndjson) splitter.push(chunk);
    splitter.end();
  } catch {
    failures.push({ line: line + 1, reason: 'invalid-json', field: null });
  }
  return { model: builder.model(), refused: failures };
}

function writeBlock(block, write) {
  if (block.t !== 'table') {
    write(block);
    return;
  }
  const table = { ...block };
  if (table.caption === '') delete table.caption;
  if (table.align.every(value => value === 'left')) delete table.align;
  if (bytes(table) <= LIMITS.lineBytes) {
    write(table);
    return;
  }
  write({ ...table, rows: [] });
  const batch = { t: 'rows', id: table.id, rows: [] };
  const overhead = bytes(batch);
  let size = overhead;
  for (const row of table.rows) {
    const rowBytes = bytes(row);
    if (batch.rows.length && size + 1 + rowBytes > LIMITS.lineBytes) {
      write(batch);
      batch.rows = [];
      size = overhead;
    }
    size += rowBytes + (batch.rows.length ? 1 : 0);
    batch.rows.push(row);
  }
  if (batch.rows.length) write(batch);
}

/** @param {DocModel} model @returns {string} */
export function serializeModel(model) {
  const lines = [];
  function write(row) {
    lines.push(JSON.stringify(row));
  }
  function section(t, fields) {
    // Consecutive updates can yield a section larger than any one input line.
    if (bytes({ t, ...fields }) <= LIMITS.lineBytes) write({ t, ...fields });
    else for (const [key, value] of Object.entries(fields)) write({ t, [key]: value });
  }

  const { type, title, institution, form } = model;
  const doc = { t: 'doc', type, title, institution };
  if (form) doc.form = form.id;
  if (bytes(doc) <= LIMITS.lineBytes) write(doc);
  else {
    write(form ? { t: 'doc', type, form: form.id } : { t: 'doc', type });
    write({ t: 'doc', title });
    write({ t: 'doc', institution });
  }
  if (form) {
    for (const [key, value] of Object.entries(form.values)) write({ t: 'value', key, value });
  }
  section('head', model.head);
  for (const block of model.body) writeBlock(block, write);
  for (const item of model.attachments) write({ t: 'attach', ...item });
  for (const t of ['foot', 'meta', 'info']) section(t, model[t]);
  for (const question of model.questions) write({ t: 'question', ...question });
  write({ t: 'end' });
  return lines.join('\n') + '\n';
}
