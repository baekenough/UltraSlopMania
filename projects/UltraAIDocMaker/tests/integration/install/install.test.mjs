// Adapted from UltraAISlide tests/integration/install/install.test.mjs.
// Tests install.mjs as a user runs it. HOME is always a temporary folder, and the installer runs from a
// temporary copy of the project, so neither the real home nor the working tree can change.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import { compareOffline } from './offline-test.mjs';
import { childEnv, exists, hash, isLink, makeTempRoot, projectRoot, runNode, tree } from './helpers.mjs';

const SKILL = 'ultra-ai-doc-maker';
const MANIFEST = '.ultra-ai-doc-maker-install.json';
const CLAUDE = `.claude/skills/${SKILL}`;
const CODEX = `.agents/skills/${SKILL}`;
const faultHook = pathToFileURL(fileURLToPath(new URL('./fault.mjs', import.meta.url))).href;
const realTargets = [CLAUDE, CODEX].map((name) => path.join(os.homedir(), name));
const windows = process.platform === 'win32' && 'uses POSIX links and permissions';
const root0 = process.getuid?.() === 0 && 'root ignores folder permissions';

let root;
let clone;
let source;
let sourceTree;
let realBefore;
let counter = 0;

const inside = (folder, name) => path.join(folder, name);
const write = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
function newFolder(label = 'home') {
  const folder = path.join(root, `${label}-${counter += 1}`);
  fs.mkdirSync(folder);
  return folder;
}
function newClone() {
  const copy = newFolder('clone');
  fs.cpSync(clone, copy, { recursive: true });
  return copy;
}
function install(home, args, { fault, from = clone, env } = {}) {
  const preload = fault ? ['--import', faultHook] : [];
  return runNode([...preload, path.join(from, 'install.mjs'), ...args], {
    cwd: root,
    env: childEnv(home, { ...(args.includes('--zip') && { UADM_RUNTIME_DIR: process.env.UADM_RUNTIME_DIR }), ...env, ...(fault && { FAULT: JSON.stringify(fault) }) }),
  });
}
/** Runs the installer and expects a refusal that leaves the folder as it was. */
async function refused(folder, home, args, pattern, options) {
  const state = tree(folder);
  const result = await install(home, args, options);
  assert.equal(result.code, 1, result.output);
  assert.deepEqual(tree(folder), state);
  if (pattern) assert.match(result.output, pattern);
  return result;
}
async function done(home, args, options) {
  const result = await install(home, args, options);
  assert.equal(result.code, 0, result.output);
  return result;
}
function assertCopy(folder) {
  const { [MANIFEST]: manifest, ...files } = tree(folder);
  assert.ok(manifest, 'the copy has no manifest');
  assert.deepEqual(files, tree(source));
}
const assertLink = (link) => assert.equal(fs.readlinkSync(link), source);

before(() => {
  root = makeTempRoot();
  clone = path.join(root, 'clone');
  source = path.join(clone, 'skills', SKILL);
  fs.mkdirSync(clone);
  for (const file of ['install.mjs', 'zip-files.txt']) fs.copyFileSync(path.join(projectRoot, file), path.join(clone, file));
  fs.cpSync(path.join(projectRoot, 'skills', SKILL), source, {
    recursive: true,
    filter: (file) => path.basename(file) !== '.DS_Store',
  });
  sourceTree = tree(source);
  realBefore = realTargets.map(exists);
});
after(() => {
  try {
    assert.deepEqual(realTargets.map(exists), realBefore, 'the real home has changed');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

describe('link, copy and uninstall', { skip: windows }, () => {
  test('no arguments print the help and change nothing', async () => {
    const home = newFolder();
    assert.match((await done(home, [])).stdout, /사용법/);
    assert.deepEqual(tree(home), {});
  });

  test('dry run lists both targets and changes nothing', async () => {
    const home = newFolder();
    const { stdout } = await done(home, ['--target', 'all', '--dry-run']);
    assert.ok(stdout.includes(inside(home, CLAUDE)) && stdout.includes(inside(home, CODEX)));
    assert.deepEqual(tree(home), {});
  });

  test('link: install, repeat, preview of removal, remove one, remove the rest', async () => {
    const home = newFolder();
    await done(home, ['--target', 'all']);
    assertLink(inside(home, CLAUDE));
    assertLink(inside(home, CODEX));
    const state = tree(home);
    assert.match((await done(home, ['--target', 'all'])).stdout, /바꿀 것이 없습니다/);
    await done(home, ['--target', 'all', '--uninstall', '--dry-run']);
    assert.deepEqual(tree(home), state);
    await done(home, ['--target', 'claude', '--uninstall']);
    assert.ok(!exists(inside(home, CLAUDE)) && isLink(inside(home, CODEX)));
    await done(home, ['--target', 'all', '--uninstall']);
    assert.ok(!exists(inside(home, CODEX)));
    assert.match((await done(home, ['--target', 'all', '--uninstall'])).stdout, /설치되어 있지 않습니다/);
    assert.deepEqual(tree(source), sourceTree);
  });

  test('copy: install, repeat, update, switch modes and remove, in a folder with spaces and Hangul', async () => {
    const home = newFolder('home 공백');
    const from = newClone();
    const extra = path.join(from, 'skills', SKILL, 'references/extra.md');
    const copy = ['--target', 'all', '--mode', 'copy'];
    await done(home, copy);
    assertCopy(inside(home, CLAUDE));
    assertCopy(inside(home, CODEX));
    assert.deepEqual(fs.readdirSync(inside(home, '.claude/skills')), [SKILL], 'temporary folders are left');
    const state = tree(home);
    assert.match((await done(home, copy)).stdout, /이미 최신 복사본/);
    assert.deepEqual(tree(home), state);

    write(extra, 'new');
    await done(home, copy, { from });
    assert.equal(fs.readFileSync(inside(home, `${CLAUDE}/references/extra.md`), 'utf8'), 'new');
    fs.unlinkSync(extra);
    await done(home, copy, { from });
    assertCopy(inside(home, CLAUDE));

    await done(home, ['--target', 'claude']);
    assertLink(inside(home, CLAUDE));
    await done(home, ['--target', 'claude', '--mode', 'copy']);
    assertCopy(inside(home, CLAUDE));
    await done(home, ['--target', 'all', '--uninstall']);
    assert.ok(!exists(inside(home, CLAUDE)) && !exists(inside(home, CODEX)));
    assert.deepEqual(tree(source), sourceTree);
  });

  test('with the npm packages the check makes both files, and nothing of it is left', async () => {
    const { UADM_RUNTIME_DIR } = process.env;
    assert.ok(UADM_RUNTIME_DIR, 'set UADM_RUNTIME_DIR to a folder with the packages of runtime/package.json');
    const home = newFolder();
    const env = { UADM_RUNTIME_DIR };
    await done(home, ['--target', 'claude', '--mode', 'copy'], { env });
    assertCopy(inside(home, CLAUDE));
    assert.deepEqual(fs.readdirSync(home), ['.claude']);
    const from = newClone();
    fs.appendFileSync(path.join(from, 'skills', SKILL, 'lib/docx/convert.mjs'), '\nthrow new Error("broken");\n');
    await refused(home, home, ['--target', 'claude', '--mode', 'copy'], /확인용 문서를 만들지 못했습니다/, { env, from });
  });

  test('project scope with a relative folder leaves the home alone', async () => {
    const home = newFolder();
    const project = newFolder('project');
    const args = ['--target', 'all', '--scope', 'project', '--project', path.basename(project)];
    await done(home, args);
    assertLink(inside(project, CLAUDE));
    assertLink(inside(project, CODEX));
    await done(home, [...args, '--uninstall']);
    assert.ok(!exists(inside(project, CLAUDE)) && !exists(inside(project, CODEX)));
    assert.deepEqual(tree(home), {});
    const missing = path.join(root, 'missing');
    await refused(home, home, ['--target', 'all', '--scope', 'project', '--project', missing], /찾지 못했습니다/);
    assert.ok(!exists(missing));
  });

  test('two apps that share one skills folder are handled once', async () => {
    const home = newFolder();
    fs.mkdirSync(inside(home, '.claude/skills'), { recursive: true });
    fs.mkdirSync(inside(home, '.agents'));
    fs.symlinkSync(inside(home, '.claude/skills'), inside(home, '.agents/skills'));
    assert.match((await done(home, ['--target', 'all'])).stdout, /같은 폴더/);
    assertLink(inside(home, CLAUDE));
    await done(home, ['--target', 'all', '--uninstall']);
    assert.ok(!exists(inside(home, CLAUDE)));
  });
});

describe('what the installer did not install stays', { skip: windows }, () => {
  const everyWay = [['--uninstall'], [], ['--mode', 'copy']];

  test('foreign folder, file and links', async () => {
    const elsewhere = newFolder('elsewhere');
    const prepare = {
      folder: (dest) => write(path.join(dest, 'SKILL.md'), 'someone else'),
      file: (dest) => write(dest, 'file'),
      link: (dest) => fs.symlinkSync(elsewhere, dest),
      'broken link': (dest) => fs.symlinkSync(path.join(root, 'gone'), dest),
      'link to the source in another spelling': (dest) => fs.symlinkSync(`${path.dirname(source)}/../skills/${SKILL}`, dest),
      'indirect link to the source': (dest, home) => {
        fs.symlinkSync(source, path.join(home, 'via'));
        fs.symlinkSync(path.join(home, 'via'), dest);
      },
    };
    for (const [name, make] of Object.entries(prepare)) {
      const home = newFolder();
      fs.mkdirSync(inside(home, '.claude/skills'), { recursive: true });
      make(inside(home, CLAUDE), home);
      // With 'all', the free Codex target must stay untouched too.
      for (const args of everyWay) await refused(home, home, ['--target', 'all', ...args], /충돌/).catch((error) => {
        throw new Error(`${name} ${args.join(' ')}: ${error.message}`);
      });
    }
  });

  test('a copy with an edited, added or missing item, .DS_Store included', async () => {
    const home = newFolder();
    const copy = inside(home, CLAUDE);
    await done(home, ['--target', 'claude', '--mode', 'copy']);
    const skill = fs.readFileSync(path.join(copy, 'SKILL.md'));
    const changes = [
      ['SKILL.md', () => write(path.join(copy, 'SKILL.md'), 'edited'), () => fs.writeFileSync(path.join(copy, 'SKILL.md'), skill)],
      ['SKILL.md', () => fs.unlinkSync(path.join(copy, 'SKILL.md')), () => fs.writeFileSync(path.join(copy, 'SKILL.md'), skill)],
      ['.DS_Store', () => write(path.join(copy, 'references/.DS_Store'), 'x'), () => fs.unlinkSync(path.join(copy, 'references/.DS_Store'))],
      ['mine', () => fs.mkdirSync(path.join(copy, 'mine')), () => fs.rmdirSync(path.join(copy, 'mine'))],
      ['alias', () => fs.symlinkSync('SKILL.md', path.join(copy, 'alias')), () => fs.unlinkSync(path.join(copy, 'alias'))],
    ];
    for (const [name, change, revert] of changes) {
      change();
      for (const args of everyWay) {
        const { output } = await refused(home, home, ['--target', 'claude', ...args], /바뀌거나 생긴 항목/);
        assert.ok(output.includes(name), output);
      }
      revert();
    }
    await done(home, ['--target', 'claude', '--uninstall']);
    assert.ok(!exists(copy));
  });

  test('hand-written and altered manifests', async () => {
    const mine = { 'note.txt': hash('mine') };
    const current = { schema: 1, installer: 'UltraAIDocMaker install.mjs' };
    for (const [files, extra] of [[mine, {}], [{}, {}], [mine, current], [{ '../note.txt': hash('mine') }, current]]) {
      const home = newFolder();
      const copy = inside(home, CLAUDE);
      write(path.join(copy, 'note.txt'), 'mine');
      write(path.join(copy, MANIFEST), JSON.stringify({ app: SKILL, dest: copy, files, ...extra }));
      for (const args of everyWay) await refused(home, home, ['--target', 'claude', ...args], /설치 기록/);
    }
    const home = newFolder();
    await done(home, ['--target', 'claude', '--mode', 'copy']);
    const file = inside(home, `${CLAUDE}/${MANIFEST}`);
    const original = fs.readFileSync(file, 'utf8');
    const alter = {
      'missing file': (manifest) => delete manifest.files['references/model.md'],
      'unknown field': (manifest) => { manifest.note = 'mine'; },
    };
    for (const change of Object.values(alter)) {
      const manifest = JSON.parse(original);
      change(manifest);
      write(file, JSON.stringify(manifest));
      await refused(home, home, ['--target', 'claude', '--uninstall'], /설치 기록/);
    }
    write(file, original);
    await done(home, ['--target', 'claude', '--uninstall']);
  });

  test('a copy that was taken to another place', async () => {
    const home = newFolder();
    const other = newFolder();
    await done(home, ['--target', 'claude', '--mode', 'copy']);
    fs.cpSync(inside(home, '.claude'), inside(other, '.claude'), { recursive: true });
    await refused(other, other, ['--target', 'claude', '--uninstall'], /기록된 위치/);
  });

  test('files that appear during removal are kept', async () => {
    const home = newFolder();
    await done(home, ['--target', 'all', '--mode', 'copy']);
    const state = tree(home);
    const late = await install(home, ['--target', 'all', '--uninstall'], {
      fault: { fn: 'renameSync', match: '.agents', touch: 'target' },
    });
    assert.equal(late.code, 1, late.output);
    assert.match(late.output, /되돌렸습니다/);
    const surprise = `${CODEX}/surprise.txt`;
    const { [surprise]: kept, ...rest } = tree(home);
    assert.equal(kept, hash('keep me'));
    assert.deepEqual(rest, state);

    fs.unlinkSync(inside(home, surprise));
    const later = await install(home, ['--target', 'claude', '--uninstall'], {
      fault: { fn: 'unlinkSync', match: 'SKILL.md', touch: 'parent' },
    });
    assert.equal(later.code, 0, later.output);
    assert.match(later.output, /주의: .*다 지우지 못했습니다/);
    const left = Object.entries(tree(inside(home, '.claude'))).filter(([, value]) => value !== 'dir');
    assert.deepEqual(left.map(([name]) => path.basename(name)), ['surprise.txt']);
    assert.ok(later.output.includes(path.dirname(inside(home, `.claude/${left[0][0]}`))), later.output);
  });
});

describe('project scope stays inside the project', { skip: windows }, () => {
  function linkedProject(outside) {
    const project = newFolder('project');
    fs.mkdirSync(inside(project, '.agents'));
    fs.symlinkSync(outside, inside(project, '.agents/skills'));
    return ['--scope', 'project', '--project', project, '--target', 'codex'];
  }

  test('a parent link that leads outside is refused for install and uninstall', async () => {
    const home = newFolder();
    const outside = newFolder('outside');
    const args = linkedProject(outside);
    for (const extra of [[], ['--mode', 'copy'], ['--mode', 'copy', '--dry-run']]) {
      const { output } = await refused(outside, home, [...args, ...extra], /연결된 링크/);
      assert.ok(output.includes(outside), 'the real location is not shown');
    }
    // The account that owns the linked folder may use it, and only that scope can remove the copy.
    const owner = newFolder();
    fs.mkdirSync(inside(owner, '.agents'));
    fs.symlinkSync(outside, inside(owner, '.agents/skills'));
    const { stdout } = await done(owner, ['--target', 'codex', '--mode', 'copy']);
    assert.ok(stdout.includes(`실제 위치: ${path.join(outside, SKILL)}`), stdout);
    await refused(outside, home, [...args, '--uninstall'], /연결된 링크/);
    await done(owner, ['--target', 'codex', '--uninstall']);
    assert.deepEqual(tree(outside), {});
  });

  test('a link one level higher, from .agents to another folder, is refused too', async () => {
    const outside = newFolder('outside');
    fs.mkdirSync(inside(outside, 'skills'));
    const project = newFolder('project');
    fs.symlinkSync(outside, inside(project, '.agents'));
    for (const args of [[], ['--mode', 'copy'], ['--uninstall']]) {
      await refused(outside, newFolder(), ['--scope', 'project', '--project', project, '--target', 'codex', ...args], /연결된 링크/);
    }
  });

  test('a parent link is only accepted between the two skills folders of the project', async () => {
    const home = newFolder();
    const project = newFolder('project');
    const args = ['--scope', 'project', '--project', project, '--target'];
    fs.mkdirSync(inside(project, '.claude/skills'), { recursive: true });
    fs.mkdirSync(inside(project, '.agents'));
    fs.symlinkSync('../.claude/skills', inside(project, '.agents/skills'));
    await done(home, [...args, 'codex']);
    assertLink(inside(project, CLAUDE));
    assert.match((await done(home, [...args, 'all'])).stdout, /같은 폴더/);
    await done(home, [...args, 'all', '--uninstall']);
    assert.ok(!exists(inside(project, CLAUDE)));

    fs.unlinkSync(inside(project, '.agents/skills'));
    fs.mkdirSync(inside(project, 'shared'));
    fs.symlinkSync(inside(project, 'shared'), inside(project, '.agents/skills'));
    await refused(project, home, [...args, 'codex'], /연결된 링크/);
  });

  test('a parent project cannot remove the copy of a project inside it', async () => {
    const home = newFolder();
    const outer = newFolder('project');
    const nested = inside(outer, 'packages/nested');
    fs.mkdirSync(nested, { recursive: true });
    await done(home, ['--scope', 'project', '--project', nested, '--target', 'codex', '--mode', 'copy']);
    fs.symlinkSync(path.join(nested, '.agents/skills'), inside(outer, 'via'));
    for (const dir of ['.agents', '.claude']) {
      fs.mkdirSync(inside(outer, dir));
      fs.symlinkSync(inside(outer, 'via'), inside(outer, `${dir}/skills`));
    }
    for (const target of ['codex', 'all']) {
      await refused(outer, home, ['--scope', 'project', '--project', outer, '--target', target, '--uninstall'], /연결된 링크/);
    }
  });

  test('no target inside another installed copy', async () => {
    const home = newFolder();
    await done(home, ['--target', 'claude', '--mode', 'copy']);
    fs.mkdirSync(inside(home, '.agents'));
    fs.symlinkSync(inside(home, `${CLAUDE}/references`), inside(home, '.agents/skills'));
    for (const args of [[], ['--mode', 'copy']]) {
      await refused(home, home, ['--target', 'codex', ...args], /다른 설치 위치와 겹칩니다/);
      await refused(home, home, ['--target', 'all', ...args], /다른 설치 위치와 겹칩니다/);
    }
    await done(home, ['--target', 'claude', '--uninstall']);
  });

  test('success is only reported when the result is at the requested place', async () => {
    const home = newFolder();
    const before = newFolder('skills');
    const later = newFolder('skills');
    fs.mkdirSync(inside(home, '.agents'));
    fs.symlinkSync(before, inside(home, '.agents/skills'));
    // The link changes while the files are being copied.
    const fault = { fn: 'openSync', match: '.new-', swap: [inside(home, '.agents/skills'), later] };
    const { code, output } = await install(home, ['--target', 'codex', '--mode', 'copy'], { fault });
    assert.equal(code, 1, output);
    assert.match(output, /계획한 위치에서 결과를 찾지 못했습니다/);
    assert.deepEqual([tree(before), tree(later)], [{}, {}]);
  });

  test('a folder that is swapped after the plan stops the installation', async () => {
    const outside = newFolder('outside');
    const project = newFolder('project');
    const folder = inside(project, '.agents/skills');
    fs.mkdirSync(folder, { recursive: true });
    const args = ['--scope', 'project', '--project', project, '--target', 'codex', '--mode', 'copy'];
    await refused(outside, newFolder(), args, /바뀌었습니다/, { fault: { fn: 'plan', swap: [folder, outside] } });
  });

  test('the skill folder itself is no target', async () => {
    const args = ['--target', 'claude', '--scope', 'project', '--project', source, '--mode', 'copy'];
    await refused(source, newFolder(), args, /원본 폴더 안/);
  });
});

describe('failures', { skip: windows }, () => {
  test('a broken parent link or a file in its place is found in the plan', async () => {
    for (const make of [(file) => fs.symlinkSync(path.join(root, 'nowhere'), file), (file) => write(file, 'file')]) {
      const home = newFolder();
      make(inside(home, '.agents'));
      await refused(home, home, ['--target', 'all', '--dry-run'], /충돌/);
      await refused(home, home, ['--target', 'all'], /충돌/);
    }
  });

  test('missing write permission is found in the plan', { skip: root0 }, async () => {
    const home = newFolder();
    const folder = inside(home, '.agents/skills');
    fs.mkdirSync(folder, { recursive: true });
    fs.chmodSync(folder, 0o555);
    try {
      await refused(home, home, ['--target', 'all', '--dry-run'], /쓰기 권한/);
    } finally {
      fs.chmodSync(folder, 0o755);
    }
  });

  test('a failed first installation leaves nothing, not even folders', async () => {
    const files = Object.values(sourceTree).filter((value) => value !== 'dir').length;
    const cases = [
      [['--target', 'all'], { fn: 'symlinkSync', match: '.agents', code: 'EACCES' }, /권한이 없습니다.*경로: /],
      [['--target', 'all'], { fn: 'mkdirSync', match: '.agents', code: 'EACCES' }, /권한이 없습니다.*경로: /],
      [['--target', 'all', '--mode', 'copy'], { fn: 'writeFileSync', nth: files + 10, code: 'ENOSPC' }, /디스크 공간/],
    ];
    for (const [args, fault, message] of cases) {
      const home = newFolder();
      const { output } = await refused(home, home, args, message, { fault });
      assert.match(output, /되돌렸습니다/);
      assert.doesNotMatch(output, /injected/);
    }
    const home = newFolder();
    const args = ['--target', 'claude', '--zip', path.join(home, 'a.zip')];
    await refused(home, home, args, /디스크 공간/, { fault: { fn: 'writeFileSync', code: 'ENOSPC' } });
  });

  test('a failed replacement or removal brings every old copy back', async () => {
    const home = newFolder();
    const from = newClone();
    await done(home, ['--target', 'all', '--mode', 'copy']);
    fs.appendFileSync(path.join(from, 'skills', SKILL, 'SKILL.md'), '\n');
    const cases = [
      [['--mode', 'copy'], { fn: 'renameSync', match: '.new-', nth: 2, code: 'EBUSY' }],
      [[], { fn: 'symlinkSync', match: '.agents', code: 'EPERM' }],
      [['--uninstall'], { fn: 'renameSync', match: '.agents', code: 'EBUSY' }],
    ];
    for (const [args, fault] of cases) await refused(home, home, ['--target', 'all', ...args], /되돌렸습니다/, { fault, from });
    await done(home, ['--target', 'all', '--mode', 'copy'], { from });
    assert.deepEqual(
      fs.readFileSync(inside(home, `${CODEX}/SKILL.md`)),
      fs.readFileSync(path.join(from, 'skills', SKILL, 'SKILL.md')),
    );
  });

  test('a read-only folder in one of two copies is found in the plan', { skip: root0 }, async () => {
    const home = newFolder();
    const zip = path.join(home, 'new.zip');
    await done(home, ['--target', 'all', '--mode', 'copy']);
    for (const name of ['references', 'lib/engines', '.']) {
      const folder = inside(home, `${CODEX}/${name}`);
      fs.chmodSync(folder, 0o555);
      try {
        // refused() compares paths, contents and links of the whole home, so the ZIP may not appear either.
        for (const args of [['--uninstall', '--dry-run'], ['--uninstall'], ['--zip', zip], ['--zip', zip, '--dry-run']]) {
          const { output } = await refused(home, home, ['--target', 'all', ...args], /지울 수 없는 폴더/);
          assert.ok(output.includes(path.join(folder)), output);
          assert.doesNotMatch(output, /완료했습니다/);
        }
        // Nothing has to be deleted from an up-to-date copy.
        await done(home, ['--target', 'all', '--mode', 'copy']);
      } finally {
        fs.chmodSync(folder, 0o755);
      }
    }
    await done(home, ['--target', 'all', '--uninstall']);
    assert.ok(!exists(inside(home, CLAUDE)) && !exists(inside(home, CODEX)));
  });

  test('a failed deletion during the clean-up keeps the result and names the leftover folder', async () => {
    // The third deletion is in the first copy, the last case hits the second one after the first is gone.
    for (const fault of [{ match: 'SKILL.md' }, { match: '.old-', nth: 3 }, { match: '.agents' }]) {
      const home = newFolder();
      const zip = path.join(home, 'new.zip');
      const failing = { fault: { fn: 'unlinkSync', code: 'EBUSY', ...fault } };
      const check = ({ output }) => {
        assert.match(output, /완료했습니다/);
        assert.match(output, /주의: .*다 지우지 못했습니다/);
        const left = ['.claude/skills', '.agents/skills'].flatMap((name) =>
          fs.readdirSync(inside(home, name)).filter((entry) => entry !== SKILL).map((entry) => inside(home, `${name}/${entry}`)));
        assert.equal(left.length, 1, left.join());
        assert.ok(output.includes(left[0]), output);
        fs.rmSync(left[0], { recursive: true });
      };
      await done(home, ['--target', 'all', '--mode', 'copy']);
      check(await done(home, ['--target', 'all', '--zip', zip], failing));
      assertLink(inside(home, CLAUDE));
      assertLink(inside(home, CODEX));
      assert.ok(readZip(zip)[`${SKILL}/SKILL.md`]);

      await done(home, ['--target', 'all', '--mode', 'copy']);
      check(await done(home, ['--target', 'all', '--uninstall'], failing));
      assert.ok(!exists(inside(home, CLAUDE)) && !exists(inside(home, CODEX)));
    }
  });

  const everyOutput = (home) => [['--target', 'all'], ['--target', 'all', '--mode', 'copy'], ['--zip', path.join(home, 'a.zip')]];

  test('a missing file fails before anything is written, whether it is a script, a module or an asset', async () => {
    const from = newClone();
    const home = newFolder();
    for (const name of [
      'scripts/ultra-ai-doc-maker.mjs', 'lib/core/constants.mjs', 'lib/forms/fill.mjs', 'lib/engines/mock.mjs',
      'ui/styles.css', 'ui/viewer.mjs', 'ui/fonts/PretendardVariable.woff2', 'data/forms.ndjson', 'data/files/F0547.hwpx',
      'runtime/bundle.json', 'lib/fonts/files.json', 'lib/fonts/files/GothicA1-Black.ttf', 'lib/fonts/files/OFL-NanumGothic.txt',
      'runtime/package-lock.json', 'LICENSE', 'ui/fonts/LICENSE.txt', 'data/files/notices/part-b.md',
    ]) {
      const file = path.join(from, 'skills', SKILL, name);
      fs.renameSync(file, path.join(from, 'aside'));
      for (const args of everyOutput(home)) {
        const { output } = await refused(home, home, args, /필요한 파일이 없습니다/, { from });
        assert.ok(output.includes(name), output);
      }
      fs.renameSync(path.join(from, 'aside'), file);
    }
  });

  test('a skill that cannot read a document is not installed, and the old copy stays', async () => {
    const from = newClone();
    const home = newFolder();
    await done(home, ['--target', 'all', '--mode', 'copy']);
    fs.appendFileSync(path.join(from, 'skills', SKILL, 'lib/core/parse.mjs'), '\nthrow new Error("broken");\n');
    for (const args of everyOutput(home)) await refused(home, home, args, /확인용 문서를 만들지 못했습니다/, { from });
    const empty = newFolder();
    for (const args of everyOutput(empty)) await refused(empty, empty, args, /확인용 문서/, { from });
  });

  test('file names that could not be removed later are refused, unusual ones work', async () => {
    const from = newClone();
    const home = newFolder();
    const folder = path.join(from, 'skills', SKILL, 'references');
    for (const [name, place] of [['a\\b.md', folder], ['C:test', path.dirname(folder)]]) {
      write(path.join(place, name), 'x');
      for (const args of everyOutput(home)) await refused(home, home, args, /설치할 수 없는 파일 이름/, { from });
      fs.unlinkSync(path.join(place, name));
    }
    for (const name of ['한글 이름.md', "it's $HOME [1].md", '__proto__']) write(path.join(folder, name), 'x');
    await done(home, ['--target', 'claude', '--mode', 'copy'], { from });
    assert.ok(exists(inside(home, `${CLAUDE}/references/__proto__`)));
    await done(home, ['--target', 'claude', '--uninstall'], { from });
    assert.ok(!exists(inside(home, CLAUDE)));
  });

  test('uninstall works without the source, also for our own dangling link', async () => {
    const from = newClone();
    const home = newFolder();
    await done(home, ['--target', 'claude', '--mode', 'copy'], { from });
    await done(home, ['--target', 'codex'], { from });
    fs.renameSync(path.join(from, 'skills'), path.join(from, 'gone'));
    assert.ok(isLink(inside(home, CODEX)) && !fs.existsSync(inside(home, CODEX)));
    await done(home, ['--target', 'all', '--uninstall'], { from });
    assert.ok(!exists(inside(home, CLAUDE)) && !exists(inside(home, CODEX)));
    await refused(home, home, ['--target', 'all'], /스킬 폴더를 찾지 못했습니다/, { from });
  });
});

/** Minimal ZIP reader for the test. Checks both headers and the checksum. @returns {Record<string, Buffer>} */
function readZip(file) {
  const zip = fs.readFileSync(file);
  const crc32 = (data) => {
    let crc = 0xffffffff;
    for (const byte of data) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit += 1) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
    return (crc ^ 0xffffffff) >>> 0;
  };
  const end = zip.length - 22;
  assert.equal(zip.readUInt32LE(end), 0x06054b50);
  const files = {};
  let at = zip.readUInt32LE(end + 16);
  for (let left = zip.readUInt16LE(end + 10); left > 0; left -= 1) {
    assert.equal(zip.readUInt32LE(at), 0x02014b50);
    const nameLength = zip.readUInt16LE(at + 28);
    const local = zip.readUInt32LE(at + 42);
    assert.equal(zip.readUInt32LE(local), 0x04034b50);
    assert.deepEqual(zip.subarray(local + 4, local + 30), zip.subarray(at + 6, at + 32), 'headers differ');
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength);
    const body = zip.subarray(local + 30 + nameLength, local + 30 + nameLength + zip.readUInt32LE(at + 20));
    const data = zip.readUInt16LE(at + 10) === 8 ? inflateRawSync(body) : body;
    assert.equal(data.length, zip.readUInt32LE(at + 24));
    assert.equal(crc32(data), zip.readUInt32LE(at + 16), `checksum of ${name}`);
    assert.equal(zip.readUInt32LE(at + 38) >>> 16, 0o100644);
    assert.ok(!Object.hasOwn(files, name) && name.startsWith(SKILL + '/') && !name.split('/').includes('..'));
    files[name] = data;
    at += 46 + nameLength;
  }
  assert.equal(at, end, 'the directory has extra bytes');
  return files;
}

describe('ZIP file', { skip: windows }, () => {
  test('holds exactly the skill and checked packages, is reproducible and runs offline', async t => {
    const home = newFolder();
    const from = newClone();
    const first = path.join(home, 'first.zip');
    const second = path.join(home, 'second.zip');
    write(path.join(from, 'skills', SKILL, '.DS_Store'), 'x');
    await done(home, ['--zip', first, '--dry-run'], { from });
    assert.ok(!exists(first));
    await done(home, ['--zip', first], { from });
    const expected = Object.entries(sourceTree).filter(([, value]) => value !== 'dir').map(([name, value]) => [`${SKILL}/${name}`, value]);
    const files = readZip(first);
    const manifest = JSON.parse(files[SKILL + '/runtime/bundle.json']);
    assert.equal(hash(files[SKILL + '/runtime/package-lock.json']), manifest.lockSha256);
    assert.ok(fs.statSync(first).size < 30_000_000);
    assert.ok(Object.keys(files).length < 5000);
    assert.ok(Object.values(files).every(data => data.length <= 30 * 1024 * 1024));
    const base = SKILL + '/runtime/bundle/';
    const overview = SKILL + '/runtime/' + manifest.overview.path;
    expected.push([overview, manifest.overview.sha256]);
    for (const { path, sha256, size } of manifest.files) {
      assert.equal(files[base + path].length, size);
      expected.push([base + path, sha256]);
    }
    for (const pkg of manifest.packages) {
      assert.ok(files[overview].toString().includes(pkg.name + ' ' + pkg.version + ' (' + pkg.licence + ')'));
      if (!pkg.licences.length) {
        assert.equal(pkg.name, 'isarray');
        assert.match(files[base + pkg.path + '/README.md'].toString(), /Permission is hereby granted/);
        assert.match(files[overview].toString(), /No separate licence file/);
      }
      for (const file of pkg.licences) assert.ok(files[base + file].length);
    }
    assert.ok(files[base + 'node_modules/kordoc/NOTICE']);
    assert.ok(files[base + 'node_modules/kordoc/THIRD_PARTY/rhwp-forms.txt']);
    assert.ok(files[base + 'node_modules/@rhwp/core/notices/THIRD_PARTY_LICENSES.md']);
    const actual = Object.entries(files).map(([name, data]) => [name, hash(data)]);
    assert.deepEqual(Object.fromEntries(actual), Object.fromEntries(expected));
    await done(home, ['--zip', second]);
    assert.deepEqual(fs.readFileSync(second), fs.readFileSync(first));
    await refused(home, home, ['--zip', first], /같은 이름의 파일/);
    await refused(home, home, ['--zip', path.join(home, 'no/dir.zip')], /폴더가 없습니다/);
    const unpacked = await compareOffline(t, newFolder('offline'), files, source, manifest);
    const bundle = path.join(unpacked, 'runtime/bundle');
    const extra = path.join(bundle, 'node_modules/extra.js');
    const command = [path.join(unpacked, 'scripts', SKILL + '.mjs'), 'setup', '--json'];
    const check = async () => {
      const result = await runNode(command, { env: childEnv(home) });
      assert.equal(result.code, 3, result.output);
      assert.equal(JSON.parse(result.stdout).error.code, 'not-set-up');
      assert.match(JSON.parse(result.stdout).error.message, /ZIP/);
    };
    write(extra, 'throw new Error()');
    await check();
    fs.unlinkSync(extra);
    const target = path.join(bundle, 'node_modules/jszip/lib/index.js');
    fs.chmodSync(target, 0o600);
    const bytes = fs.readFileSync(target);
    bytes[0] ^= 1;
    write(target, bytes);
    await check();
    const override = await runNode(command, { env: childEnv(home, { UADM_RUNTIME_DIR: process.env.UADM_RUNTIME_DIR }) });
    assert.equal(JSON.parse(override.stdout).status, 'ready');
    fs.unlinkSync(target);
    await check();
    fs.symlinkSync(path.join(process.env.UADM_RUNTIME_DIR, 'node_modules/jszip/lib/index.js'), target);
    await check();
  });

  test('missing runtime, a changed or absent file, links and a stale inventory prevent any output', async () => {
    const home = newFolder();
    const args = ['--target', 'claude', '--zip', path.join(home, 'missing.zip')];
    await refused(home, home, args, /없습니다[\s\S]*setup --yes/, { env: { UADM_RUNTIME_DIR: undefined } });
    const dir = newFolder('runtime');
    const env = { UADM_RUNTIME_DIR: dir };
    const list = JSON.parse(fs.readFileSync(path.join(source, 'runtime/bundle.json')));
    // An installed folder has no placeholders, they are added to the ZIP.
    const packaged = list.files.filter(item => !item.stub);
    const file = packaged[0].path;
    const target = path.join(dir, file);
    const original = path.join(process.env.UADM_RUNTIME_DIR, file);
    const bytes = fs.readFileSync(original);
    bytes[0] ^= 1;
    write(target, bytes);
    await refused(home, home, args, /내용[\s\S]*setup --yes/, { env });
    fs.unlinkSync(target);
    fs.symlinkSync(original, target);
    await refused(home, home, args, /경로[\s\S]*setup --yes/, { env });
    fs.unlinkSync(target);
    fs.copyFileSync(original, target);
    const result = await refused(home, home, args, /없습니다[\s\S]*setup --yes/, { env });
    assert.ok(result.output.includes(packaged[1].path));
    const from = newClone();
    fs.appendFileSync(path.join(from, 'skills', SKILL, 'runtime/package-lock.json'), '\n');
    await refused(home, home, args, /bundle.json[\s\S]*setup --yes/, { from });
  });

  test('takes only the files of the list: an unexpected or a missing file ends it without a ZIP', async () => {
    const home = newFolder();
    const args = ['--target', 'claude', '--zip', path.join(home, 'a.zip')];
    for (const name of ['.env', 'references/메모.md', 'lib/fonts/files/extra.ttf']) {
      const from = newClone();
      write(path.join(from, 'skills', SKILL, name), 'x');
      const result = await refused(home, home, args, /목록에 없는 파일이 스킬 폴더에 있습니다/, { from });
      assert.ok(result.output.includes(name));
      assert.ok(!result.output.split('목록에 없는')[1].includes(from), 'the message names a local path');
    }
    const from = newClone();
    fs.unlinkSync(path.join(from, 'skills', SKILL, 'data/exchange/xhtml-lat1.ent'));
    await refused(home, home, args, /스킬 폴더에 없습니다: data\/exchange\/xhtml-lat1\.ent/, { from });
    const without = newClone();
    fs.unlinkSync(path.join(without, 'zip-files.txt'));
    await refused(home, home, args, /목록이 없습니다: zip-files\.txt/, { from: without });
  });

  test('is refused inside the source, a target or an installed copy', async () => {
    const home = newFolder();
    const copy = inside(home, CLAUDE);
    await refused(home, home, ['--target', 'claude', '--zip', path.join(copy, 'x.zip')], /충돌/);
    await done(home, ['--target', 'claude', '--mode', 'copy']);
    for (const args of [
      ['--target', 'claude', '--zip', path.join(copy, 'new.zip')], // would end up in the source after the switch to a link
      ['--target', 'claude', '--mode', 'copy', '--zip', path.join(copy, 'references/new.zip')],
      ['--zip', path.join(copy, 'new.zip')],
      ['--zip', path.join(copy, 'lib/core/new.zip')],
      ['--zip', path.join(source, 'new.zip')],
    ]) await refused(home, home, args, /충돌/);
    await done(home, ['--target', 'claude']);
    await refused(home, home, ['--zip', path.join(copy, 'new.zip')], /충돌/);
    assert.deepEqual(tree(source), sourceTree);
    await done(home, ['--target', 'codex', '--zip', path.join(home, 'ok.zip')]);
    assert.ok(isLink(inside(home, CODEX)) && exists(path.join(home, 'ok.zip')));
  });

  test('is refused inside a source or copy that is spelled differently', async (t) => {
    const alias = path.join(clone, 'SKILLS', SKILL);
    if (!exists(alias)) {
      t.skip('this disk distinguishes upper and lower case');
      return;
    }
    const home = newFolder();
    await refused(source, home, ['--zip', path.join(alias, 'alias.zip')], /원본 폴더 안/);
    await done(home, ['--target', 'claude', '--mode', 'copy']);
    const copy = inside(home, `.CLAUDE/Skills/${SKILL}`);
    for (const args of [[], ['--target', 'claude']]) {
      await refused(home, home, [...args, '--zip', path.join(copy, 'alias.zip')], /폴더 안에는 만들 수 없습니다/);
    }
    // Two spellings of one folder are one target.
    fs.mkdirSync(inside(home, '.agents'));
    fs.symlinkSync('../.CLAUDE/skills', inside(home, '.agents/skills'));
    assert.match((await done(home, ['--target', 'all'])).stdout, /같은 폴더/);
    assertLink(inside(home, CLAUDE));
  });

  test('is refused inside a source that is reached through a link', async () => {
    const from = newClone();
    fs.renameSync(path.join(from, 'skills'), path.join(from, 'moved'));
    fs.symlinkSync('moved', path.join(from, 'skills'));
    const home = newFolder();
    const real = path.join(from, 'moved', SKILL);
    for (const folder of [path.join(from, 'skills', SKILL), real]) {
      await refused(from, home, ['--zip', path.join(folder, 'new.zip')], /원본 폴더 안/, { from });
    }
    await done(home, ['--target', 'claude'], { from });
    assert.equal(fs.readlinkSync(inside(home, CLAUDE)), real);
    await done(home, ['--target', 'claude', '--uninstall'], { from });
    assert.ok(!exists(inside(home, CLAUDE)));
  });
});

test('usage errors give exit code 2, a Korean message and no change', async () => {
  const home = newFolder();
  const cases = [
    [['--nope'], '알 수 없는 옵션입니다: --nope'],
    [['--zip'], '옵션에 값이 필요합니다: --zip'],
    [['--zip', '--dry-run'], '옵션에 값이 필요합니다: --zip'],
    [['--uninstall=1'], '값을 받지 않는 옵션입니다: --uninstall'],
    [['stray'], '옵션 없이 쓴 값이 있습니다: stray'],
    [['--target', 'x'], '--target 값은'],
    [['--target', 'all', '--scope', 'project'], '--project <폴더>가 필요합니다'],
    [['--target', 'all', '--project', 'x'], '--scope project와 함께'],
    [['--mode', 'copy'], '--target 또는 --zip이 필요합니다'],
    [['--uninstall'], '--target 또는 --zip이 필요합니다'],
    [['--zip', 'a.tar'], '.zip으로 끝나야 합니다'],
    [['--zip', 'a.zip', '--mode', 'copy'], '--target과 함께'],
    [['--target', 'all', '--uninstall', '--zip', 'a.zip'], '함께 쓸 수 없습니다'],
    [['--target', 'all', '--uninstall', '--mode', 'copy'], '--mode가 필요하지 않습니다'],
  ];
  for (const [args, message] of cases) {
    const { code, output } = await install(home, args);
    assert.equal(code, 2, `${args.join(' ')}: ${output}`);
    assert.ok(output.includes(message), `${args.join(' ')}: ${output}`);
    assert.doesNotMatch(output, /argument|Unknown|Unexpected/);
  }
  assert.deepEqual(tree(home), {});
});
