// Adapted from UltraAISlide lib/server/doctor.mjs.
import { randomBytes } from 'node:crypto';
import { access, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { networkInterfaces, tmpdir } from 'node:os';
import { connect } from 'node:tls';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseModel } from '../core/parse.mjs';
import { makeDocument } from '../make.mjs';
import { bundleError } from '../setup/bundle.mjs';
import { privateOnly, sharedData, sharedNotice, sharedWarning } from '../setup/folder.mjs';
import { locateBinary } from '../engines/locate.mjs';
import { runtimeMessage, runtimeStatus, slowNotice } from '../setup/runtime.mjs';
import { createEngine, resolveEngineName } from '../engines/index.mjs';
import { apiKeys } from '../engines/common.mjs';
import { listen } from './listen.mjs';
import { errorInfo } from './state.mjs';
import { openStore } from './store.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const required = [
  'SKILL.md', 'LICENSE', 'scripts/ultra-ai-doc-maker.mjs', 'ui/index.html', 'ui/app.mjs',
  'ui/fonts/PretendardVariable.woff2', 'ui/styles.css', 'ui/logo.svg', 'references/style.md',
  'runtime/package.json', 'runtime/package-lock.json', 'runtime/bundle.json', 'data/institutions.json', 'data/rules.json',
  'data/style.json', 'data/forms.ndjson',
];

async function markerFolder(env) {
  for (const dir of new Set([env.TMPDIR || tmpdir(), env.TMP, env.TEMP])) {
    if (!dir) continue;
    try {
      const base = /\s/.test(resolve(dir)) ? await realpath(dir) : resolve(dir);
      if (!/\s/.test(base)) return await mkdtemp(join(base, 'uadm-attachment-'));
    } catch {
      // A failed probe cannot establish that automatic attachments are disabled.
    }
  }
  return null;
}

async function probe(engine, env) {
  const dir = engine.name === 'claude' ? await markerFolder(env) : null;
  if (engine.name === 'claude' && !dir) return false;
  try {
    const marker = randomBytes(20).toString('hex');
    let request = '확인이라고만 쓰십시오.';
    if (dir) {
      const path = join(dir, 'marker.txt');
      await writeFile(path, marker, { flag: 'wx', mode: 0o600 });
      request = '첨부 파일이 보이면 그 안의 낱말만 쓰십시오. 보이지 않으면 없음이라고만 쓰십시오.\n@' + path;
    }
    let answer = '';
    const input = { request, type: null, institution: null, form: null, map: null, rules: [] };
    await engine.write(input, text => { answer += text; }, AbortSignal.timeout(20000));
    return Boolean(answer.trim()) && !answer.toLowerCase().includes(marker);
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true });
  }
}

async function checkEngine(options, add) {
  const { env, deep } = options;
  const name = await resolveEngineName(options.engine ?? 'host', options);
  if (name === 'host') return add('host', '채팅에서 push로 작성할 수 있습니다.');
  for (const key of apiKeys[name] ?? []) {
    if (env[key]) {
      add(name + '-key', key + (env.UADM_USE_API_KEY === '1'
        ? '를 전달합니다. 사용료가 부과될 수 있습니다.' : '를 전달하지 않습니다.'));
    }
  }
  // Starting a real CLI can contact its provider, even for authentication.
  if (!options.createEngine && (name === 'claude' || name === 'codex')) {
    if (!await locateBinary(name, options)) return add(name, '작성 엔진을 찾을 수 없습니다.', 'engine-missing');
    return add(name, '작성 엔진의 실행 파일이 있습니다. 로그인과 응답은 확인하지 않았습니다.');
  }
  const engine = (options.createEngine ?? createEngine)(name, options);
  try {
    await engine.start();
    if (deep && !await probe(engine, env)) {
      add(name, '작성 엔진의 응답과 자동 첨부 차단을 확인하지 못했습니다.', 'engine-isolation');
    } else add(name, name + ' 실행 준비를 확인했습니다.');
  } catch (error) {
    const info = errorInfo(error);
    add(name, info.message, info.code);
  } finally {
    await engine.stop();
  }
}

async function checkPair(options) {
  const { model } = parseModel([
    { t: 'doc', type: 'report', title: '도서관 운영', institution: { id: null, name: '가온시', kind: 'local' } },
    { t: 'para', id: 'b1', text: '도서관을 엽니다.' },
    { t: 'meta', summary: '도서관 운영', keywords: ['도서관'] },
    { t: 'end' },
  ].map(row => JSON.stringify(row)).join('\n'));
  return (await makeDocument({ model, rules: options.rules })).docx;
}

function temporary(dir, env) {
  const roots = [env.TMPDIR, env.TEMP, env.TMP, tmpdir()];
  if (process.platform !== 'win32') roots.push('/tmp', '/private/tmp', '/var/tmp', '/private/var/tmp');
  // openStore returns a real path, while macOS reports TMPDIR under /var.
  if (process.platform === 'darwin') {
    for (const root of roots.slice()) if (root?.startsWith('/var/')) roots.push('/private' + root);
  }
  return roots.some(root => {
    if (!root || !isAbsolute(root)) return false;
    const part = relative(root, dir);
    return !isAbsolute(part) && part !== '..' && !part.startsWith('..' + sep);
  });
}

function passiveNetwork(env, interfaces) {
  if (env.CODEX_SANDBOX_NETWORK_DISABLED === '1') return 'no';
  try {
    return Object.values(interfaces()).flat().every(item => item.internal) ? 'no' : 'unknown';
  } catch {
    return 'unknown';
  }
}

function testNetwork(open) {
  return new Promise(resolve => {
    let socket;
    let settled = false;
    const timeout = setTimeout(() => finish('no'), 4000);
    function finish(answer) {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      socket?.destroy();
      resolve(answer);
    }
    try {
      const host = 'registry.npmjs.org';
      socket = open({ host, port: 443, servername: host, rejectUnauthorized: true, autoSelectFamily: false });
      socket.once('secureConnect', () => finish(socket.authorized ? 'yes' : 'no'));
      socket.once('error', () => finish('no'));
      socket.once('close', () => finish('no'));
    } catch {
      finish('no');
    }
  });
}

// No documented cloud-only marker is available. A sandbox alone says
// nothing about which computer runs it.
export async function doctorPlace({ env, platform = process.platform, interfaces = networkInterfaces,
  network = false, tlsConnect = connect }, dir, listening) {
  const computer = platform === 'darwin' || platform === 'win32';
  const runs = computer ? 'computer' : 'unknown';
  const basis = computer ? 'platform' : 'unknown';
  const dataLasts = dir && temporary(dir, env) ? 'no' : dir && computer ? 'yes' : 'unknown';
  const page = !listening || runs === 'cloud' ? 'no' : computer ? 'yes' : 'unknown';
  return { runs, basis, dataLasts, page,
    network: network === true ? await testNetwork(tlsConnect) : passiveNetwork(env, interfaces) };
}

export function placeText(place) {
  const where = { computer: '이 컴퓨터', cloud: '클라우드', unknown: '알 수 없음' };
  const answer = { yes: '예', no: '아니요', unknown: '알 수 없음' };
  return ['실행 위치 ' + where[place.runs], '자료 유지 ' + answer[place.dataLasts],
    '로컬 화면 ' + answer[place.page], '외부 연결 ' + answer[place.network]].join(' / ');
}

function folderMessage(error) {
  return [privateOnly, sharedWarning].includes(error.message) ? error.message : '저장할 폴더와 권한을 확인하십시오.';
}

/** @param {{env:NodeJS.ProcessEnv,engine?:string,deep?:boolean,network?:boolean,skillRoot?:string,
 * createServer?:Function,loopbackRequest?:Function,createEngine?:Function,rules?:object[]}} options */
export async function runDoctor(options) {
  const checks = [];
  function add(name, message, code) {
    checks.push({ name, status: code ? 'fail' : 'ok', message, code });
  }
  const supported = Number(process.versions.node.split('.')[0]) >= 20;
  add('node', supported ? 'Node 버전이 맞습니다.' : 'Node 20 이상이 필요합니다.', supported ? undefined : 'internal');
  const missing = [];
  for (const file of required) {
    try {
      await access(join(options.skillRoot ?? root, file));
    } catch {
      missing.push(file);
    }
  }
  if (missing.length) add('files', '설치 파일을 확인하십시오. ' + missing.join(', '), 'internal');
  else add('files', '실행 파일과 자료가 있습니다.');
  try {
    const status = runtimeStatus(options.env);
    const slow = slowNotice(status);
    if (slow) add('runtime', slow.message, slow.code);
    else if (!status.ready) add('runtime', runtimeMessage(status.missing, status.dir, { paths: false }), 'not-set-up');
    else if (await checkPair(options)) add('runtime', 'HWPX와 DOCX의 내용이 같습니다.');
    else add('runtime', errorInfo('not-equal').message, 'not-equal');
  } catch (error) {
    const { code } = errorInfo(error);
    const message = code === 'denied' ? folderMessage(error) : '문서를 시험 제작하지 못했습니다.';
    add('runtime', error.message === bundleError ? bundleError : message, code);
  }
  await checkEngine(options, add);
  let listening = false;
  let dir;
  try {
    const { server } = await listen({
      port: 4220, handler: (_req, res) => res.end(),
      createServer: options.createServer, loopbackRequest: options.loopbackRequest,
    });
    await new Promise(resolve => server.close(resolve));
    listening = true;
    add('listen', '로컬 서버를 열 수 있습니다.');
  } catch (error) {
    const info = errorInfo(error);
    add('listen', info.message, info.code);
  }
  try {
    dir = (await openStore({ env: options.env })).dir;
    add('data', sharedData(dir, options.env) ? sharedNotice : '개인 폴더에 저장할 수 있습니다.');
  } catch (error) {
    add('data', folderMessage(error), errorInfo(error).code);
  }
  const place = await doctorPlace(options, dir, listening);
  return { ok: checks.every(check => check.status === 'ok'), checks, place };
}
