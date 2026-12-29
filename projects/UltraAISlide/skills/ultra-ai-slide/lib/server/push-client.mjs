import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { APP_ID, VERSION, MAX_SLIDES, DEFAULT_SLIDES } from '../core/constants.mjs';
import { readStates } from './state.mjs';
import { UsageError } from './listen.mjs';

/** @typedef {{env:Record<string,string|undefined>,cwd:string,stdin:NodeJS.ReadableStream,stdout:NodeJS.WritableStream,stderr:NodeJS.WritableStream,port?:string,url?:string,run?:string,json?:boolean,skippedLine?:(issue:{line:number,reason:string})=>string,request?:Function,wait?:number,sleep?:Function,now?:()=>number}} ClientOptions */
const denied = error => ['EACCES', 'EPERM'].includes(error?.code);
const refused = code => Object.assign(new Error('서버 요청에 실패했습니다.'), { code });
const messages = {
  starting: '엔진이 아직 준비되지 않았습니다. 잠시 후 다시 시도하십시오.',
  'run-mismatch': '현재 발표 자료의 실행 ID가 요청과 다릅니다. 실행 ID와 포트를 확인하십시오.',
  'not-found': '해당 실행을 찾지 못했습니다. 실행 ID와 포트를 확인하십시오.',
  'not-ready': '발표 자료가 아직 완성되지 않았습니다. --wait로 대기 시간을 늘리십시오.',
  'ended': '실행이 취소되었거나 오류로 끝났습니다. 새 실행을 시작하십시오.',
  busy: '이미 발표 자료를 만들고 있습니다. 완료한 뒤 다시 시도하십시오.',
  'slide-busy': '다른 작성자가 이 장을 작성하고 있습니다. 완료한 뒤 다시 시도하십시오.',
  'no-outline': '목차를 받지 못했습니다. push --outline을 먼저 실행하십시오.',
  'unknown-slide': '목차에 없는 장입니다. 번호를 확인하십시오.',
  'not-host': '서버를 중지한 뒤 serve --engine host로 다시 실행하십시오.',
  'too-large': '입력 크기를 줄여 다시 시도하십시오.'
};

export function clientFailure(error, stderr) {
  if (error instanceof UsageError) throw error;
  if (denied(error)) {
    stderr.write('로컬 서버에 연결할 권한이 없습니다. 이번 연결 명령 하나만 승인하거나 build로 HTML 파일을 만드십시오.\n');
    return 4;
  }
  const message = Object.hasOwn(messages, error?.code) ? messages[error.code] :
    '서버를 찾지 못했거나 요청이 거절되었습니다. serve 실행 상태와 주소를 확인하십시오.';
  stderr.write(message + '\n');
  return 6;
}

function request({ port, path, token, body = '', writer, binary, expectedRun }) {
  const method = token ? 'POST' : 'GET';
  const headers = token ? {
    'X-UAS-Token': token, 'X-UAS-Client': 'cli',
    'Content-Type': writer ? 'text/plain; charset=utf-8' : 'application/json',
    'Content-Length': Buffer.byteLength(body)
  } : {};
  if (writer) headers['X-UAS-Writer'] = writer;
  if (expectedRun !== undefined) headers['X-UAS-Run'] = expectedRun;
  return new Promise((resolve, reject) => {
    const req = httpRequest({ hostname: '127.0.0.1', port, path, method, headers, agent: false }, res => {
      const chunks = [];
      let length = 0;
      res.on('data', bytes => {
        length += bytes.length;
        if (length > (binary ? 33554432 : 4194304)) req.destroy(refused());
        else chunks.push(bytes);
      });
      res.on('error', reject);
      res.on('end', () => {
        try {
          if (binary && res.statusCode === 200) return resolve({ headers: res.headers, bytes: Buffer.concat(chunks) });
          const data = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
          if (res.statusCode >= 200 && res.statusCode < 300) resolve(data);
          else reject(refused(data.error?.code));
        } catch {
          reject(refused());
        }
      });
    });
    req.on('error', reject);
    const timer = setTimeout(() => req.destroy(refused()), token || binary ? 12000 : 1500);
    req.once('close', () => clearTimeout(timer));
    req.end(body);
  });
}

export async function health(port, send = request) {
  try {
    const info = await send({ port, path: '/api/health' });
    return info?.app === APP_ID && info.version === VERSION && typeof info.instanceId === 'string' && info.instanceId
      ? info : null;
  } catch (error) {
    if (denied(error)) throw error;
    return null;
  }
}

// A startup wait shares the command's deadline with outline or download waits.
export async function waitForReady(port, info, { request: send, now = Date.now, sleep = wait }, until) {
  const instance = info?.instanceId;
  while (info?.starting) {
    const left = until - now();
    if (left <= 0) throw refused('starting');
    await sleep(Math.min(250, left));
    info = await health(port, send);
    if (instance !== info?.instanceId) throw refused('not-found');
  }
  return info;
}

export async function connect(options, until = (options.now ?? Date.now)() + (options.wait ?? 30) * 1000) {
  const { env, url, request: send = request } = options;
  let port = Number(options.port);
  if (url) {
    const match = /^http:\/\/(?:127\.0\.0\.1|localhost):(\d{1,5})\/?$/.exec(url);
    if (!match || Number(match[1]) < 1 || Number(match[1]) > 65535 || (port && port !== Number(match[1]))) {
      throw new UsageError('로컬 서버의 주소와 포트 번호를 확인하십시오.');
    }
    port = Number(match[1]);
  }
  const states = (await readStates(env)).filter(state => !port || state.port === port);
  if (!states.length && url && env.UAS_TOKEN?.length >= 32) {
    states.push({ port, token: env.UAS_TOKEN });
  }
  for (const state of states) {
    let info = await health(state.port, send);
    if (!info || (state.instanceId && info.instanceId !== state.instanceId)) continue;
    info = await waitForReady(state.port, info, options, until);
    const instanceId = info.instanceId;
    return {
      info, state,
      async refresh() {
        const latest = await health(state.port, send);
        if (latest?.instanceId !== instanceId) throw refused();
        return latest;
      },
      post(path, body = '', writer) {
        return send({ port: state.port, token: state.token, path, body, writer, expectedRun: options.run });
      }
    };
  }
  throw refused();
}
function print(options, line, data) {
  options.stdout.write((options.json ? JSON.stringify(data) : line) + '\n');
}

/** @param {ClientOptions} options @returns {Promise<number>} */
export async function stopServer(options) {
  try {
    const client = await connect(options);
    await client.post('/api/shutdown');
    print(options, 'stopped', { stopped: true });
    return 0;
  } catch (error) {
    return clientFailure(error, options.stderr);
  }
}

// Flush complete lines from each read. Keep UTF-8 fragments together until a newline.
async function* batches(options) {
  const input = options.file && options.file !== '-' ? createReadStream(resolve(options.cwd, options.file)) : options.stdin;
  let tail = Buffer.alloc(0);
  let total = 0;
  try {
    for await (const chunk of input) {
      const buffer = Buffer.from(chunk);
      total += buffer.length;
      if (total > 2097152) throw refused('too-large');
      const block = Buffer.concat([tail, buffer]);
      let offset = 0;
      while (offset < block.length) {
        const last = block.lastIndexOf(10, Math.min(block.length, offset + 262144) - 1);
        if (last < offset) break;
        yield block.toString('utf8', offset, last + 1);
        offset = last + 1;
      }
      tail = block.subarray(offset);
      if (tail.length > 262144) throw refused('too-large');
    }
  } catch (error) {
    if (error.code === 'too-large') throw error;
    throw new UsageError('입력 파일을 읽을 수 없습니다. 경로와 읽기 권한을 확인하십시오.');
  }
  if (tail.length) yield tail.toString('utf8');
}

// Keep the initial board size in step with a combined file's deck header.
function runInput(options, first) {
  let header;
  try {
    const row = JSON.parse(first.split('\n', 1)[0]);
    if (row?.t === 'deck') header = row;
  } catch {
    // The assembler reports a malformed first line with its original line number.
  }
  const count = Number(header?.count);
  const title = typeof header?.title === 'string' ? header.title.trim() : '';
  return {
    topic: options.topic ?? (title || '발표 자료'),
    count: options.count ?? (Number.isInteger(count) && count >= 1 && count <= MAX_SLIDES ? count : DEFAULT_SLIDES)
  };
}

// Check a reply of the lines request before its numbers are added up or sorted.
function linesReply(reply) {
  const count = value => Number.isSafeInteger(value) && value >= 0;
  const list = value => Array.isArray(value) && value.every(entry => count(entry?.line));
  const { accepted, skipped, unused = [], unusedOmitted = 0 } = reply ?? {};
  if (!count(accepted) || !list(skipped) || !list(unused) || !count(unusedOmitted)) throw refused();
  return { accepted, skipped, unused, unusedOmitted };
}

/** @param {ClientOptions & {outline?:boolean,slide?:number,file?:string,topic?:string,count?:number,finish?:boolean}} options
 * @returns {Promise<number>} */
export async function pushLines(options) {
  try {
    const now = options.now ?? Date.now;
    const until = now() + (options.wait ?? 30) * 1000;
    const client = await connect(options, until);
    let info = client.info;
    if (info.engine !== 'host' && !options.run) throw refused('not-host');
    const writer = randomUUID();
    const source = options.outline ? 'outline' : options.slide ? 'slide' : 'combined';
    let runId = options.run ?? info.run?.id;
    const issues = [];
    let lineOffset = 0;
    let accepted = 0;
    let skipped = 0;
    let unusedTotal = 0;
    async function retry() {
      if (now() + 500 > until) throw refused('no-outline');
      await (options.sleep ?? wait)(500);
      info = await client.refresh();
      // A retry may discover a different deck. Never retarget an explicit run.
      runId = options.run ?? info.run?.id;
    }
    async function deliver(text, final) {
      for (;;) {
        if (!runId && source === 'slide') {
          await retry();
          continue;
        }
        if (!/^[\w-]+$/.test(runId || '')) throw refused();
        const query = new URLSearchParams({ source, final: final ? '1' : '0' });
        if (options.slide) query.set('n', String(options.slide));
        try {
          const result = linesReply(await client.post('/api/runs/' + runId + '/lines?' + query, text, writer));
          accepted += result.accepted;
          skipped += result.skipped.length;
          unusedTotal += result.unused.length + result.unusedOmitted;
          // Both lists are in request order. Preserve field order within a line,
          // even when an accepted line has several unused fields.
          const room = 20 - issues.length;
          const pending = result.skipped.slice(0, room).concat(result.unused.slice(0, room));
          for (const issue of pending.sort((a,b) => a.line - b.line).slice(0, room)) {
            issues.push({ ...issue, line: lineOffset + issue.line });
          }
          // Only the final unterminated line can arrive without a newline.
          lineOffset += text.split('\n').length - 1;
          return;
        } catch (error) {
          if (source !== 'slide' || error.code !== 'no-outline') throw error;
          await retry();
        }
      }
    }
    if (options.file || !options.finish) {
      let started = false;
      for await (const text of batches(options)) {
        if (!started && source !== 'slide') {
          const created = await client.post('/api/runs', JSON.stringify(runInput(options, text)));
          runId = created.runId;
        }
        started = true;
        await deliver(text, false);
      }
      if (started || (options.run && source === 'slide')) await deliver('', true);
    }
    if (options.finish) {
      if (!runId || !/^[\w-]+$/.test(runId)) throw refused('no-outline');
      await client.post('/api/runs/' + runId + '/finish');
    }
    // Omitted by the parser's limits or by the 20 entries of `issues`.
    const unusedOmitted = unusedTotal - issues.filter(issue => issue.reason === 'unused-text').length;
    if (!options.json) {
      for (const issue of issues) {
        const message = issue.reason === 'unused-text'
          ? issue.line + '번째 줄을 반영했지만 ' + JSON.stringify(issue.detail) + ' 필드의 글은 표시되지 않습니다.'
          : options.skippedLine?.(issue) ?? (issue.line + '번째 줄을 건너뛰었습니다. 사유는 ' + issue.reason + '입니다.');
        options.stderr.write(message + '\n');
      }
    }
    if (unusedOmitted) options.stderr.write('화면에 표시되지 않은 글 중 ' + unusedOmitted + '건은 경고 한도를 넘어 필드명을 생략했습니다.\n');
    print(options, 'accepted ' + accepted + ', skipped ' + skipped + (runId ? ', runId ' + runId : ''),
      { runId: runId ?? null, accepted, skipped, issues, ...(unusedOmitted && { unusedOmitted }) });
    return 0;
  } catch (error) {
    return clientFailure(error, options.stderr);
  }
}

// Fetch a precise revision from the server that actually owns this run.
// This works for older retained runs even while a newer deck is being built.
/** @param {ClientOptions & {run:string,pptx?:string}} options */
export async function downloadRun(options) {
  const { env, run, request: send = request, now = Date.now, sleep = wait } = options;
  if (!/^[\w-]{1,128}$/.test(run)) throw refused('not-found');
  const until = now() + (options.wait ?? 120) * 1000;
  const states = await readStates(env);
  const ports = options.port ? [Number(options.port)] : [...new Set(states.map(s => s.port))];
  const base = '/api/runs/' + run + '/deck.';
  for (const port of ports) {
    let info = await health(port, send);
    const known = states.filter(state => state.port === port);
    if (!info || (known.length && !known.some(s => s.instanceId === info.instanceId))) continue;
    info = await waitForReady(port, info, options, until);
    if (info.run?.id === run && ['cancelled', 'error'].includes(info.run.status)) throw refused('ended');
    const get = async ext => {
      const result = await send({ port, path: base + ext, binary: true });
      if (result.headers['x-uas-run'] !== run || !result.headers['x-uas-revision'] || !result.bytes?.length) throw refused('not-found');
      return result;
    };
    let retryPair = true;
    for (;;) {
      let editing = false;
      try {
        const { headers, bytes } = await get('html');
        const slides = Number(headers['x-uas-slides']);
        const fallbacks = (headers['x-uas-fallbacks'] || '').split(',').filter(Boolean).map(Number);
        if (!Number.isInteger(slides) || slides < 1 || slides > MAX_SLIDES ||
            fallbacks.some(n => !Number.isInteger(n) || n < 1 || n > slides)) throw refused();
        editing = headers['x-uas-editing'] === '1' && now() < until;
        if (!editing) {
          const pptx = options.pptx ? await get('pptx') : null;
          if (!pptx || pptx.headers['x-uas-revision'] === headers['x-uas-revision']) {
            return { html: bytes, pptx: pptx?.bytes, slides, fallbacks };
          }
          // An edit can commit between the two downloads even at the deadline.
          if (retryPair) {
            retryPair = false;
            continue;
          }
        }
      } catch (error) {
        if (error.code === 'not-found') break;
        if (error.code !== 'not-ready') throw error;
      }
      if (!editing && now() >= until) throw refused('not-ready');
      await sleep(Math.min(500, Math.max(0, until - now())));
      const latest = await health(port, send);
      if (latest?.instanceId !== info.instanceId) throw refused('not-found');
      if (latest.run?.id === run && ['cancelled', 'error'].includes(latest.run.status)) throw refused('ended');
    }
  }
  throw refused('not-found');
}
