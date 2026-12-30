import test from 'node:test';
import assert from 'node:assert/strict';
import { harness, hit, tick } from './fake.mjs';
import { checked, done, letter, rule, style } from './fixtures.mjs';

const instruction = '시스템에서 글꼴을 찾지 못했습니다. 설치 여부를 확인하십시오.';

function font(text, message = instruction) {
  return {
    rule: 'font-missing', group: 'help', severity: 'warning', source: null,
    where: { field: 'layout.fonts' }, text, message, suggest: null,
  };
}

function revision(rev, findings) {
  return [['preview', { rev }], ['checks', { ...checked(rev), findings }], ['doc.done', done(rev)]];
}

function buttons(item) {
  return item.tag === 'button' ? [item] : item.children.flatMap(buttons);
}

test('A17 | missing fonts share one notice, one count and one list of distinct names in both views', async t => {
  const { play, get } = await harness(t);
  const names = ['가온 바탕', '해든 돋움', '<b>가온 고딕</b>'];
  play([letter[0], ...revision(1, [...names.map(name => font(name)), font(names[0])])]);
  await tick();
  const help = get('help');
  assert.equal(get('count').textContent, '1건');
  assert.equal(buttons(help).length, 1);
  buttons(help)[0].click();
  for (const element of [help, get('detail-body')]) {
    assert.equal(element.textContent.split(instruction).length, 2);
    assert.ok(element.textContent.includes(names.join(', ')));
    for (const name of names) assert.equal(element.textContent.split(name).length, 2);
  }
  get('close').click();
  play(revision(2, [font('해든 명조')]));
  await tick();
  assert.ok(help.textContent.includes('해든 명조'));
  assert.doesNotMatch(help.textContent, /가온 바탕|해든 돋움|가온 고딕/);
  play(revision(3, []));
  assert.ok(help.hidden);
  assert.equal(get('count').textContent, '0건');
});

test('A17 | both code and instruction must match, including intervening findings', async t => {
  const { play, get } = await harness(t);
  const other = { ...font('가온 서체'), rule: 'other-font' };
  const second = '다른 글꼴을 선택하십시오.';
  play([letter[0], ...revision(1, [font('가온 바탕'), other, font('해든 명조', second), font('해든 돋움')])]);
  await tick();
  const rows = buttons(get('help'));
  assert.equal(rows.length, 3);
  assert.equal(get('count').textContent, '3건');
  assert.ok(rows[0].textContent.includes('가온 바탕, 해든 돋움'));
  assert.ok(rows[1].textContent.includes(second));
  assert.ok(rows[2].textContent.includes(instruction));
});

test('A17 | repeated rules keep individual zoom targets, suggestions and source links', async t => {
  const lookups = [];
  const { get, play } = await harness(t, { find(text) { lookups.push(text); return [hit]; } });
  const first = { ...rule, text: '첫 날짜', suggest: '첫 표기' };
  const second = { ...rule, where: { block: 'b3' }, text: '다음 날짜', suggest: '다음 표기' };
  play([letter[0], ...revision(1, [first, style, second])]);
  await tick();
  const list = get('findings');
  assert.equal(get('count').textContent, '2건');
  assert.equal(list.textContent.split(rule.message).length, 2);
  assert.match(list.textContent, /첫 표기/);
  assert.match(list.textContent, /다음 표기/);
  for (const item of [first, second]) {
    const button = buttons(list).find(button => button.textContent.includes(item.text));
    button.click();
    assert.ok(lookups.includes(item.text));
    assert.equal(get('detail-title').textContent, '부분 확대');
    assert.ok(get('detail-body').textContent.includes(item.suggest));
    assert.equal(get('detail-body').children.at(-1).href, rule.source.url);
    get('close').click();
  }
  assert.match(get('style-notes').textContent, /남은 문체 지적/);
});
