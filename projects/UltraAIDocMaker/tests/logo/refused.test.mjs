import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { parseModel } from '../../skills/ultra-ai-doc-maker/lib/core/parse.mjs';
import { saveLogo } from '../../skills/ultra-ai-doc-maker/lib/logo/store.mjs';
import { makeDocument } from '../../skills/ultra-ai-doc-maker/lib/make.mjs';
import { sharedWarning } from '../../skills/ultra-ai-doc-maker/lib/setup/folder.mjs';
import { lines } from '../server/logo-fixture.mjs';
import { png } from './draw.mjs';

const { model } = parseModel(lines());

test('R18-03, N5 a mark that others can change: the document is made without it and names the true reason',
  { skip: process.platform === 'win32' }, async t => {
    const root = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'uadm-refused-')));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const data = join(root, 'data');
    const env = { UADM_DATA_DIR: data, UADM_STATE_DIR: join(root, 'state'), UADM_RUNTIME_DIR: process.env.UADM_RUNTIME_DIR };
    await saveLogo({ institution: '가온시', bytes: png(), name: 'a.png', agreed: ['use', 'not-seal'] }, env);
    const logos = join(data, '.logos');
    const record = join(logos, fs.readdirSync(logos)[0]);
    const plain = await makeDocument({ model, env, logo: false });
    assert.equal((await makeDocument({ model, env })).logo.used, true);
    for (const [path, open, closed] of [[record, 0o666, 0o600], [logos, 0o777, 0o700], [data, 0o777, 0o700]]) {
      fs.chmodSync(path, open);
      const result = await makeDocument({ model, env });
      assert.deepEqual(result.logo, { used: false, institution: '가온시', reason: 'denied' });
      assert.equal(result.final, plain.final);
      assert.deepEqual(result.content, plain.content);
      assert.ok(result.docx);
      const [finding, ...more] = result.findings.filter(item => item.rule === 'logo');
      assert.deepEqual([finding.severity, finding.message, more], ['warning', sharedWarning + ' 기관 로고 없이 만들었습니다.', []]);
      const shared = await makeDocument({ model, env: { ...env, UADM_DATA_SHARED: '1' } });
      assert.equal(shared.logo.used, true);
      fs.chmodSync(path, closed);
    }
  });
