import test from 'node:test';
import assert from 'node:assert/strict';
import { harness, hit, tick } from './fake.mjs';
import { checked, done, letter, rule, style } from './fixtures.mjs';

const sentence = '이 문서는 휴먼명조, <b>가온 고딕</b> 글꼴을 씁니다. 문서를 여는 컴퓨터에 없으면 비슷한 글꼴로 보입니다. ' +
  '미리보기는 나눔명조, 나눔고딕 글꼴로 그렸습니다.';
const note = {
  rule: 'font-note', group: 'help', severity: 'info', source: null,
  where: { field: 'layout.fonts' }, text: '', message: sentence, suggest: null,
};

function revision(rev, findings) {
  return [['preview', { rev }], ['checks', { ...checked(rev), findings }], ['doc.done', done(rev)]];
}

function buttons(item) {
  return item.tag === 'button' ? [item] : item.children.flatMap(buttons);
}

test('A17 | the note on fonts is one plain line with the finished document and no finding', async t => {
  const { play, get } = await harness(t);
  play([letter[0], ...revision(1, [note, rule])]);
  await tick();
  assert.equal(get('font-note').textContent, sentence);
  assert.equal(buttons(get('font-note')).length, 0);
  assert.ok(get('help').hidden);
  assert.equal(get('count').textContent, '1건');
  play(revision(2, []));
  assert.equal(get('font-note').textContent, '');
  assert.equal(get('count').textContent, '0건');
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
