import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';
import {
  checkOpenedFile, dataFolder, privateFolder, privateOnly, sharedWarning, workFolder,
} from '../../../skills/ultra-ai-doc-maker/lib/setup/folder.mjs';
import { runtimeStatus } from '../../../skills/ultra-ai-doc-maker/lib/setup/runtime.mjs';
import { setup } from '../../../skills/ultra-ai-doc-maker/lib/setup/setup.mjs';
import { cached, loadForm, openOwnForm, saveCache } from '../../../skills/ultra-ai-doc-maker/lib/forms/fetch.mjs';
import { listLogos, loadLogo, saveLogo } from '../../../skills/ultra-ai-doc-maker/lib/logo/store.mjs';
import { png } from '../../logo/draw.mjs';
import { makeTempRoot } from './helpers.mjs';

function box(t) {
  const home = makeTempRoot();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  return { HOME: home, UADM_DATA_DIR: join(home, 'connected') };
}

for (const shared of [false, true]) {
  const label = shared ? 'with consent' : 'without consent';
  for (const change of ['mode', 'owner']) {
    test('mounted folder and opened file: ' + change + ' ' + label, { skip: !process.getuid }, async t => {
      const env = box(t);
      if (shared) env.UADM_DATA_SHARED = '1';
      const dir = dataFolder(env);
      const original = fs.lstatSync;
      function mounted(info) {
        if (!info) return info;
        return Object.assign(Object.create(info), change === 'mode' ? { mode: info.mode | 0o077 } : { uid: info.uid + 1 });
      }
      const access = t.mock.method(fs, 'lstatSync', (file, ...args) => {
        const stat = original(file, ...args);
        return file.startsWith(dir) ? mounted(stat) : stat;
      });
      const fail = () => { throw Object.assign(new Error('unsupported'), { code: 'EPERM' }); };
      const sync = t.mock.method(fs, 'chmodSync', fail);
      const async = t.mock.method(fsp, 'chmod', fail);
      syncBuiltinESMExports();
      try {
        const options = { env };
        const warning = { code: 'denied', message: sharedWarning };
        if (shared) {
          assert.equal(await privateFolder(dir, options), dir);
          assert.equal(await privateFolder(join(dir, '.forms'), options), join(dir, '.forms'));
        } else await assert.rejects(privateFolder(dir, options), warning);
        const path = join(dir, 'record');
        const file = await fsp.open(path, 'wx', 0o600);
        try {
          const stat = file.stat.bind(file);
          t.mock.method(file, 'stat', async () => mounted(await stat()));
          const info = await file.stat();
          const check = () => checkOpenedFile(info, { path, env, limit: 5 });
          if (shared) assert.doesNotThrow(check);
          else assert.throws(check, warning);
          for (const [key, value, code] of [['size', 6, 'too-large'], ['nlink', 2, 'bad-file'], ['nlink', 0, 'bad-file']]) {
            const invalid = Object.assign(Object.create(info), { [key]: value });
            assert.throws(() => checkOpenedFile(invalid, { path, env, limit: 5 }), { code });
          }
          assert.throws(() => checkOpenedFile(info, { path, env, strict: true, limit: 5 }), { code: 'denied' });
        } finally {
          await file.close();
        }
        assert.equal(sync.mock.callCount() + async.mock.callCount(), 0);
      } finally {
        for (const mock of [sync, async, access]) mock.mock.restore();
        syncBuiltinESMExports();
      }
    });
  }

  test('links, unrelated paths and a loose default stay forbidden ' + label, { skip: !process.getuid }, async t => {
    const env = box(t);
    if (shared) env.UADM_DATA_SHARED = '1';
    const dir = dataFolder(env);
    await privateFolder(dir, { env });
    const other = dir + '-other';
    fs.mkdirSync(other);
    fs.chmodSync(other, 0o777);
    await assert.rejects(privateFolder(other, { env }), { code: 'denied' });
    fs.symlinkSync(other, join(dir, '.logos'));
    await assert.rejects(privateFolder(join(dir, '.logos', 'new'), { env }), { code: 'denied' });
    assert.ok(!fs.existsSync(join(other, 'new')));
    fs.symlinkSync(join(other, 'form'), join(dir, 'form'));
    await assert.rejects(cached(join(dir, 'form')), error => Boolean(error.code && error.message));
    delete env.UADM_DATA_DIR;
    fs.mkdirSync(dataFolder(env));
    fs.chmodSync(dataFolder(env), 0o777);
    await assert.rejects(privateFolder(dataFolder(env), { env }), { code: 'denied' });
    assert.throws(() => runtimeStatus(env), { code: 'denied' });
  });
}

test('no package, state or setup staging under shared data even when its mode is 700', async t => {
  const env = { ...box(t), UADM_DATA_SHARED: '1' };
  const dir = await privateFolder(dataFolder(env), { env });
  const denied = { code: 'denied', message: privateOnly };
  await assert.rejects(privateFolder(join(dir, 'state'), { env, strict: true, mode: 0o700 }), denied);
  env.UADM_STATE_DIR = join(dir, 'custom-state');
  await assert.rejects(privateFolder(env.UADM_STATE_DIR, { env }), denied);
  for (const override of [undefined, join(dir, 'runtime')]) {
    env.UADM_RUNTIME_DIR = override;
    assert.throws(() => runtimeStatus(env), denied);
    await assert.rejects(setup({ env, consent: true, runner: () => assert.fail('npm') }), denied);
  }
  assert.deepEqual(fs.readdirSync(dir), []);
  env.UADM_RUNTIME_DIR = process.env.UADM_RUNTIME_DIR;
  assert.equal(runtimeStatus(env).ready, true);
});

test('failed reads and writes of marks and forms surface an error message', async t => {
  const env = box(t);
  const dir = await privateFolder(dataFolder(env), { env });
  const picture = { institution: '가온시', agreed: ['use', 'not-seal'], bytes: png(), name: 'mark.png' };
  await saveLogo(picture, env);
  const logos = join(dir, '.logos');
  const record = join(logos, fs.readdirSync(logos)[0]);
  fs.writeFileSync(record, 'invalid');
  const message = error => Boolean(error.code && error.message);
  await assert.rejects(loadLogo('가온시', env), message);
  fs.mkdirSync(join(dir, 'form'));
  await assert.rejects(cached(join(dir, 'form')), message);
  await assert.rejects(saveCache(join(dir, 'form'), new Uint8Array()), message);
  fs.unlinkSync(record);
  fs.mkdirSync(record);
  await assert.rejects(saveLogo(picture, env), message);
});

test('a loose connected folder stores a mark only after opt-in, and never a form',
  { skip: !process.getuid }, async t => {
    const env = box(t);
    const dir = env.UADM_DATA_DIR;
    fs.mkdirSync(dir);
    fs.chmodSync(dir, 0o777);
    for (const key of ['UADM_DATA_DIR', 'UADM_DATA_SHARED', 'UADM_STATE_DIR']) {
      const before = process.env[key];
      t.after(() => {
        if (before === undefined) delete process.env[key];
        else process.env[key] = before;
      });
    }
    process.env.UADM_DATA_DIR = dir;
    process.env.UADM_STATE_DIR = join(env.HOME, 'state');
    delete process.env.UADM_DATA_SHARED;
    const mark = { institution: '가온시', agreed: ['use', 'not-seal'], bytes: png(), name: 'mark.png' };
    const bytes = fs.readFileSync(new URL('../../../skills/ultra-ai-doc-maker/data/files/F0088.hwpx', import.meta.url));
    const warning = { code: 'denied', message: sharedWarning };
    await assert.rejects(saveLogo(mark), warning);
    await assert.rejects(openOwnForm(bytes, 'form.hwpx'), warning);
    process.env.UADM_DATA_SHARED = '1';
    const saved = await saveLogo(mark);
    const { id } = await openOwnForm(bytes, 'form.hwpx');
    fs.chmodSync(join(dir, '.logos'), 0o777);
    assert.deepEqual(fs.readdirSync(dir), ['.logos']);
    assert.equal(fs.statSync(join(workFolder(), '.forms')).mode & 0o777, 0o700);
    assert.equal((await loadLogo('가온시')).sha256, saved.sha256);
    assert.deepEqual(Buffer.from((await loadForm({ id })).bytes), bytes);
    delete process.env.UADM_DATA_SHARED;
    await assert.rejects(loadLogo('가온시'), warning);
    await assert.rejects(listLogos(), warning);
    await assert.rejects(openOwnForm(bytes, 'form.hwpx'), warning);
    // Only the file is open to others: no damage, the same advice.
    for (const path of [dir, join(dir, '.logos')]) fs.chmodSync(path, 0o700);
    fs.chmodSync(join(dir, '.logos', fs.readdirSync(join(dir, '.logos'))[0]), 0o666);
    await assert.rejects(loadLogo('가온시'), warning);
    assert.deepEqual(await listLogos(), [{ institution: null, denied: true }]);
  });
