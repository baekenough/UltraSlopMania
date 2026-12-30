import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import childProcess from 'node:child_process';
import { EventEmitter } from 'node:events';
import fsPromises from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { PassThrough } from 'node:stream';
import {
  chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync,
  readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, truncateSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { setup } from '../../skills/ultra-ai-doc-maker/lib/setup/setup.mjs';
import { dataFolder, privateFolder } from '../../skills/ultra-ai-doc-maker/lib/setup/folder.mjs';
import {
  loadDependency, runtimeMessage, runtimeSource, runtimeStatus, versions,
} from '../../skills/ultra-ai-doc-maker/lib/setup/runtime.mjs';

const args = ['ci', '--ignore-scripts', '--omit=optional', '--no-audit', '--no-fund',
  '--registry=https://registry.npmjs.org/'];

function testLock() {
  const integrity = 'sha512-' + createHash('sha512').update('fixture').digest('base64');
  const packages = { '': { dependencies: versions } };
  for (const [name, version] of Object.entries(versions)) {
    packages['node_modules/' + name] = {
      version, resolved: 'https://registry.npmjs.org/' + name + '/-/fixture.tgz', integrity,
    };
  }
  return { lockfileVersion: 3, packages };
}

function sandbox(t) {
  const home = mkdtempSync(join(tmpdir(), 'uadm 가온시 '));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const source = join(home, '원본');
  mkdirSync(source);
  copyFileSync(join(runtimeSource, 'package.json'), join(source, 'package.json'));
  // Synthetic bytes for testing address selection, never passed to npm.
  const lock = join(source, 'package-lock.json');
  writeFileSync(lock, JSON.stringify(testLock()));
  const env = { HOME: home };
  const calls = [];
  const runner = async (command, argv, { cwd, env }) => {
    calls.push({ command, argv, cwd, env });
    assert.equal(command, 'npm');
    assert.deepEqual(argv.slice(0, args.length), args);
    for (const option of ['userconfig', 'globalconfig']) {
      const file = join(cwd, option + '.npmrc');
      assert.ok(argv.includes('--' + option + '=' + file));
      assert.equal(readFileSync(file).length, 0);
    }
    assert.deepEqual(readFileSync(join(cwd, 'package-lock.json')), readFileSync(lock));
    assert.deepEqual(JSON.parse(readFileSync(join(cwd, 'package.json'))).dependencies, versions);
    symlinkSync(join(process.env.UADM_RUNTIME_DIR, 'node_modules'), join(cwd, 'node_modules'), 'dir');
    return { code: 0 };
  };
  const run = (fake = runner) => setup({ env, consent: true }, fake, source);
  return { env, home, lock, source, calls, runner, run };
}

test('A3: no consent means no command and no new directory', async t => {
  const { env, home, source, runner, calls } = sandbox(t);
  const lines = [];
  const before = readdirSync(home);
  const result = await setup({ env, onLine: line => lines.push(line) }, runner, source);
  assert.equal(result.status, 'consent-needed');
  assert.equal(result.bytes, 140_000_000);
  assert.deepEqual(result.packages, [
    'kordoc@4.26.30', '@rhwp/core@0.9.3', 'docx@9.22.0', 'jszip@3.10.2', '@xmldom/xmldom@0.9.12',
  ]);
  assert.match(lines.join(' '), /npm.*140 MB/);
  assert.ok(lines.includes('설치 폴더 ' + result.dir));
  assert.deepEqual(readdirSync(home), before);
  assert.equal(calls.length, 0);
});

test('A3: clean install uses an isolated sibling, ignores scripts and works on repeat', async t => {
  const { env, source, calls, lock, run } = sandbox(t);
  const offline = process.env.KORDOC_OFFLINE;
  const status = runtimeStatus(env, source);
  assert.deepEqual(status.missing, Object.keys(versions));
  const result = await run();
  assert.equal(result.status, 'installed');
  assert.match(result.dir, /가온시 /);
  const hash = createHash('sha256').update(readFileSync(lock)).digest('hex').slice(0, 12);
  assert.equal(result.dir, join(realpathSync(env.HOME), 'UltraAIDocMaker', '.runtime', hash));
  assert.equal(dirname(calls[0].cwd), dirname(result.dir));
  assert.notEqual(calls[0].cwd, result.dir);
  assert.equal(existsSync(calls[0].cwd), false);
  assert.deepEqual(runtimeStatus(env, source), { dir: result.dir, ready: true, missing: [] });
  assert.equal((await run()).status, 'ready');
  assert.equal(calls.length, 1);
  assert.equal(process.env.KORDOC_OFFLINE, offline);
});

test('A3: a second lock selects a new directory and leaves the original usable', async t => {
  const { lock, run, calls, source } = sandbox(t);
  const first = await run();
  writeFileSync(lock, JSON.stringify(testLock(), null, 2));
  const second = await run();
  assert.notEqual(first.dir, second.dir);
  assert.equal(calls.length, 2);
  assert.equal(runtimeStatus({ UADM_RUNTIME_DIR: first.dir }, source).ready, true);
});

test('A3: interruption does not publish, and retry succeeds', async t => {
  const { env, source, run } = sandbox(t);
  const { dir } = runtimeStatus(env, source);
  await assert.rejects(run(async (_, __, { cwd }) => {
    writeFileSync(join(cwd, 'partial'), 'incomplete');
    return { code: null, signal: 'SIGTERM' };
  }), { code: 'not-set-up' });
  assert.deepEqual(readdirSync(dirname(dir)), []);
  assert.equal((await run()).status, 'installed');
});

test('A3: integrity errors and missing npm leave no usable runtime', async t => {
  const { env, source, run } = sandbox(t);
  for (const [code, expected] of [['EINTEGRITY', 'not-set-up'], ['ENOENT', 'npm-missing']]) {
    await assert.rejects(run(async () => {
      throw Object.assign(new Error('private npm detail'), { code });
    }), error => error.code === expected && !error.message.includes('private npm detail'));
    assert.equal(runtimeStatus(env, source).ready, false);
  }
});

test('A3: successful command cannot publish missing or unloadable dependencies', async t => {
  const { env, source, run } = sandbox(t);
  await assert.rejects(run(async () => ({ code: 0 })), { code: 'not-set-up' });
  assert.equal(existsSync(runtimeStatus(env, source).dir), false);
});

test('A3: dependency loader is pinned to the runtime and refuses unknown names', async t => {
  const { home, source } = sandbox(t);
  assert.deepEqual(runtimeStatus(process.env, source),
    { dir: realpathSync(process.env.UADM_RUNTIME_DIR), ready: true, missing: [] });
  for (const name of Object.keys(versions)) {
    assert.ok(await loadDependency(name));
    await assert.rejects(loadDependency(name, home), { code: 'not-set-up' });
  }
  await assert.rejects(loadDependency('node:fs'), { code: 'not-set-up' });
});

test('A3: missing or malformed lock and unsafe transitive entries fail before npm', async t => {
  const { lock, run, calls } = sandbox(t);
  unlinkSync(lock);
  await assert.rejects(run(), { code: 'not-set-up' });
  for (const change of [
    { integrity: undefined }, { integrity: 'sha512-short' }, { integrity: 'sha1-invalid' },
    { resolved: 'https://registry.npmjs.org.example.invalid/file' },
    { resolved: 'https://registry.npmjs.org@example.invalid/file' },
    { resolved: 'http://registry.npmjs.org/file' }, { resolved: undefined },
  ]) {
    const data = testLock();
    data.packages['node_modules/jszip/node_modules/extra'] = {
      ...data.packages['node_modules/jszip'], ...change,
    };
    writeFileSync(lock, JSON.stringify(data));
    await assert.rejects(run(), { code: 'not-set-up' });
  }
  assert.equal(calls.length, 0);
});

test('A3: npm sees only allowed environment variables and empty private config files', async t => {
  const { env, run, calls } = sandbox(t);
  Object.assign(env, {
    PATH: '/bin', TMPDIR: env.HOME, NO_PROXY: 'example.invalid', SSL_CERT_FILE: 'test-cert',
    NODE_OPTIONS: 'unused', NPM_CONFIG_REGISTRY: 'unused', npm_config_userconfig: 'unused', OTHER: 'unused',
  });
  const { dir } = await run();
  assert.deepEqual(calls[0].env, {
    HOME: env.HOME, PATH: '/bin', TMPDIR: env.HOME, NO_PROXY: 'example.invalid', SSL_CERT_FILE: 'test-cert',
  });
  if (process.platform !== 'win32') {
    for (const file of ['package.json', 'package-lock.json', 'userconfig.npmrc', 'globalconfig.npmrc']) {
      assert.equal(statSync(join(dir, file)).mode & 0o777, 0o600);
    }
  }
});

test('SEC-04: a linked ancestor is denied before any descendant is created or opened', async t => {
  const { home } = sandbox(t);
  const target = join(home, 'actual');
  const link = join(home, 'redirect');
  mkdirSync(join(target, 'existing'), { recursive: true, mode: 0o700 });
  symlinkSync(target, link, 'dir');
  await assert.rejects(privateFolder(join(link, 'new', 'data')), { code: 'denied' });
  assert.equal(existsSync(join(target, 'new')), false);
  await assert.rejects(privateFolder(join(link, 'existing'), { create: false }), { code: 'denied' });
});

test('SEC-04: read-only discovery never creates missing folders and returns a real path', async t => {
  const { home } = sandbox(t);
  const path = join(home, 'state');
  await assert.rejects(privateFolder(path, { create: false }), { code: 'denied' });
  assert.equal(existsSync(path), false);
  mkdirSync(path, { mode: 0o700 });
  assert.equal(await privateFolder(path, { create: false }), realpathSync(path));
});

test('SEC-04: setup checks the full path for the default and overridden runtime, including ready installs', async t => {
  const { home, env, run, source, calls } = sandbox(t);
  const dir = (await run()).dir;
  const link = join(home, 'alias');
  symlinkSync(dirname(dir), link, 'dir');
  env.UADM_RUNTIME_DIR = join(link, basename(dir));
  assert.throws(() => runtimeStatus(env, source), { code: 'denied' });
  await assert.rejects(run(), { code: 'denied' });
  delete env.UADM_RUNTIME_DIR;
  env.UADM_DATA_DIR = join(link, 'new');
  await assert.rejects(run(), { code: 'denied' });
  assert.equal(existsSync(join(dirname(dir), 'new')), false);
  assert.equal(calls.length, 1);
});

test('SEC-04: staging, publication and the ready path all use the resolved directory', async t => {
  const { run, calls } = sandbox(t);
  const result = await run();
  assert.equal(result.dir, realpathSync(result.dir));
  assert.equal(dirname(calls[0].cwd), dirname(realpathSync(result.dir)));
  assert.equal((await run()).dir, result.dir);
});

test('A3: private folders reject links, files, open modes and foreign owners', async t => {
  const { home, env, run, calls } = sandbox(t);
  const path = dataFolder(env);
  assert.equal(path, join(home, 'UltraAIDocMaker'));
  assert.equal(dataFolder({ UADM_DATA_DIR: home }), home);
  assert.equal(await privateFolder(path), realpathSync(path));
  const link = join(path, '.runtime');
  symlinkSync(home, link, 'dir');
  await assert.rejects(privateFolder(link), { code: 'denied' });
  await assert.rejects(run(), { code: 'denied' });
  assert.equal(calls.length, 0);
  const file = join(home, 'file');
  writeFileSync(file, 'test');
  await assert.rejects(privateFolder(file), { code: 'denied' });
  if (process.platform !== 'win32') {
    assert.equal(statSync(path).mode & 0o777, 0o700);
    chmodSync(path, 0o750);
    await assert.rejects(privateFolder(path), { code: 'denied' });
    chmodSync(path, 0o700);
    const uid = process.getuid();
    const fake = t.mock.method(process, 'getuid', () => uid + 1);
    await assert.rejects(privateFolder(path), { code: 'denied' });
    fake.mock.restore();
  }
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  test('A3: ' + signal + ' ends the npm process group and removes the stage', async t => {
    const { env, source } = sandbox(t);
    const { dir } = runtimeStatus(env, source);
    const before = process.listeners(signal);
    const child = new EventEmitter();
    child.pid = 123456789;
    child.stderr = new PassThrough();
    child.kill = t.mock.fn(() => true);
    const kills = t.mock.method(process, 'kill', () => true);
    const spawn = t.mock.method(childProcess, 'spawn', () => {
      queueMicrotask(() => {
        for (const handler of process.listeners(signal)) {
          if (!before.includes(handler)) handler(signal);
        }
        child.emit('close', null, signal);
      });
      return child;
    });
    syncBuiltinESMExports();
    t.after(() => {
      spawn.mock.restore();
      syncBuiltinESMExports();
    });
    await assert.rejects(setup({ env, consent: true }, undefined, source), { code: 'not-set-up' });
    assert.equal(spawn.mock.callCount(), 1);
    if (process.platform === 'win32') assert.equal(child.kill.mock.callCount(), 1);
    else {
      assert.equal(spawn.mock.calls[0].arguments[2].detached, true);
      assert.deepEqual(kills.mock.calls[0].arguments, [-child.pid, 'SIGKILL']);
    }
    assert.deepEqual(readdirSync(dirname(dir)), []);
    assert.deepEqual(process.listeners(signal), before);
  });
}

test('SEC-04: a parent replaced during installation cannot redirect publication or cleanup', async t => {
  const { home, run, runner } = sandbox(t);
  const other = join(home, 'other');
  let sentinel;
  await assert.rejects(run(async (...args) => {
    await runner(...args);
    const { cwd } = args[2];
    renameSync(dirname(cwd), join(home, 'moved'));
    const copy = join(other, basename(cwd));
    mkdirSync(copy, { recursive: true, mode: 0o700 });
    sentinel = join(copy, 'untouched');
    writeFileSync(sentinel, 'fixture');
    symlinkSync(other, dirname(cwd), 'dir');
    return { code: 0 };
  }), { code: 'denied' });
  assert.equal(readFileSync(sentinel, 'utf8'), 'fixture');
});

test('A3: retry cleans only a marked private stage whose owner has exited', async t => {
  const { env, home, source, run } = sandbox(t);
  const { dir } = runtimeStatus(env, source);
  await privateFolder(dirname(dir));
  function stage(pid, suffix, mark) {
    const path = dir + '.tmp-' + pid + '-' + suffix;
    mkdirSync(path, { mode: 0o700 });
    if (mark) writeFileSync(join(path, '.uadm-stage'), basename(path), { mode: 0o600 });
    return path;
  }
  const stale = stage(123456789, 'Abc123', true);
  const active = stage(process.pid, 'Def456', true);
  const unmarked = stage(123456789, 'Ghi789', false);
  const linked = dir + '.tmp-123456789-Jkl012';
  symlinkSync(home, linked, 'dir');
  await setup({ env }, undefined, source);
  assert.ok(existsSync(stale));
  await run();
  assert.equal(existsSync(stale), false);
  for (const path of [active, unmarked, linked, home]) assert.ok(existsSync(path));
  assert.equal(existsSync(join(dir, '.uadm-stage')), false);
});

test('A3: offline npm fails promptly with a connection message, not an integrity diagnosis', async t => {
  const { run } = sandbox(t);
  let args;
  await assert.rejects(run(async (_, argv) => {
    args = argv;
    throw Object.assign(new Error('private detail'), { code: 'ENOTFOUND' });
  }), error => error.code === 'not-set-up' && /연결/.test(error.message) && !/무결성|private/.test(error.message));
  assert.ok(args.includes('--fetch-retries=0'));
  assert.ok(args.some(arg => arg.startsWith('--fetch-timeout=') && Number(arg.split('=')[1]) <= 15000));
});

test('Fix2: a silent npm failure is diagnosed by a short registry check using the same settings', async t => {
  const { run } = sandbox(t);
  const calls = [];
  await assert.rejects(run(async (command, argv, options) => {
    calls.push({ command, argv, options });
    return { code: 1 };
  }), error => error.code === 'not-set-up' && /연결/.test(error.message));
  assert.deepEqual(calls.map(call => call.argv[0]), ['ci', 'ping']);
  const [install, check] = calls;
  assert.equal(check.command, 'npm');
  assert.equal(check.options.cwd, install.options.cwd);
  assert.deepEqual(check.options.env, install.options.env);
  assert.ok(check.argv.includes('--fetch-retries=0'));
  assert.ok(check.argv.includes('--fetch-timeout=3000'));
  for (const arg of install.argv.filter(a => /^--(registry|userconfig|globalconfig)=/.test(a))) {
    assert.ok(check.argv.includes(arg));
  }
});

test('Fix2: a reachable registry is not blamed for a silent installation error', async t => {
  const { run } = sandbox(t);
  const calls = [];
  await assert.rejects(run(async (_, argv) => {
    calls.push(argv[0]);
    return { code: argv[0] === 'ci' ? 1 : 0 };
  }), error => error.code === 'not-set-up' && !/연결|무결성/.test(error.message));
  assert.deepEqual(calls, ['ci', 'ping']);
});

// A nested dependency must be present at its locked location even when Node
// could fall back to a package of the same name in a parent directory.
function repairFixture(t) {
  const box = sandbox(t);
  const lock = testLock();
  const extra = { ...lock.packages['node_modules/docx'], version: '1.2.3' };
  const parent = 'node_modules/uadm-parent';
  const child = parent + '/node_modules/uadm-child';
  for (const name of [parent, child]) lock.packages[name] = extra;
  writeFileSync(box.lock, JSON.stringify(lock));
  const { env, source } = box;
  const { dir } = runtimeStatus(env, source);

  function dependency(root, path, version = extra.version) {
    const base = join(root, path);
    mkdirSync(base, { recursive: true, mode: 0o700 });
    writeFileSync(join(base, 'package.json'), JSON.stringify({ name: basename(base), version, main: 'index.js' }));
    writeFileSync(join(base, 'index.js'), 'module.exports = {};');
  }
  function prepare(root, { missing = false, version, code } = {}) {
    dependency(root, parent);
    dependency(root, 'node_modules/uadm-child');
    if (!missing) dependency(root, child, version);
    for (const name of Object.keys(versions)) {
      const path = join(root, 'node_modules', name);
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      if (name === 'kordoc' && code !== undefined) {
        mkdirSync(join(path, 'dist'), { recursive: true });
        const pkg = { name, version: versions[name], type: 'module', main: 'dist/index.js' };
        writeFileSync(join(path, 'package.json'), JSON.stringify(pkg));
        writeFileSync(join(path, 'dist/index.js'), code);
      } else {
        symlinkSync(join(process.env.UADM_RUNTIME_DIR, 'node_modules', name), path, 'dir');
      }
    }
  }
  return { ...box, dir, child: join(dir, child), prepare, status: () => runtimeStatus(env, source) };
}

test('Fix8: missing nested dependency is named with a single repair command, without writes', async t => {
  const { dir, env, source, prepare, status, runner, calls } = repairFixture(t);
  prepare(dir, { missing: true });
  const before = readdirSync(dir);
  const lines = [];
  const answer = await setup({ env, onLine: line => lines.push(line) }, runner, source);
  assert.equal(answer.status, 'consent-needed');
  assert.equal(status().ready, false);
  assert.match(status().missing.join(), /uadm-child/);
  assert.deepEqual(answer.missing, status().missing);
  assert.match(answer.message, /uadm-child/);
  assert.match(answer.message, /node .*ultra-ai-doc-maker\.mjs.* setup --yes/);
  assert.equal(lines.filter(line => line.includes('setup --yes')).length, 1);
  assert.equal(calls.length, 0);
  assert.deepEqual(readdirSync(dir), before);
});

test('Fix8: a wrong transitive version cannot be hidden by a previous successful check', t => {
  const { dir, child, prepare, status } = repairFixture(t);
  prepare(dir);
  assert.ok(status().ready);
  const path = join(child, 'package.json');
  const correct = readFileSync(path, 'utf8');
  writeFileSync(path, correct.replace('1.2.3', '1.2.4'));
  assert.match(status().missing.join(), /uadm-child/);
  writeFileSync(path, correct);
  assert.ok(status().ready);
  unlinkSync(path);
  assert.equal(status().ready, false);
});

for (const [kind, code] of [['empty file', ''], ['empty exports', 'export const unused = true;'],
  ['load error', "throw new Error('private diagnostic');"]]) {
  test('Fix8: ' + kind + ' in a pinned entry is not ready', t => {
    const { dir, prepare, status } = repairFixture(t);
    prepare(dir, { code });
    assert.deepEqual(status().missing, ['kordoc']);
  });
}

test('Fix8: a partial installation is repaired only after the replacement loads', async t => {
  const { dir, prepare, run, status } = repairFixture(t);
  prepare(dir, { missing: true });
  const sentinel = join(dir, 'old');
  writeFileSync(sentinel, 'old');
  await assert.rejects(run(async (_, __, { cwd }) => {
    prepare(cwd, { missing: true });
    return { code: 0 };
  }), error => error.code === 'not-set-up' && /uadm-child/.test(error.message));
  assert.equal(readFileSync(sentinel, 'utf8'), 'old');
  await assert.rejects(run(async (_, __, { cwd }) => {
    prepare(cwd, { code: 'export default null;' });
    return { code: 0 };
  }), error => error.code === 'not-set-up' && /kordoc/.test(error.message));
  assert.equal(readFileSync(sentinel, 'utf8'), 'old');
  const result = await run(async (_, __, { cwd }) => {
    prepare(cwd);
    assert.equal(readFileSync(sentinel, 'utf8'), 'old');
    return { code: 0 };
  });
  assert.equal(result.status, 'installed');
  assert.equal(result.dir, dir);
  assert.ok(status().ready);
  assert.equal(existsSync(sentinel), false);
  assert.equal(readFileSync(join(result.backup, 'old'), 'utf8'), 'old');
});

test('Fix8: concurrent completion keeps the already working installation', async t => {
  const { dir, prepare, run, status } = repairFixture(t);
  const result = await run(async (_, __, { cwd }) => {
    prepare(cwd);
    prepare(dir);
    writeFileSync(join(dir, 'other-install'), 'ok');
    return { code: 0 };
  });
  assert.equal(result.status, 'ready');
  assert.ok(status().ready);
  assert.equal(readFileSync(join(dir, 'other-install'), 'utf8'), 'ok');
});

function interceptProbe(t, fn) {
  const spy = t.mock.method(childProcess, 'spawnSync', fn);
  syncBuiltinESMExports();
  t.after(() => {
    spy.mock.restore();
    syncBuiltinESMExports();
  });
  return spy;
}

test('Fix8: child check has a timeout, limited environment and a lock and folder cache key', t => {
  const { dir, child, lock, prepare, status } = repairFixture(t);
  prepare(dir);
  const invoke = childProcess.spawnSync;
  const spy = interceptProbe(t, (bin, argv, options) => {
    assert.equal(bin, process.execPath);
    assert.deepEqual(options.env, { UADM_RUNTIME_DIR: dir, KORDOC_OFFLINE: '1' });
    assert.equal(options.timeout, 120_000);
    assert.equal(options.killSignal, 'SIGKILL');
    return invoke(bin, argv, options);
  });
  assert.ok(status().ready);
  assert.ok(status().ready);
  assert.equal(spy.mock.callCount(), 1);
  writeFileSync(join(child, 'index.js'), 'module.exports = { changed: true };');
  assert.ok(status().ready);
  assert.equal(spy.mock.callCount(), 2);
  writeFileSync(lock, readFileSync(lock, 'utf8') + '\n');
  const changed = runtimeStatus({ UADM_RUNTIME_DIR: dir }, dirname(lock));
  assert.ok(changed.ready);
  assert.equal(spy.mock.callCount(), 3);
});

test('Fix8: a timed out probe never grants or caches a pass', t => {
  const { dir, prepare, status } = repairFixture(t);
  prepare(dir);
  const spy = interceptProbe(t, () => ({ status: null, signal: 'SIGKILL', error: { code: 'ETIMEDOUT' } }));
  for (let i = 0; i < 2; i++) assert.deepEqual(status(), { dir, ready: false, missing: [], slow: true });
  assert.equal(spy.mock.callCount(), 2);
});

test('Fix9: five top-level packages alone give a short repair message and the full JSON list', async t => {
  const { home } = sandbox(t);
  const dir = join(home, 'partial');
  for (const name of Object.keys(versions)) {
    const target = join(dir, 'node_modules', name);
    mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
    symlinkSync(join(process.env.UADM_RUNTIME_DIR, 'node_modules', name), target, 'dir');
  }
  const env = { UADM_RUNTIME_DIR: dir };
  const status = runtimeStatus(env);
  assert.equal(status.ready, false);
  assert.ok(status.missing.includes('zod'));
  assert.ok(status.missing.includes('body-parser/node_modules/content-type'));
  assert.ok(!status.missing.includes('@emnapi/runtime'));
  const lines = [];
  const result = await setup({ env, onLine: line => lines.push(line) }, () => assert.fail());
  assert.equal(result.status, 'consent-needed');
  const { missing, message } = JSON.parse(JSON.stringify(result));
  assert.deepEqual(missing, status.missing);
  assert.equal(missing.length, 124);
  assert.ok(missing.includes('zod'));
  assert.ok(message.includes(missing.slice(0, 5).join(', ') + ' 외 119개'));
  assert.ok(!message.includes(missing[5]));
  assert.doesNotMatch(lines.join('\n'), /\bzod\b/);
  assert.equal(lines.join('\n'), message);
  assert.equal((message.match(/setup --yes/g) ?? []).length, 1);
});

test('Fix9: first install describes the plan and command without a damage message', async t => {
  const { home, env, runner, calls } = sandbox(t);
  const dir = join(home, 'first');
  env.UADM_RUNTIME_DIR = dir;
  for (const state of ['absent', 'empty', 'empty modules']) {
    if (state === 'empty') mkdirSync(dir, { mode: 0o700 });
    if (state === 'empty modules') mkdirSync(join(dir, 'node_modules'));
    const lines = [];
    const result = await setup({ env, onLine: line => lines.push(line) }, runner);
    assert.equal(result.status, 'consent-needed');
    const { message, missing } = JSON.parse(JSON.stringify(result));
    assert.equal(missing.length, 129);
    assert.ok(missing.includes('zod'));
    assert.equal(message, lines.join('\n'));
    assert.match(message, /npm.*140 MB/);
    assert.ok(message.includes(result.dir));
    for (const pkg of result.packages) assert.ok(message.includes(pkg));
    assert.doesNotMatch(message, /복구|누락|확인할 패키지|외 \d+개|zod/);
    assert.equal((message.match(/setup --yes/g) ?? []).length, 1);
    assert.equal(runtimeMessage(missing, result.dir), message);
  }
  assert.equal(calls.length, 0);
});

test('Fix9: only missing entries beyond the fifth are counted in a repair message', () => {
  const names = ['one', 'two', 'three', 'four', 'five', 'six'];
  for (const count of [1, 5, 6]) {
    const message = runtimeMessage(names.slice(0, count));
    assert.ok(message.includes(names.slice(0, Math.min(count, 5)).join(', ')));
    assert.match(message, /복구/);
    if (count === 6) assert.match(message, /five 외 1개/);
    else assert.doesNotMatch(message, /외 \d+개/);
    assert.doesNotMatch(message, /six/);
  }
});

test('Fix8: a staged receipt survives publication but cannot conceal a damaged file', async t => {
  const { child, prepare, run, status } = repairFixture(t);
  await run(async (_, __, { cwd }) => {
    prepare(cwd);
    return { code: 0 };
  });
  // The installation was checked at its temporary path, not the final path.
  const spy = interceptProbe(t, () => assert.fail('unexpected second load'));
  assert.ok(status().ready);
  assert.equal(spy.mock.callCount(), 0);
  writeFileSync(join(child, 'index.js'), '');
  assert.match(status().missing.join(), /uadm-child/);
});

test('Fix8: a failed final rename restores the previous runtime', async t => {
  const { dir, prepare, run } = repairFixture(t);
  prepare(dir, { missing: true });
  const sentinel = join(dir, 'original');
  writeFileSync(sentinel, 'old');
  const rename = fsPromises.rename;
  let saved = false;
  const spy = t.mock.method(fsPromises, 'rename', async (from, to) => {
    if (from === dir) saved = true;
    if (saved && from.includes('.tmp-') && to === dir) {
      throw Object.assign(new Error(), { code: 'EPERM' });
    }
    return rename(from, to);
  });
  syncBuiltinESMExports();
  t.after(() => {
    spy.mock.restore();
    syncBuiltinESMExports();
  });
  await assert.rejects(run(async (_, __, { cwd }) => {
    prepare(cwd);
    return { code: 0 };
  }), { code: 'denied' });
  assert.equal(saved, true);
  assert.equal(readFileSync(sentinel, 'utf8'), 'old');
});

test('Fix8: an uncommitted stage cannot be used as a runtime, even with all packages', t => {
  const { dir, prepare, status } = repairFixture(t);
  prepare(dir);
  assert.ok(status().ready);
  writeFileSync(join(dir, '.uadm-stage'), basename(dir));
  assert.equal(status().ready, false);
});

test('Fix8: a process exiting successfully before completing the probe is not a pass', t => {
  const { dir, prepare, status } = repairFixture(t);
  prepare(dir, { code: 'process.exit(0);' });
  assert.deepEqual(status().missing, ['kordoc']);
});

function previous(dir, sign = 'receipt') {
  const path = dir + '.previous-' + randomUUID();
  mkdirSync(path, { mode: 0o700 });
  if (sign === 'receipt') writeFileSync(join(path, '.uadm-verified'), 'b'.repeat(64), { mode: 0o600 });
  if (sign === 'stage') writeFileSync(join(path, '.uadm-stage'), basename(dir) + '.tmp-123-Abc123', { mode: 0o600 });
  return path;
}

function interceptFile(t, name, action) {
  const spy = t.mock.method(fsPromises, name, action);
  syncBuiltinESMExports();
  t.after(() => {
    spy.mock.restore();
    syncBuiltinESMExports();
  });
}

test('Fix10: only a successful publication releases replaced and older marked installs', async t => {
  const { dir, child, env, source, prepare, run, status } = repairFixture(t);
  const complete = async (_, __, { cwd }) => {
    prepare(cwd);
    return { code: 0 };
  };
  await run(complete);
  const older = previous(dir);
  const otherLock = previous(join(dirname(dir), '0123456789ab'), 'stage');
  const receipt = join(dir, '.uadm-verified');
  unlinkSync(join(child, 'index.js'));
  const preserved = () => {
    for (const path of [older, otherLock, receipt]) assert.ok(existsSync(path), path);
  };
  assert.equal((await setup({ env }, undefined, source)).status, 'consent-needed');
  preserved();
  await assert.rejects(run(async () => ({ code: 0 })), { code: 'not-set-up' });
  preserved();
  const result = await run(async (...args) => {
    await complete(...args);
    preserved();
    return { code: 0 };
  });
  assert.equal(result.status, 'installed');
  assert.ok(status().ready);
  assert.equal(result.backup, undefined);
  assert.deepEqual(readdirSync(dirname(dir)), [basename(dir)]);
  for (let i = 0; i < 2; i++) {
    unlinkSync(join(child, 'index.js'));
    assert.equal((await run(complete)).status, 'installed');
    assert.deepEqual(readdirSync(dirname(dir)), [basename(dir)]);
  }
});

test('Fix10: an unmarked replacement stays with its path, size and deletion advice', async t => {
  const { env, source, runner } = sandbox(t);
  const { dir } = runtimeStatus(env, source);
  await privateFolder(dir);
  const older = previous(dir, 'none');
  const file = join(older, 'large');
  writeFileSync(file, '');
  truncateSync(file, 135_400_000);
  mkdirSync(join(dir, 'user'));
  writeFileSync(join(dir, 'user', 'first'), 'one');
  writeFileSync(join(dir, 'second'), 'two!');
  const lines = [];
  const result = await setup({ env, consent: true, onLine: line => lines.push(line) }, runner, source);
  assert.equal(result.status, 'installed');
  assert.equal(readFileSync(join(result.backup, 'user', 'first'), 'utf8'), 'one');
  const note = lines.find(line => line.includes(result.backup));
  assert.match(note, /7바이트/);
  assert.match(note, /삭제/);
  const retained = result.backups.find(item => item.dir === older);
  assert.equal(retained.bytes, 135_400_000);
  assert.match(retained.message, /135\.4 MB.*삭제/);
  assert.ok(lines.includes(retained.message));
});

test('Fix10: links, false receipts, unrelated names and foreign folders survive cleanup', async t => {
  const { env, home, run, source } = sandbox(t);
  const { dir } = await run();
  const eligible = previous(dir);
  const link = dir + '.previous-' + randomUUID();
  const outside = join(home, 'link-target');
  mkdirSync(outside, { mode: 0o700 });
  const marker = join(outside, '.uadm-verified');
  writeFileSync(marker, 'c'.repeat(64), { mode: 0o600 });
  symlinkSync(outside, link, 'dir');
  const fake = previous(dir, 'none');
  symlinkSync(marker, join(fake, '.uadm-verified'), 'file');
  const invalid = previous(dir, 'none');
  writeFileSync(join(invalid, '.uadm-verified'), 'unrelated');
  const foreign = previous(dir);
  const unrelated = previous(join(dirname(dir), 'other'));
  const plain = previous(dir, 'none');
  writeFileSync(join(plain, 'kept'), '123456789');
  symlinkSync(outside, join(plain, 'shortcut'), 'dir');
  const original = fsPromises.lstat;
  interceptFile(t, 'lstat', async (path, ...args) => {
    const stat = await original(path, ...args);
    if (path === foreign) stat.uid++;
    return stat;
  });
  const lines = [];
  const result = await setup({ env, consent: true, onLine: line => lines.push(line) }, undefined, source);
  assert.equal(result.status, 'ready');
  assert.equal(existsSync(eligible), false);
  assert.ok(lstatSync(link).isSymbolicLink());
  assert.ok(lstatSync(join(fake, '.uadm-verified')).isSymbolicLink());
  for (const path of [foreign, marker, invalid, unrelated, plain]) assert.ok(existsSync(path), path);
  assert.match(lines.find(line => line.includes(plain)), /9바이트.*삭제/);
});

test('Fix10: even a valid receipt cannot authorize removal outside the data directory', async t => {
  const { env, home, runner, source } = sandbox(t);
  env.UADM_RUNTIME_DIR = join(home, 'UltraAIDocMaker-extra', 'runtime');
  await privateFolder(env.UADM_RUNTIME_DIR);
  writeFileSync(join(env.UADM_RUNTIME_DIR, '.uadm-verified'), 'b'.repeat(64), { mode: 0o600 });
  await privateFolder(dataFolder(env));
  const lines = [];
  const result = await setup({ env, consent: true, onLine: line => lines.push(line) }, runner, source);
  assert.ok(existsSync(join(result.backup, '.uadm-verified')));
  assert.match(lines.find(line => line.includes(result.backup)), /64바이트.*삭제/);
});

test('Fix10: removal failure is nonfatal and a later consented setup retries', async t => {
  const { env, source, runner, run } = sandbox(t);
  const { dir } = await run();
  unlinkSync(join(dir, 'node_modules'));
  const remove = fsPromises.rm;
  let attempted = false;
  interceptFile(t, 'rm', async (path, options) => {
    if (!attempted && path.startsWith(dir + '.previous-')) {
      assert.ok(runtimeStatus(env, source).ready);
      attempted = true;
      throw Object.assign(new Error('private diagnostic'), { code: 'EACCES' });
    }
    return remove(path, options);
  });
  const lines = [];
  const result = await setup({ env, consent: true, onLine: line => lines.push(line) }, runner, source);
  assert.equal(result.status, 'installed');
  assert.ok(attempted);
  assert.ok(existsSync(result.backup));
  assert.match(lines.find(line => line.includes(result.backup)), /바이트.*삭제/);
  assert.doesNotMatch(lines.join(' '), /private diagnostic/);
  assert.equal((await setup({ env }, undefined, source)).status, 'ready');
  assert.ok(existsSync(result.backup));
  assert.equal((await run()).status, 'ready');
  assert.equal(existsSync(result.backup), false);
});

test('SEC-16: protect unknown top-level entries in signed backups on repair and retry', async t => {
  const { env, source, runner, run } = sandbox(t);
  const { dir } = await run();
  const old = previous(dir, 'stage');
  mkdirSync(join(old, '자료'));
  writeFileSync(join(old, '자료', '문서.hwpx'), 'old');
  const hidden = previous(dir);
  writeFileSync(join(hidden, '.notes'), 'hidden');
  const clean = previous(dir);
  writeFileSync(join(dir, '가온시.hwpx'), 'current');
  unlinkSync(join(dir, 'node_modules'));
  const lines = [];
  const install = () => setup({ env, consent: true, onLine: line => lines.push(line) }, runner, source);
  const result = await install();
  assert.equal(result.status, 'installed');
  assert.equal(existsSync(clean), false);
  assert.ok(result.backup);
  const kept = [result.backup, old, hidden];
  for (const path of kept) {
    const message = lines.find(line => line.includes(path));
    assert.match(message, /설치.*외|설치.*아닌/);
    assert.match(message, /보관.*바이트.*삭제/);
  }
  assert.equal((await install()).status, 'ready');
  assert.equal(readFileSync(join(old, '자료', '문서.hwpx'), 'utf8'), 'old');
  assert.equal(readFileSync(join(hidden, '.notes'), 'utf8'), 'hidden');
  assert.equal(readFileSync(join(result.backup, '가온시.hwpx'), 'utf8'), 'current');
});

test('SEC-16: a new file arriving after the top-level listing survives cleanup', async t => {
  const { env, source, run } = sandbox(t);
  const { dir } = await run();
  const backup = previous(dir);
  const late = join(backup, '해든군.hwpx');
  const remove = fsPromises.rm;
  interceptFile(t, 'rm', async (path, options) => {
    if (path.startsWith(backup)) writeFileSync(late, 'keep');
    return remove(path, options);
  });
  const result = await setup({ env, consent: true }, undefined, source);
  assert.equal(result.status, 'ready');
  assert.equal(readFileSync(late, 'utf8'), 'keep');
  assert.match(result.backups.find(item => item.dir === backup).message, /설치 항목 외/);
});
