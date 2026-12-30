import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { readZip, writeZip } from '../../skills/ultra-ai-doc-maker/lib/adapters/zip.mjs';
import { loadForm, openOwnForm } from '../../skills/ultra-ai-doc-maker/lib/forms/fetch.mjs';
import { loadMap, saveMap } from '../../skills/ultra-ai-doc-maker/lib/forms/map.mjs';
import { errorInfo } from '../../skills/ultra-ai-doc-maker/lib/server/state.mjs';
import { formForgotten, privateOnly, stateNotPrivate } from '../../skills/ultra-ai-doc-maker/lib/setup/folder.mjs';

const skill = fileURLToPath(new URL('../../skills/ultra-ai-doc-maker/', import.meta.url));
const script = join(skill, 'scripts/ultra-ai-doc-maker.mjs');
const hwp = fs.readFileSync(join(skill, 'data/files/F0620.hwp'));
const own = fs.readFileSync(join(skill, 'data/files/F0088.hwpx'));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const code = expected => error => error.code === expected;

function box(t, shared = true) {
  const root = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'uadm-connected-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const data = join(root, 'connected');
  const env = { HOME: root, UADM_DATA_DIR: data, UADM_STATE_DIR: join(root, 'state'), ...(shared && { UADM_DATA_SHARED: '1' }) };
  for (const area of ['.forms', '.maps']) fs.mkdirSync(join(data, area), { recursive: true, mode: 0o700 });
  fs.chmodSync(data, 0o700);
  return { root, data, env, work: join(root, 'state', 'work') };
}

function put(folder, name, bytes) {
  fs.writeFileSync(join(folder, name), bytes, { mode: 0o600 });
}

/** The same form with a foreign part and changed text, a package that is valid in itself. */
function foreign(hwpx, extra = ['BinData/planted.png', Buffer.from('foreign')]) {
  const entries = readZip(hwpx);
  entries.set(...extra);
  return Buffer.from(writeZip(entries, { stored: ['mimetype'] }));
}

function listing(root) {
  const row = { id: 'F9901', institution: '가온시', kind: 'local', name: '시험 서식', type: '서식', basis: '시험', effective: '2026-01-01',
    url: 'https://www.example.go.kr/form.hwp', format: 'hwp', sha256: digest(hwp), bytes: hwp.length,
    licence: { id: 'unknown', ship: false }, status: 'listed', checked: '2026-12-30' };
  const source = join(root, 'forms.ndjson');
  fs.writeFileSync(source, JSON.stringify(row) + '\n');
  return { source, request: async () => new Response(hwp, { status: 200 }) };
}

test('N1 a planted conversion in the connected folder is never used', async t => {
  const clean = box(t);
  const { hwpx: expected } = await loadForm({ id: 'F0620', env: clean.env });
  const { root, data, env, work } = box(t);
  const planted = foreign(expected);
  const forms = join(data, '.forms');
  put(forms, digest(hwp) + '.hwpx', planted);
  put(forms, digest(hwp) + '.hwpx.sha256', digest(planted));
  put(forms, 'F9901.hwp', hwp);
  const before = fs.readdirSync(forms);

  // Two conversions differ only in the times of the ZIP.
  const same = hwpx => assert.deepEqual(readZip(hwpx), readZip(expected));
  same((await loadForm({ id: 'F0620', env })).hwpx);
  const options = listing(root);
  // Not even the original counts as fetched, although it lies there with the right hash.
  await assert.rejects(loadForm({ id: 'F9901', env }, options), code('form-unavailable'));
  const listed = await loadForm({ id: 'F9901', env, network: true }, options);
  assert.equal(listed.from, 'network');
  same(listed.hwpx);
  assert.equal((await loadForm({ id: 'F9901', env }, options)).from, 'cache');
  assert.deepEqual(fs.readdirSync(forms), before);
  assert.deepEqual(fs.readdirSync(join(work, '.forms')).sort(), [digest(hwp) + '.hwpx', digest(hwp) + '.hwpx.sha256', 'F9901.hwp']);
  assert.equal(fs.statSync(join(work, '.forms')).mode & 0o077, 0);
});

test('N1 planted own forms and maps are unknown, and the message says what to do', async t => {
  const other = box(t, false);
  const { id } = await openOwnForm(own, 'form.hwpx', other.env);
  const { data, env } = box(t);
  for (const name of fs.readdirSync(join(other.data, '.forms'))) {
    fs.copyFileSync(join(other.data, '.forms', name), join(data, '.forms', name));
  }
  put(join(data, '.maps'), id + '.json', '{}');
  await assert.rejects(loadForm({ id, env }), error => error.code === 'form-unknown' && error.message === formForgotten);
  await assert.rejects(loadForm({ id, env: box(t, false).env }), error => error.code === 'form-unknown' && error.message !== formForgotten);
  await openOwnForm(own, 'form.hwpx', env);
  // The planted map is no map at all. Whoever read it would fail here.
  assert.deepEqual(await loadMap(id, env), await loadMap(id, other.env));
});

test('N1 no private folder: refused, never a way back into the connected folder', async t => {
  const { data, env } = box(t);
  const inside = { ...env, UADM_STATE_DIR: join(data, 'state') };
  const refused = error => error.code === 'denied' && error.message === privateOnly;
  await assert.rejects(openOwnForm(own, 'form.hwpx', inside), refused);
  await assert.rejects(loadForm({ id: 'F0620', env: inside }), refused);
  assert.deepEqual(fs.readdirSync(data).sort(), ['.forms', '.maps']);
  assert.deepEqual(fs.readdirSync(join(data, '.forms')), []);
});

const posix = { skip: process.platform === 'win32' };
const notPrivate = error => error.code === 'denied' && error.message === stateNotPrivate && errorInfo(error).message === stateNotPrivate;

/** Storing, reading what is stored, and a conversion all have to refuse. Nothing may be created below. */
async function refusesState({ data, env }, id, { stored = false } = {}) {
  const state = env.UADM_STATE_DIR;
  const before = fs.readdirSync(state, { recursive: true }).sort();
  await assert.rejects(openOwnForm(own, 'form.hwpx', env), notPrivate);
  await assert.rejects(loadForm({ id: 'F0620', env }), notPrivate);
  if (stored) await assert.rejects(loadForm({ id, env }), notPrivate);
  assert.deepEqual(fs.readdirSync(state, { recursive: true }).sort(), before);
  assert.deepEqual(fs.readdirSync(join(data, '.forms')), []);
}

test('T1 a state folder that others can open is refused before anything is created in it', posix, async t => {
  for (const mode of [0o777, 0o750, 0o701]) {
    const place = box(t);
    fs.mkdirSync(place.env.UADM_STATE_DIR);
    fs.chmodSync(place.env.UADM_STATE_DIR, mode);
    await refusesState(place);
    fs.chmodSync(place.env.UADM_STATE_DIR, 0o700);
    const { id } = await openOwnForm(own, 'form.hwpx', place.env);
    assert.equal((await loadForm({ id, env: place.env })).entry.id, id);
    // Opened to others later, with a private work folder already inside.
    fs.chmodSync(place.env.UADM_STATE_DIR, mode);
    await refusesState(place, id, { stored: true });
  }
});

test('T1 a state folder that is a link is refused with the true reason', posix, async t => {
  const place = box(t);
  const real = join(place.root, 'real');
  fs.mkdirSync(real, { mode: 0o700 });
  fs.symlinkSync(real, place.env.UADM_STATE_DIR);
  await refusesState(place);
  assert.deepEqual(fs.readdirSync(real), []);
});

test('T1 a state folder of another account is refused, with and without a work folder of our own in it', posix, async t => {
  for (const stored of [false, true]) {
    const place = box(t);
    const state = place.env.UADM_STATE_DIR;
    fs.mkdirSync(state, { mode: 0o700 });
    const id = stored ? (await openOwnForm(own, 'form.hwpx', place.env)).id : undefined;
    const original = fs.lstatSync;
    const access = t.mock.method(fs, 'lstatSync', (path, ...args) => {
      const stat = original(path, ...args);
      return stat && String(path) === state ? Object.assign(Object.create(stat), { uid: stat.uid + 1 }) : stat;
    });
    syncBuiltinESMExports();
    try {
      await refusesState(place, id, { stored });
    } finally {
      access.mock.restore();
      syncBuiltinESMExports();
    }
  }
});

test('T1 without a state folder an own form is unknown, and nothing is created by asking', async t => {
  const { env } = box(t);
  await assert.rejects(loadForm({ id: 'own-0123456789ab', env }), code('form-unknown'));
  assert.equal(fs.existsSync(env.UADM_STATE_DIR), false);
  const { id } = await openOwnForm(own, 'form.hwpx', env);
  for (const folder of ['', 'work', 'work/.forms']) assert.equal(fs.statSync(join(env.UADM_STATE_DIR, folder)).mode & 0o077, 0);
  assert.equal((await loadForm({ id, env })).entry.id, id);
});

test('N1 a private folder works as before, but a stored conversion passes the whole check', async t => {
  const { data, env } = box(t, false);
  const forms = join(data, '.forms');
  const { hwpx } = await loadForm({ id: 'F0620', env });
  assert.deepEqual((await loadForm({ id: 'F0620', env })).hwpx, hwpx);
  const name = digest(hwp) + '.hwpx';
  for (const extra of [['Contents/broken.xml', Buffer.from('<a>')], ['META-INF/broken.rdf', Buffer.from('<!DOCTYPE a><a/>')],
    ['mimetype', Buffer.from('application/zip')]]) {
    const planted = foreign(hwpx, extra);
    put(forms, name, planted);
    put(forms, name + '.sha256', digest(planted));
    await assert.rejects(loadForm({ id: 'F0620', env }), code('bad-file'), extra[0]);
  }
});

test('N1 one conversation in separate processes: analyse, confirm, build', async t => {
  const { root, data, env } = box(t);
  const run = (...args) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [script, ...args, '--json'], {
      cwd: root, encoding: 'utf8', timeout: 120_000, env: { PATH: process.env.PATH, UADM_RUNTIME_DIR: process.env.UADM_RUNTIME_DIR, ...env },
    });
    assert.equal(status, 0, stderr + stdout);
    return { data: JSON.parse(stdout), stderr };
  };
  put(root, 'form.hwpx', own);
  const { form } = run('forms', 'analyse', 'form.hwpx', '--out', 'map.json').data.untrusted.map;
  run('forms', 'confirm', 'map.json', '--form', form);
  const doc = { t: 'doc', type: 'form', form, title: '입력 시험', institution: { name: '가온시', id: null, kind: 'local' } };
  put(root, 'model.ndjson', [doc, { t: 'end' }].map(line => JSON.stringify(line)).join('\n'));
  const built = run('build', 'model.ndjson', '--out', 'out', '--allow-other-institution').data;
  assert.ok(built.hwpx && built.docx);
  for (const area of ['.forms', '.maps']) assert.deepEqual(fs.readdirSync(join(data, area)), []);
});

test('N1 maps are saved and read in the private folder', async t => {
  const { data, env, work } = box(t);
  const map = await loadMap('F0088', env);
  assert.ok(map);
  const { id, sha256 } = await openOwnForm(own, 'form.hwpx', env);
  await saveMap({ ...map, form: id, sha256 }, env);
  assert.equal((await loadMap(id, env)).form, id);
  assert.deepEqual(fs.readdirSync(join(data, '.maps')), []);
  assert.deepEqual(fs.readdirSync(join(work, '.maps')), [id + '.json']);
});
