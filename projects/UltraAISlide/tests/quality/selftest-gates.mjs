#!/usr/bin/env node
// Runs gates.mjs on the good fixture (all gates must pass) and on every defect (its gate must fail).
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { OUT, QA } from './lib/common.mjs';
import { middleDots, runTogether, sentencePeriods } from './lib/korean.mjs';
import { MIDDLE_DOTS, PERIODS, TOGETHER } from './fixtures/periods.mjs';
import { DEFECTS, makeDeck, makeSpec } from './fixtures/make-deck.mjs';

const dir = join(OUT, 'selftest', 'gates');
mkdirSync(dir, { recursive: true });
// The rule for periods first, as a table of strings.
const wrong = [...MIDDLE_DOTS.filter(([text, n]) => middleDots(text).length !== n), ...PERIODS.filter(([text, n]) => sentencePeriods(text).length !== n), ...TOGETHER.filter(([text, yes]) => !!runTogether(text) !== yes)].map(x => x[0]);
if (wrong.length) { console.log(JSON.stringify({ tool: 'selftest-gates', ok: false, periodRuleWrongFor: wrong })); process.exit(1); }
const pick = process.argv.slice(2);
const jobs = [['', null], ['', 'nospec'], ['good-dots', null], ...Object.entries(DEFECTS)].filter(([d]) => !pick.length || pick.includes(d || 'good'));
function gates(defect, gate) {
  const name = gate === 'nospec' ? 'nospec' : defect || 'good';
  const deck = join(dir, name + '.html');
  rmSync(join(dir, name), { recursive: true, force: true });
  const spec = join(dir, name + '.ndjson');
  writeFileSync(deck, makeDeck(defect));
  writeFileSync(spec, makeSpec(defect));
  const only = gate === 'nospec' ? ['--only', 'G8'] : gate ? ['--only', gate, '--browsers', 'chromium'] : [];   // the good deck runs in both engines
  const child = spawn(process.execPath, [join(QA, 'gates.mjs'), deck, ...(gate === 'nospec' ? [] : ['--spec', spec, '--edited', '2']), '--out', join(dir, name), ...only]);
  let text = '';
  child.stdout.on('data', c => text += c);
  return new Promise(done => child.on('close', code => {
    const r = JSON.parse(text);
    const failed = r.gates?.filter(g => g.status !== 'pass') ?? [];
    const ok = gate === null ? code === 0 : code === 1 && failed.some(g => gate === 'nospec' ? g.status === 'not run' : g.id === gate && g.status === 'fail');
    done({ fixture: name, expect: gate ?? 'all pass', exit: code, ok, found: r.broken ? r.error.slice(0, 400) : [...new Set(failed.flatMap(g => g.failures.map(f => `${g.id}:${f.code}`)))].slice(0, 8).join(' ') || failed.map(g => `${g.id}:${g.status}`).join(' ') });
  }));
}
const results = [];
await Promise.all(Array.from({ length: Number(process.env.UAS_QA_LANES || 3) }, async () => { for (let j; (j = jobs.shift());) { const r = await gates(...j); results.push(r); console.error(`${r.ok ? 'ok  ' : 'BAD '} ${r.fixture} exit=${r.exit} ${r.found}`); } }));
const ok = results.every(r => r.ok);
writeFileSync(join(dir, 'summary.json'), JSON.stringify({ ok, results }, null, 2));
console.log(JSON.stringify({ tool: 'selftest-gates', ok, total: results.length, textRules: PERIODS.length + TOGETHER.length + MIDDLE_DOTS.length, bad: results.filter(r => !r.ok).map(r => r.fixture) }));
process.exitCode = ok ? 0 : 1;
