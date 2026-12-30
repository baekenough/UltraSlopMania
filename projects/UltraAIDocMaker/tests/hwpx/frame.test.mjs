import test from 'node:test';
import assert from 'node:assert/strict';
import { composeHwpx } from '../../skills/ultra-ai-doc-maker/lib/hwpx/compose.mjs';
import { readHwpxContent } from '../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs';
import { checkHwpx } from '../../skills/ultra-ai-doc-maker/lib/hwpx/validate.mjs';
import { openHwpx } from '../../skills/ultra-ai-doc-maker/lib/hwpx/package.mjs';
import { hwpxToDocx } from '../../skills/ultra-ai-doc-maker/lib/docx/convert.mjs';
import { readDocxContent } from '../../skills/ultra-ai-doc-maker/lib/docx/content.mjs';
import { compareContent } from '../../skills/ultra-ai-doc-maker/lib/docx/parity.mjs';
import { model, paragraphs, table } from './model.mjs';

const phone = '000-0000-0000';
const elements = (node, name) => Array.from(node.getElementsByTagNameNS('*', name));

async function render(input) {
  const original = structuredClone(input);
  const { bytes } = await composeHwpx(input);
  assert.deepEqual(input, original);
  assert.deepEqual(await checkHwpx(bytes), { ok: true, issues: [] });
  const before = await readHwpxContent(bytes);
  assert.deepEqual(before.unread, []);
  const output = await hwpxToDocx(bytes);
  const after = await readDocxContent(output.bytes);
  assert.deepEqual(compareContent(before, { ...after, lost: output.lost }), { equal: true, differences: [] });
  const section = (await openHwpx(bytes)).xml('Contents/section0.xml');
  return { lines: paragraphs(before.content).filter(Boolean), section, content: before.content };
}

test('Fix11: a phone in the contact field is never identified as a person', async () => {
  for (const type of ['announcement', 'minutes', 'plan', 'report', 'press']) {
    const input = model(type);
    input.info = { date: '', dept: '수목과', contact: phone };
    if (type !== 'announcement') input.foot.phone = phone;
    const { lines } = await render(input);
    assert.doesNotMatch(lines.join(''), /담당자/);
    assert.ok(lines.join('').includes(type === 'press' ? '연락처' + phone : '전화: ' + phone));
    assert.equal(lines.join('').split(phone).length, 2);
    assert.ok(lines.join('').includes(input.info.dept));
  }
});

test('Fix11: omit only an exact duplicate next to an announcement heading', async () => {
  const input = model('announcement');
  input.body = [
    { id: 'h1', t: 'heading', level: 1, text: '수목 수량' },
    { id: 'a', t: 'item', level: 1, text: '수목 수량: 소나무 4그루' },
    { id: 'b', t: 'item', level: 1, text: '관목 2그루' },
    { id: 'h2', t: 'heading', level: 1, text: '관리 구역' },
    { id: 'c', t: 'item', level: 1, text: '관리 구역' },
    { id: 'd', t: 'item', level: 2, text: '동쪽' },
    { id: 'e', t: 'item', level: 2, text: '서쪽' },
    { id: 'h3', t: 'heading', level: 1, text: '작업일' },
    { id: 'f', t: 'item', level: 1, text: '작업일 변경: 금요일' },
    { id: 'g', t: 'item', level: 1, text: '작업일: 월요일' },
  ];
  const { lines } = await render(input);
  assert.deepEqual(lines.slice(2, -1), [
    '수목 수량', '1. 소나무 4그루', '2. 관목 2그루', '3. 관리 구역', '가. 동쪽', '나. 서쪽',
    '작업일', '4. 작업일 변경: 금요일', '5. 작업일: 월요일',
  ]);
});

test('Fix11: press masthead holds the institution once, above the title', async () => {
  const input = model('press');
  input.institution.name = '가온시 & 해든군';
  const { lines } = await render(input);
  assert.deepEqual(lines, [input.institution.name + ' 보도자료', input.title, input.body[0].text]);
  input.institution.name = '';
  assert.deepEqual((await render(input)).lines, ['보도자료', input.title, input.body[0].text]);
});

test('Fix11: all eight press contact combinations leave only populated pairs', async () => {
  for (let mask = 0; mask < 8; mask++) {
    const input = model('press');
    input.info.dept = mask & 1 ? '수목과' : '';
    input.info.contact = mask & 2 ? '김해든 ' + phone : '';
    input.foot.phone = mask & 4 ? phone : '';
    input.body.push({ ...table(), rows: [['', '2']] });
    const expected = [
      ['담당 부서', input.info.dept], ['담당자', input.info.contact], ['연락처', input.foot.phone],
    ].filter(pair => pair[1]).flat();
    const { section } = await render(input);
    const tables = elements(section, 'tbl');
    assert.equal(elements(tables[1], 'tc')[2].textContent, '');
    assert.equal(tables.length, mask ? 3 : 2);
    if (!mask) continue;
    const contact = tables.at(-1);
    assert.deepEqual(elements(contact, 'tc').map(cell => cell.textContent), expected);
    assert.equal(Number(contact.getAttribute('colCnt')), expected.length);
    assert.deepEqual(elements(contact, 'cellAddr').map(a => Number(a.getAttribute('colAddr'))),
      expected.map((_, i) => i));
    const widths = elements(contact, 'cellSz').map(c => Number(c.getAttribute('width')));
    assert.ok(widths.every(width => width > 0));
    assert.equal(widths.reduce((a, b) => a + b), Number(elements(contact, 'sz')[0].getAttribute('width')));
  }
});

test('Fix11: whitespace alone does not create a distribution row or contact table', async () => {
  const input = model('press');
  input.info = { date: ' ', dept: ' ', contact: '  ' };
  input.foot.phone = ' ';
  const { section } = await render(input);
  assert.equal(elements(section, 'tc').length, 1);
});

for (const type of ['letter', 'internal', 'announcement', 'minutes', 'press', 'plan', 'report']) {
  test('Fix11: one title and matching HWPX and DOCX for ' + type, async () => {
    const input = model(type);
    const official = type === 'letter' || type === 'internal';
    if (!official) input.info.date = '2027. 2. 1.';
    if (type === 'plan') input.body.unshift(table());
    const { lines, section, content } = await render(input);
    assert.equal(lines.filter(line => line === input.title).length, 1);
    if (official) {
      assert.ok(lines.includes('시행') && lines.includes('접수'));
      assert.equal(content.at(-1).rows, 11);
    } else {
      assert.ok(lines.join('').includes(input.info.date));
    }
    if (type === 'announcement') assert.ok(lines.includes('가온시 공고 제    호'));
    if (type === 'plan' || type === 'report') {
      const starts = elements(section, 'p').filter(p => p.getAttribute('pageBreak') === '1');
      assert.equal(starts.length, 1);
      assert.equal(elements(starts[0], 'newNum')[0].getAttribute('num'), '1');
      assert.equal(starts[0].textContent, type === 'plan' ? input.body[0].caption : input.body[0].text);
      input.info.date = '';
      const undated = await render(input);
      assert.equal(undated.lines.filter(line => line === input.title).length, 1);
      assert.equal(elements(undated.section, 'newNum').length, 0);
    }
  });
}
