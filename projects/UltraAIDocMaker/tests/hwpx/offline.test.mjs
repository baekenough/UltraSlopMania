import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import dns from 'node:dns';
import { syncBuiltinESMExports } from 'node:module';
import { composeHwpx } from '../../skills/ultra-ai-doc-maker/lib/hwpx/compose.mjs';
import { checkHwpx } from '../../skills/ultra-ai-doc-maker/lib/hwpx/validate.mjs';
import { readHwpxContent } from '../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs';
import { lint } from '../../skills/ultra-ai-doc-maker/lib/adapters/kordoc.mjs';
import { model } from './model.mjs';

test('A4: cold load, composition, validation, reading and linting use no network', async t => {
  const calls = [];
  function deny() {
    calls.push('network');
    throw new Error('network unavailable');
  }
  for (const [object, names] of [
    [net, ['connect', 'createConnection']],
    [net.Socket.prototype, ['connect']],
    [dns, ['lookup', 'resolve', 'resolve4', 'resolve6']],
    [dns.promises, ['lookup', 'resolve', 'resolve4', 'resolve6']],
    [globalThis, ['fetch']],
  ]) {
    for (const name of names) t.mock.method(object, name, deny);
  }
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  const { bytes } = await composeHwpx(model());
  assert.equal(process.env.KORDOC_OFFLINE, '1');
  assert.equal((await checkHwpx(bytes)).ok, true);
  assert.deepEqual((await readHwpxContent(bytes)).unread, []);
  const errors = await lint('점검일 2027-02-01');
  assert.ok(errors.some(e => e.rule === 'DATE_HYPHEN'));
  assert.deepEqual(Object.keys(errors[0]), ['rule', 'line', 'match', 'message', 'suggest']);
  assert.deepEqual(calls, []);
});
