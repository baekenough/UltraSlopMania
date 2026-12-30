import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { doctorPlace, placeText, runDoctor } from '../../../skills/ultra-ai-doc-maker/lib/server/doctor.mjs';
import { fakeServer, fakeLoopback } from '../../server/helpers.mjs';
import { makeTempRoot } from './helpers.mjs';

const interfaces = () => ({ one: [{ internal: false }] });

test('doctor cannot infer cloud from a sandbox, a remote flag, a named folder or a network interface', async () => {
  const env = { CLAUDE_CODE_REMOTE: '1', CODEX_SANDBOX: 'set', UADM_DATA_DIR: '/connected' };
  const options = { env, platform: 'linux', interfaces };
  const info = await doctorPlace(options, env.UADM_DATA_DIR, true);
  assert.deepEqual(info, { runs: 'unknown', basis: 'unknown', dataLasts: 'unknown', page: 'unknown', network: 'unknown' });
  assert.ok(placeText(info).includes('알 수 없음'));
  for (const platform of ['darwin', 'win32']) {
    const local = { ...options, platform };
    assert.deepEqual(await doctorPlace(local, '/connected', true),
      { runs: 'computer', basis: 'platform', dataLasts: 'yes', page: 'yes', network: 'unknown' });
    assert.equal((await doctorPlace(local, '/connected', false)).page, 'no');
  }
  env.TMPDIR = '/storage/temp';
  assert.equal((await doctorPlace(options, '/storage/temp/child', false)).dataLasts, 'no');
  assert.equal((await doctorPlace(options, '/storage/temp2', false)).dataLasts, 'unknown');
  for (const fake of [() => ({}), () => ({ one: [{ internal: true }] })]) {
    assert.equal((await doctorPlace({ ...options, interfaces: fake })).network, 'no');
  }
  const unknown = await doctorPlace({ ...options, interfaces() { throw new Error('unavailable'); } });
  assert.equal(unknown.network, 'unknown');
  env.CODEX_SANDBOX_NETWORK_DISABLED = '1';
  assert.equal((await doctorPlace(options)).network, 'no');
});

test('doctor needs explicit consent for a single TLS handshake and sends no request', async () => {
  for (const event of ['secureConnect', 'error', 'close', 'unauthorized', 'throw']) {
    let calls = 0;
    let closed = 0;
    const options = { env: {}, interfaces, tlsConnect(settings) {
      calls++;
      assert.deepEqual(settings, { host: 'registry.npmjs.org', port: 443, servername: 'registry.npmjs.org',
        rejectUnauthorized: true, autoSelectFamily: false });
      if (event === 'throw') throw new Error('unavailable');
      const socket = Object.assign(new EventEmitter(), {
        authorized: event !== 'unauthorized', destroy() { closed++; }, write() { assert.fail('sent bytes'); },
      });
      queueMicrotask(() => socket.emit(event === 'unauthorized' ? 'secureConnect' : event));
      return socket;
    } };
    assert.equal((await doctorPlace(options)).network, 'unknown');
    assert.equal(calls, 0);
    const place = await doctorPlace({ ...options, network: true });
    assert.equal(place.network, event === 'secureConnect' ? 'yes' : 'no');
    assert.deepEqual([calls, closed], [1, event === 'throw' ? 0 : 1]);
  }
});

test('doctor keeps ok with unknowns, honors failed loopback and never prints a private path', async t => {
  const home = makeTempRoot();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const env = { HOME: home, TMPDIR: home, UADM_RUNTIME_DIR: process.env.UADM_RUNTIME_DIR };
  const options = { env, interfaces, platform: 'linux', createServer: fakeServer(), loopbackRequest: fakeLoopback };
  const good = await runDoctor(options);
  assert.equal(good.ok, true);
  assert.deepEqual(good.place, { runs: 'unknown', basis: 'unknown', dataLasts: 'no', page: 'unknown', network: 'unknown' });
  env.UADM_RUNTIME_DIR = join(home, 'absent');
  const bad = await runDoctor({ ...options, createServer: fakeServer('EPERM') });
  assert.equal(bad.ok, false);
  assert.equal(bad.place.page, 'no');
  assert.ok(!JSON.stringify(bad).includes(home));
  assert.ok(bad.checks.some(check => check.code === 'not-set-up' && check.message.includes('setup --yes')));
});
