import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ERROR_MESSAGES } from '../core/constants.mjs';
import { DocError } from '../core/types.mjs';
import { checkPrivate, dataFolder, requirePrivatePath, runtimePath } from './folder.mjs';
import { bundleError, checkBundle, overview } from './bundle.mjs';
import { checkInstallation, receipt, stageMarker, verifiedLock } from './check.mjs';

export const runtimeSource = fileURLToPath(new URL('../../runtime/', import.meta.url));
export const versions = Object.freeze(
  JSON.parse(readFileSync(join(runtimeSource, 'package.json'), 'utf8')).dependencies,
);

const modules = new Map([['kordoc', 'dist/index.js'], ['@rhwp/core', 'rhwp.js']]);

function checkExisting(dir, env, strict = true) {
  try {
    checkPrivate(lstatSync(dir), { path: dir, env, strict });
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

function installed(env, source, digest) {
  if (env.UADM_RUNTIME_DIR) {
    const dir = runtimePath(env.UADM_RUNTIME_DIR);
    requirePrivatePath(dir, env);
    return dir;
  }
  const data = runtimePath(dataFolder(env));
  requirePrivatePath(data, env);
  const root = join(data, '.runtime');
  checkExisting(data, env, false);
  checkExisting(root, env);
  const lock = join(source, 'package-lock.json');
  if (!existsSync(lock)) return root;
  digest ??= createHash('sha256').update(readFileSync(lock)).digest('hex');
  const dir = join(root, digest.slice(0, 12));
  checkExisting(dir, env);
  return dir;
}

// One folder has many spellings: capital letters, /tmp and /private/tmp, Hangul
// in composed and decomposed form. Every one of them must lead to the check.
function sameFolder(one, other) {
  const [a, b] = [one, other].map(path => lstatSync(path, { bigint: true, throwIfNoEntry: false }));
  return Boolean(a && b) && a.dev === b.dev && a.ino === b.ino;
}

function bundled(env, source) {
  const dir = join(source, 'bundle');
  // The conversion child receives this same directory as an explicit override.
  if (env.UADM_RUNTIME_DIR) return sameFolder(runtimePath(env.UADM_RUNTIME_DIR), dir);
  return Boolean(lstatSync(dir, { throwIfNoEntry: false }) ||
    lstatSync(join(source, overview), { throwIfNoEntry: false }));
}

let verified = false;
function verify(source, lock) {
  if (source === runtimeSource) verified = false;
  const dir = join(source, 'bundle');
  try {
    checkBundle(source, dir, (lock ?? verifiedLock(source, versions)).digest);
  } catch {
    throw new DocError('not-set-up', bundleError);
  }
  if (source === runtimeSource) verified = true;
  return dir;
}

// Node reads NODE_PATH and $HOME/.node_modules for require() when it starts and
// has no public way to switch them off in the running process. Both come after
// the folders of the bundle, where every name used has its folder or a
// placeholder, so nothing is left to look for. import() never uses them, and
// the child processes of the skill do not receive NODE_PATH.
//
// XML parsing can enter here hundreds of times. Verify once per process on
// first use. An explicit runtimeStatus always checks again, including for HTTP.
function dependencyDir(dir) {
  const bundle = join(runtimeSource, 'bundle');
  if (dir !== undefined ? sameFolder(dir, bundle) : bundled(process.env, runtimeSource)) {
    return verified ? bundle : verify(runtimeSource);
  }
  return dir ?? installed(process.env, runtimeSource);
}

export function filesForZip(env = process.env) {
  const lock = verifiedLock(runtimeSource, versions);
  return checkBundle(runtimeSource, installed(env, runtimeSource, lock.digest), lock.digest, true);
}

export function installationPlan(dir) {
  const packages = Object.entries(versions).map(([name, version]) => name + '@' + version);
  const bytes = 140_000_000;
  const lines = [
    'npm 저장소에서 다음 패키지를 설치합니다. 약 ' + bytes / 1_000_000 + ' MB가 필요합니다.',
    packages.join(', '),
    '설치 폴더 ' + dir,
  ];
  return { info: { dir, packages, bytes }, lines };
}

function hasInstallation(dir) {
  if ([receipt, stageMarker, 'package-lock.json'].some(name => existsSync(join(dir, name)))) return true;
  try {
    return readdirSync(join(dir, 'node_modules')).length > 0;
  } catch (error) {
    return error.code !== 'ENOENT';
  }
}

/** @param {string[]} missing @param {string} [dir] */
export function runtimeMessage(missing, dir, { paths = true } = {}) {
  if (missing.includes('runtime/bundle')) return bundleError;
  const script = fileURLToPath(new URL('../../scripts/ultra-ai-doc-maker.mjs', import.meta.url));
  const command = 'node "' + script.replace(/["$`]/g, '\\$&') + '" setup --yes';
  const lines = dir ? installationPlan(dir).lines : [];
  if (dir && !paths) lines.pop();
  const repair = missing.length && (!dir || hasInstallation(dir));
  if (repair) {
    const extra = missing.length > 5 ? ' 외 ' + (missing.length - 5) + '개' : '';
    lines.push('확인할 패키지 ' + missing.slice(0, 5).join(', ') + extra);
  }
  lines.push(repair ? '설치에 동의하면 다음 명령으로 복구하십시오.' : '설치에 동의하면 다음 명령을 실행하십시오.');
  return [...lines, paths ? command : 'node scripts/ultra-ai-doc-maker.mjs setup --yes'].join('\n');
}

function notReady(name, dir) {
  return new DocError('not-set-up', runtimeMessage(Object.hasOwn(versions, name) ? [name] : [], dir));
}

// Resolve absolute package paths so a parent node_modules can never fill a missing slot.
function entry(dir, name) {
  if (!Object.hasOwn(versions, name)) throw notReady();
  const base = join(dir, 'node_modules', name);
  const manifest = JSON.parse(readFileSync(join(base, 'package.json'), 'utf8'));
  if (manifest.version !== versions[name] || manifest.name !== name) throw notReady();
  if (name === '@rhwp/core' && !statSync(join(base, 'rhwp_bg.wasm')).isFile()) throw notReady();
  if (modules.has(name)) {
    const path = join(base, modules.get(name));
    if (!statSync(path).isFile()) throw notReady();
    return path;
  }
  return createRequire(join(dir, 'package.json')).resolve(base);
}

/** A check that ran out of time offers no installation. @param {{slow?:boolean}} status */
export function slowNotice(status) {
  return status.slow ? { code: 'check-slow', message: ERROR_MESSAGES['check-slow'] } : null;
}

/** @param {NodeJS.ProcessEnv} [env] @returns {{dir:string,ready:boolean,missing:string[],slow?:true}} */
export function runtimeStatus(env = process.env, source = runtimeSource, lock) {
  if (bundled(env, source)) {
    try {
      return { dir: verify(source, lock), ready: true, missing: [] };
    } catch {
      return { dir: join(source, 'bundle'), ready: false, missing: ['runtime/bundle'] };
    }
  }
  try {
    lock ??= verifiedLock(source, versions);
  } catch {
    return { dir: installed(env, source), ready: false, missing: ['package-lock.json'] };
  }
  const dir = installed(env, source, lock.digest);
  if (!existsSync(join(dir, 'node_modules'))) {
    const missing = lock.packages.filter(pkg => !pkg.optional).map(pkg => pkg.path.slice('node_modules/'.length));
    return { dir, ready: false, missing };
  }
  const { ready, missing, slow } = checkInstallation(dir, lock, versions);
  return { dir, ready, missing, ...(slow && { slow }) };
}

// The XML adapter is synchronous, including on the first call after setup.
export function requireDependency(name, dir) {
  dir = dependencyDir(dir);
  try {
    if (modules.has(name)) throw notReady();
    return createRequire(join(dir, 'package.json'))(entry(dir, name));
  } catch {
    throw notReady(name, dir);
  }
}

/** @param {string} name @param {string} [dir] */
export async function loadDependency(name, dir) {
  if (!modules.has(name)) return requireDependency(name, dir);
  dir = dependencyDir(dir);
  if (name === 'kordoc') process.env.KORDOC_OFFLINE = '1';
  try {
    return await import(pathToFileURL(entry(dir, name)).href);
  } catch {
    throw notReady(name, dir);
  }
}
