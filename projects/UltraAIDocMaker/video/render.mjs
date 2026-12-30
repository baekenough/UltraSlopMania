// Builds the documents with the skill, films the page and mixes the sound. Safe to run again.
//
//   UADM_RUNTIME_DIR=<folder with node_modules> node video/render.mjs
//     --still 1,5.5,12   only these frames, as PNG
//     --work <folder>    folder for documents, stills and parts (default: out)
//     --jobs <n>         browsers at the same time (default 2)
//     --threads <n>      threads of the final encoding (default 3)
//     --serve            shows the film in a browser of your own until Ctrl+C
//
// Needs Node 22 or newer (WebSocket), Google Chrome (CHROME=<path>) and ffmpeg. No network.
// Writes docs/media/ultra-ai-doc-maker-intro.mp4 and site/poster.jpg.
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { cuts, duration, fps } from './cues.mjs';
import { synthesize } from './sound.mjs';

const video = dirname(fileURLToPath(import.meta.url));
const project = join(video, '..');
const skill = join(project, 'skills/ultra-ai-doc-maker');
const runtime = process.env.UADM_RUNTIME_DIR;
const chrome = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
if (!runtime) throw new Error('Set UADM_RUNTIME_DIR.');
const { values: options } = parseArgs({ options: {
  still: { type: 'string' }, work: { type: 'string' }, jobs: { type: 'string', default: '2' }, threads: { type: 'string', default: '3' }, serve: { type: 'boolean' },
} });
const work = resolve(options.work ?? join(project, 'out'));
mkdirSync(work, { recursive: true });
const temp = mkdtempSync(join(work, 'run-'));
const LIMIT = 9_600_000; // The player of GitHub takes 10 MB.

// name, page, zero-based
const DOCS = [['letter', 0], ['report', 1], ['announcement', 0], ['minutes', 0], ['form', 0], ['plan', 1]];
const SENTENCE = [['가온시는 '], ['새로운 도약을 위해 ', 'S02', '새로운 도약'], ['2027. 2. 1.(월)부터 '], ['전기 설비를 '], ['획기적으로 ', 'S09', '획기적으로'], ['교체합니다.']];
const CHECKS = [
  { rule: 'R014', bad: '2027. 2. 1.(화)', good: '2027. 2. 1.(월)', source: '2025 행정업무운영 편람, 44쪽', name: '2025 행정업무운영 편람', place: 'p.44' },
  { rule: 'R017', bad: '금35,000,000원', good: '금35,000,000원(금삼천오백만원)', note: '지급하는 금액. ', source: '행정업무의 운영 및 혁신에 관한 규정 시행규칙 제2조 제2항', name: '시행규칙', place: '제2조 제2항' },
  { rule: 'R032', bad: '해든군수', good: '해든군수(문화관광과장)', source: '행정업무의 운영 및 혁신에 관한 규정 시행규칙 제4조 제2항', name: '시행규칙', place: '제4조 제2항' },
];
const NAMES = [['rhwp', '문서 미리보기'], ['kordoc', 'HWPX 파일 만들기'], ['humanizer-ko', '문체 기준']];

function build(name) {
  const run = spawnSync(process.execPath, [join(skill, 'scripts/ultra-ai-doc-maker.mjs'), 'build',
    join(video, 'fixtures', `${name}.ndjson`), '--out', temp, '--name', name, '--json'],
  { encoding: 'utf8', env: { ...process.env, UADM_DATA_DIR: join(temp, 'data') } });
  if (run.status !== 0) throw new Error(`${name}: ${run.stderr || run.stdout}`);
  return JSON.parse(run.stdout);
}

async function material() {
  const { openRhwp } = await import(pathToFileURL(join(skill, 'lib/adapters/rhwp.mjs')));
  const rhwp = join(runtime, 'node_modules/@rhwp/core');
  globalThis.measureTextWidth ??= (font, text) => {
    const size = Number(/([\d.]+)px/.exec(font)?.[1] ?? 10);
    return [...text].reduce((sum, c) => sum + (c.codePointAt(0) > 0x2e80 ? size : size / 2), 0);
  };
  const viewer = await openRhwp({ module: await import(pathToFileURL(join(rhwp, 'rhwp.js'))), wasm: readFileSync(join(rhwp, 'rhwp_bg.wasm')) });
  const pages = DOCS.map(([name, page]) => {
    const result = build(name);
    const wrong = result.findings.filter(f => f.group === 'rule' || f.group === 'style');
    if (!result.final || !result.docx || wrong.length) throw new Error(`${name}: not clean ${JSON.stringify([result.reasons, wrong])}`);
    const view = viewer.open(readFileSync(result.hwpx));
    const svg = view.svg(page);
    view.close();
    return svg;
  });
  // The film may show only findings that the program really reports.
  const { findings } = build('checks');
  for (const c of CHECKS) {
    if (!findings.some(f => f.rule === c.rule && f.group === 'rule' && f.severity !== 'info' && f.text === c.bad && f.source.name.includes(c.name) && f.source.place.includes(c.place))) throw new Error(`No such finding: ${c.rule} ${c.bad}`);
  }
  for (const [, rule, text] of SENTENCE.filter(s => s[1])) {
    if (!findings.some(f => f.rule === rule && f.group === 'style' && f.text === text)) throw new Error(`No such finding: ${rule} ${text}`);
  }
  console.log('documents built, findings confirmed');
  return { pages, sentence: SENTENCE.map(s => [s[0], Boolean(s[1])]), checks: CHECKS, names: NAMES,
    logo: readFileSync(join(skill, 'ui/logo.svg'), 'utf8') };
}

async function serve(data) {
  const files = new Map([
    ['/', ['text/html', readFileSync(join(video, 'index.html'))]],
    ['/data.json', ['application/json', JSON.stringify(data)]],
    ['/font.woff2', ['font/woff2', readFileSync(join(skill, 'ui/fonts/PretendardVariable.woff2'))]],
    ['/video/style.css', ['text/css', readFileSync(join(video, 'style.css'))]],
    ...['film.mjs', 'cues.mjs'].map(f => [`/video/${f}`, ['text/javascript', readFileSync(join(video, f))]]),
  ]);
  const server = createServer((req, res) => {
    const file = files.get(req.url.split('?')[0]);
    res.writeHead(file ? 200 : 404, { 'content-type': `${file?.[0] ?? 'text/plain'}; charset=utf-8` });
    res.end(file?.[1]);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { server, url: `http://127.0.0.1:${server.address().port}/` };
}

const browsers = new Set();
async function camera(url, number) {
  const child = spawn(chrome, ['--headless=new', `--user-data-dir=${join(temp, `chrome-${number}`)}`, '--no-first-run',
    '--disable-background-networking', '--hide-scrollbars', '--force-color-profile=srgb', '--remote-debugging-port=0', 'about:blank'],
  { stdio: ['ignore', 'ignore', 'pipe'] });
  browsers.add(child);
  const address = await new Promise((ok, no) => {
    let text = '';
    child.stderr.on('data', d => { text += d; const m = /ws:\/\/\S+/.exec(text); if (m) ok(m[0]); });
    child.on('exit', () => no(new Error(`Chrome: ${text}`)));
  });
  const targets = await (await fetch(`http://${new URL(address).host}/json`)).json();
  const socket = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
  await once(socket, 'open');
  let id = 0; const waiting = new Map();
  socket.onmessage = e => { const m = JSON.parse(e.data); const w = waiting.get(m.id); if (w) { waiting.delete(m.id); m.error ? w[1](new Error(m.error.message)) : w[0](m.result); } };
  const call = (method, params = {}) => new Promise((ok, no) => { waiting.set(++id, [ok, no]); socket.send(JSON.stringify({ id, method, params })); });
  const run = async expression => {
    const r = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  await call('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  await call('Page.navigate', { url: `${url}?capture` });
  for (let i = 0; !await run('Boolean(window.VIDEO)'); i++) {
    if (i > 100) throw new Error(`The film page did not start: ${await run('import("/video/film.mjs").then(() => "", e => e.stack)')}`);
    await new Promise(ok => setTimeout(ok, 100));
  }
  return {
    async frame(index) {
      await run(`VIDEO.seek(${index / fps})`);
      return Buffer.from((await call('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true })).data, 'base64');
    },
    close() { socket.close(); child.kill(); browsers.delete(child); },
  };
}

function ffmpeg(args, input = 'ignore') {
  const child = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: [input, 'inherit', 'inherit'] });
  child.stdin?.on('error', () => {});
  const done = new Promise((ok, no) => { child.on('error', no); child.on('exit', c => (c === 0 ? ok() : no(new Error(`ffmpeg ${c}`)))); });
  done.catch(() => {});
  return { child, done };
}

async function film(url) {
  const total = duration * fps, size = 2 * fps;
  const parts = Array.from({ length: Math.ceil(total / size) }, (_, i) => ({ first: i * size, last: Math.min(total, (i + 1) * size), file: join(temp, `part-${i}.mkv`) }));
  const open = [...parts];
  await Promise.all(Array.from({ length: Number(options.jobs) }, async (_, n) => {
    const cam = await camera(url, n);
    for (let p; (p = open.shift());) {
      const { child, done } = ffmpeg(['-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'png', '-i', 'pipe:0',
        '-vf', 'scale=in_range=pc:out_range=tv:out_color_matrix=bt709,format=yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '6', '-threads', '1', p.file], 'pipe');
      for (let i = p.first; i < p.last; i++) {
        if (!child.stdin.write(await cam.frame(i))) await Promise.race([once(child.stdin, 'drain'), done]);
      }
      child.stdin.end();
      await done;
      console.log(`part ${parts.indexOf(p) + 1}/${parts.length}`);
    }
    cam.close();
  }));
  const list = join(temp, 'parts.txt'), wav = join(temp, 'sound.wav'), result = join(temp, 'film.mp4');
  writeFileSync(list, parts.map(p => `file '${p.file}'\n`).join(''));
  writeFileSync(wav, synthesize());
  const colour = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv'];
  // Two passes with the bit rate that fills the limit.
  const sound = 160_000;
  let rate = Math.floor(LIMIT * 8 / duration * .94 - sound);
  const input = ['-f', 'concat', '-safe', '0', '-i', list];
  const encode = ['-map', '0:v', '-c:v', 'libx264', '-threads', options.threads, '-preset', 'slower', '-tune', 'animation', '-pix_fmt', 'yuv420p', ...colour, '-passlogfile', join(temp, 'pass')];
  for (let bytes = Infinity, i = 0; bytes > LIMIT; rate = Math.floor(rate * .96), i++) {
    if (i > 3) throw new Error('The film is larger than GitHub takes.');
    await ffmpeg([...input, ...encode, '-b:v', String(rate), '-pass', '1', '-an', '-f', 'null', '/dev/null']).done;
    await ffmpeg([...input, '-i', wav, ...encode, '-map', '1:a', '-b:v', String(rate), '-pass', '2', '-c:a', 'aac', '-b:a', String(sound),
      '-map_metadata', '-1', '-movflags', '+faststart', result]).done;
    bytes = statSync(result).size;
    console.log(`${rate} bit/s: ${bytes} bytes`);
  }
  const media = join(project, 'docs/media');
  mkdirSync(media, { recursive: true });
  await ffmpeg(['-ss', String(cuts.done + 1.5), '-i', result, '-frames:v', '1', '-vf', 'scale=1280:-1', '-q:v', '3', '-map_metadata', '-1', join(project, 'site/poster.jpg')]).done;
  renameSync(result, join(media, 'ultra-ai-doc-maker-intro.mp4'));
}

let server;
try {
  const stage = await serve(await material());
  server = stage.server;
  if (options.serve) {
    console.log(stage.url);
    await once(process, 'SIGINT');
  } else if (options.still) {
    const cam = await camera(stage.url, 0);
    for (const s of options.still.split(',').map(Number)) writeFileSync(join(work, `still-${s.toFixed(2).padStart(5, '0')}.png`), await cam.frame(Math.round(s * fps)));
    cam.close();
  } else await film(stage.url);
} finally {
  for (const b of browsers) b.kill();
  server?.close(); server?.closeAllConnections();
  await new Promise(ok => setTimeout(ok, 300));
  rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
