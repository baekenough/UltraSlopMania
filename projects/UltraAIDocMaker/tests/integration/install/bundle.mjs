// Regenerate with --write, or compare the checked-in inventory with --archives DIR.
// No package code runs here. Resolution is for the versions in this lock.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire, isBuiltin } from 'node:module';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { runtimeSource, versions } from '../../../skills/ultra-ai-doc-maker/lib/setup/runtime.mjs';
import { absent, licenceOverview, overview, stubs } from '../../../skills/ultra-ai-doc-maker/lib/setup/bundle.mjs';
import { verifiedLock } from '../../../skills/ultra-ai-doc-maker/lib/setup/check.mjs';

const { values } = parseArgs({ options: {
  write: { type: 'boolean' }, archives: { type: 'string' }, runtime: { type: 'string' },
} });
const root = resolve(values.runtime || process.env.UADM_RUNTIME_DIR);
const lock = verifiedLock(runtimeSource, versions);
const { packages } = JSON.parse(lock.bytes);
const manifest = join(runtimeSource, 'bundle.json');
const hash = data => createHash('sha256').update(data).digest('hex');
const pathOf = file => relative(root, file).split(sep).join('/').normalize('NFC');
const paths = new Set();
const modules = new Set();
const included = new Map();
const optional = name => absent.some(item => name === item || name.startsWith(item + '/'));
// Where a package offers several licences, this project takes this one.
const choices = { jszip: 'MIT' };
const omitted = new Set();

function add(path) {
  assert.ok(path.startsWith('node_modules/') && !path.includes('..'), path);
  assert.ok(lstatSync(join(root, path)).isFile(), path);
  paths.add(path);
}

/** Names like licence, notice, copying, or a file in a folder of such a name. */
const isNotice = path => path.split('/node_modules/').at(-1).split('/').slice(1)
  .some(part => /^(?:licen[cs]es?|copying|notices?|third[-_]party)(?:[._-]|$)/i.test(part));

function collect(dir, prefix = '') {
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    const name = entry.name.normalize('NFC');
    if (name === 'node_modules') continue;
    const path = dir + '/' + name;
    if (entry.isDirectory()) collect(path, prefix + name + '/');
    else if (isNotice(path) || prefix.startsWith('templates/')) add(path);
  }
}

function includePackage(path) {
  if (included.has(path)) return;
  const entry = packages[path];
  const pkg = JSON.parse(readFileSync(join(root, path, 'package.json')));
  assert.equal(pkg.version, entry.version);
  assert.equal(pkg.name, path.split('node_modules/').at(-1));
  add(path + '/package.json');
  collect(path);
  const licences = [...paths].filter(file => file.startsWith(path + '/') &&
    /^(?:licen[cs]e|copying)(?:[.-]|$)/i.test(file.slice(path.length + 1))).sort();
  // isarray ships its complete MIT notice only in the README.
  if (pkg.name === 'isarray') add(path + '/README.md');
  const licence = pkg.license ?? entry.license ?? 'unknown';
  const choice = choices[pkg.name];
  assert.equal(/ OR /.test(licence), Boolean(choice), pkg.name + ' needs a choice of licence');
  if (choice) assert.ok(licence.replace(/[()]/g, '').split(' OR ').includes(choice));
  included.set(path, { path, name: pkg.name, version: pkg.version, licence, choice, licences });
}

/** Notices beside the licence of the package, and what the package names but does not contain. */
function addNotices(pkg, all) {
  const own = all.filter(file => file.startsWith(pkg.path + '/'));
  const text = file => readFileSync(join(root, file), 'utf8');
  pkg.notices = own.filter(file => isNotice(file) && !pkg.licences.includes(file));
  const notes = [];
  if (!pkg.licences.length) {
    notes.push('No separate licence file' +
      (pkg.name === 'isarray' ? '. See the original MIT notice in README.md' : ''));
  }
  if (/\bzlib\b/i.test(pkg.licence) && !pkg.licences.some(file => /zlib|Jean-loup Gailly/i.test(text(file)))) {
    notes.push('The package contains no text of the zlib licence');
  }
  for (const file of pkg.notices) {
    if (!/(?:^|\/)(?:NOTICE|THIRD_PARTY_LICENSES\.md)$/.test(file) || pkg.licences.includes(file)) continue;
    const short = file.slice(pkg.path.length + 1);
    if (dirname(file) === pkg.path) {
      const named = new Set(text(file).match(/\bTHIRD_PARTY\/[\w.-]*\w/g) ?? []);
      for (const name of named) {
        if (!own.includes(pkg.path + '/' + name)) notes.push(short + ' names ' + name + ', which the package does not contain');
      }
    } else if (file.endsWith('.md')) {
      const links = Array.from(text(file).matchAll(/\]\((?!https?:|#)([^)]+)\)/g), ([, link]) => link);
      if (links.some(link => !own.includes(dirname(file) + '/' + link))) {
        notes.push(short + ' also links to files that the package does not contain');
      }
    }
  }
  if (notes.length) pkg.notes = notes;
}

// For ESM bare imports follow the import condition, not the CJS build.
// createRequire supplies the search order and resolves CJS extensions.
function dependency(from, name, esm) {
  const req = createRequire(from);
  if (!esm || name.startsWith('.')) return req.resolve(name);
  const [, id, part] = /^((?:@[^/]+\/)?[^/]+)(.*)$/.exec(name);
  for (const dir of req.resolve.paths(id)) {
    if (!pathOf(dir).startsWith('node_modules')) continue;
    const base = join(dir, id);
    if (!packages[pathOf(base)] || !lstatSync(base, { throwIfNoEntry: false })) continue;
    const pkg = JSON.parse(readFileSync(join(base, 'package.json')));
    if (!pkg.exports) return req.resolve(name);
    const exp = pkg.exports['.' + part] ?? (!part ? pkg.exports : undefined);
    const target = exp?.import ?? exp?.default ?? exp;
    assert.equal(typeof (target?.default ?? target), 'string', name);
    return join(base, target.default ?? target);
  }
  if (optional(name)) {
    omitted.add(name);
    return null;
  }
  throw new Error('Unresolved import: ' + name + ' in ' + pathOf(from));
}

function visit(file) {
  if (!file || modules.has(file)) return;
  modules.add(file);
  const path = pathOf(file);
  const pkg = /^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(path)?.[1];
  assert.ok(packages[pkg], path);
  includePackage(pkg);
  add(path);
  for (let dir = dirname(file); dir !== join(root, pkg); dir = dirname(dir)) {
    if (lstatSync(join(dir, 'package.json'), { throwIfNoEntry: false })) add(pathOf(dir) + '/package.json');
  }
  if (file.endsWith('.json')) return;
  const code = readFileSync(file, 'utf8').replace(/^\s*(?:\/\/|\/\*|\*).*$/gm, '');
  const edges = /\b(from(?=\s*['"])|import\s*\(?|(?:__)?require\s*\()\s*(['"`])([^'"`\s]+)\2/g;
  for (const [, kind, , name] of code.matchAll(edges)) {
    if (isBuiltin(name)) continue;
    visit(dependency(file, name, !kind.includes('require')));
  }
  for (const [, name] of code.matchAll(/new URL\(["'](\.\/[^"']+\.wasm)["'],\s*import\.meta\.url\)/g)) {
    add(pathOf(join(dirname(file), name)));
  }
}

// Parse only regular members of a verified npm tarball. Never extract to disk.
function members(bytes) {
  const tar = gunzipSync(bytes);
  const entries = new Map();
  let next;
  for (let at = 0; at < tar.length && tar[at];) {
    const field = (start, length) => tar.toString('utf8', at + start, at + start + length).split('\0')[0];
    const type = field(156, 1);
    const size = parseInt(field(124, 12), 8);
    assert.ok(size >= 0 && at + 512 + size <= tar.length);
    const body = tar.subarray(at + 512, at + 512 + size);
    const name = next ?? [field(345, 155), field(0, 100)].filter(Boolean).join('/');
    next = undefined;
    if (type === 'x') next = /^\d+ path=(.+)$/m.exec(body.toString())?.[1];
    else if (type === 'L') next = body.toString().split('\0')[0];
    else if (!type || type === '0') {
      const key = name.normalize('NFC');
      assert.ok(!entries.has(key), key);
      entries.set(key, hash(body));
    }
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return entries;
}

function compare(dir, list) {
  let checked = 0;
  for (const pkg of list.packages) {
    const { resolved, integrity } = packages[pkg.path];
    const short = basename(resolved);
    const candidates = [pkg.name.replace(/^@/, '').replace('/', '-') + '-' + pkg.version + '.tgz', short];
    const name = candidates.find(item => lstatSync(join(dir, item), { throwIfNoEntry: false })?.isFile());
    if (!name) {
      console.log(resolved);
      continue;
    }
    const bytes = readFileSync(join(dir, name));
    assert.equal('sha512-' + createHash('sha512').update(bytes).digest('base64'), integrity, name);
    const archive = members(bytes);
    const files = list.files.filter(file => !file.stub && file.path.startsWith(pkg.path + '/') &&
      !file.path.slice(pkg.path.length + 1).includes('node_modules/'));
    for (const file of files) {
      const member = 'package' + file.path.slice(pkg.path.length);
      assert.equal(archive.get(member), file.sha256, member);
    }
    console.error('OK', pkg.name, pkg.version, files.length);
    checked++;
  }
  console.error('Verified archives:', checked, '/', list.packages.length);
  if (checked !== list.packages.length) process.exitCode = 2;
}

for (const name of Object.keys(versions)) {
  const base = join(root, 'node_modules', name);
  const explicit = { kordoc: 'dist/index.js', '@rhwp/core': 'rhwp.js' }[name];
  visit(explicit ? join(base, explicit) : createRequire(join(root, 'package.json')).resolve(base));
}
add('node_modules/@rhwp/core/rhwp_bg.wasm');
const files = [...paths].map(path => ({ path, data: readFileSync(join(root, path)) }));
const placeholders = stubs().map(file => ({ ...file, stub: true }));
assert.ok(placeholders.every(({ path }) => !paths.has(path)));
for (const pkg of included.values()) addNotices(pkg, [...paths].sort());
const list = {
  lockSha256: lock.digest,
  packages: [...included.keys()].sort().map(key => included.get(key)),
  files: [...files, ...placeholders].sort((a, b) => a.path < b.path ? -1 : 1)
    .map(({ path, data, stub }) => ({ path, size: data.length, sha256: hash(data), stub })),
};
const text = licenceOverview(list);
list.overview = { path: overview, size: text.length, sha256: hash(text) };
console.error('Packages:', list.packages.length, 'Files:', list.files.length, 'Optional imports absent:', [...omitted].sort());
const json = JSON.stringify(list, null, 2) + '\n';
if (values.write) writeFileSync(manifest, json);
else assert.ok(readFileSync(manifest, 'utf8') === json, 'Inventory differs from bundle.json');
if (values.archives) compare(values.archives, list);
