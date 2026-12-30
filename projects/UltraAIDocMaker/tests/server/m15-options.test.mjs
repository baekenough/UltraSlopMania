import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { readZip } from '../../skills/ultra-ai-doc-maker/lib/adapters/zip.mjs';
import { parseModel } from '../../skills/ultra-ai-doc-maker/lib/core/parse.mjs';
import { DocError } from '../../skills/ultra-ai-doc-maker/lib/core/types.mjs';
import { proveLogo } from '../../skills/ultra-ai-doc-maker/lib/logo/proof.mjs';
import { saveLogo } from '../../skills/ultra-ai-doc-maker/lib/logo/store.mjs';
import { buildVersion } from '../../skills/ultra-ai-doc-maker/lib/make.mjs';
import { download } from '../../skills/ultra-ai-doc-maker/lib/net/download.mjs';
import { openStore } from '../../skills/ultra-ai-doc-maker/lib/server/store.mjs';
import { writeState } from '../../skills/ultra-ai-doc-maker/lib/server/state.mjs';
import { call, cli, envFor, io, model, ndjson, secret, setup, temp, transport } from './helpers.mjs';
import { city, copySkill, lines, mark } from './logo-fixture.mjs';

const register = (env, bytes = mark()) => saveLogo({ institution: city, bytes, name: '시.png', agreed: ['use', 'not-seal'] }, env);
const embedded = bytes => [...readZip(bytes).keys()].some(path => /^word\/fonts\/.*\.odttf$/.test(path));

test('M15 every command rejects a repeated singleton before opening input, contacting a server, or writing output', async t => {
  const dir = await temp(t);
  const commands = [
    'setup --yes --yes', 'doctor --deep --deep', 'build - --out a --out=b',
    'prose x --portion=1 --portion 2', 'check x --type letter --type=letter', 'convert x --out x.docx --embed-fonts --embed-fonts',
    'forms search x --limit 1 --limit=2', 'forms show F0001 --status x --status=y', 'forms fetch F0001 --json',
    'forms analyse x --out a --out=b', 'forms confirm x --form x --form y', 'exchange read x --out a --out b',
    'logo register x.png --institution x --agree --agree', 'logo show --institution x --institution=y',
    'logo remove --institution=x --institution y', 'logo find --institution x --institution x',
    'logo fetch --institution x --out a.png --out b.png', 'serve --no-save --no-save',
    'push --final --final', 'fetch --doc aaaaaaaa --out x --overwrite --overwrite', 'open --port=1 --port 1',
    'stop --port 1 --port=2', 'launch-config --port=1 --port=1', 'help --help --help',
    'build - --no-logo --no-logo --out x', 'push --no-logo --logo', 'build - --logo --no-logo --out x',
  ];
  let touched = false;
  const touch = () => { touched = true; throw new Error(); };
  for (const command of commands) {
    const result = await cli(dir, command.split(' '), '', {
      request: touch, setupRunner: touch, createServer: touch, logoRequest: touch,
      stdin: { [Symbol.asyncIterator]: touch },
    });
    assert.equal(result.data.error?.code, 'usage', command);
    assert.equal(result.code, 2);
  }
  assert.equal(touched, false);
  assert.deepEqual(await readdir(dir), []);
  for (const command of ['build', 'push', 'convert']) {
    const guide = (await cli(dir, ['help', command])).data.help;
    assert.match(guide, /--embed-fonts/);
    if (command !== 'convert') assert.match(guide, /--logo/);
  }
});

test('M15 no-logo on an unmarked revision persists across registration and edits until an explicit choice', async t => {
  const { dir, env, app, token, post, get } = await setup(t);
  await writeState({ url: 'http://127.0.0.1:4220/', port: 4220, instanceId: 'test', token, pid: process.pid, startedAt: 1 }, env);
  const run = (args, input) => cli(dir, ['push', ...args], input, { request: transport(app.handler) });
  const first = await run(['--final'], lines());
  assert.equal(first.data.logo.reason, 'none');
  const id = first.data.id;
  const args = ['--doc', id, '--final'];
  const base = '/api/docs/' + id;
  assert.equal((await run([...args, '--no-logo'])).data.logo.reason, 'left-out');
  await register(env);
  const changed = await run(args, ndjson({ t: 'doc', title: '도서관 운영 시간 안내' }));
  assert.equal(changed.data.logo.reason, 'left-out');
  const edited = await run(['--doc', id, '--edit'], ndjson({ t: 'done', portion: 1, read: changed.data.wording.places }));
  assert.equal(edited.data.logo.reason, 'left-out');
  assert.equal((await run([...args, '--logo'], 'not-json\n')).code, 2);
  const after = await run(args, ndjson({ t: 'doc', title: '도서관 운영 시간 정정' }));
  assert.equal(after.data.logo.reason, 'left-out');
  const enabled = await run([...args, '--logo', '--embed-fonts']);
  assert.equal(enabled.data.logo.used, true);
  assert.equal(embedded((await get(base + '/document.docx')).bytes()), true);
  assert.equal((await post(base + '/lines?logo=0&final=1')).data().logo.reason, 'left-out');
  assert.equal((await post(base + '/lines?logo=1&final=1')).data().logo.used, true);
  assert.equal(embedded((await get(base + '/document.docx')).bytes()), true);
});

test('M15 saved checks carry the complete logo result for every reason', async t => {
  const env = envFor(await temp(t));
  const store = await openStore({ env });
  const version = await buildVersion({ model: parseModel(model).model, env });
  const reasons = [null, 'none', 'left-out', 'type', 'damaged', 'place', 'not-placed'];
  for (const [rev, reason] of reasons.entries()) {
    const logo = { used: reason === null, institution: city, reason };
    await store.save('document', { ...version, rev, result: { ...version.result, logo } }, () => true);
  }
  await store.flush();
  const folders = await readdir(env.UADM_DATA_DIR);
  assert.equal(folders.length, reasons.length);
  for (const dir of folders) {
    const saved = JSON.parse(await readFile(join(env.UADM_DATA_DIR, dir, 'checks.json')));
    const reason = reasons[saved.rev];
    assert.deepEqual(saved.logo, { used: reason === null, institution: city, reason });
  }
});

test('M15 build and convert include fonts only when requested', async t => {
  const dir = await temp(t);
  const plain = await cli(dir, ['build', '-', '--out', 'plain'], model);
  assert.equal(embedded(await readFile(plain.data.docx)), false);
  const made = await cli(dir, ['build', '-', '--embed-fonts', '--out', 'embedded'], model);
  assert.equal(embedded(await readFile(made.data.docx)), true);
  const converted = await cli(dir, ['convert', plain.data.hwpx, '--embed-fonts', '--out', 'new.docx']);
  assert.equal(converted.data.equal, true);
  assert.equal(embedded(await readFile(converted.data.docx)), true);
});

test('M15 DOCX font override uses the exact revision and mark even after re-registration', async t => {
  const { post, get, env, session } = await setup(t);
  const user = await session();
  const logo = await register(env);
  assert.equal((await post('/api/docs', '{"host":true,"embedFonts":1}')).status, 400);
  const { id } = (await post('/api/docs', '{"host":true,"embedFonts":true}')).data();
  const base = '/api/docs/' + id;
  assert.equal((await post(base + '/lines?final=1', lines())).data().logo.used, true);
  const getDoc = query => get(base + '/document.docx' + query, user);
  const original = await getDoc('');
  assert.equal(embedded(original.bytes()), true);
  await register(env, mark(210, 170));
  const other = await getDoc('?embedFonts=0');
  assert.equal(other.status, 200);
  assert.equal(other.headers['x-uadm-rev'], original.headers['x-uadm-rev']);
  assert.equal(embedded(other.bytes()), false);
  const hwpx = (await get(base + '/document.hwpx', user)).bytes();
  assert.equal((await proveLogo(hwpx, other.bytes(), logo)).equal, true);
  assert.ok(original.bytes().equals((await getDoc('')).bytes()));
  for (const query of ['?embedFonts=maybe', '?embedFonts=0&embedFonts=1']) assert.equal((await getDoc(query)).status, 400);
  const fresh = (await post('/api/docs', '{"host":true}')).data().id;
  const target = '/api/docs/' + fresh;
  await post(target + '/lines?final=1', model);
  assert.equal(embedded((await get(target + '/document.docx?embedFonts=1', user)).bytes()), true);
  assert.equal(embedded((await get(target + '/document.docx', user)).bytes()), false);
});

test('M15 the page can fetch only the five bundled fonts with immutable caching', async t => {
  const { get } = await setup(t);
  const base = '/lib/fonts/';
  for (const name of ['NanumGothic-Regular', 'NanumGothic-Bold', 'NanumMyeongjo-Regular', 'NanumMyeongjo-Bold', 'GothicA1-Black']) {
    const url = base + 'files/' + name + '.ttf';
    const font = await get(url, {});
    assert.equal(font.status, 200);
    assert.equal(font.headers['content-type'], 'font/ttf');
    assert.match(font.headers['cache-control'], /max-age=31536000, immutable/);
    assert.ok(font.bytes().equals(await readFile(new URL('../../skills/ultra-ai-doc-maker' + url, import.meta.url))));
    assert.equal((await get(url, { origin: 'https://foreign.invalid' })).status, 403);
  }
  for (const path of ['names.mjs', 'outline.mjs']) assert.equal((await get(base + path, {})).status, 200);
  for (const path of ['table.mjs', 'files.json', 'files/Unknown.ttf', 'files/../names.mjs']) {
    const miss = await get(base + path, {});
    assert.equal(miss.status, 404);
    assert.equal(miss.headers['cache-control'], 'no-store');
  }
});

test('M15 damaged embedding font reports its own bad-file reason in CLI, push and download', async t => {
  const dir = await temp(t);
  const load = await copySkill(dir, [], {
    'fonts/table.mjs': "export * from './names.mjs'; export async function fontBytes() { return new Uint8Array(4); }\n",
  });
  const { main } = await load('server/cli.mjs');
  const { createApp } = await load('server/http.mjs');
  const token = secret();
  const env = envFor(dir);
  const app = createApp({ getPort: () => 4220, instanceId: 'test', token, env });
  t.after(() => app.close());
  const send = (url, body) => call(app.handler, url, {
    method: body === undefined ? 'GET' : 'POST', body, headers: { 'x-uadm-token': token },
  });
  const bad = data => {
    assert.equal(data.error.code, 'bad-file');
    assert.match(data.error.message, /트루타입 글꼴/);
  };
  const base = await cli(dir, ['build', '-', '--out', 'plain'], model);
  for (const args of [['build', '-', '--out', 'bad'], ['convert', base.data.hwpx, '--out', 'bad.docx']]) {
    const ctx = io(dir, model);
    assert.equal(await main([...args, '--embed-fonts', '--json'], ctx), 8);
    bad(JSON.parse(ctx.stdout.text));
  }
  const { id } = (await send('/api/docs', '{"host":true}')).data();
  const path = '/api/docs/' + id;
  assert.equal((await send(path + '/lines?final=1', model)).status, 200);
  bad((await send(path + '/document.docx?embedFonts=1')).data());
  bad((await send(path + '/lines?final=1&embedFonts=1', '')).data());
  assert.equal((await send(path + '/document.docx')).status, 200);
  assert.ok(!(await readdir(dir)).includes('bad.docx'));
});

test('M15 form download preserves a DocError from the injected request', async () => {
  const injected = new DocError('bad-file', '전송 오류');
  await assert.rejects(download('https://example.go.kr/file', {
    timeout: 30000, maxBytes: 20000000, request: async () => { throw injected; },
    failure: () => new Error(), tooLarge: () => new Error(),
  }), error => error === injected);
});
