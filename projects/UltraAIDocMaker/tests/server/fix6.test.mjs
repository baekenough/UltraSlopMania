import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseModel } from '../../skills/ultra-ai-doc-maker/lib/core/parse.mjs';
import { DocError } from '../../skills/ultra-ai-doc-maker/lib/core/types.mjs';
import { makeDocument } from '../../skills/ultra-ai-doc-maker/lib/make.mjs';
import { readHwpxContent } from '../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs';
import { readDocxContent } from '../../skills/ultra-ai-doc-maker/lib/docx/content.mjs';
import { compareContent } from '../../skills/ultra-ai-doc-maker/lib/docx/parity.mjs';
import { runtimeMessage, runtimeStatus } from '../../skills/ultra-ai-doc-maker/lib/setup/runtime.mjs';
import { main } from '../../skills/ultra-ai-doc-maker/lib/server/cli.mjs';
import { errorInfo, localErrorInfo, writeState } from '../../skills/ultra-ai-doc-maker/lib/server/state.mjs';
import { cli, envFor, host, io, meta, ndjson, para, setup, temp, transport } from './helpers.mjs';
import { pageClient, pageState } from './page.mjs';

const foot = {
  t: 'foot', sender: '가온시장', zip: '00000', address: '가온시 해든로 10',
  phone: '000-0000-0000', fax: '없음', email: 'team@gaon.example', site: 'https://gaon.example',
  disclosure: { level: 'public', reasons: [] },
};
const letter = (to, kind = 'local', footer = foot) => ndjson(
  { t: 'doc', type: 'letter', title: '교통안전 의견 요청', institution: '가온시', kind },
  { t: 'head', to }, para('의견을 보내 주시기 바랍니다.'), footer, meta, { t: 'end' },
);
const line = (value, id = 'contact.dept') => ({ t: 'answer', id, value });
const ask = "받는 기관에서 이 일을 처리할 부서장의 직위를 적으십시오(예: 안전총괄과장). 모르면 업무 이름을 넣어 '교통안전업무담당과장'처럼 적을 수 있습니다.";

test('6.1 derive one department per R032 receiver only for administrative letters', async () => {
  for (const kind of ['central', 'local', 'education', 'military', 'public', 'private', null]) {
    const { model } = parseModel(letter(['해든군수', '가온시장(교육과장)', '해든군수', '총무과장'], kind));
    const result = await makeDocument({ model });
    const active = ['central', 'local', 'education', 'military'].includes(kind);
    const expected = active ? ['contact.dept', 'contact.dept.3'] : [];
    assert.deepEqual(result.questions.map(q => q.id), expected, kind);
    for (const q of result.questions) {
      assert.equal(q.ask, ask);
      assert.match(q.label, /수신자 [13] 해든군수 처리 부서장 직위/);
    }
  }
});

test('6.1 build fills an empty parenthesis, keeps both downloads equal and combines questions', async t => {
  const dir = await temp(t);
  const lines = letter(['해든군수( )']);
  const run = (name, extra = '') => cli(dir, ['build', '-', '--out', name], lines + extra);
  const first = await run('first');
  assert.equal(first.data.final, false);
  assert.equal(first.data.questions[0]?.ask, ask);
  const next = await run('filled', ndjson(line('안전총괄과장')));
  assert.equal(next.code, 0, next.message);
  assert.equal(next.data.final, true, next.data.reasons.join(', '));
  assert.deepEqual(next.data.questions, []);
  assert.ok(!next.data.findings.some(f => f.rule === 'R032'));
  const a = await readHwpxContent(await readFile(next.data.hwpx));
  const b = await readDocxContent(await readFile(next.data.docx));
  assert.ok(compareContent(a, b).equal);
  assert.ok(JSON.stringify(a.content).includes('해든군수(안전총괄과장)'));
  const context = io(dir, letter(['가온시장', '해든군수'], 'local', { t: 'foot', sender: '가온시장' }));
  assert.equal(await main(['build', '-', '--out', 'display'], context), 0);
  assert.equal(context.stderr.text.split(ask).length, 2);
  assert.equal(context.stderr.text.match(/함께 알려 주십시오/g)?.length, 1);
  assert.match(context.stderr.text, /전화·팩스/);
  assert.match(context.stderr.text, /제4조 제2항 제2호/);
});

test('6.1 push and page share stable receiver ids and reject invalid or stale answers without a revision', async t => {
  const server = await setup(t);
  const { dir, env, app, token } = server;
  await writeState({ url: 'http://' + host + '/', port: 4220, instanceId: 'test', pid: process.pid,
    startedAt: 1, token }, env);
  const request = transport(app.handler);
  const push = (lines, id) => cli(dir, ['push', '-', '--final', ...(id ? ['--doc', id] : [])], lines, { request });
  const api = await pageClient(server);
  const lines = letter(['해든군수', '가온시장', '해든군수(보건과장)']);
  const { id, questions } = (await push(lines)).data;
  assert.deepEqual(questions.map(q => q.id), ['contact.dept', 'contact.dept.2']);
  assert.deepEqual((await pageState(api)).checks.questions, questions);
  const original = await api.model(id);
  for (const value of ['없음', ' 없음 ', ' ', '(과장)', '과장)', '과장（팀장）', '과장[대리]', '<직위>',
    '부서\n과장', '\n과장', '과장\r', '과장\u2028대리', '[[q:name]]']) {
    await assert.rejects(api.answer(id, line(value)), { status: 400 });
  }
  const rejected = await push(ndjson(line('과장'), line('없음', 'contact.dept.2')), id);
  assert.equal(rejected.code, 2);
  assert.deepEqual(await api.model(id), original);
  await api.answer(id, line('교통안전업무담당과장'));
  await assert.rejects(api.answer(id, line('다른부서장')), { status: 400 });
  const state = await pageState(api);
  assert.deepEqual(state.checks.questions, questions.slice(1));
  const complete = await push(ndjson(line('안전총괄과장', questions[1].id)), id);
  assert.equal(complete.data.final, true);
  assert.deepEqual(complete.data.questions, []);
  const saved = parseModel((await api.model(id)).lines).model;
  assert.deepEqual(saved.head.to, ['해든군수(교통안전업무담당과장)', '가온시장(안전총괄과장)', '해든군수(보건과장)']);
});

test('6.1 file answers preserve authored ids and target the correct receiver in reverse order', async t => {
  const dir = await temp(t);
  const lines = letter(['해든군수', '가온시장']).replace('의견을', '[[q:contact.dept]] 의견을') +
    ndjson({ t: 'question', id: 'contact.dept', label: '담당', ask: '누구의 의견입니까?' });
  const first = await cli(dir, ['build', '-', '--out', 'first'], lines);
  const [authored, one, two] = first.data.questions;
  assert.equal(authored.label, '담당');
  assert.equal(new Set(first.data.questions.map(q => q.id)).size, 3);
  const answers = ndjson(line('시민'), line('기획과장', two.id), line('교육과장', one.id));
  const built = await cli(dir, ['build', '-', '--out', 'done'], lines + answers);
  assert.equal(built.code, 0, built.message);
  const text = JSON.stringify((await readHwpxContent(await readFile(built.data.hwpx))).content);
  for (const s of ['시민 의견을', '해든군수(교육과장)', '가온시장(기획과장)']) assert.ok(text.includes(s));
});

test('6.2 unsafe state and data directories are named only in the local CLI diagnostic', async t => {
  const dir = await temp(t);
  const env = envFor(dir);
  for (const [folder, args] of [[env.UADM_STATE_DIR, ['serve', '--no-save']], [env.UADM_DATA_DIR, ['serve']]]) {
    await mkdir(folder, { recursive: true });
    await chmod(folder, 0o755);
    const result = await cli(dir, args);
    assert.equal(result.code, 4);
    assert.ok(result.data.error.message.includes(folder));
    assert.match(result.message, /700/);
    assert.match(result.message, /build/);
    assert.deepEqual(await readdir(folder), []);
    await chmod(folder, 0o700);
  }
});

test('6.2 setup identifies the private parent folder when its permissions are 755', async t => {
  const dir = await temp(t);
  const env = envFor(dir);
  delete env.UADM_RUNTIME_DIR;
  await mkdir(env.UADM_DATA_DIR);
  await chmod(env.UADM_DATA_DIR, 0o755);
  const result = await cli(dir, ['setup'], '', { env });
  assert.equal(result.code, 4);
  assert.ok(result.message.includes(env.UADM_DATA_DIR));
  assert.match(result.message, /700/);
  assert.deepEqual(await readdir(env.UADM_DATA_DIR), []);
  const error = new DocError('denied', 'untrusted');
  const override = { ...env, UADM_RUNTIME_DIR: join(env.UADM_DATA_DIR, 'runtime') };
  const local = await localErrorInfo(error, 'setup', override);
  assert.ok(local.message.includes(env.UADM_DATA_DIR));
  assert.doesNotMatch(local.message, /untrusted/);
  assert.ok(!errorInfo(error).message.includes(env.UADM_DATA_DIR));
});

async function installation(t, broken) {
  const dir = await temp(t);
  const env = { ...envFor(dir), UADM_RUNTIME_DIR: join(dir, 'runtime') };
  if (broken) {
    await mkdir(env.UADM_RUNTIME_DIR);
    await writeFile(join(env.UADM_RUNTIME_DIR, 'package-lock.json'), '{}');
  }
  return { dir, env, status: runtimeStatus(env) };
}

test('6.4 doctor distinguishes a new install from repair and lists at most five missing names', async t => {
  for (const broken of [false, true]) {
    const { dir, env, status } = await installation(t, broken);
    const result = await cli(dir, ['doctor'], '', { env });
    assert.equal(result.code, 3);
    const runtime = result.data.checks.find(item => item.name === 'runtime');
    assert.equal(runtime.code, 'not-set-up');
    assert.equal(runtime.message, runtimeMessage(status.missing, status.dir, { paths: false }));
    assert.ok(!JSON.stringify(result.data).includes(dir));
    assert.match(runtime.message, /node scripts\/ultra-ai-doc-maker\.mjs setup --yes$/);
    assert.equal(runtime.message.match(/setup --yes/g)?.length, 1);
    if (broken) {
      const missing = runtime.message.split('\n').find(s => s.startsWith('확인할 패키지'));
      assert.equal(missing, '확인할 패키지 ' + status.missing.slice(0, 5).join(', ') + ' 외 ' + (status.missing.length - 5) + '개');
    } else assert.doesNotMatch(runtime.message, /복구|확인할 패키지/);
  }
});

test('6.5 setup prints the prompt once and retains full JSON only on request', async t => {
  for (const broken of [false, true]) {
    const { dir, env, status } = await installation(t, broken);
    const context = Object.assign(io(dir), { env });
    assert.equal(await main(['setup'], context), 3);
    assert.equal(context.stdout.text.length, 0);
    assert.equal(context.stderr.text, runtimeMessage(status.missing, status.dir) + '\n');
    const json = await cli(dir, ['setup'], '', { env });
    assert.equal(json.code, 3);
    assert.equal(json.data.status, 'consent-needed');
    assert.ok(json.data.missing.length > 5);
    assert.deepEqual(json.data.missing, status.missing);
    assert.equal(json.message, context.stderr.text);
  }
});
