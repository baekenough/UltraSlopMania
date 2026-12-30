import assert from 'node:assert/strict';
import { parseModel } from '../../skills/ultra-ai-doc-maker/lib/core/parse.mjs';

export function doc(type = 'letter') {
  const institution = { name: '가온시', kind: 'local', id: null };
  const row = { t: 'doc', type, title: '안전점검 협조 요청', institution };
  if (type === 'form') row.form = 'F0001';
  return row;
}

export function input(...lines) {
  return lines.map(line => JSON.stringify(line)).join('\n');
}

export function read(...lines) {
  const { model, refused } = parseModel(input(...lines));
  assert.deepEqual(refused, []);
  return model;
}

export function para(text, id = 'p') {
  return { t: 'para', id, text };
}
