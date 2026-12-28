#!/usr/bin/env node
import { join } from 'node:path';
import { args, outDir, tool } from './lib/common.mjs';
import { liveRun } from './lib/live-run.mjs';
const usage = `node bench.mjs --engine codex[,claude] [--runs 5] [--topic T1] [--count 10] [--out dir]
Runs one after another, each with a fresh server, no frames recorded, without the editing step (--with-edit keeps it).
The time is that of the finished build: last slide final on screen and run.done received. Limits are G9 of QUALITY.md (T1, 10 slides).
--median --worst --first (ms) replace them for self-tests and are marked in the result.`;
const LIMITS = { codex: { median: 10000, worst: 15000, first: 2500 }, claude: { median: 12000, worst: 18000, first: 2500 } };
await tool('bench', usage, async () => {
  const { values: v } = args({ engine: 'string', runs: 'string', topic: 'string', count: 'string', app: 'string', median: 'string', worst: 'string', first: 'string', limit: 'string', 'with-edit': 'boolean' });
  const out = outDir(v.out, 'bench'), runs = Number(v.runs ?? 5), engines = [];
  for (const engine of (v.engine ?? 'mock').split(',')) {
    const list = [];
    for (let i = 1; i <= runs; i++) {
      const r = await liveRun({ app: v.app, engine, topic: v.topic ?? 'T1', count: v.count, capture: false, edit: !!v['with-edit'], out: join(out, `${engine}-${i}`), limit: v.limit ? Number(v.limit) : undefined });
      const failed = r.problems.some(p => ['run-broke', 'run-not-finished', 'missing-slides', 'different-engine', 'fallback-slides', 'create-button-did-nothing'].includes(p.code));
      list.push({ run: i, date: r.date, model: r.model, topic: r.id, slides: r.count, failed, lastSlideMs: r.timing?.lastSlideMs ?? null, finishMs: r.timing?.finishMs ?? null, runDoneMs: r.timing?.serverDoneMs ?? null, editDoneMs: r.timing?.editDoneMs ?? null, timer: r.timing?.timer, firstTextMs: r.timing?.firstModelTextMs ?? null, waitForLastSlideMs: r.timing?.waitForLastSlideMs, retries: r.timing?.retries, problems: r.problems });
      console.error(`${engine} ${i}/${runs} ${failed ? 'FAILED' : ''} finished ${list.at(-1).finishMs} ms, first text ${list.at(-1).firstTextMs} ms`);
    }
    // A failed run counts as over the worst limit, so it sorts last.
    const value = (r, k) => r.failed || r[k] === null ? Infinity : r[k];
    const sorted = k => list.map(r => value(r, k)).sort((a, b) => a - b);
    const median = a => (a[Math.floor((a.length - 1) / 2)] + a[Math.ceil((a.length - 1) / 2)]) / 2;
    const time = sorted('finishMs'), first = sorted('firstTextMs');
    const base = LIMITS[engine], own = Object.fromEntries(['median', 'worst', 'first'].filter(k => v[k]).map(k => [k, Number(v[k])]));
    const limits = base || Object.keys(own).length ? { ...base, ...own } : null;
    const m = { medianMs: median(time), worstMs: time.at(-1), firstTextMedianMs: median(first), firstTextWorstMs: first.at(-1) };
    const over = [];
    if (limits?.median !== undefined && !(m.medianMs <= limits.median)) over.push('median');
    if (limits?.worst !== undefined && !(m.worstMs <= limits.worst)) over.push('worst');
    if (limits?.first !== undefined && !(m.firstTextWorstMs <= limits.first)) over.push('first text');
    const failures = list.filter(r => r.failed).length;
    const official = (v.topic ?? 'T1') === 'T1' && Number(v.count ?? 10) === 10;
    engines.push({ engine, ok: !failures && !over.length, G9: !base ? 'not applicable' : !official ? 'not run (needs T1 with 10 slides)' : runs < 5 ? 'not run (needs 5 runs)' : failures || over.length ? 'fail' : 'pass',
      ...Object.fromEntries(Object.entries(m).map(([k, x]) => [k, Number.isFinite(x) ? x : 'failed run'])), over, failedRuns: failures, limits, limitsReplaced: Object.keys(own).length > 0, runs: list });
  }
  return { ok: engines.every(e => e.ok), out, engines };
});
