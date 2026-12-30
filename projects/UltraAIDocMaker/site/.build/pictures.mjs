// Builds the pictures of the intro page from real runs of the skill. Safe to run again at any time.
//
//   UADM_RUNTIME_DIR=<folder with node_modules> node projects/UltraAIDocMaker/site/.build/pictures.mjs
//
// Needs Google Chrome (CHROME=<path> for another place). Works offline.
// Writes ../pictures/*.png, ../social-preview.svg, ../social-preview.png and checks ../index.html.
// All institutions in docs/ are made up. Dot folders are left out of the published site.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { brotliDecompressSync } from 'node:zlib';

const here = dirname(fileURLToPath(import.meta.url));
const site = join(here, '..');
// --out <folder>: write there instead, to look at the result without changing the site.
const at = process.argv.indexOf('--out');
const out = at > 0 ? resolve(process.argv[at + 1]) : site;
mkdirSync(join(out, 'pictures'), { recursive: true });
const skill = join(site, '../skills/ultra-ai-doc-maker');
const runtime = process.env.UADM_RUNTIME_DIR;
const chrome = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
if (!runtime) throw new Error('Set UADM_RUNTIME_DIR.');

// page: the page to show, zero-based.
const DOCS = [{ name: 'letter', page: 0 }, { name: 'internal', page: 0 }, { name: 'report', page: 1 }];

const temp = mkdtempSync(join(tmpdir(), 'uadm-site-'));
try {
  const { openRhwp } = await import(pathToFileURL(join(skill, 'lib/adapters/rhwp.mjs')));
  const rhwp = join(runtime, 'node_modules/@rhwp/core');
  globalThis.measureTextWidth ??= (font, text) => {
    const size = Number(/([\d.]+)px/.exec(font)?.[1] ?? 10);
    return [...text].reduce((sum, c) => sum + (c.codePointAt(0) > 0x2e80 ? size : size / 2), 0);
  };
  const viewer = await openRhwp({
    module: await import(pathToFileURL(join(rhwp, 'rhwp.js'))),
    wasm: readFileSync(join(rhwp, 'rhwp_bg.wasm')),
  });
  for (const doc of DOCS) {
    const view = viewer.open(readFileSync(build(doc.name)));
    const svg = view.svg(doc.page);
    view.close();
    const [, w, h] = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg).map(Number);
    // The form sets a font of fixed width: Latin letters come from one, or the preview stretches them.
    const font = pathToFileURL(join(skill, 'ui/fonts/PretendardVariable.woff2'));
    shot(`<style>@font-face{font-family:P;src:url("${font}");font-weight:100 900;unicode-range:U+0-3F,U+7F-10FFFF}
      body{margin:0;background:#fff}svg{display:block}text,tspan{font-family:P,Menlo,monospace!important}</style>${svg}`,
    join(out, 'pictures', `${doc.name}.png`), Math.floor(w), Math.floor(h), 1.5);
  }
  social();
  checkPage();
} finally {
  rmSync(temp, { recursive: true, force: true });
}

function build(name) {
  const given = join(here, 'docs', `${name}.txt`);
  const run = spawnSync(process.execPath, [
    join(skill, 'scripts/ultra-ai-doc-maker.mjs'), 'build', join(here, 'docs', `${name}.ndjson`),
    ...(existsSync(given) ? ['--given', given] : []), '--out', temp, '--name', name, '--json',
  ], { encoding: 'utf8', env: { ...process.env, UADM_DATA_DIR: join(temp, 'data') } });
  const result = run.stdout ? JSON.parse(run.stdout) : {};
  const wrong = (result.findings ?? []).filter(f => f.group === 'rule' || f.group === 'style');
  if (run.status !== 0 || !result.hwpx || !result.docx || !result.final || wrong.length) {
    throw new Error(`${name}: code ${run.status} ${JSON.stringify(result.reasons ?? result.error)} ${JSON.stringify(wrong)} ${run.stderr}`);
  }
  console.log(`${name}: HWPX and DOCX made, no rule or style finding`);
  return result.hwpx;
}

function shot(html, out, width, height, scale = 1) {
  const page = join(temp, 'shot.html');
  writeFileSync(page, `<!doctype html><meta charset="utf-8">${html}`);
  rmSync(out, { force: true });
  const run = spawnSync(chrome, ['--headless=new', `--user-data-dir=${join(temp, 'profile')}`, '--no-first-run',
    '--disable-background-networking', '--allow-file-access-from-files', '--hide-scrollbars',
    `--force-device-scale-factor=${scale}`, `--window-size=${width},${height}`, '--virtual-time-budget=3000',
    `--screenshot=${out}`, pathToFileURL(page).href], { encoding: 'utf8', timeout: 60_000 });
  if (!existsSync(out)) throw new Error(`No picture ${out}: ${run.error ?? run.stderr}`);
  console.log(out, readFileSync(out).length, 'bytes');
}

function social() {
  const data = name => `data:image/png;base64,${readFileSync(join(out, 'pictures', `${name}.png`)).toString('base64')}`;
  const svg = readFileSync(join(here, 'social-preview.template.svg'), 'utf8')
    .replace('{{front}}', () => data('letter')).replace('{{back}}', () => data('internal'));
  writeFileSync(join(out, 'social-preview.svg'), svg);
  shot(`<style>body{margin:0}svg{display:block}</style>${svg}`, join(out, 'social-preview.png'), 1280, 640);
}

// The rule examples on the page must be those of the skill, and the font subset must hold every character.
function checkPage() {
  const html = readFileSync(join(site, 'index.html'), 'utf8');
  const rules = new Map(JSON.parse(readFileSync(join(skill, 'data/rules.json'), 'utf8')).map(r => [r.id, r]));
  const cells = [...html.matchAll(/<tr data-rule="(R\d{3})">([\s\S]*?)<\/tr>/g)];
  if (!cells.length) throw new Error('No rule examples on the page.');
  for (const [, id, row] of cells) {
    const { bad, good, source } = rules.get(id);
    for (const text of [bad, good, source.place]) {
      if (!row.includes(text)) throw new Error(`${id} on the page differs from data/rules.json: ${text}`);
    }
  }
  const missing = [...new Set(html.replace(/<style>[\s\S]*?<\/style>/, ''))]
    .filter(c => c > ' ' && !fontCharacters().has(c.codePointAt(0)));
  if (missing.length) throw new Error(`Not in fonts/sans-subset.woff2, build the subset again: ${missing.join(' ')}`);
  console.log(`index.html: ${cells.length} rule examples agree, all characters are in the font`);
}

function fontCharacters() {
  const b = readFileSync(join(site, 'fonts/sans-subset.woff2'));
  const known = ['cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2', 'post', 'cvt ', 'fpgm', 'glyf', 'loca'];
  let p = 48; let offset = 0; let cmap;
  for (let i = 0; i < b.readUInt16BE(12); i++) {
    const flags = b[p++]; if ((flags & 63) === 63) p += 4;
    let length = 0; let c;
    do { c = b[p++]; length = length * 128 + (c & 127); } while (c & 128);
    if (known[flags & 63] === 'cmap') cmap = [offset, length];
    offset += length;
  }
  const t = brotliDecompressSync(b.subarray(p, p + b.readUInt32BE(20))).subarray(cmap[0], cmap[0] + cmap[1]);
  const set = new Set();
  for (let i = 0; i < t.readUInt16BE(2); i++) {
    const s = t.subarray(t.readUInt32BE(8 + 8 * i));
    if (s.readUInt16BE(0) === 4) {
      const n = s.readUInt16BE(6) / 2;
      for (let k = 0; k < n; k++) {
        for (let u = s.readUInt16BE(16 + 2 * n + 2 * k); u <= s.readUInt16BE(14 + 2 * k) && u < 65535; u++) set.add(u);
      }
    }
  }
  return set;
}
