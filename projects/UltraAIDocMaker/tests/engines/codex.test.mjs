// Regression cases adapted from UltraAISlide tests/server/engines.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { collect, edit, edited, fixture, request, until, written } from './fakes.mjs';

test('A16 · Codex starts only restricted ephemeral threads, refreshes names and retains the writer model', async t => {
  const options = {
    env: { UADM_CODEX_MODEL_ORDER: 'gpt-6-luna,gpt-6.2-sol', UADM_CODEX_EFFORT: 'medium' },
    servers: { 'team.docs': { command: 'ignored' } },
  };
  const { engine, messages, calls, checks } = fixture(t, 'codex', options);
  await engine.start();
  assert.equal(messages('turn/start').length, 0);
  assert.equal(messages('model/list').length, 2);
  options.servers.extra = { url: 'ignored' };
  assert.equal(await collect(engine), written);
  options.servers = {};
  assert.equal(await collect(engine, 'edit'), edited);
  const expected = [['team.docs'], ['team.docs', 'extra'], []];
  for (const [i, { args, sent }] of calls.entries()) {
    assert.deepEqual(args, ['app-server', '--disable', 'shell_snapshot', '--disable', 'plugins',
      '--disable', 'apps', '--disable', 'shell_tool', '--disable', 'unified_exec', '--disable', 'multi_agent',
      '--disable', 'goals', '-c', 'web_search="disabled"',
      '-c', 'skills.include_instructions=false', '-c', 'include_environment_context=false',
      '-c', 'project_doc_max_bytes=0', '-c', 'project_doc_fallback_filenames=[]']);
    const methods = sent.map(msg => msg.method);
    assert.equal(methods[0], 'initialize');
    assert.equal(methods[1], 'initialized');
    assert.ok(methods.indexOf('config/read') < methods.indexOf('thread/start'));
    const { params } = sent.find(msg => msg.method === 'thread/start');
    assert.equal(params.model, 'gpt-6-luna');
    assert.equal(params.sandbox, 'read-only');
    assert.equal(params.approvalPolicy, 'on-request');
    assert.equal(params.ephemeral, true);
    const config = expected[i].length
      ? { mcp_servers: Object.fromEntries(expected[i].map(name => [name, { enabled: false }])) } : undefined;
    assert.deepEqual(params.config, config);
    assert.doesNotMatch(JSON.stringify(sent), /ignored/);
  }
  assert.equal(messages('config/read').length, 3);
  assert.ok(messages('turn/start').every(msg => msg.params.effort === 'medium'));
  assert.doesNotMatch(JSON.stringify(checks), /team\.docs|ignored/);
});

test('A16 · missing, malformed or refused MCP settings never permit a turn or a weaker restart', async t => {
  for (const servers of [null, [], 'unknown', undefined, { blocked: { url: 'ignored' } }]) {
    const { engine, calls, messages, clean, checks } = fixture(t, 'codex', {
      rpc({ msg, reply, fail }) {
        if (msg.method === 'config/read') {
          reply({ config: { mcp_servers: servers } });
          return true;
        }
        if (msg.method === 'thread/start') {
          fail({ code: -32602, message: 'ignored' });
          return true;
        }
      },
    });
    await assert.rejects(engine.start(), { code: 'engine-isolation', message: /MCP.*호스트/ });
    await assert.rejects(collect(engine), { code: 'engine-isolation' });
    const rejected = servers?.blocked !== undefined;
    assert.equal(calls.length, 1);
    assert.equal(messages('config/read').length, rejected ? 1 : 2);
    assert.equal(messages('thread/start').length, Number(rejected));
    if (rejected) assert.deepEqual(messages('thread/start')[0].params.config, { mcp_servers: { blocked: { enabled: false } } });
    assert.equal(messages('turn/start').length, 0);
    assert.equal(checks[0].status, 'fail');
    assert.doesNotMatch(JSON.stringify(checks), /blocked|ignored/);
    clean();
  }
});

test('A16 · delayed lookup waits 350 ms then 2 s, never treating silence as proof', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const recovered of [false, true]) {
    const held = [];
    const { engine, messages, clean } = fixture(t, 'codex', {
      rpc({ msg, reply }) {
        if (msg.method !== 'config/read') return;
        held.push(reply);
        return true;
      },
    });
    const pending = recovered ? engine.start() : assert.rejects(engine.start(), { code: 'engine-isolation' });
    await until(() => held.length === 1);
    assert.equal(messages('account/read').length, 1);
    t.mock.timers.tick(349);
    assert.equal(held.length, 1);
    t.mock.timers.tick(1);
    await until(() => held.length === 2);
    held[0]({ config: { mcp_servers: {} } });
    t.mock.timers.tick(1999);
    assert.equal(messages('thread/start').length, 0);
    if (recovered) held[1]({ config: { mcp_servers: { late: {} } } });
    else t.mock.timers.tick(1);
    await pending;
    assert.equal(messages('thread/start').length, Number(recovered));
    if (recovered) assert.equal(messages('thread/start')[0].params.config.mcp_servers.late.enabled, false);
    assert.equal(messages('turn/start').length, 0);
    clean();
  }
});

test('A16 · one internal thread error before user text gets a new verified writer. A second error is terminal', async t => {
  for (const twice of [false, true]) {
    let release;
    const { engine, calls, messages, clean } = fixture(t, 'codex', {
      rpc({ call, msg, reply, fail }) {
        if (call.ordinal === 3 && msg.method === 'config/read') {
          release = () => reply({ config: { mcp_servers: { changed: {} } } });
          return true;
        }
        if (msg.method === 'thread/start' && (call.ordinal === 2 || (twice && call.ordinal === 3))) {
          fail({ code: -32603, message: 'internal error' });
          return true;
        }
      },
    });
    await engine.start();
    const pending = twice ? assert.rejects(collect(engine), { code: 'engine-isolation' }) : collect(engine);
    await until(() => release);
    assert.equal(calls.length, 3);
    assert.equal(calls[1].proc.stopped, true);
    assert.equal(messages('thread/start').length, 2);
    assert.equal(messages('turn/start').length, 0);
    release();
    const result = await pending;
    if (twice) await assert.rejects(collect(engine), { code: 'engine-isolation' });
    else assert.equal(result, written);
    assert.equal(messages('turn/start').length, Number(!twice));
    assert.equal(messages('thread/start')[2].params.config.mcp_servers.changed.enabled, false);
    assert.equal(calls.length, 3);
    clean();
  }
});

test('A16 · stop during restart never submits a prompt and waits for the child to close', async t => {
  for (const hold of ['initialize', 'config/read', 'account/read', 'thread/start']) {
    const { engine, calls, messages, clean } = fixture(t, 'codex', {
      rpc({ call, msg, fail }) {
        if (msg.method === 'thread/start' && call.ordinal === 2) {
          fail({ code: -32603 });
          return true;
        }
        return call.ordinal === 3 && msg.method === hold;
      },
    });
    await engine.start();
    const pending = assert.rejects(collect(engine), { name: 'AbortError' });
    await until(() => calls[2]?.sent.some(row => row.method === hold));
    const child = calls[2].proc;
    let killed = false;
    let stopped = false;
    child.kill = () => {
      killed = true;
      return true;
    };
    const stop = engine.stop().then(() => { stopped = true; });
    await until(() => killed);
    assert.equal(stopped, false);
    child.send({ id: 'late', method: 'item/tool/call' });
    child.end(1);
    await Promise.all([stop, pending]);
    assert.equal(messages('turn/start').length, 0);
    clean();
  }
});

test('A16 A21 · rejected setup, usage and login, failed turns and edit thread errors are never replayed', async t => {
  for (const [stage, method, status, code] of [
    ['edit', 'thread/start', -32603, 'internal'],
    ['edit', 'thread/start', -32602, 'engine-isolation'],
    ['write', 'thread/start', -32602, 'engine-isolation'],
    ['write', 'config/read', 401, 'not-logged-in'],
    ['write', 'model/list', 429, 'limit'],
    ['write', 'account/read', 401, 'not-logged-in'],
    ['write', 'thread/start', 429, 'limit'],
    ['write', 'turn/start', -32603, 'internal'],
    ['edit', 'turn/start', 429, 'limit'],
  ]) {
    const initial = method === 'model/list';
    const { engine, calls, messages, clean } = fixture(t, 'codex', {
      rpc({ call, msg, fail }) {
        if (call.ordinal !== (initial ? 1 : 2) || msg.method !== method) return;
        fail({ code: status, message: 'ignored' });
        if (method === 'turn/start') call.proc.send(call.delta(written));
        return true;
      },
    });
    const seen = [];
    if (!initial) await engine.start();
    const work = initial ? engine.start() : engine[stage](stage === 'edit' ? edit : request, text => seen.push(text));
    await assert.rejects(work, error => error.code === code && !error.message.includes('ignored'));
    assert.equal(calls.length, initial ? 1 : 2);
    assert.equal(messages('turn/start').length, Number(method === 'turn/start'));
    assert.deepEqual(seen, []);
    clean();
  }
});

test('A16 · each reverse request receives an error and interrupts the turn', async t => {
  for (const method of ['item/tool/call', 'item/commandExecution/requestApproval', 'item/fileChange/requestApproval',
    'item/permissions/requestApproval', 'mcpServer/elicitation/request', 'execCommandApproval', 'applyPatchApproval', 'unknown']) {
    const { engine, calls, messages } = fixture(t, 'codex', {
      answer({ proc, row, delta }) {
        proc.send({ ...row(method, {}), id: 'server' }, delta('ignored'));
      },
    });
    await engine.start();
    await assert.rejects(collect(engine), { code: 'engine-isolation', message: /도구/ });
    const refused = calls[1].sent.find(msg => msg.id === 'server');
    assert.equal(refused.error.code, -32601);
    assert.ok(!Object.hasOwn(refused, 'result'));
    assert.equal(messages('turn/start').length, 1);
    assert.equal(messages('turn/interrupt').length, 1);
  }
});

test('A16 A21 · Codex blocks non-text items on every protocol surface, including a coalesced acknowledgement', async t => {
  const types = ['commandExecution', 'fileChange', 'mcpToolCall', 'webSearch', 'dynamicToolCall', 'collabAgentToolCall',
    'imageView', 'imageGeneration', 'subAgentActivity', 'hookPrompt', 'functionCallOutput', 'plan', 'unknownFutureTool'];
  const methods = ['item/started', 'item/completed', 'turn/started', 'turn/completed', 'turn/start'];
  for (const [i, type] of types.entries()) {
    const method = methods[i % methods.length];
    const item = { type };
    const turn = { id: 'turn-2', status: 'completed', items: [item] };
    const { engine, messages } = fixture(t, 'codex', {
      rpc({ call, msg }) {
        if (method !== 'turn/start' || msg.method !== method) return;
        call.proc.send({ id: msg.id, result: { turn } }, call.delta('ignored'), call.complete);
        return true;
      },
      answer({ proc, row, delta, complete }) {
        proc.send(delta('앞'), row(method, { item, turn }), delta('ignored'), complete);
      },
    });
    await engine.start();
    const seen = [];
    const work = i % 2 ? engine.edit(edit, text => seen.push(text)) : engine.write(request, text => seen.push(text));
    await assert.rejects(work, { code: 'engine-isolation', message: /도구/ });
    assert.deepEqual(seen, method === 'turn/start' ? [] : ['앞']);
    assert.equal(messages('turn/interrupt').length, 1);
    assert.equal(messages('turn/start').length, 1);
  }
});

test('A16 · Codex ignores metadata, sends only the unsent suffix and excludes stale notifications', async t => {
  const { engine, messages } = fixture(t, 'codex', {
    answer({ proc, row, delta, complete }) {
      const metadata = { type: 'commandExecution' };
      proc.send(
        row('item/started', { item: { type: 'reasoning', content: [metadata] } }),
        row('item/started', { item: { type: 'userMessage', content: [metadata] } }),
        row('item/agentMessage/delta', { turnId: 'old', delta: 'ignored' }),
        row('item/agentMessage/delta', { threadId: 'old', delta: 'ignored' }),
        delta('가온'), row('item/completed', { item: { type: 'agentMessage', id: 'a', text: '가온시' } }), complete,
      );
    },
  });
  await engine.start();
  assert.equal(await collect(engine), '가온시');
  assert.equal(messages('turn/interrupt').length, 0);
});

test('A16 · transport loss is distinct from rejected MCP settings. A later call starts clean', async t => {
  for (const mode of ['destroy', 'throw', 'callback']) {
    const { engine, calls, messages, checks } = fixture(t, 'codex', {
      rpc({ call, msg }) {
        if (call.ordinal !== 2 || msg.method !== 'account/read') return;
        const stream = call.proc.stdin;
        if (mode === 'destroy') stream.destroy();
        else stream.write = (chunk, callback) => {
          if (mode === 'throw') throw new Error('omitted');
          queueMicrotask(() => callback(new Error('omitted')));
          return false;
        };
      },
    });
    await engine.start();
    await assert.rejects(collect(engine), { code: 'internal' });
    assert.equal(calls.length, 2);
    assert.equal(messages('turn/start').length, 0);
    assert.equal(await collect(engine), written);
    assert.equal(calls.length, 3);
    assert.ok(!checks.some(check => check.status === 'fail'));
  }
});

test('A16 · a rejected isolation option or signed-out account stops before any thread', async t => {
  for (const mode of ['plugins', 'web_search', 'login']) {
    const { engine, calls, messages, clean } = fixture(t, 'codex', {
      rpc({ call, msg, reply }) {
        if (mode === 'login') {
          if (msg.method === 'account/read') {
            reply({ requiresOpenaiAuth: true, account: null });
            return true;
          }
          return msg.method === 'config/read';
        }
        if (msg.method === 'initialize') {
          call.proc.stderr.write('unexpected argument ' + mode);
          call.proc.end(2);
          return true;
        }
      },
    });
    await assert.rejects(engine.start(), { code: mode === 'login' ? 'not-logged-in' : 'engine-isolation' });
    assert.equal(messages('thread/start').length, 0);
    assert.equal(calls.length, 1);
    clean();
  }
});

test('A21 · when the catalog is unavailable the edit uses the model chosen by the writer process', async t => {
  const { engine, messages } = fixture(t, 'codex', {
    rpc({ call, msg, reply, fail }) {
      if (msg.method === 'model/list') {
        fail({ code: -32601 });
        return true;
      }
      if (msg.method === 'thread/start' && call.ordinal === 2) {
        reply({ thread: { id: 'thread-2' }, model: 'selected' });
        return true;
      }
    },
  });
  await engine.start();
  await collect(engine);
  await collect(engine, 'edit');
  assert.deepEqual(messages('thread/start').map(row => row.params.model), [undefined, undefined, 'selected']);
});

test('A21 · failed MCP verification on the new edit process disables the engine before sending any place', async t => {
  for (const mode of ['missing', 'rejected']) {
    const { engine, calls, messages, clean } = fixture(t, 'codex', {
      servers: { existing: {} },
      rpc({ call, msg, reply, fail }) {
        if (call.ordinal !== 3) return;
        if (mode === 'missing' && msg.method === 'config/read') {
          reply({ config: {} });
          return true;
        }
        if (mode === 'rejected' && msg.method === 'thread/start') {
          fail({ code: -32000, message: 'unsupported settings' });
          return true;
        }
      },
    });
    await engine.start();
    assert.equal(await collect(engine), written);
    await assert.rejects(collect(engine, 'edit'), { code: 'engine-isolation' });
    await assert.rejects(collect(engine), { code: 'engine-isolation' });
    assert.equal(messages('turn/start').length, 1);
    assert.equal(calls.length, 3);
    clean();
  }
});
