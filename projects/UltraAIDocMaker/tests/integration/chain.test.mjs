// The way of a document from the lines to both files, with the real program and the real packages.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { readDocxContent } from '../../skills/ultra-ai-doc-maker/lib/docx/content.mjs';
import { compareContent } from '../../skills/ultra-ai-doc-maker/lib/docx/parity.mjs';
import { readHwpxContent } from '../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs';
import { buildEdited, linesOf, run, sandbox, verdictsFor } from '../golden/helpers.mjs';

const golden = name => fileURLToPath(new URL(`../golden/${name}`, import.meta.url));
const script = fileURLToPath(new URL('../../skills/ultra-ai-doc-maker/scripts/ultra-ai-doc-maker.mjs', import.meta.url));
const letter = golden('letter-hall-closure/model.ndjson');
const written = golden('edit-letter-waste/model.ndjson');
const edits = golden('edit-letter-waste/edits.ndjson');
const hwpxLines = async file => linesOf((await readHwpxContent(readFileSync(file))).content);
const styled = findings => findings.filter(finding => finding.group === 'style');

test('build, check both files, convert again', async t => {
  const box = sandbox(t);
  const built = await run(box, 'build', letter, '--out', 'out', '--name', '휴관 알림');
  assert.equal(built.code, 0, built.stderr);
  assert.deepEqual([built.result.final, built.result.refused], [true, []]);
  for (const file of [built.result.hwpx, built.result.docx]) {
    const { code, result } = await run(box, 'check', file, '--institution', '가온시', '--type', 'letter');
    assert.equal(code, 0);
    assert.deepEqual(result.untrusted.findings.filter(finding => finding.severity === 'error'), []);
    assert.deepEqual(styled(result.untrusted.findings), []);
  }
  const again = await run(box, 'convert', built.result.hwpx, '--out', 'again.docx');
  assert.deepEqual([again.code, again.result.equal], [0, true]);
  const pair = [await readHwpxContent(readFileSync(built.result.hwpx)), await readDocxContent(readFileSync(again.result.docx))];
  assert.equal(compareContent(...pair).equal, true);
});

test('an existing file is kept, a draft says so in its name', async t => {
  const box = sandbox(t);
  const args = ['build', letter, '--out', 'out', '--name', 'a'];
  const { result } = await run(box, ...args);
  const before = readFileSync(result.hwpx);
  const second = await run(box, ...args);
  assert.deepEqual([second.code, second.result.error.code], [2, 'file-exists']);
  assert.deepEqual(readFileSync(result.hwpx), before);
  assert.equal((await run(box, ...args, '--overwrite')).code, 0);

  const draft = await run(box, 'build', golden('draft-letter-survey/model.ndjson'), '--out', 'out', '--name', 'b');
  assert.deepEqual([draft.code, draft.result.final, draft.result.reasons], [0, false, ['제출 기한', '제출처']]);
  assert.match(draft.result.docx, /b-초안\.docx$/);
  assert.ok((await hwpxLines(draft.result.hwpx)).some(line => line.includes('〔확인 필요: 제출 기한〕')));
});

test('answers of the user fill the open questions, a removed question leaves no mark', async t => {
  const box = sandbox(t);
  const draft = readFileSync(golden('draft-letter-survey/model.ndjson'), 'utf8');
  const answers = ['{"t":"answer","id":"q1","value":"2027. 3. 5.(금)"}', '{"t":"del","id":"q2","target":"question"}', '{"t":"del","id":"b5"}'];
  writeFileSync(join(box.folder, 'model.ndjson'), draft.replace('{"t":"end"}', [...answers, '{"t":"end"}'].join('\n')));
  const { code, result } = await run(box, 'build', 'model.ndjson', '--out', 'out');
  assert.deepEqual([code, result.final, result.questions], [0, true, []]);
  const lines = await hwpxLines(result.hwpx);
  assert.ok(lines.includes('나. 기한: 2027. 3. 5.(금)'), String(lines));
  assert.ok(!lines.some(line => line.includes('확인 필요')));
});

test('an unknown addressee is one question, and its answer completes the letter', async t => {
  const box = sandbox(t);
  const skill = readFileSync(new URL('../../skills/ultra-ai-doc-maker/SKILL.md', import.meta.url), 'utf8');
  const example = /```json\n( *\{"t":"head"[^]*?)```/.exec(skill)[1].trim().split(/\n */);
  const answer = /\{"t":"answer","id":"to".*\}/.exec(skill)[0];
  const lines = more => readFileSync(letter, 'utf8').replace(/\{"t":"head".*\}/, example[0]).replace('{"t":"end"}', [example[1], ...more, '{"t":"end"}'].join('\n'));
  writeFileSync(join(box.folder, 'model.ndjson'), lines([]));
  const draft = await run(box, 'build', 'model.ndjson', '--out', 'a');
  assert.deepEqual([draft.code, draft.result.final, draft.result.questions.map(question => question.id)], [0, false, ['to']]);
  writeFileSync(join(box.folder, 'model.ndjson'), lines([answer]));
  const { result } = await run(box, 'build', 'model.ndjson', '--out', 'b');
  assert.deepEqual([result.final, result.questions], [true, []]);
});

test('a quoted sentence that the user wants 그대로 is protected by the request file, and missed if it is not there', async t => {
  const box = sandbox(t);
  const sentence = '무대 뒤 이야기도 곧 들려드리겠습니다.';
  writeFileSync(join(box.folder, 'request.txt'), `휴관 공문을 써 줘. "${sentence}"는 그대로 넣어 줘.`);
  writeFileSync(join(box.folder, 'model.ndjson'), readFileSync(letter, 'utf8').replace('대체 장소의 사용료는 가온시민회관과 같습니다.', sentence));
  const given = ['--given', 'request.txt'];
  const untouched = places => places.every(place => !place.text.includes(sentence) || place.fixed.includes(sentence));
  assert.ok(untouched((await portionsOf(box, 'model.ndjson', ...given)).flatMap(portion => portion.places)));
  const rules = async file => (await run(box, 'build', file, ...given, '--out', 'out', '--overwrite')).result.findings.map(finding => finding.rule);
  assert.ok(!(await rules('model.ndjson')).includes('dictated-missing'));
  assert.ok((await rules(letter)).includes('dictated-missing'));
});

test('contact items that a letter lacks are asked together, and only the user can say that there is none', async t => {
  const box = sandbox(t);
  const lacking = readFileSync(letter, 'utf8').replace('"fax":"000-0000-0000","email":"office@example.com",', '')
    .replace(',"disclosure":{"level":"public","reasons":[]}', '');
  const file = join(box.folder, 'model.ndjson');
  const answered = answers => writeFileSync(file, lacking.replace('{"t":"end"}',
    [...Object.entries(answers).map(([id, value]) => JSON.stringify({ t: 'answer', id: `contact.${id}`, value })), '{"t":"end"}'].join('\n')));
  answered({});
  const first = await run(box, 'build', 'model.ndjson', '--out', 'a');
  assert.equal(first.result.final, false);
  assert.deepEqual(first.result.questions.map(question => question.id), ['contact.fax', 'contact.email', 'contact.disclosure']);
  answered({ fax: '없음', email: 'office@example.com', disclosure: '부분공개(6)' });
  const second = await run(box, 'build', 'model.ndjson', '--out', 'b');
  assert.deepEqual([second.code, second.result.final, second.result.questions], [0, true, []], second.stderr);
  const lines = await hwpxLines(second.result.hwpx);
  assert.ok(lines.some(line => line.includes('부분공개(6)')) && !lines.some(line => line.includes('없음')), String(lines));
  assert.equal((await run(box, 'prose', 'model.ndjson')).code, 0);
  answered({ fax: '없음', email: '없음', disclosure: '없음' });
  assert.equal((await run(box, 'build', 'model.ndjson', '--out', 'c')).code, 2);
});

test('what only people fill in is refused without a file', async t => {
  const box = sandbox(t);
  for (const line of ['{"t":"foot","seal":"직인"}', '{"t":"head","docNumber":"총무과-1"}', '{"t":"foot","결재":"전결"}', '{"t":"info","시행일":"2027. 1. 1."}']) {
    writeFileSync(join(box.folder, 'model.ndjson'), readFileSync(letter, 'utf8').replace('{"t":"end"}', line + '\n{"t":"end"}'));
    const { code, result } = await run(box, 'build', 'model.ndjson', '--out', 'out');
    assert.deepEqual([code, result.error.code, result.refused[0].reason], [2, 'human-only', 'human-only'], line);
  }
  const form = readFileSync(golden('form-handover/model.ndjson'), 'utf8').replace('{"t":"end"}', '{"t":"value","key":"outgoingSign","value":"김하늘"}\n{"t":"end"}');
  writeFileSync(join(box.folder, 'model.ndjson'), form);
  const { code, result } = await run(box, 'build', 'model.ndjson', '--out', 'out');
  assert.deepEqual([code, result.error.code], [2, 'human-only']);
  assert.ok(!existsSync(join(box.folder, 'out')));
});

test('a fact that the request does not hold is reported', async t => {
  const box = sandbox(t);
  const request = '가온시민회관이 2027. 2. 1.부터 2. 12.까지 전기 설비를 교체하느라 쉽니다. 수전반 1대, 분전반 4대.';
  writeFileSync(join(box.folder, 'request.txt'), request);
  const { result } = await run(box, 'build', letter, '--given', 'request.txt', '--out', 'out');
  const reported = result.findings.filter(finding => finding.rule === 'unsupported-fact').map(finding => finding.text);
  assert.ok(reported.some(text => text.includes('240')), String(reported));
  assert.ok(!reported.some(text => text.includes('4대')), String(reported));
});

/** Lines for the editing pass; the number of places comes from the portions themselves. */
async function portionsOf(box, ...source) {
  const portions = [];
  for (let n = 1; n <= (portions[0]?.portions ?? 1); n += 1) {
    const { code, result, stderr } = await run(box, 'prose', ...source, '--portion', String(n));
    assert.equal(code, 0, stderr);
    portions.push(result);
  }
  return portions;
}
const closing = portions => portions.map(({ portion, places }) => ({ t: 'done', portion, read: places.length }));
const writeLines = (box, name, rows) => writeFileSync(join(box.folder, name), rows.map(row => JSON.stringify(row)).join('\n') + '\n');

/** Four proposals: an empty phrase, a date left out, a noun chain, and the group that a sentence is about. */
async function proposals(box) {
  const portions = await portionsOf(box, written);
  writeLines(box, 'edits.ndjson', [
    { t: 'fix', at: 'b1', rule: 'S02', text: '' },
    { t: 'fix', at: 'b2', rule: 'S06', text: '대형 폐기물 신고 방법이 전화에서 누리집으로 변경됩니다.' },
    { t: 'fix', at: 'b3', rule: 'S05', text: '시민의 신고는 동 주민센터에서 접수합니다.' },
    ...closing(portions),
  ]);
  return portions;
}
const build = (box, out, ...more) => run(box, 'build', written, '--edit', 'edits.ndjson', '--out', out, ...more);
const groupLost = pair => pair.marked.includes('쓰기 어려운') ? 'group' : null;

test('build, prose, build --edit, --confirm: no document before the verdicts, then a drop counts and a keep does not', async t => {
  const box = sandbox(t);
  const before = await run(box, 'build', written, '--out', 'work');
  assert.deepEqual([before.result.wording.state, before.result.wording.reason, before.result.wording.read], ['unchecked', 'chat', 0]);
  const portions = await proposals(box);
  const places = portions.flatMap(portion => portion.places);
  assert.equal(places.length, before.result.wording.places);
  assert.ok(places.some(place => !place.findings.length), 'only places with findings were sent');

  const asked = await build(box, 'out');
  assert.deepEqual([asked.code, asked.result.error.code], [6, 'confirm-needed']);
  assert.ok(!asked.result.hwpx && !existsSync(join(box.folder, 'out')), 'a document was made without confirmation');
  assert.deepEqual(asked.result.rejected.map(({ at }) => at), ['b2']);
  const pairs = asked.result.reviews.flatMap(review => review.pairs);
  assert.equal(pairs.length, 2);
  for (const pair of pairs) {
    assert.deepEqual(Object.keys(pair).sort(), ['added', 'after', 'marked', 'only', 'pair']);
    assert.match(pair.marked, /⟦[^⟦⟧]+⟧/);
  }

  writeFileSync(join(box.folder, 'verdicts.ndjson'), verdictsFor(asked.result.reviews, groupLost));
  const { code, result } = await build(box, 'out', '--confirm', 'verdicts.ndjson');
  assert.equal(code, 0);
  assert.deepEqual(result.edited.map(({ at, rule, after }) => [at, rule, after]), [['b1', 'S02', '']]);
  assert.deepEqual(result.rejected.map(({ at, reason }) => [at, reason]).filter(([at]) => at === 'b3'), [['b3', 'lost']]);
  assert.deepEqual([result.wording.state, result.wording.reason], ['checked', null]);
  assert.ok(!result.findings.some(finding => finding.rule === 'wording-unchecked'));
  const pair = [await readHwpxContent(readFileSync(result.hwpx)), await readDocxContent(readFileSync(result.docx))];
  assert.equal(compareContent(...pair).equal, true);
  const lines = linesOf(pair[0].content);
  assert.ok(lines.some(line => line.includes('쓰기 어려운 시민')) && !lines.some(line => line.includes('획기적인')));
  assert.ok(!lines.some(line => /[⟦⟧]/.test(line)));
});

test('a made-up key asks again; done lines alone end the question with the original texts', async t => {
  const box = sandbox(t);
  await proposals(box);
  const { result: { reviews } } = await build(box, 'out');
  writeFileSync(join(box.folder, 'verdicts.ndjson'), verdictsFor(reviews.map(review => ({ ...review, key: '000000000000' }))));
  const again = await build(box, 'out', '--confirm', 'verdicts.ndjson');
  assert.deepEqual([again.code, again.result.error.code, again.result.reviews], [6, 'confirm-needed', reviews]);
  assert.ok(!existsSync(join(box.folder, 'out')));

  writeLines(box, 'verdicts.ndjson', reviews.map(({ key, portion, pairs }) => ({ t: 'done', portion, pairs: pairs.length, key })));
  const { code, result } = await build(box, 'out', '--confirm', 'verdicts.ndjson');
  assert.deepEqual([code, result.edited], [0, []]);
  assert.notEqual(result.wording.state, 'checked');
  const plain = await run(box, 'build', written, '--out', 'plain');
  assert.deepEqual(await hwpxLines(result.hwpx), await hwpxLines(plain.result.hwpx));
});

test('only done lines: the text stays, and the wording does not count as checked with a wrong number', async t => {
  const box = sandbox(t);
  const portions = await portionsOf(box, letter);
  writeLines(box, 'edits.ndjson', closing(portions));
  const { result } = await run(box, 'build', letter, '--edit', 'edits.ndjson', '--out', 'out');
  assert.deepEqual([result.edited, result.rejected, result.wording.state], [[], [], 'checked']);
  const wrong = closing(portions);
  wrong[0].read += 20; // a miscount by one or two is tolerated
  writeLines(box, 'wrong.ndjson', wrong);
  const second = await run(box, 'build', letter, '--edit', 'wrong.ndjson', '--out', 'wrong');
  assert.notEqual(second.result.wording.state, 'checked');
  assert.deepEqual(await hwpxLines(second.result.hwpx), await hwpxLines(result.hwpx));
});

test('words that the user dictated are not sent, or stand in fixed', async t => {
  const box = sandbox(t);
  const dictated = '가온시민회관을 찾아 주시는 시민 여러분께 미리 알립니다.';
  writeFileSync(join(box.folder, 'model.ndjson'), readFileSync(letter, 'utf8')
    .replace('대체 장소의 사용료는 가온시민회관과 같습니다.', '[[q:words]]')
    .replace('{"t":"end"}', `{"t":"question","id":"words","label":"안내 문구","ask":"어떤 문구를 넣습니까?"}\n${JSON.stringify({ t: 'answer', id: 'words', value: dictated })}\n{"t":"end"}`));
  const places = (await portionsOf(box, 'model.ndjson')).flatMap(portion => portion.places);
  assert.ok(places.every(place => !place.text.includes(dictated) || place.fixed.includes(dictated)));
});

test('the live way gives the same text as build', { timeout: 60_000 }, async t => {
  if (process.env.UADM_TEST_NO_PORT === '1') return t.skip('UADM_TEST_NO_PORT=1: no local port may be opened');
  const box = sandbox(t);
  const server = spawn(process.execPath, [script, 'serve', '--port', '4470', '--json'], { cwd: box.folder, env: box.env, stdio: ['ignore', 'pipe', 'pipe'] });
  const ended = new Promise(resolve => server.once('close', resolve));
  t.after(async () => { server.kill('SIGTERM'); await ended; });
  let errors = '';
  server.stderr.setEncoding('utf8').on('data', chunk => { errors += chunk; });
  const first = await Promise.race([
    new Promise(resolve => createInterface({ input: server.stdout }).once('line', resolve)),
    ended.then(code => ({ code })),
  ]);
  if (first.code === 4) return t.skip('this environment does not allow a local server');
  assert.equal(typeof first, 'string', errors);
  const ready = JSON.parse(first);
  assert.deepEqual([ready.event, ready.engine, ready.notice], ['ready', 'host', null]);
  const port = ['--port', String(ready.port)];

  const pushed = await run(box, 'push', written, '--final', ...port);
  assert.equal(pushed.code, 0, pushed.stderr);
  assert.deepEqual(pushed.result.places.map(place => place.at), ['b1', 'b2', 'b3']);
  assert.deepEqual([pushed.result.final, pushed.result.wording.state], [true, 'unchecked']);
  assert.ok(pushed.result.human.length);
  const doc = ['--doc', pushed.result.id, ...port];
  assert.deepEqual(await portionsOf(box, ...doc), await portionsOf(box, written));
  const asked = await run(box, 'push', edits, '--edit', ...doc);
  assert.deepEqual([asked.code, asked.result.error.code], [6, 'confirm-needed']);
  const early = await run(box, 'fetch', '--out', 'early', ...doc);
  assert.deepEqual([early.code, early.result.error.code, existsSync(join(box.folder, 'early'))], [6, 'confirm-needed', false]);
  writeFileSync(join(box.folder, 'verdicts.ndjson'), verdictsFor(asked.result.reviews));
  const edited = await run(box, 'push', 'verdicts.ndjson', '--confirm', ...doc);
  assert.deepEqual([edited.result.edited.length, edited.result.rejected, styled(edited.result.findings), edited.result.wording.state], [3, [], [], 'checked']);
  const twice = await run(box, 'push', edits, '--edit', ...doc);
  assert.deepEqual([twice.code, twice.result.error.code], [6, 'edit-done']);

  const fetched = await run(box, 'fetch', '--out', 'live', ...doc);
  assert.deepEqual([fetched.code, fetched.result.final, fetched.result.wording.state], [0, true, 'checked']);
  const { last: built } = await buildEdited(box, edits, [written, '--out', 'built']);
  assert.deepEqual(await hwpxLines(fetched.result.hwpx), await hwpxLines(built.result.hwpx));
  const pair = [await readHwpxContent(readFileSync(fetched.result.hwpx)), await readDocxContent(readFileSync(fetched.result.docx))];
  assert.equal(compareContent(...pair).equal, true);

  const draft = await run(box, 'push', golden('draft-letter-survey/model.ndjson'), '--final', ...port);
  writeFileSync(join(box.folder, 'answers.ndjson'), '{"t":"answer","id":"q1","value":"2027. 3. 5.(금)"}\n{"t":"answer","id":"q2","value":"지역경제과"}\n');
  const answered = await run(box, 'push', 'answers.ndjson', '--doc', draft.result.id, '--final', ...port);
  assert.deepEqual([answered.code, answered.result.refused], [0, []]);
  assert.equal((await run(box, 'fetch', '--out', 'answered', '--doc', draft.result.id, ...port)).result.final, true);

  const link = await run(box, 'open', ...port);
  assert.ok(link.result.link.startsWith(ready.url) && link.result.link !== ready.link);
  assert.deepEqual((await run(box, 'stop', ...port)).result, { stopped: true });
  assert.equal(await ended, 0);
});
