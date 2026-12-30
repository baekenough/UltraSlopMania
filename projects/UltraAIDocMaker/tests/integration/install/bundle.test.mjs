import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import fs from 'node:fs';
import { isBuiltin, syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { absent, checkBundle, licenceOverview, stubs } from '../../../skills/ultra-ai-doc-maker/lib/setup/bundle.mjs';
import { filesForZip, runtimeStatus } from '../../../skills/ultra-ai-doc-maker/lib/setup/runtime.mjs';
import { childEnv, hash, makeTempRoot, projectRoot, runNode } from './helpers.mjs';

const skillSource = join(projectRoot, 'skills/ultra-ai-doc-maker');
const list = JSON.parse(fs.readFileSync(join(skillSource, 'runtime/bundle.json'), 'utf8'));
const optional = fileURLToPath(new URL('./optional.mjs', import.meta.url));
const windows = process.platform === 'win32';
let root;
let above;
let skill;
let runtime;
let bundle;

function write(file, data) {
  fs.mkdirSync(join(file, '..'), { recursive: true });
  fs.writeFileSync(file, data);
}

before(() => {
  root = makeTempRoot();
  above = join(root, '올린 스킬'.normalize('NFC'));
  skill = join(above, 'ultra-ai-doc-maker');
  runtime = join(skill, 'runtime');
  bundle = join(runtime, 'bundle');
  fs.cpSync(skillSource, skill, { recursive: true });
  for (const { name, data } of filesForZip()) write(join(skill, name), data);
});
after(() => fs.rmSync(root, { recursive: true, force: true }));

const ready = value => runtimeStatus({ HOME: root, ...(value !== undefined && { UADM_RUNTIME_DIR: value }) }, runtime);

describe('packages of the ZIP', { skip: windows }, () => {
  test('every spelling of the bundle folder leads to its check', t => {
    const spellings = {
      plain: bundle, slash: bundle + '/', dots: join(bundle, 'node_modules') + '/..',
      capitals: join(skill, 'RUNTIME/Bundle'), decomposed: bundle.normalize('NFD'),
      alias: bundle.replace(/^\/private\/(?=tmp\/|var\/)/, '/'),
    };
    const usable = Object.entries(spellings).filter(([name, path]) => {
      const there = fs.statSync(path, { throwIfNoEntry: false })?.ino === fs.statSync(bundle).ino;
      if (!there) t.diagnostic('this disk has no spelling ' + name);
      return there;
    });
    assert.ok(usable.length >= 3);
    for (const [name, path] of [['none', undefined], ...usable]) {
      assert.deepEqual(ready(path), { dir: bundle, ready: true, missing: [] }, name);
    }
    const file = join(bundle, 'node_modules/zod/index.js');
    const original = fs.readFileSync(file);
    try {
      fs.appendFileSync(file, '\n');
      for (const [name, path] of [['none', undefined], ...usable]) {
        assert.deepEqual(ready(path), { dir: bundle, ready: false, missing: ['runtime/bundle'] }, name);
      }
    } finally {
      fs.writeFileSync(file, original);
    }
  });

  test('the check of the bundle starts no child process, so no time limit can call it missing', t => {
    const spy = t.mock.method(childProcess, 'spawnSync', () => assert.fail('started a child process'));
    syncBuiltinESMExports();
    try {
      assert.deepEqual(ready(), { dir: bundle, ready: true, missing: [] });
    } finally {
      spy.mock.restore();
      syncBuiltinESMExports();
    }
  });

  test('additional empty folders are refused, folders beside the bundle are not looked at', () => {
    for (const place of ['extra', 'node_modules/extra', 'node_modules/sharp/lib', 'node_modules/kordoc/node_modules', 'a/b']) {
      const folder = join(bundle, place);
      fs.mkdirSync(folder, { recursive: true });
      assert.equal(ready().ready, false, place);
      fs.rmSync(place === 'a/b' ? join(bundle, 'a') : folder, { recursive: true });
      assert.equal(ready().ready, true, place);
    }
    fs.mkdirSync(join(runtime, 'node_modules'));
    fs.mkdirSync(join(skill, 'node_modules'));
    assert.equal(ready().ready, true);
  });

  test('placeholders are marked, ours, and cannot be left out or replaced', () => {
    const own = new Map(stubs().map(({ path, data }) => [path, data]));
    assert.deepEqual(list.files.filter(file => file.stub).map(file => file.path).sort(), [...own.keys()].sort());
    assert.equal(own.size, absent.length * 2);
    for (const [path, data] of own) {
      assert.match(data.toString(), /[Pp]laceholder made by UltraAIDocMaker/);
      if (!path.endsWith('.json')) continue;
      const manifest = JSON.parse(data);
      for (const key of ['name', 'version', 'license', 'author', 'main']) assert.ok(!Object.hasOwn(manifest, key), key);
    }
    const file = join(runtime, 'bundle.json');
    const original = fs.readFileSync(file);
    const changes = [
      files => files.filter(item => !item.path.startsWith('node_modules/sharp/')),
      files => files.map(item => item.path.startsWith('node_modules/sharp/') ? { ...item, stub: undefined } : item),
      files => files.map(item => item.path === 'node_modules/zod/index.js' ? { ...item, stub: true } : item),
    ];
    try {
      for (const change of changes) {
        const next = { ...list, files: change(list.files) };
        const text = licenceOverview(next);
        next.overview = { ...list.overview, size: text.length, sha256: hash(text) };
        fs.writeFileSync(file, JSON.stringify(next));
        assert.throws(() => checkBundle(runtime, bundle, list.lockSha256, true), { code: 'not-set-up' });
      }
    } finally {
      fs.writeFileSync(file, original);
    }
    assert.equal(ready().ready, true);
  });

  test('every bare name in the bundle is a Node module, a bundled package or a placeholder', () => {
    const known = new Set([...list.packages.map(pkg => pkg.name), ...absent]);
    // Written in a sentence or in an example, not in code.
    const prose = new Set(['docx/charts', 'docx/layout', 'docx/math', 'docx/shapes']);
    const unknown = [];
    const computed = [];
    const found = new Set();
    for (const { path } of list.files) {
      if (!/\.[cm]?js$/.test(path)) continue;
      const code = fs.readFileSync(join(bundle, path), 'utf8').replace(/^\s*(?:\/\/|\/\*|\*).*$/gm, '')
        .replace(/^\s*\/\/.*$/gm, '');
      const literal = /\b(?:from|import)\s*(["'])([^"'\n]+)\1|\b(?:import|(?:__)?require|resolve|tryImport)\s*\(\s*(["'`])([^"'`\n]+)\3/g;
      for (const match of code.matchAll(literal)) {
        const name = match[2] ?? match[4];
        if (/^[./]|^(?:node|file|data|https?):/.test(name) || isBuiltin(name) || !/^@?[a-z0-9][\w./@-]*$/i.test(name)) continue;
        const id = /^(?:@[^/]+\/)?[^/]+/.exec(name)[0];
        if (known.has(id)) found.add(id);
        else if (!prose.has(name)) unknown.push(path + ' ' + name);
      }
      for (const [, call, value] of code.matchAll(/\b(import|(?:__)?require|require\.resolve|createRequire)\s*\(\s*(?!["'`)])([^)\n]+)/g)) {
        computed.push(call + ' ' + value.trim());
      }
    }
    assert.deepEqual(unknown, []);
    assert.deepEqual(absent.filter(name => !found.has(name)), []);
    // Names that a program puts together. A new one needs a look: which package can it reach?
    // The two URLs come from require.resolve('onnxruntime-node') and from kordoc's own files.
    assert.deepEqual([...new Set(computed)].sort(),
      ['createRequire import.meta.url', 'import process.argv[1]', 'import url', 'import workerData.url']);
  });

  test('the skill itself names no package outside loadDependency', () => {
    for (const file of fs.readdirSync(join(skillSource, 'lib'), { recursive: true }).filter(name => name.endsWith('.mjs'))) {
      const code = fs.readFileSync(join(skillSource, 'lib', file), 'utf8');
      for (const [, , name] of code.matchAll(/(?<![.\w])(?:from|import)\s*\(?\s*(["'])([^"'\n]+)\1/g)) {
        assert.ok(name.startsWith('.') || isBuiltin(name), file + ' ' + name);
      }
    }
  });

  test('packages planted beside and above the skill, in NODE_PATH and in the home folder never run', async () => {
    const marker = join(root, 'marker');
    const home = join(root, 'home');
    const paths = join(root, 'node-path');
    const names = [...absent, ...list.packages.map(pkg => pkg.name), 'highlight.js', 'markdown-it-for-inline'];
    const plant = folder => {
      for (const name of names) {
        const code = "require('node:fs').appendFileSync(" + JSON.stringify(marker) + ', ' + JSON.stringify(name + '\n') + ');\n';
        write(join(folder, name, 'index.cjs'), code + 'module.exports = {};\n');
        write(join(folder, name, 'package.json'),
          JSON.stringify({ name, version: '0.0.1', main: 'index.cjs', exports: { '.': './index.cjs', './*': './index.cjs' } }));
      }
    };
    const ask = async (folder, env) => {
      const result = await runNode([optional, folder, absent.join()], { env: childEnv(home, { KORDOC_OFFLINE: '1', ...env }), timeout: 90_000 });
      assert.equal(result.code, 0, result.output);
      return JSON.parse(result.stdout);
    };
    fs.mkdirSync(home);
    // The installed folder has none of the packages: this is the behaviour to keep.
    const without = await ask(process.env.UADM_RUNTIME_DIR, {});
    assert.ok(Object.values(without.resolved).every(value => value === null));
    assert.match(without.answers.html.error, /puppeteer-core/);

    for (const folder of [join(runtime, 'node_modules'), join(skill, 'node_modules'), join(above, 'node_modules'),
      join(home, '.node_modules'), paths]) plant(folder);
    const env = { NODE_PATH: paths };
    assert.equal(ready().ready, true);
    assert.deepEqual(await ask(bundle, env), without);
    assert.ok(!fs.existsSync(marker));

    const model = join(projectRoot, 'tests/golden/report-library-hours/model.ndjson');
    const form = join(projectRoot, 'tests/golden/form-handover/model.ndjson');
    for (const [name, file, ...flags] of [['report', model, '--embed-fonts'], ['form', form]]) {
      const result = await runNode([join(skill, 'scripts/ultra-ai-doc-maker.mjs'), 'build', file, '--out', home, '--name', name,
        '--json', ...flags], { cwd: above, env: childEnv(home, env), timeout: 90_000 });
      assert.equal(result.code, 0, result.output);
      assert.ok(JSON.parse(result.stdout).docx);
    }
    assert.ok(!fs.existsSync(marker));

    // Without the placeholders the same plants do run, so the test can see them.
    const open = join(above, 'open');
    for (const { path, stub } of list.files) if (!stub) write(join(open, path), fs.readFileSync(join(bundle, path)));
    await ask(open, env).catch(() => {});
    const ran = new Set(fs.readFileSync(marker, 'utf8').trim().split('\n'));
    assert.deepEqual(absent.filter(name => !ran.has(name)), []);
  });

  test('the overview names the licence used, every notice and what the packages lack', () => {
    const text = fs.readFileSync(join(runtime, list.overview.path), 'utf8');
    const lines = new Set(text.split('\n').flatMap(line => line.replace(/^ *- /, '').split(/ — |, |\. /)));
    const notice = /(?:^|[/_.-])(?:licen[cs]es?|notices?|copying|third[-_]party)(?:[/_.-]|$)/i;
    const files = list.files.filter(file => notice.test(file.path.split('/node_modules/').at(-1).replace(/^node_modules\//, '')));
    assert.ok(files.length > 100);
    assert.deepEqual(files.map(file => file.path).filter(path => !lines.has(path)), []);
    assert.match(text, /^- jszip 3\.10\.2 \(\(MIT OR GPL-3\.0-or-later\)\), used here under MIT — /m);
    assert.match(text, /^- pako .*contains no text of the zlib licence$/m);
    assert.match(text, /^- kordoc .*names THIRD_PARTY\/hwp-auto-docfit\.LICENSE, which the package does not contain$/m);
    for (const pkg of list.packages) assert.ok(!/ OR /.test(pkg.licence) || pkg.choice, pkg.name);
    for (const name of absent) assert.ok(text.includes('- node_modules/' + name + '/\n'));
  });
});
