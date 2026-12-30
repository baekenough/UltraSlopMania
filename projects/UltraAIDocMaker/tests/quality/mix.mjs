#!/usr/bin/env node
// Material for the blind reading (A22): texts made with the skill and texts written by people, in random order.
//
//   node tests/quality/mix.mjs <list.json> <new folder>
//
// list.json: [{"file":"a.hwpx","request":"a.txt","type":"letter","way":"claude|codex|chat|people","replace":{}}, ...],
// paths relative to the list. At least 8 documents of the skill and 4 of the way "people".
// "people": official texts that people wrote and an institution published, as .hwpx, .docx or .txt. They do not belong into
// this repository: keep them, the list and the result in a folder outside. "replace" exchanges names before the reading,
// for example {"행정안전부":"가온시"}, because the made-up institutions of the other texts would give the origin away.
// The result: documents/01.txt ... and reading-form.md for the reader, and key.json for the coordinator only.
// Give the reader the folder `reader` and nothing else. The packages come from UADM_RUNTIME_DIR or from `setup`.
import { randomInt } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readDocxContent } from '../../skills/ultra-ai-doc-maker/lib/docx/content.mjs';
import { readHwpxContent } from '../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const WAYS = ['claude', 'codex', 'chat'];
const LEAST = { documents: 8, types: 4, people: 4 };

class MixError extends Error {}

/** One line per paragraph and per table row, as a reader sees it. */
function plainText(content) {
  const cell = blocks => plainText(blocks).replace(/\n/g, ' ').trim();
  const lines = content.map(block => {
    if (block.kind !== 'table') return (block.text ?? '').replaceAll('\t', ' ');
    const rows = new Map();
    for (const { r, content: blocks } of block.cells) rows.set(r, [...(rows.get(r) ?? []), cell(blocks)]);
    return [...rows.values()].map(row => row.filter(Boolean).join(' | ')).filter(Boolean).join('\n');
  });
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

async function textOf(file) {
  const bytes = readFileSync(file);
  const read = { '.hwpx': readHwpxContent, '.docx': readDocxContent }[extname(file).toLowerCase()];
  if (read) return plainText((await read(bytes)).content);
  if (extname(file).toLowerCase() === '.txt') return bytes.toString('utf8').replace(/\r\n?/g, '\n').trim();
  throw new MixError(`${file}: only .hwpx, .docx and .txt`);
}

function renamed(text, replace = {}) {
  return Object.entries(replace).reduce((result, [from, to]) => result.replaceAll(from, to), text);
}

function shuffle(items) {
  for (let i = items.length - 1; i > 0; i -= 1) {
    const other = randomInt(i + 1);
    [items[i], items[other]] = [items[other], items[i]];
  }
  return items;
}

/** @param {string} list @param {string} out a folder that does not exist yet @returns {Promise<number>} */
export async function mix(list, out) {
  const base = dirname(resolve(list));
  const entries = JSON.parse(readFileSync(list, 'utf8'));
  if (!Array.isArray(entries)) throw new MixError('the list must be an array');
  for (const { type, way } of entries) {
    if (![...WAYS, 'people'].includes(way) || typeof type !== 'string') {
      throw new MixError(`every document needs "type" and "way": ${WAYS.join(', ')} or people`);
    }
  }
  const made = entries.filter(entry => entry.way !== 'people');
  if (made.length < LEAST.documents) throw new MixError(`at least ${LEAST.documents} documents made with the skill are needed`);
  if (entries.length - made.length < LEAST.people) throw new MixError(`at least ${LEAST.people} texts written by people are needed`);
  const missing = WAYS.filter(way => !made.some(entry => entry.way === way));
  if (missing.length) throw new MixError(`no document of the way: ${missing.join(', ')}`);
  if (new Set(made.map(entry => entry.type)).size < LEAST.types) throw new MixError(`at least ${LEAST.types} types are needed`);

  const all = shuffle(await Promise.all(entries.map(async ({ file, request, way, replace }) => ({
    origin: file, way, request: renamed(readFileSync(resolve(base, request), 'utf8'), replace),
    text: renamed(await textOf(resolve(base, file)), replace),
  }))));
  const reader = join(out, 'reader');
  mkdirSync(out); // an existing folder may hold an older key
  mkdirSync(join(reader, 'documents'), { recursive: true });
  const width = String(all.length).length;
  const numbers = all.map((_, i) => String(i + 1).padStart(Math.max(2, width), '0'));
  all.forEach(({ request, text }, i) => {
    writeFileSync(join(reader, 'documents', `${numbers[i]}.txt`), `[요청]\n${request.trim()}\n\n[본문]\n${text}\n`);
  });
  const form = readFileSync(join(here, 'reading-form.md'), 'utf8').trimEnd();
  writeFileSync(join(reader, 'reading-form.md'), `${form}\n${numbers.map(number => `| ${number} |  |  |  |`).join('\n')}\n`);
  const key = all.map(({ origin, way }, i) => ({ number: numbers[i], origin, way }));
  writeFileSync(join(out, 'key.json'), JSON.stringify(key, null, 2) + '\n', { mode: 0o600 });
  return all.length;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [list, out, ...rest] = process.argv.slice(2);
  try {
    if (!list || !out || rest.length) throw new MixError('usage: node tests/quality/mix.mjs <list.json> <new folder>');
    console.log(`${await mix(list, resolve(out))} documents in ${join(resolve(out), 'reader')}`);
  } catch (error) {
    console.error(error instanceof MixError ? error.message : `${error.code ?? error.name}: ${error.message}`);
    process.exitCode = 1;
  }
}
