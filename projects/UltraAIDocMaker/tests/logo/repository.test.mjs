import assert from 'node:assert/strict';
import { closeSync, openSync, readSync, readdirSync } from 'node:fs';
import test from 'node:test';

const root = new URL('../../', import.meta.url);
// The mark of this skill itself. Everything else is drawn by a test while it runs.
const own = ['skills/ultra-ai-doc-maker/ui/logo.svg'];

function isPicture(file) {
  if (/\.(?:png|jpe?g|gif|webp|bmp|ico|tiff?|svgz?|ai|eps|avif|heic)$/i.test(file)) return true;
  const head = Buffer.alloc(12);
  const handle = openSync(new URL(file, root));
  readSync(handle, head, 0, 12, 0);
  closeSync(handle);
  const text = head.toString('latin1');
  return ['\x89PNG', '\xff\xd8\xff', 'GIF8', '%!PS'].some(start => text.startsWith(start)) || text.slice(8) === 'WEBP';
}

function files(folder) {
  return readdirSync(new URL(folder, root), { withFileTypes: true }).flatMap(entry => {
    if (entry.name === 'node_modules') return [];
    const path = folder + entry.name;
    return entry.isDirectory() ? files(path + '/') : [path];
  });
}

test('L8 no picture of an institution is in the skill or the tests', () => {
  const all = [...files('skills/'), ...files('tests/')];
  assert.ok(all.length > 100);
  assert.deepEqual(all.filter(file => !own.includes(file) && isPicture(file)), []);
});
