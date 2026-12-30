// Adapted from UltraAISlide lib/server/cli.mjs.
import { randomBytes, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { DOC_TYPES, EXIT_CODES, LIMITS } from '../core/constants.mjs';
import { repeatedKey, repeatedRow } from '../core/parse.mjs';
import { DocError } from '../core/types.mjs';
import {
  buildVersion, checksOf, conversionErrorInfo, convertChecked, documentRules, docxIssue, editsOf, editVersion,
  InputError, inspectEdits, portionOf, prepareEdits, refusedError, validFormId,
} from '../make.mjs';
import { safeFileName, cleanText } from '../core/text.mjs';
import { lookupInstitution } from '../rules/institutions.mjs';
import { connected, formsAgain } from '../setup/folder.mjs';
import { setup } from '../setup/setup.mjs';
import { runtimeStatus, slowNotice } from '../setup/runtime.mjs';
import { readHwpxContent } from '../hwpx/content.mjs';
import { readDocxContent } from '../docx/content.mjs';
import { checkContent } from '../rules/engine.mjs';
import { searchForms, loadForm, openOwnForm, loadMap, saveMap } from '../forms/catalog.mjs';
import { analyseForm } from '../forms/analyse.mjs';
import { readExchange } from '../exchange/read.mjs';
import { createEngine, resolveEngineName } from '../engines/index.mjs';
import { fetchLogo } from '../logo/catalogue.mjs';
import { maxPictureBytes } from '../logo/picture.mjs';
import { listLogos, loadLogo, removeLogo, saveLogo } from '../logo/store.mjs';
import {
  createApp, logoAgreement, logoConsent, logoError, logoInstitution, logoInfo, logoSource,
} from './http.mjs';
import { parseDocumentLines } from './session.mjs';
import { isContactQuestion, isDepartmentQuestion } from './contact.mjs';
import { idleTimer, listen, resolvePort } from './listen.mjs';
import { errorInfo, localErrorInfo, removeState, runtimeNotice, writeState } from './state.mjs';
import { openStore, savePair, writeFiles } from './store.mjs';
import { connect, downloadDocument, pushLines, repeated } from './push-client.mjs';
import { placeText, runDoctor } from './doctor.mjs';
import { writeLaunchConfig } from './launch-config.mjs';
import { withMockForms } from './mock-form.mjs';

/** @typedef {{stdin:NodeJS.ReadableStream, stdout:NodeJS.WritableStream, stderr:NodeJS.WritableStream,
 * env:NodeJS.ProcessEnv, cwd:string, rules?:object[], createServer?:Function, loopbackRequest?:Function,
 * setupRunner?:Function}} IO */
const flags = {
  setup: 'yes',
  doctor: 'engine deep network',
  build: 'out name given edit confirm overwrite allow-other-institution no-logo logo embed-fonts',
  prose: 'doc portion port given',
  check: 'institution type',
  convert: 'out embed-fonts',
  'forms search': 'institution status limit',
  'forms show': 'institution status limit',
  'forms fetch': '',
  'forms analyse': 'out',
  'forms confirm': 'form',
  'exchange read': 'out',
  'logo register': 'institution source agree',
  'logo show': 'institution out',
  'logo remove': 'institution',
  'logo find': 'institution',
  'logo fetch': 'institution out',
  serve: 'port engine strict-engine no-edit no-save data-dir idle-exit',
  push: 'doc given final edit confirm port allow-other-institution no-logo logo embed-fonts',
  fetch: 'doc out port wait overwrite',
  open: 'port',
  stop: 'port',
  'launch-config': 'port',
};

const descriptions = {
  setup: ['', '설치할 항목을 확인합니다. 동의한 경우에만 --yes를 붙이십시오.'],
  doctor: ['', '설치와 실행 위치를 점검합니다. --network는 npm 저장소에 TLS로 한 번 연결하고 요청은 보내지 않습니다.'],
  build: ['<문서.ndjson|->', '서버 없이 HWPX와 DOCX를 만듭니다. --out은 필수입니다.'],
  prose: ['[문서.ndjson]', '파일 또는 --doc을 지정하십시오. 문체를 확인할 부분을 JSON 한 줄로 출력합니다.'],
  check: ['<문서.hwpx|문서.docx>', '문서에서 확인할 내용과 근거를 표시합니다.'],
  convert: ['<문서.hwpx>', 'HWPX를 DOCX로 바꿉니다. --out에 새 파일 이름을 지정하십시오.'],
  'forms search': ['<검색어>', '기관과 이름으로 서식을 찾습니다.'],
  'forms show': ['<서식 번호>', '서식의 출처와 입력 항목을 표시합니다.'],
  'forms fetch': ['<서식 번호>', '서식 원본을 내려받고 해시를 확인합니다.'],
  'forms analyse': ['<서식 번호|파일>', '서식의 입력 위치를 제안합니다. --out으로 제안을 저장합니다.'],
  'forms confirm': ['<입력위치.json>', '확인한 입력 위치를 저장합니다. --form은 필수입니다.'],
  'exchange read': ['<교환 파일>', '교환 파일을 읽고 --out을 지정하면 구성 파일을 저장합니다.'],
  'logo register': ['<그림.png|그림.jpg>', '기관 로고를 이 컴퓨터에 등록합니다. 두 가지 확인에 동의한 경우에만 --agree를 붙이십시오.'],
  'logo show': ['', '등록한 로고를 표시합니다. --out을 지정하면 정리한 그림을 저장합니다.'],
  'logo remove': ['', '등록한 로고를 지웁니다.'],
  'logo find': ['', '로고를 안내하는 기관의 공식 주소를 찾습니다. 인터넷을 쓰지 않습니다.'],
  'logo fetch': ['', '기관 한 곳의 로고를 공식 주소에서 내려받습니다. 등록은 따로 합니다.'],
  serve: ['', '로컬 서버를 시작합니다. 기본값은 채팅에서 작성하는 host입니다.'],
  push: ['[파일.ndjson|-]', '채팅에서 초안을 보냅니다. --doc으로 이어 쓰고 --final로 확정합니다.'],
  fetch: ['', '같은 판의 문서 파일을 받습니다. --doc과 --out은 필수입니다.'],
  open: ['', '한 번만 쓸 수 있는 접속 링크를 새로 발급합니다.'],
  stop: ['', '서버를 종료합니다.'],
  'launch-config': ['', '현재 프로젝트에 데스크톱 미리보기 실행 설정을 추가합니다.'],
};

const argumentsFor = {
  engine: 'auto|claude|codex|host|mock', port: '포트', 'idle-exit': '분', wait: '초', portion: '부분 번호',
  'data-dir': '폴더', given: '원문 파일', name: '이름', institution: '기관명',
  type: '문서 종류', status: '상태', limit: '건수', form: '서식 번호|파일', doc: '문서 번호', source: '안내 주소',
};

function usage(command) {
  const [argument, description] = descriptions[command];
  const values = { ...argumentsFor, out: '폴더' };
  if (command === 'convert') values.out = '파일.docx';
  if (command === 'logo show' || command === 'logo fetch') values.out = '그림 파일';
  if (command === 'forms analyse') values.out = '입력위치.json';
  if (command === 'build') {
    values.edit = '교정 파일';
    values.confirm = '판정 파일';
  }
  const options = flags[command].split(' ').filter(Boolean).map(key => {
    const option = '--' + key + (values[key] ? ' <' + values[key] + '>' : '');
    const required = (key === 'out' && ['convert', 'build', 'fetch', 'logo fetch'].includes(command))
      || (key === 'doc' && command === 'fetch') || key === 'form'
      || (key === 'institution' && command.startsWith('logo ') && command !== 'logo show');
    return required ? option : '[' + option + ']';
  });
  return [[command, argument, ...options].filter(Boolean).join(' '), '  ' + description].join('\n');
}

const groups = ['forms', 'exchange', 'logo'];

function help(argv) {
  const args = argv.filter(arg => arg !== '--json');
  const prefix = args[0] === 'help' || args[0] === '--help';
  if (!prefix && !args.includes('--help') && args[1] !== 'help'
      && !(groups.includes(args[0]) && args[2] === 'help')) return null;
  if (prefix) args.shift();
  const names = args.filter(arg => arg !== '--help' && arg !== 'help');
  const group = groups.includes(names[0]);
  const topic = names.slice(0, group ? 2 : 1).join(' ');
  const commands = Object.keys(flags).filter(key => !topic || key === topic || key.startsWith(topic + ' '));
  check(commands.length);
  const lines = ['사용법', 'node scripts/ultra-ai-doc-maker.mjs <명령> [옵션] [--json]', '', ...commands.map(usage)];
  if (topic === 'push' || topic === 'serve') {
    lines.push('채팅 초안은 30분 동안 입력이 없으면 취소됩니다. 완료본 수정은 60초 뒤에 취소됩니다.');
  }
  if (topic === 'push') {
    lines.push('질문에 답하려면 다음 줄을 push --doc <문서 번호> --final로 보내십시오.',
      '{"t":"answer","id":"where","value":"안전과"}',
      '질문을 지우려면 {"t":"del","id":"where","target":"question"}을 보내십시오.',
      '--edit와 --confirm은 따로 보냅니다. 질문 답변이나 --final과 함께 쓸 수 없습니다.');
  }
  if (topic === 'build' || topic === 'push') {
    lines.push('다른 기관의 서식은 사용자가 확인한 경우에만 --allow-other-institution으로 허용합니다.');
    lines.push('시행문 수신자와 결문 질문은 모아 한 번에 확인하십시오. 전화와 팩스 등 없는 연락처는 항목별로 ‘없음’으로 답할 수 있습니다.',
      '처리 부서장의 직위는 괄호 없이 한 줄로 적으십시오. ‘없음’으로 답할 수 없습니다.',
      '공개구분은 공개, 부분공개(6), 비공개(1, 6) 형식으로 답하십시오.');
    lines.push('시행문과 내부결재에는 기관 이름이 같은 등록 로고가 들어갑니다.',
      '--no-logo로 이 문서와 이후 수정본에서 로고를 뺍니다. 다시 넣으려면 --logo를 붙이십시오. 두 옵션은 함께 쓸 수 없습니다.');
  }
  if (['build', 'push', 'convert'].includes(topic)) {
    lines.push('--embed-fonts를 붙이면 DOCX에 대체 글꼴 파일을 포함합니다. 파일 크기가 커집니다. 기본값은 미포함입니다.');
    if (topic === 'push') lines.push('로고와 글꼴 옵션은 초안이나 --final을 보낼 때 지정하십시오. --edit와 --confirm은 문서의 설정을 따릅니다.');
  }
  if (topic.startsWith('logo')) {
    lines.push('PNG나 JPEG 파일을 1MB까지 등록할 수 있습니다. 등록할 때 PNG로 저장합니다. 로고는 시행문과 내부결재에만 들어갑니다.',
      logoConsent, '--source에는 logo find가 알려 준 주소만 쓸 수 있습니다.');
  }
  if (['build', 'push', 'prose'].includes(topic)) {
    lines.push('요청에서 그대로 넣으라고 한 문구를 보호하려면 요청 파일을 --given으로 지정하십시오.',
      '파일로 작업할 때는 prose와 build에 같은 요청 파일을 쓰십시오. push에서는 처음 한 번만 지정합니다.',
      'prose --portion으로 각 부분을 읽으십시오. 기본값은 1입니다.',
      '부분마다 읽은 곳의 수를 done 줄에 적고, 모든 제안과 done 줄을 한 파일에 담아 --edit로 한 번만 보내십시오.',
      '확인 요청이 오면 원문과 수정안을 비교하고 부분마다 키를 담은 done 줄과 판정을 보내십시오.',
      'build <문서> --out <폴더> --edit <교정파일> --confirm <판정파일>',
      'push --doc <문서 번호> --confirm <판정파일>');
  }
  lines.push('각 옵션은 한 번만 지정하십시오.');
  lines.push('명령별 도움말은 help <명령> 또는 <명령> --help로 봅니다. --json은 결과를 JSON으로 출력합니다.');
  return lines.join('\n');
}

function check(valid, message = '명령과 인수를 확인하십시오.') {
  if (!valid) throw new DocError('usage', message);
}

// Check before the help shortcut as well. An option after -- is a file name.
function checkOptions(tokens, options = {}) {
  const seen = new Set();
  for (const { kind, name } of tokens) {
    if (kind !== 'option' || options[name]?.multiple) continue;
    check(!seen.has(name), '같은 옵션을 여러 번 지정할 수 없습니다.');
    seen.add(name);
  }
  check(!(seen.has('no-logo') && seen.has('logo')));
}

function parse(argv) {
  const args = [...argv];
  let command = args.shift();
  if (groups.includes(command)) command += ' ' + args.shift();
  check(Object.hasOwn(flags, command));
  const bools = ['json', 'yes', 'deep', 'overwrite', 'strict-engine', 'no-edit', 'no-save', 'final', 'allow-other-institution',
    'agree', 'no-logo', 'logo', 'embed-fonts'];
  if (command === 'doctor') bools.push('network');
  if (command === 'push') bools.push('edit', 'confirm');
  const options = { json: { type: 'boolean' } };
  for (const key of flags[command].split(' ').filter(Boolean)) {
    options[key] = { type: bools.includes(key) ? 'boolean' : 'string' };
  }
  let parsed;
  try {
    parsed = parseArgs({ args, options, allowPositionals: true, tokens: true });
  } catch {
    check(false, '옵션과 값을 확인하십시오.');
  }
  checkOptions(parsed.tokens, options);
  const { values: v, positionals } = parsed;
  const takesFile = ['build', 'check', 'convert', 'exchange read', 'logo register'].includes(command)
    || command.startsWith('forms ') || (command === 'prose' && !v.doc);
  check(command === 'push' ? positionals.length <= 1 : positionals.length === Number(takesFile));
  v.file = positionals[0];
  for (const value of Object.values(v)) {
    if (typeof value === 'string') check(value.trim() && !value.includes('\0'));
  }
  for (const [key, low, high] of [['port', 1, 65535], ['idle-exit', 0, 35791], ['wait', 0, 2147483], ['limit', 0, 1e6]]) {
    if (v[key] === undefined) continue;
    check(/^\d+$/.test(v[key]) && Number(v[key]) >= low && Number(v[key]) <= high);
    v[key] = Number(v[key]);
  }
  if (v.engine) check(['host', 'auto', 'mock', 'claude', 'codex'].includes(v.engine));
  if (v.type) check(Object.hasOwn(DOC_TYPES, v.type));
  if (v.doc) check(/^[a-z0-9]{8,32}$/.test(v.doc));
  if (command === 'prose') {
    check(v.doc || !v.port);
    check(!v.doc || !v.given, '--doc을 쓰면 처음 보낸 요청을 사용합니다. --given을 빼십시오.');
    v.portion ??= '1';
    check(/^[1-8]$/.test(v.portion));
  }
  if (command === 'build' && v.confirm) check(v.edit, '--confirm에는 --edit로 보낸 교정 파일도 필요합니다.');
  if (command === 'push' && v.given) check(!v.doc);
  if (command === 'fetch' || (command === 'push' && (v.edit || v.confirm))) {
    check(v.doc, '--doc로 문서 번호를 지정하십시오.');
  }
  if (command === 'push' && (v.edit || v.confirm)) {
    check(!(v.edit && v.confirm) && !v.final && !v['allow-other-institution'] && !v['no-logo'] && !v.logo && !v['embed-fonts']);
  }
  if (command === 'forms confirm') check(v.form);
  if (command.startsWith('logo ')) {
    check(v.institution || (command === 'logo show' && !v.out), '--institution으로 기관 이름을 지정하십시오.');
    if (v.institution) v.institution = logoInstitution(v.institution);
    if (command === 'logo fetch') check(v.out, '--out으로 저장할 그림 파일을 지정하십시오.');
    if (v.out) check(/\.(png|jpe?g)$/i.test(v.out), '그림 파일의 이름을 .png나 .jpg로 끝내십시오.');
  }
  if (['build', 'fetch', 'convert'].includes(command)) check(v.out, '--out으로 저장 위치를 지정하십시오.');
  return { command, v };
}

async function input(io, file, limit = LIMITS.modelBytes) {
  const stream = file === '-' ? io.stdin : createReadStream(resolve(io.cwd, file));
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    const bytes = Buffer.from(chunk);
    size += bytes.length;
    if (size > limit) throw new DocError('too-large', '파일 크기를 확인하십시오.');
    chunks.push(bytes);
  }
  return Buffer.concat(chunks);
}

async function text(io, file) {
  const bytes = await input(io, file);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new DocError('bad-file', 'UTF-8로 저장한 파일을 지정하십시오.');
  }
}

/** Lines of a document, of edits or of verdicts. Refuse the whole file before any line counts. */
async function rows(io, file) {
  const lines = await text(io, file);
  const line = repeatedRow(lines);
  if (line) throw repeated(line + '번째 줄');
  return lines;
}

async function modelFile(v, io) {
  const input = parseDocumentLines(await rows(io, v.file), io.rules);
  const given = v.given ? await text(io, v.given) : undefined;
  return { ...input, env: io.env, given };
}

async function prose(v, io) {
  if (v.doc) {
    const client = await connect({ ...io, ...v });
    return client.getJson('/api/docs/' + v.doc + '/prose?portion=' + v.portion);
  }
  const version = await prepareEdits(await modelFile(v, io));
  const part = portionOf(version, v.portion);
  check(part);
  return part;
}

/** @param {object} v @param {IO} io */
export async function build(v, io) {
  const status = runtimeStatus(io.env);
  const notice = slowNotice(status) ?? runtimeNotice(status);
  if (notice) throw new DocError(notice.code, notice.message);
  const options = {
    ...await modelFile(v, io),
    allowOtherInstitution: v['allow-other-institution'] === true, logo: v['no-logo'] !== true,
    embedFonts: v['embed-fonts'] === true,
  };
  let version;
  if (v.edit) {
    const prepared = await prepareEdits(options);
    const checked = inspectEdits(prepared, await rows(io, v.edit), prepared.prose.portions, options.given);
    const verdicts = v.confirm ? await rows(io, v.confirm) : '';
    version = await editVersion(prepared, checked, options, verdicts);
  } else {
    version = await buildVersion(options);
  }
  const { final, reasons } = version.result;
  const output = await savePair(resolve(io.cwd, v.out), v.name ?? 'document', version.result, v.overwrite);
  return { ...output, final, reasons, ...checksOf(version), ...editsOf(version), refused: [] };
}

function clean(value) {
  if (typeof value === 'string') return cleanText(value);
  if (Array.isArray(value)) return value.map(clean);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [cleanText(key), clean(item)]));
  }
  return value;
}

async function inspectFile(command, v, io) {
  const ext = extname(v.file).toLowerCase();
  check(ext === '.hwpx' || (command === 'check' && ext === '.docx'));
  const bytes = await input(io, v.file, 300 * 1024 * 1024);
  const reading = await (ext === '.hwpx' ? readHwpxContent(bytes) : readDocxContent(bytes));
  if (command === 'check') {
    const institution = v.institution ? lookupInstitution(v.institution) ?? { name: v.institution, kind: null } : null;
    const findings = await checkContent(reading, { rules: io.rules ?? documentRules(), institution, type: v.type });
    return { untrusted: clean({ findings }) };
  }
  check(extname(v.out).toLowerCase() === '.docx');
  const { docx, lost, equal, code, message } = await convertChecked(bytes, reading, null, v['embed-fonts']);
  if (code === 'too-large' || code === 'bad-file') throw new InputError(code, message);
  const output = docx && resolve(io.cwd, v.out);
  if (output) await writeFiles([[output, docx]]);
  return { docx: output, lost: clean(lost), equal };
}

async function sourceOf(value, io) {
  if (validFormId(value)) {
    const { hwpx, entry } = await loadForm({ id: value, network: false, env: io.env });
    return { id: value, hwpx, sha256: entry.sha256 };
  }
  if (!/\.hwpx?$/i.test(value)) throw new DocError('form-unknown', '서식 번호를 확인하십시오.');
  const bytes = await input(io, value, 20 * 1024 * 1024);
  return openOwnForm(bytes, basename(value), io.env);
}

async function forms(command, v, io, warn) {
  const { env } = io;
  const id = v.file;
  if (command === 'forms search') {
    const query = { text: id, institution: v.institution, status: v.status, limit: v.limit };
    return { untrusted: clean(await searchForms(query, io.catalogue)) };
  }
  if (command === 'forms analyse') {
    const source = await sourceOf(id, io);
    const { content } = await readHwpxContent(source.hwpx);
    const proposal = analyseForm(content, source);
    proposal.map.form = source.id;
    proposal.map.sha256 = source.sha256;
    if (v.out) await writeFiles([[resolve(io.cwd, v.out), JSON.stringify(proposal.map, null, 2) + '\n']]);
    return { untrusted: clean(proposal) };
  }
  if (command === 'forms confirm') {
    const source = await sourceOf(v.form, io);
    const raw = await text(io, id);
    let map;
    try {
      map = JSON.parse(raw);
    } catch {
      throw new DocError('bad-file', '입력 위치 파일을 확인하십시오.');
    }
    if (repeatedKey(raw)) throw repeated('입력 위치 파일');
    if (map?.form !== source.id || map.sha256 !== source.sha256) {
      throw new DocError('map-mismatch', '서식과 입력 위치가 맞지 않습니다.');
    }
    await saveMap(map, env);
    if (connected(env)) warn(formsAgain);
    return { id: source.id, sha256: source.sha256 };
  }
  if (!validFormId(id)) throw new DocError('form-unknown', '서식 번호를 확인하십시오.');
  if (command === 'forms fetch') {
    const { entry, file } = await loadForm({ id, network: true, env }, io.formOptions);
    return { file, sha256: entry.sha256 };
  }
  const entry = id.startsWith('own-') ? (await loadForm({ id, network: false, env })).entry
    : (await searchForms({ text: id, institution: v.institution, status: v.status, limit: v.limit }, io.catalogue)).find(item => item.id === id);
  if (!entry) throw new DocError('form-unknown', '서식 번호를 확인하십시오.');
  const map = await loadMap(id, env);
  return { untrusted: clean({ ...entry, fields: map?.fields ?? [] }) };
}

// A wrong ending would keep the user from registering the file afterwards.
function pictureFile(path, type) {
  const ending = type === 'png' ? /\.png$/i : /\.jpe?g$/i;
  return ending.test(path) ? path : path.replace(/\.[^.]+$/, type === 'png' ? '.png' : '.jpg');
}

async function logos(command, v, io) {
  const { env } = io;
  const { institution } = v;
  if (command === 'logo find') return logoSource(institution);
  if (command === 'logo remove') return removeLogo(institution, env);
  if (command === 'logo register') {
    const bytes = await input(io, v.file, maxPictureBytes);
    if (!v.agree) throw new DocError('consent-needed', logoConsent + ' 동의하면 --agree를 붙여 다시 실행하십시오.');
    const source = v.source ?? null;
    return saveLogo({ institution, bytes, name: basename(v.file), agreed: logoAgreement, source }, env);
  }
  if (command === 'logo fetch') {
    const { bytes, ...found } = await fetchLogo(institution, io.logoRequest ? { request: io.logoRequest } : {});
    if (found.status !== 'fetched') return { status: found.status, page: found.page, reason: found.reason };
    const file = pictureFile(resolve(io.cwd, v.out), found.type);
    await writeFiles([[file, bytes]]);
    const { status, type, width, height, sha256, page, terms, checked } = found;
    return { status, file, type, width, height, sha256, page, terms, checked, ...(found.hint && { hint: found.hint }) };
  }
  if (!institution) return { logos: await listLogos(env) };
  if (!v.out) {
    const info = await logoInfo(institution, env);
    return { logos: info ? [info] : [] };
  }
  const picture = await loadLogo(institution, env);
  check(picture, '이 기관의 이름으로 등록한 로고가 없습니다.');
  const file = pictureFile(resolve(io.cwd, v.out), picture.type);
  const { bytes, ...info } = picture;
  await writeFiles([[file, bytes]]);
  return { logos: [info], file };
}

async function exchange(v, io) {
  const result = readExchange(await input(io, v.file, 100 * 1024 * 1024));
  const links = Object.entries(result.header).filter(([key]) => key.endsWith('/sepFile'));
  let linkIndex = 0;
  const files = [];
  const parts = result.parts.map(({ bytes, ...part }, index) => {
    let name = safeFileName(part.name, 'part-' + (index + 1));
    if (part.type === 'sepFile') {
      name = safeFileName(name + '.txt', 'part-' + (index + 1) + '.txt');
      const link = links[linkIndex++]?.[1] ?? '';
      bytes = Buffer.from(cleanText(link, Math.max(1, link.length)));
    }
    if (v.out) files.push([join(resolve(io.cwd, v.out), name), bytes]);
    return { ...part, name };
  });
  await writeFiles(files);
  const { kind, valid, header, document, issues } = result;
  return { kind, valid, untrusted: clean({ header, document, issues, parts }) };
}

async function fetchFiles(v, io) {
  const result = await downloadDocument({ ...io, ...v });
  const paths = await savePair(resolve(io.cwd, v.out), 'document', result, v.overwrite);
  const { rev, final, reasons, wording, logo } = result;
  return { ...paths, rev, final, reasons, wording, logo, ...docxIssue(result) };
}

async function serve(v, io, print, warn) {
  const env = { ...io.env };
  if (v['data-dir']) env.UADM_DATA_DIR = resolve(io.cwd, v['data-dir']);
  const preferred = resolvePort({ flag: v.port, env: env.PORT }).port;
  const name = await resolveEngineName(v.engine ?? 'host', { env });
  const context = { env, spawn: io.spawn, mockSpeed: io.mockSpeed };
  let engine = name === 'host' ? null : (io.createEngine ?? createEngine)(name, context);
  if (name === 'mock' && !io.createEngine) engine = withMockForms(engine, env);
  let app;
  let stopping = false;
  const { server, port } = await listen({
    port: preferred, createServer: io.createServer, loopbackRequest: io.loopbackRequest,
    handler(req, res) {
      if (app && !stopping) return app.handler(req, res);
      res.writeHead(503);
      res.end();
    },
  });
  const url = 'http://127.0.0.1:' + port + '/';
  const instanceId = randomUUID();
  const token = randomBytes(32).toString('base64url');
  let exit = 0;
  let stop;
  let notice = null;
  let published = false;
  const exiting = new Promise(resolve => { stop = resolve; });
  function shutdown() {
    stopping = true;
    app?.stopAccepting();
    stop();
  }
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  for (const signal of signals) process.on(signal, shutdown);
  const idle = idleTimer(v['idle-exit'] ?? 60, shutdown, io.clock);
  try {
    const store = v['no-save'] ? null : await openStore({ env });
    app = createApp({
      token, instanceId, getPort: () => port, engine, env, store, idle, ready: false,
      rules: io.rules, clock: io.clock, edit: !v['no-edit'], onShutdown: shutdown,
      logos: !v['no-save'], logoRequest: io.logoRequest,
      onDone(data) { print({ event: 'done', ...data }); },
      onSaveError(error) {
        warn('자동 저장에 실패했습니다. 종료하기 전에 파일을 받으십시오.');
        exit = EXIT_CODES[error.code];
      },
    });
    try {
      if (engine) await Promise.race([engine.start(), exiting]);
    } catch (error) {
      if (v['strict-engine']) throw error;
      await engine.stop();
      engine = null;
      notice = errorInfo(error);
      warn(notice.message);
    }
    if (stopping) return exit;
    await writeState({ url, port, instanceId, token, pid: process.pid, startedAt: Date.now() }, env);
    published = true;
    if (stopping) return exit;
    const installation = app.activate({ engine, notice });
    if (installation) {
      notice = installation;
      warn(notice.message);
    }
    print({ event: 'ready', url, ...app.issueLink(), port, engine: engine?.name ?? 'host', notice });
    await exiting;
  } finally {
    shutdown();
    idle.stop();
    // Revoke discovery while we still own the listener, even on a startup error.
    if (published) await removeState(instanceId, env);
    const stopped = new Promise(resolve => server.close(resolve));
    try {
      if (app) await app.close();
      else await engine?.stop();
    } finally {
      server.closeAllConnections?.();
      for (const signal of signals) process.off(signal, shutdown);
      await stopped;
    }
  }
  return exit;
}

async function execute(command, v, io, warn) {
  if (command === 'setup') return setup({ env: io.env, consent: Boolean(v.yes), onLine: warn, runner: io.setupRunner });
  if (command === 'doctor') return runDoctor({ ...io, ...v });
  if (command === 'build') return build(v, io);
  if (command === 'prose') return prose(v, io);
  if (command === 'check' || command === 'convert') return inspectFile(command, v, io);
  if (command.startsWith('forms ')) return forms(command, v, io, warn);
  if (command.startsWith('logo ')) return logos(command, v, io);
  if (command === 'exchange read') return exchange(v, io);
  if (command === 'push') {
    const given = v.given ? await text(io, v.given) : undefined;
    return pushLines({ ...io, ...v, given });
  }
  if (command === 'fetch') return fetchFiles(v, io);
  if (command === 'launch-config') return writeLaunchConfig({ ...v, cwd: io.cwd, project: io.cwd, env: io.env });
  const client = await connect({ ...io, ...v });
  if (command === 'open') return client.post('/api/link');
  await client.post('/api/shutdown');
  return { stopped: true };
}

function resultCode(command, result) {
  if (result.status === 'consent-needed') return 3;
  if (result.status === 'manual') return 8;
  if (command === 'doctor') {
    const codes = result.checks.map(item => EXIT_CODES[item.code]).filter(Boolean);
    return [4, 3, 5, 1].find(code => codes.includes(code)) ?? codes[0] ?? 0;
  }
  if (result.refused?.length) return result.refused.some(item => item.reason === 'too-large') ? 8 : 2;
  if (result.docx === null) return 5;
  return 0;
}

function showFinding(item, warn) {
  const { rule, severity, group, message, source, text, where = {}, suggest } = item;
  const kind = { error: '오류', warning: '주의', info: '참고' }[severity];
  const label = group === 'help' ? '도움말' : group === 'style' ? '문체' : kind;
  const place = [where.block && '본문 ' + where.block, where.field && '항목 ' + where.field, where.path]
    .filter(Boolean).join(' ');
  warn(cleanText([label, rule, message].filter(Boolean).join(' ')));
  warn('  위치 ' + (cleanText(place) || '문서 전체'));
  if (text) warn('  원문 ' + cleanText(text));
  if (suggest != null) warn('  제안 ' + (cleanText(suggest) || '삭제'));
  if (source) {
    const citation = [source.name, source.place, source.effective && '시행 ' + source.effective, source.url];
    warn('  근거 ' + cleanText(citation.filter(Boolean).join(' · '), 600));
  }
}

function showRemovedWords(reviews, warn) {
  let heading = false;
  for (const review of reviews) {
    if (!Array.isArray(review?.pairs)) continue;
    for (const item of review.pairs) {
      // An omitted list gives no information. Only an explicit [] means none.
      if (!Number.isSafeInteger(item?.pair) || !Array.isArray(item.only)) continue;
      if (!heading) {
        warn('삭제하면 문서에서 사라지는 낱말');
        heading = true;
      }
      const words = item.only.map(word => cleanText(word, LIMITS.text));
      warn('  ' + item.pair + '번 ' + (words.length ? words.join(', ') : '없음'));
    }
  }
}

function showChecks(data, warn) {
  for (const item of data.human ?? []) warn('사람이 채울 곳 ' + cleanText(item.label));
  const departments = data.questions?.filter(isDepartmentQuestion) ?? [];
  const contacts = data.questions?.filter(isContactQuestion) ?? [];
  const grouped = new Set(contacts.map(q => 'foot.' + q.id.split('.')[1]));
  const receiver = f => f.rule === 'R032' && f.severity === 'error' && departments.length && f.where.field === 'head.to';
  const footer = f => f.rule === 'R043' && f.severity === 'error' && grouped.has(f.where.field);
  const head = data.findings?.find(receiver);
  const first = data.findings?.find(footer);
  if (head || first) warn('다음 항목을 함께 알려 주십시오.');
  if (head) {
    showFinding({ ...head, text: '', message: departments[0].ask, where: { field: '수신자' } }, warn);
    for (const item of departments) warn('  ' + cleanText(item.label));
  }
  if (first) {
    const labels = contacts.map(q => cleanText(q.label));
    const notes = [];
    if (labels.some(label => label !== '공개구분')) notes.push('해당 사항이 없는 연락처는 ‘없음’으로 답하십시오.');
    if (labels.includes('공개구분')) notes.push('공개구분은 공개, 부분공개(6), 비공개(1, 6) 형식으로 답하십시오.');
    const message = labels.join('·') + ' ' + notes.join(' ');
    showFinding({ ...first, message, where: { field: '결문' } }, warn);
  }
  const remaining = [];
  for (const item of data.findings ?? []) {
    if (receiver(item) || footer(item)) continue;
    if (item.group === 'style') remaining.push(item);
    else if (item.rule !== 'wording-unchecked') showFinding(item, warn);
  }
  if (data.wording) {
    const { state, reason, read, places } = data.wording;
    const labels = { checked: '문체를 확인했습니다.', partly: '문체를 일부만 확인했습니다.', unchecked: '문체를 확인하지 못했습니다.' };
    const causes = {
      off: '검사 끔', skipped: '건너뜀', time: '시간 초과', engine: '엔진 응답 미완료',
      size: '검사 분량 초과', chat: '채팅에서 확인 필요',
      judge: '수정안의 의미 확인 미완료', confirm: '채팅에서 수정안 확인 대기 중',
    };
    warn(labels[state] + ' ' + places + '곳 중 ' + read + '곳' + (reason ? ' (' + causes[reason] + ')' : ''));
  }
  if (data.logo?.used) warn('기관 로고를 넣었습니다.');
  if (data.logo?.reason === 'left-out') warn('기관 로고를 뺐습니다.');
  for (const { at, before, after } of data.edited ?? []) {
    const label = after ? '고친 문장 ' : '지운 문장 ';
    warn(label + cleanText(at) + ' ' + cleanText(before, LIMITS.text)
      + (after ? ' → ' + cleanText(after, LIMITS.text) : ''));
  }
  for (const item of data.kept ?? []) warn('유지한 위치 ' + cleanText(item.at));
  for (const item of data.rejected ?? []) {
    warn('고치지 않은 제안 ' + cleanText(item.at) + ' ' + cleanText(item.message));
  }
  if (remaining.length) warn('남은 문체 지적');
  for (const item of remaining) showFinding(item, warn);
}

/** @param {string[]} argv @param {IO} io @returns {Promise<number>} */
export async function main(argv, io) {
  let env = io.env;
  const warn = message => io.stderr.write(message + '\n');
  const print = data => {
    if (argv.includes('--json')) io.stdout.write(JSON.stringify(data) + '\n');
    else if (data.checks) {
      for (const item of data.checks) warn(item.message);
      if (data.place) warn(placeText(data.place));
    } else if (data.link) io.stdout.write(data.link + '\n');
    else if (data.untrusted?.findings) {
      if (!data.untrusted.findings.length) warn('확인할 항목이 없습니다.');
      for (const item of data.untrusted.findings) showFinding(item, warn);
    } else if (data.id && data.findings) {
      io.stdout.write(data.id + '\n');
      const complete = argv.some(arg => ['--final', '--edit', '--confirm'].includes(arg));
      if (data.refused?.length) warn(refusedError(data.refused).message);
      else if (complete) warn(data.final ? '작성 완료' : '초안');
      if (data.refused?.length || complete) showChecks(data, warn);
    } else if (data.hwpx) {
      warn((data.final ? '저장한 파일' : '초안') + ' ' + [data.hwpx, data.docx].filter(Boolean).join(' '));
      for (const reason of data.reasons) {
        if (reason !== data.docxError?.message && !data.findings?.some(item => item.message === reason)) warn(cleanText(reason));
      }
      showChecks(data, warn);
    } else io.stdout.write(JSON.stringify(data, null, 2) + '\n');
  };
  try {
    const guide = help(argv);
    if (guide) {
      checkOptions(parseArgs({ args: argv, strict: false, allowPositionals: true, tokens: true }).tokens);
      if (argv.includes('--json')) print({ help: guide });
      else io.stdout.write(guide + '\n');
      return 0;
    }
    const { command, v } = parse(argv);
    if (v['data-dir']) env = { ...env, UADM_DATA_DIR: resolve(io.cwd, v['data-dir']) };
    if (command === 'serve') return await serve(v, io, print, warn);
    const result = await execute(command, v, io, warn);
    if (command === 'prose') {
      io.stdout.write(JSON.stringify(result) + '\n');
      return 0;
    }
    if (command === 'push' && !v.doc && (!v.final || result.refused?.length)) {
      warn('채팅 초안은 30분 동안 입력이 없으면 취소됩니다. push --doc ' + result.id + '로 이어 쓰십시오.');
    }
    const code = resultCode(command, result);
    if (result.status === 'manual') warn('기존 설정을 보존했습니다. 표시한 항목을 직접 추가하십시오.');
    if (result.docxError) warn('DOCX를 만들지 못했습니다. ' + cleanText(result.docxError.message));
    else if (result.docx === null) warn('도구 오류로 DOCX를 제공하지 못했습니다.');
    if (command !== 'setup' || result.status !== 'consent-needed' || v.json) print(result);
    return code;
  } catch (error) {
    const info = error.info ?? conversionErrorInfo(error) ?? (argv[0] === 'logo' ? logoError(error) : await localErrorInfo(error, argv[0], env));
    warn(info.message);
    if (info.code === 'confirm-needed' && error.detail) {
      const { reviews, rejected } = error.detail;
      io.stdout.write(JSON.stringify({ error: info, reviews, rejected }) + '\n');
      if (!argv.includes('--json')) showRemovedWords(reviews, warn);
      for (const item of rejected) warn('고치지 않은 제안 ' + cleanText(item.at) + ' ' + cleanText(item.message));
    } else if (argv.includes('--json')) {
      const refused = error instanceof DocError && error.detail?.refused;
      print(refused ? { error: info, refused } : { error: info });
    }
    return EXIT_CODES[info.code];
  }
}
