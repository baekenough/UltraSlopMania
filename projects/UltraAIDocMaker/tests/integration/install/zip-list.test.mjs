import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { projectRoot, tree } from './helpers.mjs';

test('the list for the ZIP holds exactly the files of the skill', t => {
  const listed = fs.readFileSync(join(projectRoot, 'zip-files.txt'), 'utf8').split('\n').filter(Boolean);
  const present = Object.entries(tree(join(projectRoot, 'skills/ultra-ai-doc-maker')))
    .filter(([name, value]) => value !== 'dir' && !/(?:^|\/)\.DS_Store$/.test(name)).map(([name]) => name.normalize('NFC'));
  assert.deepEqual(listed, present.sort(), 'renew with node tests/integration/install/zip-files.mjs --write');
  const git = spawnSync('git', ['rev-parse', '--is-inside-work-tree'], { cwd: projectRoot, encoding: 'utf8' });
  if (git.status !== 0) return t.diagnostic('no repository here, compared with the folder only');
  const script = spawnSync(process.execPath, [join(projectRoot, 'tests/integration/install/zip-files.mjs')], { encoding: 'utf8' });
  assert.equal(script.status, 0, script.stderr);
});
