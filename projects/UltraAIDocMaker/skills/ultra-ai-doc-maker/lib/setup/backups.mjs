import { constants } from 'node:fs';
import { lstat, open, readdir, rm, rmdir } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { receipt, stageMarker } from './check.mjs';
import { checkPrivate, dataFolder, privateFolder, runtimePath } from './folder.mjs';

const previous = /^(.+)\.previous-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const setupFiles = new Set([
  receipt, stageMarker, 'package.json', 'package-lock.json', 'userconfig.npmrc', 'globalconfig.npmrc',
]);

function below(root, path) {
  if (!root) return false;
  const part = relative(root, path);
  return part !== '' && !isAbsolute(part) && part !== '..' && !part.startsWith('..' + sep);
}

function sameFile(a, b) {
  return a.dev === b.dev && a.ino === b.ino && a.uid === b.uid;
}

// A damaged runtime no longer matches its fingerprint. Verify the receipt's
// format and origin, not the contents of the damaged packages.
async function signed(path, base, owner) {
  for (const name of [receipt, stageMarker]) {
    const file = join(path, name);
    let info;
    try {
      info = await lstat(file);
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    if (!info.isFile() || info.uid !== owner || info.nlink !== 1 || info.size > 512) continue;
    const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      if (!sameFile(info, await handle.stat())) continue;
      const text = await handle.readFile('utf8');
      if (name === receipt && /^[a-f0-9]{64}$/.test(text)) return true;
      if (name === stageMarker && text.startsWith(base + '.tmp-') &&
          /^[1-9]\d{0,9}-[a-zA-Z0-9]{6}$/.test(text.slice(base.length + 5))) return true;
    } finally {
      await handle.close();
    }
  }
  return false;
}

async function removeOwned(path, base, active, info, readOnly) {
  if (!process.getuid || info.uid !== process.getuid() || sameFile(info, active.info)) return false;
  checkPrivate(info);
  if (await privateFolder(path, readOnly) !== path) return false;
  if (!await signed(path, base, info.uid)) return false;
  const files = [];
  const markers = [];
  for (const entry of await readdir(path, { withFileTypes: true })) {
    const { name } = entry;
    if (name === 'node_modules' && entry.isDirectory()) files.push(name);
    else if (!setupFiles.has(name) || !entry.isFile()) return 'unknown';
    else if (name === receipt || name === stageMarker) markers.push(name);
    else files.push(name);
  }
  // A concurrent repair might need its backup for rollback.
  if (!sameFile(active.info, await lstat(active.dir))) return false;
  // Never remove the parent recursively. A new user file may have arrived
  // after the listing. Keep the receipt until package removal has succeeded.
  for (const name of [...files, ...markers]) {
    if (await privateFolder(path, readOnly) !== path || !sameFile(info, await lstat(path))) return false;
    await rm(join(path, name), { recursive: name === 'node_modules' });
  }
  if (await privateFolder(path, readOnly) !== path || !sameFile(info, await lstat(path))) return false;
  try {
    await rmdir(path);
  } catch (error) {
    if (error.code === 'ENOTEMPTY' || error.code === 'EEXIST') return 'unknown';
    throw error;
  }
  return 'removed';
}

// Count regular files only. Neither size calculation nor cleanup follows a
// shortcut to files elsewhere on the machine.
async function sizeOf(path) {
  const pending = [path];
  let bytes = 0;
  while (pending.length) {
    const file = pending.pop();
    const info = await lstat(file);
    if (info.isFile()) bytes += info.size;
    if (info.isDirectory()) {
      if (runtimePath(file) !== file) return null;
      for (const name of await readdir(file)) pending.push(join(file, name));
    }
  }
  return bytes;
}

async function retained(path, unknown) {
  const bytes = await sizeOf(path).catch(() => null);
  let size = bytes === null ? '크기 확인 불가' : bytes + '바이트';
  if (bytes >= 1_000_000) size += ', 약 ' + (bytes / 1_000_000).toFixed(1) + ' MB';
  const reason = unknown ? '설치 항목 외의 파일이나 폴더가 있어 ' : '';
  const message = reason + '이전 설치 폴더를 보관했습니다. ' + path + ' (' + size + '). 내용을 확인한 뒤 필요 없으면 삭제해도 됩니다.';
  return { dir: path, bytes, message };
}

/** Only consider siblings of the working installation, after publication. */
export async function cleanBackups(active, backup, env) {
  const readOnly = { create: false, strict: true, env };
  const { dir } = active;
  const parent = dirname(dir);
  const root = await privateFolder(dataFolder(env), readOnly).catch(() => null);
  const candidates = new Set(backup ? [backup] : []);
  const managed = root && parent === join(root, '.runtime');
  if (below(root, dir) && await privateFolder(parent, readOnly).catch(() => null) === parent) {
    for (const name of await readdir(parent).catch(() => [])) {
      const match = previous.exec(name);
      if (!match || name === basename(dir)) continue;
      if (match[1] === basename(dir) || (managed && /^[0-9a-f]{12}$/.test(match[1]))) {
        candidates.add(join(parent, name));
      }
    }
  }

  const kept = [];
  for (const path of candidates) {
    let unknown = false;
    try {
      if (await privateFolder(parent, readOnly) !== parent) continue;
      const info = await lstat(path);
      if (!info.isDirectory() || info.isSymbolicLink()) continue;
      const base = previous.exec(basename(path))?.[1];
      if (base && below(root, path)) {
        const outcome = await removeOwned(path, base, active, info, readOnly);
        if (outcome === 'removed') continue;
        unknown = outcome === 'unknown';
      }
    } catch (error) {
      if (error.code === 'ENOENT' && !await lstat(path).catch(() => null)) continue;
    }
    kept.push(await retained(path, unknown));
  }
  return kept;
}
