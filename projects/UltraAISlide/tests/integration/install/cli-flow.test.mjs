// Runs the commands that SKILL.md tells an agent to use, with the example deck of spec-format.md.
// Real processes and a real local server, but only the host and mock engines and a temporary HOME.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { childEnv, exists, makeTempRoot, projectRoot, runNode } from './helpers.mjs';

const skill = path.join(projectRoot, 'skills/ultra-ai-slide');
const script = path.join(skill, 'scripts/ultra-ai-slide.mjs');
const servers = new Set();
let root;
let env;
let slides;
let outline;
let example;

const inRoot = (name) => path.join(root, name);
const readable = (html) => fs.readFileSync(html, 'utf8').replace(/<[^>]*>/g, '');
const cli = (...args) => runNode([script, ...args.map(String)], { cwd: root, env });

async function ok(...args) {
  const result = await cli(...args);
  assert.equal(result.code, 0, `${args[0]}: ${result.output}`);
  return result;
}

/** Asks the system for a free port. @returns {Promise<{port:number}|{denied:string}>} */
function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', (error) => {
      if (error.code === 'EPERM' || error.code === 'EACCES') resolve({ denied: error.code });
      else reject(error);
    });
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve({ port }));
    });
  });
}
const probe = await freePort();
const skip = probe.denied && `this environment does not allow listening on 127.0.0.1 (${probe.denied})`;

/** Starts `serve` and reads its JSON lines. */
function serve(...args) {
  const child = spawn(process.execPath, [script, 'serve', '--json', ...args.map(String)], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  servers.add(child);
  const lines = [];
  const waiting = [];
  let rest = '';
  let errors = '';
  let closed = false;
  const settle = () => {
    for (const item of [...waiting]) {
      const line = lines.find(item.wanted);
      if (!line && !closed) continue;
      waiting.splice(waiting.indexOf(item), 1);
      clearTimeout(item.timer);
      if (line) item.resolve(line);
      else item.reject(new Error(`serve ended early: ${errors}`));
    }
  };
  child.stdout.setEncoding('utf8').on('data', (text) => {
    const parts = (rest + text).split('\n');
    rest = parts.pop();
    lines.push(...parts.filter(Boolean).map((line) => JSON.parse(line)));
    settle();
  });
  child.stderr.setEncoding('utf8').on('data', (text) => { errors += text; });
  const ended = new Promise((resolve) => {
    child.on('close', (code) => {
      closed = true;
      servers.delete(child);
      settle();
      resolve(code);
    });
  });
  const next = (wanted) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no answer from serve: ${errors}`)), 15_000);
    waiting.push({ wanted, resolve, reject, timer });
    settle();
  });
  return {
    ready: () => next((line) => line.event === 'ready'),
    async stop(port, runId) {
      assert.equal((await ok('stop', '--run', runId, '--port', port)).stdout, 'stopped\n');
      assert.equal(await ended, 0);
    },
  };
}

before(() => {
  root = makeTempRoot();
  const home = inRoot('home');
  fs.mkdirSync(home);
  env = childEnv(home, { UAS_STATE_DIR: inRoot('state'), UAS_DATA_DIR: inRoot('data') });

  // Split the example into the files of host mode: the outline, and the content of each slide.
  const guide = fs.readFileSync(path.join(skill, 'references/spec-format.md'), 'utf8');
  const text = [...guide.matchAll(/```json\n([\s\S]*?)```/g)].map((match) => match[1]).find((block) => block.includes('"kind":"closing"'));
  example = inRoot('deck.ndjson');
  outline = inRoot('outline.ndjson');
  fs.writeFileSync(example, text);
  const head = [];
  const bodies = new Map();
  for (const line of text.trim().split('\n')) {
    const item = JSON.parse(line);
    if (item.t === 'slide') bodies.set(item.n, []);
    if (item.t === 'deck' || item.t === 'slide') head.push(line);
    else bodies.get([...bodies.keys()].at(-1)).push(line);
  }
  fs.writeFileSync(outline, `${[...head, '{"t":"end"}'].join('\n')}\n`);
  slides = [...bodies].map(([n, lines]) => {
    const file = inRoot(`slide-${n}.ndjson`);
    fs.writeFileSync(file, `${lines.join('\n')}\n`);
    return { n, file, lines };
  });
});
after(() => {
  for (const child of servers) child.kill('SIGKILL');
  fs.rmSync(root, { recursive: true, force: true });
});

test('build: the example deck is clean, and a wrong calculation is reported in fallbacks', async () => {
  const html = inRoot('build.html');
  const args = ['build', example, '--out', html, '--json'];
  const result = JSON.parse((await ok(...args, '--pptx', inRoot('build.pptx'))).stdout);
  assert.deepEqual(
    { ...result, html: undefined, pptx: undefined },
    { html: undefined, pptx: undefined, slides: slides.length, skipped: [], issues: [], fallbacks: [] },
  );
  assert.ok(exists(html) && exists(inRoot('build.pptx')));

  const before = fs.readFileSync(html);
  assert.equal((await cli(...args)).code, 2, 'an existing file must be refused');
  assert.deepEqual(fs.readFileSync(html), before);
  await ok(...args, '--overwrite');

  const wrong = inRoot('wrong.ndjson');
  fs.writeFileSync(wrong, fs.readFileSync(example, 'utf8').replace('"value":"60"', '"value":"80"'));
  const replaced = JSON.parse((await ok('build', wrong, '--out', inRoot('wrong.html'), '--json')).stdout);
  assert.deepEqual([replaced.slides, replaced.skipped, replaced.issues, replaced.fallbacks], [slides.length, [], [], [3]]);
});

describe('with a local server', { skip }, () => {
  const run = (id, port) => ['--run', id, '--port', port];
  const json = async (...args) => JSON.parse((await ok(...args)).stdout);
  const startHost = async (...args) => {
    const server = serve('--engine', 'host', '--port', (await freePort()).port, ...args);
    return { server, ready: await server.ready() };
  };
  const pushOutline = (port) => json('push', outline, '--outline', '--count', slides.length, '--port', port, '--json');
  const pushSlides = (id, port) => Promise.all(
    slides.map(({ n, file }) => json('push', file, '--slide', n, ...run(id, port), '--json')),
  );

  test('host mode: outline, one push per slide at the same time, fetch, and a correction', async () => {
    const { server, ready } = await startHost('--fresh');
    const { port } = ready;
    assert.deepEqual([ready.engine, ready.reused, ready.runId], ['host', false, null]);
    const { runId, ...counts } = await pushOutline(port);
    assert.deepEqual(counts, { accepted: slides.length + 2, skipped: 0, issues: [] });
    const pushed = await pushSlides(runId, port);
    pushed.forEach((result, index) => {
      assert.deepEqual(result, { accepted: slides[index].lines.length, skipped: 0, issues: [], runId });
    });

    const html = inRoot('host.html');
    const fetchDeck = ['fetch', ...run(runId, port), '--out'];
    assert.deepEqual(
      await json(...fetchDeck, html),
      { event: 'fetched', runId, out: html, pptx: null, slides: slides.length, fallbacks: [] },
    );
    assert.equal((await cli(...fetchDeck, html)).code, 2, 'an existing file must be refused');
    await ok(...fetchDeck, inRoot('host-pptx.html'), '--pptx', inRoot('host.pptx'));
    assert.ok(exists(inRoot('host.pptx')));

    const last = slides.at(-1);
    const corrected = inRoot('corrected.ndjson');
    fs.writeFileSync(corrected, `not json\n${last.lines.join('\n').replace('한 장 찍기', '사진 한 장 찍기')}\n`);
    const result = await json('push', corrected, '--slide', last.n, ...run(runId, port), '--json');
    assert.deepEqual([result.skipped, result.issues], [1, [{ line: 1, reason: 'not-json' }]]);
    await ok(...fetchDeck, html, '--overwrite');
    assert.match(readable(html), /사진\s*한\s*장\s*찍기/);
    await server.stop(port, runId);
  });

  test('a late push, finish or stop for run A leaves run B alone', async () => {
    const { server, ready: { port, url } } = await startHost('--fresh');
    const spec = async (id) => (await fetch(`${url}api/runs/${id}/spec.ndjson`)).text();
    const a = (await pushOutline(port)).runId;
    await pushSlides(a, port);
    const b = (await pushOutline(port)).runId;
    assert.notEqual(a, b);

    const late = inRoot('late.ndjson');
    fs.writeFileSync(late, slides[1].lines.join('\n').replace('월말마다', '뒤늦게'));
    const refuseAll = async () => {
      for (const args of [['push', late, '--slide', 2], ['push', '--finish'], ['stop']]) {
        const { code, output } = await cli(...args, ...run(a, port));
        assert.equal(code, 6, `${args[0]}: ${output}`);
      }
    };
    await refuseAll(); // while B is being written
    await pushSlides(b, port);
    const before = await spec(b);
    await refuseAll(); // after B is finished
    assert.equal(await spec(b), before);
    assert.ok(!before.includes('뒤늦게'));
    const html = inRoot('run-b.html');
    assert.deepEqual((await json('fetch', ...run(b, port), '--out', html)).fallbacks, []);
    // The earlier run is still available under its own id.
    assert.equal((await json('fetch', ...run(a, port), '--out', inRoot('run-a.html'))).runId, a);
    await server.stop(port, b);
  });

  test('live mode: two topics on one server, then a correction of the first deck after a restart', async () => {
    const topic = `Bob's "$(echo no)" \`경비\` 정산`;
    const file = inRoot('topic.txt');
    fs.writeFileSync(file, `${topic}\n`);
    const start = ['--engine', 'mock', '--topic-file', file, '--count'];
    const server = serve(...start, 3, '--port', (await freePort()).port);
    const ready = await server.ready();
    const { port, runId: first, deckDir } = ready;
    assert.deepEqual([ready.engine, ready.reused, ready.topic, ready.out], ['mock', false, topic, null]);
    const html = inRoot('live.html');
    const fetched = await json('fetch', ...run(first, port), '--out', html);
    assert.deepEqual([fetched.slides, fetched.fallbacks], [3, []]);

    const second = await json('serve', ...start, 4, '--json', '--port', port);
    assert.deepEqual([second.reused, second.port], [true, port]);
    assert.notEqual(second.runId, first);
    assert.equal((await json('fetch', ...run(second.runId, port), '--out', inRoot('second.html'))).slides, 4);

    // The second deck is the newest now. Only the id leads back to the first one.
    assert.equal((await cli('stop', ...run(first, port))).code, 6);
    await server.stop(port, second.runId);
    const again = await startHost('--run', first, '--data-dir', deckDir);
    assert.deepEqual([again.ready.runId, again.ready.out], [first, null]);
    const cover = inRoot('cover.ndjson');
    fs.writeFileSync(cover, slides[0].lines.join('\n'));
    await ok('push', cover, '--slide', 1, ...run(first, again.ready.port));
    const old = fs.readFileSync(html);
    const correctedFile = inRoot('live-2.html');
    const corrected = await json('fetch', ...run(first, again.ready.port), '--out', correctedFile);
    assert.deepEqual([corrected.slides, corrected.fallbacks], [3, []]);
    assert.match(readable(correctedFile), /받은\s*날/);
    assert.deepEqual(fs.readFileSync(html), old, 'the delivered file has changed');
    await again.server.stop(again.ready.port, first);
  });

  test('an unknown run id is refused', async () => {
    const { port } = await freePort();
    assert.equal((await cli('serve', '--engine', 'host', '--run', 'nope', '--json', '--port', port)).code, 2);
    assert.equal((await cli('fetch', ...run('nope', port), '--out', inRoot('nope.html'))).code, 6);
    assert.ok(!exists(inRoot('nope.html')));
  });
});
