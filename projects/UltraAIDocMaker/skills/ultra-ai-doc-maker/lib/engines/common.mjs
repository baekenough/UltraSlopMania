// Adapted from UltraAISlide lib/server/engines/common.mjs.
import { spawn as spawnChild } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { DocError } from '../core/types.mjs';
import { LIMITS } from '../core/constants.mjs';
import { locateBinary } from './locate.mjs';

/** @typedef {{env:Record<string,string|undefined>, spawn?:Function, mockSpeed?:number,
 * securityCheck?:(name:string,status:'ok'|'warn'|'fail',message:string)=>void}} Context */
/** @typedef {(text:string)=>void} OnText */
/** @typedef {{name:'claude'|'codex'|'mock', notice?:string|null, start():Promise<void>, stop():Promise<void>,
 * write(input:import('./prompts.mjs').WriteInput, onText:OnText, signal:AbortSignal):Promise<void>,
 * edit(input:import('./prompts.mjs').EditInput, onText:OnText, signal:AbortSignal):Promise<void>,
 * judge(input:import('./prompts.mjs').Review, onText:OnText, signal:AbortSignal):Promise<void>}} Engine */
/** @typedef {{stage:'write'|'edit'|'judge', signal:AbortSignal, append:(text:string)=>boolean,
 * isolate:(error:DocError)=>void}} Call */

export const apiKeys = { claude: ['ANTHROPIC_API_KEY'], codex: ['OPENAI_API_KEY'] };

const messages = {
  'engine-missing': '작성 엔진을 찾지 못했습니다. 설치 경로를 확인해 주십시오.',
  'not-logged-in': '앱에 로그인한 뒤 다시 실행해 주십시오.',
  'engine-isolation': 'MCP 서버 차단을 확인하지 못해 중단했습니다. 호스트 모드(--engine host)를 이용해 주십시오.',
  limit: '사용량 한도에 도달했습니다. 한도가 갱신된 뒤 다시 시도해 주십시오.',
  denied: '실행 권한이 없습니다. build 명령으로 문서를 만들어 주십시오.',
  internal: '작성 엔진이 응답을 마치지 못했습니다.',
  busy: '이미 문서를 작성하고 있습니다.',
  'not-ready': '작성 엔진을 먼저 시작해 주십시오.',
  'too-large': '응답이 문서 크기 한도를 넘었습니다.',
};

/** @param {keyof typeof messages|'network'} [code] */
export function failure(code = 'internal') {
  if (code === 'network') {
    return new DocError('internal', '작성 엔진의 서비스에 연결할 수 없습니다. 인터넷 연결을 확인한 뒤 다시 시도해 주십시오.', { reason: 'network' });
  }
  return new DocError(code, messages[code]);
}

export function blocked() {
  return new DocError('engine-isolation', '도구 요청을 차단하고 작업을 중단했습니다. 이후 응답은 버렸습니다.');
}

export function timeout() {
  return new DocError('internal', '작성 엔진의 응답 시간이 초과되었습니다. 인터넷 연결을 확인한 뒤 다시 시도해 주십시오.', { reason: 'timeout' });
}

// Node timers may pause in sleep. Check wall time on input and on quiet pipes.
// Keep the ordinary timer too, so moving the system clock back cannot extend a call.
export function wallTimer(ms, expire) {
  const deadline = Date.now() + ms;
  let active = true;
  const timer = setTimeout(fire, ms);
  let wake = setTimeout(poll, Math.min(ms, 200));

  function clear() {
    active = false;
    clearTimeout(timer);
    clearTimeout(wake);
  }

  function fire() {
    if (!active) return;
    clear();
    expire();
  }

  function check() {
    if (!active || Date.now() < deadline) return false;
    fire();
    return true;
  }

  function poll() {
    if (active && !check()) wake = setTimeout(poll, Math.min(200, deadline - Date.now()));
  }

  return { clear, check };
}

function aborted() {
  const error = new DocError('internal', '작업을 취소했습니다.');
  error.name = 'AbortError';
  return error;
}

function safeError(error) {
  if (error instanceof DocError) return error;
  if (['EACCES', 'EPERM'].includes(error?.code)) return failure('denied');
  if (error?.code === 'ENOENT') return failure('engine-missing');
  if (failureCode(error?.code) === 'network') return failure('network');
  return failure();
}

const transportCode = /\b(?:EAI_AGAIN|ENOTFOUND|ECONN(?:RESET|ABORTED|REFUSED)|EHOST(?:DOWN|UNREACH)|ENET(?:DOWN|RESET|UNREACH)|ETIMEDOUT|UND_ERR_(?:CONNECT_TIMEOUT|SOCKET))\b/i;
const transportErrors = [
  /connection(?:error|failed|(?:was)?lost|refused|reset|closed|timed?out|interrupted)|network(?:error|unreachable|isunreachable|isdown|failure|offline|requestfailed)/,
  /(?:unableto|failedto|couldnot|cannot)(?:establishaconnection|connect)|couldnotresolvehost|failedtolookupaddress|dnserror|dnsresolutionfailed|getaddrinfofailed/,
  /streamdisconnected|socket(?:hangup|closed)|websocketdisconnected|errorsendingrequestforurl|fetchfailed|failedtofetch|checkyourinternetconnection|internetconnectionappearstobeoffline/,
];

// Only classify diagnostics. Never interpolate provider text into a message.
export function failureCode(diagnostic, exitCode) {
  const value = typeof diagnostic === 'string' ? diagnostic : JSON.stringify(diagnostic ?? '');
  const text = value.toLowerCase().replace(/[-_ ]/g, '');
  if (/\b401\b/.test(value) || /notloggedin|unauthorized|authentication(?:required|error|failed)/.test(text) ||
      /please(?:run.{0,40}login|login|signin)|(?:invalid|expired)(?:api)?(?:key|token|session)/.test(text) ||
      /(?:session|token|login)(?:has)?expired|refresh(?:token)?(?:failed|reused|revoked)/.test(text)) return 'not-logged-in';
  if (/\b429\b/.test(value) || /(?:usage|rate|claude|session|weekly|monthly|daily)limit/.test(text) ||
      /(?:hit|reached|exceeded)(?:your|the|a)?limit|quotaexceeded|insufficientquota|toomanyrequests/.test(text)) return 'limit';
  // EX_NOHOST and EX_UNAVAILABLE. A generic nonzero status alone tells us nothing.
  if (exitCode === 68 || exitCode === 69 || transportCode.test(value) ||
      transportErrors.some(pattern => pattern.test(text))) return 'network';
  return undefined;
}

export function jsonLine(line) {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

/** @param {'claude'|'codex'} name @param {Context} context */
export async function binary(name, context) {
  const found = await locateBinary(name, context);
  if (!found) throw failure('engine-missing');
  return found.path;
}

function environment(env, name) {
  const result = {};
  if (name === 'claude') result.CLAUDE_CODE_DISABLE_ATTACHMENTS = '1';
  const keys = ['HOME', 'USER', 'LOGNAME', 'PATH', 'TMPDIR', 'LANG', 'LC_ALL', 'NODE_EXTRA_CA_CERTS',
    name === 'codex' ? 'CODEX_HOME' : 'CLAUDE_CONFIG_DIR'];
  for (const key of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY']) {
    keys.push(key, key.toLowerCase());
  }
  if (env.UADM_USE_API_KEY === '1') keys.push(...apiKeys[name]);
  for (const key of keys) {
    if (env[key] !== undefined) result[key] = env[key];
  }
  return result;
}

const children = new Set();

function killAll() {
  for (const child of children) child.kill('SIGKILL');
}

function handleSignal(signal, code) {
  return () => {
    killAll();
    if (process.listenerCount(signal) === 1) process.exitCode = code;
  };
}

const handlers = {
  exit: killAll,
  SIGINT: handleSignal('SIGINT', 130),
  SIGTERM: handleSignal('SIGTERM', 143),
  SIGHUP: handleSignal('SIGHUP', 129),
};

function track(child) {
  if (!children.size) {
    for (const [event, handler] of Object.entries(handlers)) process.on(event, handler);
  }
  children.add(child);
  return () => {
    children.delete(child);
    if (!children.size) {
      for (const [event, handler] of Object.entries(handlers)) process.off(event, handler);
    }
  };
}

// An oversized protocol event could hide a tool call. Stop instead of skipping it.
function readLines(stream, consume, fail) {
  const decoder = new StringDecoder('utf8');
  let pending = '';
  function push(chunk) {
    const lines = (pending + chunk).split('\n');
    pending = lines.pop();
    for (const line of lines) {
      if (line.length > 4 * 1024 * 1024) return fail(failure('too-large'));
      if (line) consume(line.trimEnd());
    }
    if (pending.length > 4 * 1024 * 1024) fail(failure('too-large'));
  }
  stream.on('data', chunk => push(typeof chunk === 'string' ? chunk : decoder.write(chunk)));
  stream.on('end', () => push(decoder.end() + '\n'));
}

/** @typedef {{send:(value:object|null, last?:boolean)=>void, finish:(error?:Error)=>void}} IO
 * @typedef {{start:()=>void|Promise<void>, line:(line:string)=>void,
 * close?:(code:number,tail:string)=>void, dispose?:(error?:Error)=>void}} Protocol */

function communicate(child, signal, connect, isolate) {
  return new Promise((resolve, reject) => {
    let protocol;
    let finished = false;
    let closed = false;
    let tail = Buffer.alloc(0);
    let problem;

    function release(code) {
      if (closed) return;
      closed = true;
      if (!finished) {
        protocol?.close?.(code, tail.toString('utf8'));
        if (!finished) finish(failure(failureCode(tail.toString('utf8'), code)));
      }
      tail = Buffer.alloc(0);
      if (problem) reject(problem);
      else resolve();
    }

    function finish(error) {
      if (finished) return;
      finished = true;
      // Ignore incidental stderr warnings on success. On failure the CLI may
      // have logged a transport error and then gone silent while reconnecting.
      problem = error;
      if (error?.code === 'internal' && error.name !== 'AbortError' && failureCode(tail.toString('utf8')) === 'network') {
        problem = failure('network');
      }
      signal.removeEventListener('abort', cancel);
      // Block other streams before waiting for this child's close event.
      if (error?.code === 'engine-isolation') isolate?.(error);
      protocol?.dispose?.(error);
      if (!closed) child.kill('SIGKILL');
    }

    function send(value, last = false) {
      const stream = child.stdin;
      if (closed || stream.destroyed || stream.writableEnded) throw failure();
      const data = value === null ? '' : JSON.stringify(value) + '\n';
      function written(error) {
        if (error) finish(safeError(error));
      }
      if (last) stream.end(data, written);
      else stream.write(data, written);
    }

    function cancel() {
      finish(signal.reason);
    }

    child.once('error', error => {
      finish(safeError(error));
      if (!child.pid) release(null);
    });
    child.once('close', release);
    for (const stream of [child.stdin, child.stdout, child.stderr]) {
      stream.on('error', error => finish(safeError(error)));
    }
    child.stderr.on('data', chunk => {
      if (!finished) tail = Buffer.concat([tail, Buffer.from(chunk).subarray(-4096)]).subarray(-4096);
    });
    readLines(child.stdout, line => {
      if (finished) return;
      try {
        protocol.line(line);
      } catch (error) {
        finish(safeError(error));
      }
    }, finish);
    signal.addEventListener('abort', cancel, { once: true });
    if (signal.aborted) return cancel();
    try {
      protocol = connect({ send, finish });
      Promise.resolve(protocol.start()).catch(finish);
    } catch (error) {
      finish(safeError(error));
    }
  });
}

/** Each session owns its child, protocol state and temporary folder until close.
 * @param {Context} context @param {'claude'|'codex'} name @param {string} file
 * @param {string[]} args @param {AbortSignal} signal @param {(io:IO)=>Protocol} connect
 * @param {Call['isolate']} [isolate] */
export async function runChild(context, name, file, args, signal, connect, isolate) {
  signal.throwIfAborted();
  const cwd = await mkdtemp(join(tmpdir(), 'uadm-child-'));
  let untrack;
  try {
    signal.throwIfAborted();
    const child = (context.spawn ?? spawnChild)(file, args, {
      cwd, env: environment(context.env, name), shell: false, stdio: ['pipe', 'pipe', 'pipe'],
    });
    untrack = track(child);
    await communicate(child, signal, connect, isolate);
  } finally {
    untrack?.();
    await rm(cwd, { recursive: true, force: true });
  }
}

function terminal(line, stage) {
  const marker = stage === 'write' ? 'end' : 'done';
  if (!line.includes(marker)) return false;
  const row = jsonLine(line);
  if (row?.t !== marker) return false;
  if (marker === 'end') return Object.keys(row).length === 1;
  // The rules layer checks the values against the actual portion and key.
  if (stage === 'judge') {
    return Object.keys(row).length === 4 && Number.isInteger(row.portion) &&
      Number.isInteger(row.pairs) && typeof row.key === 'string';
  }
  return Object.keys(row).length === 3 && Number.isInteger(row.portion) && Number.isInteger(row.read);
}

// Forward partial text immediately. Keep just enough state to find a split final line.
function output(stage, onText, first, checkTime) {
  let prefix = '';
  let pending = '';
  let bytes = 0;
  let ended = false;
  function append(delta) {
    checkTime();
    if (!delta || ended) return ended;
    // Some CLI versions emit login and quota errors as plain assistant text.
    if (prefix.length < 384) {
      prefix += delta.slice(0, 384 - prefix.length);
      if (!/^\s*\{/.test(prefix)) {
        const code = failureCode(prefix);
        if (code) throw failure(code);
      }
    }
    let from = 0;
    while (from < delta.length) {
      const newline = delta.indexOf('\n', from);
      const to = newline === -1 ? delta.length : newline + 1;
      pending += delta.slice(from, to);
      from = to;
      if (terminal(pending, stage)) {
        ended = true;
        break;
      }
      if (newline !== -1) pending = '';
    }
    const text = delta.slice(0, from);
    if (!bytes) first?.clear();
    bytes += Buffer.byteLength(text);
    if (bytes > LIMITS.modelBytes) throw failure('too-large');
    try {
      onText(text);
    } catch {
      throw failure();
    }
    return ended;
  }
  return { append, hasText: () => bytes > 0 };
}

/** @param {Engine['name']} name @param {(signal:AbortSignal)=>Promise<void>} start
 * @param {(input:object,call:Call)=>Promise<void>} run @returns {Engine} */
export function singleWriter(name, start, run) {
  let ready = false;
  let stopped = false;
  const active = new Set();
  let isolation;
  let notice = null;
  let noticeVersion = 0;

  function isolate(error) {
    if (isolation) return;
    isolation = error;
    for (const call of active) call.controller.abort(error);
  }

  async function perform(stage, input, onText, signal) {
    if (stopped || signal?.aborted) throw aborted();
    if (isolation) throw isolation;
    const exclusive = stage === 'write' || stage === 'start';
    if (active.size >= 4 || (active.size && (exclusive || [...active].some(call => call.exclusive)))) {
      throw failure('busy');
    }
    if (stage !== 'start' && !ready) throw failure('not-ready');
    const previousNotice = noticeVersion;
    const controller = new AbortController();
    const cancel = () => controller.abort(aborted());
    const expire = () => controller.abort(timeout());
    const first = stage === 'write' ? wallTimer(20000, expire) : undefined;
    const total = wallTimer({ start: 60000, write: 120000, edit: 60000, judge: 15000 }[stage], expire);
    function checkTime() {
      first?.check();
      total.check();
      controller.signal.throwIfAborted();
    }
    signal?.addEventListener('abort', cancel, { once: true });
    const operation = Promise.resolve().then(async () => {
      checkTime();
      if (stage === 'start') {
        await start(controller.signal);
        checkTime();
        ready = true;
      } else {
        const stream = output(stage, onText, first, checkTime);
        await run(input, { stage, signal: controller.signal, append: stream.append, isolate });
        checkTime();
        if (!stream.hasText()) throw failure();
      }
      // A call already running when a failure occurred cannot clear its notice.
      if (noticeVersion === previousNotice) notice = null;
    });
    const call = { operation, controller, exclusive };
    active.add(call);
    try {
      await operation;
    } catch (error) {
      // Skipping an edit while a blocked child is closing must not hide the isolation failure.
      if (error?.code === 'engine-isolation') {
        isolate(error);
        throw error;
      }
      const reason = controller.signal.reason;
      if (reason && reason.detail?.reason !== 'timeout') throw reason;
      const problem = safeError(error);
      if (problem.detail?.reason !== 'network') throw reason ?? problem;
      if (stage === 'edit' || stage === 'judge') {
        problem.message += ' 이 부분은 원문을 유지합니다.';
      }
      notice = problem.message;
      noticeVersion++;
      throw problem;
    } finally {
      first?.clear();
      total.clear();
      signal?.removeEventListener('abort', cancel);
      active.delete(call);
    }
  }

  return {
    name,
    get notice() {
      return isolation?.message ?? notice;
    },
    async start() {
      if (!ready || stopped || isolation) await perform('start');
    },
    write(input, onText, signal) {
      return perform('write', input, onText, signal);
    },
    edit(input, onText, signal) {
      return perform('edit', input, onText, signal);
    },
    judge(input, onText, signal) {
      return perform('judge', input, onText, signal);
    },
    async stop() {
      stopped = true;
      for (const call of active) call.controller.abort(aborted());
      await Promise.allSettled([...active].map(call => call.operation));
    },
  };
}
