import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pinFolder, readBounded } from '../../skills/ultra-ai-doc-maker/lib/setup/folder.mjs';
import { loadLogo, removeLogo, saveLogo } from '../../skills/ultra-ai-doc-maker/lib/logo/store.mjs';
import { openStore } from '../../skills/ultra-ai-doc-maker/lib/server/store.mjs';
import { parseModel } from '../../skills/ultra-ai-doc-maker/lib/core/parse.mjs';
import { png } from '../logo/draw.mjs';

const posix = { skip: process.platform === 'win32' };
const code = expected => error => error.code === expected && /[가-힣]/.test(error.message);

function box(t) {
  const root = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'uadm-bounded-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

async function handles(file) {
  const handle = await fsp.open(file);
  await handle.close();
  return Object.getPrototypeOf(handle);
}

test('R18-01 a file is read whole, within its limit, or not at all', async t => {
  const root = box(t);
  const file = join(root, 'record');
  assert.equal(await readBounded(file, { limit: 5 }), null);
  for (const text of ['', '12345']) {
    fs.writeFileSync(file, text, { mode: 0o600 });
    assert.equal((await readBounded(file, { limit: 5 })).toString(), text);
  }
  await assert.rejects(readBounded(file, { limit: 4 }), code('too-large'));
  await assert.rejects(readBounded(root, { limit: 5 }), code('bad-file'));
});

test('R18-01 a file that grows while it is read never passes the limit', async t => {
  const file = join(box(t), 'record');
  fs.writeFileSync(file, 'a'.repeat(100), { mode: 0o600 });
  const proto = await handles(file);
  const original = proto.read;
  let grow = 1;
  let most = 0;
  t.mock.method(proto, 'read', async function (...args) {
    if (grow-- > 0) fs.appendFileSync(file, 'b'.repeat(50));
    const result = await original.apply(this, args);
    most = Math.max(most, result.bytesRead);
    return result;
  });
  // Once: read again. Beyond the limit: refused. Without end: refused after a fixed number of times.
  assert.equal((await readBounded(file, { limit: 200 })).length, 150);
  grow = 1;
  await assert.rejects(readBounded(file, { limit: 160 }), code('too-large'));
  assert.ok(most <= 161, String(most));
  // It changes for a while: longer than a fixed number of tries would last.
  fs.writeFileSync(file, 'a'.repeat(100));
  grow = 40;
  assert.equal((await readBounded(file, { limit: 1_000_000 })).length, 2100);
  // It never stops: an end after about two seconds, with the true reason.
  fs.writeFileSync(file, 'a'.repeat(100));
  grow = Infinity;
  const start = performance.now();
  await assert.rejects(readBounded(file, { limit: 100_000_000 }), error => error.code === 'denied' && /계속 바뀌어/.test(error.message));
  const took = performance.now() - start;
  assert.ok(took >= 1900 && took < 20_000, String(took));
});

test('R18-01 a refusal comes from the first look, without another try', posix, async t => {
  const root = box(t);
  const file = join(root, 'record');
  fs.writeFileSync(file, 'text', { mode: 0o600 });
  const proto = await handles(file);
  const original = proto.stat;
  let looks = 0;
  t.mock.method(proto, 'stat', function (...args) {
    looks++;
    return original.apply(this, args);
  });
  fs.linkSync(file, join(root, 'second'));
  const cases = [['bad-file', { limit: 5 }, () => fs.unlinkSync(join(root, 'second'))],
    ['too-large', { limit: 3 }, () => fs.chmodSync(file, 0o644)], ['denied', { limit: 5 }, () => {}]];
  for (const [expected, options, next] of cases) {
    looks = 0;
    await assert.rejects(readBounded(file, options), code(expected));
    assert.equal(looks, 1, expected);
    next();
  }
});

test('R18-01 a changed or replaced file is read again, never mixed', async t => {
  const root = box(t);
  const file = join(root, 'record');
  const proto = await handles(import.meta.filename ?? new URL(import.meta.url));
  const original = proto.read;
  const changes = {
    rewritten: () => fs.writeFileSync(file, 'new'),
    replaced: () => {
      fs.writeFileSync(file + '.next', 'new', { mode: 0o600 });
      fs.renameSync(file + '.next', file);
    },
  };
  for (const [label, change] of Object.entries(changes)) {
    fs.writeFileSync(file, 'old', { mode: 0o600 });
    let first = true;
    const reading = t.mock.method(proto, 'read', async function (...args) {
      const result = await original.apply(this, args);
      if (first) change();
      first = false;
      return result;
    });
    assert.equal((await readBounded(file, { limit: 5 })).toString(), 'new', label);
    reading.mock.restore();
  }
});

test('R18-01 links, second links, pipes, open modes and foreign owners', posix, async t => {
  const root = box(t);
  const file = join(root, 'record');
  fs.writeFileSync(file, 'text', { mode: 0o600 });
  fs.symlinkSync(file, join(root, 'link'));
  await assert.rejects(readBounded(join(root, 'link'), { limit: 5 }), code('bad-file'));
  execFileSync('mkfifo', [join(root, 'pipe')]);
  await assert.rejects(readBounded(join(root, 'pipe'), { limit: 5 }), code('bad-file'));
  fs.chmodSync(file, 0o644);
  await assert.rejects(readBounded(file, { limit: 5 }), code('denied'));
  assert.equal((await readBounded(file, { limit: 5, trusted: true })).toString(), 'text');
  fs.chmodSync(file, 0o600);
  const uid = process.getuid();
  const owner = t.mock.method(process, 'getuid', () => uid + 1);
  await assert.rejects(readBounded(file, { limit: 5 }), code('denied'));
  owner.mock.restore();
  fs.linkSync(file, join(root, 'second'));
  for (const trusted of [false, true]) await assert.rejects(readBounded(file, { limit: 5, trusted }), code('bad-file'));
});

test('N3 a folder that was exchanged is noticed', posix, t => {
  const root = box(t);
  const folder = join(root, 'a', 'marks');
  const other = join(root, 'other');
  fs.mkdirSync(folder, { recursive: true });
  fs.mkdirSync(join(other, 'marks'), { recursive: true });
  const swaps = {
    'another folder': [folder, () => fs.mkdirSync(folder)],
    'a link': [folder, () => fs.symlinkSync(join(other, 'marks'), folder)],
    'a link above': [join(root, 'a'), () => fs.symlinkSync(other, join(root, 'a'))],
    gone: [folder, () => {}],
  };
  for (const [label, [path, put]] of Object.entries(swaps)) {
    const unchanged = pinFolder(folder, true);
    unchanged();
    fs.renameSync(path, join(root, 'kept'));
    put();
    assert.throws(unchanged, code('denied'), label);
    // Exchanged before the first look: a path from privateFolder never leads through a link.
    if (label.startsWith('a link')) assert.throws(() => pinFolder(folder, true), code('denied'), label);
    fs.rmSync(path, { recursive: true, force: true });
    fs.renameSync(join(root, 'kept'), path);
  }
});

/** Run a task again and again and exchange the connected folder for a link after its first, second, ... look. */
async function sweep(t, { data, victim, prepare, task, check }) {
  const original = fs.lstatSync;
  for (let at = 0; ; at++) {
    await prepare();
    let looks = 0;
    let swapped = false;
    const access = t.mock.method(fs, 'lstatSync', (...args) => {
      const result = original(...args);
      if (String(args[0]).startsWith(data) && looks++ === at) {
        fs.renameSync(data, data + '.kept');
        fs.symlinkSync(victim, data);
        swapped = true;
      }
      return result;
    });
    syncBuiltinESMExports();
    try {
      await task().catch(() => {});
    } finally {
      access.mock.restore();
      syncBuiltinESMExports();
    }
    check(at);
    if (!swapped) return at;
    fs.unlinkSync(data);
    fs.renameSync(data + '.kept', data);
  }
}

function tree(folder) {
  return fs.readdirSync(folder, { recursive: true }).sort().map(name => {
    const path = join(folder, name);
    return fs.statSync(path).isFile() ? name + ':' + fs.readFileSync(path, 'base64').length : name;
  });
}

test('N3 no exchange of the connected folder lets a mark be written or removed elsewhere', posix, async t => {
  const root = box(t);
  const data = join(root, 'connected');
  const victim = join(root, 'victim');
  const env = { UADM_DATA_DIR: data, UADM_DATA_SHARED: '1', UADM_STATE_DIR: join(root, 'state') };
  const mark = { institution: '가온시', bytes: png(), name: 'a.png', agreed: ['use', 'not-seal'] };
  await saveLogo(mark, { ...env, UADM_DATA_DIR: victim });
  const before = tree(victim);
  const look = at => assert.deepEqual(tree(victim), before, 'after look ' + at);
  const prepare = async () => { await saveLogo(mark, env); };
  const smaller = { ...mark, bytes: png({ width: 100, height: 100 }) };
  assert.ok(await sweep(t, { data, victim, prepare, task: () => removeLogo('가온시', env), check: look }) > 5);
  assert.ok(await sweep(t, { data, victim, prepare, task: () => saveLogo(smaller, env), check: look }) > 5);
  assert.equal((await loadLogo('가온시', env)).width, 100);
});

test('N3 an exchange while the record is written: refused, nothing removed through the new folder', posix, async t => {
  const root = box(t);
  const data = join(root, 'connected');
  const env = { UADM_DATA_DIR: data, UADM_DATA_SHARED: '1', UADM_STATE_DIR: join(root, 'state') };
  const mark = { institution: '가온시', bytes: png(), name: 'a.png', agreed: ['use', 'not-seal'] };
  await saveLogo(mark, env);
  const logos = join(data, '.logos');
  const victim = join(root, 'victim');
  fs.mkdirSync(victim);
  const original = fsp.writeFile;
  let temp;
  const writing = t.mock.method(fsp, 'writeFile', async (file, ...args) => {
    await original(file, ...args);
    temp = file.slice(logos.length + 1);
    fs.renameSync(logos, logos + '.kept');
    fs.symlinkSync(victim, logos);
    fs.writeFileSync(join(victim, temp), 'foreign');
  });
  syncBuiltinESMExports();
  try {
    await assert.rejects(saveLogo(mark, env), code('denied'));
  } finally {
    writing.mock.restore();
    syncBuiltinESMExports();
  }
  assert.deepEqual(fs.readdirSync(victim), [temp]);
});

test('N3 saved documents: an exchange is refused, names that are all taken end the search', posix, async t => {
  const root = box(t);
  const data = join(root, 'connected');
  const victim = join(root, 'victim');
  const env = { UADM_DATA_DIR: data, UADM_DATA_SHARED: '1', UADM_STATE_DIR: join(root, 'state') };
  fs.mkdirSync(victim);
  const result = { final: true, reasons: [], findings: [], fixes: [], human: [], questions: [],
    logo: { used: false, institution: '가온시', reason: 'none' }, hwpx: new Uint8Array(3), docx: new Uint8Array(3) };
  const { model } = parseModel([
    { t: 'doc', type: 'report', title: '점검 결과', institution: { name: '가온시', id: null, kind: 'local' } },
    { t: 'para', id: 'b1', text: '점검을 마쳤습니다.' }, { t: 'end' },
  ].map(line => JSON.stringify(line)).join('\n'));
  const version = { rev: 1, result, model, edited: [], kept: [], rejected: [] };
  let store;
  const prepare = async () => { store = await openStore({ dir: data, env }); };
  const looks = await sweep(t, { data, victim, prepare, task: () => store.save('abcdefgh', version, () => true),
    check: at => assert.deepEqual(tree(victim), [], 'after look ' + at) });
  assert.ok(looks > 5);
  // The last run was left alone, so the way that is guarded does save.
  const saved = fs.readdirSync(data).filter(name => name.endsWith('-abcdefgh'));
  assert.ok(saved.length);
  assert.equal(fs.readdirSync(join(data, saved.at(-1))).length, 4);

  const now = Date.now();
  store = await openStore({ dir: data, env, now: () => now });
  const original = fs.lstatSync;
  let asked = 0;
  const access = t.mock.method(fs, 'lstatSync', (path, ...args) =>
    /-abcdefgh$/.test(String(path)) ? (asked++, original(data)) : original(path, ...args));
  syncBuiltinESMExports();
  try {
    await assert.rejects(store.save('abcdefgh', version, () => true), { code: 'file-exists' });
  } finally {
    access.mock.restore();
    syncBuiltinESMExports();
  }
  assert.ok(asked <= 1002, String(asked));
});
