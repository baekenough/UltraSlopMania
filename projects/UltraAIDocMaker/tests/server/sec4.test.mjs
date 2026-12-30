import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readZip, writeZip } from '../../skills/ultra-ai-doc-maker/lib/adapters/zip.mjs';
import { parseXml } from '../../skills/ultra-ai-doc-maker/lib/adapters/xml.mjs';
import { readHwpxContent } from '../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs';
import { hwpxToDocx } from '../../skills/ultra-ai-doc-maker/lib/docx/convert.mjs';
import { openOwnForm, saveMap } from '../../skills/ultra-ai-doc-maker/lib/forms/catalog.mjs';
import { analyseForm } from '../../skills/ultra-ai-doc-maker/lib/forms/analyse.mjs';
import { buildVersion, convertChecked, makePreview } from '../../skills/ultra-ai-doc-maker/lib/make.mjs';
import { parseDocumentLines } from '../../skills/ultra-ai-doc-maker/lib/server/session.mjs';
import { writeState } from '../../skills/ultra-ai-doc-maker/lib/server/state.mjs';
import { openStore } from '../../skills/ultra-ai-doc-maker/lib/server/store.mjs';
import { main } from '../../skills/ultra-ai-doc-maker/lib/server/cli.mjs';
import { cli, envFor, header, host, io, meta, ndjson, setup, temp, transport } from './helpers.mjs';
import { pageClient, pageState } from './page.mjs';

const hpf = 'Contents/content.hpf';
const template = new URL('../../skills/ultra-ai-doc-maker/data/files/F0289.hwpx', import.meta.url);
const limit = { code: 'too-large', message: '글꼴 이름이 256자를 넘습니다.' };

async function modified(path, modify) {
  const entries = readZip(await readFile(template));
  const source = Buffer.from(entries.get(path)).toString();
  const changed = modify(source);
  assert.notEqual(source, changed);
  entries.set(path, Buffer.from(changed));
  return writeZip(entries, { stored: ['mimetype'] });
}

async function ownForm(env, bytes, question = false) {
  const form = await openOwnForm(bytes, '가온시.hwpx', env);
  const { map } = analyseForm((await readHwpxContent(bytes)).content, form);
  await saveMap({ ...map, form: form.id, sha256: form.sha256 }, env);
  const title = question ? '회의 [[q:day]]' : '회의';
  const questions = question ? [{ t: 'question', id: 'day', label: '일자', ask: '언제입니까?' }] : [];
  return ndjson({ ...header, title, type: 'form', form: form.id }, ...questions, meta, { t: 'end' });
}

function longFont() {
  return modified('Contents/header.xml', xml => xml.replace(/ face="[^"]*"/gu, ' face="' + '가'.repeat(257) + '"'));
}

for (const field of ['description', 'title']) {
  test('SEC-14 rebuilding ' + field + ' preserves other children without reindexing each removal', async t => {
    const env = envFor(await temp(t));
    const extra = field === 'title' ? '<opf:title/>' : '<opf:meta name="description"/>';
    const marker = '<opf:meta name="other" content="text"><opf:part>보존</opf:part></opf:meta>';
    const bytes = await modified(hpf, xml => xml.replace('<opf:metadata>', '<opf:metadata data-test="keep">')
      .replace('</opf:metadata>', '<!--start-->' + extra.repeat(512) + marker + '<!--end--></opf:metadata>'));
    const input = await ownForm(env, bytes, field === 'title');
    const proto = Object.getPrototypeOf(parseXml('<root/>').documentElement);
    const original = proto.removeChild;
    let removals = 0;
    t.mock.method(proto, 'removeChild', function (node) {
      if (this.localName === 'metadata') removals++;
      return original.call(this, node);
    });
    const result = await makePreview({ ...parseDocumentLines(input), env });
    const manifest = Buffer.from(readZip(result.hwpx).get(hpf)).toString();
    assert.ok(manifest.includes('data-test="keep"'));
    assert.ok(manifest.includes('<!--start-->' + marker + '<!--end-->'));
    assert.deepEqual(result.reading.properties, { summary: meta.summary, keywords: meta.keywords });
    if (field === 'title') {
      assert.ok(manifest.includes('<opf:title>회의</opf:title>'));
      assert.equal((manifest.match(/<opf:title\b/gu) ?? []).length, 1);
    }
    assert.equal(removals, 0);
  });
}

test('SEC-17 the checked converter and convert command keep the specific size error', async t => {
  const bytes = await longFont();
  await assert.rejects(hwpxToDocx(bytes), limit);
  const result = await convertChecked(bytes, await readHwpxContent(bytes));
  assert.equal(result.docx, null);
  assert.equal(result.code, limit.code);
  assert.equal(result.message, limit.message);
  const dir = await temp(t);
  await writeFile(join(dir, 'input.hwpx'), bytes);
  const args = ['convert', 'input.hwpx', '--out', 'out.docx'];
  const response = await cli(dir, args);
  assert.equal(response.code, 8);
  assert.deepEqual(response.data.error, limit);
  const context = io(dir);
  assert.equal(await main(args, context), 8);
  assert.ok(context.stderr.text.includes(limit.message));
  assert.doesNotMatch(context.stderr.text, /두 파일|도구 오류/);
  assert.ok(!(await readdir(dir)).includes('out.docx'));
});

test('SEC-17 only the DOCX exceeds the limit, build preserves a usable HWPX draft and its reason', async t => {
  const dir = await temp(t);
  const env = envFor(dir);
  const lines = await ownForm(env, await longFont());
  const version = await buildVersion({ ...parseDocumentLines(lines), env });
  assert.equal(version.code, limit.code);
  assert.deepEqual(version.result.docxError, limit);
  assert.ok(version.result.reasons.includes(limit.message));
  assert.equal(version.result.final, false);
  const store = await openStore({ env });
  const folder = await store.save('testdoc1', { ...version, rev: 1 });
  const saved = JSON.parse(await readFile(join(folder, 'checks.json'), 'utf8'));
  assert.deepEqual(saved.docxError, limit);
  assert.equal(saved.final, false);
  const args = ['build', '-', '--out', 'docs', '--overwrite'];
  const built = await cli(dir, args, lines);
  assert.equal(built.code, 5);
  assert.equal(built.data.docx, null);
  assert.deepEqual(built.data.docxError, limit);
  assert.ok((await readHwpxContent(await readFile(built.data.hwpx))).content.length);
  const context = io(dir, lines);
  assert.equal(await main(args, context), 5);
  assert.equal(context.stderr.text.split(limit.message).length - 1, 1);
  assert.doesNotMatch(context.stderr.text, /두 파일|도구 오류/);
});

test('SEC-17 push, fetch, the page and a refused correction preserve the same limit reason', async t => {
  const server = await setup(t);
  const { dir, env, token, app, get, session } = server;
  const lines = await ownForm(env, await longFont());
  await writeState({ url: 'http://' + host + '/', port: 4220, instanceId: 'test', pid: process.pid,
    startedAt: 1, token }, env);
  const request = transport(app.handler);
  const api = await pageClient(server);
  const created = await cli(dir, ['push', '-', '--final'], lines, { request });
  assert.equal(created.code, 0);
  assert.deepEqual(created.data.docxError, limit);
  assert.ok(created.message.includes(limit.message));
  assert.equal(created.data.final, false);
  const { id } = created.data;
  const state = await pageState(api);
  assert.deepEqual(state.result.docxError, limit);
  assert.ok(state.result.reasons.includes(limit.message));
  assert.equal(state.result.urls.docx, null);
  const missing = await get('/api/docs/' + id + '/document.docx', await session());
  assert.equal(missing.status, 413);
  assert.deepEqual(missing.data().error, limit);
  const fetched = await cli(dir, ['fetch', '--doc', id, '--out', 'out'], '', { request });
  assert.equal(fetched.code, 5);
  assert.equal(fetched.data.docx, null);
  assert.deepEqual(fetched.data.docxError, limit);
  assert.ok(fetched.data.reasons.includes(limit.message));
  const context = Object.assign(io(dir), { request });
  assert.equal(await main(['fetch', '--doc', id, '--out', 'text'], context), 5);
  assert.equal(context.stderr.text.split(limit.message).length - 1, 1);
  const retry = await cli(dir, ['push', '--doc', id, '-', '--final'], ndjson(meta), { request });
  assert.equal(retry.code, 8);
  assert.deepEqual(retry.data.error, limit);
  const after = await pageState(api);
  assert.equal(after.rev, state.rev);
  assert.equal(after.error, limit.message);
});
