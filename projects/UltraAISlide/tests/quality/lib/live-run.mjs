import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { contactSheet, launch, pixelDiff, png, round, run, SKILL, sleep } from './common.mjs';
import { TOPICS } from './topics.mjs';
import { UI } from './selectors.mjs';
import { instrument } from './live-page.mjs';
import { htmlClipping } from './probe.mjs';

export const pickTopic = (topic, count) => TOPICS[topic] ? { id: topic, topic: TOPICS[topic][1], count: Number(count ?? TOPICS[topic][0]) } : { id: 'custom', topic, count: Number(count ?? 10) };
const freePort = () => new Promise(done => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => done(port)); }); });

/** Starts `serve` in its own process group and returns when it says it is ready. */
export async function startServer({ app = join(SKILL, 'scripts/ultra-ai-slide.mjs'), engine, dir, extra = [] }) {
  const port = await freePort();
  mkdirSync(join(dir, 'state'), { recursive: true, mode: 0o700 });
  const env = { ...process.env, UAS_STATE_DIR: join(dir, 'state') };
  delete env.PORT;
  const child = spawn(process.execPath, [app, 'serve', '--port', String(port), '--engine', engine, '--fresh', '--json', '--idle-exit', '15', '--data-dir', join(dir, 'data'), ...extra],
    { env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '', stderr = '', code = null;
  child.stdout.on('data', c => stdout += c);
  child.stderr.on('data', c => stderr = (stderr + c).slice(-4000));
  const closed = new Promise(done => child.on('close', c => { code = c; done(); }));
  let ready;
  for (const end = Date.now() + 40000; Date.now() < end && !ready && code === null; await sleep(30)) ready = stdout.split('\n').map(l => { try { return JSON.parse(l); } catch { return null; } }).find(x => x?.event === 'ready');
  async function stop() {
    if (code === null) { try { process.kill(child.pid, 'SIGTERM'); } catch { /* already gone */ } }
    const clean = await Promise.race([closed.then(() => true), sleep(8000).then(() => false)]);
    // Whatever is left in the group belongs to this run: report it, then end it.
    const left = run('pgrep', ['-g', String(child.pid)]).stdout.trim().split('\n').filter(Boolean);
    if (left.length) { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* gone meanwhile */ } }
    return { clean, left: left.length };
  }
  if (!ready) { const s = await stop(); throw Object.assign(new Error(`server did not start (exit ${code}): ${stderr.slice(-600)}`), { server: s }); }
  return { ...ready, stop, stderr: () => stderr };
}

/** One press of the create button. capture=false leaves out frames, so that measuring costs nothing. */
export async function liveRun({ app, engine = 'mock', topic, count, out, capture = true, keyboard = false, limit = 120000, edit = true }) {
  mkdirSync(out, { recursive: true });
  const problems = [], warnings = [], fail = (code, detail = {}) => problems.push({ code, ...detail });
  const result = { engine, ...pickTopic(topic, count), date: new Date().toISOString(), out };
  let server, browser;
  try {
    server = await startServer({ app, engine, dir: out, extra: edit ? [] : ['--no-edit'] });
    Object.assign(result, { url: server.url, model: { claude: process.env.UAS_CLAUDE_MODEL ?? 'default', codex: process.env.UAS_CODEX_MODEL ?? process.env.UAS_CODEX_MODEL_ORDER ?? 'default', effort: process.env.UAS_CODEX_EFFORT ?? 'default' }[engine] ?? null });
    if (server.engine !== engine) fail('different-engine', { asked: engine, got: server.engine, notice: server.notice });
    browser = await launch();
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const errors = [], outside = [];
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)); });
    page.on('pageerror', e => errors.push(String(e).slice(0, 300)));
    context.on('request', r => { if (!r.url().startsWith(server.url) && !/^(data|blob):/.test(r.url())) outside.push(r.url().slice(0, 200)); });
    await page.addInitScript(instrument, UI);
    await page.goto(server.url);
    await page.locator(UI.topic).waitFor({ state: 'visible', timeout: 5000 });
    await page.evaluate(() => document.fonts.ready);
    if (capture) {
      await page.screenshot({ path: join(out, 'start.png') });
      result.focus = await focusWalk(page, fail);
    }
    await page.locator(UI.topic).fill(result.topic);
    await page.locator(UI.count).selectOption(String(result.count));
    if (capture) { await page.screenshot({ path: join(out, 'start-typed.png') }); for (const c of await page.evaluate(htmlClipping, UI.start)) if (!c.ellipsis) fail('start-text-clipped', c); }
    const frames = capture ? await screencast(context, page, join(out, 'frames')) : null;
    await page.locator(UI.create).isEnabled();
    if (keyboard) { for (let i = 0; i < 12 && !await page.locator(UI.create).evaluate(n => n === document.activeElement); i++) await page.keyboard.press('Tab'); await page.keyboard.press('Enter'); }
    else await page.locator(UI.create).click({ timeout: 5000 });

    let qa;
    for (const end = Date.now() + limit; Date.now() < end; await sleep(100)) {
      qa = await page.evaluate(() => window.__qa.finish !== null && window.__qa.timerAtFinish || window.__qa.events.some(e => e.type === 'run.error' || e.type === 'run.cancelled') ? window.__qa : null);
      if (qa) break;
    }
    const complete = !!qa && qa.finish !== null;
    qa ??= await page.evaluate(() => window.__qa);
    const urls = qa.events.find(e => e.type === 'run.done')?.urls;
    // Both versions are kept: deck-first.* as the build ended, deck.* after the editing step.
    const first = complete && urls ? await download(context, server.url, urls, out, 'deck-first', fail) : null;
    if (capture) await sleep(1000);
    const shots = frames ? await frames.stop() : [];
    const origin = await page.evaluate(() => performance.timeOrigin);
    if (capture) await page.screenshot({ path: join(out, 'finished.png') });
    const finished = complete ? await page.evaluate(boardText, UI) : null;

        const ev = type => qa.events.filter(e => e.type === type && e.at >= (qa.t0 ?? 0)), rel = at => Math.round(at - qa.t0);
    if (qa.t0 === null || !ev('run.start').length) fail('create-button-did-nothing');
    const error = ev('run.error')[0], end = ev('run.done')[0];
    if (!complete) fail('run-not-finished', { error: error ? `${error.code}: ${error.message}` : 'no finish within the limit', serverLog: server.stderr().slice(-500) });
    const doneTimes = Object.entries(qa.done).map(([n, t]) => ({ n: +n, ms: Math.round(t), serverMs: rel(ev('slide.done').findLast(e => e.n === +n)?.at ?? NaN) })).sort((a, b) => a.ms - b.ms);
    if (doneTimes.length < result.count) fail('missing-slides', { shown: doneTimes.length, asked: result.count });
    const fallbacks = ev('slide.done').filter(e => e.fallback).map(e => e.n);
    if (fallbacks.length) fail('fallback-slides', { slides: fallbacks });
    result.timing = {
      firstVisibleMs: qa.firstVisible && Math.round(qa.firstVisible.t), firstVisibleText: qa.firstVisible?.text,
      firstModelTextMs: qa.firstModel && Math.round(qa.firstModel.t), firstModelText: qa.firstModel?.text, firstModelEventMs: ev('outline.partial').concat(ev('outline.line')).length ? rel(Math.min(...ev('outline.partial').concat(ev('outline.line')).map(e => e.at))) : null,
      slides: doneTimes, lastSlideMs: doneTimes.at(-1)?.ms ?? null, serverDoneMs: end ? rel(end.at) : null, buttonsVisibleMs: complete ? Math.round(qa.finish) : null,
      timer: qa.timerAtFinish, waitForLastSlideMs: doneTimes.length > 1 ? doneTimes.at(-1).ms - doneTimes.at(-2).ms : null,
      gapsBetweenCompletionsMs: doneTimes.slice(1).map((d, i) => d.ms - doneTimes[i].ms), retries: ev('slide.retry').map(e => ({ n: e.n, reason: e.reason })),
    };
    const T = result.timing;
    // The build is over when the last slide is final on screen and the file is ready. The buttons may fade in after that.
    T.finishMs = complete && end ? Math.max(T.lastSlideMs, T.serverDoneMs) : null;
    if (complete && T.buttonsVisibleMs - T.finishMs > 1000) warnings.push({ code: 'buttons-appear-late', ms: T.buttonsVisibleMs - T.finishMs });
    if (T.firstVisibleMs === null || T.firstVisibleMs > 1000) fail('nothing-visible-within-1s', { ms: T.firstVisibleMs });
    if (complete && end && T.lastSlideMs - T.serverDoneMs > 600) fail('screen-lags-behind-server', { ms: T.lastSlideMs - T.serverDoneMs });
    if (complete) {
      const m = /(\d+):(\d+)(?:\.(\d))?/.exec(T.timer), timer = m ? (m[1] * 60 + +m[2]) * 1000 + (m[3] ?? 0) * 100 : NaN;
      // One tenth of rounding plus two frames.
      if (!(Math.abs(timer - T.finishMs) <= 140)) fail('timer-differs-from-clock', { timer: T.timer, measuredMs: T.finishMs });
    }
    const stops = [0, ...qa.content, ...(T.finishMs ? [T.finishMs] : [])];
    result.longestWithoutNewContentMs = Math.round(Math.max(...stops.slice(1).map((t, i) => t - stops[i]), 0));
    if (result.longestWithoutNewContentMs > 1500) warnings.push({ code: 'no-new-content-over-1.5s', ms: result.longestWithoutNewContentMs });
    const grouped = Object.values(Object.groupBy(qa.labels, l => l.label + '|' + l.over)).map(g => ({ label: g[0].label, over: g[0].over, fromMs: g[0].t, toMs: g.at(-1).t, samples: g.length, maxPx: Math.max(...g.map(x => x.px)) }));
    result.labels = { samples: qa.labelSeen, coveringText: grouped, labelOverLabel: qa.labelPairs, farthestFromCursor: qa.farthest };
    if (qa.farthest?.px > 60) warnings.push({ code: 'label-far-from-cursor', ...qa.farthest });
    if (!qa.labelSeen) fail('no-cursor-labels-seen');
    for (const g of grouped) fail('label-covers-text', g);
    result.card = qa.card;
    if (result.count === 10 && !(qa.card?.width >= 320)) fail('cards-too-small', { card: qa.card });
    for (const e of errors) fail('console-error', { text: e });
    for (const u of outside) fail('external-request', { url: u });
    if (capture) {
      for (const c of await page.evaluate(htmlClipping, UI.workspace)) c.ellipsis ? warnings.push({ code: 'text-shortened', ...c }) : fail('interface-text-clipped', c);
      const timerBox = await page.locator(UI.timer).boundingBox();
      Object.assign(result, film(shots, origin + qa.t0, T.finishMs, timerBox, T, out));
      if (!shots.length) fail('no-frames');
      for (const s of result.stills ?? []) if (s.ms > 1000) fail('still-moment', s);
      for (const [width, height] of [[1920, 1080], [1280, 720], [1024, 768]]) { await page.setViewportSize({ width, height }); await sleep(250); await page.screenshot({ path: join(out, `finished-${width}.png`) }); }
    }
    if (complete && end) result.edit = await editingStep({ page, context, server, urls: end.urls, out, edit, engine: server.engine, first, limit: Math.min(limit, 45000), before: finished, end, t0: qa.t0, capture, fail, warnings });
    if (complete && edit && result.edit?.doneMs != null) T.editDoneMs = result.edit.doneMs;
  } catch (error) { fail('run-broke', { error: String(error.message).slice(0, 800) }); }
  finally {
    await browser?.close();
    if (server) { const s = await server.stop(); if (!s.clean) fail('server-does-not-stop'); if (s.left) fail('processes-left-behind', { count: s.left }); }
  }
  return { ok: !problems.length, ...result, problems, warnings };
}

/** What the finished board says, card by card. */
function boardText(sel) {
  const text = q => document.querySelector(q)?.textContent.trim() ?? null;
  return { timer: text(sel.timer), status: text(sel.status), edit: text(sel.edit),
    cards: [...document.querySelectorAll(sel.card)].map(c => [...c.querySelectorAll(`${sel.picture} text`)].map(t => t.textContent).join('').replace(/\s+/g, '')) };
}

async function download(context, base, urls, out, name, fail) {
  const result = {};
  for (const [kind, ext] of [['spec', 'ndjson'], ['html', 'html'], ['pptx', 'pptx']]) {
    const r = urls[kind] && await context.request.get(new URL(urls[kind], base).href);
    if (!r?.ok()) { fail('download-failed', { version: name, kind, status: r?.status() ?? null }); continue; }
    const body = await r.body();
    writeFileSync(join(out, `${name}.${ext}`), body);
    result[kind] = { text: kind === 'pptx' ? null : body.toString('utf8'), editing: r.headers()['x-uas-editing'] === '1' };
  }
  return result;
}

/** Contract 8.6 and 11.3: what the editing step does to the screen and to the files after run.done. */
async function editingStep({ page, context, server, urls, out, edit, engine, first, limit, before, end, t0, capture, fail, warnings }) {
  const events = () => page.evaluate(() => window.__qa.events.filter(e => e.type.startsWith('edit.')));
  const expected = edit && ['claude', 'codex', 'mock'].includes(engine);
  let list = await events();
  if (expected) for (const stop = Date.now() + limit; Date.now() < stop && !list.some(e => e.type === 'edit.done') && list.length; await sleep(100)) list = await events();
  const start = list.find(e => e.type === 'edit.start'), done = list.find(e => e.type === 'edit.done');
  const result = { ran: !!done, doneMs: done ? Math.round(done.at - t0) : null, tookMs: done ? Math.round(done.at - end.at) : null, slides: done?.slides ?? [] };
  if (!expected) { if (list.length) fail('editing-step-although-switched-off'); }
  else if (!start) fail('editing-step-missing');
  else if (!done) fail('editing-step-does-not-end', { ms: limit });
  if (start && start.at < end.at) fail('editing-step-before-run-done');
  await sleep(700);                                     // the highlight of a changed card lasts at most 600 ms
  const after = await page.evaluate(boardText, UI);
  if (capture) await page.screenshot({ path: join(out, 'edited.png') });
  if (after.timer !== before.timer) fail('timer-changed-after-finish', { before: before.timer, after: after.timer });
  if (after.status !== before.status) fail('status-changed-after-finish', { before: before.status, after: after.status });
  if (result.ran && !!result.slides.length !== !!after.edit) fail('editing-text-wrong', { slides: result.slides.length, text: after.edit });
  const changed = new Set(result.slides.map(s => s.n)), squash = s => s.replace(/\s+/g, '');
  for (const s of result.slides) if (!after.cards[s.n - 1]?.includes(squash(s.title))) fail('edited-slide-not-on-screen', { slide: s.n, title: s.title });
  after.cards.forEach((text, i) => { if (!changed.has(i + 1) && text !== before.cards[i]) fail('unedited-slide-changed-on-screen', { slide: i + 1 }); });
  const last = await download(context, server.url, urls, out, 'deck', fail);
  const headline = (spec, n) => { let at = 0; for (const line of spec.split('\n')) { let r; try { r = JSON.parse(line); } catch { continue; } if (r.t === 'slide') at = r.n; if (r.t === 'head' && at === n) return r.title.replaceAll('*', '').replace(/\s+/g, ' ').trim(); } return null; };
  if (first?.spec && last.spec) {
    const missed = expected && !Object.values(first).every(x => x.editing);
    if (missed) warnings.push({ code: 'first-version-downloaded-too-late', note: 'deck-first.* may already hold the edited version' });
    if (result.slides.length && !missed && first.spec.text === last.spec.text) fail('edit-not-in-files');
    if (!result.slides.length && first.spec.text !== last.spec.text) fail('files-changed-without-edit');
    for (const s of result.slides) if (headline(last.spec.text, s.n) !== s.title) fail('edited-title-not-in-file', { slide: s.n, event: s.title, file: headline(last.spec.text, s.n) });
    // Before and after of every replaced slide, for the reviewers.
    const block = (spec, n) => { let at = 0; return spec.split('\n').filter(line => { let r; try { r = JSON.parse(line); } catch { return false; } if (r.t === 'slide') at = r.n; return at === n && r.t !== 'art'; }).join('\n'); };
    if (result.slides.length) writeFileSync(join(out, 'edit.txt'), result.slides.map(s => `[${s.n}] ${s.why}\n--- before\n${block(first.spec.text, s.n)}\n--- after\n${block(last.spec.text, s.n)}\n`).join('\n'));
  }
  return result;
}

/** Tab through the start screen: every stop must look different with focus. */
async function focusWalk(page, fail) {
  await page.locator(UI.topic).fill('화분 돌보기');
  await page.evaluate(() => document.activeElement?.blur());
  await page.evaluate(() => { document.body.tabIndex = -1; document.body.focus(); document.body.removeAttribute('tabindex'); });
  const stops = [];
  for (let i = 0; i < 14; i++) {
    await page.keyboard.press('Tab');
    const at = await page.evaluate(() => { const e = document.activeElement; if (!e || e === document.body) return null; const r = e.getBoundingClientRect(); return { id: e.id, name: e.id || e.textContent.trim().slice(0, 20), box: [r.x, r.y, r.width, r.height] }; });
    if (!at || stops.some(s => s.name === at.name)) break;
    const [x, y, w, h] = at.box, clip = { x: Math.max(0, x - 40), y: Math.max(0, y - 40), width: w + 80, height: h + 80 };
    await sleep(200);
    const on = png(await page.screenshot({ clip, caret: 'hide', animations: 'disabled' }));
    const handle = await page.evaluateHandle(() => { const e = document.activeElement; e.blur(); return e; });
    await sleep(200);
    const off = png(await page.screenshot({ clip, caret: 'hide', animations: 'disabled' }));
    await handle.evaluate(e => e.focus({ focusVisible: true }));
    const changed = pixelDiff(on, off, 40).count;
    stops.push({ name: at.name, changedPixels: changed });
    if (changed < 30) fail('focus-not-visible', { control: at.name, changedPixels: changed });
  }
  for (const sel of [UI.topic, UI.count, UI.create]) if (!stops.some(s => '#' + s.name === sel)) fail('not-reachable-by-tab', { control: sel });
  return stops;
}

async function screencast(context, page, dir) {
  mkdirSync(dir, { recursive: true });
  const cdp = await context.newCDPSession(page), list = [];
  cdp.on('Page.screencastFrame', f => {
    const file = join(dir, `f${String(list.length).padStart(5, '0')}.jpg`);
    list.push({ file, at: f.metadata.timestamp * 1000 });
    writeFileSync(file, Buffer.from(f.data, 'base64'));
    cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 85, maxWidth: 1440, maxHeight: 900, everyNthFrame: 2 });
  return { stop: async () => { await cdp.send('Page.stopScreencast'); return list; } };
}

/** Sheets at 4 frames per second, a 30 fps video, stills, and moments in which nothing but the timer changes. */
function film(shots, startAt, finish, timer, timing, out) {
  const frames = shots.map(s => ({ ...s, t: s.at - startAt }));
  if (!frames.length) return {};
  const at = ms => frames.findLast(f => f.t <= ms) ?? frames[0];
  const end = finish ?? frames.at(-1).t;
  const cells = [];
  for (let ms = 0; ms <= end + 750; ms += 250) cells.push({ ms, file: at(ms).file });
  contactSheet(cells.map(c => c.file), join(out, 'sheet_%02d.png'), { columns: 3, rows: 3, width: 640 });
  const list = join(out, 'video.txt');
  writeFileSync(list, frames.map((f, i) => `file '${f.file}'\nduration ${Math.max(0.001, ((frames[i + 1]?.t ?? f.t + 500) - f.t) / 1000).toFixed(4)}\n`).join(''));
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-vf', 'fps=30,scale=trunc(iw/2)*2:trunc(ih/2)*2', '-pix_fmt', 'yuv420p', join(out, 'run.mp4')]);
  const moments = { 'first-text': timing.firstModelTextMs, 'first-slide': timing.slides[0]?.ms, half: timing.slides[Math.floor(timing.slides.length / 2)]?.ms, finish: finish && finish + 200 };
  for (const [name, ms] of Object.entries(moments)) if (ms != null) copyFileSync(at(ms).file, join(out, `moment-${name}.jpg`));
  // Half size, grey. A change is 6 pixels moving by 16 levels against the last frame that counted, so slow drift adds up.
  const W = 720, H = 450;
  const each = join(out, 'each.txt');
  writeFileSync(each, frames.map(f => `file '${f.file}'\nduration 1\n`).join(''));
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-f', 'concat', '-safe', '0', '-i', each, '-fps_mode', 'passthrough', '-vf', `scale=${W}:${H},format=gray`, '-f', 'rawvideo', '-'], { maxBuffer: 2 ** 31 - 1 });
  const total = Math.min(frames.length, Math.floor(raw.length / W / H)), mask = new Uint8Array(W * H);
  if (timer) for (let y = Math.max(0, Math.floor(timer.y / 2) - 4); y < Math.min(H, (timer.y + timer.height) / 2 + 4); y++) mask.fill(1, y * W + Math.max(0, Math.floor(timer.x / 2) - 8), y * W + Math.min(W, Math.ceil((timer.x + timer.width) / 2) + 8));
  let ref = Math.max(0, frames.findLastIndex(f => f.t <= 0)), since = 0;
  const stills = [];
  for (let i = ref + 1; i < total && frames[i].t <= end; i++) {
    let changed = 0;
    for (let p = 0, a = ref * W * H, b = i * W * H; p < W * H && changed < 6; p++) if (!mask[p] && Math.abs(raw[a + p] - raw[b + p]) > 16) changed++;
    if (changed < 6) continue;
    if (frames[i].t - since > 400) stills.push({ fromMs: Math.round(since), toMs: Math.round(frames[i].t), ms: Math.round(frames[i].t - since) });
    since = frames[i].t; ref = i;
  }
  if (end - since > 400) stills.push({ fromMs: Math.round(since), toMs: Math.round(end), ms: Math.round(end - since) });
  stills.sort((a, b) => b.ms - a.ms);
  return { frames: frames.length, framesPerSecond: round(frames.filter(f => f.t >= 0 && f.t <= end).length / (end / 1000)), sheets: Math.ceil(cells.length / 9), sheetStepMs: 250, video: join(out, 'run.mp4'), longestStillMs: stills[0]?.ms ?? 0, stills: stills.slice(0, 10) };
}
