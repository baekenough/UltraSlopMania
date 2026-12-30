import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readHwpxContent } from '../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs';
import { readDocxContent } from '../../skills/ultra-ai-doc-maker/lib/docx/content.mjs';
import { compareContent } from '../../skills/ultra-ai-doc-maker/lib/docx/parity.mjs';
import { writeState } from '../../skills/ultra-ai-doc-maker/lib/server/state.mjs';
import { body, cli, fixed, header, host, meta, ndjson, para, setup, temp, transport, until } from './helpers.mjs';
import { pageClient, pageState } from './page.mjs';
import { verdicts, writer } from './stubs/engine.mjs';

const given = [
  '가온시 독서 행사 결과를 작성하십시오. 다음 네 문장을 그대로 넣으십시오.',
  '"어린이 독서 행사를 성공적으로 마쳤습니다."',
  '"방문자는 모두 45명입니다."',
  '"참가자들은 그림책을 읽었습니다."',
  '"다음 행사는 강당에서 엽니다."',
].join(' ');
const sentences = Array.from(given.matchAll(/"([^"]+)"/gu), match => match[1]);
const instruction = given.slice(0, given.indexOf('"')).trim();
const targets = sentences.map((_, i) => 'locked' + i);
const answer = { t: 'answer', id: 'unit', value: '문화과' };

function document({ missing = false, question = false } = {}) {
  const blocks = sentences.map((text, i) => para(text, targets[i]));
  if (missing) blocks.pop();
  if (question && missing) {
    blocks.push(para('[[q:sentence]]', 'where'),
      { t: 'question', id: 'sentence', label: '빠진 문장', ask: '어느 문장을 넣습니까?' });
  } else if (question) {
    blocks.push(para('[[q:unit]]에서 받습니다.', 'where'),
      { t: 'question', id: 'unit', label: '부서', ask: '어느 부서입니까?' });
  }
  return ndjson(header, ...blocks, para(body, 'ordinary'), meta, { t: 'end' });
}

// Include proposals even for positions that a compliant editor never receives.
function proposals(remove, read) {
  const changes = sentences.map((text, i) => ({
    t: 'fix', rule: 'S01', at: targets[i], text: remove ? '' : text.slice(text.indexOf(' ') + 1),
  }));
  return ndjson(...changes, { t: 'fix', rule: 'S01', at: 'ordinary', text: fixed },
    { t: 'done', portion: 1, read });
}

function assertProtected(part) {
  assert.equal(sentences.length, 4);
  assert.ok(part.places.some(p => p.at === 'ordinary'));
  assert.ok(!part.places.some(p => targets.includes(p.at)));
  assert.ok(!JSON.stringify(part).includes(instruction));
}

function assertChanges(data) {
  assert.deepEqual(data.rejected.map(f => f.at), targets);
  assert.deepEqual(data.edited.map(f => f.at), ['ordinary']);
}

function assertFindings(data, missing = false) {
  assert.equal(data.findings.filter(f => f.rule === 'dictated-missing').length, Number(missing));
  assert.ok(!data.findings.some(f => f.group === 'style' && targets.includes(f.where.block)));
  assert.ok(!JSON.stringify(data).includes(instruction));
}

async function assertFiles(hwpx, docx) {
  const a = await readHwpxContent(hwpx);
  const b = await readDocxContent(docx);
  assert.ok(compareContent(a, b).equal);
  for (const file of [a, b]) {
    const text = JSON.stringify(file.content);
    for (const [i, sentence] of sentences.entries()) assert.ok(text.includes(sentence), targets[i]);
    assert.ok(text.includes(fixed));
    assert.ok(!text.includes(instruction));
  }
}

async function assertSaved({ hwpx, docx }) {
  await assertFiles(await readFile(hwpx), await readFile(docx));
}

for (const remove of [false, true]) {
  const operation = remove ? 'deletion' : 'rewriting';
  test('A21 page keeps four dictated sentences against ' + operation + ' and after an answer', async t => {
    const parts = [];
    const groups = [];
    const engine = writer(document({ question: true }), (part, send) => {
      parts.push(part);
      send(proposals(remove, part.places.length));
    }, null, (group, send) => {
      groups.push(group);
      send(verdicts([group]));
    });
    const server = await setup(t, { engine });
    const api = await pageClient(server);
    const stream = await server.get('/api/events');
    const { id } = await api.submit({ request: given, type: 'report', institution: '가온시' });
    await until(() => ['doc.done', 'doc.error'].includes(stream.events().at(-1)?.type));
    const first = await pageState(api);
    assert.equal(first.status, 'done');
    assertProtected(parts[0]);
    // The session discards unsolicited positions before the hard gate.
    assert.deepEqual(first.edits.rejected, []);
    assert.deepEqual(first.edits.edited.map(f => f.at), ['ordinary']);
    assert.deepEqual(groups.flatMap(group => group.pairs.map(p => p.after)), [fixed]);
    async function checkDownloads(state) {
      assertFindings(state.checks);
      async function file(ext) {
        const { blob } = await api.download(id, ext, state.rev, false);
        return new Uint8Array(await blob.arrayBuffer());
      }
      await assertFiles(await file('hwpx'), await file('docx'));
    }
    await checkDownloads(first);
    await api.answer(id, answer);
    const next = await pageState(api);
    assert.equal(next.rev, first.rev + 1);
    await checkDownloads(next);
    assertProtected((await server.get('/api/docs/' + id + '/prose')).data());
    assert.ok(!stream.text().includes(instruction));
  });
}

test('A21 the page reports one missing sentence, then clears the finding after an answer supplies it', async t => {
  const input = document({ missing: true, question: true });
  const engine = writer(input, (part, send) => send(proposals(true, part.places.length)));
  const server = await setup(t, { engine });
  const api = await pageClient(server);
  const stream = await server.get('/api/events');
  const { id } = await api.submit({ request: given, type: 'report', institution: '가온시' });
  await until(() => ['doc.done', 'doc.error'].includes(stream.events().at(-1)?.type));
  const state = await pageState(api);
  assertFindings(state.checks, true);
  assert.ok(!stream.text().includes(sentences[3]));
  await api.answer(id, { t: 'answer', id: 'sentence', value: sentences[3] });
  const next = await pageState(api);
  assertFindings(next.checks);
  assert.equal(next.blocks.get('where'), sentences[3]);
});

test('A21 local prose, build --edit and --confirm retain dictated text in both files', async t => {
  const dir = await temp(t);
  await writeFile(join(dir, 'request'), given);
  const options = ['--given', 'request'];
  const input = document();
  const part = await cli(dir, ['prose', '-', ...options], input);
  assert.equal(part.code, 0);
  assertProtected(part.data);
  await writeFile(join(dir, 'edits'), proposals(true, part.data.places.length));
  const args = ['build', '-', ...options, '--out', 'out', '--edit', 'edits'];
  const pending = await cli(dir, args, input);
  assert.equal(pending.code, 6);
  assert.match(pending.message, /--given/);
  assert.deepEqual(pending.data.rejected.map(f => f.at), targets);
  await writeFile(join(dir, 'confirm'), verdicts(pending.data.reviews));
  const result = await cli(dir, [...args, '--confirm', 'confirm'], input);
  assert.equal(result.code, 0);
  assertChanges(result.data);
  assertFindings(result.data);
  await assertSaved(result.data);
});

test('A21 push keeps the first request through an answer, prose, edit, confirm and fetch', async t => {
  const server = await setup(t);
  const { dir, token, env, app } = server;
  await writeState({ url: 'http://' + host + '/', port: 4220, instanceId: 'test', pid: process.pid,
    startedAt: 1, token }, env);
  const request = transport(app.handler);
  const run = (args, input) => cli(dir, args, input, { request });
  await writeFile(join(dir, 'request'), given);
  const start = await run(['push', '-', '--given', 'request', '--final'], document({ question: true }));
  assert.equal(start.code, 0);
  assertFindings(start.data);
  const { id } = start.data;
  const push = (flag, lines) => run(['push', '--doc', id, flag, '-'], lines);
  const answered = await push('--final', ndjson(answer));
  assertFindings(answered.data);
  const part = (await run(['prose', '--doc', id])).data;
  assertProtected(part);
  assert.ok(part.places.find(p => p.at === 'where').fixed.includes(answer.value));
  assert.equal((await run(['prose', '--doc', id, '--given', 'request'])).code, 2);
  const pending = await push('--edit', proposals(false, part.places.length));
  assert.equal(pending.code, 6);
  const result = await push('--confirm', verdicts(pending.data.reviews));
  assert.equal(result.code, 0);
  assertChanges(result.data);
  assertFindings(result.data);
  const fetched = await run(['fetch', '--doc', id, '--out', 'out']);
  assert.equal(fetched.code, 0);
  await assertSaved(fetched.data);
  const missing = await push('--final', ndjson({ t: 'del', id: targets[3] }));
  assertFindings(missing.data, true);
  const fresh = await run(['push', '-', '--final'], document({ missing: true }));
  assert.ok(!fresh.data.findings.some(f => f.rule === 'dictated-missing'));
  const free = await run(['prose', '--doc', fresh.data.id]);
  assert.ok(free.data.places.some(p => p.at === targets[0]));
});

test('A21 build flags one missing sentence only with --given and never fills the gap', async t => {
  const dir = await temp(t);
  await writeFile(join(dir, 'request'), given);
  const input = document({ missing: true });
  const args = ['build', '-', '--out', 'out', '--overwrite'];
  const result = await cli(dir, [...args, '--given', 'request'], input);
  assert.equal(result.code, 0);
  assertFindings(result.data, true);
  assert.ok(!JSON.stringify(result.data.findings).includes(sentences[3]));
  const a = await readHwpxContent(await readFile(result.data.hwpx));
  const b = await readDocxContent(await readFile(result.data.docx));
  assert.ok(compareContent(a, b).equal);
  for (const reading of [a, b]) assert.ok(!JSON.stringify(reading.content).includes(sentences[3]));
  const free = await cli(dir, args, input);
  assert.ok(!free.data.findings.some(f => f.rule === 'dictated-missing'));
  const part = await cli(dir, ['prose', '-'], input);
  assert.deepEqual(part.data.places.filter(p => targets.includes(p.at)).map(p => p.at), targets.slice(0, 3));
});
