// Adapted from UltraAISlide tests/server/storage.test.mjs and cli.test.mjs.
import test from 'node:test';
import { reviewEdit } from './stubs/engine.mjs';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { chmod, lstat, mkdir, readFile, readdir, symlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { openHwpx } from '../../skills/ultra-ai-doc-maker/lib/hwpx/package.mjs';
import { readHwpxContent } from '../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs';
import { parseModel } from '../../skills/ultra-ai-doc-maker/lib/core/parse.mjs';
import { buildVersion, convertChecked, makeDocument } from '../../skills/ultra-ai-doc-maker/lib/make.mjs';
import { idleTimer, listen, resolvePort } from '../../skills/ultra-ai-doc-maker/lib/server/listen.mjs';
import { openStore, savePair } from '../../skills/ultra-ai-doc-maker/lib/server/store.mjs';
import { createSession } from '../../skills/ultra-ai-doc-maker/lib/server/session.mjs';
import { cli, clock, fakeServer, fakeLoopback, temp, envFor, documentBytes, ndjson, model, header, meta, para, body, fix } from './helpers.mjs';
import { deferred } from './stubs/engine.mjs';

test('A14 loopback only, empty PORT, 21 candidates and immediate refusal', async () => {
  assert.equal(resolvePort({ flag: '8010', env: '8011' }).port, 8010);
  assert.equal(resolvePort({ env: '8011' }).port, 8011);
  assert.equal(resolvePort({ env: '' }).port, 4220);
  const calls = [];
  function attempt(code) {
    return listen({
      handler() {}, port: 4220, loopbackRequest: fakeLoopback,
      createServer: fakeServer(code, (_, port, host) => calls.push([port, host])),
    });
  }
  await assert.rejects(attempt('EADDRINUSE'), { code: 'busy' });
  assert.equal(calls.length, 21);
  assert.ok(calls.every(([port, host], i) => port === 4220 + i && host === '127.0.0.1'));
  await assert.rejects(attempt('EPERM'), { code: 'denied' });
  assert.equal(calls.length, 22);
  assert.equal((await attempt(port => port === 4220 ? 'EADDRINUSE' : null)).port, 4221);
});

test('A15 idle timer waits for SSE closure and active writing and stops on zero', async () => {
  const timer = clock();
  let exits = 0;
  const idle = idleTimer(1, () => exits++, timer);
  const res = new EventEmitter();
  idle.request(res);
  timer.tick(120000);
  const gate = deferred();
  idle.run({ done: gate.promise });
  res.emit('close');
  res.emit('finish');
  timer.tick(120000);
  gate.resolve();
  await gate.promise;
  timer.tick(59999);
  assert.equal(exits, 0);
  timer.tick(1);
  assert.equal(exits, 1);
  idle.stop();
  idleTimer(0, () => exits++, timer);
  timer.tick(3600000);
  assert.equal(exits, 1);
});

test('A14 atomic pair preflight, concurrent publication, failed second write and links', async t => {
  const dir = await temp(t);
  const path = join(dir, '문서');
  const pair = { hwpx: '첫째', docx: '둘째', final: true };
  const out = await savePair(path, '계획', pair);
  const parent = dirname(out.hwpx);
  await writeFile(out.docx, '기존');
  await assert.rejects(savePair(path, '계획', pair), { code: 'file-exists' });
  assert.equal(await readFile(out.docx, 'utf8'), '기존');
  await assert.rejects(savePair(path, '계획', { ...pair, hwpx: '변경', docx: {} }, true));
  assert.equal(await readFile(out.hwpx, 'utf8'), '첫째');
  assert.equal(await readFile(out.docx, 'utf8'), '기존');
  assert.ok(!(await readdir(dirname(parent))).some(name => name.startsWith('.uadm-')));
  const dest = join(dir, '충돌');
  const attempts = await Promise.allSettled([1, 2].map(i => savePair(dest, '시험', {
    hwpx: '원본' + i, docx: '변환' + i, final: true,
  })));
  const winners = attempts.filter(r => r.status === 'fulfilled');
  assert.equal(winners.length, 1);
  const { hwpx, docx } = winners[0].value;
  assert.equal((await readFile(hwpx, 'utf8')).at(-1), (await readFile(docx, 'utf8')).at(-1));
  const linked = join(dir, '링크');
  await mkdir(linked);
  await symlink(out.docx, join(linked, '계획.docx'));
  await assert.rejects(savePair(linked, '계획', pair, true), { code: 'file-exists' });
  assert.equal(await readFile(out.docx, 'utf8'), '기존');
  assert.deepEqual(await readdir(linked), ['계획.docx']);
});

test('A14 A15 lost text and unread object produce only a draft HWPX in build and in a saved version', async t => {
  const dir = await temp(t);
  const env = envFor(dir);
  const pkg = await openHwpx(await documentBytes());
  const name = 'Contents/section0.xml';
  const xml = pkg.xml(name);
  const run = xml.getElementsByTagNameNS('*', 'run')[0];
  const foreign = xml.createElementNS(run.namespaceURI, 'hp:unread');
  foreign.textContent = '가온시';
  run.appendChild(foreign);
  pkg.setXml(name, xml);
  const bytes = pkg.save();
  const reading = await readHwpxContent(bytes);
  assert.ok(reading.unread.length);
  const loss = await convertChecked(bytes, { ...reading, unread: [] });
  assert.equal(loss.code, 'docx-lost-text');
  assert.ok(loss.lost.some(item => item.text));
  const original = await documentBytes();
  const different = await readHwpxContent(original);
  different.properties.summary = '다른 요지';
  assert.equal((await convertChecked(original, different)).code, 'not-equal');
  different.unread.push({ what: 'unread', count: 1 });
  assert.equal((await convertChecked(original, different)).code, 'docx-lost-text');
  await writeFile(join(dir, 'form.hwpx'), bytes);
  const analysis = await cli(dir, ['forms', 'analyse', 'form.hwpx', '--out', 'map.json']);
  const id = analysis.data.untrusted.map.form;
  const result = await cli(dir, ['forms', 'confirm', 'map.json', '--form', id]);
  assert.equal(result.code, 0);
  const lines = ndjson({ ...header, type: 'form', form: id }, { t: 'end' });
  const built = await cli(dir, ['build', '-', '--out', '출력'], lines);
  assert.equal(built.code, 5, built.message);
  assert.equal(built.data.docx, null);
  assert.ok(!built.data.final);
  assert.match(built.data.hwpx, /-초안\.hwpx$/);
  assert.equal((await readdir(dirname(built.data.hwpx))).length, 1);
  assert.ok(built.data.reasons.some(reason => reason.includes('도구 오류')));
  const store = await openStore({ env });
  const session = createSession({ engine: null, clock: clock(), store, env });
  await session.push(lines, true);
  assert.equal(session.files().docx, null);
  const saved = (await readdir(store.dir)).find(name => name.endsWith(session.id));
  assert.deepEqual((await readdir(join(store.dir, saved))).sort(), ['checks.json', 'document.hwpx', 'model.ndjson']);
});

test('A15 private storage rejects settings, skill aliases, insecure directories, malformed IDs and stale commits', async t => {
  const dir = await temp(t);
  const env = envFor(dir);
  const open = path => openStore({ dir: path, env });
  for (const name of ['.claude', '.agents', '.codex']) {
    await assert.rejects(open(join(dir, name, 'data')), { code: 'usage' });
  }
  await symlink(resolve('skills/ultra-ai-doc-maker'), join(dir, 'skill'));
  await assert.rejects(open(join(dir, 'skill', 'data')), { code: 'usage' });
  const path = join(dir, 'public');
  await mkdir(path);
  await chmod(path, 0o755);
  await assert.rejects(open(path), { code: 'denied' });
  await symlink(dir, join(dir, 'other'));
  await assert.rejects(open(join(dir, 'other')), { code: 'denied' });
  const store = await openStore({ env });
  const version = await buildVersion({ model: parseModel(model).model });
  for (const id of ['bad', '../outside', 'a'.repeat(33), 'A1234567', 'abcd-defgh']) {
    await assert.rejects(store.save(id, version), { code: 'usage' });
  }
  await assert.rejects(store.save('abcdefgh', version, () => false), { code: 'doc-mismatch' });
  assert.deepEqual(await readdir(store.dir), []);
  const folder = await store.save('abcdefgh', { ...version, rev: 1 });
  assert.ok((await lstat(folder)).isDirectory());
});

test('A14 scoped rule errors, reserved fields, open questions and supported facts', async () => {
  const letter = { ...header, type: 'letter', institution: { name: '해든군', kind: 'local', id: null } };
  const { model: input } = parseModel(ndjson(letter, para('도서관 3곳을 엽니다.'), { t: 'end' }));
  const result = await makeDocument({ model: input, given: '도서관을 엽니다.' });
  assert.equal(result.final, false);
  assert.ok(result.findings.some(item => item.rule === 'unsupported-fact'));
  assert.ok(result.human.some(item => item.key === 'approval'));
  const missing = parseModel(ndjson(letter, para('[[q:period]]'), { t: 'end' }));
  await assert.rejects(makeDocument({ model: missing.model }), { code: 'model-invalid' });
  const supported = await makeDocument({ model: { ...input, meta: { summary: meta.summary, keywords: meta.keywords } },
    given: '도서관 3곳을 엽니다.' });
  assert.ok(!supported.findings.some(item => ['R003', 'unsupported-fact'].includes(item.rule)));
  await assert.rejects(makeDocument({ model: { ...input, approval: '거절' } }), { code: 'human-only' });
});

test('A21 integration with A12: an edited local document missing both properties must report R003', async () => {
  const local = { ...header, institution: { name: '해든군', kind: 'local', id: null } };
  for (const complete of [true, false]) {
    const doc = createSession({ engine: null, clock: clock() });
    const lines = ndjson(local, para(body), ...(complete ? [meta] : []), { t: 'end' });
    await doc.push(lines, true);
    const { findings, edited } = await reviewEdit(doc, fix);
    assert.equal(edited.length, 1);
    assert.equal(findings.some(item => item.rule === 'R003' && item.severity === 'error'), !complete);
    assert.equal(doc.version().result.final, complete);
  }
});
