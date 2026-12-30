import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { createSession } from '../../skills/ultra-ai-doc-maker/lib/server/session.mjs';
import { inspectEdits, prepareEdits } from '../../skills/ultra-ai-doc-maker/lib/make.mjs';
import { parseModel } from '../../skills/ultra-ai-doc-maker/lib/core/parse.mjs';
import { readHwpxContent } from '../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs';
import { readDocxContent } from '../../skills/ultra-ai-doc-maker/lib/docx/content.mjs';
import { compareContent } from '../../skills/ultra-ai-doc-maker/lib/docx/parity.mjs';
import { body, clock, fixed, header, meta, ndjson, para, setup, until } from './helpers.mjs';
import { deferred, verdicts, writer } from './stubs/engine.mjs';

function sample(count, portions = 1) {
  const blocks = [];
  for (let p = 1; p <= portions; p++) {
    // Start a distinct portion without relying on fonts or a rendered page count.
    if (portions > 1) blocks.push(para('한글'.repeat(1501), 'pad' + p));
    for (let i = 1; i <= count; i++) blocks.push(para(body, 'b' + p + '-' + i));
  }
  return ndjson(header, ...blocks, meta, { t: 'end' });
}

function edits(part) {
  const fixes = part.places.filter(p => p.text === body)
    .map(p => ({ t: 'fix', at: p.at, rule: 'S01', text: fixed }));
  return ndjson(...fixes, { t: 'done', portion: part.portion, read: part.places.length });
}
const edit = (part, send) => send(edits(part));
const numbers = review => review.pairs.map(p => p.pair);
const range = (count, start = 1) => Array.from({ length: count }, (_, i) => start + i);

test('A21 judge batches of 1, 10, 11 and 38 preserve the portion key, pair ids and order', async () => {
  for (const count of [1, 10, 11, 38]) {
    const lines = sample(count);
    const version = await prepareEdits(parseModel(lines));
    const [part] = version.prose.portions;
    const [review] = inspectEdits(version, edits(part)).reviews;
    const groups = [];
    const engine = writer(lines, edit, null, (group, send) => {
      groups.push(group);
      send(verdicts([group]));
    });
    const doc = createSession({ engine, clock: clock() });
    await doc.done;
    assert.equal(groups.length, Math.ceil(count / 10));
    for (const [i, group] of groups.entries()) {
      assert.deepEqual(group, { ...review, pairs: review.pairs.slice(i * 10, i * 10 + 10) });
    }
    assert.deepEqual(groups.flatMap(numbers), range(count, 101));
    const result = doc.version();
    assert.equal(result.edited.length, count);
    assert.deepEqual(result.result.wording, { state: 'checked', reason: null, read: count + 2, places: count + 2 });
  }
});

test('A21 failed, late, wrongly closed and foreign groups lose only their own pairs', async () => {
  for (const mode of ['failed', 'late', 'portion', 'count', 'missing', 'duplicate', 'foreign']) {
    const timer = clock();
    const slow = deferred();
    const groups = [];
    let delayed;
    const engine = writer(sample(38), edit, null, async (group, send, signal) => {
      groups.push(group);
      const answer = verdicts([group]);
      if (group.pairs[0].pair !== 111) return send(answer);
      if (mode === 'failed') {
        send(answer);
        throw new Error('offline');
      }
      if (mode === 'late') {
        delayed = signal;
        await slow.promise;
        return send(answer);
      }
      if (mode === 'portion') return send(answer.replace('"portion":1', '"portion":2'));
      if (mode === 'count') return send(answer.replace('"pairs":10', '"pairs":38'));
      if (mode === 'missing') return send(answer.split('\n').slice(0, -2).join('\n'));
      if (mode === 'duplicate') return send(answer.replace('"key":', '"key":null,"key":'));
      send(verdicts([{ ...group, pairs: group.pairs.map(p => ({ ...p, pair: p.pair - 10 })) }]));
    });
    const doc = createSession({ engine, clock: timer });
    if (mode === 'late') {
      await until(() => delayed || doc.version());
      assert.ok(delayed);
      timer.tick(14999);
      assert.ok(!delayed.aborted);
      timer.tick(1);
      assert.ok(delayed.aborted);
    }
    await doc.done;
    const version = doc.version();
    assert.equal(groups.length, 4, mode);
    assert.deepEqual(version.result.wording, { state: 'partly', reason: 'judge', read: 30, places: 40 }, mode);
    assert.equal(version.edited.length, 28);
    assert.deepEqual(version.rejected.map(r => [r.at, r.reason]), range(10, 11).map(i => ['b1-' + i, 'not-judged']));
    for (const [i, block] of version.model.body.entries()) assert.equal(block.text, i >= 10 && i < 20 ? body : fixed);
    assert.equal(version.result.final, true);
    slow.resolve();
    await setImmediate();
    assert.equal(doc.version(), version);
  }
});

test('A21 a verdict after done loses the engine group, a missing chat verdict loses just its place', async t => {
  const input = sample(11);
  const partial = group => {
    const lines = verdicts([group]).trimEnd().split('\n');
    if (group.pairs[0].pair === 101) lines.push(lines.splice(2, 1)[0]);
    return lines.join('\n');
  };
  const engine = writer(input, edit, null, (group, accept) => accept(partial(group)));
  const doc = createSession({ engine, clock: clock() });
  await doc.done;
  assert.deepEqual(doc.version().result.wording, { state: 'partly', reason: 'judge', read: 3, places: 13 });
  assert.deepEqual(doc.version().edited.map(e => e.at), ['b1-11']);
  const { post, start, get } = await setup(t);
  const path = '/api/docs/' + await start() + '/';
  await post(path + 'lines?final=1', input);
  const part = (await get(path + 'prose?portion=1')).data();
  const pending = await post(path + 'edits', edits(part));
  assert.equal(pending.status, 409);
  const { reviews } = pending.data();
  assert.equal(reviews.length, 1);
  assert.equal(reviews[0].pairs.length, 11);
  const split = [reviews[0].pairs.slice(0, 10), reviews[0].pairs.slice(10)];
  const invalid = verdicts(split.map(pairs => ({ ...reviews[0], pairs })));
  assert.equal((await post(path + 'confirm', invalid)).status, 409);
  const result = await post(path + 'confirm', verdicts(reviews, p => p.pair === 103 ? null :
    { say: 'drop', lost: null, why: '꾸밈말만 빠집니다.' }));
  assert.equal(result.status, 200);
  assert.deepEqual(result.data().wording, { state: 'partly', reason: 'judge', read: 12, places: 13 });
  assert.equal(result.data().edited.length, 10);
});

test('A21 free slots take judges immediately while another editor is still running', async () => {
  const other = deferred();
  const release = deferred();
  const started = [];
  const engine = writer(sample(38, 2), async (part, send) => {
    if (part.portion === 2) await other.promise;
    edit(part, send);
  }, null, async (group, send) => {
    started.push(group);
    await release.promise;
    send(verdicts([group]));
  });
  const doc = createSession({ engine, clock: clock() });
  await until(() => started.length);
  await setImmediate();
  const first = started.map(g => g.pairs[0].pair);
  other.resolve();
  await setImmediate();
  const before = started.length;
  release.resolve();
  await doc.done;
  assert.deepEqual(first, [101, 111, 121]);
  assert.equal(before, 4);
  assert.equal(started.length, 8);
  assert.equal(doc.version().edited.length, 76);
});

test('A21 a late call holds its slot until release and the queued group gets its own 15 seconds', async () => {
  const timer = clock();
  const gates = Array.from({ length: 5 }, deferred);
  const signals = [];
  let active = 0;
  let peak = 0;
  const engine = writer(sample(41), edit, null, async (group, send, signal) => {
    const index = signals.push(signal) - 1;
    peak = Math.max(peak, ++active);
    await gates[index].promise;
    active--;
    send(verdicts([group]));
  });
  const doc = createSession({ engine, clock: timer });
  await until(() => signals.length === 4);
  timer.tick(15000);
  await setImmediate();
  assert.ok(signals.every(s => s.aborted));
  assert.equal(signals.length, 4);
  gates[2].resolve();
  await until(() => signals.length === 5);
  timer.tick(14999);
  assert.ok(!signals[4].aborted);
  gates[4].resolve();
  await doc.done;
  const saved = doc.version();
  assert.equal(peak, 4);
  assert.deepEqual(saved.edited.map(item => item.at), ['b1-41']);
  assert.deepEqual(saved.result.wording, { state: 'partly', reason: 'judge', read: 3, places: 43 });
  for (const gate of gates) gate.resolve();
  await setImmediate();
  assert.equal(doc.version(), saved);
});

test('A21 skip cancels the running groups and prevents any queued group from starting', async () => {
  const gate = deferred();
  const signals = [];
  const engine = writer(sample(51), edit, null, async (group, send, signal) => {
    signals.push(signal);
    await gate.promise;
    send(verdicts([group]));
  });
  const doc = createSession({ engine, clock: clock() });
  await until(() => signals.length === 4);
  doc.skipEdit();
  await doc.done;
  assert.ok(signals.every(s => s.aborted));
  gate.resolve();
  await setImmediate();
  assert.equal(signals.length, 4);
  assert.equal(doc.version().result.wording.reason, 'skipped');
  assert.equal(doc.version().edited.length, 0);
});

async function simulate(count, portions, editMs, judgeMs) {
  const timer = clock();
  const events = [];
  const calls = [];
  let peak = 0;
  let active = 0;
  async function delay(stage, ms, signal) {
    const entry = { stage, start: timer.now() };
    calls.push(entry);
    peak = Math.max(peak, ++active);
    await new Promise(resolve => {
      const id = timer.setTimeout(resolve, ms);
      signal.addEventListener('abort', () => {
        timer.clearTimeout(id);
        entry.aborted = true;
        resolve();
      }, { once: true });
    });
    active--;
    entry.end = timer.now();
  }
  const engine = writer(sample(count, portions), async (part, send, signal) => {
    await delay('edit', editMs, signal);
    edit(part, send);
  }, null, async (group, send, signal) => {
    await delay('judge', judgeMs, signal);
    send(verdicts([group]));
  });
  const doc = createSession({ engine, clock: timer, emit(type) { events.push(type); } });
  await until(() => calls.length);
  for (let elapsed = 0; active && elapsed < 181000; elapsed += 1000) {
    timer.tick(1000);
    await setImmediate();
  }
  await doc.done;
  const version = doc.version();
  assert.deepEqual(events.filter(e => e.startsWith('edit.') || e === 'doc.done'), ['edit.start', 'edit.done', 'doc.done']);
  return { calls, peak, elapsed: timer.now(), version };
}

test('A23 virtual 1, 3 and 12 pages share four slots for editors and judge groups', async t => {
  for (const [pages, count, portions, ms] of [[1, 13, 1, 13000], [3, 38, 1, 13000], [12, 38, 4, 34000]]) {
    const { calls, peak, elapsed, version } = await simulate(count, portions, 6000, 7000);
    const editors = calls.filter(c => c.stage === 'edit').length;
    const judges = calls.length - editors;
    t.diagnostic([pages, editors, judges, peak, elapsed, version.result.wording.read].join(' / '));
    assert.equal(editors, portions);
    assert.equal(judges, portions * Math.ceil(count / 10));
    assert.equal(peak, pages === 1 ? 2 : 4);
    assert.equal(elapsed, ms);
    assert.equal(calls.filter(c => c.stage === 'judge' && c.start === 6000).length, peak);
    assert.equal(version.edited.length, count * portions);
    assert.equal(version.result.wording.state, 'checked');
    const hwpx = await readHwpxContent(version.result.hwpx);
    const docx = await readDocxContent(version.result.docx);
    assert.ok(compareContent(hwpx, docx).equal);
  }
});

test('A21 stop at 180 seconds even with judge groups waiting in the queue', async () => {
  const { elapsed, peak, calls, version } = await simulate(31, 8, 50000, 14000);
  assert.equal(elapsed, 180000);
  assert.equal(peak, 4);
  assert.ok(calls.every(c => c.start < 180000));
  assert.equal(calls.filter(c => c.aborted).length, 4);
  assert.ok(calls.length < 40);
  assert.equal(version.result.wording.reason, 'judge');
  assert.equal(version.result.wording.read, version.result.wording.places - version.rejected.length);
  assert.equal(version.edited.length + version.rejected.length, 31 * 8);
});
