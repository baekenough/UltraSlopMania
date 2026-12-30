import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { digest, loadForm, openOwnForm } from '../../skills/ultra-ai-doc-maker/lib/forms/fetch.mjs';
import { loadMap, readCatalogue, saveMap, searchForms } from '../../skills/ultra-ai-doc-maker/lib/forms/catalog.mjs';
import { fillForm } from '../../skills/ultra-ai-doc-maker/lib/forms/fill.mjs';
import { assertPreserved, cell, field, fixture, mapFor } from './helpers.mjs';

const original = await fixture('18269889');
const hwp = await fixture('seal');
const entry = {
  id: 'F0001', institution: '가온시', kind: 'local', name: '위험물 신고서', type: '신고서',
  basis: '가온시 서식 규칙', effective: '2026-01-01', checked: '2026-12-30',
  url: 'https://www.law.go.kr/empty', format: 'hwpx', bytes: original.length,
  sha256: digest(original), licence: { id: 'copyright-act-7', ship: true }, status: 'listed',
};

async function environment(t, entries = [entry]) {
  const root = await mkdtemp(join(tmpdir(), '가온시 서식 '));
  const source = join(root, 'data/forms.ndjson');
  await mkdir(join(root, 'data'));
  const data = join(root, '사용자');
  const env = process.env.UADM_DATA_DIR;
  process.env.UADM_DATA_DIR = data;
  t.after(async () => {
    if (env === undefined) delete process.env.UADM_DATA_DIR;
    else process.env.UADM_DATA_DIR = env;
    await rm(root, { recursive: true, force: true });
  });
  await writeFile(source, entries.map(e => JSON.stringify(e)).join('\r\n'));
  const calls = [];
  function load(id, network, fake = () => new Response(original)) {
    function request(url, options) {
      calls.push(url);
      assert.equal(options.redirect, 'manual');
      assert.equal(options.credentials, 'omit');
      assert.ok(options.signal instanceof AbortSignal);
      return fake(url, options);
    }
    return loadForm({ id, network }, { root, source, request });
  }
  return { source, root, data, load, calls };
}

test('A6 search stays local and never substitutes another institution', async t => {
  const { source, data } = await environment(t, [
    entry,
    { ...entry, id: 'F0002', institution: '해든군', status: 'link' },
    { ...entry, id: 'F0003', institution: '가온시의회' },
  ]);
  const search = query => searchForms(query, source);
  assert.deepEqual(await search({ institution: '가온 시', text: '신고 서' }), [entry]);
  assert.deepEqual(await search({ institution: '가온' }), []);
  assert.equal((await search({ status: 'link', text: '해든군 위험물' }))[0].id, 'F0002');
  assert.equal((await search({ text: 'f0001' }))[0].id, 'F0001');
  assert.equal((await search({ limit: 1 })).length, 1);
  assert.deepEqual(await search({ limit: 0 }), []);
  await assert.rejects(search({ limit: -1 }), { code: 'usage' });
  await assert.rejects(stat(data), { code: 'ENOENT' });
});

test('A6 no fetch without consent, no download of links or built forms, no unlicensed file', async t => {
  const rows = [
    entry,
    { ...entry, id: 'F0002', status: 'link', kind: 'public' },
    { ...entry, id: 'F0619', status: 'built' },
    { ...entry, id: 'F0003', status: 'link', licence: { ship: false } },
    { ...entry, id: 'F0004' },
  ];
  const { load, root, calls, data, source } = await environment(t, rows);
  await assert.rejects(load('F9999', true), { code: 'form-unknown' });
  await assert.rejects(load('../F0001', true), { code: 'form-unknown' });
  await assert.rejects(load('F0001', false), { code: 'form-unavailable' });
  for (const id of ['F0002', 'F0619', 'F0003']) {
    await assert.rejects(load(id, true), { code: 'form-unavailable' });
  }
  await mkdir(join(root, 'data/files'), { recursive: true });
  await mkdir(join(root, 'data/maps'));
  const status = async () => (await readCatalogue(source)).find(row => row.id === 'F0004').status;
  await writeFile(join(root, 'data/files/F0004.hwpx'), original);
  assert.equal(await status(), 'listed');
  await writeFile(join(root, 'data/maps/F0001.json'), '{}');
  assert.equal((await readCatalogue(source))[0].status, 'listed');
  await writeFile(join(root, 'data/maps/F0004.json'), '{}');
  assert.equal(await status(), 'mapped');
  const shipped = await load('F0004', true);
  assert.equal(shipped.from, 'skill');
  assert.deepEqual(shipped.bytes, original);
  assert.deepEqual(calls, []);
  await assert.rejects(stat(data), { code: 'ENOENT' });
  await load('F0001', true);
  const files = await readdir(join(root, 'data/files'));
  for (const file of files) {
    const row = (await readCatalogue(source)).find(e => e.file === 'data/files/' + file);
    assert.ok(row.licence.ship && row.status === 'mapped');
  }
});

test('A6 three redirects, verified atomic cache, no second request or altered cache', async t => {
  const { data, load, calls } = await environment(t);
  const chain = ['/two', 'https://www.law.go.kr/three', 'https://www.law.go.kr/four'];
  const result = await load(entry.id, true, () =>
    chain.length ? Response.redirect(new URL(chain.shift(), entry.url), 302) : new Response(original));
  assert.equal(result.from, 'network');
  assert.equal(calls.length, 4);
  assert.equal(result.file, await realpath(join(data, '.forms/F0001.hwpx')));
  assert.deepEqual(await readFile(result.file), original);
  assert.equal((await stat(result.file)).mode & 0o777, 0o600);
  assert.equal((await load(entry.id, false)).from, 'cache');
  await writeFile(result.file, 'changed');
  await assert.rejects(load(entry.id, true), { code: 'form-changed' });
  assert.equal(calls.length, 4);
});

test('A6 changed content and unsafe redirects leave no cache', async t => {
  const { data, load, calls } = await environment(t, [entry, { ...entry, id: 'F0002', url: 'http://law.go.kr' }]);
  await assert.rejects(load('F0002', true), { code: 'form-unavailable' });
  assert.equal(calls.length, 0);
  for (const url of ['http://www.law.go.kr', 'https://www.law.go.kr.example.com',
    'https://else.go.kr', 'https://law.go.kr', 'https://files.law.go.kr',
    'https://user@www.law.go.kr', 'https://www.law.go.kr:7000']) {
    const count = calls.length;
    await assert.rejects(load(entry.id, true, () => Response.redirect(url)), { code: 'form-unavailable' });
    assert.equal(calls.length, count + 1);
  }
  await assert.rejects(load(entry.id, true, () => new Response(null, {
    status: 302, headers: { location: 'https://www.law.go.kr:443/new' },
  })), { code: 'form-unavailable' });
  const count = calls.length;
  await assert.rejects(load(entry.id, true, () => Response.redirect(entry.url)), { code: 'form-unavailable' });
  assert.equal(calls.length, count + 4);
  await assert.rejects(load(entry.id, true, () => new Response('changed')), { code: 'form-changed' });
  await assert.rejects(load(entry.id, true, () => new Response(null, { status: 404 })), { code: 'form-unavailable' });
  await assert.rejects(stat(data), { code: 'ENOENT' });
});

test('A6 declared and streamed limits, 30 second overall timeout', async t => {
  const { load } = await environment(t);
  const tooLarge = { code: 'too-large' };
  await assert.rejects(load(entry.id, true, () => new Response('x', {
    headers: { 'Content-Length': '20000001' },
  })), tooLarge);
  const chunk = new Uint8Array(1024 * 1024);
  let cancelled = false;
  const body = new ReadableStream({
    pull(controller) { controller.enqueue(chunk); },
    cancel() { cancelled = true; },
  });
  await assert.rejects(load(entry.id, true, () => new Response(body)), tooLarge);
  assert.ok(cancelled);
  const timeout = t.mock.method(AbortSignal, 'timeout', () => AbortSignal.abort());
  await assert.rejects(load(entry.id, true), { code: 'form-unavailable' });
  assert.equal(timeout.mock.calls.length, 1);
  assert.deepEqual(timeout.mock.calls[0].arguments, [30000]);
});

test('A6 HWP conversion is cached with both hashes and own forms reopen offline', async t => {
  const row = { ...entry, format: 'hwp', bytes: hwp.length, sha256: digest(hwp) };
  const { load, calls, data } = await environment(t, [row]);
  const own = await openOwnForm(hwp, '관인대장.HWP');
  assert.equal(own.id, 'own-' + row.sha256.slice(0, 12));
  assert.equal(own.sha256, row.sha256);
  assert.equal(own.hwpxSha256, digest(own.hwpx));
  await assert.rejects(openOwnForm(hwp, '파일.docx'), { code: 'bad-file' });
  await assert.rejects(openOwnForm(new Uint8Array(20000001), '파일.hwp'), { code: 'too-large' });
  const reopened = await load(own.id, false);
  assert.equal(reopened.entry.sha256, own.sha256);
  assert.deepEqual(reopened.bytes, hwp);
  assert.equal(digest(reopened.hwpx), own.hwpxSha256);
  assert.equal(reopened.from, 'cache');
  assert.equal((await stat(join(data, '.forms', own.id + '.hwpx'))).mode & 0o777, 0o600);
  assert.equal((await stat(join(data, '.forms'))).mode & 0o777, 0o700);
  assert.equal((await openOwnForm(hwp, '다른 이름.hwp')).hwpxSha256, own.hwpxSha256);
  assert.equal(calls.length, 0);
  const first = await load(row.id, true, () => new Response(hwp));
  const second = await load(row.id, false);
  assert.deepEqual(Buffer.from(first.hwpx), Buffer.from(second.hwpx));
  assert.equal(first.hwpxSha256, digest(first.hwpx));
  assert.equal(second.entry.sha256, row.sha256);
  assert.equal(calls.length, 1);
  assert.equal((await readdir(join(data, '.forms'))).length, 6);
  const map = mapFor(own, [field('material', cell(9, 3))]);
  await saveMap(map);
  assert.deepEqual(await loadMap(own.id), map);
});

test('A6 validate own map before saving, reload it and reject wrong digests or unsafe ids', async t => {
  const { data, load } = await environment(t);
  const env = { UADM_DATA_DIR: data };
  for (const id of ['../F0001', 'F0001/../F0002', 'own-../temp', 'F123', 'own-abcdef012345.json', 7]) {
    await assert.rejects(load(id, false), { code: 'form-unknown' });
    await assert.rejects(loadMap(id, env), { code: 'form-unknown' });
    await assert.rejects(saveMap({ form: id }, env), { code: 'form-unknown' });
  }
  await assert.rejects(stat(data), { code: 'ENOENT' });
  const own = await openOwnForm(original, '빈서식.hwpx', env);
  const map = mapFor(own, [field('place', cell(8, 4))]);
  assert.equal(await loadMap(own.id, env), null);
  const stale = { ...map, sha256: 'a'.repeat(64) };
  await assert.rejects(saveMap(stale, env), { code: 'map-mismatch' });
  await assert.rejects(saveMap({ ...map, fields: [field('x', cell(5, 4))] }, env), { code: 'map-mismatch' });
  await assert.rejects(stat(join(data, '.maps')), { code: 'ENOENT' });
  await saveMap(map, env);
  assert.deepEqual(await loadMap(own.id, env), map);
  const file = join(data, '.maps', own.id + '.json');
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.equal((await stat(join(data, '.maps'))).mode & 0o777, 0o700);
  await writeFile(file, JSON.stringify(stale));
  await assert.rejects(loadMap(own.id, env), { code: 'map-mismatch' });
  await writeFile(join(data, '.forms', own.id + '.hwpx'), 'bad');
  await assert.rejects(load(own.id, false), { code: 'form-changed' });
});

test('A6 a bundled map takes precedence, including failures, over a locally confirmed map', async t => {
  const { data, load, root } = await environment(t);
  const env = { UADM_DATA_DIR: data };
  const options = { root };
  const local = mapFor(entry, [field('place', cell(8, 4))]);
  const bundled = mapFor(entry, [field('location', cell(8, 4))]);
  await load(entry.id, true);
  await saveMap(local, env, options);
  assert.deepEqual(await loadMap(entry.id, env, options), local);
  await mkdir(join(root, 'data/files'));
  await mkdir(join(root, 'data/maps'));
  await writeFile(join(root, 'data/files/F0001.hwpx'), original);
  const file = join(root, 'data/maps/F0001.json');
  await writeFile(file, JSON.stringify(bundled));
  assert.deepEqual(await loadMap(entry.id, env, options), bundled);
  await saveMap(local, env, options);
  assert.deepEqual(JSON.parse(await readFile(file)), bundled);
  await writeFile(file, JSON.stringify({ ...bundled, sha256: '0'.repeat(64) }));
  await assert.rejects(loadMap(entry.id, env, options), { code: 'map-mismatch' });
});

test('A6 private form and map folders refuse links', async t => {
  const { data, root } = await environment(t);
  await mkdir(data, { mode: 0o700 });
  const target = join(root, 'target');
  await mkdir(target, { mode: 0o700 });
  const own = await openOwnForm(original, '빈서식.hwpx');
  const map = mapFor(own, [field('place', cell(8, 4))]);
  await symlink(target, join(data, '.maps'));
  await assert.rejects(saveMap(map), { code: 'denied' });
  const other = join(root, 'other');
  await mkdir(other, { mode: 0o700 });
  await symlink(target, join(other, '.forms'));
  await assert.rejects(openOwnForm(original, '빈서식.hwpx', { UADM_DATA_DIR: other }), { code: 'denied' });
  assert.deepEqual(await readdir(target), []);
});

test('A6 HWP with an invalid signature is refused before caching', async t => {
  const { data } = await environment(t);
  await assert.rejects(openOwnForm(Buffer.from('invalid'), '서식.hwp'), { code: 'bad-file' });
  await assert.rejects(stat(data), { code: 'ENOENT' });
});

test('A6 and A7 a report entry supplies the numbering style for a body in a cell', async t => {
  const report = { ...entry, institution: '행정안전부', type: '보고서' };
  const { load } = await environment(t, [report]);
  const { hwpx } = await load(report.id, true);
  const map = mapFor(report, [field('content', cell(14, 4), '', { kind: 'body' })]);
  const body = ['가온시', '해든군'].map(text => ({ t: 'item', level: 1, text }));
  const { changes } = await fillForm({ hwpx, map, body });
  assert.deepEqual(changes[0].text, ['Ⅰ. 가온시', 'Ⅱ. 해든군']);
});

test('fix8 a downloaded form loses its creator only in the output, and the cached original stays intact', async t => {
  const { load } = await environment(t);
  const { hwpx, from } = await load(entry.id, true);
  assert.equal(from, 'network');
  const map = mapFor(entry, [field('place', cell(8, 4))]);
  const { bytes } = await fillForm({ hwpx, map, values: { place: '가온시' } });
  assertPreserved(original, bytes, ['Contents/section0.xml']);
  assert.deepEqual((await load(entry.id, false)).bytes, original);
});
