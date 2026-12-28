#!/usr/bin/env node
import { copyFileSync, existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { args, blocks, contactSheet, dropTemp, Gate, launch, outDir, pixelDiff, png, round, run, SKILL, sleep, stripWs, tempDir, tool } from './lib/common.mjs';
import { DECK } from './lib/selectors.mjs';
import { htmlClipping, probeSlide, readPosition, wrappedLines } from './lib/probe.mjs';
import { lineProblems, matchSource, middleDots, runTogether, sentencePeriods, twoSentences, specStrings, specTexts } from './lib/korean.mjs';

const usage = `node gates.mjs <deck.html> [--spec deck.ndjson] [--only G2,G4] [--out dir] [--skill dir] [--browsers chromium] [--edited 1,4]
--edited    slides replaced by the editing step: their outline title must equal the headline.
--browsers  leaves one engine out of G5 and G6 for a quick look; they are then "not run" at best.
--spec  source text; without it G8 cannot tell whether a line break split a word and is reported "not run".`;
const VIEW = { width: 1280, height: 720 };
const TITLES = { G1: 'self-contained and offline', G2: 'no overflow, clipping or overlap', G3: 'no console errors', G4: 'contrast and size',
  G5: 'keyboard and clicker', G6: 'presenter view in sync', G7: 'same in Chromium and WebKit', G8: 'Korean line breaks and periods', G10: 'print to PDF' };

await tool('gates', usage, async () => {
  const { values, positionals } = args({ spec: 'string', only: 'string', skill: 'string', browsers: 'string', edited: 'string' });
  if (!positionals[0]) throw new Error(usage);
  const out = outDir(values.out, 'gates');
  const only = new Set((values.only ?? Object.keys(TITLES).join()).split(','));
  const G = Object.fromEntries(Object.entries(TITLES).filter(([id]) => only.has(id)).map(([id, t]) => [id, new Gate(id, t)]));
  const want = (...ids) => ids.some(id => G[id]);

  // G1: only the HTML file, alone in an empty folder.
  const dir = tempDir();
  const file = join(dir, 'deck.html');
  copyFileSync(resolve(positionals[0]), file);
  const url = pathToFileURL(file).href;
  const html = readFileSync(file, 'utf8');
  const data = JSON.parse(/<script type="application\/json" id="uas-deck">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? 'null');
  if (!data?.slides?.length) throw new Error('uas-deck data block is missing or empty');
  const steps = data.slides.map(s => data.clickSteps === false ? 0 : s.steps);
  const path = steps.flatMap((n, i) => Array.from({ length: n + 1 }, (_, k) => `${i + 1}.${k}`));
  const spec = values.spec ? readFileSync(values.spec, 'utf8') : null;
  const sources = spec ? specStrings(spec) : [];
  const containers = await realContainers(spec, values.skill ?? SKILL);

  const engines = (values.browsers ?? 'chromium,webkit').split(',');
  if (engines.length < 2) for (const id of ['G5', 'G6']) G[id]?.skip('only in ' + engines[0]);
  const browsers = {};
  const contexts = [];
  const requests = [], errors = [];
  let phase = 'load';
  async function open(engine = 'chromium', { reduced = true, hash = '', init, viewport = VIEW, js = true } = {}) {
    browsers[engine] ??= await launch(engine);
    const context = await browsers[engine].newContext({ viewport, offline: true, reducedMotion: reduced ? 'reduce' : 'no-preference', javaScriptEnabled: js });
    contexts.push(context);
    const at = () => ({ phase, engine });
    context.on('request', r => { if (!r.url().startsWith(url) && !/^(data|blob):/.test(r.url())) requests.push({ url: r.url().slice(0, 200), type: r.resourceType(), ...at() }); });
    context.on('console', m => { if (m.type() === 'error') errors.push({ kind: 'console.error', text: m.text().slice(0, 300), ...at() }); });
    context.on('weberror', e => errors.push({ kind: 'uncaught', text: String(e.error()).slice(0, 300), ...at() }));
    // A request stopped by the CSP never reaches the network log, so record the violation itself.
    await context.exposeBinding('__qaViolation', (_, v) => requests.push({ url: v.slice(0, 200), type: 'blocked-by-csp', ...at() }));
    if (js) await context.addInitScript(() => document.addEventListener('securitypolicyviolation', e => window.__qaViolation(e.blockedURI + ' ' + e.violatedDirective)));
    if (init) await context.addInitScript(init);
    const page = await context.newPage();
    await page.goto(url + hash);
    if (js) await page.evaluate(() => document.fonts.ready);
    return page;
  }
  const pos = page => page.evaluate(readPosition, DECK);
  const key = p => `${p.slide}.${p.hashStep ?? p.domStep}`;
  // Polling from outside: waitForFunction needs eval, which the deck's CSP rightly blocks and logs.
  const until = async (test, limit) => { for (const end = performance.now() + limit; performance.now() < end; await sleep(15)) if (await test()) return true; return test(); };
  // Safari throws on more than 100 history.replaceState calls in 10 s. Spread the walks so that the test
  // measures the deck and not this limit; real clickers never get near it.
  const spent = [];
  async function budget(engine, n = 1) {
    if (engine !== 'webkit') return;
    for (;;) {
      const now = performance.now();
      while (spent.length && now - spent[0] > 10500) spent.shift();
      if (spent.length + n <= 90) break;
      await sleep(100);
    }
    for (let i = 0; i < n; i++) spent.push(performance.now());
  }
  const settle = page => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  async function goto(page, state) {
    await page.evaluate(h => { location.hash = h; }, state.replace(/\.0$/, ''));
    await until(async () => (await pos(page)).slide === Number(state.split('.')[0]), 2000);
    await settle(page);
    return pos(page);
  }

  try {
    if (want('G1', 'G3')) {
      const code = html.replace(/<text\b[\s\S]*?<\/text>/g, '').replace(/<title>[\s\S]*?<\/title>/g, '').replace(/<script type="application\/json"[\s\S]*?<\/script>/g, '')
        .replaceAll('http://www.w3.org/2000/svg', '').replace(/base64,[A-Za-z0-9+/=]+/g, '');
      const link = /(?:https?|wss?):\/\/[^\s"'<)]*|(?:src|href)\s*=\s*["']\/\/[^"']*/i.exec(code);
      G.G1?.check(!link, 'external-address-in-file', { address: link?.[0] });
      G.G1?.check(html.length < 4 * 1024 * 1024, 'file-over-4MB', { bytes: html.length });
      if (G.G1) G.G1.data.bytes = html.length;
    }
    if (G.G8) checkTexts();
    if (want('G2', 'G4', 'G8')) await geometry();
    if (want('G5', 'G1', 'G3')) for (const engine of engines) await keyboard(engine);
    if (want('G6', 'G1', 'G3', 'G8')) for (const engine of engines) await presenter(engine);
    if (want('G7')) await compare();
    if (want('G10', 'G1', 'G3')) await print();
    phase = 'done';
    await sleep(200);
    if (G.G1) { G.G1.check(true); for (const r of requests) G.G1.check(false, 'request', r); }
    if (G.G3) { G.G3.check(true); for (const e of errors) G.G3.check(false, e.kind, e); }
  } finally {
    for (const b of Object.values(browsers)) await b.close();
    dropTemp(dir);
  }
  const gates = Object.values(G).map(g => g.json());
  return { ok: gates.every(g => g.status === 'pass'), out, deck: resolve(positionals[0]), slides: steps.length, states: path.length,
    summary: Object.fromEntries(gates.map(g => [g.id, g.status])), windows: 'not tested', gates };

  // ---- G2, G4, G8 -------------------------------------------------------------------------------
  async function geometry() {
    phase = 'geometry';
    const page = await open('chromium');
    const seenLines = new Set();
    if (G.G8 && !spec) G.G8.skip('no --spec given: breaks inside a word cannot be recognised from rendered lines');
    for (const state of path) {
      const at = await goto(page, state);
      const reached = `${at.slide}.${at.domStep}`;
      G.G2?.check(reached === state && at.actives === 1, 'state-not-reached', { state, reached });
      const probe = await page.evaluate(probeSlide, DECK);
      if (!probe) { G.G2?.check(false, 'no-svg', { state }); continue; }
      if (G.G2) checkBoxes(probe, state, G.G2);
      if (G.G4) await checkContrast(page, probe, state, G.G4);
      if (G.G8) checkLines(probe, state, seenLines);
    }
    if (G.G2) {
      for (const [width, height] of [[1024, 768], [1920, 1080], [2560, 1440]]) {
        await page.setViewportSize({ width, height });
        await settle(page);
        const b = (await page.evaluate(probeSlide, DECK)).svgBox;
        G.G2.check(Math.abs(b.width / b.height - 16 / 9) < 0.01 && b.x >= -1 && b.y >= -1 && b.x + b.width <= width + 1 && b.y + b.height <= height + 1
          && (width - b.width < 4 || height - b.height < 4), 'stage-does-not-fit', { width, height, box: b });
      }
      await page.setViewportSize(VIEW);
      for (const [name, press, root] of [['overview', 'o', DECK.overview], ['help', '?', DECK.help]]) {
        await page.keyboard.press(press);
        await settle(page);
        for (const c of await page.evaluate(htmlClipping, root)) c.ellipsis ? G.G2.warn('caption-shortened', { where: name, ...c }) : G.G2.check(false, 'interface-text-clipped', { where: name, ...c });
        await page.keyboard.press('Escape');
      }
    }
  }
  function checkBoxes(probe, state, g) {
    // Range boxes are the font's line box (about 1.19 em). The outer 12% above and below never holds ink.
    const ink = (b, size) => ({ x: b.x, y: b.y + size * 0.12, w: b.w, h: b.h - size * 0.24 });
    const visible = probe.elements.filter(e => e.visible);
    const blocks = visible.filter(e => e.texts.length).map(e => ({ id: e.id, slide: probe.slide, group: e.group, order: e.order, text: e.texts.map(t => t.text).join(' / '),
      boxes: e.texts.flatMap(t => t.runs.flatMap(r => r.rects.map(b => ink(b, r.size)))) })).filter(e => e.boxes.length);
    g.check(blocks.length > 0, 'no-text-on-slide', { state });
    for (const b of blocks) {
      const u = union(b.boxes);
      g.check(inside(u, { x: 0, y: 0, w: 1280, h: 720 }, 0.5), 'text-off-stage', { state, id: b.id, text: b.text, box: r4(u) });
      const box = containerOf(b, u, visible);
      if (box) g.check(inside(u, box.box, 1), 'text-outside-container', { state, id: b.id, container: box.id, text: b.text, box: r4(u), limits: r4(box.box), source: box.source });
      for (const c of blocks) if (c.order > b.order) {
        const hit = b.boxes.some(p => c.boxes.some(q => overlap(p, q) > 1));
        g.check(!hit, 'text-overlaps-text', { state, a: b.id, b: c.id, texts: [b.text, c.text] });
      }
      for (const e of visible) for (const s of e.shapes) if (s.icon) {
        const pad = { x: s.box.x + 2, y: s.box.y + 2, w: s.box.w - 4, h: s.box.h - 4 };
        g.check(!b.boxes.some(p => overlap(p, pad) > 1), 'icon-overlaps-text', { state, icon: e.id, id: b.id, text: b.text });
      }
    }
    for (const c of probe.covered) g.check(false, 'text-covered-by-shape', { state, ...c, share: round(c.share, 2) });
    for (const e of visible) for (const s of e.shapes) if (!inside(s.box, { x: 0, y: 0, w: 1280, h: 720 }, 1)) {
      ['bg', 'art', 'header'].includes(e.group) ? g.warn('decoration-bleeds-off-stage', { state, id: e.id, box: r4(s.box) }) : g.check(false, 'shape-off-stage', { state, id: e.id, box: r4(s.box) });
    }
  }
  /** The real container from layout() when --spec allows it, otherwise the smallest earlier shape of the group behind the text's centre. */
  function containerOf(b, u, visible) {
    const id = containers.get(b.id + '@' + b.slide) ?? null;
    const shapes = visible.filter(e => e.order < b.order && e.group === b.group && !['bg', 'art'].includes(e.group))
      .flatMap(e => e.shapes.filter(s => s.fill && !s.icon && ['rect', 'ellipse', 'circle', 'path'].includes(s.tag)).map(s => ({ id: e.id, box: s.box })));
    if (id) { const s = shapes.find(x => x.id === id); if (s) return { ...s, source: 'layout' }; }
    const cx = u.x + u.w / 2, cy = u.y + u.h / 2;
    const near = shapes.filter(s => s.box.h >= u.h * 0.9 && cx > s.box.x && cx < s.box.x + s.box.w && cy > s.box.y && cy < s.box.y + s.box.h)
      .sort((p, q) => p.box.w * p.box.h - q.box.w * q.box.h)[0];
    return near ? { ...near, source: 'inferred' } : null;
  }
  async function checkContrast(page, probe, state, g) {
    const shown = png(await page.screenshot());
    await page.evaluate(sel => { for (const n of document.querySelectorAll(`${sel.active} text, ${sel.active} ${sel.el} [transform*="scale("]`)) n.style.visibility = 'hidden'; }, DECK);
    const bare = png(await page.screenshot());
    await page.evaluate(sel => { for (const n of document.querySelectorAll(`${sel.active} text, ${sel.active} ${sel.el} [transform*="scale("]`)) n.style.removeProperty('visibility'); }, DECK);
    for (const e of probe.elements) {
      if (!e.visible) continue;
      for (const t of e.texts) for (const r of t.runs) {
        if (!r.text.trim()) continue;
        const { worst, pixels } = contrast(shown, bare, r.rects, r.fill, r.alpha);
        const need = r.size >= 32 ? 3 : 4.5;
        g.check(pixels >= 4, 'text-invisible', { state, id: e.id, text: r.text });
        if (pixels >= 4) g.check(worst >= need - 0.01, 'low-contrast', { state, id: e.id, text: r.text, ratio: round(worst, 2), need });
        const label = ['header', 'bg'].includes(e.group) || /(?:who|label|unit|number|index|page|footer|badge|time)$/i.test(e.id);
        g.check(r.size >= 16 - 0.01, 'text-below-16', { state, id: e.id, text: r.text, size: round(r.size) });
        if (r.size < 20 - 0.01 && r.size >= 16 - 0.01) label ? g.warn('label-below-20', { state, id: e.id, text: r.text, size: round(r.size) }) : g.check(false, 'body-below-20', { state, id: e.id, text: r.text, size: round(r.size) });
      }
      for (const s of e.shapes) if (s.icon && s.paint) {
        const { worst, pixels } = contrast(shown, bare, [s.box], s.paint, s.alpha);
        if (pixels < 4 || worst < 3) e.group === 'art' || e.group === 'bg' ? g.warn('weak-icon-in-picture', { state, id: e.id, ratio: round(worst, 2) }) : g.check(false, 'weak-icon', { state, id: e.id, ratio: round(worst, 2) });
      }
    }
  }
  function checkLines(probe, state, seen) {
    const title = data.slides[probe.slide - 1].title;
    for (const e of probe.elements) {
      if (!e.visible || !e.texts.length || seen.has(probe.slide + e.id)) continue;
      seen.add(probe.slide + e.id);
      const lines = e.texts.map(t => t.text);
      const matched = matchSource(lines, [title, ...sources]);
      periods(lines.join(' '), { where: 'slide', slide: probe.slide, id: e.id });
      const joined = runTogether(lines.join(' '));
      if (joined) G.G8.warn('sentences-run-together', { slide: probe.slide, id: e.id, text: joined });
      if (!matched && lines.length > 1 && spec) G.G8.check(false, 'text-not-found-in-source', { state, id: e.id, lines });
      const { failures, warnings } = lineProblems(matched ?? lines.map(text => ({ text, spaceBefore: null })), { state, id: e.id });
      G.G8.check(true);
      for (const f of failures) G.G8.check(false, f.code, f);
      for (const w of warnings) G.G8.warn(w.code, w);
    }
  }

  function periods(text, at) {
    G.G8.check(true);
    for (const found of middleDots(text)) G.G8.check(false, 'middle-dot', { ...at, text: found });
    for (const found of sentencePeriods(text)) G.G8.check(false, 'sentence-ends-with-period', { ...at, text: found });
  }
  /** Titles and notes in the file, and all generated text of the spec. */
  function checkTexts() {
    periods((/<title>([\s\S]*?)<\/title>/.exec(html)?.[1] ?? '').replace(/ · UltraAISlide$/, ''), { where: 'document title' });
    data.slides.forEach(({ title, notes }, i) => {
      periods(title, { where: 'title in deck data', slide: i + 1 });
      periods(notes, { where: 'notes', slide: i + 1 });
      for (const line of notes.split('\n')) {
        const text = twoSentences(line);
        G.G8.check(!text, 'sentences-run-together', { where: 'notes', slide: i + 1, text });
      }
    });
    const edited = (values.edited ?? '').split(',').filter(Boolean).map(Number);
    if (edited.length && !spec) G.G8.skip('--edited needs --spec');
    if (!spec) return;
    const rows = specTexts(spec);
    for (const n of edited) {
      const outline = rows.find(r => r.slide === n && r.type === 'slide' && r.field === 'title')?.text, headline = rows.find(r => r.slide === n && r.type === 'head' && r.field === 'title')?.text;
      const plain = x => x?.replace(/\s+/gu, ' ').trim();
      G.G8.check(!!headline && plain(outline) === plain(headline) && plain(data.slides[n - 1]?.title) === plain(headline), 'edited-titles-differ', { slide: n, outline, headline, deck: data.slides[n - 1]?.title });
      G.G8.check(!rows.some(r => r.slide === n && r.field === 'brief' && r.text), 'edited-slide-keeps-old-brief', { slide: n });
    }
    for (const { slide, line, type, field, text } of specTexts(spec)) {
      periods(text, { where: `spec line ${line} (${type}.${field})`, slide });
      // Breaks written by the author must reach the file.
      if (type === 'notes' && field === 'text' && slide && data.slides[slide - 1]) {
        const count = s => s.split('\n').filter(x => x.trim()).length;
        G.G8.check(count(data.slides[slide - 1].notes) >= count(text), 'note-breaks-lost-on-the-way', { slide, spec: count(text), deck: count(data.slides[slide - 1].notes) });
      }
    }
  }

  // ---- G5 ---------------------------------------------------------------------------------------
  async function keyboard(engine) {
    phase = 'keyboard';
    const g = G.G5 ?? new Gate('x');
    const page = await open(engine, { reduced: false });
    const last = path.length - 1;
    const expect = async (state, code, detail = {}) => { const p = await pos(page); return g.check(key(p) === state && p.actives === 1, code, { engine, expected: state, got: key(p), ...detail }); };
    const drawn = async state => g.check(await until(async () => { const p = await pos(page); return `${p.slide}.${p.domStep}` === state; }, 1500), 'picture-does-not-match-position', { engine, expected: state });
    await expect('1.0', 'does-not-start-at-first');
    for (const [k, forward] of [['ArrowRight', 1], ['ArrowLeft', 0], ['Space', 1], ['PageUp', 0], ['PageDown', 1]]) {
      const order = forward ? path.slice(1) : path.slice(0, -1).reverse();
      let lost = false;
      for (const state of order) {
        await budget(engine);
        await page.keyboard.press(k);
        if (!await expect(state, forward ? 'forward-walk' : 'backward-walk', { key: k })) { lost = true; break; }
        if (k === 'ArrowRight' || k === 'PageUp') if (!await drawn(state)) { lost = true; break; }
      }
      if (lost) { await page.keyboard.press(forward ? 'End' : 'Home'); if (forward) await goto(page, path[last]); continue; }
      await page.keyboard.press(k);
      await expect(forward ? path[last] : path[0], 'wraps-at-the-end', { key: k });
    }
    await page.keyboard.press('Home');
    await expect('1.0', 'home');
    await page.keyboard.press('End');
    const end = await pos(page);
    g.check(end.slide === steps.length, 'end', { engine, got: key(end) });
    if (end.domStep !== steps.at(-1)) g.warn('end-shows-first-step-of-last-slide', { engine });

    // 20 presses with no pause between them, during running animations.
    const twenty = path[Math.min(20, last)];
    if (last < 20) g.warn('deck-has-fewer-than-21-states', { states: path.length });
    await budget(engine, 85);
    await page.keyboard.press('Home');
    await page.evaluate(() => { for (let i = 0; i < 20; i++) document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', code: 'ArrowRight', bubbles: true, cancelable: true })); });
    await expect(twenty, '20-fast-presses-same-moment');
    await page.keyboard.press('Home');
    for (let i = 0; i < 20; i++) await page.keyboard.press('PageDown');
    await expect(twenty, '20-fast-presses');
    await drawn(twenty);
    for (let i = 0; i < 20; i++) await page.keyboard.press('PageUp');
    await expect('1.0', '20-fast-presses-back');

    await page.evaluate(() => { for (const init of [{ repeat: true }, { ctrlKey: true }, { metaKey: true }, { altKey: true }]) document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true, ...init })); });
    await expect('1.0', 'held-or-modified-key-moves');
    await page.keyboard.press('Shift+ArrowRight');
    await expect('2.0', 'next-slide-key');
    await page.keyboard.press('Shift+ArrowLeft');
    await expect('1.0', 'previous-slide-key');
    await page.mouse.click(900, 360);
    await expect(path[1], 'click');

    const far = Math.min(3, steps.length);
    for (const [typed, state] of [[String(far), `${far}.0`], ['99', `${steps.length}.0`]]) {
      for (const d of typed) await page.keyboard.press(d);
      await page.keyboard.press('Enter');
      await expect(state, 'jump-by-number', { typed });
    }
    await page.evaluate(() => { location.hash = '2'; });
    await page.waitForTimeout(60);
    await expect('2.0', 'hash-change');
    const withStep = path.find(s => !s.endsWith('.0'));
    if (withStep) {
      const direct = await open(engine, { reduced: false, hash: '#' + withStep });
      const p = await pos(direct);
      g.check(key(p) === withStep, 'hash-on-load', { engine, expected: withStep, got: key(p) });
      await direct.context().close();
    }

    await page.keyboard.press('Home');
    const shown = sel => page.locator(sel).isVisible();
    await page.keyboard.press('o');
    g.check(await shown(DECK.overview), 'overview-does-not-open', { engine });
    g.check(await page.locator(DECK.card).count() === steps.length, 'overview-count', { engine });
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    g.check(!await shown(DECK.overview), 'overview-stays-open', { engine });
    await expect('2.0', 'overview-jump');
    await page.keyboard.press('g');
    await page.keyboard.press('Escape');
    g.check(!await shown(DECK.overview), 'overview-esc', { engine });
    await expect('2.0', 'overview-esc-moves');
    await page.keyboard.press('?');
    g.check(await shown(DECK.help), 'help-does-not-open', { engine });
    await page.keyboard.press('Escape');
    g.check(!await shown(DECK.help), 'help-esc', { engine });

    await page.waitForTimeout(800);
    for (const [on, off] of [['b', 'b'], ['.', 'ArrowRight']]) {
      await page.keyboard.press(on);
      await page.waitForTimeout(350);
      const img = png(await page.screenshot());
      let max = 0;
      for (let i = 0; i < img.data.length; i += 4) max = Math.max(max, img.data[i], img.data[i + 1], img.data[i + 2]);
      g.check(max <= 8, 'black-screen-not-black', { engine, key: on, brightest: max });
      await page.keyboard.press(off);
      await page.waitForTimeout(350);
      g.check(!await shown(DECK.black), 'black-screen-stays', { engine, key: off });
    }
    phase = 'fullscreen';
    // A player that reloads here destroys the document while it is being read: that counts as "no", not as a broken tool.
    const full = () => page.evaluate(() => !!(document.fullscreenElement || document.webkitFullscreenElement)).catch(() => false);
    await page.evaluate(() => { window.__qaSameDocument = true; });
    const before = key(await pos(page));
    await page.keyboard.press('f');
    if (!await until(full, 1500)) g.check(false, 'f-does-not-enter-fullscreen', { engine });
    await page.keyboard.press('f');
    g.check(await until(async () => !await full(), 1500), 'f-does-not-leave-fullscreen', { engine });
    // Some clickers send F5 to start: enter fullscreen, never leave it, never reload.
    await page.keyboard.press('F5');
    g.check(await until(full, 1500), 'f5-does-not-enter-fullscreen', { engine });
    await page.keyboard.press('F5');
    await page.waitForTimeout(400);
    g.check(await full(), 'second-f5-leaves-fullscreen', { engine });
    await page.waitForLoadState().catch(() => {});
    g.check(await page.evaluate(() => window.__qaSameDocument === true).catch(() => false), 'f5-reloads', { engine });
    await expect(before, 'fullscreen-keys-move');
    await page.context().close();
  }

  // ---- G6 ---------------------------------------------------------------------------------------
  async function presenter(engine) {
    phase = 'presenter';
    const g = G.G6 ?? new Gate('x');
    const main = await open(engine, { reduced: false });
    const openPopup = async () => {
      const [popup] = await Promise.all([main.waitForEvent('popup', { timeout: 4000 }).catch(() => null), main.keyboard.press('p')]);
      if (popup) await popup.waitForLoadState().catch(() => {});
      return popup;
    };
    const view = p => p.evaluate(sel => {
      const n = document.querySelector(sel.position).textContent.match(/\d+/g)?.map(Number) ?? [];
      const seconds = document.querySelector(sel.timer).textContent.split(':').reduce((a, b) => a * 60 + Number(b), 0);
      let step = 0, ids = '';
      for (const el of document.querySelectorAll(sel.now + ' ' + sel.el)) {
        const s = getComputedStyle(el);
        ids += el.dataset.id + '|';
        if (s.display !== 'none' && s.visibility === 'visible' && Number(s.opacity) > 0.02) step = Math.max(step, Number(el.dataset.step));
      }
      return { slide: n[0], step: n[2] ?? 0, pictureStep: step, ids, seconds };
    }, DECK);
    let popup = await openPopup();
    if (!g.check(!!popup, 'presenter-does-not-open', { engine })) { await main.context().close(); return; }
    /** Milliseconds until both windows show the expected state, or null. Includes a few ms of measuring overhead. */
    async function synced(state, limit = 1500) {
      const start = performance.now();
      for (;;) {
        const [a, b] = await Promise.all([pos(main), view(popup)]);
        const ms = performance.now() - start;
        if (key(a) === state && `${b.slide}.${b.step}` === state && b.pictureStep === b.step) return { ms, view: b };
        if (ms > limit) return { ms: null, main: key(a), presenter: `${b.slide}.${b.step}`, picture: b.pictureStep };
      }
    }
    const first = await synced('1.0', 4000);
    g.check(first.ms !== null, 'presenter-does-not-connect', { engine, ...first });
    let seed = 20261228;
    const random = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; };
    const at = s => path.indexOf(s);
    let current = 0, seconds = 0, worst = 0;
    const slideOf = i => Number(path[i].split('.')[0]);
    for (let move = 0; move < 50; move++) {
      const side = move % 2 ? popup : main, from = move % 2 ? 'presenter' : 'main';
      const kind = ['next', 'next', 'prev', 'burst', 'jump', 'next-slide', 'prev-slide', 'home', 'end', 'burst-back'][random(10)];
      const last = path.length - 1;
      let target = current;
      await budget(engine, 5);
      if (kind === 'next') { target = Math.min(last, current + 1); await side.keyboard.press('ArrowRight'); }
      if (kind === 'prev') { target = Math.max(0, current - 1); await side.keyboard.press('PageUp'); }
      if (kind === 'burst') { target = Math.min(last, current + 5); for (let i = 0; i < 5; i++) await side.keyboard.press('PageDown'); }
      if (kind === 'burst-back') { target = Math.max(0, current - 5); for (let i = 0; i < 5; i++) await side.keyboard.press('ArrowLeft'); }
      if (kind === 'next-slide') { target = slideOf(current) < steps.length ? at(`${slideOf(current) + 1}.0`) : current; await side.keyboard.press('Shift+ArrowRight'); }
      if (kind === 'prev-slide') { target = slideOf(current) > 1 ? at(`${slideOf(current) - 1}.0`) : current; await side.keyboard.press('Shift+ArrowLeft'); }
      if (kind === 'home') { target = 0; await side.keyboard.press('Home'); }
      if (kind === 'end') { target = at(`${steps.length}.0`); await side.keyboard.press('End'); }
      if (kind === 'jump') { const n = 1 + random(steps.length); target = at(`${n}.0`); for (const d of String(n)) await side.keyboard.press(d); await side.keyboard.press('Enter'); }
      // A move that changes nothing looks finished at once while its message is still on the way.
      if (target === current) await sleep(80);
      const r = await synced(path[target]);
      if (!g.check(r.ms !== null && r.ms <= 200, r.ms === null ? 'windows-differ' : 'slower-than-200ms', { engine, move, from, kind, expected: path[target], ...r, view: undefined })) if (r.ms === null) break;
      worst = Math.max(worst, r.ms);
      g.check(r.view.seconds >= seconds, 'timer-went-back', { engine, move, before: seconds, after: r.view.seconds });
      seconds = r.view.seconds;
      current = target;
    }
    g.data[engine] = { worstSyncMs: round(worst), moves: 50 };
    await sleep(1100);
    const before = await view(popup);
    g.check(before.seconds > 0, 'timer-does-not-run', { engine });
    const goal = path.findIndex(s => !s.endsWith('.0'));
    const resume = goal < 0 ? path[1] : path[goal];
    await main.evaluate(h => { location.hash = h; }, resume.replace(/\.0$/, ''));
    await synced(resume);
    await popup.close();
    await main.waitForTimeout(100);
    popup = await openPopup();
    if (g.check(!!popup, 'presenter-does-not-reopen', { engine })) {
      const r = await synced(resume, 4000);
      g.check(r.ms !== null, 'reopened-at-wrong-position', { engine, expected: resume, ...r, view: undefined });
      if (r.view) g.check(r.view.seconds >= before.seconds, 'timer-reset-on-reopen', { engine, before: before.seconds, after: r.view.seconds });
      if (engine === 'chromium' && (G.G2 || G.G8 || G.G6)) for (const size of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) {
        await popup.setViewportSize(size);
        await settle(popup);
        for (const c of await popup.evaluate(htmlClipping, DECK.presenter)) c.ellipsis ? G.G2?.warn('presenter-text-shortened', { size, ...c }) : G.G2?.check(false, 'presenter-text-clipped', { size, ...c });
        if (G.G8) for (let n = 1; n <= steps.length; n++) {
          await main.evaluate(h => { location.hash = h; }, String(n));
          await synced(`${n}.0`);
          const lines = await popup.evaluate(wrappedLines, DECK.notes);
          G.G8.check(stripWs(lines.map(l => l.text).join('')) === stripWs(data.slides[n - 1].notes), 'notes-differ-from-data', { slide: n });
          // Every line of the notes starts on its own line on screen; browser wrapping is judged inside each of them.
          const parts = data.slides[n - 1].notes.split('\n').filter(x => x.trim()), groups = [];
          let offset = 0;
          const starts = lines.map(l => { const at = offset; offset += stripWs(l.text).length; return at; });
          let begin = 0;
          for (const part of parts) {
            if (!G.G8.check(starts.includes(begin), 'note-line-not-on-its-own-line', { slide: n, size, text: part.slice(0, 60) })) break;
            groups.push(lines.filter((l, i) => starts[i] >= begin && starts[i] < begin + stripWs(part).length && l.text.trim()));
            begin += stripWs(part).length;
          }
          for (const group of groups) for (const f of lineProblems(group, { state: `${n} notes at ${size.width}` }).failures) G.G8.check(false, f.code, f);
        }
      }
      // The audience window goes away: notes must stay readable.
      await main.close();
      await popup.waitForTimeout(700);
      g.check((await popup.locator(DECK.notes).innerText()).trim().length > 0, 'notes-lost-when-main-closes', { engine });
      g.check(/[가-힣]/.test(await popup.locator(DECK.connection).innerText()), 'no-message-when-main-closes', { engine });
    }
    await contexts.at(-1).close();
    await talk(engine, g, view);

    phase = 'blocked popup';
    const blocked = await open(engine, { reduced: false, init: () => { window.open = () => null; } });
    await blocked.keyboard.press('p');
    await blocked.waitForTimeout(150);
    const notice = blocked.locator(DECK.notice);
    g.check(await notice.isVisible() && /팝업/.test(await notice.innerText()), 'blocked-popup-is-silent', { engine });
    await blocked.keyboard.press('ArrowRight');
    g.check(key(await pos(blocked)) === path[1], 'talk-stops-after-blocked-popup', { engine });
    await blocked.context().close();

    phase = 'presenter without opener';
    const alone = await open(engine, { reduced: false, hash: '#presenter=0123456789abcdef' });
    await alone.waitForTimeout(3400);
    const v = await view(alone);
    await alone.keyboard.press('ArrowRight');
    const w = await view(alone);
    g.check(v.slide === 1 && `${w.slide}.${w.step}` === path[1], 'standalone-presenter-does-not-navigate', { engine });
    g.check(/[가-힣]/.test(await alone.locator(DECK.connection).innerText()), 'standalone-presenter-is-silent', { engine });
    await alone.context().close();
  }

  /** Contract 7.2 and 7.3: timer start, return click, black, P and F5 with both windows open, reload of the main window. */
  async function talk(engine, g, view) {
    const session = async (hash = '') => {
      const main = await open(engine, { reduced: false, hash });
      const press = async () => (await Promise.all([main.waitForEvent('popup', { timeout: 4000 }).catch(() => null), main.keyboard.press('p')]))[0];
      const popup = await press();
      const both = async (state, limit = 1500) => until(async () => { const [a, b] = await Promise.all([pos(main), view(popup)]); return key(a) === state && `${b.slide}.${b.step}` === state; }, limit);
      const connected = !!popup && await until(async () => (await popup.locator(DECK.connection).innerText()).includes('연결됨'), 4000);
      g.check(connected, 'presenter-does-not-connect', { engine, phase });
      return { main, popup, press, both, connected, close: () => main.context().close() };
    };
    const isFull = p => p.evaluate(() => !!(document.fullscreenElement || document.webkitFullscreenElement)).catch(() => false);

    phase = 'return click';
    let s = await session();
    if (s.connected) {
      await sleep(1300);
      g.check((await view(s.popup)).seconds === 0, 'timer-runs-before-the-first-move', { engine });
      // Coming back from the notes window: the first click only selects the audience window.
      await s.main.mouse.click(900, 360);
      await sleep(150);
      g.check(key(await pos(s.main)) === '1.0', 'return-click-moves', { engine });
      await s.main.mouse.click(900, 360);
      g.check(await s.both(path[1]), 'second-click-does-not-move', { engine, expected: path[1] });
      await sleep(1300);
      g.check((await view(s.popup)).seconds >= 1, 'timer-does-not-start-with-the-first-move', { engine });
      // A message that is not from the presenter must have no effect and show nothing.
      await s.main.evaluate(() => { for (const nonce of ['wrong', undefined]) window.postMessage({ app: 'ultra-ai-slide', nonce, type: 'cmd', cmd: 'goto', slide: 1 }, '*'); });
      await s.popup.evaluate(() => opener.postMessage({ app: 'ultra-ai-slide', nonce: 'wrong', type: 'cmd', cmd: 'goto', slide: 1 }, '*'));
      await sleep(200);
      g.check(key(await pos(s.main)) === path[1] && !await s.main.locator(DECK.notice).isVisible(), 'foreign-message-has-an-effect', { engine });

      phase = 'black from presenter';
      await s.popup.keyboard.press('b');
      g.check(await until(() => s.main.locator(DECK.black).isVisible(), 1000), 'black-does-not-reach-audience', { engine });
      await s.popup.keyboard.press('b');
      g.check(await until(async () => !await s.main.locator(DECK.black).isVisible(), 1000), 'black-stays-on-audience', { engine });

      phase = 'fullscreen with presenter';
      await s.popup.evaluate(() => { window.__qaSameDocument = true; });
      await s.popup.keyboard.press('F5');
      await sleep(400);
      g.check(!await isFull(s.popup) && await s.popup.evaluate(() => window.__qaSameDocument === true).catch(() => false), 'f5-changes-presenter-window', { engine });
      await s.main.keyboard.press('F5');
      if (g.check(await until(() => isFull(s.main), 1500), 'f5-does-not-enter-fullscreen', { engine, with: 'presenter' })) {
        await sleep(300);
        const windows = s.main.context().pages().length;
        await s.main.keyboard.press('p');
        await sleep(600);
        g.check(await isFull(s.main) && s.main.context().pages().length === windows, 'p-disturbs-the-audience-view', { engine, windows, now: s.main.context().pages().length, fullscreen: await isFull(s.main) });
      }
    }
    await s.close();

    // A key between P and the click means that the window is already in use: that click moves.
    phase = 'return click after a key';
    s = await session();
    if (s.connected) {
      await s.main.keyboard.press('ArrowRight');
      await s.main.mouse.click(900, 360);
      g.check(await s.both(path[Math.min(2, path.length - 1)]), 'click-after-key-is-lost', { engine, got: key(await pos(s.main)) });
    }
    await s.close();

    phase = 'reload';
    s = await session();
    if (s.connected) {
      const here = Math.min(2, path.length - 2);
      for (let i = 0; i < here; i++) await s.popup.keyboard.press('ArrowRight');
      await s.both(path[here]);
      await sleep(1600);
      const before = (await view(s.popup)).seconds;
      await s.main.reload();
      const start = performance.now();
      g.check(key(await pos(s.main)) === path[here], 'reload-loses-position', { engine, expected: path[here], got: key(await pos(s.main)) });
      // The very first command after the reload already counts, before any sign of life.
      await s.popup.keyboard.press('ArrowRight');
      g.check(await s.both(path[here + 1], 3500), 'command-after-reload-is-lost', { engine, expected: path[here + 1], main: key(await pos(s.main)) });
      g.data[engine] = { ...g.data[engine], reloadSyncMs: Math.round(performance.now() - start) };
      await s.main.keyboard.press('ArrowLeft');
      g.check(await s.both(path[here]), 'main-does-not-reach-presenter-after-reload', { engine, expected: path[here] });
      const after = (await view(s.popup)).seconds;
      g.check(after >= before && after <= before + 15, 'reload-changes-timer', { engine, before, after });
      await sleep(1300);
      g.check((await view(s.popup)).seconds > after, 'timer-stops-after-reload', { engine });
      const pages = s.main.context().pages().length;
      await s.main.keyboard.press('p');
      await sleep(400);
      g.check(s.main.context().pages().length === pages, 'second-presenter-after-reload', { engine });

      // Ten minutes away: wall clock moved forward for the reloaded document only.
      phase = 'reload after a long gap';
      const last = (await view(s.popup)).seconds;
      await s.main.context().addInitScript(() => { const real = Date.now.bind(Date); Date.now = () => real() + 600000; });
      await s.main.reload();
      const clock = async () => (await view(s.popup)).seconds;
      await sleep(3200);
      const one = await clock();
      await sleep(1300);
      const two = await clock();
      g.check(Math.abs(one - last) <= 2 && one === two, 'long-gap-not-paused-at-last-value', { engine, last, one, two });
    }
    await s.close();
  }

  // ---- G7 ---------------------------------------------------------------------------------------
  async function compare() {
    phase = 'two engines';
    const g = G.G7;
    const pages = { chromium: await open('chromium'), webkit: await open('webkit') };
    const cdp = await pages.chromium.context().newCDPSession(pages.chromium);
    await cdp.send('DOM.enable'); await cdp.send('CSS.enable');
    const fontsOf = async selector => {
      const { root } = await cdp.send('DOM.getDocument', { depth: 0 });
      const { nodeIds } = await cdp.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector });
      const found = [];
      for (const nodeId of nodeIds) for (const f of (await cdp.send('CSS.getPlatformFontsForNode', { nodeId })).fonts) found.push(f);
      return found;
    };
    const pictures = [];
    g.data.pixels = [];
    for (let n = 1; n <= steps.length; n++) {
      const shots = {}, probes = {};
      for (const engine of ['chromium', 'webkit']) {
        await goto(pages[engine], `${n}.${steps[n - 1]}`);
        probes[engine] = await pages[engine].evaluate(probeSlide, DECK);
        shots[engine] = await pages[engine].screenshot({ path: join(out, `s${String(n).padStart(2, '0')}-${engine}.png`) });
        pictures.push(join(out, `s${String(n).padStart(2, '0')}-${engine}.png`));
      }
      const [a, b] = [probes.chromium, probes.webkit];
      g.check(a.elements.length === b.elements.length && a.elements.length > 0, 'element-count', { slide: n });
      a.elements.forEach((e, i) => {
        const o = b.elements[i];
        if (!o) return;
        g.check(JSON.stringify(e.texts.map(t => t.text)) === JSON.stringify(o.texts.map(t => t.text)) &&
          e.texts.every((t, k) => t.runs.every((r, m) => r.rects.length === o.texts[k].runs[m].rects.length)), 'different-lines', { slide: n, id: e.id });
        e.texts.forEach((t, k) => t.runs.forEach((r, m) => r.rects.forEach((p, z) => {
          const q = o.texts[k]?.runs[m]?.rects[z];
          // Chromium counts the letter-spacing after the last glyph, WebKit does not: allow it on the right edge only.
          if (q) g.check(Math.max(gap({ ...p, w: 0 }, { ...q, w: 0 }), Math.abs(p.x + p.w - q.x - q.w) - r.spacing) <= 2, 'text-box-moved', { slide: n, id: e.id, text: r.text, px: round(gap(p, q)), chromium: r4(p), webkit: r4(q) });
        })));
        e.shapes.forEach((s, k) => { if (o.shapes[k]) g.check(gap(s.box, o.shapes[k].box) <= 2, 'shape-moved', { slide: n, id: e.id, px: round(gap(s.box, o.shapes[k].box)) }); });
      });
      const fonts = await fontsOf(`${DECK.active} text, ${DECK.active} tspan`);
      g.check(fonts.length > 0, 'no-font-information', { slide: n });
      for (const f of fonts) g.check(f.isCustomFont, 'glyphs-not-from-embedded-font', { slide: n, font: f.familyName, glyphs: f.glyphCount });
      const A = png(shots.chromium), B = png(shots.webkit);
      const d = paintDiff(A, B, a);
      g.data.pixels.push({ slide: n, rawPercent: round(pixelDiff(A, B).ratio * 100, 2), ...d });
      g.check(d.shapes <= 0.15 && d.text <= 3, 'pictures-differ', { slide: n, ...d });
    }
    contactSheet(pictures, join(out, 'engines.png'), { columns: 2, rows: steps.length, width: 640 });
    g.data.look = join(out, 'engines.png');
    // Every character of slides, notes and interface, plus the two rare syllables.
    await pages.chromium.evaluate(raw => {
      const p = document.createElement('p');
      p.id = 'qa-glyphs';
      p.style.cssText = 'position:fixed;left:0;top:0;z-index:99;font:500 20px "Pretendard Variable"';
      p.textContent = [...new Set(raw + document.body.textContent + '뷁똠')].filter(c => c.trim() && c.charCodeAt(0) > 32).join('');
      document.body.append(p);
    }, data.slides.map(s => s.title + s.notes).join(''));
    for (const f of await fontsOf('#qa-glyphs')) g.check(f.isCustomFont, 'characters-missing-in-embedded-font', { font: f.familyName, glyphs: f.glyphCount });
  }

  // ---- G10 --------------------------------------------------------------------------------------
  async function print() {
    phase = 'print';
    const g = G.G10 ?? new Gate('x');
    const pdf = join(out, 'deck.pdf');
    const page = await open('chromium', { reduced: false });
    // Worst case for a print in mid-talk: every slide was entered but none of its steps shown.
    for (let n = steps.length; n >= 1; n--) await goto(page, `${n}.0`);
    await sleep(800);
    await page.pdf({ path: pdf, preferCSSPageSize: true });         // backgrounds must survive without the "background graphics" option
    const info = run('pdfinfo', ['-f', '1', '-l', '99', pdf]).stdout;
    const count = Number(/Pages:\s+(\d+)/.exec(info)?.[1]);
    g.check(count === steps.length, 'page-count', { pages: count, slides: steps.length });
    for (const m of info.matchAll(/Page\s+(\d+) size:\s+([\d.]+) x ([\d.]+)/g)) g.check(Math.abs(m[2] / m[3] - 16 / 9) < 0.01, 'page-not-16:9', { page: +m[1], width: +m[2], height: +m[3] });
    const screen = await open('chromium');
    run('pdftoppm', ['-png', '-scale-to-x', '1280', '-scale-to-y', '720', pdf, join(out, 'print')]);
    for (let n = 1; n <= Math.min(count || 0, steps.length); n++) {
      const text = stripWs(run('pdftotext', ['-f', String(n), '-l', String(n), '-raw', pdf, '-']).stdout);
      await goto(screen, `${n}.${steps[n - 1]}`);
      const probe = await screen.evaluate(probeSlide, DECK);
      for (const e of probe.elements) for (const t of e.texts) for (const r of t.runs) if (r.text.trim()) g.check(text.includes(stripWs(r.text)), 'text-not-selectable-or-missing', { page: n, id: e.id, text: r.text });
      await screen.addStyleTag({ content: `${DECK.chrome.join(',')}{display:none!important}` });
      const name = [n, String(n).padStart(2, '0')].map(x => join(out, `print-${x}.png`)).find(existsSync);
      const [p, q] = [png(readFileSync(name)), png(await screen.screenshot())];
      const d = paintDiff(p, q, probe);
      g.data.pixels ??= [];
      g.data.pixels.push({ page: n, ...d });
      g.check(d.shapes <= 0.15 && d.text <= 3, 'page-looks-different-from-slide', { page: n, ...d });
    }
    phase = 'print link';
    const direct = await open('chromium', { hash: '#print', init: () => { window.print = () => { window.__printed = [...document.querySelectorAll('#stage .page')].length; }; } });
    await direct.waitForTimeout(500);
    g.check(await direct.evaluate(() => window.__printed) === steps.length, 'print-link-does-not-print');
    phase = 'no script';
    const plain = await open('chromium', { js: false });
    const visible = await Promise.all((await plain.locator(DECK.page).all()).map(p => p.isVisible()));
    g.check(visible.length === steps.length && visible.every(Boolean), 'not-readable-without-script', { visible });
  }
});

/** element id -> container id from the product's own layout(), when the spec and the modules are there. */
async function realContainers(spec, skill) {
  const map = new Map();
  if (!spec) return map;
  try {
    const { parseDeckText } = await import(pathToFileURL(join(skill, 'lib/core/spec.mjs')).href);
    const { layoutDeck } = await import(pathToFileURL(join(skill, 'lib/core/layout.mjs')).href);
    const { deck } = parseDeckText(spec);
    if (deck.slides.length) for (const s of layoutDeck(deck).scenes) for (const e of s.elements) if (e.container) map.set(e.id + '@' + s.n, e.container);
  } catch { /* modules not there yet: containers are inferred */ }
  return map;
}
/** Percent of 8 px blocks that differ. Blocks away from text are strict: they show shadows, gradients, masks and
 * missing shapes. Blocks with text are loose, because every engine draws glyph edges differently. */
function paintDiff(a, b, probe) {
  const A = blocks(a), B = blocks(b), text = new Uint8Array(A.width * A.height);
  for (const e of probe.elements) if (e.visible) for (const t of e.texts) for (const r of t.runs) for (const q of r.rects)
    for (let y = Math.max(0, Math.floor(q.y / 8) - 1); y <= Math.min(A.height - 1, (q.y + q.h) / 8); y++) for (let x = Math.max(0, Math.floor(q.x / 8) - 1); x <= Math.min(A.width - 1, (q.x + q.w) / 8); x++) text[y * A.width + x] = 1;
  let shapes = 0, letters = 0, inText = 0;
  for (let i = 0; i < text.length; i++) {
    const d = [0, 1, 2].reduce((sum, c) => sum + Math.abs(A.data[i * 4 + c] - B.data[i * 4 + c]), 0);
    if (text[i]) { inText++; if (d > 150) letters++; } else if (d > 40) shapes++;
  }
  return { shapes: round(shapes / text.length * 100, 2), text: round(letters / Math.max(1, inText) * 100, 2) };
}
function union(list) {
  const x = Math.min(...list.map(b => b.x)), y = Math.min(...list.map(b => b.y));
  return { x, y, w: Math.max(...list.map(b => b.x + b.w)) - x, h: Math.max(...list.map(b => b.y + b.h)) - y };
}
function inside(a, b, t) { return a.x >= b.x - t && a.y >= b.y - t && a.x + a.w <= b.x + b.w + t && a.y + a.h <= b.y + b.h + t; }
function overlap(a, b) { return Math.min(Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)); }
function gap(a, b) { return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.x + a.w - b.x - b.w), Math.abs(a.y + a.h - b.y - b.h)); }
function r4(b) { return [b.x, b.y, b.w, b.h].map(v => round(v)); }
/** Contrast of a colour against the pixels really behind it (5th percentile, so one stray pixel does not decide). */
function contrast(shown, bare, boxes, fill, alpha) {
  const list = [];
  const lum = (r, g, b) => { const f = v => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  for (const b of boxes) for (let y = Math.max(0, Math.floor(b.y)); y < Math.min(shown.height, b.y + b.h); y++) for (let x = Math.max(0, Math.floor(b.x)); x < Math.min(shown.width, b.x + b.w); x++) {
    const i = (y * shown.width + x) * 4, p = shown.data, q = bare.data;
    if (Math.abs(p[i] - q[i]) + Math.abs(p[i + 1] - q[i + 1]) + Math.abs(p[i + 2] - q[i + 2]) < 24) continue;
    const mix = k => fill[k] * alpha + q[i + k] * (1 - alpha);
    const A = lum(mix(0), mix(1), mix(2)), B = lum(q[i], q[i + 1], q[i + 2]);
    list.push((Math.max(A, B) + 0.05) / (Math.min(A, B) + 0.05));
  }
  list.sort((a, b) => a - b);
  return { worst: list[Math.floor(list.length * 0.05)] ?? 1, pixels: list.length };
}
