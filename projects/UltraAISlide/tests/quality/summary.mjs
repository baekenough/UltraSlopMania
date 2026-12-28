#!/usr/bin/env node
// Short, readable view of any result.json: node summary.mjs <result.json> [...]
import { readFileSync } from 'node:fs';
const cut = (value, n = 400) => { const s = JSON.stringify(value); return s.length > n ? s.slice(0, n) + '...' : s; };
const groups = (list = []) => Object.entries(Object.groupBy(list, x => x.code)).map(([code, l]) => `    ${code} x${l.length}  ${cut(l.slice(0, 2))}`).join('\n');
for (const file of process.argv.slice(2)) {
  const r = JSON.parse(readFileSync(file, 'utf8'));
  console.log(`${r.tool ?? 'result'} ${r.ok ? 'PASS' : 'FAIL'}  ${file}`);
  for (const g of r.gates ?? []) {
    console.log(`  ${g.id} ${g.status} (${g.checked} checks, ${g.failureCount} failures) ${g.notRun.join('; ')}`);
    if (g.failures.length) console.log(groups(g.failures));
    if (g.warnings.length) console.log('   warnings\n' + groups(g.warnings));
  }
  if (r.timing) console.log('  timing ' + cut({ ...r.timing, slides: undefined }, 600));
  for (const e of r.engines ?? []) console.log('  ' + cut({ ...e, runs: undefined }, 600));
  if (r.problems?.length) console.log(groups(r.problems));
  if (r.warnings?.length) console.log('   warnings\n' + groups(r.warnings));
}
