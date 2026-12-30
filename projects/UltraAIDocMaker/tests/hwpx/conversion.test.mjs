import test from 'node:test';
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PassThrough } from 'node:stream';
import { createDeflateRaw } from 'node:zlib';
import { hwpToHwpx, markdownToHwpx } from '../../skills/ultra-ai-doc-maker/lib/adapters/kordoc.mjs';
import { loadDependency, runtimeStatus } from '../../skills/ultra-ai-doc-maker/lib/setup/runtime.mjs';
import { writeZip } from '../../skills/ultra-ai-doc-maker/lib/adapters/zip.mjs';

const signature = Buffer.from('d0cf11e0a1b11ae1', 'hex');

// Capture the options at the actual dependency boundary without launching an
// office application or allocating hundreds of MiB in the memory test.
function runConverter(t, busy) {
  const dir = mkdtempSync(join(tmpdir(), 'uadm-convert-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const pkg = join(dir, 'node_modules', 'kordoc');
  mkdirSync(join(pkg, 'dist'), { recursive: true });
  writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: 'kordoc', version: '4.26.30', type: 'module' }));
  writeFileSync(join(pkg, 'dist', 'index.js'), `
    import { writeFileSync } from 'node:fs';
    export function convertToHwpx(bytes, options) {
      if (${busy}) {
        writeFileSync('busy', '');
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1800);
        writeFileSync('returned', '');
      }
      return { data: Buffer.from(JSON.stringify(options ?? null)) };
    }
  `);
  const preload = join(dir, 'usage.mjs');
  writeFileSync(preload, `
    import { existsSync } from 'node:fs';
    const rss = process.memoryUsage.rss;
    process.memoryUsage.rss = () => existsSync('busy') ? 768 * 1024 * 1024 + 1 : rss();
  `);
  const worker = fileURLToPath(new URL('../../skills/ultra-ai-doc-maker/lib/adapters/convert-child.mjs', import.meta.url));
  const result = childProcess.spawnSync(process.execPath,
    ['--max-old-space-size=512', '--import', pathToFileURL(preload).href, worker], {
      input: signature, cwd: dir, timeout: 8000, env: { UADM_RUNTIME_DIR: dir, KORDOC_OFFLINE: '1' },
    });
  assert.ifError(result.error);
  return { result, dir };
}

test('SEC-08: the child pins the internal kordoc engine on the actual conversion call', t => {
  const { result } = runConverter(t, false);
  assert.equal(result.status, 0);
  assert.deepEqual(JSON.parse(result.stdout), { engine: 'kordoc' });
});

test('SEC-09: an RSS excess terminates a busy converter before it returns any output', async t => {
  const { result, dir } = runConverter(t, true);
  assert.ok(existsSync(join(dir, 'busy')));
  assert.equal(result.status, 8);
  assert.equal(existsSync(join(dir, 'returned')), false);
  assert.equal(result.stdout.length, 0);
  mockChild(t, child => child.emit('close', 8, null));
  await assert.rejects(hwpToHwpx(signature), { code: 'too-large' });
});

function intercept(t, spawn) {
  const fake = t.mock.method(childProcess, 'spawn', spawn);
  syncBuiltinESMExports();
  t.after(() => {
    fake.mock.restore();
    syncBuiltinESMExports();
  });
  return fake;
}

function mockChild(t, produce) {
  const child = new EventEmitter();
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.kill = t.mock.fn(signal => child.emit('close', null, signal));
  child.stdin.once('data', input => {
    assert.deepEqual(input, signature);
    queueMicrotask(() => produce(child));
  });
  intercept(t, () => child);
  return child;
}

test('A5: size and CFB signature are checked before spawning', async t => {
  const calls = intercept(t, () => assert.fail());
  await assert.rejects(hwpToHwpx(new Uint8Array(20_000_001)), { code: 'too-large' });
  await assert.rejects(hwpToHwpx(signature.subarray(0, 7)), { code: 'bad-file' });
  await assert.rejects(hwpToHwpx(new Uint8Array(16)), { code: 'bad-file' });
  assert.equal(calls.mock.callCount(), 0);
});

test('A5: same Node, fixed heap, minimal environment and a hard deadline for an endless child', async t => {
  const spawn = childProcess.spawn;
  let child;
  const realTimer = globalThis.setTimeout;
  const delays = [];
  t.mock.method(globalThis, 'setTimeout', (fn, ms, ...args) => {
    delays.push(ms);
    return realTimer(fn, ms === 30_000 ? 150 : ms, ...args);
  });
  const calls = intercept(t, (command, args, options) => {
    child = spawn(command, [args[0], '-e', 'process.stdin.resume(); setInterval(() => {}, 1000)'], options);
    return child;
  });
  await assert.rejects(hwpToHwpx(signature), { code: 'too-large' });
  const [command, args, options] = calls.mock.calls[0].arguments;
  assert.equal(command, process.execPath);
  assert.equal(args[0], '--max-old-space-size=512');
  assert.match(args[1], /convert-child\.mjs$/);
  assert.deepEqual(options.env, { UADM_RUNTIME_DIR: runtimeStatus().dir, KORDOC_OFFLINE: '1' });
  assert.deepEqual(options.stdio, ['pipe', 'pipe', 'ignore']);
  assert.ok(delays.includes(30_000));
  assert.equal(child.signalCode, 'SIGKILL');
});

test('A5: heap abort and oversized stdout yield safe limit errors', async t => {
  await t.test('heap abort', async t => {
    mockChild(t, child => child.emit('close', null, 'SIGABRT'));
    await assert.rejects(hwpToHwpx(signature), { code: 'too-large' });
  });
  await t.test('output ceiling', async t => {
    const child = mockChild(t, child => {
      const chunk = Buffer.alloc(1_000_000);
      for (let i = 0; i < 101; i++) child.stdout.emit('data', chunk);
    });
    await assert.rejects(hwpToHwpx(signature), { code: 'too-large' });
    assert.deepEqual(child.kill.mock.calls[0].arguments, ['SIGKILL']);
  });
});

test('A5: child diagnostics are not returned to the caller', async t => {
  mockChild(t, child => child.emit('error', new Error('child diagnostic')));
  await assert.rejects(hwpToHwpx(signature), error =>
    error.code === 'bad-file' && !error.message.includes('diagnostic') && !error.cause);
});

for (const error of ['too-large', 'bad-file']) {
  test('A5: converted ZIP and XML are checked for ' + error, async t => {
    const zip = writeZip(new Map([
      ['mimetype', Buffer.from('application/hwp+zip')],
      ['Contents/header.xml', Buffer.from('<head/>')],
      ['Contents/section0.xml', Buffer.from('<sec/>')],
      ['Contents/content.hpf', Buffer.from('<broken>')],
    ]));
    if (error === 'too-large') {
      const view = new DataView(zip.buffer, zip.byteOffset, zip.length);
      view.setUint16(zip.length - 12, 5001, true);
    }
    mockChild(t, child => {
      child.stdout.emit('data', zip);
      child.emit('close', 0, null);
    });
    await assert.rejects(hwpToHwpx(signature), { code: error });
  });
}

async function largeSection() {
  // Supply 301 MiB incrementally so the test itself only holds one input chunk.
  const deflater = createDeflateRaw();
  const chunks = [];
  const block = Buffer.alloc(1024 * 1024);
  deflater.on('data', chunk => chunks.push(chunk));
  for (let i = 0; i < 301; i++) {
    await new Promise((resolve, reject) => deflater.write(block, err => err ? reject(err) : resolve()));
  }
  await new Promise(resolve => {
    deflater.once('end', resolve);
    deflater.end();
  });
  return Buffer.concat(chunks);
}

test('A5: a synthetic HWP with a 301 MiB body stream cannot become a partial document', async () => {
  const module = await loadDependency('@rhwp/core');
  const wasm = readFileSync(join(runtimeStatus().dir, 'node_modules/@rhwp/core/rhwp_bg.wasm'));
  module.initSync({ module: wasm });
  // Reserve a contiguous body stream in our own in-memory rhwp fixture.
  let seed = 1;
  function syllable() {
    seed = seed * 16807 % 2147483647;
    return String.fromCharCode(0xac00 + seed % 11172);
  }
  const paragraphs = Array.from({ length: 200 }, () => Array.from({ length: 1000 }, syllable).join(''));
  const { bytes } = await markdownToHwpx(paragraphs.join('\n\n'));
  const doc = new module.HwpDocument(bytes);
  const hwp = Buffer.from(doc.exportHwp());
  doc.free();
  const section = hwp.indexOf(Buffer.from('Section0', 'utf16le'));
  assert.equal(section, 1024);
  const start = (1 + hwp.readUInt32LE(section + 116)) * 512;
  const stream = await largeSection();
  assert.ok(hwp.readUInt32LE(section + 120) >= stream.length);
  stream.copy(hwp, start);
  hwp.writeUInt32LE(stream.length, section + 120);
  await assert.rejects(hwpToHwpx(hwp), { code: 'too-large' });
});

test('Fix2: HWP 3.0 gives instructions for saving as HWPX in Hangul without starting conversion', async t => {
  const fake = intercept(t, () => assert.fail());
  const old = Buffer.concat([Buffer.from('HWP Document File V3.00 '), Buffer.from([26, 1, 2, 3, 4, 5])]);
  await assert.rejects(hwpToHwpx(old), error =>
    error.code === 'bad-file' && /3\.0/.test(error.message) && /한글.*HWPX.*저장/.test(error.message));
  assert.equal(fake.mock.callCount(), 0);
});

test('Fix2: a misnamed HWPX is opened unchanged without invoking the CFB converter', async t => {
  const { bytes } = await markdownToHwpx('가온시');
  const fake = intercept(t, () => assert.fail());
  assert.deepEqual(await hwpToHwpx(bytes), bytes);
  const wrong = writeZip(new Map([['entry.xml', Buffer.from('<entry/>')]]));
  await assert.rejects(hwpToHwpx(wrong), { code: 'bad-file' });
  assert.equal(fake.mock.callCount(), 0);
});

test('SEC-15: check every part of child output before parsing even the header', async t => {
  const zip = writeZip(new Map([
    ['mimetype', Buffer.from('application/hwp+zip')],
    ['Contents/header.xml', Buffer.from('<broken>')],
    ['Contents/section0.xml', Buffer.from('<s/>')],
    ['Contents/content.hpf', Buffer.from('<p/>')],
    ['META-INF/metadata.rdf', Buffer.from('<r><![CDATA[' + '<'.repeat(160_000) + ']]></r>')],
  ]));
  mockChild(t, child => {
    child.stdout.emit('data', zip);
    child.emit('close', 0, null);
  });
  await assert.rejects(hwpToHwpx(signature), { code: 'too-large', message: /160,000/ });
});
