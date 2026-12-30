// Adapted from UltraAISlide lib/server/store.mjs and cli.mjs.
import { randomUUID } from 'node:crypto';
import { lstatSync, readdirSync, renameSync, rmdirSync, unlinkSync } from 'node:fs';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DocError } from '../core/types.mjs';
import { serializeModel } from '../core/parse.mjs';
import { privateFolder, dataFolder } from '../setup/folder.mjs';
import { safeFileName } from '../core/text.mjs';
import { documentTitle, docxIssue, editsOf } from '../make.mjs';

const owner = process.getuid?.();
const skill = resolve(fileURLToPath(new URL('../../', import.meta.url))).toLowerCase();
const conflict = () => new DocError('file-exists', '기존 파일을 보존했습니다. 다른 이름을 쓰거나 --overwrite를 지정하십시오.');
const invalid = () => new DocError('usage', '설정이나 스킬 폴더 밖에 개인용 저장 폴더를 지정하십시오.');
const owned = info => owner === undefined || info.uid === owner;

function checkPath(path) {
  const lower = path.toLowerCase();
  if (lower.split(sep).some(name => ['.agents', '.claude', '.codex'].includes(name)) ||
      lower === skill || lower.startsWith(skill + sep)) throw invalid();
}

async function prepareFolder(dir) {
  checkPath(dir);
  const path = resolve(dir);
  checkPath(path);
  let parent = path;
  for (;;) {
    try {
      checkPath(await realpath(parent));
      break;
    } catch (error) {
      if (error.code !== 'ENOENT' || dirname(parent) === parent) throw error;
      parent = dirname(parent);
    }
  }
  const root = await privateFolder(path);
  checkPath(root);
  return root;
}

function identity(path) {
  const stat = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  if (!stat) return null;
  return [stat.dev, stat.ino, stat.ctimeNs, stat.mtimeNs, stat.size].join('/');
}

function checkFile(path, overwrite) {
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (info && (!overwrite || !info.isFile() || info.nlink !== 1 || !owned(info))) throw conflict();
  return identity(path);
}

const write = (path, data) => writeFile(path, data, { mode: 0o600, flag: 'wx' });

/** Individual exports (maps, exchange parts, converted DOCX). Preflight all names first.
 * @param {Array<[string,string|Uint8Array]>} entries */
export async function writeFiles(entries, overwrite = false) {
  const targets = new Set();
  const plan = entries.map(([path, data]) => {
    const key = path.normalize('NFC').toLowerCase();
    if (targets.has(key)) throw conflict();
    targets.add(key);
    return { path, data, before: checkFile(path, overwrite) };
  });
  const created = [];
  try {
    for (const item of plan) {
      await mkdir(dirname(item.path), { recursive: true, mode: 0o700 });
      const temp = join(dirname(item.path), '.uadm-' + randomUUID());
      await write(temp, item.data);
      item.temp = temp;
    }
    for (const item of plan) {
      if (identity(item.path) !== item.before) throw conflict();
      if (item.before) {
        const previous = item.temp + '.old';
        renameSync(item.path, previous);
        item.previous = previous;
      }
      created.push(item);
      renameSync(item.temp, item.path);
      item.temp = null;
    }
  } catch (error) {
    for (const item of created.reverse()) {
      if (!item.temp) unlinkSync(item.path);
      if (item.previous) renameSync(item.previous, item.path);
    }
    throw error;
  } finally {
    for (const item of plan) if (item.temp) await rm(item.temp, { force: true });
  }
  for (const item of plan) if (item.previous) unlinkSync(item.previous);
}

function inspectFolder(folder, names, overwrite) {
  const info = lstatSync(folder, { throwIfNoEntry: false });
  if (!info) return null;
  if (!info.isDirectory() || !owned(info)) throw conflict();
  const contents = readdirSync(folder);
  if (contents.some(name => !names.includes(name))) throw conflict();
  const files = names.map(name => checkFile(join(folder, name), overwrite));
  return JSON.stringify([identity(folder), files]);
}

// Rename complete directories, never individual members of a document pair.
// Keep the old directory until the new one has reached its final name.
function publish(folder, stage, names, before, guard) {
  if (inspectFolder(folder, names, true) !== before) throw conflict();
  if (!guard()) throw new DocError('doc-mismatch', '문서가 바뀌어 저장을 중지했습니다.');
  const previous = stage + '.old';
  if (before) renameSync(folder, previous);
  try {
    renameSync(stage, folder);
  } catch (error) {
    if (before) renameSync(previous, folder);
    throw error;
  }
  if (before) {
    for (const name of names) {
      const path = join(previous, name);
      if (lstatSync(path, { throwIfNoEntry: false })) unlinkSync(path);
    }
    rmdirSync(previous);
  }
}

async function directoryVersion(folder, files, overwrite, guard = () => true) {
  const names = Object.keys(files);
  const before = inspectFolder(folder, names, overwrite);
  await mkdir(dirname(folder), { mode: 0o700, recursive: true });
  const stage = await mkdtemp(join(dirname(folder), '.uadm-'));
  try {
    for (const [name, data] of Object.entries(files)) await write(join(stage, name), data);
    publish(folder, stage, names, before, guard);
    return folder;
  } catch (error) {
    await rm(stage, { recursive: true, force: true });
    throw error;
  }
}

/** @param {string} out @param {string} name @param {object} result @param {boolean} overwrite */
export async function savePair(out, name, result, overwrite = false) {
  name = safeFileName(documentTitle(name), 'document');
  if (!name || basename(name) !== name || /^\.+$/.test(name)) throw invalid();
  const base = name + (result.final ? '' : '-초안');
  const hwpx = base + '.hwpx';
  const docx = base + '.docx';
  const files = { [hwpx]: result.hwpx };
  if (result.docx) files[docx] = result.docx;
  const info = lstatSync(out, { throwIfNoEntry: false });
  if (info && !info.isDirectory()) throw conflict();
  // The caller owns --out. Only the pair's own child directory may be replaced.
  for (const key of [hwpx, docx]) checkFile(join(out, key), overwrite);
  const folder = join(out, base);
  await directoryVersion(folder, files, overwrite);
  return { hwpx: join(folder, hwpx), docx: result.docx ? join(folder, docx) : null };
}

function timestamp(ms) {
  const now = new Date(ms);
  return new Date(ms - now.getTimezoneOffset() * 60000).toISOString().slice(0, 19)
    .replace(/[-:]/g, '').replace('T', '-');
}

/** @param {{dir?:string,env?:NodeJS.ProcessEnv,home?:string,now?:()=>number}} options */
export async function openStore({ dir, env = process.env, home = env.HOME, now = Date.now } = {}) {
  const specified = dir || env.UADM_DATA_DIR;
  let root;
  try {
    root = await prepareFolder(specified || dataFolder({ ...env, HOME: home }));
  } catch (error) {
    if (specified || error.code === 'usage') throw error;
    root = await prepareFolder(join(env.TMPDIR || tmpdir(), 'ultra-ai-doc-maker-docs-' + (owner ?? 'local')));
  }
  let tail = Promise.resolve();
  async function save(id, version, guard) {
    if (typeof id !== 'string' || !/^[a-z0-9]{8,32}$/.test(id)) throw invalid();
    if (await privateFolder(root) !== root) throw invalid();
    const { result, model, rev } = version;
    const checks = {
      rev, final: result.final, reasons: result.reasons, findings: result.findings, ...docxIssue(result),
      fixes: result.fixes, ...editsOf(version), human: result.human, questions: result.questions,
    };
    const files = {
      'model.ndjson': serializeModel(model),
      'document.hwpx': result.hwpx,
      'checks.json': JSON.stringify(checks, null, 2) + '\n',
    };
    if (result.docx) files['document.docx'] = result.docx;
    // More than one revision can finish within the same wall-clock second.
    let ms = now();
    let folder = join(root, timestamp(ms) + '-' + id);
    while (lstatSync(folder, { throwIfNoEntry: false })) {
      ms += 1000;
      folder = join(root, timestamp(ms) + '-' + id);
    }
    return directoryVersion(folder, files, false, guard);
  }
  return {
    dir: root,
    save(id, version, guard) {
      const task = tail.then(() => save(id, version, guard));
      tail = task.catch(() => undefined);
      return task;
    },
    flush: () => tail,
  };
}
