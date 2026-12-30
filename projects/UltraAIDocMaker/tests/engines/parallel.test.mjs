import test from 'node:test';
import assert from 'node:assert/strict';
import { collect, edited, fixture, judged, review, until, written } from './fakes.mjs';

const stages = ['edit', 'judge', 'judge', 'edit'];

function isJudge(call) {
  return JSON.parse(call.prompt.split('\n')[1]).pairs !== undefined;
}

function complete(call) {
  call.proc.send(call.delta(isJudge(call) ? judged : edited));
}

function offline(name, call) {
  const error = { message: 'connection lost' };
  call.proc.send(name === 'claude' ? { type: 'error', error } : call.row('error', { error }));
}

for (const name of ['claude', 'codex']) {
  test('A21 · ' + name + ' accepts four calls, isolates their pipes and folders and excludes writing', async t => {
    const { engine, calls, prompts, clean } = fixture(t, name, { answer() {} });
    await engine.start();
    const results = Promise.all(stages.map(stage => collect(engine, stage)));
    await until(() => prompts().length === 4);
    assert.equal(calls.length, 5);
    const batch = prompts();
    assert.equal(new Set(batch.map(call => call.proc.stdin)).size, 4);
    assert.equal(new Set(batch.map(call => call.proc.stdout)).size, 4);
    assert.equal(new Set(batch.map(call => call.opts.cwd)).size, 4);
    for (const { opts, args, empty } of batch) {
      assert.equal(empty, true);
      assert.deepEqual(opts.stdio, ['pipe', 'pipe', 'pipe']);
      if (name === 'codex') {
        assert.equal(args[0], 'app-server');
        assert.doesNotMatch(args.join(' '), /--listen|--port|(?:https?|wss?):\/\//);
        assert.ok(!Object.keys(opts.env).some(key => key.endsWith('PORT')));
      }
    }
    for (const stage of ['write', 'edit', 'judge']) await assert.rejects(collect(engine, stage), { code: 'busy' });
    assert.equal(calls.length, 5);
    for (const call of batch.reverse()) complete(call);
    assert.deepEqual(await results, [edited, judged, judged, edited]);
    clean();

    const pending = collect(engine);
    await until(() => prompts().length === 5);
    for (const stage of ['edit', 'judge']) await assert.rejects(collect(engine, stage), { code: 'busy' });
    const last = prompts().at(-1);
    last.proc.send(last.delta(written));
    assert.equal(await pending, written);
    clean();
  });

  test('A21 · ' + name + ' judge timeout releases one slot and leaves a parallel edit running', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { engine, prompts, clean } = fixture(t, name, { answer() {} });
    await engine.start();
    const editing = collect(engine, 'edit');
    const judging = assert.rejects(collect(engine, 'judge'), { code: 'internal', message: /시간/ });
    await until(() => prompts().length === 2);
    const judge = prompts().find(isJudge);
    const editor = prompts().find(call => !isJudge(call));
    t.mock.timers.tick(14999);
    assert.equal(judge.proc.stopped, false);
    t.mock.timers.tick(1);
    await judging;
    assert.equal(editor.proc.stopped, false);
    const second = collect(engine, 'judge');
    await until(() => prompts().length === 3);
    complete(prompts().at(-1));
    assert.equal(await second, judged);
    complete(editor);
    assert.equal(await editing, edited);
    clean();
  });

  test('A21 · ' + name + ' cancelling one judge leaves the other call intact', async t => {
    const { engine, prompts, clean } = fixture(t, name, { answer() {} });
    await engine.start();
    const controller = new AbortController();
    const cancelled = assert.rejects(engine.judge(review, assert.fail, controller.signal), { name: 'AbortError' });
    const editing = collect(engine, 'edit');
    await until(() => prompts().length === 2);
    controller.abort();
    await cancelled;
    complete(prompts().find(call => !isJudge(call)));
    assert.equal(await editing, edited);
    clean();
  });

  test('A21 · ' + name + ' notice survives a concurrent success and a later failure until a new call succeeds', async t => {
    const { engine, prompts, clean } = fixture(t, name, { answer() {} });
    await engine.start();
    const older = collect(engine, 'edit');
    const lost = assert.rejects(collect(engine, 'judge'), { detail: { reason: 'network' } });
    await until(() => prompts().length === 2);
    offline(name, prompts().find(isJudge));
    await lost;
    const notice = engine.notice;
    assert.match(notice, /연결.*원문/);
    complete(prompts().find(call => !isJudge(call)));
    assert.equal(await older, edited);
    assert.equal(engine.notice, notice);
    const failed = assert.rejects(collect(engine, 'edit'), { code: 'internal' });
    await until(() => prompts().length === 3);
    prompts().at(-1).proc.end(1);
    await failed;
    assert.equal(engine.notice, notice);
    const later = collect(engine, 'judge');
    await until(() => prompts().length === 4);
    assert.equal(engine.notice, notice);
    complete(prompts().at(-1));
    assert.equal(await later, judged);
    assert.equal(engine.notice, null);
    clean();
  });

  for (const mode of ['stop', 'isolation']) {
    test('A21 · ' + name + ' ' + mode + ' cancels every live edit and judge and blocks later work', async t => {
      const { engine, prompts, clean } = fixture(t, name, { answer() {} });
      await engine.start();
      const work = Promise.allSettled(stages.map(stage => collect(engine, stage)));
      await until(() => prompts().length === 4);
      if (mode === 'stop') {
        await engine.stop();
      } else {
        const { proc, row } = prompts().find(isJudge);
        const tool = name === 'claude' ? { type: 'tool_use' } : row('item/started', { item: { type: 'mcpToolCall' } });
        proc.send(tool);
        assert.ok(prompts().every(call => call.proc.stopped));
      }
      const expected = mode === 'stop' ? { name: 'AbortError' } : { code: 'engine-isolation' };
      for (const result of await work) {
        assert.equal(result.status, 'rejected');
        assert.equal(result.reason.code, expected.code ?? 'internal');
        assert.equal(result.reason.name, expected.name ?? 'DocError');
      }
      await assert.rejects(collect(engine, 'judge'), expected);
      await assert.rejects(collect(engine), expected);
      assert.equal(prompts().length, 4);
      clean();
    });
  }
}
