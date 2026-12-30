import assert from 'node:assert/strict';
import fs from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readZip } from '../../../skills/ultra-ai-doc-maker/lib/adapters/zip.mjs';
import { DOC_TYPES } from '../../../skills/ultra-ai-doc-maker/lib/core/constants.mjs';
import { readDocxContent } from '../../../skills/ultra-ai-doc-maker/lib/docx/content.mjs';
import { readHwpxContent } from '../../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs';
import { proveLogo } from '../../../skills/ultra-ai-doc-maker/lib/logo/proof.mjs';
import { png } from '../../logo/draw.mjs';
import { childEnv, projectRoot, runNode } from './helpers.mjs';

const skill = 'ultra-ai-doc-maker';
const wrapper = fileURLToPath(new URL('./doctor-cli.mjs', import.meta.url));
const read = path => fs.readFileSync(path, 'utf8');
const models = [
  'letter-hall-closure', 'report-library-hours', 'internal-parking-trial', 'announcement-night-market',
  'minutes-road-committee', 'plan-snow-removal', 'press-shuttle-bus', 'form-handover',
];

async function exercise(root, folder, runtime, manifest, t) {
  const bin = join(folder, 'bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.symlinkSync(process.execPath, join(bin, basename(process.execPath)));
  const trace = join(folder, 'trace');
  const connected = join(folder, 'connected');
  fs.mkdirSync(connected);
  fs.chmodSync(connected, 0o777);
  const preload = new URL('./offline.mjs', import.meta.url);
  preload.searchParams.set('trace', trace);
  let count = 0;
  async function run(...args) {
    const home = join(folder, 'empty-' + count++);
    fs.mkdirSync(home);
    const env = childEnv(home, { PATH: bin });
    if (args[0] === 'logo' || args.includes('letter')) {
      env.UADM_DATA_DIR = connected;
      env.UADM_DATA_SHARED = '1';
    }
    if (runtime) env.UADM_RUNTIME_DIR = runtime;
    const command = args[0] === 'doctor' ? [wrapper, join(root, 'lib/server/cli.mjs')]
      : [join(root, 'scripts', skill + '.mjs'), ...args, '--json'];
    const result = await runNode(['--import', preload.href, ...command], { cwd: folder, env, timeout: 60000 });
    assert.equal(result.code, 0, args[0] + ' ' + result.output.slice(0, 750));
    return JSON.parse(result.stdout);
  }

  const output = {};
  fs.writeFileSync(join(folder, 'mark.png'), png());
  const logo = await run('logo', 'register', 'mark.png', '--institution', '가온시', '--agree');
  assert.equal(logo.institution, '가온시');
  for (const name of models) {
    const file = join(projectRoot, 'tests/golden', name, 'model.ndjson');
    const { type } = JSON.parse(read(file).split('\n')[0]);
    const flags = type === 'report' ? ['--embed-fonts'] : [];
    const built = await run('build', file, '--out', folder, '--name', type, ...flags);
    const hwpx = fs.readFileSync(built.hwpx);
    const docx = fs.readFileSync(built.docx);
    output[type] = {
      hwpx: await readHwpxContent(hwpx),
      docx: await readDocxContent(docx),
    };
    const fonts = [...readZip(docx)].filter(([name]) => /^word\/fonts\/.+\.odttf$/.test(name));
    assert.equal(fonts.length > 0, type === 'report');
    assert.ok(fonts.every(([, bytes]) => bytes.length > 32));
    assert.ok(![...readZip(hwpx).keys()].some(name => /\.(?:odttf|ttf|otf)$/i.test(name)));
    if (type === 'letter') {
      assert.equal(built.logo.used, true);
      assert.deepEqual(proveLogo(hwpx, docx, logo), { equal: true, differences: [] });
      for (const file of [built.hwpx, built.docx]) {
        const check = await run('check', file, '--institution', '가온시', '--type', 'letter');
        assert.deepEqual(check.untrusted.findings.filter(finding => finding.severity === 'error'), []);
      }
      const again = await run('convert', built.hwpx, '--out', 'converted.docx');
      assert.equal(again.equal, true);
      output[type].converted = await readDocxContent(fs.readFileSync(again.docx));
    }
  }
  assert.deepEqual(Object.keys(output).sort(), Object.keys(DOC_TYPES).sort());
  assert.equal((await run('forms', 'search', 'F0620')).untrusted.length, 1);
  const doctor = await run('doctor');
  assert.equal(doctor.ok, true);
  assert.equal(doctor.place.dataLasts, 'no');
  assert.equal((await run('setup', '--yes')).status, 'ready');
  const lines = new Set(read(trace).trim().split('\n'));
  assert.ok(!lines.has('blocked'));
  assert.ok(lines.has('convert-child.mjs'));
  if (runtime) assert.ok(lines.has('probe.mjs'));
  const used = [...lines].filter(name => name.startsWith('node_modules/'));
  const known = new Set(manifest.files.map(entry => entry.path));
  assert.deepEqual(used.filter(name => !known.has(name)), []);
  assert.ok(used.includes('node_modules/@rhwp/core/rhwp_bg.wasm'));
  assert.ok(used.includes('node_modules/kordoc/dist/index.js'));
  assert.ok(used.length > 300);
  t.diagnostic((runtime ? 'full' : 'zip') + ' traced files: ' + used.length);
  return output;
}

export async function compareOffline(t, root, files, source, manifest) {
  const unpacked = join(root, '읽기 전용 스킬');
  const dirs = new Set();
  for (const [name, data] of Object.entries(files)) {
    const path = join(unpacked, name);
    fs.mkdirSync(dirname(path), { recursive: true });
    fs.writeFileSync(path, data, { flag: 'wx', mode: 0o444 });
    for (let dir = dirname(path); dir !== root; dir = dirname(dir)) dirs.add(dir);
  }
  for (const dir of dirs) fs.chmodSync(dir, 0o555);
  try {
    const full = await exercise(source, join(root, 'full'), process.env.UADM_RUNTIME_DIR, manifest, t);
    const zip = await exercise(join(unpacked, skill), join(root, 'zip'), null, manifest, t);
    assert.deepEqual(zip, full);
  } finally {
    for (const dir of dirs) fs.chmodSync(dir, 0o700);
  }
  return join(unpacked, skill);
}
