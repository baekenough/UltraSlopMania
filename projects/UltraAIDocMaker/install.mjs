#!/usr/bin/env node
// Adapted from UltraAISlide install.mjs.
// Installs the ultra-ai-doc-maker skill folder for Claude Desktop (Code tab) and Codex in the ChatGPT app,
// or packs it as a ZIP file for the skill upload of Claude Desktop.
// It installs no npm packages. The skill's own command `setup` does that, after consent.
//
// Safety rules:
// - Everything is planned and printed first. One conflict means that nothing is changed.
// - All work happens on real paths. In project scope only the project's own two skills folders count.
// - A link is ours only if it points directly to this skill folder. A copy is ours only if its
//   manifest is valid, names this very location, and matches every entry in the folder.
// - Three phases. The plan also checks that everything to be deleted can be deleted. The change only
//   renames and creates, so that every step can be undone; old copies are set aside, complete.
//   Deleting them comes last: a failure there leaves a folder behind, but does not undo the result.
// - Files are deleted one by one from the verified list, never recursively.
// - An installed copy must be able to read its form catalogue and to accept a small document,
//   or everything is undone. Without the npm packages the check ends where `setup` is needed.
// Assumption: no other program changes the skills folders while the installer runs. The checks
// catch many such changes, but path-based file calls cannot rule them out.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { deflateRawSync } from 'node:zlib';

const SKILL = 'ultra-ai-doc-maker';
const INSTALLER = 'UltraAIDocMaker install.mjs';
const MANIFEST = '.ultra-ai-doc-maker-install.json';
const SOURCE = findSource();
const APPS = {
  claude: { label: 'Claude Desktop 코드 탭', dir: '.claude' },
  codex: { label: 'ChatGPT 앱의 Codex', dir: '.agents' },
};
const NOT_SHIPPED = new Set(['.DS_Store', '.git', 'node_modules', MANIFEST]);
const CORE_FILES = ['SKILL.md', 'scripts/ultra-ai-doc-maker.mjs']; // every version of the skill has these
// Files that no import names. Everything else follows from the imports, see missingFiles().
const REQUIRED_FILES = [
  ...CORE_FILES,
  'LICENSE',
  'agents/openai.yaml',
  'references/model.md',
  'references/live.md',
  'references/commands.md',
  'references/forms.md',
  'references/style.md',
  'references/rules.md',
  'runtime/bundle.json',
  'runtime/package.json',
  'runtime/package-lock.json',
  'data/rules.json',
  'data/style.json',
  'data/institutions.json',
  'data/forms.ndjson',
  'data/exchange/NOTICE.md',
  'data/files/notices/part-a.md',
  'data/files/notices/part-b.md',
  'data/files/notices/part-c.md',
  'ui/index.html',
  'ui/fonts/PretendardVariable.woff2',
  'ui/fonts/LICENSE.txt',
  'lib/fonts/files.json',
  'lib/fonts/files/GothicA1-Black.ttf',
  'lib/fonts/files/NanumGothic-Bold.ttf',
  'lib/fonts/files/NanumGothic-Regular.ttf',
  'lib/fonts/files/NanumMyeongjo-Bold.ttf',
  'lib/fonts/files/NanumMyeongjo-Regular.ttf',
  'lib/fonts/files/OFL-GothicA1.txt',
  'lib/fonts/files/OFL-NanumGothic.txt',
  'lib/fonts/files/OFL-NanumMyeongjo.txt',
];
const MAX_FILES = 200;
const MAX_ZIP_FILES = 5000;
const MAX_BYTES = 25 * 1024 * 1024;
const MAX_ZIP = 30_000_000;
const MAX_FILE = 30 * 1024 * 1024;

const HELP = `UltraAIDocMaker 설치 도구

사용법: node install.mjs --target <claude|codex|all> [옵션]
        node install.mjs --zip <파일.zip>

  --target claude|codex|all   설치할 앱
  --scope user|project        user는 내 계정 전체, project는 한 프로젝트 (기본값 user)
  --project <폴더>            --scope project일 때 대상 프로젝트 폴더
  --mode link|copy            link는 이 폴더를 연결, copy는 파일을 복사 (기본값 link)
  --zip <파일.zip>            스킬 업로드용 ZIP 파일 만들기 (예: Claude Desktop 채팅과 Cowork)
                              필요한 패키지가 들어 있어 따로 설치할 필요가 없습니다.
  --uninstall                 이 도구로 설치한 것만 제거
  --dry-run                   바꾸지 않고 할 일만 출력
  --help                      이 도움말

이 스킬 폴더를 직접 가리키는 링크와, 설치한 뒤 내용과 위치가 그대로인 복사본만 제거하거나 바꿉니다.
복사본에 .DS_Store 같은 파일이 하나라도 생겼으면 멈추고 그 이름을 알려 줍니다.
실행하는 동안 다른 프로그램이 스킬 폴더를 바꾸지 않는다고 가정합니다.
폴더 설치 시에는 패키지를 복사하지 않습니다. 설치한 뒤 스킬의 setup 명령이 동의를 받고 설치합니다.
ZIP을 만들 때는 이미 설치된 패키지를 사용합니다.

종료 코드: 0 성공, 1 충돌 또는 실패, 2 잘못된 사용법`;

class UsageError extends Error {}
class InstallError extends Error {}

// ---------------------------------------------------------------- options

function argumentError(error) {
  const quoted = /'([^']*)'/.exec(error.message)?.[1] ?? '';
  const option = /--?[^ =<,]+/.exec(quoted)?.[0] ?? quoted;
  switch (error.code) {
    case 'ERR_PARSE_ARGS_UNKNOWN_OPTION':
      return new UsageError(`알 수 없는 옵션입니다: ${option}`);
    case 'ERR_PARSE_ARGS_UNEXPECTED_POSITIONAL':
      return new UsageError(`옵션 없이 쓴 값이 있습니다: ${quoted}`);
    case 'ERR_PARSE_ARGS_INVALID_OPTION_VALUE':
      if (/does not take/.test(error.message)) return new UsageError(`값을 받지 않는 옵션입니다: ${option}`);
      return new UsageError(`옵션에 값이 필요합니다: ${option}`);
    default:
      return new UsageError('옵션을 읽지 못했습니다.');
  }
}

function readOptions(argv) {
  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      strict: true,
      allowPositionals: false,
      options: {
        target: { type: 'string' },
        scope: { type: 'string' },
        project: { type: 'string' },
        mode: { type: 'string' },
        zip: { type: 'string' },
        uninstall: { type: 'boolean', default: false },
        'dry-run': { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
      },
    }));
  } catch (error) {
    throw argumentError(error);
  }
  const oneOf = (name, allowed) => {
    if (values[name] !== undefined && !allowed.includes(values[name])) {
      throw new UsageError(`--${name} 값은 ${allowed.join(', ')} 중 하나여야 합니다.`);
    }
  };
  oneOf('target', ['claude', 'codex', 'all']);
  oneOf('scope', ['user', 'project']);
  oneOf('mode', ['link', 'copy']);
  const scope = values.scope ?? 'user';
  if (values.help || argv.length === 0) return { help: true };
  if (!values.target && values.zip === undefined) throw new UsageError('--target 또는 --zip이 필요합니다.');
  if (!values.target && (values.scope || values.project !== undefined || values.mode)) {
    throw new UsageError('--scope, --project, --mode는 --target과 함께 써야 합니다.');
  }
  if (scope === 'project' && !values.project) throw new UsageError('--scope project에는 --project <폴더>가 필요합니다.');
  if (scope === 'user' && values.project !== undefined) throw new UsageError('--project는 --scope project와 함께 써야 합니다.');
  if (values.uninstall && values.zip !== undefined) throw new UsageError('--uninstall과 --zip은 함께 쓸 수 없습니다.');
  if (values.uninstall && values.mode) throw new UsageError('--uninstall에는 --mode가 필요하지 않습니다.');
  if (values.zip !== undefined && !values.zip.toLowerCase().endsWith('.zip')) {
    throw new UsageError('--zip 파일 이름은 .zip으로 끝나야 합니다.');
  }
  return {
    help: false,
    apps: !values.target ? [] : values.target === 'all' ? Object.keys(APPS) : [values.target],
    scope,
    project: values.project,
    mode: values.mode ?? 'link',
    zip: values.zip,
    uninstall: values.uninstall,
    dryRun: values['dry-run'],
  };
}

// ---------------------------------------------------------------- paths and folders

function orNull(read) {
  try {
    return read();
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
    throw error;
  }
}
const lstatOrNull = (file) => orNull(() => fs.lstatSync(file));

/** Real path of the skill folder, or where it should be if it is gone. */
function findSource() {
  const base = fs.realpathSync.native(path.dirname(fileURLToPath(import.meta.url)));
  const folder = path.join(base, 'skills', SKILL);
  return orNull(() => fs.realpathSync.native(folder)) ?? folder;
}

/** Compares folders, not path texts: on many disks 'Skills' and 'skills' are the same folder. A link is not its target. */
function samePlace(one, other) {
  if (one === other) return true;
  const [a, b] = [one, other].map((folder) => orNull(() => fs.lstatSync(folder, { bigint: true })));
  return a !== null && b !== null && a.dev === b.dev && a.ino === b.ino;
}

function isInside(child, folder) {
  for (let dir = child; ; dir = path.dirname(dir)) {
    if (samePlace(dir, folder)) return true;
    if (path.dirname(dir) === dir) return false;
  }
}

/**
 * Real path of a folder that may not exist yet. Finds broken links, files in the way and
 * missing write permission before anything is changed.
 * @returns {{real:string|null, problem:string|null}} real is null when the folder cannot exist
 */
function resolveFolder(folder) {
  const missing = [];
  let existing = path.resolve(folder);
  while (!lstatOrNull(existing)) {
    missing.unshift(path.basename(existing));
    existing = path.dirname(existing);
  }
  const base = orNull(() => fs.realpathSync(existing));
  if (base === null) return { real: null, problem: `상위 폴더가 끊어진 링크입니다: ${existing}` };
  if (!fs.statSync(base).isDirectory()) return { real: null, problem: `폴더가 있어야 할 자리에 파일이 있습니다: ${existing}` };
  const real = path.join(base, ...missing);
  try {
    fs.accessSync(base, fs.constants.W_OK | fs.constants.X_OK);
  } catch {
    return { real, problem: `쓰기 권한이 없는 폴더입니다: ${base}` };
  }
  return { real, problem: null };
}

/** Lists a folder without following links. All paths are relative and use '/'. */
function walk(root, ignore = new Set()) {
  const found = { files: [], dirs: [], others: [] };
  const visit = (relativeDir) => {
    for (const entry of fs.readdirSync(path.join(root, relativeDir), { withFileTypes: true })) {
      if (ignore.has(entry.name)) continue;
      const relative = relativeDir ? `${relativeDir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        found.dirs.push(relative);
        visit(relative);
      } else if (entry.isFile()) found.files.push(relative);
      else found.others.push(relative);
    }
  };
  visit('');
  for (const list of Object.values(found)) list.sort();
  return found;
}

const sha256 = (data) => createHash('sha256').update(data).digest('hex');

function shorten(names) {
  const shown = names.slice(0, 5).join(', ');
  return names.length > 5 ? `${shown} 외 ${names.length - 5}개` : shown;
}

const isSafeName = (name) =>
  name !== MANIFEST && !/[\\\0]/.test(name) && !/^[A-Za-z]:/.test(name) &&
  name.split('/').every((part) => part !== '' && part !== '.' && part !== '..');

/** Files that are required or named by an import, a script, a style sheet or a form map, but do not exist. */
function missingFiles(source) {
  const names = new Set(source.map((file) => file.name));
  const needed = new Set(REQUIRED_FILES);
  const reference = /(?:\bfrom\s*|\bimport\s*\(?\s*|\bnew URL\(\s*|\b(?:src|href)=)(['"`])(\.{0,2}\/[^'"`\n]*[^'"`\n/])\1/g;
  for (const file of source) {
    const form = /^data\/maps\/(F\d{4})\.json$/.exec(file.name)?.[1];
    if (form && !names.has(`data/files/${form}.hwp`)) needed.add(`data/files/${form}.hwpx`);
    if (!/\.(?:mjs|js|html)$/.test(file.name)) continue;
    for (const [, , target] of file.data.toString('utf8').matchAll(reference)) {
      if (/^\/deps\/|^\.\.\/deps\//.test(target)) continue; // the server takes these from the npm packages
      needed.add(target.startsWith('/') ? target.slice(1) : path.posix.join(path.posix.dirname(file.name), target));
    }
  }
  return [...needed].filter((name) => !names.has(name)).sort();
}

function readSource() {
  if (!lstatOrNull(SOURCE)?.isDirectory()) throw new InstallError(`스킬 폴더를 찾지 못했습니다: ${SOURCE}`);
  const { files, others, dirs } = walk(SOURCE, NOT_SHIPPED);
  if (dirs.includes('runtime/bundle') || files.includes('runtime/BUNDLE-LICENCES.md')) {
    throw new InstallError('패키지가 없는 저장소의 스킬 폴더에서 실행하십시오.');
  }
  if (others.length > 0) throw new InstallError(`스킬 폴더에 일반 파일이 아닌 항목이 있습니다: ${shorten(others)}`);
  const unsafe = files.filter((name) => !isSafeName(name));
  if (unsafe.length > 0) throw new InstallError(`스킬 폴더에 설치할 수 없는 파일 이름이 있습니다: ${shorten(unsafe)}`);
  const source = files.map((name) => {
    const data = fs.readFileSync(path.join(SOURCE, name));
    return { name, data, hash: sha256(data) };
  });
  const missing = missingFiles(source);
  if (missing.length > 0) throw new InstallError(`스킬 폴더에 필요한 파일이 없습니다: ${shorten(missing)}`);
  if (source.length >= MAX_FILES || source.reduce((sum, file) => sum + file.data.length, 0) >= MAX_BYTES) {
    throw new InstallError('스킬 원본 폴더는 25 MiB 미만, 파일 200개 미만이어야 합니다.');
  }
  return source;
}

const SAMPLE_DOCUMENT = [
  { t: 'doc', type: 'report', title: '설치 확인', institution: { name: '가온시', id: null, kind: 'local' } },
  { t: 'heading', id: 'b1', level: 1, text: '확인 내용' },
  { t: 'para', id: 'b2', text: '두 파일을 만듦' },
  { t: 'meta', summary: '설치 확인', keywords: ['설치'] },
  { t: 'end' },
].map((line) => JSON.stringify(line)).join('\n');

/**
 * Reads the catalogue and makes a small document with the skill in `folder`. The result goes to a temporary folder and
 * is deleted. If the npm packages are missing or the user's data folder is not private, the program says so after it has
 * accepted the document: that is enough here, `setup` and `doctor` deal with the rest.
 */
function checkSkill(folder) {
  const temporary = fs.mkdtempSync(path.join(tmpdir(), `${SKILL}-check-`));
  const made = path.join(temporary, 'check');
  const files = ['check.hwpx', 'check.docx'].map((name) => path.join(made, name));
  const run = (args, input) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [path.join(folder, CORE_FILES[1]), ...args, '--json'],
      { cwd: temporary, input, encoding: 'utf8', timeout: 60_000 });
    let result = null;
    try {
      result = JSON.parse(stdout);
    } catch {
      // Reported below together with the exit code.
    }
    return { status, result, reason: (stderr ?? '').trim().split('\n').at(-1) };
  };
  try {
    const search = run(['forms', 'search', 'F0620']);
    const build = run(['build', '-', '--out', temporary, '--name', 'check'], SAMPLE_DOCUMENT);
    const complete = build.status === 0 && build.result?.final === true && files.every((file) => lstatOrNull(file));
    const accepted = ['not-set-up', 'denied'].includes(build.result?.error?.code);
    if (search.status === 0 && search.result?.untrusted?.length === 1 && (complete || accepted)) return;
    const reason = search.status === 0 ? build.reason : search.reason;
    throw new InstallError(`스킬로 확인용 문서를 만들지 못했습니다: ${folder}${reason ? `\n${reason}` : ''}`);
  } finally {
    for (const file of files) if (lstatOrNull(file)) fs.unlinkSync(file);
    if (lstatOrNull(made)) fs.rmdirSync(made);
    fs.rmdirSync(temporary);
  }
}

// ---------------------------------------------------------------- ownership

// The digest catches damaged and hand-written manifests. It is no protection against deliberate forgery.
function manifestDigest(dest, files) {
  return sha256(JSON.stringify([INSTALLER, dest, Object.keys(files).sort().map((name) => [name, files[name]])]));
}

const MANIFEST_FIELDS = 'app,dest,digest,files,installer,schema';

function buildManifest(dest, source) {
  const files = Object.fromEntries(source.map((file) => [file.name, file.hash]));
  return { schema: 1, app: SKILL, installer: INSTALLER, dest, files, digest: manifestDigest(dest, files) };
}

/** Reads the manifest of a copy. Returns null unless it is complete and unaltered. */
function readManifest(dir) {
  const file = path.join(dir, MANIFEST);
  if (!lstatOrNull(file)?.isFile()) return null;
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
  if (typeof manifest !== 'object' || manifest === null || Object.keys(manifest).sort().join() !== MANIFEST_FIELDS) return null;
  const { files } = manifest;
  if (manifest.schema !== 1 || manifest.app !== SKILL || manifest.installer !== INSTALLER) return null;
  if (typeof manifest.dest !== 'string' || typeof files !== 'object' || files === null || Array.isArray(files)) return null;
  if (!Object.entries(files).every(([name, hash]) => isSafeName(name) && /^[0-9a-f]{64}$/.test(hash))) return null;
  if (!CORE_FILES.every((name) => Object.hasOwn(files, name))) return null;
  return manifest.digest === manifestDigest(manifest.dest, files) ? manifest : null;
}

/**
 * Checks a copy against its manifest. `dir` may be the copy after it was moved aside; `dest` is where it was installed.
 * @returns {{state:'copy', files:Record<string,string>, dirs:string[]}|{state:'foreign'|'modified', detail:string}}
 */
function verifyCopy(dir, dest) {
  const manifest = readManifest(dir);
  if (!manifest) return { state: 'foreign', detail: '이 도구의 설치 기록이 없거나 올바르지 않은 폴더입니다.' };
  if (manifest.dest !== dest) {
    return { state: 'foreign', detail: `다른 위치에 설치했다가 옮기거나 복사한 폴더입니다. 기록된 위치: ${manifest.dest}` };
  }
  const known = Object.keys(manifest.files);
  const { files, dirs, others } = walk(dir);
  const changed = [
    ...others,
    ...files.filter((name) => name !== MANIFEST && !Object.hasOwn(manifest.files, name)),
    ...known.filter((name) => !files.includes(name) || sha256(fs.readFileSync(path.join(dir, name))) !== manifest.files[name]),
    ...dirs.filter((name) => !known.some((file) => file.startsWith(`${name}/`))),
  ];
  if (changed.length > 0) return { state: 'modified', detail: `설치한 뒤에 바뀌거나 생긴 항목이 있습니다: ${shorten(changed)}` };
  return { state: 'copy', files: manifest.files, dirs };
}

/** Only a link with exactly the text that this installer writes is ours. Windows adds a prefix and a final separator. */
function pointsToSource(link) {
  return fs.readlinkSync(link).replace(/^\\\\\?\\/, '').replace(/(?<=.)[\\/]$/, '') === SOURCE;
}

/** @returns {{state:'absent'|'link'|'copy'|'foreign'|'modified', detail?:string, files?:Record<string,string>, dirs?:string[]}} */
function inspect(dest) {
  const stat = lstatOrNull(dest);
  if (!stat) return { state: 'absent' };
  if (stat.isSymbolicLink()) {
    if (pointsToSource(dest)) return { state: 'link' };
    return { state: 'foreign', detail: `이 스킬 폴더를 직접 가리키지 않는 링크입니다: ${fs.readlinkSync(dest)}` };
  }
  if (!stat.isDirectory()) return { state: 'foreign', detail: '같은 이름의 파일이 있습니다.' };
  return verifyCopy(dest, dest);
}

// ---------------------------------------------------------------- plan

function sameFiles(files, source) {
  return Object.keys(files).length === source.length && source.every((file) => files[file.name] === file.hash);
}

/** The managed copy that contains this folder, or null. */
function enclosingCopy(folder) {
  for (let dir = folder; ; dir = path.dirname(dir)) {
    if (lstatOrNull(path.join(dir, MANIFEST))) return dir;
    if (path.dirname(dir) === dir) return null;
  }
}

/** First folder of a copy whose entries cannot be deleted, or null. */
function lockedFolder(copy, dirs) {
  for (const folder of [copy, ...dirs.map((name) => path.join(copy, name))]) {
    try {
      fs.accessSync(folder, fs.constants.W_OK | fs.constants.X_OK);
    } catch {
      return folder;
    }
  }
  return null;
}

function planTargets(options, source) {
  if (options.apps.length === 0) return [];
  const project = options.scope === 'project';
  const base = path.resolve(project ? options.project : homedir());
  const realBase = orNull(() => fs.realpathSync(base));
  if (realBase === null || !fs.statSync(realBase).isDirectory()) throw new InstallError(`대상 폴더를 찾지 못했습니다: ${base}`);

  const isLink = (file) => lstatOrNull(file)?.isSymbolicLink() ?? false;
  const ownFolders = Object.values(APPS)
    .map(({ dir }) => path.join(realBase, dir, 'skills'))
    .filter((folder) => !isLink(folder) && !isLink(path.dirname(folder)));
  const seen = [];
  return options.apps.map((app) => {
    const { label, dir } = APPS[app];
    const folder = path.join(base, dir, 'skills');
    const dest = path.join(folder, SKILL);
    const { real: parent, problem } = resolveFolder(folder);
    if (parent === null) return { label, dest, real: dest, action: 'conflict', text: problem };

    const real = path.join(parent, SKILL);
    const step = (action, text, state = 'absent') => ({ label, dest, folder, parent, real, state, action, text });
    if (project && !ownFolders.some((own) => samePlace(own, parent))) {
      return step('conflict', '상위 폴더가 다른 위치로 연결된 링크입니다. 프로젝트에는 .claude/skills와 .agents/skills에만 설치하고 제거합니다.');
    }
    if (seen.some((other) => samePlace(path.dirname(other), parent))) return step('none', '앞의 대상과 같은 폴더이므로 건너뜁니다.');
    if (isInside(real, SOURCE)) return step('conflict', '스킬 원본 폴더 안에는 설치할 수 없습니다.');
    const outer = enclosingCopy(parent) ?? seen.find((other) => isInside(real, other) || isInside(other, real));
    if (outer) return step('conflict', `다른 설치 위치와 겹칩니다: ${outer}`);
    seen.push(real);

    const { state, detail, files, dirs } = inspect(real);
    if (state === 'foreign' || state === 'modified') return step('conflict', detail);
    if (options.uninstall && state === 'absent') return step('none', '설치되어 있지 않습니다.');
    if (problem) return step('conflict', problem);
    const upToDate = !options.uninstall && options.mode === 'copy' && state === 'copy' && sameFiles(files, source);
    if (upToDate) return step('none', '이미 최신 복사본입니다.');
    const locked = state === 'copy' ? lockedFolder(real, dirs) : null;
    if (locked) return step('conflict', `쓰기 권한이 없어 지울 수 없는 폴더입니다: ${locked}`);
    if (options.uninstall) return step('remove', state === 'link' ? '링크를 제거합니다.' : '복사한 파일을 제거합니다.', state);
    if (options.mode === 'link') {
      if (state === 'link') return step('none', '이미 연결되어 있습니다.');
      return step('link', state === 'copy' ? '복사본을 지우고 링크로 바꿉니다.' : `링크를 만듭니다. 원본: ${SOURCE}`, state);
    }
    const text = { absent: '파일을 복사합니다.', link: '링크를 지우고 파일을 복사합니다.', copy: '복사본을 새 파일로 바꿉니다.' };
    return step('copy', `${text[state]} 파일 ${source.length}개`, state);
  });
}

function planZip(options, targets) {
  if (options.zip === undefined) return null;
  const dest = path.resolve(options.zip);
  const folder = path.dirname(dest);
  const { real: parent, problem } = resolveFolder(folder);
  const real = parent === null ? dest : path.join(parent, path.basename(dest));
  const step = (action, text) => ({ label: 'ZIP 파일', dest, folder, parent, real, state: 'absent', action, text });
  if (problem) return step('conflict', problem);
  if (!lstatOrNull(parent)) return step('conflict', '파일을 만들 폴더가 없습니다.');
  if (isInside(real, SOURCE)) return step('conflict', '스킬 원본 폴더 안에는 만들 수 없습니다.');
  if (targets.some((target) => isInside(real, target.real))) {
    return step('conflict', '설치 대상 폴더 안에는 만들 수 없습니다.');
  }
  const copy = enclosingCopy(parent);
  if (copy) return step('conflict', `설치된 스킬 폴더 안에는 만들 수 없습니다: ${copy}`);
  if (lstatOrNull(real)) return step('conflict', '같은 이름의 파일이 있습니다. 다른 이름을 쓰거나 직접 지워 주십시오.');
  return step('zip', '패키지가 들어 있는 스킬 업로드용 ZIP을 만듭니다.');
}

// ---------------------------------------------------------------- changes with undo

/** Stops if the folder or the item in it is no longer what the plan saw. */
function recheck(step) {
  const now = resolveFolder(step.folder);
  if (now.problem || now.real !== step.parent) throw new InstallError(`계획한 뒤에 폴더가 바뀌었습니다: ${step.folder}`);
  const state = step.action === 'zip' ? (lstatOrNull(step.real) ? 'foreign' : 'absent') : inspect(step.real).state;
  if (state !== step.state) throw new InstallError(`계획한 뒤에 대상이 바뀌었습니다: ${step.real}`);
}

function makeFolder(dir, undo) {
  if (lstatOrNull(dir)) return;
  makeFolder(path.dirname(dir), undo);
  fs.mkdirSync(dir);
  undo.push([dir, () => fs.rmdirSync(dir)]);
}

function writeNewFile(file, data, undo) {
  const handle = fs.openSync(file, 'wx'); // never overwrites
  undo.push([file, () => fs.unlinkSync(file)]);
  try {
    fs.writeFileSync(handle, data);
  } finally {
    fs.closeSync(handle);
  }
}

function move(from, to, undo) {
  if (lstatOrNull(to)) throw new InstallError(`임시로 쓸 이름이 이미 있습니다: ${to}`);
  fs.renameSync(from, to);
  undo.push([to, () => {
    if (lstatOrNull(from)) throw new InstallError('원래 자리에 다른 항목이 있습니다.');
    fs.renameSync(to, from);
  }]);
}

function applyTarget(step, source, undo, aside) {
  recheck(step);
  if (step.action !== 'remove') makeFolder(step.parent, undo);
  const staging = path.join(step.parent, `.${SKILL}.new-${process.pid}`);
  if (step.action === 'copy') {
    fs.mkdirSync(staging);
    undo.push([staging, () => fs.rmdirSync(staging)]);
    for (const file of source) {
      const target = path.join(staging, file.name);
      makeFolder(path.dirname(target), undo);
      writeNewFile(target, file.data, undo);
    }
    writeNewFile(path.join(staging, MANIFEST), `${JSON.stringify(buildManifest(step.real, source), null, 2)}\n`, undo);
  }
  if (step.state !== 'absent') {
    const old = path.join(step.parent, `.${SKILL}.old-${process.pid}`);
    move(step.real, old, undo);
    aside.push({ old, step });
  }
  if (step.action === 'copy') move(staging, step.real, undo);
  if (step.action === 'link') {
    fs.symlinkSync(SOURCE, step.real, 'junction'); // the type only matters on Windows
    undo.push([step.real, () => {
      if (!pointsToSource(step.real)) throw new InstallError('링크가 바뀌었습니다.');
      fs.unlinkSync(step.real);
    }]);
  }
}

/** The result must be where the user expects it, not only where the plan has put it. */
function verifyResult(step) {
  const parent = resolveFolder(step.folder).real;
  const expected = { link: 'link', copy: 'copy', remove: 'absent' }[step.action];
  const correct = parent === step.parent && (step.action === 'zip' ? lstatOrNull(step.real)?.isFile() : inspect(step.real).state === expected);
  if (!correct) throw new InstallError(`계획한 위치에서 결과를 찾지 못했습니다: ${step.dest}`);
}

/** Verifies an item that was moved aside. Nothing has been deleted at this point. */
function verifyAside({ old, step }) {
  let found;
  if (step.state === 'copy') found = verifyCopy(old, step.real);
  else if (lstatOrNull(old)?.isSymbolicLink() && pointsToSource(old)) found = { state: 'link' };
  else found = { state: 'modified', detail: '링크가 바뀌었습니다.' };
  if (found.state !== step.state) throw new InstallError(`${step.dest}: ${found.detail}`);
  return found;
}

/** Deletes exactly the verified entries. An unexpected entry makes rmdir fail and stays where it is. */
function deleteAside({ old, step }, found) {
  if (step.state === 'link') {
    fs.unlinkSync(old);
    return;
  }
  for (const [name, hash] of Object.entries(found.files)) {
    const file = path.join(old, name);
    if (!fs.lstatSync(file).isFile() || sha256(fs.readFileSync(file)) !== hash) {
      throw new InstallError(`지우는 동안 바뀐 파일이 있어 멈췄습니다: ${file}`);
    }
    fs.unlinkSync(file);
  }
  fs.unlinkSync(path.join(old, MANIFEST));
  for (const name of [...found.dirs].reverse()) fs.rmdirSync(path.join(old, name));
  fs.rmdirSync(old);
}

function rollBack(undo) {
  const left = [];
  for (const [file, revert] of undo.reverse()) {
    try {
      revert();
    } catch {
      left.push(`- ${file}`);
    }
  }
  if (left.length === 0) return '모든 변경을 되돌렸습니다. 설치 상태는 실행하기 전과 같습니다.';
  return `되돌리지 못한 항목이 있습니다. 직접 확인해 주십시오.\n${left.join('\n')}`;
}

function applyAll(steps, source, zipFiles) {
  const undo = []; // [path, how to undo], undone from the last to the first
  const aside = [];
  let verified;
  try {
    if (steps.some((step) => step.action === 'link' || step.action === 'zip')) checkSkill(SOURCE);
    for (const step of steps) {
      if (step.action === 'zip') {
        recheck(step);
        writeNewFile(step.real, buildZip(zipFiles), undo);
      } else applyTarget(step, source, undo, aside);
    }
    for (const step of steps) if (step.action === 'copy') checkSkill(step.real);
    steps.forEach(verifyResult);
    verified = aside.map(verifyAside);
  } catch (error) {
    console.error(describe(error));
    console.error(rollBack(undo));
    return 1;
  }

  // Everything is in place now. What follows only tidies up and cannot change the result.
  const left = [];
  aside.forEach((item, index) => {
    try {
      deleteAside(item, verified[index]);
    } catch (error) {
      left.push(`- ${item.old}\n  ${describe(error)}`);
    }
  });
  if (left.length > 0) {
    console.error(`주의: 요청한 변경은 끝났지만 이전 파일을 다 지우지 못했습니다. 남은 폴더를 확인한 뒤 직접 지워 주십시오.\n${left.join('\n')}`);
  }
  return 0;
}

// ---------------------------------------------------------------- ZIP

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
  return value >>> 0;
});

function crc32(data) {
  let crc = 0xffffffff;
  for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** Plain ZIP with the skill folder as its root. The fixed date makes equal input give equal output. */
function buildZip(source) {
  const date = ((2026 - 1980) << 9) | (1 << 5) | 1;
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const file of source) {
    const name = Buffer.from(`${SKILL}/${file.name}`, 'utf8');
    const packed = deflateRawSync(file.data, { level: 6 });
    const stored = packed.length >= file.data.length;
    const body = stored ? file.data : packed;
    const common = Buffer.alloc(26); // fields shared by the local and the central header
    common.writeUInt16LE(20, 0); // version needed
    common.writeUInt16LE(0x0800, 2); // UTF-8 names
    common.writeUInt16LE(stored ? 0 : 8, 4);
    common.writeUInt16LE(date, 8); // the time at offset 6 stays 0
    common.writeUInt32LE(crc32(file.data), 10);
    common.writeUInt32LE(body.length, 14);
    common.writeUInt32LE(file.data.length, 18);
    common.writeUInt16LE(name.length, 22);
    locals.push(Buffer.from('PK\x03\x04', 'latin1'), common, name, body);

    const tail = Buffer.alloc(14); // comment length, disk, attributes, offset
    tail.writeUInt32LE((0o100644 << 16) >>> 0, 6);
    tail.writeUInt32LE(offset, 10);
    centrals.push(Buffer.from('PK\x01\x02', 'latin1'), Buffer.from([20, 3]), common, tail, name);
    offset += 4 + common.length + name.length + body.length;
  }
  const central = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.write('PK\x05\x06', 0, 'latin1');
  end.writeUInt16LE(source.length, 8);
  end.writeUInt16LE(source.length, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(offset, 16);
  if (offset + central.length + end.length >= MAX_ZIP) {
    throw new InstallError('ZIP 파일 크기는 30,000,000바이트 미만이어야 합니다.');
  }
  return Buffer.concat([...locals, central, end]);
}

// ---------------------------------------------------------------- main

function describe(error) {
  if (error instanceof UsageError || error instanceof InstallError) return error.message;
  const denied = '권한이 없습니다. 폴더의 쓰기 권한을 확인해 주십시오.';
  const reasons = {
    EACCES: denied,
    EPERM: denied,
    EROFS: '읽기 전용 디스크입니다. 다른 위치를 골라 주십시오.',
    ENOSPC: '디스크 공간이 부족합니다. 공간을 확보해 주십시오.',
    EEXIST: '같은 이름의 항목이 이미 있습니다. 다른 프로그램이 만들었는지 확인해 주십시오.',
    ENOENT: '파일이나 폴더가 없습니다. 실행하는 동안 옮기거나 지웠는지 확인해 주십시오.',
    ENOTDIR: '폴더가 있어야 할 자리에 파일이 있습니다.',
    ENOTEMPTY: '예상하지 못한 항목이 있어 폴더를 지우지 않았습니다.',
    EBUSY: '다른 프로그램이 사용 중입니다. 앱을 닫고 다시 실행해 주십시오.',
    ELOOP: '링크가 서로를 가리켜 경로를 찾을 수 없습니다.',
  };
  const reason = reasons[error.code] ?? `예상하지 못한 오류입니다. 오류 코드: ${error.code ?? error.name}`;
  return error.path ? `${reason} 경로: ${error.path}` : reason;
}

/** The ZIP is given to others: a note or a key that somebody left in the skill folder must not get into it. */
function checkZipList(source) {
  const list = orNull(() => fs.readFileSync(new URL('./zip-files.txt', import.meta.url), 'utf8'));
  if (list === null) throw new InstallError('ZIP에 넣을 파일 목록이 없습니다: zip-files.txt');
  const expected = new Set(list.split('\n').filter(Boolean));
  const extra = source.map((file) => file.name.normalize('NFC')).filter((name) => !expected.delete(name));
  const problems = [
    extra.length > 0 && `목록에 없는 파일이 스킬 폴더에 있습니다: ${shorten(extra)}`,
    expected.size > 0 && `목록에 있는 파일이 스킬 폴더에 없습니다: ${shorten([...expected])}`,
  ].filter(Boolean);
  if (problems.length > 0) throw new InstallError(`ZIP을 만들 수 없습니다. ${problems.join('\n')}`);
}

async function zipContents(source) {
  checkZipList(source);
  let packages;
  try {
    const { filesForZip } = await import('./skills/ultra-ai-doc-maker/lib/setup/runtime.mjs');
    packages = filesForZip();
  } catch (error) {
    const why = ['not-set-up', 'denied'].includes(error.code) ? error.message : '패키지 목록을 읽지 못했습니다.';
    throw new InstallError('ZIP을 만들 수 없습니다. ' + why +
      '\nUADM_RUNTIME_DIR을 확인하고, 설치에 동의하면 다음 명령을 실행하십시오.' +
      '\nnode skills/ultra-ai-doc-maker/scripts/ultra-ai-doc-maker.mjs setup --yes');
  }
  const files = [...source, ...packages];
  if (files.length >= MAX_ZIP_FILES || files.some(file => file.data.length > MAX_FILE)) {
    throw new InstallError('ZIP에는 파일 5,000개 미만, 파일 하나에 30 MiB까지 넣을 수 있습니다.');
  }
  return files;
}

async function main(argv) {
  const options = readOptions(argv);
  if (options.help) {
    console.log(HELP);
    return 0;
  }
  const source = options.uninstall ? null : readSource(); // removal works without the source
  const targets = planTargets(options, source);
  const zip = planZip(options, targets);
  const steps = zip ? [...targets, zip] : targets;

  console.log(options.dryRun ? '할 일입니다. 미리 보기이므로 아무것도 바꾸지 않습니다.' : '할 일입니다.');
  for (const step of steps) {
    console.log(`- ${step.label}: ${step.dest}`);
    if (step.real !== step.dest) console.log(`  실제 위치: ${step.real}`);
    console.log(`  ${step.action === 'conflict' ? '충돌: ' : ''}${step.text}`);
  }
  if (steps.some((step) => step.action === 'conflict')) {
    console.error('충돌이 있어 아무것도 바꾸지 않았습니다. 해당 항목을 직접 확인해 주십시오.');
    return 1;
  }
  const zipFiles = zip ? await zipContents(source) : null;
  if (options.dryRun) return 0;

  const work = steps.filter((step) => step.action !== 'none');
  if (work.length === 0) {
    console.log('바꿀 것이 없습니다.');
    return 0;
  }
  // The work is synchronous, so an empty handler lets it finish or roll back before the process ends.
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => {});
  const code = applyAll(work, source, zipFiles);
  if (code !== 0) return code;
  console.log('완료했습니다.');
  if (work.some((step) => step.action === 'link' || step.action === 'copy')) {
    console.log('앱에 스킬이 보이지 않으면 앱을 다시 시작해 주십시오.');
    console.log('처음 문서를 만들 때 스킬이 필요한 npm 패키지를 알리고 설치해도 되는지 묻습니다.');
  }
  return 0;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  console.error(describe(error));
  if (error instanceof UsageError) console.error('도움말: node install.mjs --help');
  process.exitCode = error instanceof UsageError ? 2 : 1;
}
