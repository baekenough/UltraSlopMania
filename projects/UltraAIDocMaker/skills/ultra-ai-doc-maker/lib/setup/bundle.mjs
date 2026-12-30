import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DocError } from '../core/types.mjs';

export const bundleError = '스킬 ZIP의 패키지가 없거나 손상되었습니다. 원본 ZIP을 다시 풀거나 새 ZIP을 올리십시오.';
const sha256 = data => createHash('sha256').update(data).digest('hex');

export const overview = 'BUNDLE-LICENCES.md';
/** @param {{packages:object[], files:object[]}} list Content of bundle.json. */
export function licenceOverview({ packages, files }) {
  const lines = ['# Bundled packages', '', 'Paths are relative to runtime/bundle/.', ''];
  for (const { name, version, licence, choice, licences, notes = [], notices = [] } of packages) {
    const used = choice ? ', used here under ' + choice : '';
    lines.push('- ' + name + ' ' + version + ' (' + licence + ')' + used + ' — ' +
      [licences.join(', '), ...notes].filter(Boolean).join('. '));
    for (const path of notices) lines.push('  - ' + path);
  }
  lines.push('', '## Placeholders', '',
    'UltraAIDocMaker made these folders. They stand for packages that are not in this bundle and hold nothing of them.', '');
  for (const { path } of files) if (path.endsWith('/' + stubFile)) lines.push('- ' + path.slice(0, -stubFile.length));
  return Buffer.from(lines.join('\n') + '\n');
}

// kordoc uses these packages only if they are installed. Without a folder of
// the name Node would go on searching above the skill, in NODE_PATH and in the
// home folder. Loading a placeholder fails like loading a missing package, and
// require.resolve, for which it offers nothing, fails as well.
export const absent = Object.freeze(['@huggingface/tokenizers', '@hyzyla/pdfium', 'libheif-js',
  'onnxruntime-node', 'puppeteer-core', 'sharp', 'zxing-wasm']);
const stubFile = 'absent.mjs';

/** @returns {Array<{path:string, data:Buffer}>} */
export function stubs() {
  const only = { import: './' + stubFile };
  const manifest = JSON.stringify({
    description: 'Placeholder made by UltraAIDocMaker for a package that is not in this bundle.',
    private: true, type: 'module', exports: { '.': only, './*': only },
  }, null, 2) + '\n';
  return absent.flatMap(name => {
    const code = '// Placeholder made by UltraAIDocMaker.\n' +
      "throw Object.assign(new Error('" + name + " is not in this bundle'), { code: 'ERR_MODULE_NOT_FOUND' });\n";
    return [[stubFile, code], ['package.json', manifest]]
      .map(([file, text]) => ({ path: 'node_modules/' + name + '/' + file, data: Buffer.from(text) }));
  });
}

function damaged() {
  return new DocError('not-set-up', bundleError);
}

function regularFile(path, size) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size !== size) throw damaged();
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const actual = fstatSync(fd);
    if (!actual.isFile() || actual.nlink !== 1 || actual.size !== size ||
        actual.dev !== stat.dev || actual.ino !== stat.ino) throw damaged();
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
}

// Extra files can shadow e.g. require('./x') even if x.js still has the right hash.
// An empty folder has no use either and can be filled after the check.
function checkTree(dir, expected, prefix = '') {
  const items = readdirSync(join(dir, prefix), { withFileTypes: true });
  if (!items.length) throw damaged();
  for (const item of items) {
    const name = prefix + item.name.normalize('NFC');
    if (item.isDirectory()) checkTree(dir, expected, name + '/');
    else if (!item.isFile() || !expected.delete(name)) throw damaged();
  }
}

/** For packaging, return the exact bytes checked, without loading package code. */
export function checkBundle(source, dir, digest, packing = false) {
  let current = 'bundle.json';
  try {
    const manifest = join(source, current);
    const list = JSON.parse(regularFile(manifest, lstatSync(manifest).size));
    if (list.lockSha256 !== digest || !list.files.length || list.files.length >= 5000) throw damaged();
    const text = licenceOverview(list);
    const own = new Map(stubs().map(({ path, data }) => [path, data]));
    if (text.length !== list.overview.size || sha256(text) !== list.overview.sha256 ||
        list.overview.path !== overview) throw damaged();
    const names = new Set();
    const dirs = new Set();
    const files = [];
    current = 'node_modules';
    if (!lstatSync(dir).isDirectory()) throw damaged();
    for (const { path, size, sha256: expected, stub = false } of list.files) {
      if (!path.startsWith('node_modules/') || /[\\:\0]/.test(path) ||
          path.split('/').some(part => !part || part === '.' || part === '..') ||
          names.has(path) || size > 30 * 1024 * 1024 || stub !== own.has(path)) throw damaged();
      names.add(path);
      current = path;
      // An installed folder has no placeholders. For the ZIP they come from here.
      if (packing && stub) {
        const data = own.get(path);
        if (data.length !== size || sha256(data) !== expected) throw damaged();
        files.push({ name: 'runtime/bundle/' + path, data });
        continue;
      }
      let parent = dir;
      for (const part of path.split('/').slice(0, -1)) {
        parent = join(parent, part);
        if (dirs.has(parent)) continue;
        if (!lstatSync(parent).isDirectory()) throw damaged();
        dirs.add(parent);
      }
      const data = regularFile(join(dir, path), size);
      if (data.length !== size || sha256(data) !== expected) throw damaged();
      if (packing) files.push({ name: 'runtime/bundle/' + path, data });
    }
    if ([...own.keys()].some(path => !names.has(path))) throw damaged();
    if (packing) files.push({ name: 'runtime/' + overview, data: text });
    else {
      if (!regularFile(join(source, overview), text.length).equals(text)) throw damaged();
      checkTree(dir, names);
      if (names.size) throw damaged();
    }
    return files;
  } catch (error) {
    if (!packing) throw damaged();
    const reason = error.code === 'ENOENT' ? '파일이나 폴더가 없습니다.' : '파일의 크기, 내용 또는 경로가 맞지 않습니다.';
    throw new DocError('not-set-up', reason + ' 확인할 항목 ' + current);
  }
}
