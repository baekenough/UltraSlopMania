import { constants, lstat, mkdir, open, readdir, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/** @typedef {{url:string,port:number,token:string,instanceId:string,pid:number,startedAt:number,dataDir:string|null}} ServerState */
/** @typedef {Record<string,string|undefined>} Env */
const uid = process.getuid?.();
const validId = id => /^[A-Za-z0-9_-]{1,128}$/.test(id);
const privateMode = (info, mode) => (uid === undefined || info.uid === uid) && (info.mode & 0o777) === mode;

async function directory(env, create) {
  const dir = resolve(env.UAS_STATE_DIR || join(tmpdir(), 'ultra-ai-slide-' + (uid ?? 'local')));
  if (create) await mkdir(dir, { recursive: true, mode: 0o700 });
  const info = await lstat(dir);
  if (!info.isDirectory() || !privateMode(info, 0o700)) throw new Error('안전한 상태 폴더가 필요합니다.');
  return dir;
}
function valid(state) {
  return typeof state?.instanceId === 'string' && validId(state.instanceId) &&
    Number.isInteger(state.port) && state.port >= 1 && state.port <= 65535 &&
    state.url === 'http://127.0.0.1:' + state.port + '/' &&
    typeof state.token === 'string' && state.token.length >= 32 &&
    Number.isInteger(state.pid) && state.pid > 0 && Number.isFinite(state.startedAt);
}

/** @param {ServerState} state @param {Env} env */
export async function writeState(state, env) {
  if (!valid(state)) throw new Error('상태 정보가 올바르지 않습니다.');
  const dir = await directory(env, true);
  const file = await open(join(dir, state.instanceId + '.json'),
    constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try {
    await file.writeFile(JSON.stringify(state));
  } finally {
    await file.close();
  }
}

/** @param {Env} env @returns {Promise<ServerState[]>} */
export async function readStates(env) {
  const states = [];
  try {
    const dir = await directory(env, false);
    for (const name of await readdir(dir)) {
      if (!name.endsWith('.json') || !validId(name.slice(0, -5))) continue;
      let file;
      try {
        const path = join(dir, name);
        if (!(await lstat(path)).isFile()) continue;
        file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
        const info = await file.stat();
        if (!info.isFile() || info.nlink !== 1 || info.size > 16384 || !privateMode(info, 0o600)) continue;
        const state = JSON.parse(await file.readFile('utf8'));
        if (!valid(state) || state.instanceId + '.json' !== name) continue;
        process.kill(state.pid, 0);
        states.push(state);
      } catch {
        // Ignore stale pids, races with shutdown and invalid files.
      } finally {
        await file?.close();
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
