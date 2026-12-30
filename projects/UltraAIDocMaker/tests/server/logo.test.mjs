import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readZip } from '../../skills/ultra-ai-doc-maker/lib/adapters/zip.mjs';
import { parseModel } from '../../skills/ultra-ai-doc-maker/lib/core/parse.mjs';
import { readHwpxContent } from '../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs';
import { proveLogo } from '../../skills/ultra-ai-doc-maker/lib/logo/proof.mjs';
import { loadLogo, saveLogo } from '../../skills/ultra-ai-doc-maker/lib/logo/store.mjs';
import { makeDocument } from '../../skills/ultra-ai-doc-maker/lib/make.mjs';
import { createSession } from '../../skills/ultra-ai-doc-maker/lib/server/session.mjs';
import { writeState } from '../../skills/ultra-ai-doc-maker/lib/server/state.mjs';
import { openStore } from '../../skills/ultra-ai-doc-maker/lib/server/store.mjs';
import { cli, clock, envFor, io, setup, temp, transport } from './helpers.mjs';
import { city, copySkill, entry, lines, mark, office, secretText } from './logo-fixture.mjs';
import { verdicts, writer } from './stubs/engine.mjs';

const agreed = ['use', 'not-seal'];
const register = (env, institution = city, bytes = mark()) => saveLogo({ institution, bytes, name: '우리.png', agreed }, env);
const make = (env, options, extra) => makeDocument({ model: parseModel(lines(options)).model, env, ...extra });
// Both containers carry the time at which they were made. Compare every part instead.
const parts = ({ hwpx, docx }) => [hwpx, docx].map(bytes => [...readZip(bytes)].map(([name, data]) => [name,
  Buffer.from(data).toString('latin1').replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z?/g, 'time')]));
const same = (a, b) => assert.ok(JSON.stringify(parts(a)) === JSON.stringify(parts(b)), 'files differ');
const record = async env => {
  const folder = join(env.UADM_DATA_DIR, '.logos');
  return join(folder, (await readdir(folder))[0]);
};

test('L6 letter and internal carry the mark of exactly this name, every other document is unchanged', async t => {
  const env = envFor(await temp(t));
  const types = ['letter', 'internal', 'report', 'plan', 'announcement', 'minutes', 'press'];
  const before = new Map();
  for (const type of types) {
    before.set(type, await make(env, { type }));
    const reason = ['letter', 'internal'].includes(type) ? 'none' : 'type';
    assert.deepEqual(before.get(type).logo, { used: false, institution: city, reason });
  }
  assert.ok(!existsSync(join(env.UADM_DATA_DIR, '.logos')));
  await register(env);
  const picture = await loadLogo(city, env);
  for (const type of types) {
    const old = before.get(type);
    const result = await make(env, { type });
    assert.equal(result.final, old.final);
    assert.deepEqual(result.reasons, old.reasons);
    if (!['letter', 'internal'].includes(type)) {
      assert.deepEqual(result.logo, { used: false, institution: city, reason: 'type' });
      same(result, old);
      continue;
    }
    assert.deepEqual(result.logo, { used: true, institution: city, reason: null });
    assert.deepEqual(proveLogo(result.hwpx, result.docx, picture), { equal: true, differences: [] });
    assert.deepEqual((await readHwpxContent(result.hwpx)).content, (await readHwpxContent(old.hwpx)).content);
    assert.deepEqual(result.findings.filter(f => f.rule === 'logo'), []);
    const without = await make(env, { type }, { logo: false });
    assert.deepEqual(without.logo, { used: false, institution: city, reason: 'left-out' });
    same(without, old);
  }
  for (const name of ['가온시의회', '가온시보건소', '가온']) {
    assert.deepEqual((await make(env, { institution: name })).logo, { used: false, institution: name, reason: 'none' });
  }
  assert.equal((await make(env, { institution: city.normalize('NFD') })).logo.used, true);
});

test('L6 a damaged record costs the mark, never the document', async t => {
  const env = envFor(await temp(t));
  const plain = await make(env);
  await register(env);
  const file = await record(env);
  const good = await readFile(file, 'utf8');
  for (const text of ['', '{', good.replace('"width":200', '"width":201'), good.slice(0, -40), good.replace(city, '해든군')]) {
    await writeFile(file, text);
    const result = await make(env);
    assert.deepEqual(result.logo, { used: false, institution: city, reason: 'damaged' });
    assert.equal(result.final, plain.final);
    same(result, plain);
    const [warning] = result.findings.filter(f => f.rule === 'logo');
    assert.deepEqual([warning.severity, warning.group], ['warning', 'help']);
    assert.match(warning.message, /로고 없이 만들었습니다/);
  }
});

test('L6 a mark that cannot be placed, proved or composed is left out with a warning', async t => {
  const dir = await temp(t);
  const env = envFor(dir);
  await register(env);
  const plain = await make(env, {}, { logo: false });
  const faults = {
    place: { 'hwpx/logo.mjs': "import { DocError } from '../core/types.mjs';\nexport function headCell() {}\n" +
      "export function placeLogo() { throw new DocError('hwpx-invalid', '로고를 넣을 자리를 찾지 못했습니다.'); }\n" },
    unproved: { 'logo/proof.mjs': 'export const proveLogo = () => ({ equal: false, differences: ["크기"] });\n' },
  };
  faults.throwing = { 'hwpx/logo.mjs': faults.place['hwpx/logo.mjs'].replace(/throw new DocError.*;/, 'throw new TypeError("x");') };
  for (const [name, replace] of Object.entries(faults)) {
    const load = await copySkill(join(dir, name), [], replace);
    const { makeDocument: broken } = await load('make.mjs');
    const result = await broken({ model: parseModel(lines()).model, env });
    assert.deepEqual(result.logo, { used: false, institution: city, reason: name === 'place' ? 'place' : 'not-placed' });
    assert.equal(result.final, plain.final);
    if (name !== 'place') {
      assert.equal(result.findings.find(f => f.rule === 'logo')?.message, '로고를 문서에 정확히 넣지 못해 로고 없이 만들었습니다.');
    }
    assert.ok(result.docx);
    same(result, plain);
    assert.ok(result.findings.some(f => ['logo', 'hwpx'].includes(f.rule) && f.message.includes('로고')));
  }
});

test('L6 L8 register needs both statements, refuses seals and names no file of the user', async t => {
  const dir = await temp(t);
  const file = join(dir, '김하늘-비밀.png');
  await writeFile(file, mark());
  const args = ['logo', 'register', file, '--institution', city];
  const seen = [];
  const run = async (...argv) => {
    const result = await cli(dir, argv);
    seen.push(JSON.stringify(result.data) + result.message);
    return result;
  };
  const asked = await run(...args);
  assert.deepEqual([asked.code, asked.data.error.code], [3, 'consent-needed']);
  assert.match(asked.data.error.message, /쓸 권한이 있습니다.*관인, 직인, 계인이나 서명이 아닙니다.*구별하지 못합니다.*--agree/);
  assert.ok(!existsSync(join(dir, 'data/.logos')));

  for (const [name, bytes, code, exit] of [
    ['가온시장 직인.png', mark(), 'human-only', 2], ['로고.gif', mark(), 'bad-file', 8],
    ['큰그림.png', Buffer.alloc(1_000_001), 'too-large', 8], ['글.png', Buffer.from('no picture'), 'bad-file', 8],
  ]) {
    await writeFile(join(dir, name), bytes);
    const result = await run('logo', 'register', join(dir, name), '--institution', city, '--agree');
    assert.deepEqual([result.code, result.data.error.code], [exit, code]);
  }
  assert.equal((await run('logo', 'register', join(dir, 'missing.png'), '--institution', city, '--agree')).data.error.code, 'bad-file');
  assert.equal((await run(...args, '--agree', '--source', 'https://www.example.com/')).data.error.code, 'usage');
  assert.deepEqual((await run('logo', 'show')).data, { logos: [] });

  const saved = await run(...args, '--agree');
  assert.equal(saved.code, 0);
  assert.deepEqual([saved.data.institution, saved.data.type, saved.data.width, saved.data.replaced], [city, 'png', 200, false]);
  assert.equal((await run(...args, '--agree')).data.replaced, true);
  const { logos: [shown] } = (await run('logo', 'show')).data;
  assert.equal(shown.sha256, saved.data.sha256);
  assert.ok(!('bytes' in shown));
  const stored = await readFile(await record(envFor(dir)), 'utf8');
  for (const text of [...seen, stored]) for (const word of ['김하늘', '비밀', '직인.png', dir, secretText]) assert.ok(!text.includes(word), word);
  assert.ok(!Buffer.from(JSON.parse(stored).data, 'base64').includes(secretText));
});

test('L6 show writes the cleaned picture, remove deletes one institution, wrong use is refused', async t => {
  const dir = await temp(t);
  const env = envFor(dir);
  await register(env);
  await register(env, '해든군', mark(100, 100));
  const out = await cli(dir, ['logo', 'show', '--institution', city, '--out', 'copy.jpg']);
  assert.equal(out.code, 0);
  assert.equal(out.data.file, join(dir, 'copy.png'));
  assert.deepEqual(out.data.logos.map(item => item.institution), [city]);
  assert.deepEqual(new Uint8Array(await readFile(out.data.file)), new Uint8Array((await loadLogo(city, env)).bytes));
  assert.equal((await cli(dir, ['logo', 'show', '--institution', city, '--out', 'copy.png'])).data.error.code, 'file-exists');
  assert.deepEqual((await cli(dir, ['logo', 'remove', '--institution', city])).data, { removed: true });
  assert.deepEqual((await cli(dir, ['logo', 'remove', '--institution', city])).data, { removed: false });
  assert.deepEqual((await cli(dir, ['logo', 'show'])).data.logos.map(item => item.institution), ['해든군']);
  for (const args of [
    ['logo'], ['logo', 'list'], ['logo', 'register', 'a.png'], ['logo', 'register', '--institution', city], ['logo', 'remove'],
    ['logo', 'find'], ['logo', 'fetch', '--institution', city], ['logo', 'fetch', '--institution', city, '--out', 'a.svg'],
    ['logo', 'show', '--out', 'a.png'], ['logo', 'find', '--institution', '가\u202e온시'], ['logo', 'find', '--institution', city, '해든군'],
    ['push', '--doc', 'aaaaaaaa', '--edit', '--no-logo'],
  ]) assert.deepEqual((({ code, data }) => [code, data.error.code])(await cli(dir, args)), [2, 'usage'], args.join(' '));
  const guide = (await cli(dir, ['help', 'logo'])).data.help;
  for (const text of ['logo register <그림.png|그림.jpg> --institution <기관명>', 'logo fetch', '권한이 있습니다', '1MB']) assert.ok(guide.includes(text), text);
  for (const command of ['build', 'push']) assert.match((await cli(dir, ['help', command])).data.help, /--no-logo/);
});

test('L6 build reports the mark, --no-logo leaves it out of one document', async t => {
  const dir = await temp(t);
  await register(envFor(dir));
  await writeFile(join(dir, 'a.ndjson'), lines());
  const used = await cli(dir, ['build', 'a.ndjson', '--out', 'one']);
  assert.deepEqual([used.code, used.data.logo], [0, { used: true, institution: city, reason: null }]);
  const without = await cli(dir, ['build', 'a.ndjson', '--out', 'two', '--no-logo']);
  assert.deepEqual([without.code, without.data.logo], [0, { used: false, institution: city, reason: 'left-out' }]);
  assert.ok((await readFile(used.data.hwpx)).length > (await readFile(without.data.hwpx)).length);
});

test('L11 find stays offline, fetch asks for one picture and stores no mark', async t => {
  const dir = await temp(t);
  const load = await copySkill(dir, [entry(city), entry('해든군', { file: null, access: 'script' })]);
  const { main } = await load('server/cli.mjs');
  const site = office();
  const run = async (...argv) => {
    const context = Object.assign(io(dir), { logoRequest: site.request });
    const code = await main([...argv, '--json'], context);
    return { code, data: JSON.parse(context.stdout.text) };
  };
  const found = await run('logo', 'find', '--institution', city);
  assert.deepEqual([found.data.name, found.data.fetchable, found.data.page], [city, true, entry(city).page]);
  assert.deepEqual((await run('logo', 'find', '--institution', '없는시')).data, { page: null });
  assert.equal(site.asked.length, 0);
  const fetched = await run('logo', 'fetch', '--institution', city, '--out', 'mark.jpg');
  assert.deepEqual([fetched.code, fetched.data.status, fetched.data.file], [0, 'fetched', join(dir, 'mark.png')]);
  assert.ok(!('bytes' in fetched.data));
  assert.deepEqual(site.asked, [entry(city).file]);
  assert.ok(!(await readFile(fetched.data.file)).includes(secretText));
  assert.deepEqual((await run('logo', 'show')).data, { logos: [] });
  const page = await run('logo', 'fetch', '--institution', '해든군', '--out', 'other.png');
  assert.deepEqual([page.code, page.data], [0, { status: 'page', page: entry(city).page, reason: 'page-only' }]);
  assert.ok(!existsSync(join(dir, 'other.png')));
  assert.equal(site.asked.length, 1);
  const args = ['logo', 'register', fetched.data.file, '--institution', city, '--source'];
  assert.equal((await run(...args, 'https://www.example.go.kr/other', '--agree')).data.error.code, 'usage');
  assert.equal((await run(...args, entry(city).page)).data.error.code, 'consent-needed');
  assert.equal((await run(...args, entry(city).page, '--agree')).data.source, entry(city).page);
});

test('L6 L8 push, fetch, a later correction and --no-logo on a finished document', async t => {
  const { dir, env, app, token } = await setup(t);
  await register(env);
  const request = transport(app.handler);
  const run = (args, input) => cli(dir, args, input, { request });
  await writeState({ url: 'http://127.0.0.1:4220/', port: 4220, instanceId: 'test', token, pid: process.pid, startedAt: 1 }, env);
  const first = await run(['push', '--final'], lines());
  assert.equal(first.code, 0, first.message);
  assert.equal(first.data.logo.used, true);
  const { id } = first.data;
  const fetched = await run(['fetch', '--doc', id, '--out', 'f1']);
  assert.deepEqual(fetched.data.logo, first.data.logo);
  const out = await run(['push', '--doc', id, '--final', '--no-logo'], '');
  assert.deepEqual(out.data.logo, { used: false, institution: city, reason: 'left-out' });
  const later = await run(['push', '--doc', id, '--final'], JSON.stringify({ t: 'para', id: 'b1', text: '도서관은 10:00에 문을 엽니다.' }) + '\n');
  assert.equal(later.data.logo.reason, 'left-out');
  const second = await run(['fetch', '--doc', id, '--out', 'f2']);
  assert.equal(second.data.logo.reason, 'left-out');
  assert.equal(second.data.rev, fetched.data.rev + 2);
});

test('L8 the engine, events, prompts and saved checks never see the mark', async t => {
  const dir = await temp(t);
  const env = envFor(dir);
  await register(env);
  const { sha256, bytes } = await loadLogo(city, env);
  const inputs = [];
  const text = '도서관 개방을 성공적으로 마쳤습니다.';
  const base = writer(lines({ text }),
    (part, send) => send(JSON.stringify({ t: 'fix', at: 'b1', rule: 'S01', text: '도서관 개방을 마쳤습니다.' }) + '\n' +
      JSON.stringify({ t: 'done', portion: part.portion, read: part.places.length }) + '\n'),
    null, (group, send) => send(verdicts([group])));
  const engine = { ...base };
  for (const stage of ['write', 'edit', 'judge']) engine[stage] = (input, ...rest) => { inputs.push(input); return base[stage](input, ...rest); };
  const events = [];
  const store = await openStore({ env });
  const doc = createSession({
    engine, store, env, clock: clock(), input: { request: '안내문을 써 주세요', type: 'letter', institution: city, form: null },
    emit: (type, data) => events.push([type, data]),
  });
  await doc.done;
  const { result } = doc.version();
  assert.equal(result.logo.used, true);
  assert.equal(inputs.length, 3);
  const private_ = [sha256, Buffer.from(bytes).toString('base64').slice(0, 60), '.logos'];
  for (const value of [inputs, events]) for (const word of private_) assert.ok(!JSON.stringify(value).includes(word));
  assert.ok(!/logo|로고/i.test(JSON.stringify(inputs)));
  const done = events.find(([type]) => type === 'doc.done')[1];
  assert.deepEqual(done.logo, { used: true, institution: city, reason: null });
  const folder = (await readdir(env.UADM_DATA_DIR)).find(name => !name.startsWith('.'));
  const read = name => readFile(join(env.UADM_DATA_DIR, folder, name), 'utf8');
  assert.deepEqual(JSON.parse(await read('checks.json')).logo, done.logo);
  assert.ok(!/logo|로고/i.test(await read('model.ndjson')));
  for (const name of ['checks.json', 'model.ndjson']) for (const word of private_) assert.ok(!(await read(name)).includes(word));
  for (const name of ['document.hwpx', 'document.docx']) assert.ok(!(await readFile(join(env.UADM_DATA_DIR, folder, name))).includes(secretText));
});
