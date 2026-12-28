import { spawn as spawnChild } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { locateBinary } from './locate.mjs';

/** @typedef {{stage:'outline'|'slide'|'edit', topic:string, count:number, n?:number, writer?:boolean, kind?:import('../../core/types.mjs').Kind}} GenerateMeta */
/** @typedef {{system:string,prompt:string,onText:(delta:string)=>void,signal:AbortSignal,meta?:GenerateMeta}} GenerateOptions */
/** @typedef {{name:'claude'|'codex'|'host'|'mock',modelOverride?:string,afterRun?:()=>void,start:(options?:{warm?:Array<{system:string,count:number}>})=>Promise<void>,generate:(options:GenerateOptions)=>Promise<{text:string}>,stop:()=>Promise<void>}} Engine */
/** @typedef {{env:Record<string,string|undefined>,spawn?:Function,mockSpeed?:number,securityCheck?:(name:string,status:'ok'|'warn'|'fail',message:string)=>void}} Context */
const messages = {
  'not-found': '실행 파일을 찾지 못했습니다. 설치 경로를 확인하십시오.',
  'not-logged-in': '로그인되어 있지 않습니다. 앱에서 로그인한 뒤 다시 실행하십시오.',
  'start-failed': '엔진을 시작하지 못했습니다. 설치와 실행 권한을 확인하십시오.',
  limit: '사용량 한도에 도달했습니다. 한도가 갱신될 때까지 기다리거나 다른 엔진으로 실행하십시오.',
  'tool-blocked': '도구 사용을 감지해 생성을 중단하고 이후 출력을 폐기했습니다. 도구 없이 작성하거나 호스트 모드를 사용하십시오.',
  timeout: '엔진이 응답하지 않습니다. 잠시 후 다시 시도하십시오.',
  failed: '내용을 생성하지 못했습니다. 로그인과 연결을 확인하십시오.',
  unsupported: '채팅창에서 주제를 말씀해 주십시오.'
};

export class EngineError extends Error {
  /** @param {keyof typeof messages} code @param {string} [message] */
  constructor(code, message = messages[code]) {
    super(message);
    this.name = 'EngineError';
    this.code = code;
  }
}

// Only classify diagnostics. Never interpolate any part of a provider response.
/** @param {unknown} diagnostic */
export function failureCode(diagnostic) {
  const value = typeof diagnostic === 'string' ? diagnostic : JSON.stringify(diagnostic ?? '');
  const text = value.toLowerCase().replace(/[-_ ]/g, '');
  if (/\b401\b/.test(value) || /notloggedin|unauthorized|authentication(?:required|error|failed)/.test(text) ||
      /please(?:run.{0,40}login|login|signin)|(?:invalid|expired)(?:api)?(?:key|token|session)/.test(text) ||
      /(?:session|token|login)(?:has)?expired|refresh(?:token)?(?:failed|reused|revoked)/.test(text)) return 'not-logged-in';
  if (/\b429\b/.test(value) || /(?:usage|rate|claude|session|weekly|monthly|daily)limit/.test(text) ||
      /(?:hit|reached|exceeded)(?:your|the|a)?limit|quotaexceeded|insufficientquota|toomanyrequests/.test(text)) return 'limit';
  return null;
}

/** @param {string} name @param {string} code */
export function engineMessage(name, code) {
  const label = { claude: 'Claude', codex: 'Codex', host: '호스트', mock: '데모' }[name] ?? '생성';
  const message = code === 'outline-failed' ? '목차를 만들지 못했습니다. 주제를 확인하고 다시 시도하십시오.'
    : messages[code] ?? messages.failed;
  return label + ' 엔진 · ' + message;
}

export const apiKeys = { claude: ['ANTHROPIC_API_KEY'], codex: ['OPENAI_API_KEY'] };

export function aborted() {
  return new DOMException('생성을 취소했습니다.', 'AbortError');
}

/** Resolve just before starting, even when the caller bypasses auto detection. */
export async function binary(name, context) {
  const found = await locateBinary(name, context);
  if (!found) throw new EngineError('not-found');
  return found.path;
}

// Large JSON events may carry a full message, but a damaged stream must stay bounded.
export function readLines(stream, consume) {
  const decoder = new StringDecoder('utf8');
  let pending = '';
  let dropping = false;
  const push = data => {
    const parts = data.split('\n');
    for (let i = 0; i < parts.length; i++) {
      if (!dropping) pending += parts[i];
      if (pending.length > 4 * 1024 * 1024) {
        pending = '';
        dropping = true;
      }
      if (i < parts.length - 1) {
        if (pending) consume(pending.trimEnd());
        dropping = false;
        pending = '';
      }
    }
  };
  stream.on('data', chunk => push(typeof chunk === 'string' ? chunk : decoder.write(chunk)));
  stream.on('end', () => push(decoder.end() + '\n'));
}

export function jsonLine(line) {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

const children = new Set();
function killAll() {
  for (const child of children) child.kill('SIGKILL');
}
function interrupted() {
  killAll();
  if (process.listenerCount('SIGINT') === 1) process.exitCode = 130;
}
function terminated() {
  killAll();
  if (process.listenerCount('SIGTERM') === 1) process.exitCode = 143;
}

function hungUp() {
  killAll();
  if (process.listenerCount('SIGHUP') === 1) process.exitCode = 129;
}

function track(child) {
  if (!children.size) {
    process.on('exit', killAll);
    process.on('SIGINT', interrupted);
    process.on('SIGTERM', terminated);
    process.on('SIGHUP', hungUp);
  }
  children.add(child);
  return () => {
    children.delete(child);
    if (!children.size) {
      process.off('exit', killAll);
      process.off('SIGINT', interrupted);
      process.off('SIGTERM', terminated);
      process.off('SIGHUP', hungUp);
    }
  };
}

// Pass the desktop's discovery paths, never relay server tokens or parent session markers.
function paths(env, name) {
  const result = {};
  // File mentions in user-supplied text must stay text, even without tool calls.
  if (name === 'claude') result.CLAUDE_CODE_DISABLE_ATTACHMENTS = '1';
  const keys = ['HOME', 'USER', 'LOGNAME', 'PATH', 'TMPDIR', 'LANG', 'LC_ALL', 'NODE_EXTRA_CA_CERTS',
    name === 'codex' ? 'CODEX_HOME' : 'CLAUDE_CONFIG_DIR'];
  for (const key of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY']) keys.push(key, key.toLowerCase());
  if (env.UAS_USE_API_KEY === '1') keys.push(...apiKeys[name]);
  for (const key of keys) {
    if (env[key] !== undefined) result[key] = env[key];
  }
  return result;
}

/** Each invocation owns one cwd. Close and spawn failure share the same cleanup path. */
export async function launch(context, name, file, args, onLine, onClose) {
  let cwd;
  let child;
  try {
    cwd = await mkdtemp(join(tmpdir(), 'uas-child-'));
    child = (context.spawn ?? spawnChild)(file, args, {
      cwd, env: paths(context.env, name), shell: false, stdio: ['pipe', 'pipe', 'pipe']
    });
  } catch {
    if (cwd) await rm(cwd, { recursive: true, force: true });
    throw new EngineError('start-failed');
  }
  const untrack = track(child);
  let ended = false;
  let tail = Buffer.alloc(0);
  let release;
  const closed = new Promise(resolve => { release = resolve; });
  const end = (code, error) => {
    if (ended) return;
    ended = true;
    untrack();
    onClose(code, error, tail.toString('utf8'));
    tail = Buffer.alloc(0);
    rm(cwd, { recursive: true, force: true }).then(release, release);
  };
  child.once('error', () => end(null, new EngineError('start-failed')));
  child.once('close', code => end(code));
  for (const stream of [child.stdin, child.stdout, child.stderr]) {
    stream?.on('error', () => { if (!ended) child.kill('SIGKILL'); });
  }
  child.stderr?.on('data', chunk => {
    tail = Buffer.concat([tail, Buffer.from(chunk).subarray(-4096)]).subarray(-4096);
  });
  readLines(child.stdout, onLine);
  return {
    child, closed,
    kill() {
      if (!ended) child.kill('SIGKILL');
      return closed;
    }
  };
}
