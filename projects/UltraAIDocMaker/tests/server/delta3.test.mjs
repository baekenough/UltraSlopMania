import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { main } from '../../skills/ultra-ai-doc-maker/lib/server/cli.mjs';
import { createSession } from '../../skills/ultra-ai-doc-maker/lib/server/session.mjs';
import { writeState } from '../../skills/ultra-ai-doc-maker/lib/server/state.mjs';
import { wordingFor } from '../../skills/ultra-ai-doc-maker/lib/make.mjs';
import { readHwpxContent } from '../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs';
import { readDocxContent } from '../../skills/ultra-ai-doc-maker/lib/docx/content.mjs';
import { compareContent } from '../../skills/ultra-ai-doc-maker/lib/docx/parity.mjs';
import {
  body, cli, clock, fix, fixed, header, host, io, meta, model, ndjson, para, setup, temp, transport, until,
} from './helpers.mjs';
import { pageClient, pageState } from './page.mjs';
import { deferred, verdicts, writer } from './stubs/engine.mjs';

const end = { t: 'end' };
const fixAt = at => ({ t: 'fix', at, rule: 'S01', text: fixed });
const done = (portion, read) => ({ t: 'done', portion, read });
const several = n => ndjson(header, ...Array.from({ length: n }, (_, i) => [
  para('한글'.repeat(1501), 'p' + (i + 1)), para(body, 'b' + (i + 1)),
]).flat(), meta, end);
const keep = () => ({ say: 'keep', lost: 'doubt', why: '의미를 다시 확인해야 합니다.' });

function editPart(part, accept) {
  accept(ndjson(fixAt('b' + part.portion), done(part.portion, part.places.length)));
}

async function chat(t, input = model) {
  const saved = [];
  const store = { async save(id, version) { saved.push(version); }, async flush() {} };
  const server = await setup(t, { store });
  const { dir, env, app, token } = server;
  await writeState({ url: 'http://' + host + '/', port: 4220, instanceId: 'test', pid: process.pid,
    startedAt: 1, token }, env);
  const request = transport(app.handler);
  const run = (args, lines) => cli(dir, args, lines, { request });
  const stream = await server.get('/api/events');
  const { id } = (await run(['push', '--final', '-'], input)).data;
  const push = (flag, text) => run(['push', '--doc', id, flag, '-'], text);
  return { ...server, saved, stream, id, run, push, request, base: '/api/docs/' + id + '/' };
}

test('A21 build stops before rendering, checks all keys again and keeps earlier files unchanged', async t => {
  const dir = await temp(t);
  const args = ['build', 'model', '--out', 'out', '--overwrite'];
  await writeFile(join(dir, 'model'), several(2));
  await writeFile(join(dir, 'edits'), ndjson(fixAt('b1'), done(1, 3), fixAt('b2'), done(2, 3)));
  const first = (await cli(dir, args)).data;
  const before = await Promise.all([first.hwpx, first.docx].map(file => readFile(file)));
  args.push('--edit', 'edits');
  const context = io(dir);
  assert.equal(await main(args, context), 6);
  const response = JSON.parse(context.stdout.text);
  assert.deepEqual(Object.keys(response).sort(), ['error', 'rejected', 'reviews']);
  assert.equal(response.error.code, 'confirm-needed');
  assert.match(response.error.message, /build .*--edit .*--confirm/);
  const { reviews } = response;
  assert.deepEqual(reviews.map(review => review.pairs[0].pair), [101, 201]);
  for (const review of reviews) {
    assert.deepEqual(Object.keys(review).sort(), ['key', 'pairs', 'portion', 'portions']);
    assert.match(review.key, /^[a-f0-9]{12}$/);
    assert.deepEqual(Object.keys(review.pairs[0]).sort(), ['added', 'after', 'marked', 'only', 'pair']);
  }
  const rejected = await cli(dir, ['build', 'model', '--out', 'missing', '--edit', 'edits']);
  assert.equal(rejected.code, 6);
  assert.ok(!(await readdir(dir)).includes('missing'));
  args.push('--confirm', 'confirm');
  for (const text of [verdicts(reviews.slice(1)), verdicts(reviews).replace(reviews[0].key, reviews[1].key),
    verdicts(reviews).replace('"pairs":1', '"pairs":2'), verdicts(reviews) + verdicts(reviews)]) {
    await writeFile(join(dir, 'confirm'), text);
    const wrong = await cli(dir, args);
    assert.equal(wrong.code, 6);
    assert.deepEqual(wrong.data.reviews, reviews);
  }
  for (const [i, file] of [first.hwpx, first.docx].entries()) assert.ok((await readFile(file)).equals(before[i]));
  await writeFile(join(dir, 'confirm'), verdicts(reviews));
  await writeFile(join(dir, 'model'), several(2).replace(header.title, '다른 제목'));
  const changed = await cli(dir, args);
  assert.equal(changed.code, 6);
  assert.notEqual(changed.data.reviews[0].key, reviews[0].key);
  await writeFile(join(dir, 'confirm'), verdicts(changed.data.reviews));
  const applied = await cli(dir, args);
  assert.equal(applied.code, 0);
  assert.deepEqual(applied.data.edited.map(item => item.at), ['b1', 'b2']);
  assert.equal(applied.data.wording.state, 'checked');
});

test('A21 a pending review blocks CLI fetch and a second edit but keeps the page and saved revision intact', async t => {
  const server = await chat(t);
  const { id, run, post, get, base, push, saved, stream, dir, session } = server;
  const api = await pageClient(server);
  const browser = await session();
  const original = await get(base + 'document.hwpx', browser);
  const firstRev = Number(original.headers['x-uadm-rev']);
  const changes = fix + ndjson(fixAt('missing'));
  const pending = await push('--edit', changes);
  assert.equal(pending.code, 6);
  assert.equal(pending.data.error.code, 'confirm-needed');
  assert.ok(pending.message.includes('push --doc ' + id + ' --confirm'));
  assert.equal(pending.data.rejected[0].at, 'missing');
  const { reviews } = pending.data;
  const answer = verdicts(reviews);
  for (const response of [
    await push('--edit', ''), await push('--confirm', ''),
    await push('--confirm', answer.replace(reviews[0].key, 'wrong')),
    await run(['fetch', '--doc', id, '--out', 'fetch', '--wait', '0']),
  ]) {
    assert.equal(response.code, 6);
    assert.deepEqual(response.data, pending.data);
  }
  assert.ok(!(await readdir(dir)).includes('fetch'));
  assert.equal((await post(base + 'confirm', answer, browser)).status, 403);
  assert.equal((await post(base + 'confirm', answer, {})).status, 403);
  const bad = await post(base + 'confirm', '{}');
  assert.equal(bad.status, 409);
  assert.deepEqual(bad.data(), pending.data);
  const state = await pageState(api);
  assert.equal(state.status, 'done');
  assert.equal(state.rev, firstRev);
  assert.deepEqual(state.wording, { state: 'unchecked', reason: 'confirm', read: 0, places: 3 });
  assert.ok(!stream.text().includes(reviews[0].key));
  assert.equal(saved.length, 1);
  assert.equal(saved[0].result.wording.reason, 'chat');
  for (const ext of ['hwpx', 'docx']) {
    const pageFile = await api.download(id, ext, firstRev, false);
    assert.ok(Buffer.from(await pageFile.blob.arrayBuffer()).equals(Buffer.from(saved[0].result[ext])));
  }
  const result = await push('--confirm', answer);
  assert.equal(result.code, 0);
  assert.equal(result.data.edited[0].after, fixed);
  assert.equal(saved.length, 2);
  assert.equal(saved[1].rev, firstRev + 1);
  assert.equal((await push('--confirm', answer)).data.error.code, 'not-ready');
  assert.equal((await push('--edit', fix)).data.error.code, 'edit-done');
  const fetched = await run(['fetch', '--doc', id, '--out', 'fetch']);
  assert.equal(fetched.data.rev, firstRev + 1);
  const kinds = stream.events().map(e => e.type);
  assert.equal(kinds.filter(k => k === 'doc.done').length, 2);
  assert.equal(kinds.filter(k => k === 'edit.done').length, 1);
});

test('A21 a committed correction or a page answer invalidates the open confirmation', async t => {
  const input = ndjson(header, para(body), para('개방일은 [[q:date]]입니다.', 'b2'),
    { t: 'question', id: 'date', label: '개방일', ask: '언제 엽니까?' }, meta, end);
  const server = await chat(t, input);
  const { push, id, saved } = server;
  const api = await pageClient(server);
  const first = (await push('--edit', fix)).data;
  await api.answer(id, { t: 'answer', id: 'date', value: '내일' });
  assert.equal((await push('--confirm', verdicts(first.reviews))).data.error.code, 'not-ready');
  const next = (await push('--edit', fix)).data;
  assert.notEqual(next.reviews[0].key, first.reviews[0].key);
  assert.equal((await push('--confirm', verdicts(first.reviews))).data.error.code, 'confirm-needed');
  await push('--final', ndjson(para('도서관을 엽니다.', 'b2')));
  assert.equal((await push('--confirm', verdicts(next.reviews))).data.error.code, 'not-ready');
  assert.equal(saved.at(-1).model.body[0].text, body);
  assert.equal(saved.at(-1).result.wording.reason, 'chat');
});

test('A21 done alone keeps the original, valid keep shows why and closes the pass', async t => {
  for (const decide of [keep, () => null]) {
    const { dir, id, request, saved, push } = await chat(t);
    const { reviews } = (await push('--edit', fix)).data;
    const context = { ...io(dir, verdicts(reviews, decide)), request };
    assert.equal(await main(['push', '--doc', id, '--confirm', '-'], context), 0);
    assert.equal(saved[1].model.body[0].text, body);
    assert.deepEqual(saved[1].edited, []);
    assert.equal(saved[1].rejected[0].reason, decide === keep ? 'lost' : 'not-judged');
    assert.equal(saved[1].result.wording.reason, decide === keep ? null : 'judge');
    assert.match(context.stderr.text, /고치지 않은 제안/);
    if (decide === keep) assert.ok(context.stderr.text.includes(keep().why));
  }
});

test('A21 invalid flag combinations cannot join the two push stages', async t => {
  const dir = await temp(t);
  for (const args of [['push', '--confirm'], ['push', '--doc', 'abcdefgh', '--confirm', '--final'],
    ['push', '--doc', 'abcdefgh', '--edit', '--confirm'], ['build', 'input', '--out', 'new', '--confirm', 'file']]) {
    assert.equal((await cli(dir, args)).data.error.code, 'usage');
  }
});

test('A21 absent place-level verdict data cannot vouch for an incomplete portion', () => {
  const prose = { places: 6, portions: [1, 2, 3].map(portion => ({ portion, places: [1, 2] })) };
  assert.deepEqual(wordingFor(prose, [], { read: [1, 2], judged: [2, 3], reason: 'judge' }),
    { state: 'partly', reason: 'judge', read: 2, places: 6 });
});

test('A21 four simultaneous portions, prompt judging and identical decisions in either completion order', async () => {
  async function run(order) {
    const editors = Array.from({ length: 4 }, deferred);
    const judges = Array.from({ length: 4 }, deferred);
    const started = [];
    const reviews = [];
    let active = 0;
    let peak = 0;
    const engine = writer(several(4), async (part, accept) => {
      started.push(part.portion);
      peak = Math.max(peak, ++active);
      await editors[part.portion - 1].promise;
      active--;
      editPart(part, accept);
    }, null, async (review, accept) => {
      peak = Math.max(peak, ++active);
      reviews.push(review);
      await judges[review.portion - 1].promise;
      active--;
      accept(verdicts([review]));
    });
    const doc = createSession({ engine, clock: clock() });
    await until(() => started.length === 4);
    for (const number of order) {
      editors[number - 1].resolve();
      await until(() => reviews.some(r => r.portion === number));
      judges[number - 1].resolve();
    }
    await doc.done;
    assert.equal(peak, 4);
    assert.deepEqual(started, [1, 2, 3, 4]);
    assert.deepEqual(reviews.map(r => r.portion), order);
    for (const review of reviews) {
      assert.deepEqual(Object.keys(review).sort(), ['key', 'pairs', 'portion', 'portions']);
      assert.equal(review.pairs[0].pair, review.portion * 100 + 1);
      assert.equal(review.portions, 4);
    }
    const { result, edited, rejected, model: updated } = doc.version();
    assert.equal(result.wording.state, 'checked');
    assert.deepEqual(edited.map(e => e.at), ['b1', 'b2', 'b3', 'b4']);
    return { updated, edited, rejected, reviews: reviews.sort((a, b) => a.portion - b.portion) };
  }
  assert.deepEqual(await run([1, 2, 3, 4]), await run([3, 4, 2, 1]));
});

test('A21 a failed judge and one with a foreign trailing verdict leave the third portion intact', async () => {
  const engine = writer(several(3), editPart, null, (review, accept) => {
    accept(verdicts([review]));
    if (review.portion === 2) throw new Error('discard partial result');
    if (review.portion === 1) accept(verdicts([review]).split('\n')[0].replace('"pair":101', '"pair":201'));
  });
  const doc = createSession({ engine, clock: clock() });
  await doc.done;
  const { model: updated, result, edited, rejected } = doc.version();
  assert.deepEqual(result.wording, { state: 'partly', reason: 'judge', read: 6, places: 8 });
  assert.deepEqual(edited.map(e => e.at), ['b3']);
  for (const id of ['b1', 'b2']) {
    assert.equal(updated.body.find(b => b.id === id).text, body);
    assert.equal(rejected.find(r => r.at === id).reason, 'not-judged');
  }
  assert.equal(engine.calls.filter(stage => stage === 'judge').length, 3);
  assert.ok(compareContent(await readHwpxContent(result.hwpx), await readDocxContent(result.docx)).equal);
});

test('A21 a judge gets 15 seconds, no retry and no late writes, with the injected clock', async () => {
  const timer = clock();
  const gate = deferred();
  let signal;
  const engine = writer(model, editPart, null, async (review, accept, active) => {
    signal = active;
    await gate.promise;
    accept(verdicts([review]));
  });
  const doc = createSession({ engine, clock: timer });
  await until(() => signal);
  timer.tick(14999);
  assert.ok(!signal.aborted);
  timer.tick(1);
  assert.ok(signal.aborted);
  await doc.done;
  const version = doc.version();
  assert.equal(version.result.wording.reason, 'judge');
  assert.equal(version.model.body[0].text, body);
  gate.resolve();
  await setImmediate();
  assert.equal(doc.version(), version);
  assert.deepEqual(engine.calls, ['write', 'edit', 'judge']);
});

test('A21 a single page adds one judge call and only its simulated elapsed time', async () => {
  const timer = clock();
  const engine = writer(model, (part, accept) => {
    timer.tick(4000);
    editPart(part, accept);
  }, null, (review, accept) => {
    timer.tick(7000);
    accept(verdicts([review]));
  });
  const doc = createSession({ engine, clock: timer });
  await doc.done;
  assert.equal(timer.now() - 4000, 7000);
  assert.deepEqual(engine.calls, ['write', 'edit', 'judge']);
  assert.equal(doc.version().edited[0].after, fixed);
});

test('A21 skip and cancel abort a judge and an editor together, including late callbacks', async () => {
  for (const action of ['skipEdit', 'cancel']) {
    const gate = deferred();
    const signals = [];
    const events = [];
    const engine = writer(several(2), async (part, accept, signal) => {
      if (part.portion === 2) {
        signals.push(signal);
        await gate.promise;
      }
      editPart(part, accept);
    }, null, async (review, accept, signal) => {
      signals.push(signal);
      await gate.promise;
      accept(verdicts([review]));
    });
    const doc = createSession({ engine, clock: clock(), emit: type => events.push(type) });
    await until(() => signals.length === 2);
    doc[action]();
    assert.ok(signals.every(s => s.aborted));
    await doc.done;
    const count = events.length;
    gate.resolve();
    await setImmediate();
    assert.equal(events.length, count);
    assert.equal(engine.calls.filter(c => c === 'judge').length, 1);
    if (action === 'cancel') assert.equal(doc.version(), null);
    else {
      assert.equal(doc.version().result.wording.reason, 'skipped');
      assert.deepEqual(doc.version().edited, []);
    }
  }
});

test('A21 a tool call or isolation failure in the judge discards earlier decisions and disables the engine', async t => {
  for (const code of ['tool-blocked', 'engine-isolation']) {
    const engine = writer(several(2), editPart, null, async (review, accept) => {
      if (review.portion === 1) return accept(verdicts([review]));
      await setImmediate();
      throw Object.assign(new Error('private diagnostic'), { code });
    });
    const { get, post, session } = await setup(t, { engine });
    const browser = await session();
    const stream = await get('/api/events', browser);
    const input = JSON.stringify({ request: '도서관 계획' });
    assert.equal((await post('/api/docs', input, browser)).status, 202);
    await until(() => stream.events().at(-1)?.type === 'doc.done');
    const last = kind => stream.events().filter(e => e.type === kind).at(-1).data;
    assert.deepEqual(last('edit.done').edited, []);
    assert.equal(last('checks').wording.reason, 'engine');
    assert.equal(last('hello').engine, 'host');
    assert.equal(last('hello').notice.code, 'engine-isolation');
    assert.equal((await post('/api/docs', input, browser)).data().error.code, 'host-mode');
    assert.doesNotMatch(stream.text(), /private diagnostic/);
  }
});

test('A21 missing, malformed, repeated, contradictory and misplaced verdicts keep the original', async () => {
  for (const mode of ['missing', 'broken', 'double', 'conflict', 'misplaced']) {
    const engine = writer(model, editPart, null, (review, accept) => {
      const [drop, close] = verdicts([review]).split('\n');
      const retain = verdicts([review], keep).split('\n')[0];
      const lines = {
        missing: [close], broken: [drop.slice(0, -1), close], double: [drop, drop, close],
        conflict: [drop, retain, close], misplaced: [drop, close.replace('"portion":1', '"portion":2')],
      };
      accept(lines[mode].join('\n'));
    });
    const doc = createSession({ engine, clock: clock() });
    await doc.done;
    const version = doc.version();
    assert.equal(version.result.wording.reason, 'judge', mode);
    assert.equal(version.model.body[0].text, body, mode);
    assert.equal(version.rejected[0].reason, 'not-judged', mode);
  }
});

test('A21 quota and login errors in the judge stop the remaining calls without disabling the engine', async () => {
  for (const code of ['limit', 'not-logged-in']) {
    const gate = deferred();
    const running = [];
    let disabled = false;
    const engine = writer(several(4), async (part, accept, signal) => {
      if (part.portion > 1) {
        running.push(signal);
        await gate.promise;
      }
      editPart(part, accept);
    }, null, () => { throw Object.assign(new Error(), { code }); });
    const doc = createSession({ engine, clock: clock(), onIsolationFailure() { disabled = true; } });
    await doc.done;
    assert.equal(disabled, false);
    assert.equal(doc.version().result.wording.reason, 'judge');
    assert.deepEqual(doc.version().edited, []);
    assert.equal(running.length, 3);
    assert.ok(running.every(signal => signal.aborted));
    gate.resolve();
    await setImmediate();
    assert.deepEqual(engine.calls, ['write', 'edit', 'edit', 'edit', 'edit', 'judge']);
  }
});

test('A21 an editor with only rejected changes needs no judge or confirmation', async () => {
  const rejected = ndjson({ ...fixAt('b1'), text: '도서관이 5곳입니다.' }, done(1, 3));
  const engine = writer(model, (_input, accept) => accept(rejected));
  const doc = createSession({ engine, clock: clock() });
  await doc.done;
  assert.deepEqual(engine.calls, ['write', 'edit']);
  assert.equal(doc.version().result.wording.state, 'checked');
  assert.equal(doc.version().rejected.length, 1);
  const chatDoc = createSession({ clock: clock() });
  await chatDoc.push(model, true);
  const result = await chatDoc.edit(rejected);
  assert.deepEqual(result.edited, []);
  assert.equal(result.wording.state, 'checked');
  assert.equal(chatDoc.confirmation(), null);
});
