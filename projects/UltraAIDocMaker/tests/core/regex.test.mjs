import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { Worker } from 'node:worker_threads';
import { validateModel } from '../../skills/ultra-ai-doc-maker/lib/core/model.mjs';
import { normaliseModel } from '../../skills/ultra-ai-doc-maker/lib/core/normalise.mjs';
import { doc, para, read } from './fixtures.mjs';

const directory = new URL('../../skills/ultra-ai-doc-maker/lib/core/', import.meta.url);
const sizes = [125_000, 250_000, 500_000];
const cpuLimit = 1000;

// Core uses literals only. Skip comments and quoted strings. Stop on a new
// syntax (constructor, template or unparsed slash) instead of losing coverage.
function* expressions(file) {
  const code = readFileSync(new URL(file, directory), 'utf8');
  const tokens = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|\/((?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\[\n])+)\/([dgimsuvy]*)|([/\x60]|\bRegExp\b)/gu;
  for (const match of code.matchAll(tokens)) {
    const [, source, flags, unsupported] = match;
    const location = file + ':' + code.slice(0, match.index).split('\n').length;
    assert.equal(unsupported, undefined, 'Check literal coverage at ' + location);
    if (source) yield { source, flags, location };
  }
}

function hostile(unit, prefix = '', length = 500_000) {
  const size = length - prefix.length - 1;
  return prefix + unit.repeat(Math.ceil(size / unit.length)).slice(0, size) + 'x';
}

function corpus(length) {
  const sample = (unit, prefix) => hostile(unit, prefix, length);
  const inputs = [
    sample(' ', '1원 ('), sample('원 ', '1원 (금'), sample(' '), sample('9'),
    sample(' .', '가'), sample('가', '[[q:'), sample('1. 가. '), sample('붙임: '),
    sample(' ', '- 1 -'), sample(' ', '2027.02.01'), sample('9', '협조자 '),
    sample('끝. \n- 1 -\n9:00 9 : 00 비율 1:10 ~ 2027.02.01 (월) 9시 5분 '),
    sample('[[q:x]] https://example.invalid:a~b <>&\r\n\u200b'),
  ];
  for (const input of inputs) assert.equal(input.length, length);
  return inputs;
}

function cpuMs(start) {
  const { user, system } = process.cpuUsage(start);
  return (user + system) / 1000;
}

// The parent and the matching worker share process.cpuUsage. Unlike a VM
// wall timeout, this timer charges no CPU for time waiting to be scheduled.
async function measure(worker, literal, size) {
  const start = performance.now();
  const cpu = process.cpuUsage();
  const controller = new AbortController();
  const timer = setInterval(() => {
    if (cpuMs(cpu) >= cpuLimit) controller.abort();
  }, 25);
  try {
    const reply = once(worker, 'message', { signal: controller.signal });
    worker.postMessage({ ...literal, size });
    await reply;
  } catch (cause) {
    const reason = controller.signal.aborted ? ' exceeded 1 CPU second' : ' failed';
    throw new Error(literal.location + ' at ' + size + reason, { cause });
  } finally {
    clearInterval(timer);
  }
  const sample = { cpu: cpuMs(cpu), wall: performance.now() - start };
  assert.ok(sample.cpu < cpuLimit, literal.location + ' at ' + size + ' took ' + sample.cpu + ' CPU ms');
  return sample;
}

function scales(times) {
  // Allow 50% variation in CPU per character and 1 ms for short scans.
  // Check both doublings and the entire 4x span to catch sustained growth.
  return times.every((time, i) => times.slice(0, i).every((prior, j) =>
    time <= prior * (sizes[i] / sizes[j]) * 1.5 + 1));
}

async function profile(worker, literal) {
  const samples = [];
  for (const size of sizes) samples.push(await measure(worker, literal, size));
  const times = samples.map(sample => sample.cpu);
  if (!scales(times)) {
    // Confirm a slope failure in isolation. Never retry a CPU limit breach.
    for (const [i, size] of sizes.entries()) {
      const a = await measure(worker, literal, size);
      const b = await measure(worker, literal, size);
      samples[i] = [samples[i], a, b].sort((x, y) => x.cpu - y.cpu)[1];
      times[i] = samples[i].cpu;
    }
    assert.ok(scales(times), literal.location + ' CPU ms for ' + sizes.join('/') + ': ' + times.join('/'));
  }
  return samples;
}

test('P1-09 every core regexp stays below one CPU second and scales across three sizes', async t => {
  const inputs = Object.fromEntries(sizes.map(size => [size, corpus(size)]));
  const worker = new Worker(new URL('./regex-worker.mjs', import.meta.url), { workerData: inputs });
  let total = 0;
  let slowest = { cpu: 0 };
  try {
    await once(worker, 'message');
    for (const file of readdirSync(directory).filter(file => file.endsWith('.mjs'))) {
      let count = 0;
      for (const literal of expressions(file)) {
        const samples = await profile(worker, literal);
        const last = samples.at(-1);
        if (last.cpu >= cpuLimit / 10 || last.wall >= cpuLimit) {
          const values = samples.map(s => s.cpu.toFixed(1) + '/' + s.wall.toFixed(1));
          t.diagnostic(literal.location + ' CPU/wall ms at ' + sizes.join(', ') + ': ' + values.join(', '));
        }
        if (last.cpu > slowest.cpu) slowest = { ...last, location: literal.location };
        count++;
      }
      t.diagnostic(file + ' ' + count);
      total += count;
    }
  } finally {
    await worker.terminate();
  }
  assert.ok(total > 0);
  t.diagnostic(total + ' literals, ' + inputs[sizes[0]].length + ' inputs at ' + sizes.join('/') +
    ', max CPU ' + slowest.cpu.toFixed(1) + ' ms, wall ' + slowest.wall.toFixed(1) + ' ms at ' + slowest.location);
  checkAmounts(t);
});

test('P1-09 the growth check rejects quadratic and sustained superlinear CPU costs', () => {
  assert.ok(scales([70, 140, 280]));
  assert.ok(!scales([5, 20, 80]));
  assert.ok(!scales([10, 28, 78]));
});

function checkAmounts(t) {
  const model = read({ ...doc(), institution: '가온시' });
  const rules = [{ id: 'R017', fix: false, scope: ['local'] }];
  for (const count of [1, 400]) {
    const length = count === 1 ? 500_000 : 4000;
    model.body = Array.from({ length: count }, (_, i) => {
      const text = hostile(' ', '지급액 ' + (i + 1) + '원 (', length);
      return para(text, 'p' + i);
    });
    if (count === 400) assert.deepEqual(validateModel(model), []);
    const start = process.cpuUsage();
    const result = normaliseModel(model, rules);
    const elapsed = cpuMs(start);
    assert.ok(elapsed < cpuLimit, 'R017 took ' + elapsed + ' CPU ms');
    assert.equal(result.issues.filter(issue => issue.rule === 'R017').length, count);
    assert.deepEqual(result.fixes, []);
    t.diagnostic(count + ' x ' + length + ' characters in ' + elapsed.toFixed(1) + ' CPU ms');
  }
}

test('P1-09 R017 accepts complete amounts and flags incomplete ones without copying their contents', () => {
  const model = read({ ...doc(), institution: '해든군' },
    para('지급액 금35,000원(금삼만오천원)'), para('지급액 1원 (  일 원 )', 'good'),
    para('지급액 2원 (   )', 'blank'), para('지급액 3원 (삼원', 'open'));
  const rules = [{ id: 'R017', fix: false, scope: ['local'] }];
  const result = normaliseModel(model, rules);
  assert.deepEqual(result.model, model);
  assert.deepEqual(result.issues.filter(issue => issue.rule === 'R017').map(issue => issue.where.path),
    ['body[2].text', 'body[3].text']);
  assert.doesNotMatch(JSON.stringify(result.issues), /35,000|[123]원/u);
});
