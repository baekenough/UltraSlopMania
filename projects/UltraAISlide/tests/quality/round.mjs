#!/usr/bin/env node
// One scoring round: a fresh deck per topic, then gates, shots and pptx on it, and one table.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { args, OUT, QA, tool } from './lib/common.mjs';
import { liveRun } from './lib/live-run.mjs';
import { TOPICS } from './lib/topics.mjs';

const usage = `node round.mjs --engine codex[,claude] [--topics T1,T3] [--out dir] [--parallel 3] [--start]
Without --start it only prints the plan and the number of generations.
Running it again with the same --out goes on where it stopped: a topic with a live.json is not generated again.`;
const GATES = ['G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7', 'G8', 'G10'];
await tool('round', usage, async () => {
  const { values: v } = args({ engine: 'string', topics: 'string', start: 'boolean', parallel: 'string', app: 'string' });
  const topics = (v.topics ?? Object.keys(TOPICS).join()).split(','), engines = (v.engine ?? 'mock').split(',');
  for (const t of topics) if (!TOPICS[t]) throw new Error('unknown topic ' + t);
  const slides = topics.reduce((sum, t) => sum + TOPICS[t][0], 0);
  const plan = { engines, topics: topics.map(t => `${t} (${TOPICS[t][0]} slides)`), decks: topics.length * engines.length, slides: slides * engines.length,
    modelCalls: { normal: (slides + 2 * topics.length) * engines.length, atMostWithRetries: engines.reduce((sum, e) => sum + 2 * (slides + topics.length) + topics.length * (e === 'claude' ? 2 : 1), 0) } };
  if (!v.start) return { ok: true, started: false, plan, note: 'nothing was generated; add --start' };
  const out = resolve(v.out ?? join(OUT, 'round-' + new Date().toISOString().replace(/[:.]/g, '-')));
  mkdirSync(out, { recursive: true });
  const read = f => existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null;
  const child = (name, argv, dir) => new Promise(done => {
    const old = read(join(dir, 'result.json'));
    if (old) return done(old);
    const p = spawn(process.execPath, [join(QA, name + '.mjs'), ...argv, '--out', dir], { stdio: ['ignore', 'pipe', 'ignore'] });
    let text = '';
    p.stdout.on('data', c => text += c);
    p.on('close', () => { try { done(JSON.parse(text)); } catch { done({ ok: false, broken: true }); } });
  });
  const rows = [];
  let stopped = null;
  // First all generations, one at a time and undisturbed, because they are timed. A deck is never generated twice: the first one counts.
  for (const engine of engines) for (const topic of topics) {
    if (stopped?.engine === engine) { rows.push({ engine, topic, notRun: stopped.reason }); continue; }
    const dir = join(out, engine, topic), saved = join(dir, 'live.json');
    let live = read(saved);
    if (!live) { live = await liveRun({ app: v.app, engine, topic, out: join(dir, 'live') }); writeFileSync(saved, JSON.stringify(live, null, 2)); }
    const account = live.problems.find(p => p.code === 'different-engine' || /^(?:limit|not-logged-in):/.test(p.error ?? ''));
    if (account) stopped = { engine, reason: account.code === 'different-engine' ? 'engine not available: ' + JSON.stringify(account.notice) : account.error };
    rows.push({ engine, topic, dir, slides: live.count, liveOk: live.ok, finishMs: live.timing?.finishMs ?? null, editDoneMs: live.timing?.editDoneMs ?? null, edited: live.edit?.slides ?? [], lastSlideMs: live.timing?.lastSlideMs ?? null, firstTextMs: live.timing?.firstModelTextMs ?? null,
      stillMs: live.longestStillMs ?? null, retries: live.timing?.retries?.length ?? 0, liveProblems: [...new Set(live.problems.map(p => p.code))] });
    console.error(`${engine} ${topic}: ${rows.at(-1).finishMs ?? 'no deck'} ms, edited ${rows.at(-1).editDoneMs ?? '-'} ms ${rows.at(-1).liveProblems.join(' ')}`);
    writeFileSync(join(out, 'table.json'), JSON.stringify(rows, null, 2));
  }
  // Then the measurements, --parallel decks at a time. Each keeps up to two browsers open.
  const waiting = rows.filter(r => r.dir && existsSync(join(r.dir, 'live', 'deck.html')));
  await Promise.all(Array.from({ length: Number(v.parallel ?? 3) }, async () => { for (let row; (row = waiting.shift());) {
    const { dir } = row, deck = join(dir, 'live', 'deck.html');
    const gates = await child('gates', [deck, '--spec', join(dir, 'live', 'deck.ndjson'), ...(row.edited.length ? ['--edited', row.edited.map(s => s.n).join()] : [])], join(dir, 'gates'));
    const [shots, pptx] = await Promise.all([
      child('shots', [deck], join(dir, 'shots')),
      child('pptx', [join(dir, 'live', 'deck.pptx'), '--html', deck, ...(process.platform === 'darwin' ? ['--render'] : [])], join(dir, 'pptx')),
    ]);
    Object.assign(row, { gates: gates.summary ?? {}, failures: gates.broken ? ['gates tool broke'] : (gates.gates ?? []).flatMap(g => [...new Set(g.failures.map(f => `${g.id} ${f.code}${f.state || f.slide ? ' @' + (f.state ?? f.slide) : ''}`))]).slice(0, 12),
      shots: shots.ok, shotProblems: (shots.problems ?? []).map(p => p.code), pptx: pptx.ok, pptxProblems: [...new Set((pptx.problems ?? []).map(p => 'PPTX ' + p.code))], sheet: join(dir, 'shots', 'sheet.png') });
    console.error(`${row.engine} ${row.topic}: gates ${JSON.stringify(row.gates)}`);
    writeFileSync(join(out, 'table.json'), JSON.stringify(rows, null, 2));
  } }));
  const mark = x => x === true || x === 'pass' ? 'pass' : x === false || x === 'fail' ? 'FAIL' : x ?? 'not run';
  const head = ['Engine', 'Topic', 'Slides', 'Finished', 'Edited after', 'Edited slides', 'First text', 'Longest still', ...GATES, 'Live', 'Shots', 'PPTX', 'Findings'];
  const table = [head, head.map(() => '---'), ...rows.map(r => [r.engine, r.topic, r.slides ?? '', r.finishMs ?? 'no deck', r.editDoneMs ?? '', (r.edited ?? []).map(s => `${s.n} ${s.why}`).join(', '), r.firstTextMs ?? '', r.stillMs ?? '', ...GATES.map(g => mark(r.gates?.[g])), mark(r.liveOk), mark(r.shots), mark(r.pptx),
    [r.notRun, ...(r.liveProblems ?? []), ...(r.failures ?? []), ...(r.shotProblems ?? []), ...(r.pptxProblems ?? [])].filter(Boolean).join('; ').replaceAll('|', '/')])].map(c => `| ${c.join(' | ')} |`).join('\n');
  writeFileSync(join(out, 'table.md'), table + '\n\nTimes in ms from pressing the button. Finished = last slide on screen and run.done, the time that counts for G9. The gates look at the deck after the editing step; live/deck-first.* and live/edit.txt show it before. G9 needs five runs in a row: see bench.mjs. Windows not tested. Scores A1 to A10 are given by people.\n');
  return { ok: rows.every(r => r.liveOk && r.shots && r.pptx && GATES.every(g => r.gates?.[g] === 'pass')), started: true, out, plan, stopped, table: join(out, 'table.md'), rows };
});
