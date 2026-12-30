import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseModel } from '../../skills/ultra-ai-doc-maker/lib/core/parse.mjs';
import { buildJudgePrompt } from '../../skills/ultra-ai-doc-maker/lib/engines/prompts.mjs';
import { checkEdits } from '../../skills/ultra-ai-doc-maker/lib/rules/edit.mjs';
import { prepareEdits } from '../../skills/ultra-ai-doc-maker/lib/make.mjs';
import { createSession } from '../../skills/ultra-ai-doc-maker/lib/server/session.mjs';
import { main } from '../../skills/ultra-ai-doc-maker/lib/server/cli.mjs';
import { responseError } from '../../skills/ultra-ai-doc-maker/lib/server/push-client.mjs';
import { writeState } from '../../skills/ultra-ai-doc-maker/lib/server/state.mjs';
import {
  body, cli, clock, header, host, io, meta, model as sample, ndjson, para, setup, temp, transport,
} from './helpers.mjs';
import { verdicts, writer } from './stubs/engine.mjs';

const locations = [
  '도서관의', '급식실과 강당의', '연습실의', '복도의', '옥상의', '휴게실의',
  '창고의', '매점의', '정문의', '연구실의', '주차장의',
];
const after = '창문을 점검했습니다.';
const source = ndjson(header, ...locations.map((s, i) => para(s + ' ' + after, 'p' + i)), meta, { t: 'end' });
const edits = ndjson(...locations.map((_s, i) => ({ t: 'fix', at: 'p' + i, rule: 'S01', text: after })),
  { t: 'done', portion: 1, read: locations.length + 2 });

function keyFor(model, pairs) {
  return createHash('sha256').update(JSON.stringify(model)).update(JSON.stringify(pairs)).digest('hex').slice(0, 12);
}

async function chat(t) {
  const { dir, env, token, app } = await setup(t);
  await writeState({ url: 'http://' + host + '/', port: 4220, instanceId: 'test', pid: process.pid,
    startedAt: 1, token }, env);
  return { dir, request: transport(app.handler) };
}

async function expected() {
  const { model, prose, rules, map } = await prepareEdits(parseModel(source));
  const { reviews } = checkEdits(model, edits, { rules, map, portions: prose.portions });
  assert.equal(reviews.length, 1);
  const [review] = reviews;
  assert.equal(review.pairs.length, locations.length);
  const legacy = review.pairs.map(({ only, ...rest }) => rest);
  return { review, legacyKey: keyFor(model, legacy), model };
}

test('A21 the portion key covers only, including empty lists and the order of the words', async () => {
  const { model, review, legacyKey } = await expected();
  assert.deepEqual(review.pairs[0].only, []);
  assert.deepEqual(review.pairs[1].only, ['급식실', '강당']);
  assert.deepEqual(review.pairs.at(-1).only, ['주차장']);
  assert.equal(review.key, keyFor(model, review.pairs));
  assert.notEqual(review.key, legacyKey);
  const changed = structuredClone(review.pairs);
  changed[1].only.reverse();
  assert.notEqual(review.key, keyFor(model, changed));
});

test('A21 the judge receives the exact checkEdits pairs across the ten-pair boundary', async () => {
  const { review } = await expected();
  const calls = [];
  const engine = writer(source, (_part, send) => send(edits), null, (group, send) => {
    calls.push(group);
    send(verdicts([group]));
  });
  const doc = createSession({ engine, clock: clock() });
  await doc.done;
  assert.deepEqual(calls.map(group => group.pairs.length), [10, 1]);
  assert.deepEqual(calls[0].pairs[0].only, []);
  assert.deepEqual(calls[1].pairs[0].only, ['주차장']);
  for (const group of calls) {
    assert.equal(group.key, review.key);
    const { prompt } = buildJudgePrompt(group);
    assert.deepEqual(JSON.parse(prompt.split('\n')[1]), group);
  }
  assert.deepEqual(calls.flatMap(group => group.pairs), review.pairs);
  assert.equal(doc.version().edited.length, locations.length);
});

test('A21 judging one portion still uses evidence from the title, summary, table and foot of the entire model', async () => {
  const lines = ndjson(
    { ...header, title: '강당 점검' },
    para('한글'.repeat(1501), 'first'),
    para('강당과 교실의 ' + after, 'left'),
    para('한글'.repeat(1501), 'second'),
    para('별관과 연습실과 식당의 ' + after, 'right'),
    { t: 'table', id: 'details', head: ['장소', '상태'], rows: [['교실', '양호']] },
    { t: 'foot', address: '가온시 별관' },
    { ...meta, summary: '연습실 점검 결과' },
    { t: 'end' },
  );
  const { model, prose, rules, map } = await prepareEdits(parseModel(lines));
  assert.equal(prose.portions.length, 2);
  function fixes(part) {
    return ndjson({ t: 'fix', at: part.portion === 1 ? 'left' : 'right', rule: 'S01', text: after },
      { t: 'done', portion: part.portion, read: part.places.length });
  }
  const { reviews } = checkEdits(model, prose.portions.map(fixes).join(''), { rules, map, portions: prose.portions });
  const calls = [];
  const engine = writer(lines, (part, send) => send(fixes(part)), null, (group, send) => {
    calls.push(group);
    send(verdicts([group]));
  });
  const doc = createSession({ engine, clock: clock() });
  await doc.done;
  assert.deepEqual(calls.sort((a, b) => a.portion - b.portion), reviews);
  assert.deepEqual(calls.map(group => group.pairs[0].only), [[], ['식당']]);
});

async function confirmNeeded(dir, args, input, request, json) {
  const context = io(dir, input);
  if (request) context.request = request;
  assert.equal(await main(json ? [...args, '--json'] : args, context), 6);
  const result = JSON.parse(context.stdout.text);
  assert.equal(result.error.code, 'confirm-needed');
  assert.equal(result.reviews.length, 1);
  const [review] = result.reviews;
  assert.deepEqual(review.pairs[0].only, []);
  assert.deepEqual(review.pairs[1].only, ['급식실', '강당']);
  assert.deepEqual(review.pairs.at(-1).only, ['주차장']);
  if (json) {
    assert.doesNotMatch(context.stderr.text, /102번/);
  } else {
    assert.match(context.stderr.text, /101번 없음/);
    assert.match(context.stderr.text, /102번 급식실, 강당/);
    assert.match(context.stderr.text, /111번 주차장/);
  }
  return review;
}

test('A21 plain output distinguishes missing only from [] and shows all eight words in order', async t => {
  const { dir, request } = await chat(t);
  const words = ['분관', '본관', '매점', '교실', '강당', '옥상', '강의실', '창고'];
  const pair = { marked: '⟦본관⟧ ' + after, after, added: [] };
  const pairs = [
    { ...pair, pair: 101 },
    { ...pair, pair: 102, only: [] },
    { ...pair, pair: 103, marked: '⟦' + words.join(' ') + '⟧ ' + after, only: words },
  ];
  const reviews = [{ portion: 1, portions: 1, key: keyFor({}, pairs), pairs }];
  const context = io(dir, edits);
  context.request = options => {
    if (!options.path.endsWith('/edits')) return request(options);
    throw responseError({ code: 'confirm-needed', message: '수정안을 확인하십시오.' }, { reviews, rejected: [] });
  };
  assert.equal(await main(['push', '--doc', 'abcdefgh', '--edit', '-'], context), 6);
  assert.deepEqual(JSON.parse(context.stdout.text).reviews, reviews);
  assert.doesNotMatch(context.stderr.text, /101번/);
  assert.match(context.stderr.text, /102번 없음/);
  assert.ok(context.stderr.text.includes('103번 ' + words.join(', ')));
});

const given = '“급식실과 강당의”를 그대로 적으십시오. 문서에 없는 안내입니다.';

test('A21 rechecking the file respects dictated spans without hiding missing text or negated requests', async t => {
  const dir = await temp(t);
  async function buildWith(request) {
    await writeFile(join(dir, 'request'), request);
    const result = await cli(dir, ['build', '-', '--out', 'files', '--overwrite', '--given', 'request'], sample);
    assert.equal(result.code, 0);
    return result.data.findings;
  }
  const fixed = await buildWith('그대로 적을 문구는 “' + body + '”, “새로 지은 분관”입니다.');
  assert.equal(fixed.filter(f => f.rule === 'dictated-missing').length, 1);
  assert.ok(!fixed.some(f => f.group === 'style'));
  const negated = await buildWith('“' + body + '”를 그대로 쓰지 말고 다듬으십시오.');
  assert.ok(negated.some(f => f.group === 'style'));
  assert.ok(!negated.some(f => f.rule === 'dictated-missing'));
});

test('A21 dictated words stay fixed and never reach the judge as a proposed deletion', async () => {
  const portions = [];
  const calls = [];
  const engine = writer(source, (part, send) => {
    portions.push(part);
    send(edits);
  }, null, (group, send) => {
    calls.push(group);
    send(verdicts([group]));
  });
  const doc = createSession({ engine, clock: clock(), input: { request: given } });
  await doc.done;
  const place = portions[0].places.find(p => p.at === 'p1');
  assert.ok(place.fixed.includes(locations[1]));
  assert.equal(calls.flatMap(group => group.pairs).length, locations.length - 1);
  assert.doesNotMatch(JSON.stringify(calls), /급식실|강당|문서에 없는 안내/);
  assert.equal(doc.version().model.body[1].text, locations[1] + ' ' + after);
});

test('A21 build and push protect the same dictated words before creating reviews', async t => {
  const { dir, request } = await chat(t);
  await writeFile(join(dir, 'request'), given);
  await writeFile(join(dir, 'edits'), edits);
  const built = await cli(dir, ['build', '-', '--out', 'out', '--given', 'request', '--edit', 'edits'], source);
  assert.equal(built.code, 6);
  const { id } = (await cli(dir, ['push', '-', '--given', 'request', '--final'], source, { request })).data;
  const pushed = await cli(dir, ['push', '--doc', id, '--edit', '-'], edits, { request });
  assert.equal(pushed.code, 6);
  assert.deepEqual(pushed.data.reviews, built.data.reviews);
  assert.equal(built.data.reviews[0].pairs.length, locations.length - 1);
  assert.doesNotMatch(JSON.stringify(built.data.reviews), /급식실|강당|문서에 없는 안내/);
  assert.deepEqual(built.data.rejected.map(item => item.at), ['p1']);
});

for (const json of [false, true]) {
  const mode = json ? 'JSON' : 'plain';
  test('A21 build --edit preserves only and rejects the old key in ' + mode, async t => {
    const dir = await temp(t);
    const { review, legacyKey } = await expected();
    await writeFile(join(dir, 'edits'), edits);
    const args = ['build', '-', '--out', 'out', '--edit', 'edits'];
    const sent = await confirmNeeded(dir, args, source, null, json);
    assert.deepEqual(sent, review);
    await writeFile(join(dir, 'confirm'), verdicts([{ ...review, key: legacyKey }]));
    const retry = [...args, '--confirm', 'confirm'];
    assert.deepEqual(await confirmNeeded(dir, retry, source, null, json), sent);
    await writeFile(join(dir, 'confirm'), verdicts([sent]));
    assert.equal((await cli(dir, retry, source)).code, 0);
  });

  test('A21 push --edit round-trips only through HTTP and retains it on retry in ' + mode, async t => {
    const { review, legacyKey } = await expected();
    const { dir, request } = await chat(t);
    const { id } = (await cli(dir, ['push', '-', '--final'], source, { request })).data;
    const args = ['push', '--doc', id, '-'];
    const sent = await confirmNeeded(dir, [...args, '--edit'], edits, request, json);
    assert.deepEqual(sent, review);
    const retry = [...args, '--confirm'];
    const wrong = verdicts([{ ...review, key: legacyKey }]);
    assert.deepEqual(await confirmNeeded(dir, retry, wrong, request, json), sent);
    assert.equal((await cli(dir, retry, verdicts([sent]), { request })).code, 0);
  });
}
