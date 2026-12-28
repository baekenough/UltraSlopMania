import { randomUUID } from 'node:crypto';
import { access, constants, lstat, mkdir, readFile, readdir, realpath, rename, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseDeckText, serializeDeck } from '../core/spec.mjs';
import { UsageError } from './listen.mjs';

/** @typedef {import('../core/types.mjs').DeckSpec} DeckSpec */
/** @typedef {{dir:string,restoreDir?:string,save:(runId:string,deck:DeckSpec)=>Promise<string>,saveHtml:(runId:string,html:string)=>Promise<string>,loadLatest:(maxAgeMs:number)=>Promise<{runId:string,deck:DeckSpec}|null>,loadRun:(runId:string)=>Promise<{runId:string,deck:DeckSpec}|null>}} DeckStore */
const owner = process.getuid?.();
const owned = stat => owner === undefined || stat.uid === owner;
const skill = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const namePattern = /^\d{8}-\d{6}-[A-Za-z0-9_-]+$/;

function checkPath(dir) {
  const lower = dir.toLowerCase();
  if (lower.split(sep).some(s => ['.agents', '.claude', '.codex'].includes(s)) ||
      lower === skill.toLowerCase() || lower.startsWith(skill.toLowerCase() + sep)) {
    throw new UsageError('스킬 폴더나 설정 폴더 밖에 발표 자료를 저장하십시오. --data-dir로 경로를 지정하십시오.');
  }
}
const unsafeTemp = '임시 저장 폴더가 링크이거나 소유자 또는 접근 권한이 안전하지 않습니다. --data-dir로 개인 폴더를 지정하십시오.';

async function prepare(dir, temporary) {
  checkPath(dir);
  const path = resolve(dir);
  checkPath(path);
  let ancestor = path;
  for (;;) {
    try {
      const entry = await lstat(ancestor);
      if (temporary && ancestor === path && !entry.isDirectory()) throw new UsageError(unsafeTemp);
      break;
    } catch (error) {
      if (error.code !== 'ENOENT' || dirname(ancestor) === ancestor) throw error;
      ancestor = dirname(ancestor);
    }
  }
  checkPath(await realpath(ancestor));
  await mkdir(path, { recursive: true, mode: 0o700 });
  const info = await lstat(path);
  if (temporary && (!info.isDirectory() || !owned(info) || (info.mode & 0o077) !== 0)) {
    throw new UsageError(unsafeTemp);
  }
  checkPath(await realpath(path));
  await access(path, constants.W_OK | constants.X_OK);
  return path;
}
function timestamp() {
  const now = new Date();
  return new Date(+now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 19)
    .replace(/[-:]/g, '').replace('T', '-');
}

/** @param {{dir?:string,env:Record<string,string|undefined>,home:string}} options @returns {Promise<DeckStore|null>} */
export async function openStore({ dir, env, home }) {
  const specified = dir || env.UAS_DATA_DIR;
  const temporary = join(tmpdir(), 'ultra-ai-slide-decks-' + (owner ?? 'local'));
  const defaultDir = resolve(home, 'UltraAISlide');
  const choices = specified ? [specified] : [defaultDir, temporary];
  let root;
  for (const candidate of choices) {
    try {
      root = await prepare(candidate, resolve(candidate) === resolve(temporary));
      break;
    } catch (error) {
      if (error instanceof UsageError) throw error;
      // An unavailable default home can fall back to the system temporary folder.
    }
  }
  if (!root) return null;
  const folders = new Map();
  let tail = Promise.resolve();

  async function commit(id, filename, data) {
    if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new UsageError('실행 번호를 확인하십시오.');
    if (!folders.has(id)) folders.set(id, join(root, timestamp() + '-' + id));
    const folder = folders.get(id);
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const info = await lstat(folder);
    if (!info.isDirectory() || !owned(info)) throw new Error('저장 폴더를 확인하십시오.');
    const path = join(folder, filename);
    const tmp = path + '.' + randomUUID();
    await writeFile(tmp, data, { flag: 'wx', mode: 0o600 });
    try {
      await rename(tmp, path);
    } catch (error) {
      await unlink(tmp);
      throw error;
    }
    return path;
  }
  function enqueue(...args) {
    const task = tail.then(() => commit(...args));
    tail = task.catch(() => undefined); // A failed save must not block subsequent writes.
    return task;
  }
  async function load(maxAgeMs, requested) {
    await tail;
    const candidates = [];
    for (const entry of await readdir(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || !namePattern.test(entry.name)) continue;
      const id = entry.name.slice('yyyyMMdd-HHmmss-'.length);
      if (requested !== undefined && requested !== id) continue;
      const path = join(root, entry.name, 'deck.ndjson');
      try {
        const folder = await lstat(dirname(path));
        if (!folder.isDirectory() || !owned(folder)) continue;
        const info = await lstat(path);
        if (info.isFile() && owned(info) && info.size <= 2097152 && Date.now() - info.mtimeMs < maxAgeMs) {
          candidates.push({ id, path, time: info.mtimeMs });
        }
      } catch {
        // A server may have exited before the first atomic rename.
      }
    }
    if (requested !== undefined && candidates.length !== 1) return null;
    for (const { id, path } of candidates.sort((a, b) => b.time - a.time)) {
      try {
        const { deck } = parseDeckText(await readFile(path, 'utf8'));
        if (deck.slides.length) {
          folders.set(id, dirname(path));
          return { runId: id, deck };
        }
      } catch {
        // Ignore unreadable decks and try the next saved run.
      }
    }
    return null;
  }
  const store = {
    dir: root,
    restoreDir: root === defaultDir ? undefined : root,
    loadLatest: maxAgeMs => load(maxAgeMs),
    loadRun: id => load(Infinity, id),
    save(id, deck) {
      // Do not promote a half-written worker to a finished slide on restart.
      const slides = deck.slides.map(s => s.complete ? s :
        { ...s, items: [], hasHead: false, art: null, notes: '', fallback: true });
      return enqueue(id, 'deck.ndjson', serializeDeck({ ...deck, slides }));
    },
    saveHtml: (id, html) => enqueue(id, 'deck.html', html)
  };
  return store;
}
