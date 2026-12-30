import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPrompt } from '../../skills/ultra-ai-doc-maker/lib/engines/prompts.mjs';
import { request } from './fakes.mjs';

test('Fix 3 · separate listed facts and steps from reasons and connected prose in every body', () => {
  const { system } = buildPrompt({ ...request, type: null });
  const rule = system.split('\n').find(line => line.includes('one item line per listed fact'));
  assert.ok(rule);
  for (const term of ['기간', '장소', '대상', '예산', 'step']) assert.ok(rule.includes(term), term);
  assert.match(system, /Use para for reasons and connected explanations/);
  assert.match(system, /No item symbols.*program adds/);
  assert.match(system, /In a form send body blocks only for a body field, with no table/);
});

test('Fix 3 · report overview shows two distinct peer items with no typed symbols', () => {
  const { system } = buildPrompt({ ...request, type: 'report' });
  const lines = system.split('\n');
  const start = lines.findIndex(line => line.includes('report 개요'));
  assert.ok(start >= 0);
  const items = lines.slice(start + 1, start + 3).map(line => JSON.parse(line));
  assert.notEqual(items[0].id, items[1].id);
  for (const item of items) {
    assert.equal(item.t, 'item');
    assert.ok(item.id);
    assert.equal(item.level, 1);
  }
  assert.match(items[0].text, /^운영 기간: .+/);
  assert.match(items[1].text, /^운영 대상: .+/);
});

test('Fix 3 · each type has a concise Korean item and paragraph example, even before type selection', () => {
  const { system } = buildPrompt({ ...request, type: null });
  const types = ['letter', 'internal', 'report', 'plan', 'announcement', 'minutes', 'press', 'form'];
  assert.match(system, /Type \(name\) \| item \| para/);
  for (const type of types) {
    const row = system.split('\n').find(line => line.startsWith(type + ' ('));
    assert.ok(row, type);
    const parts = row.split(' | ');
    assert.equal(parts.length, 3, type);
    assert.match(parts[1], /^[가-힣 ]+: [가-힣]/);
    assert.match(parts[2], /^[가-힣].+\.$/);
    assert.ok(row.length <= 80, type);
    assert.ok(buildPrompt({ ...request, type }).system.includes(row));
  }
});
