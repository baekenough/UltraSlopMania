import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DocError } from '../core/types.mjs';
import { checkPrivate, dataFolder, runtimePath } from './folder.mjs';
import { checkInstallation, receipt, stageMarker, verifiedLock } from './check.mjs';

export const runtimeSource = fileURLToPath(new URL('../../runtime/', import.meta.url));
export const versions = Object.freeze(
  JSON.parse(readFileSync(join(runtimeSource, 'package.json'), 'utf8')).dependencies,
);

const modules = new Map([['kordoc', 'dist/index.js'], ['@rhwp/core', 'rhwp.js']]);

function checkExisting(dir) {
  try {
    checkPrivate(lstatSync(dir));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

function location(env, source, digest) {
  if (env.UADM_RUNTIME_DIR) return runtimePath(env.UADM_RUNTIME_DIR);
  const data = runtimePath(dataFolder(env));
  const root = join(data, '.runtime');
  checkExisting(data);
  checkExisting(root);
  const lock = join(source, 'package-lock.json');
  if (!existsSync(lock)) return root;
  digest ??= createHash('sha256').update(readFileSync(lock)).digest('hex');
  const dir = join(root, digest.slice(0, 12));
  checkExisting(dir);
  return dir;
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
export function runtimeMessage(missing, dir) {
  const script = fileURLToPath(new URL('../../scripts/ultra-ai-doc-maker.mjs', import.meta.url));
  const command = 'node "' + script.replace(/["$`]/g, '\\$&') + '" setup --yes';
  const lines = dir ? installationPlan(dir).lines : [];
  const repair = missing.length && (!dir || hasInstallation(dir));
  if (repair) {
    const extra = missing.length > 5 ? ' 외 ' + (missing.length - 5) + '개' : '';
    lines.push('확인할 패키지 ' + missing.slice(0, 5).join(', ') + extra);
  }
  lines.push(repair ? '설치에 동의하면 다음 명령으로 복구하십시오.' : '설치에 동의하면 다음 명령을 실행하십시오.');
  return [...lines, command].join('\n');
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

/** @param {NodeJS.ProcessEnv} [env] @returns {{dir:string,ready:boolean,missing:string[]}} */
export function runtimeStatus(env = process.env, source = runtimeSource, lock) {
  try {
    lock ??= verifiedLock(source, versions);
  } catch {
    return { dir: location(env, source), ready: false, missing: ['package-lock.json'] };
  }
  const dir = location(env, source, lock.digest);
  if (!existsSync(join(dir, 'node_modules'))) {
    const missing = lock.packages.filter(pkg => !pkg.optional).map(pkg => pkg.path.slice('node_modules/'.length));
    return { dir, ready: false, missing };
  }
  const { ready, missing } = checkInstallation(dir, lock, versions);
  return { dir, ready, missing };
}

// The XML adapter is synchronous, including on the first call after setup.
export function requireDependency(name, dir = location(process.env, runtimeSource)) {
  try {
    if (modules.has(name)) throw notReady();
    return createRequire(join(dir, 'package.json'))(entry(dir, name));
  } catch {
    throw notReady(name, dir);
  }
}

/** @param {string} name @param {string} [dir] */
export async function loadDependency(name, dir = location(process.env, runtimeSource)) {
  if (!modules.has(name)) return requireDependency(name, dir);
  if (name === 'kordoc') process.env.KORDOC_OFFLINE = '1';
  try {
    return await import(pathToFileURL(entry(dir, name)).href);
  } catch {
    throw notReady(name, dir);
  }
}
