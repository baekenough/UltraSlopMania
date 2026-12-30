import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { appendFile, chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import { connect, pushLines } from '../../skills/ultra-ai-doc-maker/lib/server/push-client.mjs';
import { writeState } from '../../skills/ultra-ai-doc-maker/lib/server/state.mjs';
import { call, cli, clock, draft, envFor, model, secret, setup, temp, transport } from './helpers.mjs';
import { copySkill } from './logo-fixture.mjs';

const font = '/lib/fonts/files/NanumGothic-Regular.ttf';

test('N6 a shipped font is served only with the bytes of the list, and is checked once', async t => {
  const dir = await temp(t);
  const load = await copySkill(dir);
  const { createApp } = await load('server/http.mjs');
  const start = () => {
    const app = createApp({ getPort: () => 4220, instanceId: 'test', token: secret(), env: envFor(dir), clock: clock() });
    t.after(() => app.close());
    return url => call(app.handler, url, {});
  };
  const file = join(dir, 'skill', font);
  const good = await readFile(file);
  const get = start();
  assert.ok((await get(font)).bytes().equals(good));
  await appendFile(file, 'x');
  // The checked bytes stay. The changed file is not read again.
  assert.ok((await get(font)).bytes().equals(good));
  const later = start();
  const refused = await later(font);
  assert.deepEqual([refused.status, refused.data().error.code], [404, 'usage']);
  assert.ok(!('cache-control' in refused.headers) || refused.headers['cache-control'] === 'no-store');
  assert.equal((await later('/lib/fonts/files/NanumGothic-Bold.ttf')).status, 200);
  for (const name of ['OFL-NanumGothic.txt', 'toString', '../files.json', '', 'NanumGothic-Regular.ttf/x']) {
    assert.equal((await later('/lib/fonts/files/' + name)).status, 404, name);
  }
});

test('N7 build and prose refuse a repeated key before a file is made', async t => {
  const dir = await temp(t);
  const twice = '{"t":"para","id":"b2","text":"처음","te\\u0078t":"나중"}\n';
  const lines = model.replace('{"t":"end"}\n', twice + '{"t":"end"}\n');
  const number = lines.split('\n').indexOf(twice.trim()) + 1;
  for (const args of [['build', '-', '--out', 'out'], ['prose', '-']]) {
    const result = await cli(dir, args, lines);
    assert.deepEqual([result.code, result.data.error.code], [2, 'usage']);
    assert.ok(result.data.error.message.startsWith(number + '번째 줄'), result.data.error.message);
  }
  await writeFile(join(dir, 'model'), model);
  const done = '{"t":"done","portion":1,"read":3}\n';
  await writeFile(join(dir, 'good'), done);
  await writeFile(join(dir, 'twice'), done.replace('}', ',"read":4}'));
  for (const extra of [['--edit', 'twice'], ['--edit', 'good', '--confirm', 'twice']]) {
    const result = await cli(dir, ['build', 'model', '--out', 'out', ...extra]);
    assert.deepEqual([result.code, result.data.error.code], [2, 'usage']);
  }
  assert.ok(!existsSync(join(dir, 'out')));
  // A malformed line keeps its own message.
  const broken = await cli(dir, ['build', '-', '--out', 'out'], model.replace('{"t":"end"}', '{"t":"end","t":'));
  assert.equal(broken.data.error.code, 'model-invalid');
  assert.equal((await cli(dir, ['build', 'model', '--edit', 'good', '--out', 'out'])).code, 0);
});

test('N7 forms confirm refuses a repeated key and stores no map', async t => {
  const dir = await temp(t);
  const analysed = await cli(dir, ['forms', 'analyse', 'F0088', '--out', 'map.json']);
  assert.equal(analysed.code, 0, analysed.message);
  const text = await readFile(join(dir, 'map.json'), 'utf8');
  await writeFile(join(dir, 'twice.json'), text.replace('{', '{"form":"F0089",'));
  const result = await cli(dir, ['forms', 'confirm', 'twice.json', '--form', 'F0088']);
  assert.deepEqual([result.code, result.data.error.code], [2, 'usage']);
  assert.match(result.data.error.message, /두 번/);
  await writeFile(join(dir, 'broken.json'), text.slice(0, -5));
  assert.equal((await cli(dir, ['forms', 'confirm', 'broken.json', '--form', 'F0088'])).data.error.code, 'bad-file');
  assert.ok(!existsSync(join(dir, 'data/.maps')));
});

async function published(t) {
  const server = await setup(t);
  await writeState({ url: 'http://127.0.0.1:4220/', port: 4220, instanceId: 'test', token: server.token, pid: process.pid, startedAt: 1 }, server.env);
  return server;
}

test('a late health answer is asked for once more, a document is never made twice', async t => {
  const { app, env, dir } = await published(t);
  const answer = transport(app.handler);
  const late = () => Object.assign(new Error(), { code: 'no-server', late: true });
  const sent = [];
  let slow = new Set();
  let health = 0;
  const request = options => {
    if (options.path === '/api/health') {
      if (slow.has(++health)) return Promise.reject(late());
    } else sent.push(options.path.split('?')[0]);
    return answer(options);
  };
  await writeFile(join(dir, 'draft'), draft);
  // 1 finds the server, 2 stands before the new document, 4 before its lines.
  slow = new Set([1, 3, 5]);
  const made = await pushLines({ env, cwd: dir, file: 'draft', final: true, request });
  assert.deepEqual(sent.filter(path => path === '/api/docs').length, 1);
  assert.ok(sent.every(path => path === '/api/docs' || path.startsWith('/api/docs/' + made.id)));
  health = 0;
  slow = new Set([1, 2]);
  await assert.rejects(connect({ env, request }), { code: 'no-server' });
  assert.equal(health, 2);

  // A request that was sent and got no answer is not repeated.
  slow = new Set();
  sent.length = 0;
  const lost = options => options.path === '/api/docs' ? (sent.push(options.path), Promise.reject(late())) : request(options);
  await assert.rejects(pushLines({ env, cwd: dir, file: 'draft', request: lost }), { code: 'no-server' });
  assert.deepEqual(sent, ['/api/docs']);
});

test('the health check waits five seconds twice, a refused connection is not asked again', async t => {
  const { env } = await published(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let asked = 0;
  let refuse = false;
  const createRequest = () => {
    asked++;
    const req = new EventEmitter();
    req.destroy = error => { req.emit('error', error); req.emit('close'); };
    req.end = () => { if (refuse) req.destroy(Object.assign(new Error(), { code: 'ECONNREFUSED' })); };
    return req;
  };
  const turn = () => new Promise(resolve => setImmediate(resolve));
  const settle = async count => { for (let i = 0; i < 200 && asked < count; i++) await turn(); };
  let ended = false;
  const waiting = assert.rejects(connect({ env, createRequest }), { code: 'no-server' }).then(() => { ended = true; });
  await settle(1);
  t.mock.timers.tick(4999);
  await turn();
  assert.equal(asked, 1);
  t.mock.timers.tick(1);
  await settle(2);
  assert.deepEqual([asked, ended], [2, false]);
  t.mock.timers.tick(5000);
  await waiting;
  assert.equal(asked, 2);
  refuse = true;
  await assert.rejects(connect({ env, createRequest }), { code: 'no-server' });
  assert.equal(asked, 3);
});

test('N8 doctor says that others can read and change a shared folder, a private one gets no warning', async t => {
  const dir = await temp(t);
  const data = join(dir, 'data');
  await mkdir(data);
  await chmod(data, 0o777);
  const message = async extra => {
    const result = await cli(dir, ['doctor'], '', { env: { ...envFor(dir), ...extra } });
    return result.data.checks.find(item => item.name === 'data');
  };
  const refused = await message({});
  assert.deepEqual([refused.status, refused.code], ['fail', 'denied']);
  assert.match(refused.message, /읽고 바꿀 수 있습니다.*로고도 다른 그림으로/);
  const shared = await message({ UADM_DATA_SHARED: '1' });
  assert.equal(shared.status, 'ok');
  assert.match(shared.message, /읽고 바꿀 수 있으며, 저장한 로고도 다른 그림으로/);
  await chmod(data, 0o700);
  assert.equal((await message({})).message, '개인 폴더에 저장할 수 있습니다.');
});

test('N1 forms confirm says only for a connected folder that the form is needed again', async t => {
  const dir = await temp(t);
  await cli(dir, ['forms', 'analyse', 'F0088', '--out', 'map.json']);
  const confirm = extra => cli(dir, ['forms', 'confirm', 'map.json', '--form', 'F0088'], '', { env: { ...envFor(dir), ...extra } });
  const alone = await confirm({});
  assert.deepEqual([alone.code, alone.message], [0, '']);
  const shared = await confirm({ UADM_DATA_SHARED: '1' });
  assert.equal(shared.code, 0);
  assert.match(shared.message, /다음 대화에서는 서식 파일을 다시 주십시오/);
});
