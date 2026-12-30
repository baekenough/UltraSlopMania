import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { catalogue, institutions } from './catalogue.mjs';
import { guidance } from './guidance.mjs';
import { makeRule } from './rules.mjs';
import { readResearch, readSnapshot, serializeResearch, snapshot } from './source.mjs';

export const skill = new URL('../../skills/ultra-ai-doc-maker/', import.meta.url);

/** @param {object[]} rows */
function jsonRows(rows) {
  return '[\n' + rows.map(row => '  ' + JSON.stringify(row)).join(',\n') + '\n]\n';
}

/** @param {import('./source.mjs').Research} research */
export function build(research) {
  const rules = research.rules.map(makeRule);
  const forms = catalogue(research);
  const registry = institutions(forms, rules);
  return {
    'data/rules.json': JSON.stringify(rules, null, 2) + '\n',
    'data/institutions.json': jsonRows(registry),
    'data/forms.ndjson': forms.map(form => JSON.stringify(form)).join('\n') + '\n',
    'references/rules.md': guidance,
  };
}

/** @param {string[]} args */
function main(args) {
  const [action, directory] = args;
  if (args.length && (args.length !== 2 || !['--import', '--verify'].includes(action))) {
    throw new Error('Usage: node tests/data/build.mjs [--import|--verify research-directory]');
  }
  const research = directory ? readResearch(directory) : readSnapshot();
  const outputs = build(research);
  if (action === '--verify') {
    if (readFileSync(snapshot, 'utf8') !== serializeResearch(research)) {
      throw new Error('Source metadata differs from the reviewed snapshot');
    }
    for (const [name, text] of Object.entries(outputs)) {
      if (readFileSync(new URL(name, skill), 'utf8') !== text) {
        throw new Error('Generated content differs: ' + name);
      }
    }
    return;
  }
  if (action === '--import') writeFileSync(snapshot, serializeResearch(research));
  for (const [name, text] of Object.entries(outputs)) {
    const output = new URL(name, skill);
    mkdirSync(new URL('.', output), { recursive: true });
    writeFileSync(output, text);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2));
}
