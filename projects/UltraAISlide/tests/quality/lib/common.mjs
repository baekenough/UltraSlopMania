import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { PNG } from 'pngjs';
import * as playwright from 'playwright';

export const QA = resolve(import.meta.dirname, '..');
export const SKILL = resolve(QA, '../../skills/ultra-ai-slide');
/** Results stay outside the repository. */
export const OUT = resolve(process.env.UAS_QA_OUT || join(tmpdir(), 'uas-quality'));
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const round = (v, d = 1) => Math.round(v * 10 ** d) / 10 ** d;
export const stripWs = s => String(s).normalize('NFC').replace(/\s+/gu, '');

export function args(options) {
  return parseArgs({ allowPositionals: true, options: Object.fromEntries(
    Object.entries({ out: 'string', help: 'boolean', ...options }).map(([k, type]) => [k, { type }])) });
}
export function outDir(path, name) {
  const dir = resolve(path ?? join(OUT, name + '-' + new Date().toISOString().replace(/[:.]/g, '-')));
  if (existsSync(join(dir, 'result.json'))) throw new Error('output folder already holds a result, choose a new one: ' + dir);
  mkdirSync(dir, { recursive: true });
  return dir;
}
export function tempDir() { return mkdtempSync(join(tmpdir(), 'uas-qa-')); }
export function dropTemp(dir) { if (dir.startsWith(join(tmpdir(), 'uas-qa-'))) rmSync(dir, { recursive: true, force: true }); }

/** Runs a tool, prints one JSON result, exits 0 ok / 1 check failed / 2 the tool itself broke. */
export async function tool(name, usage, main) {
  if (process.argv.includes('--help')) { console.error(usage); return; }
  let result;
  try { result = await main(); } catch (error) {
    process.exitCode = 2;
    console.log(JSON.stringify({ tool: name, ok: false, broken: true, error: String(error.stack || error) }, null, 2));
    return;
  }
  result = { tool: name, date: new Date().toISOString(), ...result };
  if (result.out) writeFileSync(join(result.out, 'result.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
  process.exitCode = result.ok ? 0 : 1;
}

/** One gate. No recorded check means "not run", which is not a pass. */
export class Gate {
  constructor(id, title) { Object.assign(this, { id, title, checked: 0, failures: [], warnings: [], notRun: [], data: {} }); }
  check(ok, code, detail = {}) { this.checked++; if (!ok) this.failures.push({ code, ...detail }); return ok; }
  warn(code, detail = {}) { this.warnings.push({ code, ...detail }); }
  skip(reason) { this.notRun.push(reason); }
  json() {
    const status = this.failures.length ? 'fail' : this.notRun.length || !this.checked ? 'not run' : 'pass';
    const { id, title, checked, failures, warnings, notRun, data } = this;
    return { id, title, status, checked, failureCount: failures.length, failures: failures.slice(0, 60), warnings: warnings.slice(0, 60), notRun, data };
  }
}

/** Playwright's own browser with a throw-away profile; never the user's Chrome. */
export const launch = (name = 'chromium') => playwright[name].launch({ headless: true });

export const png = buffer => PNG.sync.read(buffer);
export function pixelDiff(a, b, threshold = 60) {
  if (a.width !== b.width || a.height !== b.height) return { ratio: 1, box: null };
  let count = 0, x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
  for (let i = 0, p = 0; i < a.data.length; i += 4, p++) {
    if (Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]) > threshold) {
      count++;
      const x = p % a.width, y = (p / a.width) | 0;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
  }
  return { count, ratio: count / (a.width * a.height), box: count ? [x0, y0, x1, y1] : null };
}
/** Box blur by averaging blocks: hides antialiasing, keeps real differences in shadows, gradients and masks. */
export function blocks(image, size = 8) {
  const w = Math.floor(image.width / size), h = Math.floor(image.height / size);
  const data = Buffer.alloc(w * h * 4, 255);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) {
    let sum = 0;
    for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) sum += image.data[((y * size + j) * image.width + x * size + i) * 4 + c];
    data[(y * w + x) * 4 + c] = Math.round(sum / size / size);
  }
  return { width: w, height: h, data };
}
/** Largest share of pixels with one colour: 1 means an empty picture. */
export function flatness(image) {
  const seen = new Map();
  let top = 0;
  for (let i = 0; i < image.data.length; i += 4) {
    const k = image.data[i] << 16 | image.data[i + 1] << 8 | image.data[i + 2];
    const n = (seen.get(k) ?? 0) + 1;
    seen.set(k, n);
    if (n > top) top = n;
  }
  return top / (image.width * image.height);
}

/** Tiles images like the reference sheets: magenta gutters, left to right, top to bottom. */
export function contactSheet(files, target, { columns, rows, width, gray = false }) {
  const list = target + '.txt';
  writeFileSync(list, files.map(f => `file '${f}'\nduration 1\n`).join(''));
  const filter = `scale=${width}:-2:flags=lanczos${gray ? ',format=gray,format=rgb24' : ',format=rgb24'},tile=${columns}x${rows}:margin=8:padding=8:color=magenta`;
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-vf', filter, '-fps_mode', 'passthrough', target.includes('%') ? target : '-update', ...(target.includes('%') ? [] : ['1', target])]);
  rmSync(list);
}
export const run = (cmd, argv, options = {}) => spawnSync(cmd, argv, { encoding: 'utf8', maxBuffer: 1 << 28, ...options });
