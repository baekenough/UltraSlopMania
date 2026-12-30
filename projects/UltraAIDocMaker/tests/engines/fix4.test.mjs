import test from 'node:test';
import assert from 'node:assert/strict';
import { buildEditPrompt, buildPrompt } from '../../skills/ultra-ai-doc-maker/lib/engines/prompts.mjs';
import { collect, edit, edited, fixture, request, until, written } from './fakes.mjs';

test('Fix 4 · editor examines negative rhetoric, endless vows and figurative predicates in context', () => {
  const { system } = buildEditPrompt(edit);
  assert.match(system, /rhetorical negation/i);
  assert.match(system, /never stop/i);
  assert.match(system, /predicate.*first step/i);
  assert.match(system, /literal denials.*prohibitions.*concrete commitments/i);
  assert.doesNotMatch(buildPrompt(request).system, /rhetorical negation/i);
});

function connectionError(error) {
  assert.equal(error.code, 'internal');
  assert.equal(error.detail?.reason, 'network');
  assert.match(error.message, /연결.*확인.*다시/);
  assert.doesNotMatch(JSON.stringify(error) + error.message, /omitted|ECONN|https:/);
  return true;
}

function clockJump(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  return ms => { now += ms; };
}

for (const name of ['claude', 'codex']) {
  test('Fix 4 · ' + name + ' recognises connection diagnostics, preserves the input and permits a later call', async t => {
    const options = {
      answer({ proc, row }) {
        if (name === 'claude') {
          proc.send({ type: 'assistant', error: 'api_error', message: {
            content: [{ type: 'text', text: 'API Error: Unable to connect to API (omitted)' }],
          } });
        } else {
          proc.send(row('error', { willRetry: true, error: { message: 'stream disconnected before completion: omitted' } }));
        }
      },
    };
    const { engine, prompts, clean } = fixture(t, name, options);
    await engine.start();
    const original = structuredClone(edit);
    const seen = [];
    await assert.rejects(engine.edit(edit, text => seen.push(text)), error => {
      assert.ok(connectionError(error));
      assert.match(error.message, /원문/);
      assert.equal(engine.notice, error.message);
      return true;
    });
    assert.deepEqual(seen, []);
    assert.deepEqual(edit, original);
    assert.equal(prompts().length, 1);
    clean();
    delete options.answer;
    assert.equal(await collect(engine, 'edit'), edited);
    assert.equal(engine.notice, null);
  });

  test('Fix 4 · ' + name + ' recognises transport failures in stderr and child exits without exposing diagnostics', async t => {
    for (const [code, diagnostic] of [[1, 'getaddrinfo ENOTFOUND omitted'], [1, 'error sending request for url (https://omitted)'],
      [1, 'Connection error. ECONNRESET omitted'], [68, ''], [69, '']]) {
      const { engine, calls, clean } = fixture(t, name, {
        answer({ proc }) {
          proc.stderr.write(diagnostic.slice(0, 5));
          proc.stderr.write(diagnostic.slice(5));
          proc.end(code);
        },
      });
      await engine.start();
      await assert.rejects(collect(engine), connectionError);
      assert.equal(calls.length, 2);
      clean();
    }
  });

  test('Fix 4 · ' + name + ' keeps network wording in the document and does not guess from a generic exit', async t => {
    const body = '{"t":"para","id":"p","text":"ECONNRESET, stream disconnected before completion"}\n{"t":"end"}\n';
    const options = { answer({ proc, delta }) { proc.send(delta(body)); } };
    const { engine } = fixture(t, name, options);
    await engine.start();
    assert.equal(await collect(engine), body);
    options.answer = ({ proc }) => proc.end(1);
    await assert.rejects(collect(engine), error => error.code === 'internal' && error.detail?.reason !== 'network');
  });

  test('Fix 4 · ' + name + ' preserves the network diagnosis if the CLI stalls after writing it', async t => {
    const jump = clockJump(t);
    const { engine, prompts, clean } = fixture(t, name, {
      answer({ proc }) {
        proc.stderr.write('transport error: Network is unreachable (omitted)\n');
      },
    });
    await engine.start();
    const pending = assert.rejects(collect(engine, 'edit'), connectionError);
    await until(() => prompts().length);
    jump(60001);
    t.mock.timers.tick(250);
    await pending;
    assert.equal(prompts().length, 1);
    clean();
  });

  test('Fix 4 · ' + name + ' expires a stalled startup on wall time before sending any prose', async t => {
    const jump = clockJump(t);
    const { engine, calls, prompts, clean } = fixture(t, name, {
      auth() {},
      rpc({ msg }) { return msg.method === 'initialize'; },
    });
    const pending = assert.rejects(engine.start(), { message: /시간/ });
    await until(() => calls.length > 0);
    jump(16000);
    t.mock.timers.tick(250);
    await pending;
    assert.equal(calls[0].proc.stopped, true);
    assert.equal(prompts().length, 0);
    clean();
  });

  test('Fix 4 · ' + name + ' ends a sleeping edit even on silent pipes and releases the writer', async t => {
    const jump = clockJump(t);
    const options = { answer() {} };
    const { engine, prompts, clean } = fixture(t, name, options);
    await engine.start();
    const pending = assert.rejects(collect(engine, 'edit'), { code: 'internal', message: /시간/ });
    await until(() => prompts().length);
    jump(18 * 60000);
    t.mock.timers.tick(250);
    assert.equal(prompts()[0].proc.stopped, true);
    await pending;
    clean();
    delete options.answer;
    assert.equal(await collect(engine), written);
  });

  test('Fix 4 · ' + name + ' discards overdue output before the first timer tick after wake', async t => {
    const jump = clockJump(t);
    const { engine, prompts, clean } = fixture(t, name, { answer() {} });
    await engine.start();
    for (const [stage, elapsed, prefix] of [['write', 20001, ''], ['write', 120001, '{"t":'], ['edit', 60001, '']]) {
      const seen = [];
      const count = prompts().length;
      const pending = engine[stage](stage === 'edit' ? edit : request, text => seen.push(text));
      await until(() => prompts().length > count);
      const { proc, delta, complete } = prompts().at(-1);
      if (prefix) proc.send(delta(prefix));
      jump(elapsed);
      proc.send(delta(stage === 'edit' ? edited : written), complete ?? { type: 'result' });
      await assert.rejects(pending, { code: 'internal', message: /시간/ });
      assert.equal(seen.join(''), prefix);
      clean();
    }
  });
}

test('Fix 4 · Claude recognises an API retry and Codex a connection failure before a turn', async t => {
  const claude = fixture(t, 'claude', {
    answer({ proc }) {
      proc.send({ type: 'system', subtype: 'api_retry', error: 'APIConnectionError' });
      proc.end(1);
    },
  });
  await claude.engine.start();
  await assert.rejects(collect(claude.engine), connectionError);
  const codex = fixture(t, 'codex', {
    rpc({ msg, fail }) {
      if (msg.method !== 'model/list') return false;
      fail({ code: -32603, message: 'failed to lookup address information: DNS error' });
      return true;
    },
  });
  await assert.rejects(codex.engine.start(), connectionError);
  assert.equal(codex.calls.length, 1);
  assert.equal(codex.messages('thread/start').length, 0);
});

test('Fix 4 · an offline login check or connection-wide error is safe to show', async t => {
  const claude = fixture(t, 'claude', {
    auth(proc) {
      proc.stdout.write('Error: Could not connect to omitted\n');
      proc.end(1);
    },
  });
  await assert.rejects(claude.engine.start(), connectionError);
  const codex = fixture(t, 'codex', {
    answer({ proc, complete }) {
      proc.send({ method: 'error', params: { error: { codexErrorInfo: 'httpConnectionFailed', message: 'omitted' } } }, complete);
    },
  });
  await codex.engine.start();
  await assert.rejects(collect(codex.engine), connectionError);
});

test('Fix 4 · network warnings do not override a successful reply, isolation failure, login or quota', async t => {
  for (const name of ['claude', 'codex']) {
    const options = {
      answer({ proc, delta }) {
        proc.stderr.write('warning: fetch failed\n');
        proc.send(delta(written));
      },
    };
    const { engine } = fixture(t, name, options);
    await engine.start();
    assert.equal(await collect(engine), written);
    for (const [status, code] of [[401, 'not-logged-in'], [429, 'limit']]) {
      options.answer = ({ proc }) => {
        proc.stderr.write(status + ' Connection error\n');
        proc.end(1);
      };
      await assert.rejects(collect(engine), { code });
    }
    options.answer = ({ proc, row }) => {
      proc.stderr.write('fetch failed\n');
      proc.send(name === 'claude' ? { type: 'tool_use' } : row('item/started', { item: { type: 'mcpToolCall' } }));
    };
    await assert.rejects(collect(engine), { code: 'engine-isolation' });
  }
});
