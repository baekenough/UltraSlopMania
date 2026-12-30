// Adapted from UltraAISlide tests/server/cli.test.mjs and fetch.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, link, lstat, mkdir, readFile, readdir, symlink, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { Readable } from 'node:stream';
import { APP_ID, EXIT_CODES } from '../../skills/ultra-ai-doc-maker/lib/core/constants.mjs';
import { main } from '../../skills/ultra-ai-doc-maker/lib/server/cli.mjs';
import { cliProof, VERSION } from '../../skills/ultra-ai-doc-maker/lib/server/http.mjs';
import { readStates, removeState, writeState } from '../../skills/ultra-ai-doc-maker/lib/server/state.mjs';
import { readHwpxContent } from '../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs';
import { readDocxContent } from '../../skills/ultra-ai-doc-maker/lib/docx/content.mjs';
import { compareContent } from '../../skills/ultra-ai-doc-maker/lib/docx/parity.mjs';
import { loadForm } from '../../skills/ultra-ai-doc-maker/lib/forms/catalog.mjs';
import { parseModel } from '../../skills/ultra-ai-doc-maker/lib/core/parse.mjs';
import { verdicts, writer } from './stubs/engine.mjs';
import {
  cli, io, temp, envFor, secret, model, draft, fix, meta, body, fixed, ndjson, para, documentBytes,
  fakeServer, transport, until, clock, call, page,
} from './helpers.mjs';

function state() {
  return {
    url: 'http://127.0.0.1:4220/', port: 4220, instanceId: 'current', pid: process.pid,
    startedAt: 1, token: secret(),
  };
}

function health(state, challenge) {
  const { instanceId, token, port } = state;
  return { app: APP_ID, version: VERSION, instanceId, proof: cliProof(token, instanceId, port, challenge).toString('hex') };
}

test('A14 all section 12 errors map to the documented exit codes and safe Korean diagnostics', async t => {
  const dir = await temp(t);
  const current = state();
  await writeState(current, envFor(dir));
  const matrix = [
    'internal', 'usage file-exists model-invalid human-only',
    'not-set-up consent-needed npm-missing engine-missing not-logged-in engine-isolation limit',
    'denied', 'docx-lost-text not-equal hwpx-invalid',
    'no-server bad-code busy host-mode not-ready edit-done check-slow confirm-needed doc-mismatch',
    'form-unknown form-changed form-unavailable map-mismatch map-missing form-damaged', 'too-large bad-file',
  ];
  assert.equal(matrix.join(' ').split(' ').length, Object.keys(EXIT_CODES).length);
  for (const [i, line] of matrix.entries()) {
    for (const code of line.split(' ')) {
      const result = await cli(dir, ['open'], '', {
        async request({ path, challenge }) {
          if (path === '/api/health') return health(current, challenge);
          throw Object.assign(new Error('private diagnostic'), { code });
        },
      });
      assert.equal(result.code, i + 1, code);
      assert.equal(result.data.error.code, code);
      assert.match(result.message, /[가-힣]/);
      assert.doesNotMatch(result.message, /private diagnostic/);
    }
  }
  for (const code of ['EPERM', 'EACCES']) {
    const denied = await cli(dir, ['serve'], '', { createServer: fakeServer(code) });
    assert.equal(denied.code, 4);
    assert.match(denied.message, /build/);
    assert.equal((await cli(dir, ['stop'], '', {
      request() { throw Object.assign(new Error(), { code }); },
    })).code, 4);
  }
  for (const args of [['build', '-'], ['fetch', '--doc', '../bad', '--out', 'x'], ['serve', '--port', '0'],
    ['open', '--port', '65536'], ['push', '--edit'], ['push', '--doc', 'small'], ['serve', '--engine', 'wrong']]) {
    assert.equal((await cli(dir, args)).code, 2);
  }
});

test('A14 build, edit, check and convert without a server, equal content, safe names and refusal', async t => {
  const dir = await temp(t);
  const offline = { createServer: () => assert.fail('no server'), request: () => assert.fail('no HTTP') };
  await writeFile(join(dir, 'given'), '비공개 입력');
  await writeFile(join(dir, 'edits'), fix);
  const args = ['build', '-', '--out', '공백 폴더', '--name', '../계획', '--given', 'given', '--edit', 'edits'];
  const waiting = await cli(dir, args, model, offline);
  assert.equal(waiting.code, 6);
  await writeFile(join(dir, 'review'), verdicts(waiting.data.reviews));
  args.push('--confirm', 'review');
  const { code, data } = await cli(dir, args, model, offline);
  assert.equal(code, 0);
  assert.equal(data.final, true);
  assert.equal(basename(data.hwpx), '계획.hwpx');
  assert.deepEqual(data.edited, [{ at: 'b1', rule: 'S01', before: body, after: fixed }]);
  assert.ok(!JSON.stringify(data).includes('비공개 입력'));
  const before = await readHwpxContent(await readFile(data.hwpx));
  const after = await readDocxContent(await readFile(data.docx));
  assert.ok(compareContent(before, after).equal);
  assert.equal(before.properties.summary, meta.summary);
  assert.ok(JSON.stringify(after.content).includes(fixed));
  for (const file of [data.hwpx, data.docx]) {
    const checked = await cli(dir, ['check', file, '--institution', '가온시', '--type', 'report']);
    assert.equal(checked.code, 0);
    assert.ok(checked.data.untrusted.findings.some(hit => hit.rule === 'printed-text'));
  }
  const conversion = await cli(dir, ['convert', data.hwpx, '--out', 'converted.docx']);
  assert.equal(conversion.data.equal, true);
  assert.equal((await cli(dir, args, model)).code, 2);
  assert.equal((await cli(dir, [...args, '--overwrite'], model)).code, 0);
  const make = ['build', '-', '--out', '초안'];
  const open = await cli(dir, make, draft);
  assert.equal(open.code, 0);
  assert.equal(open.data.final, false);
  assert.match(open.data.hwpx, /-초안\.hwpx$/);
  assert.ok(open.data.reasons.includes('개방일'));
  assert.ok(!JSON.stringify((await readHwpxContent(await readFile(open.data.hwpx))).content).includes('초안'));
  const refused = await cli(dir, make, model + '{"t":"foot","approval":"노출 금지"}');
  assert.equal(refused.data.error.code, 'human-only');
  assert.ok(!JSON.stringify(refused).includes('노출 금지'));
  assert.equal((await cli(dir, make, 'bad')).data.error.code, 'model-invalid');
  assert.equal((await cli(dir, make, 'x'.repeat(2097153))).code, 8);
});

test('A14 setup without consent, doctor with offline doubles, deep attachment probe and strict startup', async t => {
  const dir = await temp(t);
  const env = { ...envFor(dir), UADM_RUNTIME_DIR: join(dir, 'missing') };
  const plan = await cli(dir, ['setup'], '', { env });
  assert.equal(plan.code, 3);
  assert.equal(plan.data.status, 'consent-needed');
  assert.deepEqual(await readdir(dir), []);
  assert.equal((await cli(dir, ['setup', '--yes'])).data.status, 'ready');
  let marker;
  const adapter = writer('', null, async (input, send) => {
    marker = input.request.split('\n@')[1];
    send('없음');
  });
  adapter.name = 'claude';
  const doctor = await cli(dir, ['doctor', '--engine', 'claude', '--deep'], '', { createEngine: () => adapter });
  assert.ok(doctor.data.checks.some(item => item.name === 'runtime' && item.status === 'ok'));
  assert.ok(doctor.data.checks.some(item => item.name === 'claude' && item.status === 'ok'));
  assert.ok(marker);
  await assert.rejects(lstat(marker), { code: 'ENOENT' });
  const denied = await cli(dir, ['doctor'], '', { createServer: fakeServer('EPERM') });
  assert.equal(denied.code, 4);
  const failed = await cli(dir, ['serve', '--engine', 'mock', '--strict-engine'], '', {
    createEngine: () => ({
      async start() { throw Object.assign(new Error(), { code: 'engine-isolation' }); },
      async stop() {},
    }),
  });
  assert.equal(failed.code, 3);
});

test('A14 forms search/show/fetch/analyse/confirm, hash guard, untrusted labels and own form pipeline', async t => {
  const dir = await temp(t);
  const catalogue = join(dir, 'catalogue');
  const entry = {
    id: 'F0001', name: '가온시\u202e' + '가'.repeat(350), institution: '가온시', kind: 'local',
    status: 'built', basis: '', type: '서식', format: 'hwpx',
  };
  await writeFile(catalogue, ndjson(entry));
  const search = await cli(dir, ['forms', 'search', '가온시', '--institution', '가온시', '--limit', '1'], '', { catalogue });
  assert.equal(search.data.untrusted.length, 1);
  assert.equal(search.data.untrusted[0].name.length, 300);
  const shown = await cli(dir, ['forms', 'show', entry.id], '', { catalogue });
  assert.equal(shown.code, 0);
  assert.doesNotMatch(shown.data.untrusted.name, /\u202e/);
  assert.equal((await cli(dir, ['forms', 'show', '../bad'])).code, 7);
  const file = '빈 서식.hwpx';
  await writeFile(join(dir, file), await documentBytes());
  const proposal = await cli(dir, ['forms', 'analyse', file, '--out', 'map.json']);
  assert.equal(proposal.code, 0);
  const { form: id, sha256 } = proposal.data.untrusted.map;
  const fetched = await cli(dir, ['forms', 'fetch', id]);
  assert.equal(fetched.code, 0);
  assert.equal(fetched.data.sha256, sha256);
  const confirm = ['forms', 'confirm', 'map.json', '--form', file];
  assert.equal((await cli(dir, confirm)).code, 0);
  await writeFile(join(dir, 'map.json'), JSON.stringify({ form: id, sha256: 'wrong' }));
  assert.equal((await cli(dir, confirm)).data.error.code, 'map-mismatch');
  const lines = ndjson({ t: 'doc', type: 'form', form: id, institution: '가온시', title: '입력 시험' }, { t: 'end' });
  const filled = await cli(dir, ['build', '-', '--out', '작성'], lines);
  assert.equal(filled.code, 0, filled.message);
  assert.ok(filled.data.hwpx && filled.data.docx);
});

test('A14 exchange read exposes foreign content only as data and saves sepFile as a plain text address', async t => {
  const dir = await temp(t);
  const encode = s => Buffer.from(s).toString('base64');
  const address = 'https://example.invalid/part';
  const xml = '<?xml version="1.0" encoding="UTF-8"?><pack><header/><contents>' +
    '<content content-type="sepFile" content-role="attach" filename="' + encode('link.html') + '">' +
    encode('<a href="' + address + '">열기</a>') + '</content>' +
    '<content content-type="sepFile" content-role="attach" filename="' + encode('other.html') + '">' +
    encode('<a href="' + address + '/2">열기</a>') + '</content></contents></pack>';
  await writeFile(join(dir, 'in.xml'), xml);
  const args = ['exchange', 'read', 'in.xml', '--out', 'parts'];
  const { code, data } = await cli(dir, args);
  assert.equal(code, 0);
  assert.equal(data.kind, 'pack');
  const name = data.untrusted.parts[0].name;
  assert.match(name, /\.txt$/);
  assert.equal(await readFile(join(dir, 'parts', name), 'utf8'), address);
  assert.equal(await readFile(join(dir, 'parts', data.untrusted.parts[1].name), 'utf8'), address + '/2');
  assert.equal((await cli(dir, args)).code, 2);
});

test('A14 launch-config creates and merges a project config, preserves unrelated entries and refuses aliases', async t => {
  const dir = await temp(t);
  const args = ['launch-config', '--port', '4321'];
  const run = () => cli(dir, args);
  assert.equal((await run()).data.status, 'created');
  const path = join(dir, '.claude', 'launch.json');
  const original = JSON.parse(await readFile(path));
  assert.equal(original.configurations[0].port, 4321);
  assert.match(original.configurations[0].runtimeArgs[0], /ultra-ai-doc-maker\.mjs$/);
  assert.equal((await run()).data.status, 'unchanged');
  await writeFile(path, JSON.stringify({ configurations: [{ name: 'previous' }] }));
  assert.equal((await run()).data.status, 'merged');
  assert.equal(JSON.parse(await readFile(path)).configurations[0].name, 'previous');
  for (const raw of ['//comment\n{}', '{"configurations":true}']) {
    await writeFile(path, raw);
    assert.equal((await run()).data.status, 'manual');
    assert.equal(await readFile(path, 'utf8'), raw);
  }
  const alias = await temp(t);
  await mkdir(join(alias, '.claude'));
  await symlink(path, join(alias, '.claude', 'launch.json'));
  assert.equal((await cli(alias, args)).data.status, 'manual');
});

test('A15 state permissions, owner, PID, hard links and instance verification before every secret', async t => {
  const dir = await temp(t);
  const env = envFor(dir);
  const current = state();
  const file = join(env.UADM_STATE_DIR, 'current.json');
  await writeState(current, env);
  await writeState({ ...current, instanceId: 'dead', pid: 2147483647 }, env);
  await symlink(file, join(env.UADM_STATE_DIR, 'alias.json'));
  assert.equal((await lstat(env.UADM_STATE_DIR)).mode & 0o777, 0o700);
  assert.equal((await lstat(file)).mode & 0o777, 0o600);
  assert.deepEqual((await readStates(env)).map(s => s.instanceId), ['current']);
  for (const valid of [0, 1]) {
    let reads = 0;
    let sent = false;
    const result = await cli(dir, ['stop'], '', {
      async request({ token, challenge }) {
        if (token) sent = true;
        return { ...health(current, challenge), instanceId: ++reads <= valid ? 'current' : 'different' };
      },
    });
    assert.equal(result.code, 6);
    assert.equal(sent, false);
  }
  await chmod(file, 0o644);
  assert.equal((await readStates(env)).length, 0);
  await chmod(file, 0o600);
  await link(file, join(dir, 'hard'));
  assert.equal((await readStates(env)).length, 0);
  await removeState('current', env);
  await chmod(env.UADM_STATE_DIR, 0o755);
  await assert.rejects(writeState(current, env));
});

async function service(t, args, extra = {}) {
  // Stop the fake service before temp() removes its discovery file.
  let stop;
  t.after(() => stop?.());
  const dir = await temp(t);
  let handler;
  const context = Object.assign(io(dir), {
    createServer: fakeServer(null, fn => { handler = fn; }), clock: clock(),
  }, extra);
  const task = main(['serve', '--json', ...args], context);
  await until(() => context.stdout.text.length > 0);
  const output = () => context.stdout.text.trim().split('\n').map(row => JSON.parse(row));
  if (output()[0].event !== 'ready') throw new Error('Service failed to start');
  const request = transport(handler);
  const run = (argv, input, changes) => cli(dir, argv, input, { request, ...changes });
  stop = async () => {
    if ((await readStates(context.env)).length) await run(['stop']);
    await task;
  };
  return { dir, output, run, context, handler, task, request };
}

test('A14 A15 A21 serve, open, host push, chunked UTF-8, edit, revision change during fetch and stop', async t => {
  const { run, dir, output, task, context, request } = await service(t, ['--engine', 'host']);
  assert.equal(output()[0].engine, 'host');
  const linkResult = await run(['open']);
  assert.ok(linkResult.data.link.endsWith('/#c=' + linkResult.data.code));
  const given = '비공개 원문에서만 쓰는 표현';
  await writeFile(join(dir, 'given'), given);
  const bytes = Buffer.from(model.replaceAll('\n', '\r\n').trimEnd());
  const input = Readable.from(Array.from(bytes, byte => Buffer.from([byte])));
  const pushed = await run(['push', '-', '--given', 'given', '--final'], input);
  assert.equal(pushed.code, 0, pushed.message);
  const { id, accepted, places } = pushed.data;
  assert.deepEqual(pushed.data.wording, { state: 'unchecked', reason: 'chat', read: 0, places: 3 });
  assert.equal(accepted, 4);
  assert.equal(places[0].at, 'b1');
  const edit = ['push', '--doc', id, '--edit'];
  const waiting = await run(edit, fix);
  assert.equal(waiting.code, 6);
  const confirmed = await run(['push', '--doc', id, '--confirm'], verdicts(waiting.data.reviews));
  assert.equal(confirmed.data.edited[0].after, fixed);
  assert.equal((await run(edit, fix)).data.error.code, 'edit-done');
  let downloads = 0;
  const result = await run(['fetch', '--doc', id, '--out', '다운로드', '--wait', '0'], '', {
    request: async options => {
      if (options.path.endsWith('document.docx') && ++downloads === 1) {
        const update = await run(['push', '--doc', id, '--final'], ndjson(para('도서관 3곳을 엽니다.')));
        assert.equal(update.code, 0);
      }
      return request(options);
    },
  });
  assert.equal(result.code, 0);
  assert.equal(downloads, 2);
  assert.deepEqual(result.data.wording, pushed.data.wording);
  const first = await readHwpxContent(await readFile(result.data.hwpx));
  const second = await readDocxContent(await readFile(result.data.docx));
  assert.ok(compareContent(first, second).equal);
  assert.match(JSON.stringify(first.content), /3곳/);
  const states = await readStates(context.env);
  const secrets = [given, states[0].token, output()[0].code, linkResult.data.code];
  for (const value of secrets) {
    assert.ok(!context.stderr.text.includes(value) && !JSON.stringify(output().slice(1)).includes(value));
  }
  assert.equal((await run(['stop'])).code, 0);
  assert.equal(await task, 0);
  assert.equal((await readStates(context.env)).length, 0);
  const folders = await readdir(context.env.UADM_DATA_DIR);
  assert.equal(folders.length, 3);
  for (const folder of folders) {
    const path = join(context.env.UADM_DATA_DIR, folder);
    assert.equal((await lstat(path)).mode & 0o777, 0o700);
    assert.deepEqual((await readdir(path)).sort(), ['checks.json', 'document.docx', 'document.hwpx', 'model.ndjson']);
    for (const name of await readdir(path)) {
      const file = join(path, name);
      assert.equal((await lstat(file)).mode & 0o777, 0o600);
      const bytes = await readFile(file);
      for (const value of secrets) assert.ok(!bytes.includes(value));
    }
  }
  const checks = JSON.parse(await readFile(join(context.env.UADM_DATA_DIR, folders.sort()[1], 'checks.json')));
  assert.deepEqual(Object.keys(checks).sort(),
    'edited final findings fixes human kept logo questions reasons rejected rev wording'.split(' '));
  assert.deepEqual(checks.wording, { state: 'checked', reason: null, read: 3, places: 3 });
  assert.equal(checks.edited[0].after, fixed);
  assert.equal(output().at(-1).rev, result.data.rev);
});

test('A15 A21 serve --no-save --no-edit with mock, session stream and retrieval by token', async t => {
  const { dir, handler, output, run, task } = await service(t, ['--no-save', '--no-edit', '--engine', 'mock']);
  const login = await call(handler, '/api/session', {
    headers: page, method: 'POST', body: JSON.stringify({ code: output()[0].code }),
  });
  const headers = { ...page, 'x-uadm-session': login.data().session };
  const stream = await call(handler, '/api/events', { headers });
  const started = await call(handler, '/api/docs', {
    headers, method: 'POST', body: JSON.stringify({ request: '도서관 개방' }),
  });
  assert.equal(started.status, 202);
  const { id } = started.data();
  await until(() => output().at(-1).event === 'done');
  assert.ok(!stream.events().some(event => event.type.startsWith('edit.')));
  assert.equal((await run(['fetch', '--doc', id, '--out', '복사본'])).code, 0);
  assert.equal((await run(['stop'])).code, 0);
  assert.equal(await task, 0);
  assert.ok(!(await readdir(dir)).includes('data'));
});

test('1, 5, 6 and 9: chat retries after 65 seconds, reports validation details, and answers a question via push', async t => {
  const { run, context, output, handler } = await service(t, ['--no-save']);
  const initial = await run(['push', '-'], draft);
  const id = initial.data.id;
  assert.match(initial.message, /30분/);
  context.clock.tick(65000);
  const push = ['push', '-', '--doc', id, '--final'];
  const wrong = await run(push, ndjson({ t: 'item', id: 'c1', level: 1, txt: '지원' }));
  assert.equal(wrong.code, 2);
  assert.equal(wrong.data.refused.length, 1);
  assert.equal((await run(push, '\n')).code, 2);
  const again = await run(push, ndjson(para('개방 안내', 'c1')));
  assert.equal(again.code, 0, again.message);
  assert.equal(output().at(-1).final, false);
  const broken = await run(push, ndjson(para('[[q:unpaired]]', 'c1')));
  assert.equal(broken.code, 2);
  assert.match(broken.data.error.message, /body\[1\].*c1/);
  const answer = await run(push, ndjson({ t: 'answer', id: 'date', value: '2027. 4. 9.' }));
  assert.equal(answer.code, 0, answer.message);
  assert.equal(output().at(-1).final, true);
  const login = await call(handler, '/api/session', {
    headers: page, method: 'POST', body: JSON.stringify({ code: output()[0].code }),
  });
  const headers = { ...page, 'x-uadm-session': login.data().session };
  const saved = (await call(handler, '/api/docs/' + id + '/model.ndjson', { headers })).text();
  assert.match(saved, /2027\. 4\. 9\./);
  assert.match(saved, /개방 안내/);
  assert.doesNotMatch(saved, /\[\[q:|지원/);
  const invalid = await run(push, ndjson({ t: 'answer', id: 'date', value: '내일' }));
  assert.equal(invalid.data.refused[0].reason, 'question-not-found');
});

test('2 and 9: push confirmation is scoped to the form and institution, and answers update form fields', async t => {
  const { run, context, request } = await service(t, ['--no-save']);
  const { entry } = await loadForm({ id: 'F0088', env: context.env });
  const input = ndjson({ t: 'doc', type: 'form', institution: '가온시', title: '배정', form: entry.id },
    { t: 'value', key: 'budget', value: '[[q:budget]]' },
    { t: 'question', id: 'budget', label: '예산', ask: '얼마입니까?' }, { t: 'end' });
  const blocked = await run(['push', '-', '--final'], input);
  assert.equal(blocked.code, 7);
  assert.ok(blocked.message.includes(entry.institution));
  assert.match(blocked.message, /가온시/);
  const ok = await run(['push', '-', '--final', '--allow-other-institution'], input);
  assert.equal(ok.code, 0, ok.message);
  const { id } = ok.data;
  const push = ['push', '-', '--doc', id, '--final'];
  const answered = await run(push, ndjson({ t: 'answer', id: 'budget', value: '10,000원' }));
  assert.equal(answered.code, 0, answered.message);
  const changed = ndjson({ t: 'doc', institution: '해든군' });
  const denied = await run(push, changed);
  assert.equal(denied.code, 7);
  assert.match(denied.message, /해든군/);
  const get = async () => {
    const [{ token }] = await readStates(context.env);
    const res = await request({ path: '/api/docs/' + id + '/model.ndjson', token, binary: true });
    return parseModel(res.bytes).model;
  };
  const saved = await get();
  assert.equal(saved.institution.name, '가온시');
  assert.equal(saved.form.values.budget, '10,000원');
  assert.deepEqual(saved.questions, []);
  assert.equal((await run([...push, '--allow-other-institution'], changed)).code, 0);
  assert.equal((await get()).institution.name, '해든군');
});

test('7: built-in mock fills the approved upload and preserves human-only fields, original text and parity', async t => {
  const { handler, output, context } = await service(t, ['--no-save', '--engine', 'mock']);
  const post = (path, body, headers) => call(handler, path, { method: 'POST', body, headers });
  const login = await post('/api/session', JSON.stringify({ code: output()[0].code }), page);
  const headers = { ...page, 'x-uadm-session': login.data().session };
  const stream = await call(handler, '/api/events', { headers });
  const source = await loadForm({ id: 'F0088', env: context.env });
  const upload = await post('/api/forms/own', source.hwpx, {
    ...headers, 'x-uadm-name': encodeURIComponent('비공개파일.hwpx'), 'content-type': 'application/octet-stream',
  });
  const { id, sha256, fields } = upload.data();
  assert.match(id, /^own-/);
  assert.ok(fields.some(field => field.goesIn === '글'));
  const approval = await post('/api/forms/' + id + '/confirm', JSON.stringify({ sha256 }), headers);
  assert.equal(approval.status, 204);
  const input = { type: 'form', form: id, institution: '가온시', request: '비공개 요청 문장' };
  const created = await post('/api/docs', JSON.stringify(input), headers);
  assert.equal(created.status, 202);
  const base = '/api/docs/' + created.data().id + '/';
  await until(() => ['doc.done', 'doc.error'].includes(stream.events().at(-1)?.type));
  const last = stream.events().at(-1);
  assert.equal(last.type, 'doc.done', last.data.message);
  const get = file => call(handler, base + file, { headers });
  const saved = parseModel((await get('model.ndjson')).text()).model;
  assert.equal(saved.form.id, id);
  assert.ok(Object.keys(saved.form.values).length > 0);
  for (const field of fields.filter(item => item.goesIn === '사람이 채울 곳')) {
    assert.ok(!Object.hasOwn(saved.form.values, field.key));
  }
  assert.doesNotMatch(stream.text(), /비공개파일|비공개 요청 문장/);
  const hwpx = await readHwpxContent((await get('document.hwpx')).bytes());
  const docx = await readDocxContent((await get('document.docx')).bytes());
  assert.ok(compareContent(hwpx, docx).equal);
  assert.match(JSON.stringify(hwpx.content), /예시/);
  assert.ok(JSON.stringify(hwpx.content).includes(source.entry.institution));
});
