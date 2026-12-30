// Adapted from UltraAISlide lib/server/state.mjs.
import { randomUUID } from 'node:crypto';
import { lstat, open, readdir, rename, unlink } from 'node:fs/promises';
import {
  checkPrivate, dataFolder, formForgotten, privateOnly, privateState, readBounded, runtimePath, sharedWarning, stateFolder, stateNotPrivate,
} from '../setup/folder.mjs';
import { bundleError } from '../setup/bundle.mjs';
import { installationPlan, runtimeMessage, runtimeSource, runtimeStatus, versions } from '../setup/runtime.mjs';
import { verifiedLock } from '../setup/check.mjs';
import { cleanText } from '../core/text.mjs';
import { ERROR_MESSAGES, EXIT_CODES } from '../core/constants.mjs';
import { DocError } from '../core/types.mjs';
import { InputError } from '../make.mjs';
import { dirname, join, resolve } from 'node:path';

/** @typedef {{url:string,port:number,token:string,instanceId:string,pid:number,startedAt:number}} ServerState */
/** @typedef {Record<string,string|undefined>} Env */
const uid = process.getuid?.();
const validId = id => /^[A-Za-z0-9_-]{1,128}$/.test(id);
const privateMode = (info, mode) => (uid === undefined || info.uid === uid) && (info.mode & 0o777) === mode;

async function directory(env, create) {
  return privateState(env, create);
}

function valid(state) {
  return typeof state?.instanceId === 'string' && validId(state.instanceId) &&
    Number.isInteger(state.port) && state.port >= 1 && state.port <= 65535 &&
    state.url === 'http://127.0.0.1:' + state.port + '/' &&
    typeof state.token === 'string' && /^[a-zA-Z0-9_-]{32,128}$/.test(state.token) &&
    Number.isInteger(state.pid) && state.pid > 0 && Number.isFinite(state.startedAt);
}

/** @param {ServerState} state @param {Env} env */
export async function writeState(state, env) {
  if (!valid(state)) throw new DocError('usage', '상태 정보가 올바르지 않습니다.');
  const dir = await directory(env, true);
  const temp = join(dir, '.' + randomUUID() + '.tmp');
  const file = await open(temp, 'wx', 0o600);
  try {
    try {
      const { url, port, instanceId, token, pid, startedAt } = state;
      await file.writeFile(JSON.stringify({ url, port, instanceId, token, pid, startedAt }));
    } finally {
      await file.close();
    }
    const path = join(dir, state.instanceId + '.json');
    const existing = await lstat(path).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (existing) throw new DocError('file-exists', '이미 등록된 서버입니다.');
    await rename(temp, path);
  } catch (error) {
    await unlink(temp);
    throw error;
  }
}

/** @param {Env} env @returns {Promise<ServerState[]>} */
export async function readStates(env) {
  const states = [];
  try {
    const dir = await directory(env, false);
    for (const name of await readdir(dir)) {
      if (!name.endsWith('.json') || !validId(name.slice(0, -5))) continue;
      try {
        const state = JSON.parse(await readBounded(join(dir, name), { env, strict: true, mode: 0o600, limit: 16384 }));
        if (!valid(state) || state.instanceId + '.json' !== name) continue;
        process.kill(state.pid, 0);
        states.push(state);
      } catch {
        // Ignore stale pids, races with shutdown and invalid files.
      }
    }
  } catch {
    // Discovery is optional in a read-only session.
  }
  return states.sort((a, b) => b.startedAt - a.startedAt);
}

/** @param {string} instanceId @param {Env} env */
export async function removeState(instanceId, env) {
  if (!validId(instanceId)) return;
  try {
    const path = join(await directory(env, false), instanceId + '.json');
    const info = await lstat(path);
    if (info.isFile() && privateMode(info, 0o600)) await unlink(path);
  } catch {
    // Already removed or no longer owned.
  }
}

const messages = {
  ...ERROR_MESSAGES,
  internal: '문서를 처리하지 못했습니다. 입력과 설치 상태를 확인하십시오.',
  usage: '입력 형식을 확인하십시오.',
  'file-exists': '이미 파일이 있습니다. 다른 이름이나 저장 위치를 지정하십시오.',
  'model-invalid': '문서의 항목과 확인할 내용을 점검하십시오.',
  'human-only': '사람이 직접 채울 칸입니다. 값을 비워 두십시오.',
  'not-set-up': '설치 상태를 확인하려면 setup을 실행하십시오.',
  'consent-needed': '설치할 항목을 확인한 뒤 동의하면 setup --yes를 실행하십시오.',
  'npm-missing': 'npm 설치 상태를 확인하십시오.',
  'engine-missing': '작성 엔진을 찾을 수 없습니다. 채팅에서 작성하십시오.',
  'not-logged-in': '작성 엔진에 로그인하십시오.',
  'engine-isolation': '엔진의 도구 차단을 확인하지 못했습니다. 채팅에서 작성하십시오.',
  limit: '엔진 사용 한도에 도달했습니다.',
  denied: '실행 권한이 없습니다. 권한을 확인하거나 build로 문서 파일을 만드십시오.',
  'docx-lost-text': '도구 오류로 DOCX에서 글이 빠졌습니다.',
  'not-equal': '도구 오류로 두 파일의 내용이 다릅니다.',
  'hwpx-invalid': 'HWPX 구조를 확인하지 못했습니다.',
  'no-server': '로컬 서버를 찾지 못했습니다. 실행 상태와 포트를 확인하십시오.',
  'bad-code': '코드가 맞지 않거나 만료되었습니다. 채팅에서 새 코드를 받으십시오.',
  busy: '이미 사용 중입니다. 잠시 뒤 다시 시도하십시오.',
  'host-mode': '채팅창에서 문서를 요청하십시오.',
  'not-ready': '문서가 아직 준비되지 않았습니다.',
  'edit-done': '이번 판의 문장을 이미 다듬었습니다.',
  'doc-mismatch': '문서나 판이 바뀌었습니다. 문서 번호를 확인하십시오.',
  'form-unknown': '서식 번호를 확인하십시오.',
  'form-changed': '서식 원본이 바뀌었습니다. 입력 위치를 다시 확인하십시오.',
  'form-unavailable': '서식을 가져올 수 없습니다. 빈 서식 파일을 지정하십시오.',
  'map-mismatch': '서식과 입력 위치가 맞지 않습니다.',
  'map-missing': '입력 위치를 먼저 확인하십시오.',
  'form-damaged': '서식의 인쇄 문구나 표가 바뀌어 파일을 만들지 않았습니다.',
  'too-large': '입력 크기가 한도를 넘었습니다.',
  'bad-file': '파일 형식과 경로를 확인하십시오.',
};

/** Never relay arbitrary diagnostics, paths, prompts or child process output. */
export function errorInfo(error) {
  let code = typeof error === 'string' ? error : error?.code;
  if (['EPERM', 'EACCES', 'EROFS'].includes(code)) code = 'denied';
  if (['ENOENT', 'ENOTDIR', 'EISDIR'].includes(code)) code = 'bad-file';
  if (['EEXIST', 'ENOTEMPTY'].includes(code)) code = 'file-exists';
  if (typeof code !== 'string' || !Object.hasOwn(EXIT_CODES, code)) code = 'internal';
  if (error instanceof DocError && (
    (code === 'denied' && [sharedWarning, privateOnly, stateNotPrivate].includes(error.message)) ||
    (code === 'not-set-up' && error.message === bundleError) ||
    (code === 'form-unknown' && error.message === formForgotten)
  )) return { code, message: error.message };
  if (error instanceof InputError && ['model-invalid', 'human-only', 'too-large', 'map-mismatch', 'confirm-needed'].includes(code)) {
    return { code, message: error.message };
  }
  return { code, message: messages[code] };
}

// These are the fixed not-set-up reasons emitted by P2. A status code alone
// never authorises displaying a subprocess diagnostic or an arbitrary DocError.
const setupReasons = new Set([
  'npm 저장소에 연결하지 못했습니다. 인터넷 연결과 프록시 설정을 확인하십시오.',
  '설치를 중단했습니다.',
  '내려받은 패키지의 무결성을 확인하지 못했습니다.',
  'npm으로 패키지를 설치하지 못했습니다.',
  '설치 파일과 폴더를 확인하십시오.',
  '설치 잠금 파일과 패키지 주소, 무결성 정보를 확인하십시오.',
]);

// A failed staging directory has already been removed. Recover only the
// package names from its diagnostic, never a command supplied by the sender.
export function repairAdvice(message) {
  if (typeof message !== 'string' || message.length > 4096) return;
  const match = /^확인할 패키지 ([^\n]+?)(?: 외 ([1-9]\d{0,2})개)?\n/u.exec(message);
  if (!match) return;
  const names = match[1].split(', ');
  const extra = Number(match[2] ?? 0);
  if (names.length > 5 || (extra && names.length !== 5)) return;
  try {
    const { packages } = verifiedLock(runtimeSource, versions);
    const known = new Set(packages.map(pkg => pkg.path.slice('node_modules/'.length)));
    if (names.length + extra > known.size || !names.every(name => known.has(name))) return;
    const suffix = extra ? ' 외 ' + extra + '개' : '';
    return runtimeMessage(names).replace('\n', suffix + '\n');
  } catch {
    return;
  }
}

export function runtimeNotice(status, { local = true } = {}) {
  if (status.ready) return null;
  if (status.missing.includes('runtime/bundle')) return { code: 'not-set-up', message: bundleError };
  const message = runtimeMessage(status.missing, status.dir);
  // The installation plan includes a private directory. Only show it locally.
  const plan = installationPlan(status.dir).lines.join('\n') + '\n';
  const advice = message.startsWith(plan) ? message.slice(plan.length) : runtimeMessage([]);
  return { code: 'not-set-up', message: local ? message : advice };
}

function installationError(error, command, env) {
  const code = 'not-set-up';
  if (command === 'setup' && error instanceof DocError) {
    if (setupReasons.has(error.message)) return { code, message: error.message + '\n' + runtimeMessage([]) };
    const repair = repairAdvice(error.message);
    if (repair) return { code, message: repair };
  }
  const repair = command === 'push' && repairAdvice(error.message);
  const notice = runtimeNotice(runtimeStatus(env));
  if (repair && !notice?.message.endsWith(repair)) return { code, message: repair };
  return notice ?? { code, message: runtimeMessage([]) };
}

// Only the local terminal may name a configured folder. Do not expose paths in
// HTTP errors or use a path supplied by an exception or an engine.
export async function localErrorInfo(error, command, env) {
  const info = errorInfo(error);
  if ([privateOnly, bundleError].includes(info.message)) return info;
  if (info.message === sharedWarning && ['setup', 'serve'].includes(command)) {
    const advice = command === 'setup' ? privateOnly : '설치가 끝났으면 build로 파일을 만들 수 있습니다.';
    return { ...info, message: '자료 폴더 ‘' + cleanText(dataFolder(env), 500) +
      '’의 권한을 700으로 설정하십시오. ' + sharedWarning + ' ' + advice };
  }
  if (info.message === sharedWarning) return info;
  if (info.code === 'npm-missing' && command === 'setup') {
    return { code: info.code, message: 'npm을 찾을 수 없습니다. Node와 npm의 설치 경로를 확인하십시오.\n' + runtimeMessage([]) };
  }
  if (info.code === 'not-set-up' && ['setup', 'build', 'push', 'serve'].includes(command)) {
    try {
      return installationError(error, command, env);
    } catch {
      return { code: info.code, message: runtimeMessage([]) };
    }
  }
  if (info.code !== 'denied' || !(error instanceof DocError)) return info;
  const folders = [];
  const data = dataFolder(env);
  if (command === 'serve') folders.push(['상태', stateFolder(env)], ['문서 저장', data]);
  if (command === 'setup' && env.UADM_RUNTIME_DIR) {
    folders.push(['설치 상위', dirname(resolve(env.UADM_RUNTIME_DIR))]);
  }
  if (!env.UADM_RUNTIME_DIR && ['setup', 'serve', 'doctor', 'build'].includes(command)) {
    folders.push(['자료', data], ['설치 상위', join(data, '.runtime')]);
  }
  for (const [name, path] of folders) {
    try {
      const stat = await lstat(runtimePath(path));
      checkPrivate(stat);
    } catch (cause) {
      if (cause.code !== 'denied') continue;
      const message = name + ' 폴더 ‘' + cleanText(path, 500) + '’의 소유자와 권한을 확인하십시오. ' +
        '링크가 아닌 본인 전용 폴더(권한 700)를 지정하십시오. 설치가 끝났으면 build로 파일을 만들 수 있습니다.';
      return { code: info.code, message };
    }
  }
  return info;
}
