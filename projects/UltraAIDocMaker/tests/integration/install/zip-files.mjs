// Files of the skill that belong into the ZIP: tracked by git, or new and not ignored.
// Compare with the checked-in list, or renew it with --write after a file was added or removed.
import { spawnSync } from 'node:child_process';
import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const project = fileURLToPath(new URL('../../../', import.meta.url));
const skill = join(project, 'skills/ultra-ai-doc-maker');
const file = join(project, 'zip-files.txt');

const git = spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: skill, encoding: 'utf8' });
if (git.status !== 0) throw new Error(git.stderr || 'git failed');
const names = [...new Set(git.stdout.split('\0').filter(Boolean).map(name => name.normalize('NFC')))]
  .filter(name => lstatSync(join(skill, name), { throwIfNoEntry: false })?.isFile()).sort();
const text = names.join('\n') + '\n';

if (process.argv.includes('--write')) {
  const old = new Set(lstatSync(file, { throwIfNoEntry: false }) ? readFileSync(file, 'utf8').split('\n') : []);
  writeFileSync(file, text);
  // New files are shown, because the list decides what others receive.
  for (const name of names) if (!old.delete(name)) console.log('+ ' + name);
  for (const name of old) if (name) console.log('- ' + name);
  console.log(names.length + ' files');
} else if (readFileSync(file, 'utf8') !== text) {
  console.error('zip-files.txt is out of date. Run: node tests/integration/install/zip-files.mjs --write');
  process.exitCode = 1;
}
