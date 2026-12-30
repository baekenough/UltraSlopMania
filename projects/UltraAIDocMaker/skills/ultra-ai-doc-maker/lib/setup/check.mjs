import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DocError } from '../core/types.mjs';

const registry = 'https://registry.npmjs.org/';
const packagePath = /^(?:node_modules\/(?:@[\w.-]+\/)?[\w-][\w.-]*\/)+$/;
const probe = fileURLToPath(new URL('./probe.mjs', import.meta.url));
const passed = new Map();
// Loading the packages takes a second. A busy computer has needed more than ten.
const probeLimit = 120_000;
export const receipt = '.uadm-verified';
export const stageMarker = '.uadm-stage';

/** Read the same lock for address selection, package checks and installation. */
export function verifiedLock(source, versions) {
  try {
    const bytes = readFileSync(join(source, 'package-lock.json'));
    const lock = JSON.parse(bytes);
    if (![2, 3].includes(lock.lockfileVersion) || !lock.packages?.['']) throw new Error();
    const packages = [];
    for (const [path, entry] of Object.entries(lock.packages)) {
      if (!path) continue;
      if (!packagePath.test(path + '/') || typeof entry.version !== 'string' || !entry.version) throw new Error();
      if (!/^sha512-[A-Za-z0-9+/]{86}==$/.test(entry.integrity)) throw new Error();
      if (!entry.resolved?.startsWith(registry) || new URL(entry.resolved).origin !== registry.slice(0, -1)) {
        throw new Error();
      }
      packages.push({ path, name: path.split('node_modules/').at(-1),
        version: entry.version, optional: entry.optional === true });
    }
    for (const [name, version] of Object.entries(versions)) {
      const entry = lock.packages['node_modules/' + name];
      if (entry?.version !== version || entry.optional) throw new Error();
    }
    return { bytes, packages, digest: createHash('sha256').update(bytes).digest('hex') };
  } catch {
    throw new DocError('not-set-up', '설치 잠금 파일과 패키지 주소, 무결성 정보를 확인하십시오.');
  }
}

function fingerprint(hash, name, stat) {
  hash.update(JSON.stringify([name, stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs]));
}

// An in-place edit does not change the parent directory timestamp. Include
// nested executable files, manifests and WASM even on a cache hit.
function recordFiles(hash, root) {
  const stack = [''];
  while (stack.length) {
    const relative = stack.pop();
    const dir = join(root, relative);
    fingerprint(hash, relative, statSync(dir));
    for (const file of readdirSync(dir, { withFileTypes: true })) {
      if (file.name === 'node_modules') continue;
      const path = join(relative, file.name);
      if (file.isDirectory()) stack.push(path);
      else if (/\.(?:[cm]?js|json|node|wasm)$/.test(file.name)) {
        fingerprint(hash, path, statSync(join(root, path)));
      }
    }
  }
}

function checkEntry(root, file) {
  if (typeof file !== 'string' || /(?:^|\/)\.\.(?:\/|$)|\\/.test(file)) throw new Error();
  const path = join(root, file);
  const stat = statSync(path, { throwIfNoEntry: false }) ?? statSync(path + '.js');
  if (!stat.isFile() || !stat.size) throw new Error();
}

function inventory(dir, lock) {
  const hash = createHash('sha256');
  hash.update(['v1', process.version, process.platform, process.arch, lock.digest].join('/'));
  const missing = [];
  const roots = [];
  for (const { path, name, version, optional } of lock.packages) {
    try {
      const root = join(dir, path);
      // npm ci --omit=optional omits these. A supplied copy must still match.
      if (optional && !existsSync(root)) continue;
      const data = readFileSync(join(root, 'package.json'));
      const pkg = JSON.parse(data);
      if (pkg.name !== name || pkg.version !== version) throw new Error();
      for (const file of [pkg.main, pkg.module]) if (file) checkEntry(root, file);
      if (!pkg.main && !pkg.module && !pkg.exports) checkEntry(root, pkg.types || 'index.js');
      if (name === '@rhwp/core') checkEntry(root, 'rhwp_bg.wasm');
      hash.update(path).update(data);
      roots.push({ path, root });
    } catch {
      missing.push(path.slice('node_modules/'.length));
    }
  }
  if (missing.length) return { missing };
  for (const { path, root } of roots) {
    try {
      hash.update(path);
      recordFiles(hash, root);
    } catch {
      missing.push(path.slice('node_modules/'.length));
    }
  }
  return { missing, key: hash.digest('hex') };
}

function matchesReceipt(dir, key) {
  try {
    const file = join(dir, receipt);
    const info = lstatSync(file);
    return info.isFile() && info.size === key.length && readFileSync(file, 'utf8') === key;
  } catch {
    return false;
  }
}

/** @returns {string[]|null} Packages that do not load, or null if time ran out. That says nothing about them. */
function failures(dir, names) {
  const result = spawnSync(process.execPath, [probe], {
    env: { UADM_RUNTIME_DIR: dir, KORDOC_OFFLINE: '1' },
    cwd: dir, timeout: probeLimit, killSignal: 'SIGKILL', windowsHide: true,
    stdio: ['ignore', 'ignore', 'ignore', 'pipe'], maxBuffer: 4096,
  });
  if (result.error?.code === 'ETIMEDOUT') return null;
  // Only numeric identifiers from the separate pipe can reach the caller.
  // The last start record identifies a package that ended the process.
  const events = result.output?.[3]?.toString().trim().split('\n') ?? [];
  const complete = !result.error && result.status === 0 && events.at(-1) === 'done';
  const failed = names.filter((_, i) => events.includes('fail ' + i));
  if (!complete) {
    const last = events.findLast(line => line.startsWith('start '));
    const name = names[Number(last?.slice(6))];
    if (!name) return names;
    if (!failed.includes(name)) failed.push(name);
  }
  return failed;
}

/**
 * A read-only check. Only a consented install writes a persistent receipt.
 * `slow` means that the check did not finish: neither ready nor missing.
 */
export function checkInstallation(dir, lock, versions, fresh = false) {
  if (!fresh && existsSync(join(dir, stageMarker))) {
    return { dir, ready: false, missing: Object.keys(versions) };
  }
  const { missing, key } = inventory(dir, lock);
  if (!missing.length && (fresh || (passed.get(dir) !== key && !matchesReceipt(dir, key)))) {
    const failed = failures(dir, Object.keys(versions));
    if (!failed) {
      passed.delete(dir);
      return { dir, ready: false, missing: [], slow: true, key };
    }
    missing.push(...failed);
  }
  if (missing.length) passed.delete(dir);
  else {
    if (passed.size >= 32) passed.clear();
    passed.set(dir, key);
  }
  return { dir, ready: !missing.length, missing, key };
}
