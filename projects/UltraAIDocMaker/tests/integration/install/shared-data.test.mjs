import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { chmod, link, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { main } from '../../../skills/ultra-ai-doc-maker/lib/server/cli.mjs';
import { placeText } from '../../../skills/ultra-ai-doc-maker/lib/server/doctor.mjs';
import { openStore } from '../../../skills/ultra-ai-doc-maker/lib/server/store.mjs';
import { proveLogo } from '../../../skills/ultra-ai-doc-maker/lib/logo/proof.mjs';
import { privateOnly, sharedWarning } from '../../../skills/ultra-ai-doc-maker/lib/setup/folder.mjs';
import {
  cli, clock, documentBytes, envFor, fakeServer, io, ndjson, setup, temp, transport, until,
} from '../../server/helpers.mjs';
import { city, lines, mark } from '../../server/logo-fixture.mjs';

const posix = { skip: process.platform === 'win32' };
const form = id => ndjson({ t: 'doc', type: 'form', form: id, institution: city, title: '입력 시험' }, { t: 'end' });
const register = ['logo', 'register', 'mark.png', '--institution', city, '--agree'];
const analyse = ['forms', 'analyse', 'own.hwpx', '--out', 'map.json'];
const upload = { 'content-type': 'application/octet-stream', 'x-uadm-name': 'own.hwpx' };
const picture = { ...upload, 'x-uadm-name': 'mark.png', 'x-uadm-institution': encodeURIComponent(city), 'x-uadm-agree': 'use,not-seal' };

async function connected(t) {
  const dir = await temp(t);
  const env = { ...envFor(dir), UADM_DATA_SHARED: '1' };
  const data = env.UADM_DATA_DIR;
  for (const area of ['', '.forms', '.maps', '.logos']) {
    const path = join(data, area);
    await mkdir(path);
    await chmod(path, 0o777);
  }
  return { dir, env, data };
}

// Forms and maps are private even then. Nothing of them reaches the connected folder.
async function apart(env, data, area) {
  assert.deepEqual(await readdir(join(data, area)), []);
  const folder = join(env.UADM_STATE_DIR, 'work', area);
  assert.equal((await stat(folder)).mode & 0o777, 0o700);
  assert.ok((await readdir(folder)).length);
  return folder;
}

// Simulate a mount that also reports the new files as world-writable.
async function expose(data, area) {
  const folder = join(data, area);
  const names = await readdir(folder);
  assert.ok(names.length);
  for (const name of names) await chmod(join(folder, name), 0o777);
  assert.equal((await stat(folder)).mode & 0o777, 0o777);
}

async function saved(data, id, logo) {
  const matches = (await readdir(data)).filter(name => name.endsWith('-' + id));
  assert.equal(matches.length, 1);
  const folder = join(data, matches[0]);
  assert.deepEqual((await readdir(folder)).sort(), ['checks.json', 'document.docx', 'document.hwpx', 'model.ndjson']);
  const checks = JSON.parse(await readFile(join(folder, 'checks.json')));
  const model = JSON.parse((await readFile(join(folder, 'model.ndjson'), 'utf8')).split('\n')[0]);
  assert.equal(model.type, logo ? 'letter' : 'form');
  const hwpx = await readFile(join(folder, 'document.hwpx'));
  const docx = await readFile(join(folder, 'document.docx'));
  assert.ok(hwpx.length && docx.length);
  if (logo) {
    assert.equal(checks.logo.used, true);
    assert.deepEqual(proveLogo(hwpx, docx, logo), { equal: true, differences: [] });
  }
  assert.equal((await stat(data)).mode & 0o777, 0o777);
}

test('CLI uses the shared folder for marks and saved versions, a private one for own forms and maps', posix, async t => {
  const { dir, env, data } = await connected(t);
  const run = async (args, input, request) => {
    const result = await cli(dir, args, input, { env, ...(request && { request }) });
    assert.equal(result.code, 0, result.message);
    return result.data;
  };
  await writeFile(join(dir, 'mark.png'), mark());
  const logo = await run(register);
  await expose(data, '.logos');
  assert.equal((await run(['logo', 'show'])).logos[0].sha256, logo.sha256);
  assert.equal((await run(['logo', 'show', '--institution', city])).logos[0].sha256, logo.sha256);
  await writeFile(join(dir, 'own.hwpx'), await documentBytes());
  const { form: id, sha256 } = (await run(analyse)).untrusted.map;
  await apart(env, data, '.forms');
  assert.equal((await run(['forms', 'confirm', 'map.json', '--form', id])).sha256, sha256);
  const maps = await apart(env, data, '.maps');
  assert.equal((await run(['forms', 'show', id])).untrusted.sha256, sha256);
  const pair = await run(['build', '-', '--out', data], form(id));
  assert.ok(pair.hwpx && pair.docx);

  let handler;
  const context = { ...io(dir), env, clock: clock(), createServer: fakeServer(null, fn => { handler = fn; }) };
  const serving = main(['serve', '--engine', 'host', '--json'], context);
  await until(() => context.stdout.text.length > 0);
  assert.equal(JSON.parse(context.stdout.text).event, 'ready');
  const request = transport(handler);
  try {
    const pushed = await run(['push', '-', '--final'], lines(), request);
    await saved(data, pushed.id, logo);
    assert.equal((await stat(env.UADM_STATE_DIR)).mode & 0o777, 0o700);
  } finally {
    await run(['stop'], '', request);
    assert.equal(await serving, 0);
  }
  // A private data folder of the same place knows nothing of this form.
  for (const area of ['', '.forms', '.maps', '.logos']) await chmod(join(data, area), 0o700);
  assert.equal((await cli(dir, ['forms', 'show', id], '', { env: envFor(dir) })).data.error.code, 'form-unknown');
  await link(join(maps, id + '.json'), join(dir, 'second.json'));
  assert.equal((await cli(dir, ['forms', 'show', id], '', { env })).data.error.code, 'form-unavailable');
});

test('HTTP uploads and reads a mark, an own form and its confirmed map, then saves both documents, the form apart from the shared folder', posix, async t => {
  const { env, data } = await connected(t);
  const store = await openStore({ env });
  const app = await setup(t, { env, store });
  const user = await app.session();
  const registered = await app.post('/api/logos', mark(), { ...user, ...picture });
  assert.equal(registered.status, 200);
  const logo = registered.data();
  await expose(data, '.logos');
  const found = await app.get('/api/logos?institution=' + encodeURIComponent(city), user);
  assert.equal(found.data().logo.sha256, logo.sha256);
  const bytes = await documentBytes();
  const own = await app.post('/api/forms/own', bytes, { ...user, ...upload });
  assert.equal(own.status, 200);
  const { id, sha256 } = own.data();
  const path = '/api/forms/' + id;
  const forms = await apart(env, data, '.forms');
  const original = await app.get(path + '/original.hwpx', user);
  assert.equal(original.status, 200);
  assert.deepEqual(original.bytes(), Buffer.from(bytes));
  assert.equal((await app.post(path + '/confirm', JSON.stringify({ sha256 }), user)).status, 204);
  await apart(env, data, '.maps');
  for (const [input, expected] of [[form(id), null], [lines(), logo]]) {
    const document = await app.start();
    const result = await app.post('/api/docs/' + document + '/lines?final=1', input);
    assert.equal(result.status, 200);
    await store.flush();
    await saved(data, document, expected);
  }
  await link(join(forms, id + '.hwpx'), join(env.UADM_STATE_DIR, 'second.hwpx'));
  assert.equal((await app.get(path + '/original.hwpx', user)).status, 404);
});

test('HTTP and CLI recheck the HWP source, converted HWPX and checksum of the private work folder', posix, async t => {
  const { dir, data, env } = await connected(t);
  const app = await setup(t, { env });
  const user = await app.session();
  const bytes = await readFile(new URL('../../../skills/ultra-ai-doc-maker/data/files/F0620.hwp', import.meta.url));
  const own = await app.post('/api/forms/own', bytes, { ...user, ...upload, 'x-uadm-name': 'own.hwp' });
  assert.equal(own.status, 200);
  const { id, sha256 } = own.data();
  const forms = await apart(env, data, '.forms');
  const converted = await readFile(join(forms, id + '.hwpx'));
  const original = await app.get('/api/forms/' + id + '/original.hwpx', user);
  assert.equal(original.status, 200);
  assert.deepEqual(original.bytes(), converted);
  await writeFile(join(dir, 'own.hwp'), bytes);
  const repeated = await cli(dir, ['forms', 'analyse', 'own.hwp'], '', { env });
  assert.equal(repeated.data.untrusted.map.form, id);
  const catalogue = ['forms', 'analyse', 'F0620'];
  assert.equal((await cli(dir, catalogue, '', { env })).code, 0);
  await apart(env, data, '.forms');
  const checksum = join(forms, sha256 + '.hwpx.sha256');
  assert.equal((await readFile(checksum, 'utf8')).length, 64);
  assert.equal((await cli(dir, catalogue, '', { env })).code, 0);
  await writeFile(checksum, 'changed');
  assert.equal((await cli(dir, catalogue, '', { env })).data.error.code, 'form-unavailable');
});

test('CLI and HTTP refuse a loose data directory without opt-in and refuse shared server state even with it', posix, async t => {
  const { dir, data, env } = await connected(t);
  const privateEnv = envFor(dir);
  const bytes = await documentBytes();
  await writeFile(join(dir, 'mark.png'), mark());
  await writeFile(join(dir, 'own.hwpx'), bytes);
  const expected = { code: 'denied', message: sharedWarning };
  for (const args of [register, analyse]) {
    const result = await cli(dir, args, '', { env: privateEnv });
    assert.deepEqual(result.data.error, expected);
  }
  const local = await cli(dir, ['serve'], '', { env: privateEnv });
  assert.equal(local.data.error.code, 'denied');
  assert.ok(local.message.includes(sharedWarning) && local.message.includes(data));
  const app = await setup(t, { env: privateEnv });
  const user = await app.session();
  for (const [path, body, headers] of [['/api/logos', mark(), picture], ['/api/forms/own', bytes, upload]]) {
    const result = await app.post(path, body, { ...user, ...headers });
    assert.deepEqual(result.data().error, expected);
  }
  const state = join(data, 'state');
  const denied = await cli(dir, ['serve'], '', { env: { ...env, UADM_STATE_DIR: state } });
  assert.deepEqual(denied.data.error, { code: 'denied', message: privateOnly });
  assert.deepEqual((await readdir(data)).sort(), ['.forms', '.logos', '.maps']);
});

test('doctor CLI reports place in text and JSON, only --network asks for a TLS handshake', async t => {
  const dir = await temp(t);
  let calls = 0;
  let closed = 0;
  function tlsConnect() {
    calls++;
    const socket = Object.assign(new EventEmitter(), { authorized: true, destroy() { closed++; } });
    queueMicrotask(() => socket.emit('secureConnect'));
    return socket;
  }
  const guide = await cli(dir, ['doctor', '--help']);
  assert.match(guide.data.help, /\[--network\]/);
  assert.match(guide.data.help, /TLS/);
  const options = { tlsConnect, interfaces: () => ({}) };
  const passive = await cli(dir, ['doctor'], '', options);
  assert.equal(passive.code, 0);
  assert.equal(passive.data.place.network, 'no');
  const context = { ...io(dir), ...options };
  assert.equal(await main(['doctor'], context), 0);
  assert.ok(context.stderr.text.endsWith(placeText(passive.data.place) + '\n'));
  assert.equal(calls, 0);
  const active = await cli(dir, ['doctor', '--network'], '', options);
  assert.equal(active.data.place.network, 'yes');
  assert.deepEqual([calls, closed], [1, 1]);
  assert.equal((await cli(dir, ['setup', '--network'])).data.error.code, 'usage');
});
