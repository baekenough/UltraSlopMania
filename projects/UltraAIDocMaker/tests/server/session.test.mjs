import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { createSession } from '../../skills/ultra-ai-doc-maker/lib/server/session.mjs';
import { createEngine } from '../../skills/ultra-ai-doc-maker/lib/engines/index.mjs';
import { compareFacts } from '../../skills/ultra-ai-doc-maker/lib/rules/facts.mjs';
import { readHwpxContent } from '../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs';
import { readDocxContent } from '../../skills/ultra-ai-doc-maker/lib/docx/content.mjs';
import { compareContent } from '../../skills/ultra-ai-doc-maker/lib/docx/parity.mjs';
import { setup, model, header, para, body, fixed, fix, meta, ndjson, clock, until } from './helpers.mjs';
import { writer, deferred, reviewEdit } from './stubs/engine.mjs';

function session(engine, options = {}) {
  const timer = clock();
  const events = [];
  const doc = createSession({
    engine, clock: timer, emit(type, data) { events.push({ type, data }); }, ...options,
  });
  return { doc, events, timer };
}

test('A15 correction batches roll back on refusal, validation failure, cancellation and silence', async () => {
  const { doc, timer } = session(null);
  assert.match(doc.id, /^[a-z0-9]{8,32}$/);
  timer.tick(59000);
  await doc.push(model, false);
  timer.tick(59999);
  await doc.push('', true);
  const original = doc.files();
  const changed = ndjson(para('도서관 2곳을 엽니다.'));
  await doc.push(changed, false, 'one');
  await assert.rejects(doc.push(changed, true, 'two'), { code: 'busy' });
  assert.equal(doc.files().rev, original.rev);
  assert.equal(doc.version(), null);
  const rejected = await doc.push('{"t":"foot","approval":"거절"}', true, 'one');
  assert.equal(rejected.refused[0].reason, 'human-only');
  assert.equal(doc.status, 'done');
  assert.deepEqual(doc.files(), original);
  await assert.rejects(doc.push(ndjson(para('[[q:missing]]')), true), { code: 'model-invalid' });
  assert.deepEqual(doc.files(), original);
  await doc.push(changed, false);
  doc.cancel();
  assert.deepEqual(doc.files(), original);
  await doc.push(changed, false);
  timer.tick(60000);
  assert.equal(doc.status, 'done');
  assert.deepEqual(doc.files(), original);
  await doc.push(changed, true);
  assert.equal(doc.files().rev, original.rev + 1);
  assert.match(doc.version().model.body[0].text, /2곳/);
  const empty = session(null);
  empty.timer.tick(30 * 60000 - 1);
  assert.equal(empty.doc.status, 'writing');
  empty.timer.tick(1);
  assert.equal(empty.doc.status, 'cancelled');
  assert.match(empty.events.at(-1).data.message, /30분/);
  assert.equal(empty.doc.files(), null);
});

test('A21 all fact kinds, unknown place, duplicate fix, deletion, new finding, keep and a cut-off tail', async () => {
  const { doc } = session(null);
  const cases = [
    ['3개', '4개', 'number'], ['2027. 2. 1.', '2027. 2. 2.', 'date'],
    ['가온시', '해든군', 'name'], ['「가온법」', '「해든법」', 'citation'],
    ['“가온”', '“해든”', 'quote'], ['[[q:day]]', '', 'question'],
    ['확인하지 않았습니다.', '확인했습니다.', 'negation'], ['할 예정입니다.', '했습니다.', 'certainty'],
    ['개방합니다.', '혁신적인 개방입니다.', 'new-finding'], ['3개', '', 'number'],
  ];
  for (const [before, after, kind] of cases.slice(0, 6)) {
    const facts = compareFacts(before, after, { names: ['가온시'] });
    assert.ok(facts.differences.some(item => item.kind === kind), kind);
  }
  const lines = ndjson(header, ...cases.map(([text], i) => para('결론적으로 ' + text, 'b' + i)),
    { t: 'question', id: 'day', label: '날짜', ask: '언제입니까?' }, para(body, 'ok'), para(body, 'keep'), meta, { t: 'end' });
  const reply = await doc.push(lines, true);
  assert.ok(!reply.places.some(place => place.at === 'b5'));
  const edits = ndjson(...cases.map(([, text], i) => ({ t: 'fix', at: 'b' + i, rule: 'S03', text })),
    { t: 'fix', at: 'foot', rule: 'S01', text: '변경' }, { t: 'fix', at: 'ok', rule: 'S01', text: fixed },
    { t: 'fix', at: 'ok', rule: 'S01', text: '또 변경' }, { t: 'keep', at: 'keep', why: 'fact' }) + '{"t":"fix"';
  const result = await reviewEdit(doc, edits, ({ after }) => after === fixed
    ? { say: 'drop', lost: null, why: '꾸밈말만 빠집니다.' }
    : { say: 'keep', lost: 'fact', why: '기존 결론이 달라집니다.' });
  assert.deepEqual(result.rejected.map(item => item.at).sort(), [...cases.map((_, i) => 'b' + i), 'foot', 'ok']);
  for (const [i, [original, , reason]] of cases.entries()) {
    const allowed = ['negation', 'certainty'].includes(reason) ? ['lost', 'new-word', 'binding']
      : [reason === 'question' ? 'place' : reason];
    // A replacement can introduce a new word or rearrange tokens as well as changing a fact.
    if (i < 5 || reason === 'new-finding') allowed.push('new-word');
    if (reason === 'date') allowed.push('order');
    const item = result.rejected.find(r => r.at === 'b' + i);
    assert.ok(allowed.includes(item.reason), reason + ' ' + item.reason);
    assert.ok(item.message);
    assert.equal(doc.version().model.body[i].text, '결론적으로 ' + original);
  }
  assert.deepEqual(result.rejected.filter(r => ['foot', 'ok'].includes(r.at)).map(r => r.reason), ['place', 'twice']);
  assert.deepEqual(result.edited, [{ at: 'ok', rule: 'S01', before: body, after: fixed }]);
  assert.deepEqual(result.kept, [{ at: 'keep', why: 'fact' }]);
  assert.ok(result.findings.some(f => f.where.block === 'keep'));
  await assert.rejects(doc.edit(fix), { code: 'edit-done' });
  await doc.push(ndjson(para('도서관 2곳을 엽니다.', 'b0')), true);
  assert.match(doc.version().model.body[0].text, /2곳/);
  assert.equal((await reviewEdit(doc, ndjson({ t: 'fix', at: 'keep', rule: 'S01', text: fixed }))).edited.length, 1);
});

test('A21 automatic editing runs exactly once while writing and rebuilds both files and findings', async () => {
  let observed;
  const engine = writer(model, (input, accept) => {
    observed = [doc.status, input.places.map(place => place.at), doc.files()];
    accept(fix);
  });
  const { doc, events } = session(engine);
  await doc.done;
  assert.deepEqual(observed, ['writing', ['title', 'b1', 'summary'], null]);
  assert.deepEqual(engine.calls, ['write', 'edit', 'judge']);
  assert.equal(doc.status, 'done');
  assert.deepEqual(events.slice(-5).map(event => event.type), ['edit.start', 'edit.done', 'preview', 'checks', 'doc.done']);
  const { result } = doc.version();
  assert.deepEqual(result.wording, { state: 'checked', reason: null, read: 3, places: 3 });
  assert.ok(result.final);
  assert.equal(result.places.length, 0);
  assert.ok(!result.findings.some(f => f.severity === 'error' || f.group === 'style'));
  const hwpx = await readHwpxContent(result.hwpx);
  const docx = await readDocxContent(result.docx);
  assert.ok(compareContent(hwpx, docx).equal);
  assert.ok(JSON.stringify(hwpx.content).includes(fixed));
  await assert.rejects(doc.edit(fix), { code: 'edit-done' });
});

test('A21 edit rejection, timeout, late callbacks and skip keep the written text and end in doc.done', async () => {
  for (const mode of ['failure', 'timeout', 'skip']) {
    const gate = deferred();
    let signal;
    const engine = writer(model, async (_input, accept, active) => {
      signal = active;
      if (mode === 'failure') throw new Error('untrusted');
      await gate.promise;
      accept(fix);
    });
    const { doc, timer, events } = session(engine);
    if (mode !== 'failure') {
      await until(() => signal);
      timer.tick(59999);
      assert.equal(doc.status, 'writing');
      if (mode === 'skip') doc.skipEdit();
      else timer.tick(1);
      assert.ok(signal.aborted);
    }
    await doc.done;
    gate.resolve();
    await setImmediate();
    assert.equal(doc.status, 'done');
    assert.equal(doc.version().model.body[0].text, body);
    const reason = { failure: 'engine', skip: 'skipped', timeout: 'time' }[mode];
    assert.deepEqual(doc.version().result.wording, { state: 'unchecked', reason, read: 0, places: 3 });
    assert.equal(doc.version().result.places[0].at, 'b1');
    assert.deepEqual(engine.calls, ['write', 'edit']);
    assert.equal(events.at(-1).type, 'doc.done');
    assert.ok(!events.some(event => event.type === 'doc.error'));
  }
});

test('A21 skip before and after edit is harmless, cancel stops the document, no-edit is final', async () => {
  const gate = deferred();
  const engine = writer(model, () => gate.promise);
  const { doc } = session(engine);
  doc.skipEdit();
  await until(() => doc.editing);
  doc.cancel();
  gate.resolve();
  await doc.done;
  assert.equal(doc.status, 'cancelled');
  const disabled = writer(model, () => assert.fail('editing disabled'));
  const other = session(disabled, { edit: false });
  await other.doc.done;
  other.doc.skipEdit();
  assert.equal(other.doc.status, 'done');
  assert.deepEqual(disabled.calls, ['write']);
  assert.deepEqual(other.doc.version().result.wording, { state: 'unchecked', reason: 'off', read: 0, places: 3 });
  const clean = writer(model.replace(body, fixed), (part, accept) => {
    assert.ok(part.places.every(p => !p.findings.length));
    accept(ndjson({ t: 'done', portion: 1, read: 3 }));
  });
  const checked = session(clean);
  await checked.doc.done;
  assert.deepEqual(clean.calls, ['write', 'edit']);
  assert.equal(checked.doc.version().result.wording.state, 'checked');
});

test('A15 first and total writer timeouts, engine failure and late text do not retry', async () => {
  for (const starts of [false, true]) {
    const gate = deferred();
    const engine = writer(model, null, async (_input, accept) => {
      if (starts) accept('{');
      await gate.promise;
      accept(model);
    });
    const { timer, doc, events } = session(engine);
    await until(() => engine.calls.length);
    timer.tick(starts ? 120000 : 20000);
    await doc.done;
    gate.resolve();
    await setImmediate();
    assert.equal(doc.status, 'error');
    assert.deepEqual(engine.calls, ['write']);
    assert.equal(events.at(-1).type, 'doc.error');
    assert.equal(doc.files(), null);
  }
});

test('A21 HTTP skip and engine isolation update hello without exposing diagnostics or discarding the draft', async t => {
  for (const mode of ['skip', 'engine-isolation', 'tool-blocked']) {
    const gate = deferred();
    const engine = writer(model, async () => {
      if (mode === 'skip') return gate.promise;
      throw Object.assign(new Error('private diagnostic'), { code: mode });
    });
    const { post, get, session: login } = await setup(t, { engine });
    const browser = await login();
    const stream = await get('/api/events', browser);
    const request = JSON.stringify({ request: '비공개 요청 문장' });
    const { id } = (await post('/api/docs', request, browser)).data();
    const path = '/api/docs/' + id + '/edit/skip';
    await until(() => engine.calls.includes('edit'));
    if (mode === 'skip') assert.equal((await post(path, '{}', browser)).status, 202);
    await until(() => stream.events().some(event => event.type === 'doc.done'));
    assert.equal((await post(path, '{}', browser)).status, 202);
    gate.resolve();
    assert.equal(stream.events().at(-1).type, 'doc.done');
    assert.doesNotMatch(stream.text(), /private diagnostic|비공개 요청 문장/);
    if (mode !== 'skip') {
      const hello = stream.events().filter(event => event.type === 'hello').at(-1);
      assert.equal(hello.data.engine, 'host');
      assert.equal(hello.data.notice.code, 'engine-isolation');
      assert.equal((await post('/api/docs', request, browser)).data().error.code, 'host-mode');
    }
  }
});

test('A21 real mock adapter, real parser, rules and files run without a provider', async () => {
  const engine = createEngine('mock', { env: {}, mockSpeed: 0 });
  await engine.start();
  try {
    const { doc, events } = session(engine);
    await doc.done;
    assert.equal(doc.status, 'done');
    assert.equal(events.filter(e => e.type === 'edit.start').length, 1);
    assert.ok(doc.files().docx);
    assert.equal(doc.version().result.questions.length, 1);
    const version = doc.version();
    assert.equal(version.result.wording.state, 'checked');
    assert.ok(version.edited.some(item => item.after === ''));
    assert.ok(version.rejected.some(item => item.at === 'b5' && item.reason === 'lost'));
    assert.match(version.model.body.find(item => item.id === 'b5').text, /열람실을 이용한/);
    assert.ok(version.kept.length);
    assert.ok(version.rejected.some(item => item.at === 'b3' && ['date', 'new-word', 'order'].includes(item.reason)));
    assert.match(version.model.body.find(item => item.id === 'b3').text, /2027\. 4\. 9\./);
  } finally {
    await engine.stop();
  }
});
