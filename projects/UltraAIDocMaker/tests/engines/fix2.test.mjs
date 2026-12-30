import test from 'node:test';
import assert from 'node:assert/strict';
import { collect, edited, fixture, request, written } from './fakes.mjs';

const optional = [
  'skills.include_instructions=false', 'include_environment_context=false',
  'project_doc_max_bytes=0', 'project_doc_fallback_filenames=[]',
];

function unknownAt(method, message, repeat = false) {
  return ({ call, msg, fail }) => {
    if (call.ordinal !== 1 && !repeat) return;
    if (method === 'exit' && msg.method === 'initialize') {
      call.proc.stderr.write(message);
      call.proc.end(2);
      return true;
    }
    if (msg.method === method) {
      fail({ code: -32602, message });
      return true;
    }
  };
}

test('Fix 2 · 0.180.0 profile omits the unsupported image setting', async t => {
  const { engine, calls } = fixture(t, 'codex');
  await engine.start();
  await collect(engine);
  await collect(engine, 'edit');
  assert.equal(calls.length, 3);
  for (const { args } of calls) {
    assert.ok(!args.some(arg => arg.includes('view_image')));
    assert.ok(optional.every(value => args.includes(value)));
  }
});

test('Fix 2 · an unknown startup key gets one clean retry, then the verified profile is reused', async t => {
  for (const [method, diagnostic] of [
    ['exit', 'Error loading configuration: unknown field \x60include_instructions\x60 in skills'],
    ['initialize', 'unknown configuration key: project_doc_max_bytes'],
    ['config/read', 'unrecognized config key "include_environment_context"'],
    ['thread/start', 'unknown field "project_doc_fallback_filenames"'],
  ]) {
    const { engine, calls, messages, clean } = fixture(t, 'codex', {
      servers: { sample: {} }, rpc: unknownAt(method, diagnostic),
    });
    await engine.start();
    assert.equal(calls.length, 2);
    assert.equal(messages('turn/start').length, 0);
    assert.equal(await collect(engine), written);
    assert.equal(await collect(engine, 'edit'), edited);
    assert.equal(calls.length, 4);
    assert.equal(new Set(calls.map(c => c.opts.cwd)).size, 4);
    for (const { args, sent, empty } of calls.slice(1)) {
      assert.ok(empty);
      assert.ok(!optional.some(value => args.includes(value)));
      for (const key of ['shell_tool', 'unified_exec', 'plugins', 'apps', 'multi_agent', 'goals']) {
        assert.equal(args[args.indexOf(key) - 1], '--disable');
      }
      assert.ok(args.includes('web_search="disabled"'));
      const methods = sent.map(msg => msg.method);
      assert.ok(methods.includes('config/read') && methods.indexOf('config/read') < methods.indexOf('thread/start'));
      const { params } = sent.find(msg => msg.method === 'thread/start');
      assert.deepEqual(params.config, { mcp_servers: { sample: { enabled: false } } });
      assert.equal(params.sandbox, 'read-only');
      assert.equal(params.ephemeral, true);
      for (const turn of sent.filter(msg => msg.method === 'turn/start')) {
        assert.deepEqual(turn.params.input.map(part => part.type), ['text']);
      }
    }
    clean();
  }
});

test('Fix 2 · a second unknown key stops startup without a third process', async t => {
  const { engine, calls, messages } = fixture(t, 'codex', {
    rpc: unknownAt('exit', 'unknown configuration key: include_environment_context', true),
  });
  await assert.rejects(engine.start(), { code: 'engine-isolation' });
  assert.equal(calls.length, 2);
  assert.equal(messages('turn/start').length, 0);
});

test('Fix 2 · never relax mandatory settings or retry unrelated failures', async t => {
  for (const [method, message, code] of [
    ['thread/start', 'unknown field mcp_servers', 'engine-isolation'],
    ['thread/start', 'unknown field config', 'engine-isolation'],
    ['thread/start', 'unknown configuration key: sandbox', 'engine-isolation'],
    ['exit', 'unknown configuration key: web_search', 'engine-isolation'],
    ['exit', 'unknown command app-server', 'internal'],
    ['initialize', 'unknown field clientInfo', 'internal'],
    ['exit', '401 unknown field include_environment_context', 'not-logged-in'],
    ['exit', '429 unknown configuration key: project_doc_max_bytes', 'limit'],
  ]) {
    const { engine, calls, messages } = fixture(t, 'codex', { rpc: unknownAt(method, message) });
    await assert.rejects(engine.start(), { code });
    assert.equal(calls.length, 1);
    assert.equal(messages('turn/start').length, 0);
  }
});

test('Fix 2 · the minimal startup profile still fails closed on refused MCP overrides', async t => {
  const first = unknownAt('exit', 'unknown configuration key: skills.include_instructions');
  const { engine, calls, messages, clean } = fixture(t, 'codex', {
    servers: { sample: {} },
    rpc(event) {
      if (first(event)) return true;
      if (event.msg.method !== 'thread/start') return;
      event.fail({ code: -32602, message: 'unknown field mcp_servers' });
      return true;
    },
  });
  await assert.rejects(engine.start(), { code: 'engine-isolation' });
  assert.equal(calls.length, 2);
  assert.deepEqual(messages('thread/start')[0].params.config, { mcp_servers: { sample: { enabled: false } } });
  assert.equal(messages('turn/start').length, 0);
  clean();
});

test('Fix 2 · tool requests stop delivery and set a safe notice. Mere mentions remain text', async t => {
  for (const kind of ['request', 'imageView', 'dynamicToolCall']) {
    const { engine, messages, calls, checks } = fixture(t, 'codex', {
      answer({ proc, delta, row }) {
        const tool = kind === 'request'
          ? { id: 'x', ...row('item/tool/call', { tool: 'view_image', arguments: { path: '/omitted' } }) }
          : row('item/started', { item: { type: kind, path: '/omitted' } });
        proc.send(delta('view_image'), tool, delta('ignored'));
      },
    });
    await engine.start();
    assert.equal(engine.notice, null);
    const seen = [];
    await assert.rejects(engine.write(request, text => seen.push(text)), { code: 'engine-isolation' });
    assert.deepEqual(seen, ['view_image']);
    assert.match(engine.notice, /도구.*중단/);
    assert.doesNotMatch(JSON.stringify([checks, engine.notice]), /omitted|ignored/);
    assert.equal(messages('turn/start').length, 1);
    assert.equal(messages('turn/interrupt').length, 1);
    if (kind === 'request') assert.equal(calls[1].sent.find(msg => msg.id === 'x').error.code, -32601);
    await assert.rejects(collect(engine), { code: 'engine-isolation' });
    assert.equal(calls.length, 2);
  }
});

test('Fix 2 · a later error mentioning an unknown config key cannot replay a turn', async t => {
  for (const stage of ['write', 'edit']) {
    const { engine, messages, calls } = fixture(t, 'codex', {
      answer({ proc }) {
        proc.stderr.write('unknown configuration key: include_environment_context');
        proc.end(1);
      },
    });
    await engine.start();
    await assert.rejects(collect(engine, stage));
    assert.equal(messages('turn/start').length, 1);
    assert.equal(calls.length, 2);
  }
});
