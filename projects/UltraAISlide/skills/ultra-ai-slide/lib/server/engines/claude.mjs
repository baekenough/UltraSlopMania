import { EngineError, aborted, binary, failureCode, jsonLine, launch } from './common.mjs';

const legacy = /unknown (?:command|option)|unrecognized (?:command|option)|unexpected argument|invalid subcommand/i;

/** @param {import('./common.mjs').Context} context @returns {import('./common.mjs').Engine} */
export function createClaudeEngine(context) {
  const active = new Set();
  const slides = [];
  let file;
  let stopped = false;
  let outline;
  let outlineConfig;
  let slideConfig;

  function open(args, line, close) {
    const task = launch(context, 'claude', file, args, line, close);
    active.add(task);
    task.then(proc => {
      if (stopped) proc.kill();
      proc.closed.then(() => active.delete(task));
    }, () => active.delete(task));
    return task;
  }

  function preflight() {
    return new Promise((resolve, reject) => {
      let login;
      let unsupported = false;
      let expired = false;
      const timeout = setTimeout(() => {
        expired = true;
        task.then(proc => proc.kill(), () => {});
        reject(new EngineError('timeout'));
      }, 5000);
      function line(raw) {
        // The rest of this response contains private account fields.
        const match = /"loggedIn"\s*:\s*(true|false)\b/.exec(raw);
        if (match) login = match[1] === 'true';
        if (/^\s*(?:error\b|unknown\b|unrecognized\b|unexpected\b|invalid\b)/i.test(raw) && legacy.test(raw)) {
          unsupported = true;
        }
      }
      function close(code, error, tail = '') {
        clearTimeout(timeout);
        if (error) return reject(error);
        if (stopped) return reject(aborted());
        if (login === undefined && (unsupported || legacy.test(tail))) return resolve();
        if (login !== true || code !== 0) return reject(new EngineError('not-logged-in'));
        resolve();
      }
      const task = open(['auth', 'status', '--json'], line, close);
      task.then(proc => { if (!expired) proc.child.stdin.end(); }, err => close(null, err));
    });
  }

  // A prepared process has a system prompt but no user data until it is claimed.
  function prepare(system) {
    let consumer;
    let closed;
    let diagnostic;
    function line(raw) {
      const msg = jsonLine(raw);
      if (!msg) diagnostic ||= failureCode(raw);
      if (msg?.type === 'result' && (msg.is_error || /^error/.test(msg.subtype))) {
        diagnostic ||= failureCode(msg.result) ?? failureCode(msg.errors) ?? 'failed';
      }
      if (msg?.type === 'error' || msg?.type === 'assistant' && msg.error) {
        diagnostic ||= failureCode(msg.error) ?? failureCode(msg.message) ?? 'failed';
      }
      if (msg?.type === 'rate_limit_event' && msg.rate_limit_info?.status === 'rejected') diagnostic = 'limit';
      if (diagnostic) return consumer?.finish(new EngineError(diagnostic));
      if (!consumer) return;
      const delta = msg?.event?.delta?.text;
      if (msg?.type === 'stream_event' && typeof delta === 'string') consumer.append(delta);
      if (msg?.type === 'result' && typeof msg.result === 'string') consumer.result(msg.result);
    }
    function close(code, error, tail) {
      if (code !== 0) diagnostic ||= failureCode(tail);
      closed = error ?? (stopped ? aborted() : new EngineError(diagnostic || 'failed'));
      consumer?.finish(code === 0 && !error && !diagnostic && !stopped ? null : closed);
    }
    const task = open([
      '-p', '--model', context.env.UAS_CLAUDE_MODEL || 'sonnet', '--effort', 'low',
      '--safe-mode', '--tools', '', '--strict-mcp-config', '--no-session-persistence',
      '--system-prompt', system, '--input-format', 'stream-json', '--output-format', 'stream-json',
      '--include-partial-messages', '--verbose'
    ], line, close);
    const discard = () => task.then(proc => proc.kill(), () => {});
    function run({ prompt, onText, signal }) {
      return new Promise((resolve, reject) => {
        let text = '';
        const abort = () => finish(aborted());
        function finish(error) {
          if (!consumer) return;
          consumer = null;
          signal.removeEventListener('abort', abort);
          if (error || !text) {
            discard();
            reject(error ?? new EngineError('failed'));
          } else resolve({ text });
        }
        function append(delta) {
          text += delta;
          // Provider errors can also be delivered as plain assistant text.
          const prefix = text.slice(0, 384).trimStart();
          const code = /^[`{]/.test(prefix) ? null : failureCode(prefix);
          if (code) return finish(new EngineError(code));
          onText(delta);
        }
        consumer = { finish, append, result(value) { if (!text) append(value); } };
        if (closed || diagnostic) return finish(closed ?? new EngineError(diagnostic));
        signal.addEventListener('abort', abort, { once: true });
        task.then(proc => {
          if (!consumer || stopped) return abort();
          const input = { type:'user', message:{ role:'user', content:prompt } };
          proc.child.stdin.end(JSON.stringify(input) + '\n');
        }, finish);
      });
    }
    return { run, discard, get stale() { return closed?.code === 'failed'; } };
  }

  function afterRun() {
    for (const slot of slides.splice(0)) slot.discard();
  }
  return {
    name: 'claude',
    async start({ warm = [] } = {}) {
      file = await binary('claude', context);
      if (stopped) throw aborted();
      await preflight();
      [outlineConfig, slideConfig] = warm;
      if (!stopped && outlineConfig?.count) outline = prepare(outlineConfig.system);
    },
    async generate(input) {
      if (stopped || input.signal.aborted) throw aborted();
      if (!file) throw new EngineError('start-failed');
      const { system, meta } = input;
      let slot;
      if (meta?.stage === 'outline') {
        if (outlineConfig?.system === system) {
          slot = outline;
          outline = prepare(system);
        }
        if (slideConfig) {
          const count = Math.min(slideConfig.count, meta.count);
          while (slides.length < count) slides.push(prepare(slideConfig.system));
        }
      } else if (slideConfig?.system === system) slot = slides.shift();
      if (!slot || slot.stale) slot = prepare(system);
      return slot.run(input);
    },
    afterRun,
    async stop() {
      stopped = true;
      afterRun();
      outline = undefined;
      await Promise.allSettled([...active].map(async task => (await task).kill()));
    }
  };
}
