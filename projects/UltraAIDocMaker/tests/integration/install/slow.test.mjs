// On a busy computer the check of the packages can run out of time. That is
// neither "ready" nor "not installed", and nothing may be installed because of it.
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';
import { ERROR_MESSAGES } from '../../../skills/ultra-ai-doc-maker/lib/core/constants.mjs';
import { runtimeStatus } from '../../../skills/ultra-ai-doc-maker/lib/setup/runtime.mjs';
import { setup } from '../../../skills/ultra-ai-doc-maker/lib/setup/setup.mjs';
import { cli, envFor, model, setup as app, temp } from '../../server/helpers.mjs';
import { tree } from './helpers.mjs';

const message = ERROR_MESSAGES['check-slow'];
const offers = /setup|설치에 동의|MB|npm|확인할 패키지/;
const spawnSync = childProcess.spawnSync;

/** A real child that never ends, with a limit of 50 ms, stands for the slow computer. */
function slowly(t, isSlow = () => true) {
  let calls = 0;
  const spy = t.mock.method(childProcess, 'spawnSync', (bin, args, options) => {
    assert.equal(options.timeout, 120_000);
    return isSlow(++calls)
      ? spawnSync(bin, ['-e', 'require("fs").writeSync(3, "start 0\\n"); setInterval(() => {}, 1000)'], { ...options, timeout: 50 })
      : spawnSync(bin, args, options);
  });
  syncBuiltinESMExports();
  const restore = () => {
    spy.mock.restore();
    syncBuiltinESMExports();
  };
  t.after(restore);
  return restore;
}

/** All packages are there, but no receipt shortens the check. */
async function installed(t) {
  const dir = await temp(t);
  const runtime = join(fs.realpathSync(dir), 'runtime');
  fs.mkdirSync(runtime, { mode: 0o700 });
  fs.symlinkSync(join(process.env.UADM_RUNTIME_DIR, 'node_modules'), join(runtime, 'node_modules'), 'dir');
  return { dir, runtime, env: { ...envFor(dir), UADM_RUNTIME_DIR: runtime } };
}

test('a check without a result is neither ready nor missing and is not remembered', async t => {
  const { env, runtime } = await installed(t);
  const restore = slowly(t);
  for (let i = 0; i < 2; i++) assert.deepEqual(runtimeStatus(env), { dir: runtime, ready: false, missing: [], slow: true });
  restore();
  assert.deepEqual(runtimeStatus(env), { dir: runtime, ready: true, missing: [] });
});

test('setup, build and doctor give the same true reason and neither offer nor start an installation', async t => {
  const { dir, env } = await installed(t);
  const before = tree(dir);
  slowly(t);
  const setupRunner = () => assert.fail('started an installation');
  fs.writeFileSync(join(dir, 'model.ndjson'), model);
  for (const args of [['setup'], ['setup', '--yes'], ['build', 'model.ndjson', '--out', dir, '--name', 'a']]) {
    const result = await cli(dir, args, '', { env, setupRunner });
    assert.equal(result.code, 6, args.join(' '));
    assert.deepEqual(result.data, { error: { code: 'check-slow', message } });
    assert.equal(result.message, message + '\n');
  }
  const doctor = await cli(dir, ['doctor'], '', { env });
  const check = doctor.data.checks.find(item => item.name === 'runtime');
  assert.deepEqual([check.status, check.code, check.message], ['fail', 'check-slow', message]);
  assert.equal(doctor.code, 6);
  assert.doesNotMatch(message, offers);
  assert.doesNotMatch(JSON.stringify(doctor), /setup --yes|140 ?MB/);
  fs.unlinkSync(join(dir, 'model.ndjson'));
  const after = tree(dir);
  for (const name of Object.keys(before)) assert.equal(after[name], before[name]);
  assert.ok(!Object.keys(after).some(name => /\.tmp-|\.previous-|\.runtime|a\.hwpx/.test(name)));
});

test('a server started during a slow check looks again for each document', async t => {
  const { env } = await installed(t);
  const restore = slowly(t);
  const { app: server, post } = await app(t, { env });
  assert.deepEqual(server.activate({ engine: null }), { code: 'check-slow', message });
  const refused = await post('/api/docs', JSON.stringify({ host: true }));
  assert.equal(refused.status, 409);
  assert.deepEqual(refused.data().error, { code: 'check-slow', message });
  restore();
  assert.equal((await post('/api/docs', JSON.stringify({ host: true }))).status, 202);
});

test('an installation that cannot be checked in time is not published and replaces nothing', async t => {
  const home = fs.realpathSync(await temp(t));
  const env = { HOME: home };
  const link = cwd => fs.symlinkSync(join(process.env.UADM_RUNTIME_DIR, 'node_modules'), join(cwd, 'node_modules'), 'dir');
  const { dir } = runtimeStatus(env);
  let slow = () => true;
  slowly(t, call => slow(call));
  const slowError = { name: 'DocError', code: 'check-slow', message };
  const run = runner => setup({ env, consent: true }, runner);
  await assert.rejects(run(async (_, __, { cwd }) => {
    link(cwd);
    return { code: 0 };
  }), slowError);
  assert.deepEqual(fs.readdirSync(join(dir, '..')), []);

  // Another setup finishes first. The new packages load, the look at the others does not end.
  let first;
  slow = call => {
    first ??= call;
    return call !== first;
  };
  await assert.rejects(run(async (_, __, { cwd }) => {
    link(cwd);
    fs.mkdirSync(dir, { mode: 0o700 });
    link(dir);
    fs.writeFileSync(join(dir, 'other-install'), 'ok');
    return { code: 0 };
  }), slowError);
  assert.equal(fs.readFileSync(join(dir, 'other-install'), 'utf8'), 'ok');
  assert.equal(fs.readdirSync(join(dir, '..')).length, 1);
});
