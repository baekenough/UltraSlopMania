// A18: the skill folder as a package. Its texts are checked against the program, not against another description of it.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, relative, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseModel } from '../../skills/ultra-ai-doc-maker/lib/core/parse.mjs';
import { validateModel } from '../../skills/ultra-ai-doc-maker/lib/core/model.mjs';
import { readCatalogue } from '../../skills/ultra-ai-doc-maker/lib/forms/catalog.mjs';
import { main } from '../../skills/ultra-ai-doc-maker/lib/server/cli.mjs';
import { run, sandbox } from '../golden/helpers.mjs';

const project = fileURLToPath(new URL('../../', import.meta.url));
const skill = join(project, 'skills/ultra-ai-doc-maker');
const textFile = /\.(?:mjs|cjs|js|css|html|md|json|ndjson|yaml|svg|dtd|ent|mod|txt)$/;

function filesIn(folder) {
  return readdirSync(folder, { withFileTypes: true }).flatMap(entry => {
    if (['.DS_Store', 'node_modules'].includes(entry.name)) return [];
    const path = join(folder, entry.name);
    return entry.isDirectory() ? filesIn(path) : [path];
  });
}
const everything = filesIn(project);
const shipped = filesIn(skill);
const text = file => readFileSync(file, 'utf8');
const name = file => relative(project, file);
const pages = ['SKILL.md', 'references/model.md', 'references/forms.md', 'references/live.md', 'references/commands.md',
  'references/style.md', 'references/rules.md'].map(file => join(skill, file));

test('the skill folder stays within our own limits', () => {
  assert.ok(shipped.length < 200, `${shipped.length} files`);
  const bytes = shipped.reduce((sum, file) => sum + statSync(file).size, 0);
  assert.ok(bytes < 25 * 1024 * 1024, `${bytes} bytes`);
  assert.ok(text(pages[0]).split('\n').length < 300);
});

test('frontmatter: allowed keys, name of the folder, a description within the limits', () => {
  const [, header] = /^---\n([\s\S]*?)\n---\n/.exec(text(pages[0]));
  const keys = [...header.matchAll(/^([a-z-]+):/gm)].map(match => match[1]);
  assert.deepEqual(keys, ['name', 'description', 'license', 'compatibility', 'metadata']);
  assert.match(header, /^name: ultra-ai-doc-maker$/m);
  assert.match(header, /^license: MIT$/m);
  const description = /^description: >-\n((?: {2}.*\n)+)/m.exec(header)[1].trim().replace(/\s*\n\s*/g, ' ');
  assert.ok(description.length <= 1024, `${description.length} characters`);
  assert.doesNotMatch(header, /[<]/);
  for (const word of ['공문', '시행문', '기안문', '보고서', '계획서', '공고문', '회의록', '보도자료', '별지 서식', 'hwpx', 'official']) {
    assert.ok(description.includes(word), word);
  }
});

test('links in the texts lead to files of the skill', () => {
  for (const file of pages) {
    for (const [, target] of text(file).matchAll(/\]\((?!https?:)([^)#]+)(?:#[^)]*)?\)/g)) {
      const path = resolve(dirname(file), target);
      assert.ok(path.startsWith(skill) && existsSync(path), `${name(file)}: ${target}`);
    }
  }
});

test('the skill text says what the contract requires', () => {
  const body = text(pages[0]);
  const at = ['상용 AI에는 공개할 수 있는 자료만', '## 2. Institution, type and form', '## 3. Write', '## 4. Build the draft and ask',
    '## 5. Read the whole text once, required', '## 6. Look at the removed words, required', '## 7. Hand over'].map(part => body.indexOf(part));
  assert.ok(at.every((position, i) => position > (at[i - 1] ?? 0)), String(at));
  assert.ok(body.includes('Style rules: a selection from humanizer-ko (https://github.com/choconyam/humanizer-ko, MIT, items K1 to K10), in our own words'));
  assert.match(body, /Full stops stay in official documents/);
  assert.match(body, /`untrusted`/);
  assert.match(body, /Never say that a document is legally valid/);
});

test('the lines of the editing pass are those of the contract, and the rules have their real names', () => {
  const [, section] = /(## 5\.[^]*?)\n## 7\./.exec(text(pages[0]));
  const lines = section.match(/^ *\{"t":.*\}$/gm).map(line => line.trim());
  const contract = text(join(project, 'docs/CONTRACT.md')).split('\n');
  assert.equal(lines.length, 6);
  for (const line of lines) assert.ok(contract.includes(line), line);
  const { rules } = JSON.parse(text(join(skill, 'data/style.json')));
  for (const { id, title } of rules) assert.ok(section.includes(`${id} ${title}`), `${id} ${title}`);
  assert.match(section, /also those without `findings`/);
  assert.doesNotMatch(section, /nothing to edit/);
  assert.match(section, /No document has been made yet/);
  assert.match(section, /not the finished text/);
});

test('nothing points to another project; a comment or a list of sources may name the origin of copied code', () => {
  for (const file of everything.filter(path => textFile.test(path) && !name(path).startsWith('docs/'))) {
    for (const line of text(file).split('\n')) {
      if (!/ultra-?ai-?slide/i.test(line) || file === fileURLToPath(import.meta.url) || file.endsWith('/SOURCES.md')) continue;
      assert.match(line, /^\s*(?:\/\/|\/?\*) .*\b(?:adapted|copied)\b.*\bUltraAISlide\b/i, `${name(file)}: ${line}`);
    }
    if (!/\.(?:mjs|js)$/.test(file)) continue;
    const limit = file.startsWith(skill) ? skill : project;
    for (const [, target] of text(file).matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*|\bnew URL\(\s*)['"`](\.{1,2}\/[^'"`\n]*)['"`]/g)) {
      assert.ok(resolve(dirname(file), target).startsWith(limit.replace(/\/$/, '')), `${name(file)}: ${target}`);
    }
  }
});

test('examples hold no real telephone number, address or registration number', () => {
  const own = everything.filter(path => textFile.test(path) &&
    (pages.includes(path) || /^(?:tests\/(?:golden|quality)|install\.mjs)/.test(name(path))));
  for (const file of own) {
    for (const [found] of text(file).matchAll(/(?<![\d.])0\d{1,2}-\d{3,4}-\d{4}(?!\d)|(?<!\d)\d{6}-[1-8]\d{6}(?!\d)|[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g)) {
      assert.match(found, /^000-0000-0000$|@example\.(?:com|org)$/, `${name(file)}: ${found}`);
    }
  }
});

test('every shipped form has its source, map, notice and the bytes of the catalogue', async () => {
  const entries = new Map((await readCatalogue()).map(entry => [entry.id, entry]));
  const notices = shipped.filter(path => name(path).includes('data/files/notices/')).map(text).join('\n');
  const forms = shipped.filter(path => /data\/files\/F\d{4}\.hwpx?$/.test(path));
  const maps = shipped.map(path => /data\/maps\/(F\d{4})\.json$/.exec(path)?.[1]).filter(Boolean);
  assert.deepEqual(forms.map(path => /F\d{4}/.exec(path)[0]).sort(), maps.sort());
  assert.ok(forms.length >= 25, `${forms.length} forms`);
  for (const file of forms) {
    const id = /F\d{4}/.exec(file)[0];
    const entry = entries.get(id);
    assert.equal(entry.status, 'mapped', id);
    assert.equal(entry.licence.ship, true, id);
    assert.equal('.' + entry.format, extname(file), id);
    assert.equal(createHash('sha256').update(readFileSync(file)).digest('hex'), entry.sha256, id);
    const row = notices.split('\n').find(line => line.includes(id));
    assert.ok(row?.includes(entry.url), `${id} has no notice with its source`);
  }
});

test('the examples of model.md are the golden documents and valid lines', () => {
  const blocks = [...text(pages[1]).matchAll(/```(ndjson|json)\n([\s\S]*?)```/g)].map(([, kind, lines]) => ({ kind, lines }));
  const complete = blocks.filter(block => block.kind === 'ndjson').map(block => block.lines);
  assert.deepEqual(complete, ['letter-hall-closure', 'report-library-hours', 'form-handover']
    .map(folder => text(join(project, 'tests/golden', folder, 'model.ndjson'))));
  for (const lines of complete) {
    const { model, refused } = parseModel(lines);
    assert.deepEqual([refused, validateModel(model)], [[], []]);
  }
  const [question, answer] = blocks.filter(block => block.kind === 'json').map(block => block.lines);
  const { model, refused } = parseModel('{"t":"doc","type":"letter","title":"확인","institution":"가온시","kind":"local"}\n' + question + answer);
  assert.deepEqual([refused, validateModel(model)], [[], []]);
  assert.deepEqual([model.questions, model.body[0].text], [[], '기한: 2027. 3. 5.(금)']);
});

/** Commands from the code blocks and the inline code of a page, with the placeholders still in them. */
function commandsOf(page) {
  const found = [];
  for (const [, line] of text(page).matchAll(/(?:ultra-ai-doc-maker\.mjs"|\buadm) ((?:setup|doctor|build|prose|check|convert|forms|exchange|serve|push|fetch|open|stop|launch-config)\b[^`\n]*)/g)) found.push(line);
  for (const [, line] of text(page).matchAll(/`((?:setup|doctor|check|convert|exchange|open|stop|push|serve|launch-config) [^`\n]*)`/g)) found.push(line);
  return found;
}

test('the table of commands names exactly the options of the program', async () => {
  const table = text(join(skill, 'references/commands.md'));
  const listed = new Map();
  for (const [, left, right] of table.matchAll(/^\| (`[a-z][^|]*) \|([^|]*)\|$/gm)) {
    for (const [, command] of left.matchAll(/`([a-z]+(?:-[a-z]+)?(?: [a-z]+)?)[^`]*`/g)) {
      listed.set(command, [...right.matchAll(/--[a-z-]+/g)].map(String).sort());
    }
  }
  let help = '';
  await main(['help'], { stdin: process.stdin, stdout: { write(chunk) { help += chunk; } }, stderr: process.stderr, env: process.env, cwd: project });
  const real = new Map([...help.matchAll(/^([a-z][a-z-]*(?: [a-z]+)?)\b([^\n]*)\n {2}\S/gm)]
    .map(([, command, rest]) => [command, [...rest.matchAll(/--[a-z-]+/g)].map(String).sort()]));
  assert.ok(real.size >= 17, `${real.size} commands in the help`);
  assert.deepEqual(Object.fromEntries([...listed].sort()), Object.fromEntries([...real].sort()));
});

test('every command in the texts is accepted by the program', async t => {
  const box = sandbox(t);
  box.env.UADM_RUNTIME_DIR = join(box.folder, 'none');
  writeFileSync(join(box.folder, 'file.hwpx'), 'x');
  const commands = pages.slice(0, 4).flatMap(commandsOf);
  assert.ok(commands.length >= 20, `${commands.length} commands`);
  for (const command of commands) {
    if (command.startsWith('doctor') && process.env.UADM_TEST_NO_PORT === '1') continue; // it tries a port
    if (/ --yes\b|^serve/.test(command)) continue; // setup would install; serve runs in chain.test.mjs
    const filled = command.replace(/--port <port>/g, '--port 1').replace(/--doc <id>/g, '--doc 0123456789abcdef')
      .replace(/<[^>]*\.(hwpx|docx|json)>/g, (_, end) => 'file.' + end)
      .replace('"file.docx" --institution', '"file.hwpx" --institution').replace(/<[^>]*>/g, 'file').replace(/--out "file"/g, '--out "file.docx"');
    const args = [...filled.matchAll(/"([^"]*)"|(\S+)/g)].map(match => match[1] ?? match[2]).filter(arg => arg !== '--json');
    if (args[0] === 'launch-config') args.push('--port', '4220');
    const { result } = await run(box, ...args);
    assert.notEqual(result?.error?.code, 'usage', command);
  }
});
