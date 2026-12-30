// Regression cases adapted from UltraAISlide tests/server/engines.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createEngine, resolveEngineName } from '../../skills/ultra-ai-doc-maker/lib/engines/index.mjs';
import { locateBinary } from '../../skills/ultra-ai-doc-maker/lib/engines/locate.mjs';
import { DocError } from '../../skills/ultra-ai-doc-maker/lib/core/types.mjs';
import { collect, edit, edited, fixture, request, review, until, written } from './fakes.mjs';

test('Lookup uses numeric application versions, PATH and explicit paths. Only an explicit name selects mock', async t => {
  const home = await mkdtemp(join(tmpdir(), 'uadm-lookup-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const base = join(home, 'Library/Application Support/Claude/claude-code');
  const env = { HOME: home, PATH: '' };
  await assert.rejects(createEngine('claude', { env }).start(), { code: 'engine-missing' });
  for (const version of ['2.1.9', '2.1.10']) {
    const mac = join(base, version, 'sample/claude.app/Contents/MacOS');
    await mkdir(mac, { recursive: true });
    await symlink(process.execPath, join(mac, 'claude'));
  }
  assert.match((await locateBinary('claude', { env })).path, /2\.1\.10/);
  await symlink(process.execPath, join(home, 'claude'));
  env.PATH = home;
  assert.equal((await locateBinary('claude', { env })).source, 'path');
  env.UADM_CLAUDE_BIN = process.execPath;
  assert.deepEqual(await locateBinary('claude', { env }), { path: process.execPath, source: 'env' });
  for (const [extra, name] of [
    [{ UADM_ENGINE_ORDER: 'mock,claude' }, 'claude'],
    [{ UADM_ENGINE_ORDER: 'mock,host' }, 'host'],
    [{ CODEX_THREAD_ID: 'available' }, 'codex'],
    [{ CLAUDECODE: '1' }, 'claude'],
    [{ UADM_ENGINE: 'host', CLAUDECODE: '1' }, 'host'],
  ]) {
    assert.equal(await resolveEngineName('auto', { env: { ...env, ...extra } }), name);
  }
  assert.equal(await resolveEngineName('mock', { env }), 'mock');
  assert.throws(() => createEngine('host', { env }), { name: 'DocError', code: 'usage' });
  assert.throws(() => createEngine('constructor', { env }), { code: 'usage' });
});

for (const name of ['claude', 'codex']) {
  test('A16 A21 · ' + name + ' uses separate empty folders, only text on stdin and no attached file', async t => {
    const dir = await mkdtemp(join(tmpdir(), 'uadm-mention-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const file = join(dir, 'marker.txt');
    await writeFile(file, '가온시 도서반납함', { mode: 0o600, flag: 'wx' });
    const mention = '담당자 @동료 @/path\n@' + file;
    const { engine, calls, clean, prompts } = fixture(t, name, {
      split: true, env: { CLAUDE_CODE_DISABLE_ATTACHMENTS: '0', UADM_CLAUDE_MODEL: 'selected', UADM_CODEX_MODEL: 'selected' },
    });
    await engine.start();
    await engine.start();
    assert.equal(prompts().length, 0);
    assert.equal(await collect(engine, 'write', { ...request, request: mention }), written);
    assert.equal(await collect(engine, 'edit', { ...edit, request: 'omitted', model: { title: 'omitted' } }), edited);
    clean();
    assert.equal(calls.length, 3);
    assert.equal(new Set(calls.map(call => call.opts.cwd)).size, 3);
    assert.equal(prompts().length, 2);
    assert.ok(prompts()[0].prompt.includes('@' + file));
    assert.ok(!prompts()[1].prompt.includes(file));
    assert.doesNotMatch(prompts()[1].prompt, /omitted/);
    assert.deepEqual(JSON.parse(prompts()[1].prompt.split('\n')[1]), edit);
    for (const call of calls) {
      assert.equal(call.file, process.execPath);
      assert.ok(call.empty);
      assert.equal(call.opts.shell, false);
      assert.deepEqual(call.opts.stdio, ['pipe', 'pipe', 'pipe']);
      assert.ok(!call.args.join(' ').includes(file));
      if (name === 'claude') assert.equal(call.opts.env.CLAUDE_CODE_DISABLE_ATTACHMENTS, '1');
    }
    for (const call of prompts()) {
      assert.ok(call.prompt.includes('@/path'));
      assert.ok(!call.prompt.includes('가온시 도서반납함'));
      if (name === 'claude') {
        assert.deepEqual(call.input, { type: 'user', message: { role: 'user', content: call.prompt } });
        assert.equal(call.args[call.args.indexOf('--model') + 1], 'selected');
      } else {
        const turn = call.sent.find(msg => msg.method === 'turn/start');
        assert.deepEqual(turn.params.input, [{ type: 'text', text: call.prompt }]);
        assert.equal(call.sent.find(msg => msg.method === 'thread/start').params.model, 'selected');
      }
    }
    assert.ok(existsSync(file));
  });

  test('A16 · ' + name + ' passes only allowed environment names and its own key with an exact opt-in', async t => {
    const proxies = ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY'];
    const allowed = ['HOME', 'PATH', 'LANG', 'TMPDIR', 'NODE_EXTRA_CA_CERTS', ...proxies, ...proxies.map(k => k.toLowerCase())];
    const own = name === 'claude' ? 'ANTHROPIC_API_KEY' : 'OPENAI_API_KEY';
    const config = name === 'claude' ? 'CLAUDE_CONFIG_DIR' : 'CODEX_HOME';
    const candidates = [...allowed, 'CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY',
      'CODEX_API_KEY', 'UADM_TOKEN', 'CLAUDECODE', 'CLAUDE_CODE_CHILD_SESSION', 'CODEX_THREAD_ID', 'NODE_OPTIONS'];
    for (const opt of [undefined, 'true', '1']) {
      const env = Object.fromEntries(candidates.map(key => [key, '']));
      env.UADM_USE_API_KEY = opt;
      const { engine, calls } = fixture(t, name, { env });
      await engine.start();
      await collect(engine);
      await collect(engine, 'edit');
      const keys = [...allowed, config];
      if (opt === '1') keys.push(own);
      if (name === 'claude') keys.push('CLAUDE_CODE_DISABLE_ATTACHMENTS');
      for (const call of calls) assert.deepEqual(Object.keys(call.opts.env).sort(), keys.sort());
    }
  });

  for (const stage of ['write', 'edit', 'judge']) {
    const input = { write: request, edit, judge: review }[stage];
    const marker = {
      write: '{"t":"end"}', edit: '{"t":"done","portion":1,"read":1}',
      judge: '{"t":"done","portion":2,"pairs":2,"key":"a6c354b71fd9"}',
    }[stage];
    test('A16 A21 · ' + name + ' ' + stage + ' streams partials and stops at a split terminal line without an exit', async t => {
      const { engine, prompts } = fixture(t, name, { answer() {} });
      await engine.start();
      const seen = [];
      const work = engine[stage](input, text => seen.push(text), new AbortController().signal);
      await until(() => prompts().length);
      const { proc, delta } = prompts()[0];
      const partial = {
        write: '{"t":"note","text":"가온',
        edit: '{"t":"fix","at":"b5","rule":"S05","text":"가온',
        judge: '{"t":"verdict","pair":201,"say":"keep","lost":"place","why":"가온',
      }[stage];
      proc.send(delta(partial));
      assert.deepEqual(seen, [partial]);
      proc.send(delta('시"}\r\n' + marker.slice(0, -2)), delta(marker.slice(-2) + '\r\nignored'), delta('ignored'));
      await work;
      assert.equal(seen.join(''), partial + '시"}\r\n' + marker + '\r\n');
      assert.equal(proc.killedWith, 'SIGKILL');
      assert.equal(prompts().length, 1);
    });

    test('A16 A21 · ' + name + ' ' + stage + ' abort, busy, pre-abort, stop and no late delivery', async t => {
      const { engine, prompts, clean } = fixture(t, name, { answer() {} });
      await engine.start();
      await assert.rejects(engine[stage](input, () => {}, AbortSignal.abort()), { name: 'AbortError' });
      assert.equal(prompts().length, 0);
      const ctrl = new AbortController();
      const seen = [];
      const pending = engine[stage](input, text => seen.push(text), ctrl.signal);
      await until(() => prompts().length);
      await assert.rejects(collect(engine), { code: 'busy' });
      const { proc, delta } = prompts()[0];
      proc.send(delta('앞'));
      ctrl.abort();
      await assert.rejects(pending, { name: 'AbortError' });
      clean();
      assert.deepEqual(seen, ['앞']);
      const stopping = assert.rejects(collect(engine, stage), { name: 'AbortError' });
      await until(() => prompts().length === 2);
      await engine.stop();
      await stopping;
      await engine.stop();
      await assert.rejects(collect(engine), { name: 'AbortError' });
      assert.equal(prompts().length, 2);
      clean();
    });

    test('A16 A21 · ' + name + ' ' + stage + ' timeout includes startup and never retries', async t => {
      t.mock.timers.enable({ apis: ['setTimeout'] });
      const { engine, prompts, clean } = fixture(t, name, { answer() {} });
      await engine.start();
      const limits = { write: [20000, 120000], edit: [60000], judge: [15000] }[stage];
      for (const [index, limit] of limits.entries()) {
        const pending = assert.rejects(collect(engine, stage), error =>
          error instanceof DocError && error.code === 'internal' && /시간/.test(error.message));
        await until(() => prompts().length === index + 1);
        const { proc, delta } = prompts()[index];
        if (limit > 20000) proc.send(delta('{"t":'));
        t.mock.timers.tick(limit - 1);
        assert.equal(proc.stopped, false);
        t.mock.timers.tick(1);
        await pending;
        assert.equal(prompts().length, index + 1);
        clean();
      }
    });

    test('A16 A21 · ' + name + ' ' + stage + ' failure, usage limit and authentication never retry or leak diagnostics', async t => {
      for (const [status, code] of [[429, 'limit'], [401, 'not-logged-in'], [500, 'internal']]) {
        const { engine, prompts, clean } = fixture(t, name, {
          answer({ proc, row, delta }) {
            const message = status + ' omitted';
            const error = name === 'claude'
              ? { type: 'result', is_error: true, result: message }
              : row('error', { error: { message }, willRetry: true });
            proc.send(error, delta('ignored'));
          },
        });
        await engine.start();
        const seen = [];
        await assert.rejects(engine[stage](input, text => seen.push(text), new AbortController().signal),
          e => e instanceof DocError && e.code === code && !e.message.includes('omitted'));
        assert.deepEqual(seen, []);
        assert.equal(prompts().length, 1);
        clean();
      }
    });
  }

  test('A21 · ' + name + ' gives each portion its own process and 60 seconds, even for done alone', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { engine, calls, prompts, clean } = fixture(t, name, { answer() {} });
    await engine.start();
    for (const portion of [1, 2]) {
      const places = Array.from({ length: portion }, (_, i) => ({
        at: 'p' + portion + i, text: '가온시청에서 접수합니다.', fixed: ['가온시청'], findings: [],
      }));
      const input = { ...edit, portion, portions: 2, places };
      const work = collect(engine, 'edit', input);
      await until(() => prompts().length === portion);
      const { proc, delta, prompt, complete } = prompts().at(-1);
      assert.deepEqual(JSON.parse(prompt.split('\n')[1]), input);
      t.mock.timers.tick(59999);
      assert.equal(proc.stopped, false);
      const done = JSON.stringify({ t: 'done', portion, read: places.length });
      proc.send(delta(done), delta('ignored'), complete ?? { type: 'result', result: done });
      assert.equal(await work, done);
      clean();
    }
    assert.equal(calls.length, 3);
    assert.equal(new Set(calls.map(call => call.opts.cwd)).size, 3);
  });

  test('A21 · ' + name + ' leaves an incorrect read count intact for the rules layer', async t => {
    const done = '{"t":"done","portion":1,"read":0}\n';
    const { engine, prompts } = fixture(t, name, {
      answer({ proc, delta, complete }) {
        proc.send(delta(done + 'ignored'), complete ?? { type: 'result', result: done });
      },
    });
    await engine.start();
    assert.equal(await collect(engine, 'edit'), done);
    assert.equal(prompts().length, 1);
  });

  test('A21 · ' + name + ' preserves complete edit lines on a clean cut-off and ignores an empty answer', async t => {
    const partial = '{"t":"keep","at":"b5","why":"term"}\n{"t":"fi';
    for (const text of [partial, '']) {
      const { engine, prompts } = fixture(t, name, {
        answer({ proc, delta, complete }) {
          proc.send(delta(text), complete ?? { type: 'result', result: text });
        },
      });
      await engine.start();
      if (text) assert.equal(await collect(engine, 'edit'), partial);
      else await assert.rejects(collect(engine, 'edit'), { code: 'internal' });
      assert.equal(prompts().length, 1);
    }
  });

  test('A21 · ' + name + ' isolation failure in edit disables the engine even if skip races with close', async t => {
    const ctrl = new AbortController();
    const { engine, calls, prompts, clean } = fixture(t, name, {
      answer({ proc, row, delta }) {
        const tool = name === 'claude' ? { type: 'tool_result' } : row('item/started', { item: { type: 'mcpToolCall' } });
        proc.send(tool, delta('ignored'));
        ctrl.abort();
      },
    });
    await engine.start();
    const seen = [];
    await assert.rejects(engine.edit(edit, text => seen.push(text), ctrl.signal), { code: 'engine-isolation' });
    await assert.rejects(collect(engine), { code: 'engine-isolation' });
    assert.deepEqual(seen, []);
    assert.equal(calls.length, 2);
    assert.equal(prompts().length, 1);
    clean();
  });

  test('A21 · ' + name + ' an ordinary edit failure does not disable a later writer', async t => {
    const options = {
      answer({ proc }) {
        proc.stderr.write('ordinary failure');
        proc.end(1);
      },
    };
    const { engine, prompts } = fixture(t, name, options);
    await engine.start();
    await assert.rejects(collect(engine, 'edit'), { code: 'internal' });
    assert.equal(prompts().length, 1);
    delete options.answer;
    assert.equal(await collect(engine), written);
    assert.equal(prompts().length, 2);
  });

  test('A16 · ' + name + ' handles failed spawn and cleans up without exposing the working path', async () => {
    let cwd;
    const engine = createEngine(name, {
      env: { UADM_CLAUDE_BIN: process.execPath, UADM_CODEX_BIN: process.execPath },
      spawn(file, args, opts) {
        cwd = opts.cwd;
        throw Object.assign(new Error('omitted'), { code: 'EACCES' });
      },
    });
    await assert.rejects(engine.start(), error => error.code === 'denied' && /build/.test(error.message));
    assert.ok(cwd && !existsSync(cwd));
    await engine.stop();
  });
}
