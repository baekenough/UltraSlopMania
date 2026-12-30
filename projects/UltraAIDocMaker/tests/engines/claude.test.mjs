// Regression cases adapted from UltraAISlide tests/server/engines.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { collect, edit, fixture, judged, request, until, written } from './fakes.mjs';

function retry(attempt, status = null) {
  return {
    type: 'system', subtype: 'api_retry', attempt, max_retries: 10, retry_delay_ms: 606,
    error_status: status, error: 'unknown',
  };
}

test('A21 · Claude stops on the third statusless retry without waiting for the judge timeout', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { engine, calls, prompts, clean } = fixture(t, 'claude', { answer() {} });
  await engine.start();
  const pending = assert.rejects(collect(engine, 'judge'), error =>
    error.detail?.reason === 'network' && /연결/.test(error.message));
  await until(() => prompts().length);
  const { proc, delta } = prompts()[0];
  for (const attempt of [1, 2]) {
    t.mock.timers.tick(600);
    proc.send(retry(attempt));
    assert.equal(proc.stopped, false);
  }
  t.mock.timers.tick(1000);
  proc.send(retry(3), delta(judged));
  assert.equal(proc.stopped, true);
  await pending;
  assert.equal(calls.length, 2);
  clean();
});

test('A21 · Claude accepts early recovery, distinguishes numeric statuses and handles missed retry events', async t => {
  for (const [attempt, status, expected] of [
    [1, null, null], [2, null, null], [4, null, 'network'],
    [3, 401, 'not-logged-in'], [3, 429, 'limit'], [3, 503, null],
  ]) {
    const { engine, prompts } = fixture(t, 'claude', {
      answer({ proc, delta }) {
        proc.send(retry(attempt, status), delta(judged));
      },
    });
    await engine.start();
    const pending = collect(engine, 'judge');
    if (!expected) assert.equal(await pending, judged);
    else await assert.rejects(pending, error => (error.detail?.reason ?? error.code) === expected);
    assert.equal(prompts().length, 1);
  }
});

test('A16 · Claude uses strict MCP, empty tools, safe mode and no persistence for both processes', async t => {
  const { engine, calls } = fixture(t, 'claude');
  await engine.start();
  await collect(engine);
  await collect(engine, 'edit');
  assert.deepEqual(calls[0].args, ['auth', 'status', '--json']);
  for (const { args } of calls.slice(1)) {
    assert.deepEqual(args, [
      '-p', '--model', 'sonnet', '--effort', 'low', '--safe-mode', '--tools', '', '--strict-mcp-config',
      '--no-session-persistence', '--system-prompt', args[args.indexOf('--system-prompt') + 1],
      '--input-format', 'stream-json', '--output-format', 'stream-json', '--include-partial-messages', '--verbose',
    ]);
  }
});

test('A16 · Claude auth status uses only the boolean and exit code with a five second timeout', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const [loggedIn, status] of [[true, 1], [false, 0], [undefined, 0]]) {
    const { engine } = fixture(t, 'claude', {
      auth(proc) {
        proc.send({ loggedIn, account: 'ignored' });
        proc.end(status);
      },
    });
    await assert.rejects(engine.start(), error => error.code === 'not-logged-in' && !error.message.includes('ignored'));
  }
  const { engine, calls, clean } = fixture(t, 'claude', { auth() {} });
  const pending = assert.rejects(engine.start(), /시간/);
  await until(() => calls.length);
  t.mock.timers.tick(4999);
  assert.ok(!calls[0].proc.stopped);
  t.mock.timers.tick(1);
  await pending;
  clean();
});

test('A16 · Claude classifies plain login errors on older CLIs and rate limit notifications', async t => {
  for (const [row, code] of [
    ['Not logged in', 'not-logged-in'],
    [{ type: 'assistant', error: 'authentication_failed' }, 'not-logged-in'],
    [{ type: 'rate_limit_event', rate_limit_info: { status: 'rejected' } }, 'limit'],
    [{ type: 'result', is_error: true, result: "You've hit your limit" }, 'limit'],
  ]) {
    const { engine, prompts } = fixture(t, 'claude', {
      auth(proc) {
        proc.stderr.write('unknown command auth');
        proc.end(1);
      },
      answer({ proc }) {
        if (typeof row === 'string') proc.stdout.write(row + '\n');
        else proc.send(row);
        proc.end(1);
      },
    });
    await engine.start();
    await assert.rejects(collect(engine), { code });
    assert.equal(prompts().length, 1);
  }
});

test('A16 A21 · Claude rejects actual tool fields and discards coalesced later text without retry', async t => {
  const tool = { type: 'tool_use', name: 'ignored' };
  const events = [
    { type: 'system', subtype: 'init', tools: ['Bash'] },
    { type: 'system', subtype: 'init', mcp_servers: [{}] },
    { type: 'stream_event', event: { type: 'content_block_start', content_block: tool } },
    { type: 'stream_event', event: { type: 'content_block_start', content_block: { type: 'server_tool_use' } } },
    { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'input_json_delta' } } },
    { type: 'tool_result' }, { type: 'tool_progress' },
    { type: 'assistant', message: { content: [{ type: 'text', text: 'ignored' }, tool] } },
    { type: 'stream_event', event: { type: 'message_start', message: { role: 'assistant', content: [tool] } } },
    { type: 'user', message: { content: [{ type: 'tool_result', content: 'ignored' }] } },
  ];
  for (const [i, row] of events.entries()) {
    const { engine, prompts, clean } = fixture(t, 'claude', {
      answer({ proc, delta }) {
        proc.send(delta('앞'), row, delta('ignored'), { type: 'result', result: 'ignored' });
      },
    });
    const stage = i % 2 ? 'edit' : 'write';
    await engine.start();
    const seen = [];
    await assert.rejects(engine[stage](stage === 'edit' ? edit : request, text => seen.push(text), new AbortController().signal),
      { code: 'engine-isolation', message: /도구/ });
    assert.deepEqual(seen, ['앞']);
    assert.equal(prompts().length, 1);
    clean();
  }
});

test('A16 · Claude ignores unrelated data including safety metadata and never repeats the final message', async t => {
  for (const partial of [true, false]) {
    const { engine } = fixture(t, 'claude', {
      answer({ proc, delta }) {
        proc.stdout.write('unknown line\n');
        proc.send(
          { type: 'system', subtype: 'init', tools: [], mcp_servers: [] },
          { type: 'stream_event', event: { type: 'message_delta', delta: {
            stop_reason: 'tool_use', safeguard_results: [{ type: 'dangerous_tool_use' }],
          } } },
          { type: 'assistant', message: { content: [{ type: 'text', extra: { type: 'tool_result' } }] } },
          { type: 'stream_event', event: { delta: { type: 'thinking_delta', text: 'ignored' } } },
          delta(partial ? written : ''), { type: 'result', result: written },
        );
      },
    });
    await engine.start();
    assert.equal(await collect(engine), written);
  }
});

test('A21 · Claude refusing isolation in edit is distinct from an ordinary failed process', async t => {
  const { engine, calls, clean } = fixture(t, 'claude', {
    answer({ proc }) {
      proc.stderr.write('unknown option --strict-mcp-config');
      proc.end(2);
    },
  });
  await engine.start();
  await assert.rejects(collect(engine, 'edit'), { code: 'engine-isolation' });
  await assert.rejects(collect(engine), { code: 'engine-isolation' });
  assert.equal(calls.length, 2);
  clean();
});
