// Adapted from UltraAISlide lib/server/engines/codex.mjs.
import { realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { DocError } from '../core/types.mjs';
import { binary, blocked, failure, failureCode, jsonLine, runChild, singleWriter, timeout, wallTimer } from './common.mjs';
import { stagePrompts } from './prompts.mjs';

const disabled = ['shell_snapshot', 'plugins', 'apps', 'shell_tool', 'unified_exec', 'multi_agent', 'goals'];
const mandatoryArgs = ['app-server', ...disabled.flatMap(name => ['--disable', name]), '-c', 'web_search="disabled"'];
const optional = [
  'skills.include_instructions=false', 'include_environment_context=false',
  'project_doc_max_bytes=0', 'project_doc_fallback_filenames=[]',
];
const fullArgs = [...mandatoryArgs, ...optional.flatMap(value => ['-c', value])];

class UnknownSetting extends DocError {
  constructor() {
    super('engine-isolation', 'Codex가 시작 설정을 인식하지 못했습니다. 호스트 모드를 이용해 주십시오.');
  }
}

// Match configuration diagnostics only. A rejected sandbox or MCP override is final.
function unknownSetting(message) {
  if (typeof message !== 'string') return false;
  const match = /(?:unknown|unrecogni[sz]ed)\s+(config(?:uration)?(?:\s+(?:field|key|setting))?|field|key|setting)\b[\s:='"‘“\x60]*([\w.-]*)/i.exec(message);
  if (!match) return false;
  const key = match[2].toLowerCase().split('.')[0];
  if (['config', 'mcp_servers', 'sandbox', 'approvalpolicy', 'approval_policy', 'attachments', 'web_search', ...disabled].includes(key)) {
    return false;
  }
  if (/config/i.test(match[1]) || /(?:loading|parsing) config/i.test(message)) return true;
  return optional.some(setting => setting.split('=')[0].split('.').includes(key));
}

// The CLI can still load global instructions with project_doc_max_bytes set to zero.
// Resolve aliases without opening any instruction file or returning a path to the caller.
async function canonical(file) {
  try {
    return await realpath(file);
  } catch (error) {
    if (error.code === 'ENOENT') return resolve(file);
    throw failure('engine-isolation');
  }
}

async function instructionNotice(sources, env) {
  if (!sources?.length) return null;
  const home = await canonical(env.CODEX_HOME || join(env.HOME || homedir(), '.codex'));
  for (const file of sources) {
    const path = typeof file === 'string' && isAbsolute(file) ? await canonical(file) : null;
    const part = path && relative(home, path);
    if (!part || isAbsolute(part) || part === '..' || part.startsWith('..' + sep)) {
      throw new DocError('engine-isolation', 'Codex 홈 밖의 지침이 포함되어 작성을 중단했습니다. 호스트 모드를 이용해 주십시오.');
    }
  }
  return 'Codex 계정의 전역 지침이 적용됩니다.';
}

// A transient thread/start error is distinct from a rejected configuration key.
class ThreadFault extends Error {}

function textItem(item) {
  return ['userMessage', 'agentMessage', 'reasoning'].includes(item?.type);
}

function hasTool(turn) {
  return Array.isArray(turn?.items) && turn.items.some(item => !textItem(item));
}

function serverNames(result) {
  const servers = result?.config?.mcp_servers;
  if (!servers || typeof servers !== 'object' || Array.isArray(servers)) return null;
  return Object.keys(servers);
}

function rpcError(method, error, params) {
  const code = failureCode(error);
  if (code) return failure(code);
  if (method !== 'turn/start' && unknownSetting(error.message)) return new UnknownSetting();
  if (method === 'thread/start') {
    if (/(?:unsupported|invalid|unknown|rejected).{0,50}(?:mcp_servers|sandbox|config)/i.test(error.message)) {
      return failure('engine-isolation');
    }
    if (error.code === -32603) return new ThreadFault();
    if (params.config || error.code === -32602) return failure('engine-isolation');
  }
  return failure();
}

/** @param {import('./common.mjs').IO} io */
function connection({ send, finish }, turn) {
  const requests = new Map();
  let counter = 0;
  let closed = false;

  function rpc(method, params, limit = 15000) {
    return new Promise((resolve, reject) => {
      if (closed) return reject(failure());
      const id = ++counter;
      const timer = wallTimer(limit, () => fail(timeout()));
      function clean() {
        timer.clear();
        requests.delete(id);
      }
      function fail(error) {
        clean();
        reject(error);
      }
      function reply(msg) {
        if (timer.check()) return;
        clean();
        if (msg.error) {
          const error = rpcError(method, msg.error, params);
          if (method === 'turn/start') finish(error);
          return reject(error);
        }
        // Never retain or forward the rest of the user's configuration or account.
        if (method === 'config/read') return resolve(serverNames(msg.result));
        if (method === 'account/read') {
          const account = msg.result;
          return resolve(!!account && (!account.requiresOpenaiAuth || !!account.account));
        }
        // A delta and completion may follow this reply in the same stdout chunk.
        if (method === 'turn/start') turn.acknowledge(msg.result?.turn);
        resolve(msg.result);
      }
      requests.set(id, { reply, fail });
      try {
        send({ id, method, params });
      } catch {
        fail(failure());
        finish(failure());
      }
    });
  }

  function line(raw) {
    const msg = jsonLine(raw);
    if (closed) return;
    if (!msg) {
      if (failureCode(raw) === 'network') finish(failure('network'));
      return;
    }
    if (msg.id != null && msg.method) {
      const forbidden = turn.active() || /tool|approval|elicitation/i.test(msg.method);
      try {
        send({ id: msg.id, error: { code: -32601, message: '허용하지 않는 요청입니다.' } });
      } finally {
        if (forbidden) finish(blocked());
      }
    } else if (msg.id != null) {
      requests.get(msg.id)?.reply(msg);
    } else if (msg.method === 'error' && !msg.params?.threadId && !msg.params?.turnId &&
        failureCode(msg.params?.error) === 'network') {
      finish(failure('network'));
    } else {
      turn.notify(msg.method, msg.params);
    }
  }

  function dispose(error) {
    closed = true;
    for (const request of requests.values()) request.fail(failure());
    if (error && turn.route()) {
      try {
        send({ id: ++counter, method: 'turn/interrupt', params: turn.route() });
      } catch {
        // The process is killed even if its input pipe is already closed.
      }
    }
  }
  return { rpc, line, dispose };
}

function response(append, finish) {
  const items = new Map();
  let threadId;
  let turnId;

  function deliver(id, delta) {
    if (!delta) return;
    items.set(id, (items.get(id) ?? '') + delta);
    if (append(delta)) finish();
  }

  function acknowledge(turn) {
    turnId ??= turn?.id;
    if (hasTool(turn)) return finish(blocked());
    if (turn?.status === 'failed') return finish(failure(failureCode(turn.error)));
  }

  function notify(method, params) {
    if (!threadId || params?.threadId !== threadId) return;
    const id = params.turnId ?? params.turn?.id;
    if (id && turnId && id !== turnId) return;
    turnId ??= id;
    if ((method === 'item/started' || method === 'item/completed') && !textItem(params.item)) {
      return finish(blocked());
    }
    if ((method === 'turn/started' || method === 'turn/completed') && hasTool(params.turn)) {
      return finish(blocked());
    }
    if (method === 'item/agentMessage/delta' && typeof params.delta === 'string') {
      deliver(params.itemId, params.delta);
    } else if (method === 'item/completed' && params.item.type === 'agentMessage') {
      const { id, text } = params.item;
      const previous = items.get(id) ?? '';
      if (typeof text === 'string' && text.startsWith(previous)) deliver(id, text.slice(previous.length));
    } else if (method === 'error') {
      finish(failure(failureCode(params.error)));
    } else if (method === 'turn/completed') {
      if (params.turn?.status !== 'completed') return finish(failure(failureCode(params.turn?.error)));
      finish();
    }
  }

  return {
    begin(id) {
      threadId = id;
    },
    active: () => !!threadId,
    route: () => threadId && turnId ? { threadId, turnId } : null,
    acknowledge,
    notify,
  };
}

async function chooseModel(rpc, env) {
  if (env.UADM_CODEX_MODEL) return env.UADM_CODEX_MODEL;
  const order = (env.UADM_CODEX_MODEL_ORDER || 'gpt-6.2-sol,gpt-6-luna').split(',').map(id => id.trim());
  const available = new Set();
  let cursor;
  for (let page = 0; page < 20; page++) {
    let result;
    try {
      result = await rpc('model/list', { cursor, includeHidden: true }, 5000);
    } catch (error) {
      if (error.code !== 'internal' || error.detail?.reason === 'network') throw error;
      break;
    }
    for (const item of result?.data ?? []) {
      available.add(item.id);
      available.add(item.model);
    }
    cursor = result?.nextCursor;
    if (!cursor || available.has(order[0])) break;
  }
  return order.find(id => available.has(id));
}

async function discover(rpc, signal) {
  // Only repeat the read-only lookup. Missing configuration is never an empty list.
  for (const limit of [350, 2000]) {
    signal.throwIfAborted();
    try {
      const names = await rpc('config/read', { includeLayers: false }, limit);
      if (names !== null) return names;
    } catch (error) {
      if (error.code !== 'internal' || error.detail?.reason === 'network') throw error;
    }
  }
  throw failure('engine-isolation');
}

async function preflight(rpc, send, signal) {
  await rpc('initialize', { clientInfo: { name: 'ultra_ai_doc_maker', version: '0.1.0' } });
  signal.throwIfAborted();
  send({ method: 'initialized' });
  const login = rpc('account/read', { refreshToken: false }, 5000).then(signedIn => {
    if (!signedIn) throw failure('not-logged-in');
  });
  const [names] = await Promise.all([discover(rpc, signal), login]);
  return names;
}

function settings(names, model, system) {
  const params = {
    model, ephemeral: true, approvalPolicy: 'on-request', sandbox: 'read-only', baseInstructions: system,
  };
  if (names.length) {
    params.config = { mcp_servers: Object.fromEntries(names.map(name => [name, { enabled: false }])) };
  }
  return params;
}

function exitReason(tail, exitCode) {
  const code = failureCode(tail, exitCode);
  if (code) return failure(code);
  if (unknownSetting(tail)) return new UnknownSetting();
  if (/unknown|unexpected|unrecognized|invalid (?:feature|option|flag)/i.test(tail)) {
    if (['--disable', 'web_search', 'sandbox', 'mcp_servers', ...disabled].some(feature => tail.includes(feature))) {
      return new DocError('engine-isolation', 'Codex에서 도구를 차단할 수 없습니다. 호스트 모드(--engine host)를 이용해 주십시오.');
    }
  }
  return failure();
}

/** @param {import('./common.mjs').Context} context */
export function createCodexEngine(context) {
  const { env } = context;
  const effort = env.UADM_CODEX_EFFORT || 'low';
  let args = fullArgs;
  let file;
  let model;
  let notice = null;

  function connect(io, signal, input, onNotice) {
    const turn = response(input?.append, io.finish);
    const { rpc, line, dispose } = connection(io, turn);

    async function start() {
      const names = await preflight(rpc, io.send, signal);
      if (!input) model = await chooseModel(rpc, env);
      signal.throwIfAborted();
      const params = settings(names, model, input?.system ?? 'Check isolation only.');
      const result = await rpc('thread/start', params);
      const threadId = result?.thread?.id;
      if (!threadId) throw failure('engine-isolation');
      const globalNotice = await instructionNotice(result.instructionSources, env);
      signal.throwIfAborted();
      onNotice(globalNotice);
      if (input?.stage === 'write' && !model && typeof result.model === 'string') model = result.model;
      if (!input) {
        context.securityCheck?.('codex-mcp', 'ok', names.length
          ? 'Codex가 MCP 서버 차단 설정을 수락했습니다.' : '설정된 MCP 서버가 없습니다.');
        return io.finish();
      }
      turn.begin(threadId);
      await rpc('turn/start', { threadId, effort, input: [{ type: 'text', text: input.prompt }] });
    }
    function close(code, tail) {
      io.finish(exitReason(tail, code));
    }
    return { start, line, dispose, close };
  }

  async function invoke(signal, input) {
    for (let attempt = 0; ; attempt++) {
      try {
        let globalNotice;
        const open = io => connect(io, signal, input, value => { globalNotice = value; });
        await runChild(context, 'codex', file, args, signal, open, input?.isolate);
        notice = globalNotice;
        return;
      } catch (error) {
        // Only the empty startup probe can negotiate optional CLI settings.
        // Keep the accepted arguments for all later processes of this engine.
        if (!input && attempt === 0 && args === fullArgs && error instanceof UnknownSetting) {
          signal.throwIfAborted();
          args = mandatoryArgs;
          continue;
        }
        if (error instanceof ThreadFault && (input?.stage === 'edit' || input?.stage === 'judge')) throw failure();
        if (error instanceof ThreadFault && attempt === 0) {
          signal.throwIfAborted();
          continue;
        }
        if (error instanceof ThreadFault || error.code === 'engine-isolation') {
          const reason = error instanceof ThreadFault ? failure('engine-isolation') : error;
          notice = reason.message;
          context.securityCheck?.(notice.includes('MCP') ? 'codex-mcp' : 'codex-isolation', 'fail', notice);
          throw reason;
        }
        throw error;
      }
    }
  }

  async function start(signal) {
    file = await binary('codex', context);
    await invoke(signal);
  }

  async function run(input, { stage, signal, append, isolate }) {
    const prompt = stagePrompts[stage](input);
    await invoke(signal, { ...prompt, stage, append, isolate });
  }

  const writer = singleWriter('codex', start, run);
  return {
    ...writer,
    get notice() {
      return writer.notice ?? notice;
    },
  };
}
