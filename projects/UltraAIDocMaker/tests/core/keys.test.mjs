import test from 'node:test';
import assert from 'node:assert/strict';
import { repeatedKey, repeatedRow } from '../../skills/ultra-ai-doc-maker/lib/core/parse.mjs';

test('N7 a key given twice in one object is found, also escaped and nested', () => {
  for (const text of [
    '{"a":1,"a":1}', '{"a":1,"\\u0061":2}', '{"x":[{"b":1},{"b":1,"b" : 2}]}', '{"":1,"":2}',
    '{"__proto__":{},"__proto__":1}', '{"a":{"b":1},"c":{"d":{},"d":{}}}', '{"말":1,"말":2}', '{"a\\"b":1,"a\\u0022b":2}',
  ]) assert.equal(repeatedKey(text), true, text);
  for (const text of [
    '{"a":1,"b":1}', '[{"a":1},{"a":2}]', '{"a":{"a":{"a":1}}}', '{"a":"\\"a\\":1,\\"a\\":2"}', '{"a":"{\\"b\\":1,\\"b\\":2}"}',
    '{"a":["a","a"],"b":"a"}', '{"a":1,"A":1}', '"a"', '1', 'null',
    // Malformed text keeps its own message.
    '{"a":1,"a":', '{"a":1,"a":2', '}', '"a":1', '',
  ]) assert.equal(repeatedKey(text), false, text);
});

test('N7 the first line with a repeated key is named, other lines stay with their own checks', () => {
  assert.equal(repeatedRow('{"t":"doc"}\n{"t":"para","id":"a","text":"가"}\n{"t":"end"}\n'), 0);
  assert.equal(repeatedRow('{"t":"doc"}\r\n\nno json: {\n{"t":"end","t":"end"}\n{"t":"end","t":"end"}'), 4);
  assert.equal(repeatedRow(''), 0);
  const start = performance.now();
  assert.equal(repeatedRow(('{"t":"para","id":"a","text":"' + '가'.repeat(80) + '"}\n').repeat(8000)), 0);
  assert.ok(performance.now() - start < 2000);
});
