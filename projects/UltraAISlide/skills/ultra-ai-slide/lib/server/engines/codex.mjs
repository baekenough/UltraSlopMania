import { EngineError, aborted, binary, failureCode, jsonLine, launch } from './common.mjs';

const textItem = item => ['userMessage', 'agentMessage', 'reasoning'].includes(item?.type);
const hasTool = turn => Array.isArray(turn?.items) && turn.items.some(item => !textItem(item));
const mcpFailure = 'Codex의 MCP 서버 차단을 확인할 수 없어 생성을 중단했습니다. Codex CLI를 업데이트하거나 호스트 모드(--engine host)로 실행하십시오.';

// Only a thread RPC can be replayed, before any user text was sent.
class ThreadFault extends EngineError {
  constructor(owner) {
    super('failed');
    this.owner = owner;
  }
}

function extraArgs(env) {
  const args = jsonLine(env.UAS_CODEX_ARGS || '[]');
  if (!Array.isArray(args) || !args.every(arg => typeof arg === 'string' && !arg.includes('\0'))) {
    throw new EngineError('start-failed', 'UAS_CODEX_ARGS에 문자열로 구성된 JSON 배열을 지정하십시오.');
  }
  return args;
}

/** @param {import('./common.mjs').Context} context @returns {import('./common.mjs').Engine} */
export function createCodexEngine(context) {
  const { env } = context;
  const requests = new Map();
  const turns = new Map();
  const children = new Set();
  let counter = 0;
  let proc;
  let ended = true;
  let stopped = false;
  let starting;
  let warm = [];
  // A verified process owns its settings and all prepared threads as one unit.
  let isolation;
  let isolationError;
  let disable = ['shell_snapshot', 'plugins', 'apps', 'shell_tool', 'unified_exec'];
  let disableSearch = true;
  let model = env.UAS_CODEX_MODEL || undefined;

  function securityCheck(name, status, message) {
    context.securityCheck?.(name, status, message);
  }
  function close(error = new EngineError('failed')) {
    ended = true;
    isolation = undefined;
    for (const { fail } of requests.values()) fail(error);
    for (const turn of turns.values()) turn.finish(error);
  }
  function disconnect(owner) {
    if (!owner || owner !== proc || ended) return;
    close();
    void owner.kill();
  }
  function write(obj) {
    const owner = proc;
    if (ended || !owner) throw new EngineError('failed');
    const input = owner.child.stdin;
    try {
      if (input.destroyed || input.writableEnded) throw new EngineError('failed');
      input.write(JSON.stringify(obj) + '\n', error => {
        if (error) disconnect(owner);
      });
    } catch {
      disconnect(owner);
      throw new EngineError('failed');
    }
  }
  function rpc(method, params, limit = 15000) {
    return new Promise((resolve, reject) => {
      const id = ++counter;
      const timer = setTimeout(() => fail(new EngineError('timeout')), limit);
      function clean() {
        clearTimeout(timer);
        requests.delete(id);
      }
      function fail(error) {
        clean();
        reject(error);
      }
      requests.set(id, { method, fail, accept(result) {
        clean();
        // A completion may follow this response in the very same stdout chunk.
        if (method === 'turn/start') {
          const turn = turns.get(params.threadId);
          if (turn) {
            turn.id ??= result?.turn?.id;
            if (hasTool(result?.turn)) turn.block();
          }
        }
        resolve(result);
      } });
      try {
        write({ id, method, params });
      } catch {
        fail(new EngineError('failed'));
      }
    });
  }
  function receive(line) {
    const msg = jsonLine(line);
    if (!msg || ended) return;
    if (msg.id != null) {
      if (msg.method) {
        // Reject every server request. A tool request can precede its item notification.
        const requestTurn = turns.get(msg.params?.threadId);
        if (requestTurn && (!requestTurn.id || !msg.params.turnId || msg.params.turnId === requestTurn.id)) {
          requestTurn.id ??= msg.params.turnId;
          requestTurn.block();
        }
        try {
          write({ id: msg.id, error: { code: -32601, message: '지원하지 않는 요청입니다.' } });
        } catch {
          // write has already retired the disconnected process.
        }
        return;
      }
      const pending = requests.get(msg.id);
      if (!pending) return;
      if (pending.method === 'config/read') {
        // Project to names here so neither config values nor diagnostics enter the RPC result.
        const servers = msg.result?.config?.mcp_servers;
        pending.accept(!msg.error && servers && typeof servers === 'object' && !Array.isArray(servers)
          ? Object.keys(servers) : null);
      } else if (msg.error) {
        const code = failureCode(msg.error);
        if (!code && pending.method === 'thread/start' && msg.error.code === -32603) {
          return pending.fail(new ThreadFault(proc));
        }
        const incompatible = pending.method === 'thread/start' && (msg.error.code === -32602 ||
          /(?:unknown|unexpected|unsupported|unrecognized|invalid).{0,60}(?:config|mcp_servers)|(?:config|mcp_servers).{0,60}(?:unsupported|not supported)/i.test(msg.error.message));
        pending.fail(new EngineError(code ?? (incompatible || msg.error.code === -32601 ? 'unsupported' : 'failed')));
      } else pending.accept(msg.result);
      return;
    }
    const p = msg.params;
    const turn = turns.get(p?.threadId);
    if (!turn) return;
    const id = p.turnId ?? p.turn?.id;
    if (id && turn.id && turn.id !== id) return;
    if (id) turn.id = id;
    if ((msg.method === 'item/started' || msg.method === 'item/completed') && !textItem(p.item)) {
      return turn.block();
    }
    if ((msg.method === 'turn/started' || msg.method === 'turn/completed') && hasTool(p.turn)) return turn.block();
    if (msg.method === 'item/agentMessage/delta' && typeof p.delta === 'string') {
      turn.append(p.itemId, p.delta);
    } else if (msg.method === 'item/completed' && p.item?.type === 'agentMessage') {
      const previous = turn.items.get(p.item.id) || '';
      if (typeof p.item.text === 'string' && p.item.text.startsWith(previous)) turn.append(p.item.id, p.item.text.slice(previous.length));
    } else if (msg.method === 'error') {
      const code = failureCode(p.error);
      if (code || !p.willRetry) turn.finish(new EngineError(code ?? 'failed'));
    } else if (msg.method === 'turn/completed') {
      const status = p.turn?.status;
      turn.finish(status === 'completed' ? null : new EngineError(failureCode(p.turn?.error) ?? 'failed'));
    }
  }
  async function chooseModel() {
    const list = new Set();
    const order = (env.UAS_CODEX_MODEL_ORDER || 'gpt-6.2-sol,gpt-6-luna').split(',').map(s => s.trim());
    let cursor;
    for (let page = 0; page < 20; page++) {
      const result = await rpc('model/list', { cursor, includeHidden: true }, 5000);
      for (const item of result?.data ?? []) {
        list.add(item.id);
        list.add(item.model);
      }
      cursor = result?.nextCursor;
      if (!cursor || list.has(order[0])) break;
    }
    return order.find(id => list.has(id));
  }
  async function discoverServers(owner) {
    for (const limit of [350, 2000]) {
      if (ended || stopped || owner !== proc) break;
      try {
        const names = await rpc('config/read', { includeLayers: false }, limit);
        if (names !== null) return names;
      } catch {
        // A slow or unsupported lookup is distinct from a verified empty configuration.
      }
    }
    return null;
  }
  function rejectIsolation() {
    if (!isolationError) {
      isolationError = new EngineError('start-failed', mcpFailure);
      // Also retire the process on a failed on-demand or refill thread.
      close(isolationError);
      void proc?.kill();
      securityCheck('codex-mcp', 'fail', mcpFailure);
    }
    return isolationError;
  }
  function verifiedProcess() {
    if (isolationError) throw isolationError;
    if (stopped) throw aborted();
    if (ended || !isolation || isolation.owner !== proc) throw new EngineError('start-failed');
    return isolation;
  }
  function installIsolation(owner, names) {
    if (stopped) throw aborted();
    if (ended || owner !== proc) throw new EngineError('failed');
    if (names === null) throw rejectIsolation();
    const previous = isolation?.names;
    if (!previous || previous.length !== names.length || names.some((name, i) => name !== previous[i])) {
      const config = names.length ? { mcp_servers: Object.fromEntries(names.map(name => [name, { enabled: false }])) } : undefined;
      isolation = { owner, names, config, pool: new Map() };
    }
    return isolation;
  }
  function refresh() {
    const session = verifiedProcess();
    // An edit and the post-run refill normally arrive together.
    session.refresh ??= discoverServers(session.owner)
      .then(names => installIsolation(session.owner, names))
      .finally(() => { session.refresh = undefined; });
    return session.refresh;
  }
  async function thread(system, retry) {
    // No await between this check and sending thread/start. A verified empty
    // list can omit config, but a pending lookup can never start a thread.
    const { owner, config } = verifiedProcess();
    const params = { model, ephemeral: true, approvalPolicy: 'never', sandbox: 'read-only', baseInstructions: system };
    let result;
    try {
      result = await rpc('thread/start', { ...params, config });
    } catch (error) {
      const refused = error instanceof ThreadFault ? retry :
        config && ['unsupported', 'failed'].includes(error.code);
      if (refused && !stopped && !ended && owner === proc) {
        // Never send the same request again without the isolation settings.
        throw rejectIsolation();
      }
      throw error;
    }
    if (!result?.thread?.id) throw new EngineError('start-failed');
    return result.thread.id;
  }
  async function refill(session, retry = false) {
    if (session !== verifiedProcess()) return;
    const { pool } = session;
    const pending = [];
    for (const { system, count } of warm) {
      if (!pool.has(system)) pool.set(system, []);
      const slots = pool.get(system);
      while (slots.length < count) {
        // Reserve in-flight threads so a new run can consume them immediately.
        const slot = thread(system, retry);
        slots.push(slot);
        pending.push(slot);
        slot.catch(() => {
          const i = slots.indexOf(slot);
          if (i !== -1) slots.splice(i, 1);
        });
      }
    }
    return Promise.all(pending);
  }
  async function stop() {
    stopped = true;
    close();
    // A failed writer may still be exiting while its replacement is live.
    // initialize also kills a child if stop raced with launch.
    await Promise.allSettled([starting, ...Array.from(children, child => child.kill())]);
  }
  async function initialize(file) {
    const extra = extraArgs(env);
    for (;;) {
      if (stopped) throw aborted();
      let rejected;
      isolation = undefined;
      ended = false;
      const flags = disable.flatMap(name => ['--disable', name]);
      if (disableSearch) flags.push('-c', 'web_search="disabled"');
      let owner;
      proc = undefined;
      owner = await launch(context, 'codex', file, ['app-server', ...extra, ...flags],
        line => { if (owner === proc) receive(line); },
        (status, error, tail) => {
          if (owner !== proc) return;
          if (status !== 0 && /unknown|unexpected|unrecognized|invalid (?:feature|option|flag)/i.test(tail)) {
            const feature = disable.find(name => tail.includes(name));
            if (disableSearch && tail.includes('web_search')) rejected = 'web_search';
            else if (disable.length && (feature || tail.includes('--disable'))) rejected = feature ?? 'all';
          }
          close(error ?? new EngineError(failureCode(tail) ?? 'failed'));
        });
      proc = owner;
      children.add(owner);
      owner.closed.then(() => children.delete(owner));
      try {
        if (stopped) throw aborted();
        await rpc('initialize', { clientInfo: { name: 'ultra_ai_slide', version: '0.1.0' } });
        write({ method: 'initialized' });
        return proc;
      } catch (error) {
        await proc.kill();
        if (stopped || !rejected) throw error;
        if (rejected === 'web_search') disableSearch = false;
        else disable = rejected === 'all' ? [] : disable.filter(name => name !== rejected);
      }
    }
  }
  async function boot(retry) {
    try {
      const file = await binary('codex', context);
      const owner = await initialize(file);
      // Begin the initial discovery concurrently with the normal preflight.
      // Listing tools instead could connect to the very servers we want to avoid.
      const restricted = disableSearch && ['plugins','apps','shell_tool','unified_exec'].every(key => disable.includes(key));
      if (!restricted) {
        securityCheck('codex-tools', 'warn', 'Codex가 플러그인, 앱, 명령 또는 검색 제한 일부를 지원하지 않습니다. 도구 감지 시 중단합니다. CLI를 업데이트하거나 호스트 모드를 사용하십시오.');
      }
      const discovery = discoverServers(owner);
      const account = await rpc('account/read', { refreshToken: false }, 5000);
      if (account?.requiresOpenaiAuth && !account.account) throw new EngineError('not-logged-in');
      if (!model) {
        try {
          model = await chooseModel();
        } catch (error) {
          if (ended || error.code === 'not-logged-in' || error.code === 'limit') throw error;
          // A missing catalog leaves model selection to the installed server.
        }
      }
      const names = await discovery;
      const session = installIsolation(owner, names);
      await refill(session, retry);
      if (ended) throw new EngineError('start-failed');
      if (restricted && (!names.length || warm.length)) {
        securityCheck('codex-mcp', 'ok', names.length ? 'Codex가 MCP 비활성화 설정을 수락했습니다.' : '설정된 MCP 서버가 없습니다.');
      }
    } catch (error) {
      close();
      await proc?.kill();
      if (isolationError) throw isolationError;
      if (stopped) throw aborted();
      if (!retry && error instanceof ThreadFault) return boot(true);
      if (error instanceof EngineError && error.code !== 'unsupported') throw error;
      throw new EngineError('start-failed');
    }
  }

  function start(options = {}, retry = false) {
    if (stopped) return Promise.reject(aborted());
    if (isolationError) return Promise.reject(isolationError);
    if (starting) return starting;
    if (!ended) return Promise.resolve();
    warm = options.warm ?? warm;
    starting = boot(retry).finally(() => { starting = undefined; });
    return starting;
  }
  function restart(error) {
    // Concurrent failures from the same batch share one replacement.
    disconnect(error.owner);
    return start({}, true);
  }
  async function replenish() {
    const session = await refresh();
    try {
      await refill(session);
    } catch (error) {
      if (error instanceof ThreadFault) await restart(error);
      else throw error;
    }
  }
  function afterRun() {
    if (starting || !isolation) return;
    replenish().catch(() => {
      // Isolation failures are latched. Other failures can be retried on demand.
    });
  }

  function generate({ system, prompt, onText, signal, meta }) {
    return new Promise((resolve, reject) => {
      if (signal.aborted) return reject(aborted());
      let threadId;
      let owner;
      let text = '';
      let settled = false;
      let interrupted = false;
      let interruptPending = false;
      const turn = {
        items: new Map(),
        append(itemId, delta) {
          if (settled || !delta) return;
          turn.items.set(itemId, (turn.items.get(itemId) || '') + delta);
          text += delta;
          try {
            onText(delta);
          } catch {
            turn.finish(new EngineError('failed'));
            interrupt();
          }
        },
        block() {
          if (settled) return;
          turn.finish(new EngineError('tool-blocked'));
          interrupt();
        },
        finish(error) {
          if (settled) return;
          settled = true;
          signal.removeEventListener('abort', abort);
          if (turns.get(threadId) === turn) turns.delete(threadId);
          turn.items.clear();
          if (error || !text) reject(error ?? new EngineError('failed'));
          else resolve({ text });
        }
      };
      function interrupt() {
        // A tool notification or cancellation can precede the turn/start reply.
        interruptPending = !turn.id;
        if (turn.id && !interrupted && !ended && owner === proc) {
          interrupted = true;
          // A completion can overtake the interruption.
          rpc('turn/interrupt', { threadId, turnId: turn.id }, 3000).catch(() => {
            // The turn was already completed or the app server has gone away.
          });
        }
      }
      function abort() {
        turn.finish(aborted());
        interrupt();
      }
      signal.addEventListener('abort', abort, { once: true });
      async function submit(retry = false) {
        if (isolationError) throw isolationError;
        if (ended || starting) await start();
        if (settled) return;
        let session = verifiedProcess();
        const take = () => meta?.stage === 'edit' ? undefined : session.pool.get(system)?.shift();
        let prepared = session.refresh ? undefined : take();
        if (!prepared) {
          session = await refresh();
          if (settled) return;
          if (session !== verifiedProcess()) return submit(retry);
          prepared = take();
        }
        owner = session.owner;
        try {
          threadId = await (prepared ?? thread(system, retry));
        } catch (error) {
          if (retry || settled || !(error instanceof ThreadFault)) throw error;
          await restart(error);
          return submit(true);
        }
        if (settled) return;
        if (session.refresh) await session.refresh;
        if (settled) return;
        if (isolationError) throw isolationError;
        if (session !== isolation) {
          if (owner === proc && isolation) return submit(retry);
          throw new EngineError('failed');
        }
        turns.set(threadId, turn);
        const result = await rpc('turn/start', {
          threadId, effort: env.UAS_CODEX_EFFORT || 'low', input: [{ type: 'text', text: prompt }]
        });
        turn.id ??= result?.turn?.id;
        if (result?.turn?.status === 'failed') turn.finish(new EngineError(failureCode(result.turn.error) ?? 'failed'));
        if (interruptPending) interrupt();
      }
      submit().catch(error => turn.finish(error));
    });
  }
  return { name: 'codex', start, generate, afterRun, stop };
}
