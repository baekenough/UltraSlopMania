import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPrompt } from '../../skills/ultra-ai-doc-maker/lib/engines/prompts.mjs';
import { parseModel } from '../../skills/ultra-ai-doc-maker/lib/core/parse.mjs';
import { validateModel } from '../../skills/ultra-ai-doc-maker/lib/core/model.mjs';
import { request } from './fakes.mjs';

const { system } = buildPrompt({ ...request, type: null });
const lines = system.split('\n');

test('Fix 9 · adapt spoken wording to the genre without inventing facts or changing numbers', () => {
  const rule = lines.find(line => line.includes('spoken')) ?? '';
  assert.match(rule, /spoken.*document type/i);
  assert.match(rule, /without adding facts or changing numbers/i);
  assert.match(system, /Use only facts supplied in the request/);
  assert.match(system, /Preserve every fact, including numbers and units.*conditions.*negation.*certainty/);
  assert.match(system, /Cut ornament without a milder synonym/);
  assert.match(system, /quoted text verbatim.*word for word/);
});

test('Fix 9 · avoid repeating a paragraph in an item or a heading in its first item', () => {
  const rule = lines.find(line => line.includes('each fact once')) ?? '';
  assert.match(rule, /body.*(?:repeat|echo).*paragraph.*item.*heading.*first item/i);
});

test('Fix 9 · an ambiguous count stays intact and only the question offers two minima', () => {
  const rule = lines.find(line => line.includes('넘게')) ?? '';
  assert.match(rule, /ambiguous.*N명 넘게.*N번 넘게.*verbatim.*document/i);
  assert.match(rule, /\[\[q:id\]\].*beside.*only in the matching question/i);
  assert.match(rule, /actual counts.*original unit/i);
  assert.match(rule, /clear limits unchanged/i);
  const template = rule.match(/기준은 N명 이상입니까, \(N\+1\)명 이상입니까\?/u)?.[0];
  assert.ok(template);
  const ask = template.replace('(N+1)', '5').replace('N', '4').replaceAll('명', '회');
  const rows = [
    { t: 'doc', type: 'plan', title: '장비 점검', institution: '해든군' },
    { t: 'item', id: 'a', level: 1, text: '점검 기준: 4회 넘게 ([[q:limit]])' },
    { t: 'question', id: 'limit', label: '점검 횟수', ask },
    { t: 'end' },
  ];
  const { model, refused } = parseModel(rows.map(row => JSON.stringify(row)).join('\n'));
  assert.deepEqual(refused, []);
  assert.deepEqual(validateModel(model), []);
  assert.equal(model.body[0].text, rows[1].text);
  assert.deepEqual(model.questions.map(q => q.ask), ['기준은 4회 이상입니까, 5회 이상입니까?']);
});

test('Fix 9 · keep a single ending style in each list while respecting the type', () => {
  assert.ok(lines.some(line => /one .*ending style.*each list/i.test(line)));
  assert.match(system, /시행문 use 합니다체.*reports and plans use noun endings/);
});

test('Fix 9 · retain readable amounts and their units for four types even before selection', () => {
  const rule = lines.find(line => line.includes('readable amounts')) ?? '';
  assert.match(rule, /press, plan, report and minutes.*exactly as supplied.*만.*억/i);
  assert.match(rule, /no .*Hangul.*parentheses/i);
  assert.match(rule, /other.*administrative.*digits.*Hangul/i);
  assert.doesNotMatch(system, /In an administrative amount give digits/);
});

test('Fix 9 · money guidance cannot override the four types or suppress unrelated rules', () => {
  const rules = [
    { id: 'R017', scope: ['local'], text: '금액을 한글로 병기합니다.' },
    { id: 'R074', scope: ['election'], text: '금액을 괄호 안에 한글로 씁니다.' },
    { id: 'R010', text: '약어를 풀어 씁니다.' },
  ];
  for (const [kind, money] of [['local', rules[0]], ['election', rules[1]]]) {
    const institution = { id: null, name: '가온시', kind };
    for (const type of ['press', 'plan', 'report', 'minutes', null, 'letter', 'internal', 'announcement', 'form']) {
      const input = { ...request, request: '한도액은 3억 760만 원입니다.', type, institution, rules };
      const { prompt } = buildPrompt(input);
      const data = JSON.parse(prompt.split('\n')[1]);
      assert.equal(data.request, input.request);
      const expected = ['R010 ' + rules[2].text];
      if (['letter', 'internal', 'announcement', 'form'].includes(type)) {
        expected.unshift(money.id + ' ' + money.text);
      }
      assert.deepEqual(data.rules, expected, kind + ' ' + type);
    }
  }
});
