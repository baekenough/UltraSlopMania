import test from 'node:test';
import assert from 'node:assert/strict';
import { parseModel } from '../../skills/ultra-ai-doc-maker/lib/core/parse.mjs';
import { validateModel } from '../../skills/ultra-ai-doc-maker/lib/core/model.mjs';
import { buildPrompt } from '../../skills/ultra-ai-doc-maker/lib/engines/prompts.mjs';
import { request } from './fakes.mjs';

test('Fix 5 · blank letter contacts and disclosure are reserved for one program follow-up', () => {
  const { system } = buildPrompt(request);
  assert.match(system, /Except for letter footer contacts and 공개구분.*\[\[q:id\]\]/);
  assert.match(system, /program asks once.*missing.*no marker.*question/i);
  assert.doesNotMatch(system, /\[\[q:(?:contact\.|zip|address|phone|fax|email|site|disclosure)/);
  const fields = ['zip', 'address', 'phone', 'fax', 'email', 'site'];
  const rows = Array.from(system.matchAll(/\{"t":"(?:foot|note|question)"[^{}\n]*\}/g), match => JSON.parse(match[0]));
  const blank = rows.find(row => row.t === 'foot' && 'disclosure' in row);
  assert.ok(blank);
  for (const field of fields) assert.equal(blank[field], '', field);
  assert.equal(blank.disclosure, null);
  const contacts = ['우편번호', '주소', '전화', '팩스', '전송', '전자우편', '누리집', '공개구분'];
  assert.ok(rows.every(row => !contacts.includes(row.label) && !row.id?.startsWith('contact.')));

  const lines = [
    { t: 'doc', type: 'letter', title: '안내', institution: '가온시' },
    ...rows.filter(row => row === blank || row.sender === '' || row.id === 'senderGap' || row.id === 'sender'),
    { t: 'end' },
  ];
  const { model, refused } = parseModel(lines.map(line => JSON.stringify(line)).join('\n'));
  assert.deepEqual(refused, []);
  assert.deepEqual(validateModel(model), []);
  assert.equal(model.foot.sender, '');
  assert.deepEqual(model.questions.map(q => q.label), ['발신 명의']);
  assert.equal(model.body[0].text, '[[q:sender]]');
});

test('Fix 6 · the fax label is 팩스 and both contact labels map to foot.fax', () => {
  for (const label of ['팩스', '전송']) {
    const text = '가온시 시행문입니다. ' + label + ' 번호는 000-0000-0000입니다.';
    const { system, prompt } = buildPrompt({ ...request, request: text });
    assert.equal(JSON.parse(prompt.split('\n')[1]).request, text);
    assert.match(system, /six contact fields \(우편번호, 주소, 전화, 팩스, 전자우편, 누리집\)/);
    assert.match(system, /팩스 or 전송.*foot\.fax/);
  }
});

test('Fix 5 · copy supplied contacts, allow explicit absence per contact and never infer disclosure', () => {
  const text = '가온시 시행문입니다. 전화는 000-0000-0000, 전송은 없음, 공개구분은 부분공개(6)입니다.';
  const { system, prompt } = buildPrompt({ ...request, request: text });
  assert.equal(JSON.parse(prompt.split('\n')[1]).request, text);
  assert.match(system, /fill.*contact.*공개구분.*from the request/i);
  assert.match(system, /"없음".*only.*six contact.*explicitly.*absent/i);
  assert.match(system, /Never default.*공개구분.*"없음"/i);
  assert.match(system, /공개.*public.*부분공개.*partial.*비공개.*closed/);
  assert.match(system, /partial and closed.*reason.*1 to 8.*null/i);
  assert.doesNotMatch(system, /"disclosure":\{"level":"public"/);
});
