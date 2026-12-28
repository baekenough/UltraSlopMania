import { constants, lstat, open, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { APP_NAME, VERSION, MIN_SLIDES, MAX_SLIDES, DEFAULT_SLIDES, LIMITS } from '../core/constants.mjs';
import { sanitizeText } from '../core/text.mjs';
import { THEME_IDS } from '../core/themes.mjs';

/** @typedef {{stdin:NodeJS.ReadableStream, stdout:NodeJS.WritableStream, stderr:NodeJS.WritableStream, env:Record<string,string|undefined>, cwd:string}} IO */
const skillRoot = fileURLToPath(new URL('../../', import.meta.url));
const flags = {
  serve: 'port engine run topic topic-file count theme out overwrite once fresh data-dir strict-engine no-edit concurrency idle-exit',
  build: 'out pptx theme topic no-steps transition overwrite',
  fetch: 'run out pptx wait port overwrite',
  push: 'outline slide topic count finish url port wait run',
  stop: 'url port run',
  'launch-config': 'project engine print',
  doctor: 'engine deep'
};
const bools = new Set('json overwrite once fresh strict-engine no-edit no-steps outline finish print deep help'.split(' '));
const help = [
  APP_NAME + ' ' + VERSION + '   node scripts/ultra-ai-slide.mjs <명령> [옵션]',
  '  build <파일|-> --out <발표.html> [--pptx <파일>] [--theme <테마>] [--topic <주제>] [--no-steps] [--transition fade|push|none] [--overwrite]',
  '  serve [--port <포트>] [--engine <엔진>] [--topic <주제> | --topic-file <파일> | --run <실행 ID>] [--count 3-20] [--theme <테마>] [--out <파일>] [--overwrite] [--once] [--fresh] [--data-dir <폴더>] [--strict-engine] [--no-edit] [--concurrency 1-10] [--idle-exit <분>]',
  '  push [파일|-] [--outline | --slide <번호>] [--topic <주제>] [--count <장수>] [--finish] [--run <실행 ID>] [--url <주소>] [--port <포트>] [--wait <초>]',
  '  fetch --run <실행 ID> --out <발표.html> [--pptx <파일>] [--wait <초>] [--port <포트>] [--overwrite]',
  '  stop [--run <실행 ID>] [--url <주소>] [--port <포트>]',
  '  launch-config --project <폴더> [--engine <엔진>] [--print]',
  '  doctor [--engine <엔진>] [--deep]',
  '엔진은 auto, claude, codex, host, mock 중에서 선택하십시오. --json으로 결과를 받습니다.',
  '테마는 ' + THEME_IDS.join(', ') + ' 중에서 선택하십시오. --version으로 버전을 확인합니다.'
].join('\n');

class Invalid extends Error {}
function check(valid, message = '인수를 확인하십시오. --help에서 사용법을 볼 수 있습니다.') {
  if (!valid) throw new Invalid(message);
}
function parse(command, args) {
  check(Object.hasOwn(flags, command));
  const options = Object.fromEntries((flags[command] + ' json help').split(' ')
    .map(k => [k, { type: bools.has(k) ? 'boolean' : 'string' }]));
  let parsed;
  try {
    parsed = parseArgs({ args, options, allowPositionals: true });
  } catch {
    throw new Invalid('명령 옵션과 값을 확인하십시오. --help에서 사용법을 볼 수 있습니다.');
  }
  const { values: v, positionals } = parsed;
  if (v.help) return v;
  check(positionals.length <= (['build', 'push'].includes(command) ? 1 : 0));
  v.file = positionals[0];
  for (const [key, low, high] of [
    ['port', 1, 65535], ['count', command === 'push' ? 1 : MIN_SLIDES, MAX_SLIDES],
    ['concurrency', 1, 10], ['slide', 1, MAX_SLIDES], ['idle-exit', 0, 35791], ['wait', 0, 2147483]
  ]) {
    if (v[key] === undefined) continue;
    const num = Number(v[key]);
    check(/^\d+$/.test(v[key]) && num >= low && num <= high);
    if (key !== 'port') v[key] = num;
  }
  check(v.theme === undefined || THEME_IDS.includes(v.theme));
  check(v.engine === undefined || ['auto', 'claude', 'codex', 'mock', 'host'].includes(v.engine));
  check(v.transition === undefined || ['fade', 'push', 'none'].includes(v.transition));
  check(!(v.outline && v.slide));
  check(v.topic === undefined || v['topic-file'] === undefined, '--topic과 --topic-file 중 하나만 지정하십시오.');
  if (v.run !== undefined && ['push', 'stop'].includes(command)) {
    check(/^[\w-]{1,128}$/.test(v.run), '--run에 올바른 실행 ID를 지정하십시오.');
    if (command === 'push') {
      check(!v.outline && (v.slide || (v.finish && !v.file)),
        'push의 --run은 --slide 또는 입력 파일 없는 --finish와 함께 사용하십시오.');
    }
  }
  if (command === 'serve' && v.run !== undefined) {
    check(/^[\w-]{1,128}$/.test(v.run) && v.engine === 'host' && !v.fresh && v.topic === undefined && v['topic-file'] === undefined,
      '--run은 --engine host와 함께 사용하십시오. 주제와 --fresh는 생략하십시오.');
  }
  if (command === 'fetch') check(v.run && /^[\w-]{1,128}$/.test(v.run) && v.out, '--run으로 실행 ID와 --out으로 저장 경로를 지정하십시오.');
  if (v.topic !== undefined) {
    v.topic = sanitizeText(v.topic, LIMITS.topic);
    check(v.topic, '발표 주제를 입력하십시오.');
  }
  for (const key of ['file', 'out', 'topic-file', 'project', 'pptx', 'data-dir', 'url']) {
    if (v[key] !== undefined) check(v[key].trim());
  }
  if (command === 'build') check(v.file && v.out, '입력 파일 또는 - 와 --out 경로를 지정하십시오.');
  if (command === 'launch-config') check(v.project, '--project로 프로젝트 폴더를 지정하십시오.');
  return v;
}

const explanations = {
  empty: '비어 있거나 너무 긴 줄입니다.', 'too-long': '줄이 너무 깁니다.', 'not-json': 'JSON 형식이 아닙니다.',
  'unknown-type': '줄 유형을 확인하십시오.', 'wrong-source': '입력 위치가 맞지 않습니다.',
  'wrong-kind': '슬라이드 유형에 맞지 않습니다.', 'bad-number': '번호를 확인하십시오.',
  'too-many': '항목 수가 한도를 넘습니다.', 'late-deck': '발표 정보는 목차 앞에 적으십시오.',
  'unknown-slide': '먼저 목차에 슬라이드를 추가하십시오.', 'missing-text': '필수 문구가 없습니다.'
};

function skippedLine({ line, reason }) {
  const detail = Object.hasOwn(explanations, reason) ? explanations[reason] : '입력 형식을 확인하십시오.';
  return line + '번째 줄을 건너뛰었습니다. ' + detail;
}

function conflicts() {
  throw new Invalid('출력 파일이 이미 있습니다. 다른 이름을 쓰거나 덮어쓰려면 --overwrite를 지정하십시오.');
}

// Preflight both outputs before writing either one. Exclusive creation closes the race with another CLI.
async function checkOutputs(paths, overwrite) {
  if (overwrite) return;
  for (const path of paths.filter(Boolean)) {
    try {
      await lstat(path);
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    conflicts();
  }
}
function identity(stat) {
  return [stat.dev, stat.ino, stat.size, stat.ctimeNs, stat.mtimeNs].join('/');
}
async function writeOutput(path, bytes, overwrite, previous) {
  let handle;
  let existing = false;
  try {
    handle = await open(path, 'wx');
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    if (!overwrite && !previous) conflicts();
    existing = true;
    handle = await open(path, constants.O_WRONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  }
  try {
    const before = await handle.stat({ bigint: true });
    if (!before.isFile()) throw new Error('일반 파일이 아닙니다.');
    if (existing && !overwrite && identity(before) !== previous) conflicts();
    await handle.truncate(0);
    await handle.writeFile(bytes);
    return identity(await handle.stat({ bigint: true }));
  } finally {
    await handle.close();
  }
}
function outputFailure(error, warn) {
  if (error instanceof Invalid) throw error;
  warn('출력 파일을 저장할 수 없습니다. 폴더와 쓰기 권한을 확인하십시오.');
  return 7;
}
const fallbackNumbers = deck => deck.slides.filter(s => s.fallback).map(s => s.n);

/** @param {import('../core/types.mjs').DeckSpec} deck @param {(message:string)=>void} warn */
export function parserIssues(deck, warn) {
  const issues = [];
  for (const slide of deck.slides) {
    for (const warning of slide.warnings ?? []) {
      if (warning === 'late-art') {
        const detail = '그림이 이미 정해져 늦게 받은 art를 무시했습니다. head 바로 다음 줄에 art를 넣으십시오.';
        issues.push({ n: slide.n, code: warning, id: null, detail });
        warn(slide.n + '장 ' + detail);
        continue;
      }
      if (warning.startsWith('unused-text:')) {
        const detail = warning.slice('unused-text:'.length);
        issues.push({ n: slide.n, code: 'unused-text', id: null, detail });
        continue;
      }
      if (!warning.startsWith('truncated:')) continue;
      const detail = warning.slice('truncated:'.length);
      issues.push({ n: slide.n, code: 'truncated', id: null, detail });
      warn(slide.n + '장 ' + detail + '의 입력 글이 길어 일부를 줄였습니다. 문구를 확인하십시오.');
    }
  }
  for (const issue of deck.issues ?? []) {
    issues.push({ ...issue, id: null });
    warn(issue.n + '장 ' + issue.detail);
  }
  return issues;
}

async function build(v, io, print, warn) {
  const html = resolve(io.cwd, v.out);
  const pptx = v.pptx ? resolve(io.cwd, v.pptx) : null;
  check(html !== pptx, 'HTML과 PPTX의 저장 경로를 다르게 지정하십시오.');
  try {
    await checkOutputs([html, pptx], v.overwrite);
  } catch (error) {
    return outputFailure(error, warn);
  }
  let text;
  try {
    if (v.file === '-') {
      const chunks = [];
      for await (const chunk of io.stdin) chunks.push(Buffer.from(chunk));
      text = Buffer.concat(chunks).toString('utf8');
    } else {
      text = await readFile(resolve(io.cwd, v.file), 'utf8');
    }
  } catch {
    throw new Invalid('입력 파일을 읽을 수 없습니다. 경로와 읽기 권한을 확인하십시오.');
  }
  const { parseDeckText } = await import('../core/spec.mjs');
  const { deck, skipped, unused, unusedOmitted } = parseDeckText(text, { theme: v.theme, topic: v.topic });
  for (const issue of skipped) warn(skippedLine(issue));
  for (const { line, detail } of unused) {
    warn(line + '번째 줄의 ' + JSON.stringify(detail) + ' 필드에 적은 글은 표시되지 않습니다.');
  }
  if (unusedOmitted) warn('화면에 표시되지 않은 글 중 ' + unusedOmitted + '건은 경고 한도를 넘어 필드명을 생략했습니다.');
  if (!deck.slides.length) {
    warn('사용할 슬라이드가 없습니다. slide와 head 줄을 확인하십시오.');
    return 5;
  }
  const { layoutDeck } = await import('../core/layout.mjs');
  const { buildDeckHtml } = await import('../deck/build-html.mjs');
  const scene = layoutDeck(deck);
  const issues = scene.scenes.flatMap(s => s.issues.map(issue => ({ n: s.n, ...issue })));
  for (const issue of issues) {
    warn(issue.n + '장 ' + issue.id + '에서 ' + (issue.code === 'truncated'
      ? '글이 잘렸습니다. 문구를 줄이십시오.' : '글꼴에 없는 문자가 있습니다. 다른 문자로 바꾸십시오.'));
  }
  issues.push(...parserIssues(deck, warn));
  const output = await buildDeckHtml(scene, { clickSteps: !v['no-steps'], transition: v.transition ?? 'fade' });
  const bytes = pptx ? await (await import('../deck/build-pptx.mjs')).buildPptx(scene) : null;
  try {
    await writeOutput(html, output, v.overwrite);
    if (bytes) await writeOutput(pptx, bytes, v.overwrite);
  } catch (error) {
    return outputFailure(error, warn);
  }
  const fallbacks = fallbackNumbers(deck);
  if (fallbacks.length) warn(fallbacks.join(', ') + '장을 목차 제목으로 대체했습니다. 해당 장을 확인하십시오.');
  print(html, { html, pptx, slides: deck.slides.length, skipped, issues, fallbacks, ...(unusedOmitted && { unusedOmitted }) });
  return 0;
}

async function fetchDeck(v, io, warn) {
  const out = resolve(io.cwd, v.out);
  const pptx = v.pptx ? resolve(io.cwd, v.pptx) : null;
  check(out !== pptx, 'HTML과 PPTX의 저장 경로를 다르게 지정하십시오.');
  const { downloadRun, clientFailure } = await import('./push-client.mjs');
  let result;
  try {
    await checkOutputs([out, pptx], v.overwrite);
  } catch (error) {
    return outputFailure(error, warn);
  }
  try {
    result = await downloadRun({ ...io, ...v });
  } catch (error) {
    return clientFailure(error, io.stderr);
  }
  try {
    await writeOutput(out, result.html, v.overwrite);
    if (pptx) await writeOutput(pptx, result.pptx, v.overwrite);
  } catch (error) {
    return outputFailure(error, warn);
  }
  io.stdout.write(JSON.stringify({ event: 'fetched', runId: v.run, out, pptx,
    slides: result.slides, fallbacks: result.fallbacks }) + '\n');
  return 0;
}

async function serve(v, io, print, warn) {
  const { env, cwd } = io;
  if (v['topic-file']) {
    try {
      const source = await readFile(resolve(cwd, v['topic-file']));
      v.topic = sanitizeText(new TextDecoder('utf-8', { fatal: true }).decode(source).trim(), LIMITS.topic);
    } catch {
      throw new Invalid('주제 파일을 읽을 수 없습니다. 경로와 UTF-8 인코딩을 확인하십시오.');
    }
    check(v.topic, '주제 파일에 발표 주제를 입력하십시오.');
  }
  const { randomBytes, randomUUID } = await import('node:crypto');
  const { homedir } = await import('node:os');
  const { setTimeout: wait } = await import('node:timers/promises');
  const { resolvePort, listen, idleTimer } = await import('./listen.mjs');
  const { createEngine, resolveEngineName } = await import('./engines/index.mjs');
  const { createApp } = await import('./http.mjs');
  const { health, connect, clientFailure, waitForReady } = await import('./push-client.mjs');
  const { writeState, readStates, removeState } = await import('./state.mjs');
  const { openStore } = await import('./store.mjs');
  const { port: preferred, source } = resolvePort({ flag: v.port, env: env.PORT });
  let onIsolationFailure;
  const context = { env, spawn: io.spawn, mockSpeed: io.mockSpeed,
    securityCheck(name, status, message) {
      if (status === 'warn') warn(message);
      if (status === 'fail' && name === 'codex-mcp') onIsolationFailure?.(message);
    }
  };
  const name = await resolveEngineName(v.engine ?? 'auto', context);
  const topic = v.topic ?? null;
  const count = v.count ?? DEFAULT_SLIDES;
  const input = { topic, count, theme: v.theme };
  const { buildOutlinePrompt, buildSlidePrompt, promptVariantFor } = await import('./prompts.mjs');
  const promptVariant = promptVariantFor(env.UAS_PROMPT_VARIANT);
  const out = v.out ? resolve(cwd, v.out) : null;
  try {
    await checkOutputs([out], v.overwrite);
  } catch (error) {
    return outputFailure(error, warn);
  }
  const ready = (url, port, engine, reused, notice, deckDir, runId = null) => {
    print(APP_NAME + ' ' + url + (runId ? '  runId ' + runId : ''),
      { event: 'ready', url, port, engine, reused, notice, topic, out: reused ? null : out, deckDir, runId });
  };
  const requestedDir = v['data-dir'] || env.UAS_DATA_DIR;
  const storage = () => openStore({ dir: requestedDir && resolve(cwd, requestedDir), env, home: env.HOME || homedir() });
  const selectedStore = v.run ? await storage() : null;
  const selectedDeck = v.run ? await selectedStore?.loadRun(v.run) : null;
  check(!v.run || selectedDeck, '해당 실행 ID로 저장된 발표 자료가 없습니다. 실행 ID와 --data-dir를 확인하십시오.');
  let app;
  let bound;
  let attach;
  const available = new Promise(resolve => { attach = resolve; });
  try {
    bound = await listen({
      port: preferred, allowReuse: true, createServer: io.createServer,
      async handler(req, res) {
        return (app ?? await available).handler(req, res);
      },
      async probe(port) {
        const until = (io.now ?? Date.now)() + 15000;
        const remote = await waitForReady(port, await health(port, io.request), io, until);
        return remote?.engine === name && (!v.run || v.run === remote.run?.id) ? remote : null;
      }
    });
  } catch (error) {
    if (['EPERM', 'EACCES', 'starting', 'not-found'].includes(error.code)) return clientFailure(error, io.stderr);
    throw error;
  }
  const { server, port, reused } = bound;
  const url = 'http://127.0.0.1:' + port + '/';
  if (port !== preferred) warn('지정한 포트가 사용 중입니다. ' + port + '번을 사용합니다.');
  if (reused) {
    if (reused.run?.status === 'running') return clientFailure({ code: 'busy' }, io.stderr);
    const state = (await readStates(env)).find(s => s.instanceId === reused.instanceId && s.port === port);
    let runId = v.run ?? null;
    warn('기존 서버의 편집 설정을 따릅니다. 이번 명령의 --no-edit은 적용되지 않습니다.');
    if (out) warn('기존 서버를 사용하므로 --out을 적용하지 않습니다. fetch --run으로 해당 실행의 파일을 받으십시오.');
    try {
      if (topic && reused.engine !== 'host') {
        const client = await connect({ ...io, url, port });
        if (client.info.instanceId !== reused.instanceId) return clientFailure({}, io.stderr);
        runId = (await client.post('/api/runs', JSON.stringify(input))).runId;
      }
      ready(url, port, reused.engine, true, null, state?.dataDir ?? null, runId);
      if (source === 'env') {
        while ((await health(port, io.request))?.instanceId === reused.instanceId) await (io.sleep ?? wait)(1000);
      }
      return 0;
    } catch (error) {
      return clientFailure(error, io.stderr);
    }
  }

  const instanceId = randomUUID();
  const token = env.UAS_TOKEN?.length >= 32 ? env.UAS_TOKEN : randomBytes(32).toString('base64url');
  let engine = createEngine(name, context);
  let notice = null;
  let idle;
  let exitCode = 0;
  let retired;
  let firstRun;
  let written;
  let signalExit;
  const exiting = new Promise(resolve => { signalExit = resolve; });
  let stopping = false;
  const shutdown = () => { stopping = true; signalExit(); };
  async function result(deck, runId, editing, changed) {
    let saved = null;
    if (out && changed?.length === 0) {
      // Do not rewrite a clean deck. The user may have replaced the output meanwhile.
      if (written?.id === runId) {
        try {
          if (identity(await lstat(out, { bigint: true })) === written.identity) saved = out;
        } catch {
          // A removed file is no longer a current output.
        }
      }
    } else if (out) {
      try {
        const { layoutDeck } = await import('../core/layout.mjs');
        const { buildDeckHtml } = await import('../deck/build-html.mjs');
        const previous = written?.id === runId ? written.identity : undefined;
        const bytes = await buildDeckHtml(layoutDeck(deck));
        const overwrite = v.overwrite && runId === firstRun && !written;
        written = { id: runId, identity: await writeOutput(out, bytes, overwrite, previous) };
        saved = out;
      } catch (error) {
        if (error instanceof Invalid) {
          warn('기존 파일을 그대로 두었습니다. fetch --run ' + runId + ' 명령으로 다른 경로에 저장하거나 --overwrite를 지정하십시오.');
        } else exitCode = outputFailure(error, warn);
      }
    }
    const fallbacks = fallbackNumbers(deck);
    if (changed) {
      if (!stopping && v.json) print('', { event: 'edited', url, runId, out: saved, fallbacks, changed });
    } else if (v.json) print('', { event: 'done', url, runId, out: saved, fallbacks, editing });
    else if (fallbacks.length) warn(fallbacks.join(', ') + '장을 목차 제목으로 대체했습니다. 해당 장을 확인하십시오.');
    if (v.once && !editing) shutdown();
  }
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  process.on('SIGHUP', shutdown);
  try {
    idle = idleTimer(v['idle-exit'] ?? 60, shutdown);
    app = createApp({
      engine, token, instanceId, getPort: () => port, starting: true, theme: v.theme, idle, skillRoot, promptVariant,
      concurrency: v.concurrency, edit: !v['no-edit'], frameAncestors: env.UAS_FRAME_ANCESTORS, onShutdown: shutdown,
      onRunStart(id) { firstRun ??= id; },
      onRunEnd(type, data) {
        if (type === 'run.error') {
          if (data.message !== notice?.message) warn(data.message);
          if (v.once && !exitCode) exitCode = 1;
        }
        if (v.once) shutdown();
      },
      onSaveError() {
        warn('자동 저장에 실패했습니다. 화면에서 HTML을 내려받으십시오.');
        exitCode = 7;
      },
      onResult: result,
      onEdited: (deck, runId, changed) => result(deck, runId, false, changed)
    });
    attach(app);
    const store = selectedStore ?? await storage();
    if (!store) warn('자동 저장 폴더를 열 수 없습니다. --out 또는 HTML로 받기를 사용하십시오.');
    const deckDir = store?.dir ?? null;
    try {
      await writeState({ url, port, token, instanceId, pid: process.pid, startedAt: Date.now(), dataDir: deckDir }, env);
    } catch {
      warn('상태 파일을 쓸 수 없습니다. push와 stop은 UAS_TOKEN을 지정해 실행한 서버에 --url로 연결하십시오.');
    }
    try {
      const warm = ['claude', 'codex'].includes(name) ? [
        { system: buildOutlinePrompt({ ...input, variant: promptVariant }).system, count: 1 },
        { system: buildSlidePrompt({ variant: promptVariant, topic: '', slide: { n: 1, kind: 'cover' }, deck: { count, slides: [] } }).system,
          count: name === 'claude' ? (v.concurrency ?? 10) : Math.min(count, v.concurrency ?? 10) }
      ] : [];
      if (stopping) return exitCode;
      await Promise.race([engine.start({ warm }), exiting]);
      if (stopping) return exitCode;
    } catch (error) {
      await engine.stop();
      if (stopping) return exitCode;
      const { EngineError, engineMessage } = await import('./engines/common.mjs');
      const safe = error instanceof EngineError ? error : new EngineError('start-failed');
      const reason = safe.code === 'not-logged-in' || safe.code === 'limit' ? engineMessage(name, safe.code) : safe.message;
      warn(reason);
      if (v['strict-engine']) return 3;
      notice = { code: safe.code, message: reason + ' 채팅창에서 주제를 말씀해 주십시오.' };
      engine = createEngine('host', context);
      await engine.start();
    }
    const latest = selectedDeck ?? (!topic && !v.fresh && store ? await store.loadLatest(12 * 60 * 60 * 1000) : null);
    if (stopping) return exitCode;
    app.activate({ engine, notice, store });
    // A restarted app-server must pass the same checks as the initial one.
    // The in-flight run keeps its failed engine. Only subsequent runs use host.
    onIsolationFailure = message => {
      if (stopping) return;
      warn(message);
      if (v['strict-engine']) {
        exitCode = 3;
        shutdown();
        return;
      }
      notice = { code: 'start-failed', message };
      retired = engine.stop();
      engine = createEngine('host', context);
      app.activate({ engine, notice, store });
    };
    const run = topic && engine.name !== 'host' ? app.startRun(input) : latest ? app.restore(latest) : null;
    ready(url, port, engine.name, false, notice, deckDir, run?.id);
    if (!latest || !v.once) await exiting;
  } finally {
    idle?.stop();
    const stopped = new Promise(resolve => server.close(resolve));
    await Promise.all([app ? app.close() : engine.stop(), retired]);
    // Release lingering preview connections after final events and pending saves.
    server.closeAllConnections?.();
    await removeState(instanceId, env);
    await stopped;
    process.off('SIGINT', shutdown);
    process.off('SIGTERM', shutdown);
    process.off('SIGHUP', shutdown);
  }
  return exitCode;
}

/** @param {string[]} argv @param {IO} io @returns {Promise<number>} */
export async function main(argv, io) {
  const warn = message => io.stderr.write(message + '\n');
  const print = (line, data) => io.stdout.write((argv.includes('--json') ? JSON.stringify(data) : line) + '\n');
  try {
    const [command, ...args] = argv;
    if (command === '--version') {
      print(VERSION, { version: VERSION });
      return 0;
    }
    if (command === '--help' || command === 'help') {
      print(help, { help });
      return 0;
    }
    const v = parse(command, args);
    if (v.help) {
      print(help, { help });
      return 0;
    }
    if (command === 'build') return await build(v, io, print, warn);
    if (command === 'fetch') return await fetchDeck(v, io, warn);
    if (command === 'serve') return await serve(v, io, print, warn);
    if (command === 'launch-config') {
      const { writeLaunchConfig } = await import('./launch-config.mjs');
      let result;
      try {
        result = await writeLaunchConfig({ ...v, env: io.env, cwd: io.cwd, project: resolve(io.cwd, v.project) });
      } catch {
        warn('실행 설정을 저장할 수 없습니다. 폴더와 쓰기 권한을 확인하십시오.');
        return 7;
      }
      const manual = result.status === 'manual';
      if (manual) warn('설정을 변경하지 않았습니다. 표시한 항목을 직접 병합하십시오.');
      print(manual || v.print ? result.snippet : result.path, result);
      return manual ? 8 : 0;
    }
    if (command === 'doctor') {
      const { runDoctor } = await import('./doctor.mjs');
      const result = await runDoctor({ ...io, ...v });
      print(result.checks.map(check => check.message).join('\n'), result);
      // An unsafe engine remains unusable even when the sandbox also denies listening.
      if (result.checks.some(c => c.status === 'fail' && ['claude-deep', 'codex-mcp'].includes(c.name))) return 3;
      if (result.checks.some(c => c.name === 'listen' && c.status === 'fail')) return 4;
      if (result.checks.some(c => c.status === 'fail' && !['node', 'files'].includes(c.name))) return 3;
      return result.ok ? 0 : 1;
    }
    const { pushLines, stopServer } = await import('./push-client.mjs');
    return await (command === 'stop' ? stopServer : pushLines)({ ...io, ...v, skippedLine });
  } catch (error) {
    if (error instanceof Invalid || error.name === 'UsageError') {
      warn(error.message);
      return 2;
    }
    if (['listen-denied', 'no-free-port'].includes(error.code)) {
      warn(error.message);
      return error.code === 'listen-denied' ? 4 : 9;
    }
    warn('명령을 완료하지 못했습니다. 설치 파일과 입력을 확인하십시오.');
    return 1;
  }
}
