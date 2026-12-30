import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { PassThrough } from 'node:stream';
import { loadForm } from '../../skills/ultra-ai-doc-maker/lib/forms/catalog.mjs';
import { parseModel } from '../../skills/ultra-ai-doc-maker/lib/core/parse.mjs';
import { makeDocument } from '../../skills/ultra-ai-doc-maker/lib/make.mjs';
import { readHwpxContent } from '../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs';
import { readDocxContent } from '../../skills/ultra-ai-doc-maker/lib/docx/content.mjs';
import { compareContent } from '../../skills/ultra-ai-doc-maker/lib/docx/parity.mjs';
import { contextFrom } from '../../skills/ultra-ai-doc-maker/ui/content.mjs';
import { documentBytes, draft, envFor, header, meta, ndjson, para, setup, temp, until } from './helpers.mjs';
import { pageClient, pageState } from './page.mjs';
import { writer, deferred } from './stubs/engine.mjs';

const line = { t: 'answer', id: 'date', value: '2027. 4. 9.' };
const answer = JSON.stringify(line);
const original = id => '/api/forms/' + id + '/original.hwpx';
const sum = bytes => createHash('sha256').update(bytes).digest('hex');

async function draftFor(server, lines = draft) {
  const id = await server.start();
  const path = '/api/docs/' + id + '/';
  assert.equal((await server.post(path + 'lines?final=1', lines)).status, 200);
  return { id, path };
}

test('4b original returns the analysed HWPX or HWP conversion to the same page session only', async t => {
  const server = await setup(t);
  const { env, get, post } = server;
  const seen = [];
  const api = await pageClient(server, (path, res) => {
    if (path.endsWith('original.hwpx') && res.status === 200) seen.push(res.headers);
  });
  const other = await pageClient(server);
  for (const id of ['F0088', 'F0620']) {
    const source = await loadForm({ id, network: false, env });
    assert.equal(source.from, 'skill');
    await assert.rejects(api.original(id), { status: 404 });
    const analysis = await api.analyse(id);
    assert.equal(analysis.sha256, sum(source.bytes));
    const bytes = await api.original(id);
    assert.equal(sum(bytes), sum(source.hwpx));
    if (id === 'F0620') assert.notEqual(sum(bytes), analysis.sha256);
    const headers = seen.at(-1);
    assert.equal(headers['content-type'], 'application/hwp+zip');
    assert.equal(headers['content-length'], String(bytes.length));
    assert.equal(headers['cache-control'], 'no-store');
    assert.equal(headers['x-content-type-options'], 'nosniff');
    assert.equal((await get(original(id))).status, 403);
    assert.equal((await post(original(id), '{}', await server.session())).status, 404);
    await assert.rejects(other.original(id), { status: 404 });
  }
  assert.ok((await api.original('F0088')).length);
  // Both cached files can agree with each other while differing from the analysed conversion.
  const form = await loadForm({ id: 'F0620', network: false, env });
  const file = join(env.UADM_DATA_DIR, '.forms', form.entry.sha256 + '.hwpx');
  await rename(file, file + '.saved');
  await assert.rejects(api.original('F0620'), { status: 404 });
  await assert.rejects(readFile(file), { code: 'ENOENT' });
  const otherBytes = await documentBytes();
  await writeFile(file, otherBytes);
  await writeFile(file + '.sha256', sum(otherBytes));
  await assert.rejects(api.original('F0620'), { status: 404 });
});

test('4b own original cannot be obtained by guessing an upload id or changing the cache', async t => {
  const server = await setup(t);
  const api = await pageClient(server);
  const second = await pageClient(server);
  const bytes = await documentBytes();
  const { id, sha256 } = await api.own(new File([bytes], '가온시.hwpx'));
  assert.equal(sum(await api.original(id)), sha256);
  await api.confirm(id, sha256);
  assert.equal(sum(await api.original(id)), sha256);
  await assert.rejects(second.original(id), { status: 404 });
  await assert.rejects(second.analyse(id), { status: 404 });
  const browser = await server.session();
  for (const name of ['..', '%2e%2e', 'F0088.hwpx', 'own-123', 'F0000/../../data']) {
    assert.equal((await server.get(original(name), browser)).status, 404);
  }
  assert.equal((await server.get(original(id) + '?path=elsewhere', browser)).status, 400);
  const cache = join(server.env.UADM_DATA_DIR, '.forms', id + '.hwpx');
  await writeFile(cache, Buffer.from('changed'));
  await assert.rejects(api.original(id), { status: 404 });
  for (let i = 0; i < 8; i++) await server.session();
  await assert.rejects(api.original(id), { status: 403 });
});

test('4b the real page answers an open question, sees 204, a new revision, events, matching files and protected answers', async t => {
  const server = await setup(t);
  const statuses = [];
  const api = await pageClient(server, (path, res) => {
    if (path.endsWith('/answer')) statuses.push([res.status, res.bytes().length]);
  });
  const lines = ndjson({ ...header, title: '[[q:unit]] 업무' }, para('[[q:unit]]에서 받습니다.'),
    para('[[q:date]] 개방', 'date'), { t: 'question', id: 'unit', label: '부서', ask: '어느 부서입니까?' },
    { t: 'question', id: 'date', label: '개방일', ask: '언제 엽니까?' }, meta, { t: 'end' });
  const { id, path } = await draftFor(server, lines);
  const before = await pageState(api);
  const stream = await server.get('/api/events');
  const start = stream.events().length;
  await api.answer(id, { t: 'answer', id: 'unit', value: '안전과' });
  const first = await pageState(api);
  assert.equal(first.header.title, '안전과 업무');
  assert.equal(first.blocks.get('b1'), '안전과에서 받습니다.');
  assert.deepEqual(first.checks.questions.map(q => q.id), ['date']);
  assert.equal(first.rev, before.rev + 1);
  const part = (await server.get(path + 'prose')).data();
  assert.ok(part.places.find(p => p.at === 'b1').fixed.includes('안전과'));
  await api.answer(id, line);
  assert.deepEqual(statuses, [[204, 0], [204, 0]]);
  const after = await pageState(api);
  assert.equal(after.rev, first.rev + 1);
  assert.equal(after.status, 'done');
  assert.deepEqual(after.checks.questions, []);
  const changes = stream.events().slice(start);
  assert.deepEqual(changes.filter(e => e.type === 'doc.done').map(e => e.data.rev), [first.rev, after.rev]);
  assert.ok(changes.some(e => e.type === 'line' && e.data.field === 'question:date'));
  assert.ok(!changes.some(e => e.type.startsWith('edit.')));
  assert.deepEqual(changes.slice(-3).map(e => e.type), ['preview', 'checks', 'doc.done']);
  const saved = await api.model(id);
  assert.equal(contextFrom(saved.lines).blocks.get('date'), '2027. 4. 9. 개방');
  assert.equal(saved.rev, after.rev);
  const files = await Promise.all(['hwpx', 'docx'].map(ext => api.download(id, ext, after.rev, false)));
  const hwpx = await readHwpxContent(new Uint8Array(await files[0].blob.arrayBuffer()));
  const docx = await readDocxContent(new Uint8Array(await files[1].blob.arrayBuffer()));
  assert.ok(compareContent(hwpx, docx).equal);
  assert.match(JSON.stringify(hwpx.content), /안전과에서 받습니다/);
  await assert.rejects(api.answer(id, line), { status: 400, code: 'question-not-found' });
  assert.deepEqual(await api.model(id), saved);
});

test('4b only one strict answer is accepted, including validation at the model size boundary', async t => {
  const server = await setup(t);
  const { id, path } = await draftFor(server);
  const api = await pageClient(server);
  const browser = await server.session();
  const post = (body, headers = browser, suffix = '') => server.post(path + 'answer' + suffix, body, headers);
  const before = await api.model(id);
  const old = await api.preview(id);
  for (const t of ['doc', 'head', 'item', 'heading', 'note', 'para', 'table', 'rows', 'attach', 'foot',
    'value', 'meta', 'info', 'end', 'question', 'del', 'fix', 'keep', 'done']) {
    assert.equal((await post(JSON.stringify({ ...line, t }))).status, 400, t);
  }
  for (const text of [
    '', '{}', 'null', '[]', 'bad', JSON.stringify([line]), JSON.stringify({ ...line, extra: true }),
    JSON.stringify({ ...line, id: 'other' }), JSON.stringify({ ...line, value: ' ' }),
    JSON.stringify({ ...line, value: '[[q:other]]' }), JSON.stringify({ ...line, value: 3 }),
    JSON.stringify({ ...line, value: '글'.repeat(4000) }), JSON.stringify({ ...line, value: '글'.repeat(4001) }),
    '{"t":"del","t":"answer","id":"date","value":"그날"}',
    '{"t":"answer","id":"date","id":"date","value":"그날"}',
    JSON.stringify(line, null, 2), answer + '\n\n', answer + '\n' + answer,
    ndjson(para('바꾸지 않습니다.'), line), ndjson(line, { t: 'del', id: 'b1' }), ndjson(line, { t: 'end' }),
    ndjson({ t: 'doc', title: '수정' }), ndjson({ t: 'answer', id: 'date' }), Buffer.from([255]),
  ]) assert.equal((await post(text)).status, 400);
  assert.equal((await post(answer, browser, '?final=1&allowOtherInstitution=1')).status, 400);
  assert.equal((await post(answer, { ...browser, 'content-type': 'text/plain' })).status, 400);
  assert.equal((await post('a'.repeat(262145))).status, 413);
  assert.equal((await post(answer, server.auth)).status, 403);
  for (const invalid of [{ origin: undefined }, { origin: 'http://localhost:4220' }, { 'sec-fetch-site': 'cross-site' },
    { host: 'localhost:42' }, { 'sec-fetch-site': undefined }]) {
    assert.equal((await post(answer, { ...browser, ...invalid })).status, 403);
  }
  await assert.rejects(api.answer(id, { ...line, value: '' }), { status: 400, code: 'invalid-answer' });
  const stalled = new PassThrough();
  const pending = post(stalled);
  server.timer.tick(10000);
  assert.equal((await pending).status, 408);
  stalled.end();
  assert.deepEqual(await api.model(id), before);
  assert.deepEqual(await api.preview(id), old);
  const allowed = await post(answer + '\r\n');
  assert.equal(allowed.status, 204);
  assert.equal((await api.model(id)).rev, before.rev + 1);
});

test('4b responses in flight never update a replacement document or an unfinished batch', async t => {
  const server = await setup(t);
  const browser = await server.session();
  const id = await server.start();
  const path = '/api/docs/' + id + '/';
  const post = body => server.post(path + 'answer', body, browser);
  const initial = await post(answer);
  assert.equal(initial.status, 409);
  assert.equal(initial.data().error.code, 'not-ready');
  await server.post(path + 'lines?final=1', draft);
  await server.post(path + 'lines', ndjson({ t: 'doc', title: '수정 중' }));
  const busy = await post(answer);
  assert.equal(busy.status, 409);
  assert.equal(busy.data().error.code, 'busy');
  await server.post(path + 'cancel');
  const slow = new PassThrough();
  const pending = post(slow);
  const next = await draftFor(server);
  slow.end(answer);
  assert.equal((await pending).data().error.code, 'doc-mismatch');
  assert.equal((await post(answer)).status, 409);
  const api = await pageClient(server);
  const before = await api.model(next.id);
  const delayed = new PassThrough();
  const stale = server.post(next.path + 'answer', delayed, browser);
  for (let i = 0; i < 8; i++) await server.session();
  delayed.end(answer);
  assert.equal((await stale).status, 403);
  const current = await pageClient(server);
  assert.deepEqual(await current.model(next.id), before);
});

test('4b an answer cannot interrupt the automatic pass or an edit of the finished document', async t => {
  const gate = deferred();
  const engine = writer(draft, () => gate.promise);
  const server = await setup(t, { engine });
  const api = await pageClient(server);
  const stream = await server.get('/api/events');
  const { id } = await api.submit({ request: '도서관 안내', type: 'report', institution: '가온시' });
  await until(() => engine.calls.includes('edit'));
  await assert.rejects(api.answer(id, line), { status: 409, code: 'not-ready' });
  gate.resolve();
  await until(() => stream.events().at(-1)?.type === 'doc.done');
  const first = await api.model(id);
  await api.answer(id, line);
  assert.equal((await api.model(id)).rev, first.rev + 1);
  assert.deepEqual(engine.calls, ['write', 'edit']);
});

test('4b a page session revoked while the answer is being saved leaves the previous pair intact', async t => {
  const gate = deferred();
  let saving = false;
  let allowed;
  const store = {
    async save(id, version, guard) {
      if (version.rev === 1) return;
      saving = true;
      await gate.promise;
      allowed = guard();
    },
    async flush() {},
  };
  const server = await setup(t, { store });
  const api = await pageClient(server);
  const { id } = await draftFor(server);
  const before = await api.model(id);
  const pending = api.answer(id, line);
  await until(() => saving);
  for (let i = 0; i < 8; i++) await server.session();
  gate.resolve();
  await assert.rejects(pending, { status: 403 });
  assert.equal(allowed, false);
  const next = await pageClient(server);
  assert.deepEqual(await next.model(id), before);
  await next.answer(id, line);
  assert.equal((await next.model(id)).rev, before.rev + 1);
});

test('4b page overflow and a new empty page block final independently, a valid page break does not', async t => {
  const env = envFor(await temp(t));
  for (const [name, count, expected] of [
    ['handover', 65, [/issues.*1쪽.*경계/]],
    ['draft-road', 25, [/report.*빈 쪽.*2쪽/]],
    ['draft-road', 130, [/report.*1쪽.*경계/, /report.*빈 쪽.*2쪽/]],
    ['trip-report', 65, []],
  ]) {
    const path = new URL('../golden/form-' + name + '/model.ndjson', import.meta.url);
    const { model } = parseModel(await readFile(path, 'utf8'));
    const text = '도서관 안내문입니다. '.repeat(count).trim();
    if (name === 'handover') model.form.values.issues = text;
    else model.body[0].text = text;
    const result = await makeDocument({ model, env, allowOtherInstitution: name === 'trip-report' });
    assert.equal(result.final, !expected.length, name + ' ' + result.reasons.join(', '));
    assert.equal(result.reasons.length, expected.length, name + ' ' + result.reasons.join(', '));
    assert.ok(!result.findings.some(f => f.severity === 'error'));
    for (const pattern of expected) {
      const reason = result.reasons.find(message => pattern.test(message));
      assert.ok(reason, name);
      assert.ok(result.findings.some(f => f.rule === 'form-length' && f.message === reason));
    }
    const hwpx = await readHwpxContent(result.hwpx);
    const docx = await readDocxContent(result.docx);
    assert.ok(compareContent(hwpx, docx).equal);
  }
});
