import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { main } from '../../skills/ultra-ai-doc-maker/lib/server/cli.mjs';
import { makeDocument, checkFormInstitution } from '../../skills/ultra-ai-doc-maker/lib/make.mjs';
import { parseModel } from '../../skills/ultra-ai-doc-maker/lib/core/parse.mjs';
import { readHwpxContent } from '../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs';
import { readDocxContent } from '../../skills/ultra-ai-doc-maker/lib/docx/content.mjs';
import { compareContent } from '../../skills/ultra-ai-doc-maker/lib/docx/parity.mjs';
import { loadForm } from '../../skills/ultra-ai-doc-maker/lib/forms/catalog.mjs';
import { writer } from './stubs/engine.mjs';
import { cli, envFor, header, io, meta, model, ndjson, para, setup, temp, until } from './helpers.mjs';

const end = { t: 'end' };
const formDoc = { ...header, type: 'form', form: 'F0088' };
const form = ndjson(formDoc, end);

test('1 and 6: rejected draft lines can be corrected, but one-shot engine output still fails closed', async t => {
  const { start, post, get, timer } = await setup(t);
  const base = '/api/docs/' + await start() + '/';
  const bad = ndjson({ t: 'item', id: 'c1', level: 1, txt: '지원' });
  const good = ndjson({ t: 'item', id: 'c1', level: 1, text: '도서관을 엽니다.' }, meta, end);
  await post(base + 'lines', ndjson(header, para('개방 안내')));
  timer.tick(65000);
  const refused = await post(base + 'lines?final=1', bad + '\n');
  assert.deepEqual(refused.data().refused.map(row => row.line), [3, 4]);
  assert.equal((await get(base + 'document.hwpx')).status, 409);
  timer.tick(30 * 60000 - 1);
  const completed = await post(base + 'lines?final=1', good);
  assert.equal(completed.status, 200);
  assert.deepEqual(completed.data().refused, []);
  const saved = (await get(base + 'model.ndjson')).text();
  assert.match(saved, /개방 안내/);
  assert.match(saved, /도서관을 엽니다/);
  assert.doesNotMatch(saved, /지원/);
  const fake = writer(model + bad, null);
  const server = await setup(t, { engine: fake });
  const stream = await server.get('/api/events');
  await server.post('/api/docs', '{"request":"가온시"}', await server.session());
  await until(() => stream.events().at(-1)?.type === 'doc.error');
  assert.equal(stream.events().at(-1).data.code, 'model-invalid');
});

test('2: the pipeline checks the actual owner for preview and build, except shared or explicitly authorized forms', async t => {
  const dir = await temp(t);
  const env = envFor(dir);
  const { entry } = await loadForm({ id: formDoc.form, env });
  const args = ['build', '-', '--out', '문서'];
  const blocked = await cli(dir, args, form);
  assert.equal(blocked.code, 7);
  assert.equal(blocked.data.error.code, 'map-mismatch');
  for (const name of [header.institution, entry.institution, '--allow-other-institution', 'allowOtherInstitution']) {
    assert.ok(blocked.message.includes(name));
  }
  assert.ok(!(await readdir(dir)).includes('문서'));
  const source = { model: parseModel(form).model, env };
  await assert.rejects(makeDocument({ ...source, allowOtherInstitution: 'true' }), { code: 'map-mismatch' });
  assert.ok((await makeDocument({ ...source, allowOtherInstitution: true })).docx);
  const confirmed = await cli(dir, [...args, '--allow-other-institution'], form);
  assert.equal(confirmed.code, 0, confirmed.message);
  assert.ok(confirmed.data.docx);
  const shared = ndjson({ ...formDoc, form: 'F1172' }, end);
  const common = await cli(dir, [...args, '--name', '공통'], shared);
  assert.equal(common.code, 0, common.message);
  assert.ok(common.data.docx);
  const matching = { institution: '해든군', kind: 'local' };
  assert.doesNotThrow(() => checkFormInstitution(matching, { name: '해든 군' }));
  assert.throws(() => checkFormInstitution(matching, '가온시'), /가온시.*해든군/);
});

test('2: page confirmation is strict, checked before writing, and never inferred from model output', async t => {
  const engine = writer(form, null);
  const { session, post, get, env } = await setup(t, { engine, edit: false });
  const browser = await session();
  const stream = await get('/api/events', browser);
  const { entry } = await loadForm({ id: formDoc.form, env });
  const request = { type: 'form', request: '차량 배정', form: formDoc.form, institution: header.institution };
  for (const allowOtherInstitution of [undefined, false, 'true', 1]) {
    const res = await post('/api/docs', JSON.stringify({ ...request, allowOtherInstitution }), browser);
    assert.equal(res.status, 409);
    for (const name of [header.institution, entry.institution]) assert.ok(res.data().error.message.includes(name));
  }
  assert.deepEqual(engine.calls, []);
  const ok = await post('/api/docs', JSON.stringify({ ...request, allowOtherInstitution: true }), browser);
  assert.equal(ok.status, 202);
  await until(() => stream.events().at(-1)?.type === 'doc.done');
  assert.equal((await get('/api/docs/' + ok.data().id + '/document.docx', browser)).status, 200);
  const host = await post('/api/docs', '{"host":true}');
  const base = '/api/docs/' + host.data().id + '/';
  const refused = await post(base + 'lines?final=1', ndjson({ ...formDoc, allowOtherInstitution: true }));
  assert.equal(refused.data().refused.length, 1);
  const blocked = await post(base + 'lines?final=1', form);
  assert.equal(blocked.data().error.code, 'map-mismatch');
  assert.equal((await get(base + 'preview.hwpx')).status, 409);
});

test('3: metadata is sent as each header becomes known, with ordered replay and committed corrections only', async t => {
  const { start, post, get, auth } = await setup(t);
  const stream = await get('/api/events');
  const id = await start();
  const path = '/api/docs/' + id + '/lines';
  await post(path, ndjson({ t: 'doc', type: 'report' }, para('도서관')));
  const last = stream.events().at(-1).id;
  await post(path, ndjson({ t: 'doc', institution: '가온시' }, { t: 'doc', title: '도서관 운영' }));
  const before = stream.events();
  const update = before.filter(e => e.type === 'doc.start').at(-1);
  assert.deepEqual(update.data, { id, type: 'report', institution: '가온시', title: '도서관 운영', form: null });
  assert.deepEqual(before.slice(1).map(e => e.id), before.slice(1).map((_, i) => id + ':' + (i + 1)));
  const replay = await get('/api/events', { ...auth, 'last-event-id': last });
  assert.deepEqual(replay.events().slice(1), before.slice(before.findIndex(e => e.id === last) + 1));
  await post(path + '?final=1', ndjson(meta, end));
  await post(path, ndjson({ t: 'doc', title: '확정 전' }));
  await post(path + '?final=1', 'bad');
  assert.doesNotMatch(stream.text(), /확정 전/);
  await post(path + '?final=1', ndjson({ t: 'doc', title: '수정 제목' }));
  assert.equal(stream.events().filter(e => e.type === 'doc.start').at(-1).data.title, '수정 제목');
});

test('4: global, grouped and per-command help exits successfully without running the command', async t => {
  const dir = await temp(t);
  const topics = ['', 'forms', 'exchange', 'setup', 'doctor', 'build', 'check', 'convert', 'forms search',
    'forms show', 'forms fetch', 'forms analyse', 'forms confirm', 'exchange read', 'serve', 'push',
    'prose', 'fetch', 'open', 'stop', 'launch-config'];
  for (const topic of topics) {
    const args = topic.split(' ').filter(Boolean);
    for (const argv of [['help', ...args], [...args, '--help']]) {
      const ctx = io(dir);
      ctx.createServer = () => assert.fail('server must stay off');
      assert.equal(await main(argv, ctx), 0, topic);
      assert.equal(ctx.stderr.text, '');
      assert.match(ctx.stdout.text, /사용법/);
      assert.ok(ctx.stdout.text.includes(topic));
      if (topic === 'convert') assert.doesNotMatch(ctx.stdout.text, /--overwrite/);
      if (topic === 'push') assert.match(ctx.stdout.text, /30분.*\n.*\n.*"answer"/);
    }
  }
  assert.equal((await cli(dir, ['help', 'unknown'])).code, 2);
  assert.deepEqual(await readdir(dir), []);
});

test('5: findings show locations, excerpts and sources, validation identifies the item without copying the input', async t => {
  const dir = await temp(t);
  const args = ['build', '-', '--out', '문서'];
  const input = ndjson(header, para('2027년 4월 9일 15시 10분에 5,000원을 냅니다.'), meta, end);
  const ctx = io(dir, input);
  assert.equal(await main(args, ctx), 0);
  assert.match(ctx.stderr.text, /위치 본문 b1/);
  assert.match(ctx.stderr.text, /원문 .*2027/);
  assert.match(ctx.stderr.text, /근거 .*제\d+조/);
  const built = await cli(dir, [...args, '--name', '검사'], input);
  for (const rule of ['institution-kind', 'R012', 'R015', 'R017']) {
    assert.equal(built.data.findings.filter(f => f.rule === rule).length, 1, rule);
  }
  const check = io(dir);
  assert.equal(await main(['check', built.data.hwpx], check), 0);
  assert.match(check.stderr.text, /위치 .+\n +원문 .+\n.*근거 /);
  const broken = ndjson(header, para('공개하지 않을 내용 [[q:where]]', 'b2'), meta, end);
  const bad = await cli(dir, args, broken);
  assert.equal(bad.code, 2);
  assert.match(bad.data.error.message, /body\[0\]\.text.*b2/);
  assert.doesNotMatch(bad.message, /공개하지 않을 내용/);
  const unknown = ndjson(formDoc, { t: 'value', key: 'wrongKey', value: '공개하지 않을 내용' }, end);
  const wrong = await cli(dir, [...args, '--allow-other-institution'], unknown);
  assert.equal(wrong.code, 2);
  assert.match(wrong.message, /wrongKey/);
  assert.doesNotMatch(wrong.message, /공개하지 않을 내용/);
  const typo = await cli(dir, args, ndjson(header, { t: 'para', id: 'b1', txt: '비공개' }));
  assert.match(typo.message, /2번째 줄.*txt/);
});

test('8: convert preserves the existing file and suggests a new destination', async t => {
  const dir = await temp(t);
  const built = await cli(dir, ['build', '-', '--out', '문서'], model);
  const file = join(dir, '기존.docx');
  await writeFile(file, '기존 파일');
  const result = await cli(dir, ['convert', built.data.hwpx, '--out', file]);
  assert.equal(result.code, 2);
  assert.equal(result.data.error.code, 'file-exists');
  assert.match(result.message, /다른 이름/);
  assert.doesNotMatch(result.message, /--overwrite/);
  assert.equal(await readFile(file, 'utf8'), '기존 파일');
});

test('9: answer and delete update questions, title and both files atomically through the correction route', async t => {
  const { start, get, post } = await setup(t);
  const stream = await get('/api/events');
  const base = '/api/docs/' + await start() + '/';
  const send = text => post(base + 'lines?final=1', text);
  const input = ndjson({ ...header, title: '[[q:where]] 운영' }, para('[[q:where]]에서 엽니다. [[q:when]]', 'when'),
    { t: 'question', id: 'where', label: '기관', ask: '어디입니까?' },
    { t: 'question', id: 'when', label: '일자', ask: '언제입니까?' }, meta, end);
  assert.equal((await send(input)).status, 200);
  const before = (await get(base + 'model.ndjson')).text();
  const answer = { t: 'answer', id: 'where', value: '가온시' };
  const failed = await send(ndjson(answer, { t: 'del', id: 'when' }));
  assert.equal(failed.data().refused[0].reason, 'ambiguous-id');
  assert.equal((await get(base + 'model.ndjson')).text(), before);
  const reply = await send(ndjson(answer, { t: 'del', id: 'when', target: 'question' }, end));
  assert.deepEqual(reply.data().refused, []);
  const latest = stream.events();
  assert.deepEqual(latest.filter(e => e.type === 'checks').at(-1).data.questions, []);
  const changed = latest.filter(e => e.type === 'line' && e.data.block?.id === 'when').at(-1);
  assert.match(changed.data.block.text, /가온시에서 엽니다/);
  assert.doesNotMatch(changed.data.block.text, /\[\[q:/);
  assert.equal(latest.filter(e => e.type === 'doc.start').at(-1).data.title, '가온시 운영');
  const saved = (await get(base + 'model.ndjson')).text();
  assert.match(saved, /가온시에서 엽니다/);
  assert.doesNotMatch(saved, /\[\[q:|"question"/);
  const hwpx = await readHwpxContent((await get(base + 'document.hwpx')).bytes());
  const docx = await readDocxContent((await get(base + 'document.docx')).bytes());
  assert.ok(compareContent(hwpx, docx).equal);
  assert.match(JSON.stringify(hwpx.content), /가온시에서 엽니다/);
});
