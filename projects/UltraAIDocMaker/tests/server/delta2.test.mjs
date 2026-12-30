import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { main } from '../../skills/ultra-ai-doc-maker/lib/server/cli.mjs';
import { createSession } from '../../skills/ultra-ai-doc-maker/lib/server/session.mjs';
import { writeState } from '../../skills/ultra-ai-doc-maker/lib/server/state.mjs';
import { readHwpxContent } from '../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs';
import { readDocxContent } from '../../skills/ultra-ai-doc-maker/lib/docx/content.mjs';
import { compareContent } from '../../skills/ultra-ai-doc-maker/lib/docx/parity.mjs';
import {
  body, cli, clock, fixed, header, host, io, meta, model, ndjson, para, setup, temp, transport, until,
} from './helpers.mjs';
import { deferred, verdicts, writer } from './stubs/engine.mjs';

const done = (portion, read) => ({ t: 'done', portion, read });
const fix = { t: 'fix', at: 'b1', rule: 'S01', text: fixed };
const end = { t: 'end' };
const long = '한글'.repeat(1501);
const many = n => ndjson(header, para(body), ...Array.from({ length: n }, (_, i) => para(long, 'p' + i)), meta, end);
const close = part => done(part.portion, part.places.length);

function verify(result, state, reason, read, places) {
  assert.deepEqual(result.wording, { state, reason, read, places });
  const warnings = result.findings.filter(item => item.rule === 'wording-unchecked');
  assert.equal(warnings.length, state === 'checked' ? 0 : 1);
  if (!warnings.length) return;
  const [finding] = warnings;
  assert.deepEqual([finding.group, finding.source, finding.severity], ['help', null, 'warning']);
  assert.equal(finding.message, read ? '문체를 일부만 확인했습니다.' : '문체를 확인하지 못했습니다.');
}

function runEngine(lines, edit, options = {}) {
  const seen = [];
  const timer = clock();
  const events = [];
  const engine = writer(lines, (part, accept, signal) => {
    seen.push(part.portion);
    return edit(part, accept, signal);
  });
  const doc = createSession({
    engine, clock: timer, emit(type, data) { events.push({ type, data }); }, ...options,
  });
  return { doc, seen, timer, events };
}

async function chat(t) {
  const server = await setup(t);
  const { dir, env, app, token } = server;
  await writeState({ url: 'http://' + host + '/', port: 4220, instanceId: 'test', pid: process.pid,
    startedAt: 1, token }, env);
  const request = transport(app.handler);
  const run = (args, lines) => cli(dir, args, lines, { request });
  return { ...server, run, request };
}

test('A21 prose is one exact line locally and by token, only after doc.done and only for an existing portion', async t => {
  const { run, dir, request, start, post, get, session } = await chat(t);
  const id = await start();
  const base = '/api/docs/' + id + '/';
  const path = base + 'prose?portion=';
  const early = await get(path + '1');
  assert.equal(early.status, 409);
  assert.equal(early.data().error.code, 'not-ready');
  const lines = many(2);
  await writeFile(join(dir, 'input'), lines);
  const stream = await get('/api/events');
  const published = (await post(base + 'lines?final=1', lines)).data();
  verify(published, 'unchecked', 'chat', 0, 5);
  assert.ok(published.final);
  assert.equal((await get(path + '1', await session())).status, 403);
  for (const invalid of ['0', '3', '9', '-1', '01', '1.1', '1&portion=1', '', 'a']) {
    const response = await get(path + invalid);
    assert.equal(response.status, 400, invalid);
    assert.equal(response.data().error.code, 'usage');
  }
  for (const args of [[], ['input', '--doc', id], ['input', '--portion', '0'], ['input', '--portion', '3'],
    ['--doc', id, '--portion', '3'], ['--doc', id, '--portion', '2.0']]) {
    const invalid = await run(['prose', ...args]);
    assert.equal(invalid.data.error.code, 'usage');
  }
  const parts = [];
  for (const number of [1, 2]) {
    const part = (await get(path + number)).data();
    parts.push(part);
    assert.deepEqual(Object.keys(part).sort(), ['institution', 'places', 'portion', 'portions', 'type']);
    assert.deepEqual([part.portion, part.portions, part.institution, part.type], [number, 2, '가온시', 'report']);
    assert.equal(part.places.find(p => p.at === 'p' + (number - 1)).text, long);
    for (const p of part.places) {
      assert.deepEqual(Object.keys(p).sort(), ['at', 'findings', 'fixed', 'text']);
      for (const finding of p.findings) {
        assert.deepEqual(Object.keys(finding).sort(), ['message', 'rule', 'suggest', 'text']);
      }
    }
    const flags = number === 1 ? [] : ['--portion', String(number)];
    for (const remote of [true, false]) {
      const context = io(dir);
      if (remote) context.request = request;
      const source = remote ? ['--doc', id, '--port', '4220'] : ['input'];
      assert.equal(await main(['prose', ...source, ...flags], context), 0);
      assert.equal(context.stdout.text, JSON.stringify(part) + '\n');
      assert.equal(context.stderr.text, '');
    }
  }
  const edits = ndjson(...parts.map(close));
  await writeFile(join(dir, 'edit'), edits);
  const local = await run(['build', 'input', '--out', 'local', '--edit', 'edit']);
  const remote = await run(['push', '--doc', id, '--edit', 'edit']);
  for (const { data } of [local, remote]) {
    verify(data, 'checked', null, 5, 5);
    assert.deepEqual([data.edited, data.rejected, data.kept], [[], [], []]);
    assert.equal(data.final, true);
  }
  assert.equal((await run(['push', '--doc', id, '--edit', 'edit'])).data.error.code, 'edit-done');
  const fetched = await run(['fetch', '--doc', id, '--out', 'remote']);
  assert.deepEqual(fetched.data.wording, remote.data.wording);
  const events = type => stream.events().filter(e => e.type === type).map(e => e.data);
  assert.deepEqual(events('edit.start'), [{ places: 5 }]);
  assert.deepEqual(events('edit.done'), [{ edited: [], rejected: [], kept: [], wording: remote.data.wording }]);
  assert.deepEqual(events('checks').map(data => data.wording), [published.wording, remote.data.wording]);
  assert.deepEqual(events('doc.done').map(data => data.rev), [fetched.data.rev - 1, fetched.data.rev]);
  await post(base + 'lines', ndjson(para(fixed)));
  assert.equal((await get(path + '1')).status, 409);
  await post(base + 'cancel');
  assert.deepEqual((await get(path + '1')).data(), parts[0]);
});

test('A21 answers are protected across batches, corrections and files, never inherited from a refused batch or another document', async t => {
  const { dir, run, get } = await chat(t);
  const question = { t: 'question', id: 'unit', label: '부서명', ask: '담당 부서는 어디입니까?' };
  const input = ndjson(header, para('[[q:unit]]'), para('[[q:unit]]에서 문서를 받습니다.', 'other'), question, meta);
  const answer = ndjson({ t: 'answer', id: 'unit', value: '안전과' }, end);
  await writeFile(join(dir, 'answers'), input + answer);
  const { data: part } = await run(['prose', 'answers']);
  assert.ok(!part.places.some(p => p.at === 'b1'));
  assert.ok(part.places.find(p => p.at === 'other').fixed.includes('안전과'));
  const { id } = (await run(['push', '--final', '-'], input)).data;
  const push = (text, ...flags) => run(['push', '--doc', id, '-', ...flags], text);
  const read = async () => (await run(['prose', '--doc', id])).data;
  assert.equal((await push(answer)).code, 0);
  const finalized = await push('', '--final');
  verify(finalized.data, 'unchecked', 'chat', 0, 3);
  assert.deepEqual(await read(), part);
  const changes = ndjson({ t: 'fix', at: 'b1', rule: 'S02', text: '' },
    { t: 'fix', at: 'other', rule: 'S01', text: '문서를 받습니다.' }, close(part));
  await writeFile(join(dir, 'edit'), changes);
  for (const result of [await run(['build', 'answers', '--out', 'local', '--edit', 'edit']),
    await push(changes, '--edit')]) {
    assert.deepEqual(result.data.rejected.map(item => item.at), ['b1', 'other']);
    assert.deepEqual(result.data.edited, []);
    verify(result.data, 'checked', null, 3, 3);
  }
  const saved = (await get('/api/docs/' + id + '/model.ndjson')).text();
  assert.doesNotMatch(saved, /"answer"|"answers"/);
  assert.deepEqual(await read(), part);
  const refused = await push(ndjson(para('[[q:unit]]', 'bad'), question,
    { t: 'answer', id: 'unit', value: '안내실' }) + 'bad\n', '--final');
  assert.equal(refused.code, 2);
  await push(ndjson(para('안내실', 'added')), '--final');
  const after = await read();
  assert.ok(after.places.some(p => p.at === 'added'));
  assert.ok(!after.places.some(p => p.at === 'b1'));
  const next = (await run(['push', '-', '--final'], ndjson(header, para('안전과'), meta, end))).data;
  const other = (await run(['prose', '--doc', next.id])).data;
  assert.ok(other.places.some(p => p.at === 'b1'));
});

test('A21 a truncated answer cannot consume the next one, and a failed second call loses only its own output', async () => {
  for (const mode of ['cut', 'failed', 'wrong-count']) {
    const { doc, events, seen } = runEngine(many(2), (part, accept) => {
      if (part.portion === 1) {
        accept(ndjson(fix));
        if (mode === 'cut') accept('{"t":"fix"');
        else accept(ndjson(close(part)));
      } else {
        accept(ndjson(mode === 'wrong-count' ? done(2, 5) : close(part)));
        if (mode === 'failed') throw new Error('incomplete');
      }
    });
    await doc.done;
    assert.deepEqual(seen, [1, 2]);
    const { result, edited } = doc.version();
    verify(result, 'partly', 'engine', mode === 'cut' ? 2 : 3, 5);
    assert.equal(result.final, true);
    assert.equal(edited[0].after, fixed);
    assert.equal(events.filter(e => e.type === 'edit.done').length, 1);
    assert.deepEqual(events.find(e => e.type === 'edit.done').data.wording, result.wording);
    const hwpx = await readHwpxContent(result.hwpx);
    const docx = await readDocxContent(result.docx);
    assert.ok(compareContent(hwpx, docx).equal);
    assert.match(JSON.stringify(hwpx.content), /도서관 개방을 마쳤습니다/);
    assert.doesNotMatch(JSON.stringify(hwpx.content), /문체를 일부만|wording-unchecked/);
  }
});

test('A21 the pass continues after one failure, stops on quota or login, and discards all edits on isolation failure', async () => {
  for (const code of ['internal', 'limit', 'not-logged-in', 'tool-blocked', 'engine-isolation']) {
    const isolated = ['engine-isolation', 'tool-blocked'].includes(code);
    let disabled = 0;
    const { doc, seen, events } = runEngine(many(3), async (part, accept) => {
      if (part.portion === 1) accept(ndjson(fix));
      if (part.portion === 2) {
        await setImmediate();
        throw Object.assign(new Error('withheld diagnostics'), { code });
      }
      accept(ndjson(close(part)));
    }, { onIsolationFailure() { disabled++; } });
    await doc.done;
    const { result, model: saved, edited } = doc.version();
    assert.deepEqual(seen, [1, 2, 3]);
    assert.equal(disabled, Number(isolated));
    assert.equal(edited.length, isolated ? 0 : 1);
    assert.equal(saved.body[0].text, isolated ? body : fixed);
    assert.equal(events.at(-1).type, 'doc.done');
    assert.ok(!JSON.stringify(events).includes('withheld diagnostics'));
    if (isolated) verify(result, 'unchecked', 'engine', 0, 6);
    else verify(result, 'partly', 'engine', 5, 6);
  }
});

test('A21 each queued editor gets 60 seconds with no retry or late write', async () => {
  const gate = deferred();
  const signals = [];
  const { doc, events, seen, timer } = runEngine(many(8), async (part, accept, signal) => {
    signals.push(signal);
    if (part.portion === 1) {
      timer.tick(30000);
      accept(ndjson(fix));
    } else {
      await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
      gate.promise.then(() => accept(ndjson(close(part))));
      return;
    }
    accept(ndjson(close(part)));
  });
  for (const [index, duration] of [[4, 60000], [7, 60000]]) {
    await until(() => signals.length === index + 1);
    timer.tick(duration - 1);
    assert.equal(signals[index].aborted, false);
    timer.tick(1);
    assert.equal(signals[index].aborted, true);
  }
  await doc.done;
  assert.equal(timer.now(), 150000);
  assert.deepEqual(seen, [1, 2, 3, 4, 5, 6, 7, 8]);
  const saved = doc.version();
  verify(saved.result, 'partly', 'time', 3, 11);
  assert.equal(saved.model.body[0].text, fixed);
  gate.resolve();
  await setImmediate();
  assert.equal(doc.version(), saved);
  assert.equal(events.filter(e => e.type === 'doc.done').length, 1);
});

test('A21 skip in the second portion discards the first edit, cancellation never produces a version', async () => {
  for (const action of ['skipEdit', 'cancel']) {
    const gate = deferred();
    const { doc, seen, events } = runEngine(many(3), async (part, accept) => {
      if (part.portion === 1) accept(ndjson(fix));
      else await gate.promise;
      accept(ndjson(close(part)));
    });
    await until(() => seen.length === 3);
    doc[action]();
    await doc.done;
    gate.resolve();
    await setImmediate();
    assert.deepEqual(seen, [1, 2, 3]);
    if (action === 'cancel') {
      assert.equal(doc.version(), null);
      assert.equal(events.at(-1).type, 'doc.cancelled');
      assert.ok(!events.some(e => ['edit.done', 'doc.done', 'doc.error'].includes(e.type)));
    } else {
      assert.equal(doc.version().model.body[0].text, body);
      assert.equal(doc.version().edited.length, 0);
      verify(doc.version().result, 'unchecked', 'skipped', 0, 6);
      assert.equal(events.at(-1).type, 'doc.done');
    }
  }
});

test('A21 no eligible prose starts no engine, and the eighth portion is the last even with text left', async () => {
  const empty = ndjson({ ...header, title: '[[q:place]]' }, para('[[q:place]]'),
    { t: 'question', id: 'place', label: '장소', ask: '장소는 어디입니까?' }, end);
  const none = runEngine(empty, () => assert.fail('no prose'));
  await none.doc.done;
  assert.deepEqual(none.seen, []);
  assert.ok(!none.events.some(e => e.type.startsWith('edit.')));
  verify(none.doc.version().result, 'checked', null, 0, 0);
  const { doc, events, seen } = runEngine(many(9), (part, accept) => accept(ndjson(close(part))));
  await doc.done;
  assert.deepEqual(seen, [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(events.find(e => e.type === 'edit.start').data, { places: 12 });
  verify(doc.version().result, 'partly', 'size', 10, 12);
  assert.equal(doc.version().result.final, true);
});

test('A21 chat without a pass, missing done and wrong read count never claim the whole document was checked', async t => {
  const dir = await temp(t);
  const plain = await cli(dir, ['build', '-', '--out', 'plain'], model);
  verify(plain.data, 'unchecked', 'chat', 0, 3);
  assert.ok(plain.data.final);
  for (const [i, lines] of [ndjson(fix), ndjson(fix, done(1, 6)), ndjson(fix, done(1, 3))].entries()) {
    await writeFile(join(dir, 'edit'), lines);
    const args = ['build', '-', '--out', 'build' + i, '--edit', 'edit'];
    const pending = await cli(dir, args, model);
    assert.equal(pending.code, 6);
    await writeFile(join(dir, 'confirm'), verdicts(pending.data.reviews));
    const result = await cli(dir, [...args, '--confirm', 'confirm'], model);
    verify(result.data, i === 2 ? 'checked' : 'unchecked', i === 2 ? null : 'chat', i === 2 ? 3 : 0, 3);
    assert.equal(result.data.edited[0].after, fixed);
    assert.ok(result.data.final);
  }
  await writeFile(join(dir, 'edit'), ndjson(done(1, 3), done(2, 0)));
  const partial = await cli(dir, ['build', '-', '--out', 'partial', '--edit', 'edit'], many(2));
  verify(partial.data, 'partly', 'chat', 3, 5);
});

test('A21 build and push show changes, removals, remaining style findings and individual reasons for refusal', async t => {
  const { dir, run, request } = await chat(t);
  const lines = ndjson(header, para(body), para('도서관 이용 안내입니다.', 'omit'), para(body, 'missing'),
    para('책은 강당에서 빌립니다.', 'reverse'), para('도서관을 엽니다.', 'new'),
    para('한글을 씁니다.', 'same'), para('입장료는 1만 원입니다.', 'cost'), meta, end);
  const changes = ndjson(fix, { t: 'fix', at: 'omit', rule: 'S02', text: '' },
    { t: 'fix', at: 'missing', text: fixed },
    { t: 'fix', at: 'reverse', rule: 'S04', text: '강당에서 책은 빌립니다.' },
    { t: 'fix', at: 'new', rule: 'S03', text: '도서관을 닫습니다.' },
    { t: 'fix', at: 'same', rule: 'S02', text: '한글을 씁니다.' },
    { t: 'fix', at: 'cost', rule: 'S01', text: '' }, done(1, 9));
  await writeFile(join(dir, 'input'), lines);
  await writeFile(join(dir, 'edit'), changes);
  const build = ['build', 'input', '--out', 'files', '--edit', 'edit'];
  const pending = await run(build);
  assert.equal(pending.code, 6);
  await writeFile(join(dir, 'confirm'), verdicts(pending.data.reviews));
  const { data } = await run([...build, '--confirm', 'confirm']);
  assert.deepEqual(data.rejected.map(r => r.reason), ['rule', 'order', 'new-word', 'no-change', 'number']);
  verify(data, 'checked', null, 9, 9);
  const hwpx = await readHwpxContent(await readFile(data.hwpx));
  const docx = await readDocxContent(await readFile(data.docx));
  assert.ok(compareContent(hwpx, docx).equal);
  const text = JSON.stringify(hwpx.content);
  assert.ok(text.includes(fixed));
  assert.ok(!text.includes('도서관 이용 안내입니다.'));
  const { id } = (await run(['push', 'input', '--final'])).data;
  const waiting = await run(['push', '--doc', id, '--edit', 'edit']);
  assert.deepEqual(waiting.data.reviews, pending.data.reviews);
  for (const args of [['push', '--doc', id, '--confirm', 'confirm'],
    ['build', 'input', '--out', 'new', '--edit', 'edit', '--confirm', 'confirm']]) {
    const context = { ...io(dir), request };
    assert.equal(await main(args, context), 0);
    const output = context.stderr.text;
    for (const label of ['고친 문장', '지운 문장', '고치지 않은 제안', '남은 문체 지적', '문체를 확인했습니다.', '9곳 중 9곳']) {
      assert.ok(output.includes(label), label);
    }
    for (const { at, message } of data.rejected) assert.ok(output.includes(at + ' ' + message));
  }
  const context = { ...io(dir), request };
  assert.equal(await main(['fetch', '--doc', id, '--out', 'download'], context), 0);
  assert.match(context.stderr.text, /문체를 확인했습니다\. 9곳 중 9곳/);
  const saved = (await run(['prose', '--doc', id])).data;
  assert.ok(!saved.places.some(p => p.at === 'omit'));
  assert.equal(saved.places.find(p => p.at === 'b1').text, fixed);
});

test('A21 the real portions split at 80 places and the chat can close them all in one file', async t => {
  const dir = await temp(t);
  const lines = ndjson(header, ...Array.from({ length: 79 }, (_, i) => para('책을 빌립니다.', 'p' + i)), meta, end);
  await writeFile(join(dir, 'in'), lines);
  const first = await cli(dir, ['prose', 'in']);
  const second = await cli(dir, ['prose', 'in', '--portion', '2']);
  assert.deepEqual([first.data.places.length, second.data.places.length], [80, 1]);
  await writeFile(join(dir, 'edit'), ndjson(close(first.data), close(second.data)));
  const result = await cli(dir, ['build', 'in', '--edit', 'edit', '--out', 'out']);
  verify(result.data, 'checked', null, 81, 81);
});

test('A21 a done for the other portion cannot hide a failed read', async () => {
  const { doc } = runEngine(many(2), (part, accept) => {
    if (part.portion === 1) accept(ndjson(done(2, 2)));
    else throw new Error();
  });
  await doc.done;
  verify(doc.version().result, 'unchecked', 'engine', 0, 5);
});

test('A21 a process closing after timeout releases the writer before the next call', async () => {
  let closing = false;
  let active;
  const timer = clock();
  const engine = writer(many(5), async (part, accept, signal) => {
    if (part.portion === 5 && closing) throw Object.assign(new Error(), { code: 'busy' });
    if (part.portion === 1) {
      closing = true;
      active = signal;
      await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
      await setImmediate();
      closing = false;
      accept(ndjson(fix));
    } else if (part.portion < 5) {
      await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
      await setImmediate();
    }
    accept(ndjson(close(part)));
  });
  // Only set the process adapter name. All calls still go to the in-memory writer.
  engine.name = 'claude';
  const doc = createSession({ engine, clock: timer });
  await until(() => active);
  timer.tick(60000);
  await doc.done;
  assert.deepEqual(engine.calls, ['write', 'edit', 'edit', 'edit', 'edit', 'edit']);
  verify(doc.version().result, 'partly', 'time', 2, 8);
  assert.equal(doc.version().model.body[0].text, body);
});

test('A21 a blocked tool reported during skip still disables the engine', async () => {
  let disabled = 0;
  const gate = deferred();
  const { doc, seen } = runEngine(model, async () => {
    await gate.promise;
    throw Object.assign(new Error(), { code: 'tool-blocked' });
  }, { onIsolationFailure() { disabled++; } });
  await until(() => seen.length);
  doc.skipEdit();
  await doc.done;
  gate.resolve();
  await setImmediate();
  assert.equal(disabled, 1);
  assert.deepEqual(doc.version().edited, []);
  verify(doc.version().result, 'unchecked', 'skipped', 0, 3);
});
