// Fake pipes adapted from the protocol tests in UltraAISlide tests/server/engines.test.mjs.
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { existsSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import { setImmediate as next } from 'node:timers/promises';
import { createEngine } from '../../skills/ultra-ai-doc-maker/lib/engines/index.mjs';

export const request = {
  type: 'letter', institution: '가온시', request: '해든군에 안내할 사항 @/path',
  form: null, map: null, rules: [],
};

export const edit = {
  portion: 1, portions: 1, type: 'letter', institution: '해든군',
  places: [{
    at: 'b5', text: '안건 검토를 진행합니다. @/path', fixed: ['@/path'],
    findings: [{ rule: 'S05', text: '검토를 진행합니다', message: '동사를 씁니다.', suggest: '검토합니다' }],
  }],
};

export const written = '{"t":"doc","type":"letter","title":"안내","institution":"가온시"}\n{"t":"end"}\n';
export const edited = '{"t":"fix","at":"b5","rule":"S05","text":"안건을 검토합니다. @/path"}\n{"t":"done","portion":1,"read":1}\n';
export const review = {
  key: 'a6c354b71fd9', portion: 2, portions: 3,
  pairs: [
    { pair: 201, marked: '⟦설레는 마음으로⟧ 전시를 엽니다.', after: '전시를 엽니다.', added: [] },
    { pair: 202, marked: '⟦장기 대여⟧ 회원에게 알립니다.', after: '회원에게 알립니다.', added: [] },
  ],
};
export const judged = [
  { t: 'verdict', pair: 201, say: 'drop', lost: null, why: '기분만 나타냅니다.' },
  { t: 'verdict', pair: 202, say: 'keep', lost: 'group', why: '대여 기간에 따른 대상 구분이 사라집니다.' },
  { t: 'done', portion: 2, pairs: 2, key: review.key },
].map(row => JSON.stringify(row) + '\n').join('');

function replyText(prompt) {
  const data = JSON.parse(prompt.split('\n')[1]);
  if (data.pairs) return judged;
  return data.places ? edited : written;
}

export async function until(condition) {
  for (let n = 0; n < 20000; n++) {
    if (condition()) return;
    await next();
  }
  assert.fail('Fake child did not reach the expected state');
}

export function child() {
  const proc = new EventEmitter();
  proc.stdin = new PassThrough();
  proc.stdout = new PassThrough();
  proc.stderr = new PassThrough();
  proc.stopped = false;
  proc.end = (code = 0) => {
    if (proc.stopped) return;
    proc.stopped = true;
    proc.stdout.end();
    proc.stderr.end();
    setImmediate(() => proc.emit('close', code));
  };
  proc.kill = signal => {
    proc.killedWith = signal;
    proc.end(null);
    return true;
  };
  proc.send = (...rows) => {
    const bytes = Buffer.from(rows.map(row => JSON.stringify(row) + '\n').join(''));
    if (proc.split) {
      for (const byte of bytes) proc.stdout.write(Buffer.of(byte));
    } else {
      proc.stdout.write(bytes);
    }
  };
  return proc;
}

function claude(call, options) {
  const { proc, args } = call;
  if (args[0] === 'auth') {
    setImmediate(() => {
      if (options.auth) return options.auth(proc);
      proc.stdout.write('{\n  "loggedIn": true,\n  "other": "ignored"\n}\n');
      proc.end();
    });
    return;
  }
  proc.stdin.on('data', chunk => {
    call.input = JSON.parse(chunk);
    call.prompt = call.input.message.content;
    const delta = text => ({ type: 'stream_event', event: { delta: { type: 'text_delta', text } } });
    call.delta = delta;
    if (options.answer) return options.answer(call);
    const text = replyText(call.prompt);
    proc.send(delta(text), { type: 'result', result: text });
  });
}

function codex(call, options) {
  const { proc, sent, ordinal } = call;
  const threadId = 'thread-' + ordinal;
  const turnId = 'turn-' + ordinal;
  const route = { threadId, turnId, itemId: 'a' };
  call.row = (method, fields) => ({ method, params: { ...route, ...fields } });
  call.delta = delta => call.row('item/agentMessage/delta', { delta });
  call.complete = call.row('turn/completed', { turn: { id: turnId, status: 'completed' } });
  proc.stdin.on('data', chunk => {
    const msg = JSON.parse(chunk);
    sent.push(msg);
    const { id, method, params } = msg;
    if (!method || method === 'initialized') return;
    const reply = result => proc.send({ id, result });
    const fail = error => proc.send({ id, error });
    if (options.rpc?.({ call, msg, reply, fail })) return;
    switch (method) {
      case 'initialize':
        reply({});
        break;
      case 'config/read':
        reply({ config: { mcp_servers: options.servers ?? {}, extra: 'ignored' } });
        break;
      case 'account/read':
        reply({ requiresOpenaiAuth: true, account: {} });
        break;
      case 'model/list':
        reply(params.cursor ? { data: [{ id: 'gpt-6-luna' }] } :
          { data: [{ model: 'gpt-6.2-sol' }], nextCursor: 'more' });
        break;
      case 'thread/start':
        reply({ thread: { id: threadId } });
        break;
      case 'turn/start': {
        call.prompt = params.input[0].text;
        reply({ turn: { id: turnId } });
        if (options.answer) return options.answer(call);
        const text = replyText(call.prompt);
        proc.send(call.delta(text), call.complete);
        break;
      }
      case 'turn/interrupt':
        reply({});
        break;
      default:
        fail({ code: -32601 });
    }
  });
}

/** Only in-memory pipes are used. The executable is never launched. */
export function fixture(t, name, options = {}) {
  const calls = [];
  const checks = [];
  const env = {
    UADM_CODEX_BIN: process.execPath, UADM_CLAUDE_BIN: process.execPath, ...options.env,
  };
  const engine = createEngine(name, {
    env,
    securityCheck(label, status, message) {
      checks.push({ label, status, message });
    },
    spawn(file, args, opts) {
      const proc = child();
      proc.split = options.split;
      const call = { file, args, opts, proc, ordinal: calls.length + 1, sent: [], empty: !readdirSync(opts.cwd).length };
      calls.push(call);
      if (name === 'claude') claude(call, options);
      else codex(call, options);
      return proc;
    },
  });
  const messages = method => calls.flatMap(call => call.sent.filter(msg => msg.method === method));
  const prompts = () => calls.filter(call => call.prompt);
  function clean() {
    for (const { opts, proc } of calls) {
      assert.equal(proc.stopped, true);
      assert.equal(existsSync(opts.cwd), false);
    }
  }
  t.after(async () => {
    await engine.stop();
    clean();
  });
  return { engine, calls, messages, prompts, clean, checks };
}

export async function collect(engine, stage = 'write', input = { write: request, edit, judge: review }[stage]) {
  const chunks = [];
  const result = await engine[stage](input, text => chunks.push(text), new AbortController().signal);
  assert.equal(result, undefined);
  return chunks.join('');
}
