import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { main } from '../../skills/ultra-ai-doc-maker/lib/server/cli.mjs';
import { openRhwp } from '../../skills/ultra-ai-doc-maker/lib/adapters/rhwp.mjs';
import { loadDependency, runtimeStatus } from '../../skills/ultra-ai-doc-maker/lib/setup/runtime.mjs';

const root = fileURLToPath(new URL('./', import.meta.url));

/** Every golden document: a folder with model.ndjson, expected.json and, for the editing pass, edits.ndjson. */
export function goldenDocuments() {
  return readdirSync(root, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name).sort()
    .map(name => {
      const folder = join(root, name);
      const files = readdirSync(folder);
      return {
        name, model: join(folder, 'model.ndjson'),
        edits: files.includes('edits.ndjson') ? join(folder, 'edits.ndjson') : null,
        expected: JSON.parse(readFileSync(join(folder, 'expected.json'), 'utf8')),
      };
    });
}

/** Temporary folder with an empty home. Nothing of the real data folder is read. */
export function sandbox(t) {
  const folder = mkdtempSync(join(tmpdir(), 'uadm-golden-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const { PATH, UADM_RUNTIME_DIR } = process.env;
  return { folder, env: { PATH, HOME: folder, TMPDIR: folder, UADM_RUNTIME_DIR,
    UADM_DATA_DIR: join(folder, 'data'), UADM_STATE_DIR: join(folder, 'state') } };
}

/** Runs a command in this process, exactly as scripts/ultra-ai-doc-maker.mjs does. */
export async function run({ folder, env }, ...args) {
  const text = { stdout: '', stderr: '' };
  const sink = name => ({ write(chunk) { text[name] += chunk; } });
  const code = await main([...args, '--json'], {
    stdin: process.stdin, stdout: sink('stdout'), stderr: sink('stderr'), env, cwd: folder,
  });
  return { code, stderr: text.stderr, result: text.stdout ? JSON.parse(text.stdout) : null };
}

/** Verdict lines for the pairs of `confirm-needed`. `judge` gives the kind of loss, or null for a pair that loses nothing. */
export function verdictsFor(reviews, judge = () => null) {
  return reviews.flatMap(({ key, portion, pairs }) => [
    ...pairs.map(pair => {
      const lost = judge(pair);
      return { t: 'verdict', pair: pair.pair, say: lost ? 'keep' : 'drop', lost, why: lost ? '내용이 빠집니다.' : '꾸미는 말입니다.' };
    }),
    { t: 'done', portion, pairs: pairs.length, key },
  ]).map(line => JSON.stringify(line)).join('\n') + '\n';
}

/** `build --edit` and, if there are pairs to look at, the same command once more with the verdicts. */
export async function buildEdited(box, edits, args, judge) {
  const first = await run(box, 'build', ...args, '--edit', edits);
  if (first.result?.error?.code !== 'confirm-needed') return { first, last: first };
  const file = join(box.folder, 'verdicts.ndjson');
  writeFileSync(file, verdictsFor(first.result.reviews, judge));
  return { first, last: await run(box, 'build', ...args, '--edit', edits, '--confirm', file) };
}

/** All text of a document in reading order. The space after an item symbol may be a tab in the file. */
export function linesOf(content) {
  const lines = [];
  function visit(blocks) {
    for (const block of blocks) {
      if (block.kind === 'table') for (const cell of block.cells) visit(cell.content);
      else if (block.text?.trim()) lines.push(block.text.replaceAll('\t', ' '));
    }
  }
  visit(content);
  return lines;
}

let renderer;

/** Number of pages, counted by the same renderer as the preview of the page. */
export async function pagesOf(bytes) {
  // The renderer asks the browser for text widths. Full width for Hangul and half for the rest is enough to count pages.
  globalThis.measureTextWidth ??= (font, text) => {
    const size = Number.parseFloat(/([\d.]+)px/.exec(font)?.[1] ?? '10');
    return Array.from(text).reduce((sum, char) => sum + (char.codePointAt(0) > 0x10ff ? size : size / 2), 0);
  };
  if (!renderer) {
    const { dir } = runtimeStatus(process.env);
    const module = await loadDependency('@rhwp/core', dir);
    renderer = await openRhwp({ module, wasm: readFileSync(join(dir, 'node_modules/@rhwp/core/rhwp_bg.wasm')) });
  }
  const document = renderer.open(bytes);
  try {
    return document.pages;
  } finally {
    document.close();
  }
}
