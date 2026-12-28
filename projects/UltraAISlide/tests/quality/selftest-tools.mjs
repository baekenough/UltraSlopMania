#!/usr/bin/env node
// Fixture pairs for shots, live, bench and pptx: the good one must exit 0, each defect must exit 1 with its own code.
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { OUT, QA } from './lib/common.mjs';
import { makeDeck } from './fixtures/make-deck.mjs';
import * as px from './fixtures/make-pptx.mjs';

const dir = join(OUT, 'selftest', 'tools'), app = join(QA, 'fixtures', 'fake-app.mjs');
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });
const pick = process.argv.slice(2);
const jobs = [], add = (tool, name, want, argv, env = {}) => { if (!pick.length || pick.includes(tool) || pick.includes(tool + '/' + name)) jobs.push({ tool, name, want, argv, env }); };
const file = (name, content) => { writeFileSync(join(dir, name), content); return join(dir, name); };

add('shots', 'good', null, [file('good.html', makeDeck())]);
add('shots', 'step-not-drawn', 'state-not-reached', [file('step.html', makeDeck('step-not-drawn'))]);
// Slide 4 without any element, and slide 5 drawn exactly like slide 4.
add('shots', 'empty-slide', 'empty-slide', [file('empty.html', makeDeck().replaceAll('</head>', '<style>.page:nth-child(4) .uas-el{opacity:0!important}</style></head>'))]);
add('shots', 'same-slide', 'same-as-previous-slide', [file('same.html', makeDeck().replaceAll('</head>', '<style>.page:nth-child(4) .uas-el,.page:nth-child(5) .uas-el{opacity:0!important}.page:nth-child(4) rect,.page:nth-child(5) rect{fill:#777}</style></head>'))]);

const html = file('pptx.html', px.HTML);
for (const [d, code] of [['', null], ...Object.entries(px.DEFECTS)]) { px.makePptx(join(dir, `${d || 'good'}.pptx`), d); add('pptx', d || 'good', code, [join(dir, `${d || 'good'}.pptx`), '--html', html]); }

const live = ['--app', app, '--topic', '화분을 창가로 옮기는 이유', '--count', '10', '--limit', '20000'];
add('live', 'good', null, live);
add('live', 'good-keyboard', null, [...live, '--keyboard']);
add('live', 'good-no-edit', null, [...live, '--no-edit']);
add('live', 'ignores-no-edit', 'editing-step-although-switched-off', [...live, '--no-edit'], { QA_DEFECT: 'ignores-no-edit' });
for (const [d, code] of Object.entries({ 'straggler-still': 'still-moment', 'label-on-text': 'label-covers-text', 'no-labels': 'no-cursor-labels-seen', 'fake-timer': 'timer-differs-from-clock', 'screen-lags': 'screen-lags-behind-server',
  'slow-first-text': 'nothing-visible-within-1s', 'missing-slide': 'missing-slides', 'run-error': 'run-not-finished', fallback: 'fallback-slides', 'console-error': 'console-error', external: 'external-request', 'no-focus-ring': 'focus-not-visible',
  'dead-button': 'create-button-did-nothing', 'no-start': 'run-broke', 'other-engine': 'different-engine', 'ignores-stop': 'server-does-not-stop', orphan: 'processes-left-behind',
  'edit-missing': 'editing-step-missing', 'edit-never-ends': 'editing-step-does-not-end', 'edit-changes-timer': 'timer-changed-after-finish', 'edit-not-shown': 'edited-slide-not-on-screen', 'edit-touches-others': 'unedited-slide-changed-on-screen', 'edit-not-in-file': 'edit-not-in-files' })) add('live', d, code, d === 'dead-button' ? [...live.slice(0, -1), '4000'] : live, { QA_DEFECT: d });

const bench = ['--app', app, '--engine', 'codex', '--topic', 'T1', '--runs', '3', '--limit', '20000'];
add('bench', 'good', null, bench);
add('bench', 'slow', 'median', bench, { QA_SPEED: '5' });
add('bench', 'failed-run', 'median', bench, { QA_DEFECT: 'run-error' });

const results = [];
const lanes = Number(process.env.UAS_QA_LANES || 2);
await Promise.all(Array.from({ length: lanes }, async () => { for (let j; (j = jobs.shift());) {
  const child = spawn(process.execPath, [join(QA, j.tool + '.mjs'), ...j.argv, '--out', join(dir, `${j.tool}-${j.name}`)], { env: { ...process.env, ...j.env } });
  let text = '';
  child.stdout.on('data', c => text += c);
  child.stderr.resume();
  const code = await new Promise(done => child.on('close', done));
  let r; try { r = JSON.parse(text); } catch { r = { error: 'no JSON: ' + text.slice(0, 200) }; }
  const found = r.broken ? [r.error] : r.engines ? r.engines.flatMap(e => [...e.over, ...(e.failedRuns ? ['failed'] : [])]) : [...new Set((r.problems ?? [{ code: r.error }]).map(p => p.code))];
  const ok = j.want === null ? code === 0 : code === 1 && found.includes(j.want);
  results.push({ tool: j.tool, fixture: j.name, expect: j.want ?? 'pass', exit: code, ok, found });
  console.error(`${ok ? 'ok  ' : 'BAD '} ${j.tool} ${j.name} exit=${code} ${found.join(' ').slice(0, 300)}`);
} }));
const ok = results.every(r => r.ok);
writeFileSync(join(dir, 'summary.json'), JSON.stringify({ ok, results }, null, 2));
console.log(JSON.stringify({ tool: 'selftest-tools', ok, total: results.length, bad: results.filter(r => !r.ok).map(r => `${r.tool}/${r.fixture}`) }));
process.exitCode = ok ? 0 : 1;
