import { access } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { apiKeys, engineMessage } from './engines/common.mjs';
import { locateBinary } from './engines/locate.mjs';
import { createEngine, resolveEngineName } from './engines/index.mjs';
import { listen } from './listen.mjs';
import { openStore } from './store.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const required = [
  'SKILL.md', 'scripts/ultra-ai-slide.mjs', 'ui/index.html', 'ui/app.mjs', 'ui/styles.css',
  'lib/core/layout.mjs', 'lib/core/spec.mjs', 'lib/core/render.mjs', 'lib/core/themes.mjs',
  'lib/deck/build-html.mjs', 'lib/deck/build-pptx.mjs', 'lib/deck/player.css', 'lib/deck/player.client.js',
  'vendor/pretendard/PretendardVariable.woff2', 'vendor/pretendard/metrics.mjs',
  'vendor/lucide/icons.mjs', 'vendor/pptxgenjs/pptxgen.mjs'
];

/** @param {{env:Record<string,string|undefined>,engine?:string,deep?:boolean,skillRoot?:string,spawn?:Function,createServer?:Function,home?:string,mockSpeed?:number}} options
 * @returns {Promise<{ok:boolean,checks:Array<{name:string,status:'ok'|'warn'|'fail',message:string}>}>} */
export async function runDoctor(options) {
  const { env, engine = 'auto', deep, skillRoot = root, createServer } = options;
  const checks = [];
  const add = (name, status, message) => checks.push({ name, status, message });
  const recent = Number(process.versions.node.split('.')[0]) >= 20;
  add('node', recent ? 'ok' : 'fail', 'Node ' + process.version + (recent ? '에서 실행할 수 있습니다.' : '입니다. 20 이상을 설치하십시오.'));
  const missing = [];
  for (const name of required) {
    try {
      await access(join(skillRoot, name));
    } catch {
      missing.push(name);
    }
  }
  add('files', missing.length ? 'fail' : 'ok', missing.length
    ? missing.join(', ') + ' 파일이 없습니다. 스킬 폴더 전체를 다시 설치하십시오.'
    : '실행 파일과 글꼴이 준비되었습니다. build로 저장할 수 있습니다.');
  const selected = await resolveEngineName(engine, options);
  const names = engine === 'auto' ? ['claude', 'codex'] : [selected];
  if (!names.includes(selected)) names.push(selected);
  let available = false;
  for (const name of names) {
    const optional = engine === 'auto' && selected !== name;
    if (name === 'host') {
      add(name, 'ok', '채팅창에서 push로 내용을 보낼 수 있습니다. 별도 로그인이 필요 없습니다.');
      continue;
    }
    if (name !== 'mock') {
      for (const key of apiKeys[name]) {
        if (!env[key]) continue;
        const enabled = env.UAS_USE_API_KEY === '1';
        add(name + '-key', enabled ? 'warn' : 'ok', key + (enabled
          ? '를 엔진에 전달합니다. API 사용료가 부과될 수 있습니다.'
          : '가 설정되어 있으나 전달하지 않습니다. API 사용료를 확인한 뒤 필요하면 UAS_USE_API_KEY=1을 지정하십시오.'));
      }
      const location = await locateBinary(name, options);
      if (!location) {
        add(name, optional ? 'warn' : 'fail', name + ' 실행 파일이 없습니다. 설치하거나 호스트 모드를 사용하십시오.');
        continue;
      }
      const source = { app: '앱 번들', env: '환경 변수', path: 'PATH' }[location.source];
      add(name, 'ok', source + '에서 ' + name + ' 실행 파일을 찾았습니다. 아래 로그인 결과를 확인하십시오.');
    }
    const adapter = createEngine(name, { ...options, securityCheck: add });
    const system = '한 줄로만 답하십시오. 도구를 쓰지 마십시오.';
    let started = false;
    try {
      // Validate per-thread config on an empty thread without starting a model turn.
      await adapter.start(name === 'codex' ? { warm: [{ system, count: 1 }] } : undefined);
      started = true;
      add(name + '-login', 'ok', name === 'mock' ? '데모는 로그인 없이 실행할 수 있습니다.'
        : name === 'claude' && !deep ? 'Claude 사전 확인을 통과했습니다. 실제 답변은 --deep에서만 요청하므로 doctor --engine claude --deep으로 확인하십시오.'
          : name + ' 사전 확인을 통과했습니다. ' + (deep ? '생성 결과를 확인하십시오.' : '--deep으로 생성을 시험할 수 있습니다.'));
      if (deep) {
        const start = Date.now();
        const result = await adapter.generate({
          system, prompt: '확인이라고만 쓰십시오.',
          onText() {}, signal: AbortSignal.timeout(20000), meta: { stage: 'slide', topic: '확인', count: 3, n: 1, kind: 'cover' }
        });
        if (!result.text.trim()) throw new Error('empty');
        add(name + '-deep', 'ok', name + '에서 ' + (Date.now() - start) + 'ms 만에 생성했습니다. serve로 시작하십시오.');
      }
      available = true;
    } catch (error) {
      add(name + (started ? '-deep' : '-login'), optional ? 'warn' : 'fail',
        engineMessage(name, error.code));
    } finally {
      await adapter.stop();
    }
  }
  if (engine === 'auto' && !available) add('engine', 'fail', '사용할 생성 엔진이 없습니다. serve --engine host를 사용하십시오.');
  try {
    const { server } = await listen({ handler: (_req, res) => res.end(), port: 4210, allowReuse: false, createServer });
    await new Promise(resolve => server.close(resolve));
    add('listen', 'ok', '로컬 포트를 열 수 있습니다. serve로 시작하십시오.');
  } catch (error) {
    add('listen', error.code === 'listen-denied' ? 'fail' : 'warn',
      error.code === 'listen-denied' ? error.message : '포트를 확인할 수 없습니다. --port로 다른 번호를 지정하십시오.');
  }
  const store = await openStore({ env, home: options.home ?? env.HOME ?? homedir() });
  add('data', store ? 'ok' : 'warn', store ? store.dir + ' 폴더에 저장합니다. --data-dir로 바꿀 수 있습니다.'
    : '자동 저장이 어렵습니다. --data-dir로 쓸 수 있는 폴더를 지정하십시오.');
  return { ok: !checks.some(c => c.status === 'fail'), checks };
}
