import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstat, mkdtemp, readdir, readFile, rename, rm, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { DocError } from '../core/types.mjs';
import { checkPrivate, dataFolder, privateFolder } from './folder.mjs';
import { installationPlan, runtimeMessage, runtimeSource, runtimeStatus, slowNotice, versions } from './runtime.mjs';
import { checkInstallation, receipt, stageMarker, verifiedLock } from './check.mjs';
import { cleanBackups } from './backups.mjs';

const registry = 'https://registry.npmjs.org/';
const installArgs = ['ci', '--ignore-scripts', '--omit=optional', '--no-audit', '--no-fund',
  '--registry=' + registry, '--fetch-retries=0', '--fetch-timeout=15000', '--update-notifier=false'];
const onlyOwner = { flag: 'wx', mode: 0o600 };
const networkFailure = /\b(?:ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ENETUNREACH|ECONNRESET|ETIMEDOUT|ERR_SOCKET_TIMEOUT|FETCH_ERROR)\b/;

function npmEnvironment(env) {
  const allowed = new Set(['PATH', 'HOME', 'TMP', 'TEMP', 'TMPDIR', 'HTTP_PROXY', 'HTTPS_PROXY',
    'NO_PROXY', 'ALL_PROXY', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'SSL_CERT_DIR']);
  if (process.platform === 'win32') {
    for (const name of ['SYSTEMROOT', 'WINDIR', 'USERPROFILE']) allowed.add(name);
  }
  return Object.fromEntries(Object.entries(env).filter(([key]) => allowed.has(key.toUpperCase())));
}

function runNpm(command, args, { signal, ...options }) {
  return new Promise((resolve, reject) => {
    const detached = process.platform !== 'win32';
    const child = spawn(command, args, { ...options, detached, stdio: ['ignore', 'ignore', 'pipe'] });
    function stop() {
      if (!child.pid) return;
      try {
        if (detached) process.kill(-child.pid, 'SIGKILL');
        else child.kill('SIGKILL');
      } catch (error) {
        if (error.code !== 'ESRCH') child.kill('SIGKILL');
      }
    }
    signal.addEventListener('abort', stop, { once: true });
    let offline = false;
    let integrity = false;
    child.stderr.on('data', chunk => {
      offline ||= networkFailure.test(chunk);
      integrity ||= /\bEINTEGRITY\b/.test(chunk);
    });
    child.once('error', reject);
    child.once('close', (code, exitSignal) => {
      signal.removeEventListener('abort', stop);
      resolve({ code, signal: exitSignal, offline, integrity });
    });
  });
}

function interrupted() {
  return new DocError('not-set-up', '설치를 중단했습니다.');
}

function offline() {
  return new DocError('not-set-up', 'npm 저장소에 연결하지 못했습니다. 인터넷 연결과 프록시 설정을 확인하십시오.');
}

// npm can return only a failing exit status. Use its own registry and proxy
// handling for one bounded diagnostic, only after a consented install failed.
async function registryUnavailable(runner, args, options) {
  const settings = args.filter(arg => /^--(registry|userconfig|globalconfig)=/.test(arg));
  const ping = ['ping', ...settings, '--ignore-scripts', '--update-notifier=false',
    '--fetch-retries=0', '--fetch-timeout=3000'];
  const signal = AbortSignal.any([options.signal, AbortSignal.timeout(5000)]);
  try {
    const result = await runner('npm', ping, { ...options, signal });
    const code = typeof result === 'number' ? result : result?.code ?? result?.status;
    return signal.aborted || result?.offline || Boolean(result?.signal) || code !== 0;
  } catch {
    return true;
  }
}

// Neither a plan nor an installation may follow from a check that did not finish.
function finished(status) {
  const notice = slowNotice(status);
  if (notice) throw new DocError(notice.code, notice.message);
  return status;
}

// Do not follow a path changed while another process had control.
async function recheck(dir, env) {
  if (await privateFolder(dir, { create: false, strict: true, env }) !== dir) {
    throw new DocError('denied', '설치 중에 폴더가 바뀌었습니다.');
  }
}

async function install(dir, env, runner, signal) {
  const args = [...installArgs];
  for (const option of ['userconfig', 'globalconfig']) {
    const path = join(dir, option + '.npmrc');
    await writeFile(path, '', onlyOwner);
    args.push('--' + option + '=' + path);
  }
  const options = { cwd: dir, env: npmEnvironment(env), signal };
  try {
    signal.throwIfAborted();
    const result = await runner('npm', args, options);
    signal.throwIfAborted();
    if (result?.error) throw result.error;
    const code = typeof result === 'number' ? result : result?.code ?? result?.status;
    if (result?.signal || (result !== undefined && code !== 0)) {
      if (result?.signal) throw interrupted();
      if (result?.offline) throw offline();
      if (result?.integrity) throw new DocError('not-set-up', '내려받은 패키지의 무결성을 확인하지 못했습니다.');
      throw new Error();
    }
  } catch (error) {
    if (signal.aborted) throw interrupted();
    if (error instanceof DocError) throw error;
    if (networkFailure.test(error.code)) throw offline();
    if (error.code === 'EINTEGRITY') throw new DocError('not-set-up', '내려받은 패키지의 무결성을 확인하지 못했습니다.');
    if (error.code === 'ENOENT') throw new DocError('npm-missing', 'npm을 찾을 수 없습니다.');
    if (error.code === 'EACCES' || error.code === 'EPERM') throw error;
    await recheck(dir, env);
    const unavailable = await registryUnavailable(runner, args, options);
    if (signal.aborted) throw interrupted();
    if (unavailable) throw offline();
    throw new DocError('not-set-up', 'npm으로 패키지를 설치하지 못했습니다.');
  }
  await recheck(dir, env);
}

function exited(pid) {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return error.code === 'ESRCH';
  }
}

async function cleanStages(dir, env) {
  const parent = dirname(dir);
  await recheck(parent, env);
  for (const name of await readdir(parent)) {
    const match = /^(.+)\.tmp-([1-9]\d{0,9})-[a-zA-Z0-9]{6}$/.exec(name);
    if (!match || match[1] !== basename(dir) || !exited(Number(match[2]))) continue;
    const path = join(parent, name);
    const marker = join(path, stageMarker);
    try {
      checkPrivate(await lstat(path));
      const stat = await lstat(marker);
      if (!stat.isFile() || stat.size !== Buffer.byteLength(name)) continue;
      if (await readFile(marker, 'utf8') !== name) continue;
      await recheck(path, env);
      await rm(path, { recursive: true, force: true });
    } catch (error) {
      if (error.code !== 'ENOENT' && error.code !== 'denied') throw error;
    }
  }
}

async function publish(stage, dir, lock, env) {
  await recheck(dirname(dir), env);
  try {
    await rename(stage, dir);
    return { status: 'installed' };
  } catch (error) {
    if (!['ENOTEMPTY', 'EEXIST', 'EPERM'].includes(error.code)) throw error;
  }

  // Another setup may have finished while npm was running. Never replace it.
  await recheck(dir, env);
  if (finished(checkInstallation(dir, lock, versions)).ready) return { status: 'ready' };

  // Preserve a failed install (including any user files in an override).
  // Both moves stay on this filesystem. Restore the previous path on failure.
  const backup = dir + '.previous-' + randomUUID();
  await rename(dir, backup);
  try {
    await rename(stage, dir);
  } catch (error) {
    await rename(backup, dir);
    throw error;
  }
  return { status: 'installed', backup };
}

async function installPath(env, dir, create) {
  let parent = dirname(dir);
  if (!env.UADM_RUNTIME_DIR) {
    const base = await privateFolder(dataFolder(env), { create, env, strict: true });
    parent = join(base, '.runtime');
  }
  const root = await privateFolder(parent, { create, env, strict: true });
  return join(root, basename(dir));
}

// Recheck the published path before collecting any previous installations.
// A failed cleanup can be retried by a later consented setup.
async function finish(result, dir, lock, env, onLine) {
  try {
    await recheck(dir, env);
    const active = { dir, info: await lstat(dir) };
    if (!checkInstallation(dir, lock, versions).ready) return result;
    if (!env.UADM_RUNTIME_DIR || result.status === 'installed') {
      await cleanStages(dir, env).catch(() => {});
    }
    const kept = await cleanBackups(active, result.backup, env);
    if (!kept.some(item => item.dir === result.backup)) delete result.backup;
    if (kept.length) result.backups = kept;
    for (const item of kept) onLine?.(item.message);
  } catch {
    // Cleanup must never invalidate a successfully published installation.
  }
  return result;
}

/**
 * @param {{env?:NodeJS.ProcessEnv, consent?:boolean, onLine?:(line:string)=>void,
 * runner?:Function}} options
 * @param {Function} [runner] Command runner, replaceable in offline tests.
 * @param {string} [source] Directory containing the two npm manifests.
 */
export async function setup(options = {}, runner = options.runner ?? runNpm, source = runtimeSource) {
  const { env = process.env, consent = false, onLine } = options;
  const lock = verifiedLock(source, versions);
  const { dir: requested, ready, missing } = finished(runtimeStatus(env, source, lock));
  if (requested === join(source, 'bundle')) {
    if (!ready) throw new DocError('not-set-up', runtimeMessage(missing));
    return { status: 'ready', ...installationPlan(requested).info, bytes: 0 };
  }
  const dir = consent && (!ready || !env.UADM_RUNTIME_DIR)
    ? await installPath(env, requested, !ready) : requested;
  const { info, lines } = installationPlan(dir);
  if (ready) {
    const result = { status: 'ready', ...info };
    return consent ? finish(result, dir, lock, env, onLine) : result;
  }
  if (!consent) {
    const message = runtimeMessage(missing, dir);
    for (const line of message.split('\n')) onLine?.(line);
    return { status: 'consent-needed', ...info, missing, message };
  }
  for (const line of lines) onLine?.(line);

  let stage;
  const controller = new AbortController();
  const abort = () => controller.abort();
  process.on('SIGINT', abort);
  process.on('SIGTERM', abort);
  try {
    await recheck(dirname(dir), env);
    stage = await mkdtemp(dir + '.tmp-' + process.pid + '-');
    await writeFile(join(stage, stageMarker), basename(stage), onlyOwner);
    const manifest = await readFile(join(source, 'package.json'));
    await writeFile(join(stage, 'package.json'), manifest, onlyOwner);
    await writeFile(join(stage, 'package-lock.json'), lock.bytes, onlyOwner);
    await install(stage, env, runner, controller.signal);
    const checked = finished(checkInstallation(stage, lock, versions, true));
    if (!checked.ready) throw new DocError('not-set-up', runtimeMessage(checked.missing));
    await recheck(stage, env);
    await writeFile(join(stage, receipt), checked.key, onlyOwner);
    await recheck(stage, env);
    await unlink(join(stage, stageMarker));
    if (controller.signal.aborted) throw interrupted();
    const result = await publish(stage, dir, lock, env);
    if (result.status === 'installed') stage = undefined;
    return await finish({ ...result, ...info }, dir, lock, env, onLine);
  } catch (error) {
    if (error instanceof DocError) throw error;
    if (error.code === 'EACCES' || error.code === 'EPERM') {
      throw new DocError('denied', '설치 권한이 없습니다. 설치된 환경에서 build를 실행하십시오.');
    }
    throw new DocError('not-set-up', '설치 파일과 폴더를 확인하십시오.');
  } finally {
    try {
      if (stage) {
        await recheck(stage, env);
        await rm(stage, { recursive: true, force: true });
      }
    } finally {
      process.off('SIGINT', abort);
      process.off('SIGTERM', abort);
    }
  }
}
