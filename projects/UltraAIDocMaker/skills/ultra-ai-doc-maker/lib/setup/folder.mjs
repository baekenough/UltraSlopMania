import { lstatSync, mkdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, parse, resolve, sep } from 'node:path';
import { DocError } from '../core/types.mjs';

/** @param {NodeJS.ProcessEnv} [env] @returns {string} */
export function dataFolder(env = process.env) {
  const home = env.HOME || env.USERPROFILE || homedir();
  return resolve(env.UADM_DATA_DIR || join(home, 'UltraAIDocMaker'));
}

export function checkPrivate(stat) {
  const unsafe = process.platform !== 'win32' &&
    (stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0);
  if (stat.isSymbolicLink() || !stat.isDirectory() || unsafe) {
    throw new DocError('denied', '본인만 사용하는 폴더를 지정하십시오. 링크는 사용할 수 없습니다.');
  }
}

function denied() {
  return new DocError('denied', '개인 폴더를 열 수 없습니다. 폴더와 접근 권한을 확인하십시오.');
}

function component(path, create) {
  const existing = lstatSync(path, { throwIfNoEntry: false });
  if (existing || !create) return existing;
  try {
    mkdirSync(path, { mode: 0o700 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  return lstatSync(path);
}

// macOS supplies these aliases even in os.tmpdir(). Accept only the fixed
// root-owned redirects as ancestors, never an arbitrary link to a safe target.
function systemAlias(path, stat) {
  if (process.platform !== 'darwin' || stat.uid !== 0 || !['/var', '/tmp', '/etc'].includes(path)) {
    throw denied();
  }
  const actual = realpathSync(path);
  if (actual !== '/private' + path) throw denied();
  return actual;
}

// Synchronous so runtimeStatus can check the same path without creating it.
// Traverse before mkdir, one component at a time, including on the first run.
function walk(path, create) {
  const absolute = resolve(path);
  let current = parse(absolute).root;
  const parts = absolute.slice(current.length).split(sep).filter(Boolean);
  for (const [i, part] of parts.entries()) {
    const next = join(current, part);
    const stat = component(next, create);
    if (!stat) return join(current, ...parts.slice(i));
    if (stat.isSymbolicLink() && i < parts.length - 1) current = systemAlias(next, stat);
    else if (!stat.isDirectory() || stat.isSymbolicLink()) throw denied();
    else current = next;
  }
  return current;
}

/** @param {string} path @returns {string} Checked path, possibly not installed yet. */
export function runtimePath(path) {
  try {
    return walk(path, false);
  } catch {
    throw denied();
  }
}

/** @param {string} path @param {{create?:boolean}} [options] @returns {Promise<string>} */
export async function privateFolder(path, { create = true } = {}) {
  try {
    const absolute = walk(path, create);
    const stat = lstatSync(absolute);
    checkPrivate(stat);
    const actual = realpathSync(absolute);
    const target = lstatSync(actual);
    checkPrivate(target);
    if (target.dev !== stat.dev || target.ino !== stat.ino || walk(absolute, false) !== absolute) throw denied();
    return actual;
  } catch (error) {
    if (error instanceof DocError) throw error;
    throw denied();
  }
}
