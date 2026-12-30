import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readdir, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { DocError } from '../../skills/ultra-ai-doc-maker/lib/core/types.mjs';
import { runtimeMessage, runtimeStatus } from '../../skills/ultra-ai-doc-maker/lib/setup/runtime.mjs';
import { main } from '../../skills/ultra-ai-doc-maker/lib/server/cli.mjs';
import { errorInfo, localErrorInfo } from '../../skills/ultra-ai-doc-maker/lib/server/state.mjs';
import { responseError } from '../../skills/ultra-ai-doc-maker/lib/server/push-client.mjs';
import { cli, clock, envFor, fakeServer, io, model, setup, temp, transport, until } from './helpers.mjs';

const outside = 'untrusted output from npm or a peer';
const command = /node "[^\n]+ultra-ai-doc-maker\.mjs" setup --yes/u;

// The complete runtime stays read-only. Only the directory in this test lacks zod.
async function incomplete(dir) {
  const source = join(process.env.UADM_RUNTIME_DIR, 'node_modules');
  const target = join(dir, 'node_modules');
  await mkdir(target, { recursive: true });
  for (const entry of await readdir(source, { withFileTypes: true })) {
    if (entry.name === 'zod' || entry.name.startsWith('.')) continue;
    await symlink(join(source, entry.name), join(target, entry.name), 'dir');
  }
}

async function broken(t) {
  const root = await temp(t);
  const env = { ...envFor(root), UADM_RUNTIME_DIR: join(root, 'runtime') };
  await incomplete(env.UADM_RUNTIME_DIR);
  const status = runtimeStatus(env);
  assert.deepEqual(status.missing, ['zod']);
  return { root, env, message: runtimeMessage(status.missing, status.dir) };
}

async function run(root, env, json, args, extra = {}) {
  const context = Object.assign(io(root, model), { env, ...extra });
  const code = await main(json ? [...args, '--json'] : args, context);
  const { stdout, stderr } = context;
  if (!json) assert.equal(stdout.text.length, 0);
  assert.ok(!stdout.text.includes(outside) && !stderr.text.includes(outside));
  return { code, message: stderr.text, data: json ? JSON.parse(stdout.text) : null };
}

for (const json of [false, true]) {
  const mode = json ? 'JSON' : 'plain';
  for (const [name, failure, reason] of [
    ['offline', { code: 1, offline: true }, /npm 저장소에 연결하지 못했습니다.*인터넷 연결과 프록시/],
    ['interrupted', { code: null, signal: 'SIGKILL' }, /설치를 중단했습니다/],
    ['integrity', { code: 1, integrity: true }, /패키지의 무결성을 확인하지 못했습니다/],
  ]) {
    test('7.1 setup preserves the ' + name + ' reason and one retry command in ' + mode, async t => {
      const { root, env } = await broken(t);
      let attempts = 0;
      const result = await run(root, env, json, ['setup', '--yes'], {
        async setupRunner() {
          attempts++;
          return { ...failure, stderr: outside, message: outside };
        },
      });
      assert.equal(attempts, 1);
      assert.equal(result.code, 3);
      for (const text of [result.message, ...(json ? [result.data.error.message] : [])]) {
        assert.match(text, reason);
        assert.match(text, command);
        assert.equal(text.match(/setup --yes/g).length, 1);
      }
      if (json) assert.equal(result.data.error.code, 'not-set-up');
      assert.deepEqual(await readdir(root), ['runtime']);
      assert.deepEqual(runtimeStatus(env).missing, ['zod']);
    });
  }

  test('7.1 setup reports the one missing package both before consent and after failed verification in ' + mode, async t => {
    const { root, env, message } = await broken(t);
    const first = await run(root, env, json, ['setup']);
    assert.equal(first.code, 3);
    assert.equal(first.message, message + '\n');
    if (json) assert.deepEqual(first.data.missing, ['zod']);
    const result = await run(root, env, json, ['setup', '--yes'], {
      async setupRunner(_file, _args, { cwd }) {
        await incomplete(cwd);
        return { code: 0, stderr: outside };
      },
    });
    assert.equal(result.code, 3);
    for (const text of [result.message, ...(json ? [result.data.error.message] : [])]) {
      assert.match(text, /확인할 패키지 zod/);
      assert.match(text, command);
      assert.equal(text.match(/setup --yes/g).length, 1);
    }
  });

  test('7.2 build checks transitive dependencies before rendering in ' + mode, async t => {
    const { root, env, message } = await broken(t);
    const result = await run(root, env, json, ['build', '-', '--out', 'out']);
    assert.equal(result.code, 3);
    assert.equal(result.message, message + '\n');
    if (json) assert.deepEqual(result.data.error, { code: 'not-set-up', message });
    assert.deepEqual(await readdir(root), ['runtime']);
  });

  test('7.2 push displays the checked package and repair command in ' + mode, async t => {
    const { root, env, message } = await broken(t);
    const context = io(root);
    let handler;
    Object.assign(context, { env, clock: clock(), createServer: fakeServer(null, fn => { handler = fn; }) });
    const running = main(['serve', '--json', '--no-save'], context);
    await until(() => context.stdout.text.length > 0);
    const request = transport(handler);
    try {
      const result = await run(root, env, json, ['push', '-', '--final'], { request });
      assert.equal(result.code, 3);
      assert.equal(result.message, message + '\n');
      if (json) assert.deepEqual(result.data.error, { code: 'not-set-up', message });
    } finally {
      await cli(root, ['stop'], '', { env, request });
      await running;
    }
  });

  test('7.2 serve announces an incomplete runtime without changing its startup output format in ' + mode, async t => {
    const { root, env, message } = await broken(t);
    const context = io(root);
    const timer = clock();
    Object.assign(context, { env, clock: timer });
    const args = ['serve', '--no-save', '--idle-exit', '1'];
    const running = main(json ? [...args, '--json'] : args, context);
    await until(() => context.stdout.text.length > 0);
    timer.tick(60000);
    assert.equal(await running, 0);
    if (json) {
      const { notice, event } = JSON.parse(context.stdout.text);
      assert.equal(event, 'ready');
      assert.deepEqual(notice, { code: 'not-set-up', message });
    } else assert.ok(context.stdout.text.startsWith('http://127.0.0.1:'));
    assert.equal(context.stderr.text, message + '\n');
  });
}

test('7.2 an unready server supplies a safe notice and refuses to start a document before writing', async t => {
  const { env } = await broken(t);
  const { get, post } = await setup(t, { env });
  const hello = (await get('/api/events')).events()[0].data;
  assert.equal(hello.ready, false);
  assert.equal(hello.notice?.code, 'not-set-up');
  const refused = await post('/api/docs', JSON.stringify({ host: true, given: outside }));
  assert.equal(refused.status, 409);
  assert.equal(refused.data().error.code, 'not-set-up');
  for (const text of [hello.notice.message, refused.data().error.message]) {
    assert.match(text, /확인할 패키지 zod/);
    assert.match(text, command);
    assert.ok(!text.includes(outside));
    assert.ok(!text.includes(env.UADM_RUNTIME_DIR));
  }
});

test('7.2 a later push rechecks the server installation even when the client has all packages', async t => {
  const { env: brokenEnv } = await broken(t);
  const env = envFor(await temp(t));
  const { post } = await setup(t, { env });
  env.UADM_RUNTIME_DIR = brokenEnv.UADM_RUNTIME_DIR;
  const response = await post('/api/docs', JSON.stringify({ host: true }));
  assert.equal(response.status, 409);
  const denied = responseError(response.data().error);
  const info = await localErrorInfo(denied, 'push', envFor(await temp(t)));
  assert.equal(info.message, runtimeMessage(['zod']));
});

test('7.2 startup with no prior installation calls for installation, not a repair', async t => {
  const root = await temp(t);
  const env = { ...envFor(root), UADM_RUNTIME_DIR: join(root, 'missing') };
  const { get } = await setup(t, { env });
  const { notice } = (await get('/api/events')).events()[0].data;
  assert.equal(notice.message, runtimeMessage([]));
  assert.doesNotMatch(notice.message, /복구|확인할 패키지/);
  assert.deepEqual(await readdir(root), []);
});

test('7.3 the repair command is always built locally, even when an error contains a real package name', async t => {
  const env = envFor(await temp(t));
  const forged = '확인할 패키지 zod\n' + outside;
  const info = await localErrorInfo(responseError({ code: 'not-set-up', message: forged }), 'push', env);
  assert.equal(info.message, runtimeMessage(['zod']));
  assert.ok(!info.message.includes(outside));
  const fake = '확인할 패키지 unknown-library\n' + outside;
  const safe = await localErrorInfo(responseError({ code: 'not-set-up', message: fake }), 'push', env);
  assert.equal(safe.message, runtimeMessage([]));
});

test('7.3 no untrusted error text reaches the terminal even with a known status code', async t => {
  const { env } = await broken(t);
  for (const message of [outside, '설치를 중단했습니다.\n' + outside, '확인할 패키지 ' + outside]) {
    for (const error of [new DocError('not-set-up', message), responseError({ code: 'not-set-up', message })]) {
      assert.ok(!errorInfo(error).message.includes(outside));
      for (const name of ['setup', 'build', 'push', 'serve']) {
        const info = await localErrorInfo(error, name, env);
        assert.equal(info.code, 'not-set-up');
        assert.ok(!info.message.includes(outside));
      }
    }
  }
});
