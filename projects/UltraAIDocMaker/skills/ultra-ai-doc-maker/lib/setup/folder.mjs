import { constants, lstatSync, mkdirSync, realpathSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { setTimeout as pause } from 'node:timers/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { DocError } from '../core/types.mjs';

/** @param {NodeJS.ProcessEnv} [env] @returns {string} */
export function dataFolder(env = process.env) {
  if (env.UADM_DATA_DIR) return resolve(env.UADM_DATA_DIR);
  const home = env.HOME || env.USERPROFILE || homedir();
  return resolve(home, 'UltraAIDocMaker');
}

export const sharedWarning = '다른 사람이 이 폴더를 열어 내용을 읽고 바꿀 수 있습니다. 저장한 로고도 다른 그림으로 바꿀 수 있습니다. ' +
  '파일을 쓰는 순간 폴더를 바꿔치기하는 것까지 모두 막지는 못하므로 믿는 사람과만 공유하십시오. ' +
  '그래도 사용하려면 UADM_DATA_DIR과 함께 UADM_DATA_SHARED=1을 지정하십시오.';
export const sharedNotice = '공유 폴더를 열었습니다. 다른 사람이 내용을 읽고 바꿀 수 있으며, 저장한 로고도 다른 그림으로 바꿀 수 있습니다.';
export const privateOnly = '공유 폴더에는 패키지, 서버 상태, 서식을 저장할 수 없습니다. 별도의 개인 폴더를 지정하십시오.';
export const stateNotPrivate = '서식과 서버 상태를 두는 폴더가 본인 전용이 아닙니다. ' +
  'UADM_STATE_DIR에 링크가 아닌 본인 소유의 폴더(권한 700)를 지정하십시오.';
export const formsAgain = '연결한 폴더에는 서식을 저장하지 않습니다. 다음 대화에서는 서식 파일을 다시 주십시오.';
export const formForgotten = '저장된 서식이 없습니다. 연결한 폴더에는 서식을 저장하지 않으므로 서식 파일을 다시 주십시오.';

// Use the disk's spelling for existing ancestors (case, Korean file names).
// Never fold distinct names on a case-sensitive or byte-sensitive volume.
function canonical(path) {
  const absolute = runtimePath(path);
  let dir = absolute;
  while (!lstatSync(dir, { throwIfNoEntry: false }) && dirname(dir) !== dir) dir = dirname(dir);
  return join(realpathSync(dir), relative(dir, absolute));
}

function underData(path, env) {
  if (!path || !env.UADM_DATA_DIR) return false;
  const part = relative(canonical(env.UADM_DATA_DIR), canonical(path));
  return !isAbsolute(part) && part !== '..' && !part.startsWith('..' + sep);
}

export function sharedData(path, env = process.env) {
  return env.UADM_DATA_SHARED === '1' && underData(path, env);
}

export function requirePrivatePath(path, env = process.env) {
  if (sharedData(path, env)) throw new DocError('denied', privateOnly);
}

const stateOwner = process.getuid?.() ?? 'local';

export function stateFolder(env = process.env) {
  return resolve(env.UADM_STATE_DIR || join(tmpdir(), 'ultra-ai-doc-maker-' + stateOwner));
}

/** The user has connected a folder that others can open. It holds marks and finished documents only. */
export function connected(env = process.env) {
  return env.UADM_DATA_SHARED === '1' && Boolean(env.UADM_DATA_DIR);
}

/** Forms and maps of a session with a connected folder. The commands of one conversation find them here again. */
export function workFolder(env = process.env) {
  return join(stateFolder(env), 'work');
}

function checkAccess(stat, { path, env = process.env, strict = false, mode } = {}) {
  if (strict) requirePrivatePath(path, env);
  else if (sharedData(path, env)) return;
  const unsafe = process.platform !== 'win32' && (stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0);
  if (unsafe || (mode !== undefined && (stat.mode & 0o777) !== mode)) {
    if (!strict && underData(path, env)) throw new DocError('denied', sharedWarning);
    throw denied();
  }
}

export function checkPrivate(stat, options) {
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    throw new DocError('denied', '본인만 사용하는 폴더를 지정하십시오. 링크는 사용할 수 없습니다.');
  }
  checkAccess(stat, options);
}

function checkFile(stat, limit) {
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) throw irregular();
  if (!Number.isSafeInteger(limit) || stat.size > limit) {
    throw new DocError('too-large', '저장된 파일이 너무 큽니다.');
  }
}

// Call on fstat after opening with O_NOFOLLOW, never on a path alone.
export function checkOpenedFile(stat, { limit, ...options }) {
  checkFile(stat, limit);
  checkAccess(stat, { ...options, path: options.path && dirname(options.path) });
}

// A mark can be replaced while it is read. The old file then loses its link and changes its state.
// Reading again is limited by time, but a busy computer always gets a few tries.
const patience = 2000;
const fewest = 9;

async function readOnce(path, { limit, trusted, ...options }) {
  const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const before = await handle.stat({ bigint: true });
    if (before.nlink === 0n) return undefined;
    // All checks look at this one state, never at a later one.
    const stat = { nlink: Number(before.nlink), size: Number(before.size), uid: Number(before.uid), mode: Number(before.mode),
      isFile: () => before.isFile(), isSymbolicLink: () => before.isSymbolicLink() };
    checkFile(stat, limit);
    if (!trusted) checkAccess(stat, { ...options, path: dirname(path) });
    // One byte more than announced shows a file that has grown.
    const bytes = Buffer.alloc(stat.size + 1);
    let length = 0;
    while (length < bytes.length) {
      const { bytesRead } = await handle.read(bytes, length, bytes.length - length, length);
      if (!bytesRead) break;
      length += bytesRead;
    }
    const after = await handle.stat({ bigint: true });
    const same = ['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs'].every(key => before[key] === after[key]);
    return same && length === stat.size ? bytes.subarray(0, length) : undefined;
  } finally {
    await handle.close();
  }
}

/**
 * The one way to read a file of the data or state folder: never more than the
 * limit, never a mixture of two versions, never through a link.
 * @param {string} path
 * @param {{limit:number, env?:NodeJS.ProcessEnv, strict?:boolean, mode?:number, trusted?:boolean}} options
 *   trusted: a file of the skill or its packages, so owner and mode do not matter
 * @returns {Promise<Buffer|null>} null if there is no such file
 */
export async function readBounded(path, options) {
  try {
    const end = performance.now() + patience;
    for (let i = 0; i < fewest || performance.now() < end; i++) {
      const bytes = await readOnce(path, options);
      if (bytes) return bytes;
      // Uneven pauses, so that reader and writer do not keep in step.
      await pause(1 + i % 4);
    }
  } catch (error) {
    if (error instanceof DocError) throw error;
    if (error.code === 'ENOENT') return null;
    if (['ELOOP', 'EMLINK', 'EISDIR', 'ENOTDIR'].includes(error.code)) throw irregular();
    throw denied();
  }
  throw new DocError('denied', '파일이 계속 바뀌어 읽지 못했습니다. 잠시 뒤 다시 시도하십시오.');
}

/**
 * Remember a folder and compare it directly before a file is renamed or removed.
 * Node has no openat, renameat or unlinkat: between the comparison and the
 * change a very short gap remains, and sharedWarning says so.
 * @param {string} folder
 * @param {boolean} [real] The path came from privateFolder. If it leads through a link now, it was changed already.
 * @returns {() => void} throws 'denied' if the folder is another one now
 */
export function pinFolder(folder, real = false) {
  function look() {
    const stat = lstatSync(folder, { bigint: true, throwIfNoEntry: false });
    if (!stat?.isDirectory()) throw denied();
    const actual = realpathSync(folder);
    if (real && actual !== folder) throw denied();
    return [stat.dev, stat.ino, actual].join('/');
  }
  const first = look();
  return () => {
    let now;
    try {
      now = look();
    } catch {
      throw denied();
    }
    if (now !== first) throw denied();
  };
}

function irregular() {
  return new DocError('bad-file', '링크가 아닌 일반 파일을 지정하십시오.');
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

/**
 * The state folder may lie where everybody can create folders. Whoever owns it
 * could exchange all that lies below, so check it before anything inside.
 * @param {NodeJS.ProcessEnv} env @param {boolean} create
 */
export async function privateState(env, create) {
  try {
    return await privateFolder(stateFolder(env), { env, create, strict: true, mode: 0o700 });
  } catch (error) {
    throw error.message === privateOnly ? error : new DocError('denied', stateNotPrivate);
  }
}

/** @param {string} path @param {{create?:boolean,env?:NodeJS.ProcessEnv,strict?:boolean,mode?:number}} [options] */
export async function privateFolder(path, { create = true, env = process.env, strict = false, mode } = {}) {
  try {
    if (strict || resolve(path) === stateFolder(env)) requirePrivatePath(path, env);
    const absolute = walk(path, create);
    const stat = lstatSync(absolute);
    checkPrivate(stat, { path: absolute, env, strict, mode });
    const actual = realpathSync(absolute);
    const target = lstatSync(actual);
    checkPrivate(target, { path: actual, env, strict, mode });
    if (target.dev !== stat.dev || target.ino !== stat.ino || walk(absolute, false) !== absolute) throw denied();
    return actual;
  } catch (error) {
    if (error instanceof DocError) throw error;
    throw denied();
  }
}
