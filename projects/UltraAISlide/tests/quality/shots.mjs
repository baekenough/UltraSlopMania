#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { args, contactSheet, flatness, launch, outDir, pixelDiff, png, round, sleep, tool } from './lib/common.mjs';
import { DECK } from './lib/selectors.mjs';
import { probeSlide, readPosition } from './lib/probe.mjs';

const usage = `node shots.mjs <deck.html> [--out dir] [--scale 2] [--browser webkit]
Writes sNN-final.png, sNN-stepK.png, sheet.png (250 px), sheet-gray.png, steps-NN.png (one row per slide with steps) and text.txt.`;
await tool('shots', usage, async () => {
  const { values, positionals } = args({ scale: 'string', browser: 'string' });
  if (!positionals[0]) throw new Error(usage);
  const out = outDir(values.out, 'shots');
  const browser = await launch(values.browser ?? 'chromium');
  const problems = [], slides = [];
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: Number(values.scale ?? 1), offline: true, reducedMotion: 'reduce' });
    const page = await context.newPage();
    await page.goto(pathToFileURL(resolve(positionals[0])).href);
    await page.evaluate(() => document.fonts.ready);
    const data = JSON.parse(await page.locator(DECK.data).textContent());
    // The mouse is parked and the interface hidden: these pictures are for judging slides, the gates look at the interface.
    await page.addStyleTag({ content: DECK.chrome.join(',') + '{visibility:hidden!important}' });
    const text = [];
    for (let n = 1; n <= data.slides.length; n++) {
      const id = String(n).padStart(2, '0'), steps = data.clickSteps === false ? 0 : data.slides[n - 1].steps;
      let before = null;
      const files = [];
      for (let k = 0; k <= steps; k++) {
        await page.evaluate(h => { location.hash = h; }, k ? `${n}.${k}` : String(n));
        await sleep(60);
        const at = await page.evaluate(readPosition, DECK);
        if (at.slide !== n || at.domStep !== k) problems.push({ code: 'state-not-reached', slide: n, step: k, got: `${at.slide}.${at.domStep}` });
        const file = join(out, k === steps ? `s${id}-final.png` : `s${id}-step${k}.png`);
        const shot = png(await page.screenshot({ path: file }));
        files.push(file);
        if (before && pixelDiff(before, shot, 30).count < 50) problems.push({ code: 'step-changes-nothing', slide: n, step: k });
        before = shot;
      }
      const flat = flatness(before);
      if (flat > 0.995) problems.push({ code: 'empty-slide', slide: n, oneColour: round(flat, 3) });
      if (slides.length && pixelDiff(slides.at(-1).shot, before).ratio < 0.002) problems.push({ code: 'same-as-previous-slide', slide: n });
      if (steps) contactSheet(files, join(out, `steps-${id}.png`), { columns: Math.min(3, files.length), rows: Math.ceil(files.length / 3), width: 640 });
      const probe = await page.evaluate(probeSlide, DECK);
      text.push(`[${n}] ${data.slides[n - 1].title}`, ...(probe?.elements ?? []).filter(e => e.texts.length).map(e => '  ' + e.texts.map(t => t.text).join(' ')), `  노트: ${data.slides[n - 1].notes}`, '');
      slides.push({ n, steps, final: files.at(-1), shot: before });
    }
    const finals = slides.map(s => s.final), columns = finals.length > 12 ? 5 : finals.length > 4 ? 4 : finals.length;
    const grid = { columns, rows: Math.ceil(finals.length / columns), width: 250 };
    contactSheet(finals, join(out, 'sheet.png'), grid);
    contactSheet(finals, join(out, 'sheet-large.png'), { ...grid, width: 480 });
    contactSheet(finals, join(out, 'sheet-gray.png'), { ...grid, gray: true });
    writeFileSync(join(out, 'text.txt'), text.join('\n'));
    for (const name of ['sheet.png', 'sheet-gray.png']) readFileSync(join(out, name));
  } finally { await browser.close(); }
  return { ok: !problems.length, out, slides: slides.map(({ shot, ...s }) => s), problems, sheet: join(out, 'sheet.png') };
});
