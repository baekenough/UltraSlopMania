import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { DocError } from '../core/types.mjs';

export { drawnFont, replacement, replacements } from './names.mjs';
/** @typedef {import('./names.mjs').Replacement} Replacement */

let manifest;
async function known() {
  manifest ??= JSON.parse(await readFile(new URL('./files.json', import.meta.url), 'utf8'));
  return manifest;
}

/**
 * The unchanged font file that comes with the skill.
 * @param {string} file A `regular` or `bold` name of the table.
 * @returns {Promise<Uint8Array>}
 */
export async function fontBytes(file) {
  const files = await known();
  const expected = Object.hasOwn(files, file) ? files[file] : null;
  try {
    if (!expected) throw new Error();
    const bytes = await readFile(new URL('./files/' + file, import.meta.url));
    if (createHash('sha256').update(bytes).digest('hex') !== expected.sha256) throw new Error();
    return new Uint8Array(bytes);
  } catch {
    throw new DocError('not-set-up', '스킬에 들어 있는 글꼴 파일을 확인하십시오. ' + file);
  }
}
