import test from 'node:test';
import assert from 'node:assert/strict';
import { parseModel } from '../../skills/ultra-ai-doc-maker/lib/core/parse.mjs';
import { validateModel } from '../../skills/ultra-ai-doc-maker/lib/core/model.mjs';
import { createEngine } from '../../skills/ultra-ai-doc-maker/lib/engines/index.mjs';
import { collect, request, review } from './fakes.mjs';

async function demo(t, env = {}) {
  const engine = createEngine('mock', {
    env, mockSpeed: 0,
    spawn() {
      assert.fail('mock must not spawn');
    },
  });
  await engine.start();
  t.after(() => engine.stop());
  return engine;
}

test('Mock emits a valid letter in small parts with one self-correction and one open question', async t => {
  const engine = await demo(t);
  const chunks = [];
  await engine.write(request, text => chunks.push(text), new AbortController().signal);
  assert.ok(chunks.length > 20);
  assert.ok(chunks.every(chunk => chunk.length <= 11));
  const text = chunks.join('');
  const rows = text.trim().split('\n').map(JSON.parse);
  assert.equal(rows.at(-1).t, 'end');
  const { model, refused } = parseModel(text);
  assert.deepEqual(refused, []);
  assert.deepEqual(validateModel(model), []);
  assert.equal(model.type, 'letter');
  assert.equal(model.institution.name, '가온시');
  assert.equal(model.questions.length, 1);
  assert.ok(model.meta.summary && model.meta.keywords.length);
  assert.equal(model.foot.phone, '000-0000-0000');
  const blocks = rows.filter(row => row.t === 'item');
  assert.equal(blocks.length, model.body.length + 1);
  assert.equal(blocks.at(-1).id, blocks.at(-2).id);
  assert.notEqual(blocks.at(-1).text, blocks.at(-2).text);
  assert.equal(model.body.at(-1).text, blocks.at(-1).text);
  assert.ok(model.body.at(-1).text.includes('[[q:' + model.questions[0].id + ']]'));
});

test('A21 · mock demonstrates a date change, a harmless deletion and a lost group across both gates', async t => {
  const engine = await demo(t);
  const { model } = parseModel(await collect(engine));
  const places = model.body.filter(block => !block.text.includes('[[q:')).map(({ id, text }) => ({
    at: id, text, fixed: text.includes('가온시') ? ['가온시'] : [], findings: [],
  }));
  places[1].findings.push({ rule: 'S09', text: '대폭', message: '근거를 확인합니다.', suggest: '' });
  places.push({ at: 'title', text: model.title, fixed: [], findings: [] });
  const input = { portion: 1, portions: 2, type: model.type, institution: model.institution.name, places };
  const rows = (await collect(engine, 'edit', input)).trim().split('\n').map(JSON.parse);
  assert.deepEqual(rows.map(row => row.t), ['fix', 'keep', 'fix', 'fix', 'done']);
  assert.deepEqual(rows.slice(0, 4).map(row => row.at), places.slice(0, 4).map(place => place.at));
  assert.deepEqual(rows[0], { t: 'fix', at: places[0].at, rule: 'S02', text: '' });
  assert.deepEqual(rows[1], { t: 'keep', at: places[1].at, why: 'fact' });
  assert.equal(rows[2].rule, 'S03');
  const date = /\d{4}\. \d+\. \d+\./;
  assert.notEqual(places[2].text.match(date)[0], rows[2].text.match(date)[0]);
  assert.equal(rows[2].text.replace(date, ''), places[2].text.replace(date, '').replace('결론적으로 ', ''));
  assert.equal(rows[3].rule, 'S01');
  const group = '야간 열람실을 이용한';
  assert.equal(places[3].text, group + ' ' + rows[3].text);
  assert.deepEqual(rows[4], { t: 'done', portion: 1, read: 5 });
  const subset = await collect(engine, 'edit', { ...input, portion: 2, places: [{ ...places[1], findings: [] }] });
  assert.deepEqual(subset.trim().split('\n').map(JSON.parse), [{ t: 'done', portion: 2, read: 1 }]);

  const pairs = [
    { pair: 201, marked: '⟦' + places[0].text + '⟧', after: rows[0].text, added: [] },
    { pair: 202, marked: '⟦' + group + '⟧ ' + rows[3].text, after: rows[3].text, added: [] },
  ];
  const key = 'fb73e41acd89';
  const output = await collect(engine, 'judge', { key, portion: 2, portions: 2, pairs });
  const verdicts = output.trim().split('\n').map(JSON.parse);
  assert.deepEqual(verdicts.map(row => row.t), ['verdict', 'verdict', 'done']);
  assert.deepEqual(verdicts.slice(0, 2).map(({ pair, say, lost }) => [pair, say, lost]),
    [[201, 'drop', null], [202, 'keep', 'group']]);
  assert.ok(verdicts.slice(0, 2).every(row => row.why.length > 0 && row.why.length <= 60));
  assert.deepEqual(verdicts[2], { t: 'done', portion: 2, pairs: 2, key });
});

test('A21 · mock judge failure is local to the judgment', async t => {
  const engine = await demo(t, { UADM_MOCK_FAIL: 'judge' });
  const original = await collect(engine);
  await assert.rejects(collect(engine, 'judge', review), { code: 'internal' });
  assert.equal(await collect(engine), original);
});

test('A21 · mock edit failure leaves the deterministic writer available and abort stops a stream', async t => {
  const engine = await demo(t, { UADM_MOCK_FAIL: 'edit' });
  const before = await collect(engine);
  await assert.rejects(collect(engine, 'edit'), { code: 'internal' });
  assert.equal(await collect(engine), before);
  const ctrl = new AbortController();
  let count = 0;
  await assert.rejects(engine.write(request, () => {
    count++;
    ctrl.abort();
  }, ctrl.signal), { name: 'AbortError' });
  assert.equal(count, 1);
});
