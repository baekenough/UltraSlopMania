import assert from 'node:assert/strict';
import test from 'node:test';
import { checkStructure } from '../../skills/ultra-ai-doc-maker/lib/forms/fetch.mjs';

function entries(count) {
  const paragraphs = Math.ceil(count / 5000);
  const text = Array.from({ length: paragraphs }, (_, i) => '가'.repeat(Math.min(5000, count - i * 5000)))
    .map(part => '<hp:p><hp:run><hp:t>' + part + '</hp:t></hp:run></hp:p>').join('');
  const xml = '<hs:sec xmlns:hs="urn:s" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph">' + text + '</hs:sec>';
  return new Map([['Contents/section0.xml', new TextEncoder().encode(xml)]]);
}

test('A6 a form has at most 200,000 letters', () => {
  assert.doesNotThrow(() => checkStructure(entries(200_000)));
  assert.throws(() => checkStructure(entries(200_001)), error => error.code === 'too-large' && /20만 자/.test(error.message));
});
