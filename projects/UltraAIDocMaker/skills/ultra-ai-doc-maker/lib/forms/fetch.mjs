import { createHash, randomUUID } from 'node:crypto';
import { renameSync, unlinkSync } from 'node:fs';
import { lstat, writeFile } from 'node:fs/promises';
import {
  connected, dataFolder, formForgotten, pinFolder, privateFolder, privateState, readBounded, runtimePath,
  stateFolder, workFolder,
} from '../setup/folder.mjs';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DocError } from '../core/types.mjs';
import { checkedPackage, hwpToHwpx } from '../adapters/kordoc.mjs';
import { readZip } from '../adapters/zip.mjs';
import { download as downloadFile } from '../net/download.mjs';
import { openHwpx, xmlPart } from '../hwpx/package.mjs';
import { composedText, controlText } from '../hwpx/content.mjs';
import { checkId, readCatalogue } from './catalog.mjs';
import { rememberGaps } from './map.mjs';

/** @typedef {import('./catalog.mjs').Entry} Entry */
export const skill = fileURLToPath(new URL('../../', import.meta.url));
const maxBytes = 20_000_000;
const conversions = new WeakMap();
const pending = new Map();
const sources = new WeakMap();

export function sourceOf(hwpx) {
  return sources.get(hwpx);
}

/** @param {Uint8Array} bytes */
export function digest(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

// For reviewed editions use only the complete source file digest. A digest
// of the intermediate HWPX cannot stand in for the original HWP.
export function inputDigest(hwpx) {
  const current = digest(hwpx);
  const source = conversions.get(hwpx);
  return source && source.hwpxSha256 === current ? source.sha256 : current;
}

// A map can identify the original HWP. Never trust a converted buffer after mutation.
export function matchesSource(hwpx, expected) {
  const current = digest(hwpx);
  const source = conversions.get(hwpx);
  return current === expected || (source?.sha256 === expected && source?.hwpxSha256 === current);
}

function unavailable() {
  return new DocError('form-unavailable', '서식을 가져올 수 없습니다. 빈 서식 파일을 지정하십시오.');
}

function oversized() {
  return new DocError('too-large', '서식은 20MB까지 열 수 있습니다.');
}

function checkSize(size) {
  if (size > maxBytes) throw oversized();
}

function verify(bytes, entry) {
  checkSize(bytes.byteLength);
  if (digest(bytes) !== entry.sha256) {
    throw new DocError('form-changed', '원본이 바뀌었습니다. 새 서식과 입력 위치를 확인하십시오.');
  }
}

/** @param {Entry} entry @param {typeof fetch} request */
async function download(entry, request) {
  const bytes = await downloadFile(entry.url, {
    request, maxBytes, timeout: 30_000, failure: unavailable, tooLarge: oversized,
  });
  verify(bytes, entry);
  return bytes;
}

/** The one place that decides where marks, forms and maps lie. */
export async function privateArea(env, area, create) {
  // Whoever can write in a connected folder could change the text of a form there.
  const apart = area !== '.logos' && connected(env);
  const base = apart ? workFolder(env) : dataFolder(env);
  const options = { env, create, strict: apart };
  if (!create) {
    try {
      if (apart) {
        await lstat(stateFolder(env));
        await privateState(env, false);
      }
      await lstat(join(runtimePath(base), area));
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      if (error instanceof DocError) throw error;
      throw new DocError('denied', '저장 폴더를 확인하십시오.');
    }
  } else if (apart) await privateState(env, true);
  return privateFolder(join(await privateFolder(base, options), area), options);
}

export async function cached(file, limit = maxBytes, env) {
  try {
    // Without env the file belongs to the skill, which may be installed for several users.
    return await readBounded(file, env ? { limit, env } : { limit, trusted: true });
  } catch (error) {
    throw error.code === 'bad-file' ? unavailable() : error;
  }
}

export async function saveCache(file, bytes) {
  const temp = file + '.' + randomUUID();
  let unchanged;
  try {
    unchanged = pinFolder(dirname(file), true);
    await writeFile(temp, bytes, { mode: 0o600, flag: 'wx' });
    unchanged();
    renameSync(temp, file);
  } catch (error) {
    try {
      unchanged();
      if (error.code !== 'EEXIST') unlinkSync(temp);
    } catch {
      // Nothing was written, or the folder is no longer ours to clean.
    }
    throw new DocError('denied', '서식을 저장할 폴더의 권한을 확인하십시오.');
  }
}

// Count decoded characters across runs, not XML bytes or UTF-16 units.
// A nested table or text box owns its own paragraphs and limits.
function consume(size, text) {
  for (const ch of text) {
    const crlf = size.cr && ch === '\n';
    size.cr = ch === '\r';
    if (crlf) continue;
    if (size.cr || ch === '\n' || ch === '\u0085' || ch === '\u2028' || ch === '\u2029') {
      if (++size.lines > 500) throw new DocError('too-large', '한 문단이나 입력값의 줄바꿈은 500회까지 허용합니다. 나누어 입력하십시오.');
    } else if (++size.letters > 10000) {
      throw new DocError('too-large', '한 문단이나 입력값은 10,000자까지 허용합니다. 문단을 나누십시오.');
    }
  }
}

export function checkValueSize(value) {
  const size = { lines: 0, letters: 0 };
  if (typeof value === 'string') consume(size, value);
  else if (Array.isArray(value)) {
    for (const part of value) if (typeof part === 'string') consume(size, part);
  }
}

const controls = new Set(['tab', 'nbSpace', 'fwSpace', 'hyphen']);

function checkParagraphs(doc) {
  function visit(node, size) {
    if (node.localName === 'p') size = { lines: 0, letters: 0 };
    if (size) {
      if (node.localName === 'lineBreak') {
        size.cr = false;
        consume(size, '\n');
      } else if (controls.has(node.localName)) consume(size, ' ');
      else if (node.localName === 'compose') consume(size, composedText(node));
      else {
        const displayed = controlText(node);
        if (displayed) consume(size, displayed);
      }
    }
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.nodeType === 1) visit(child, size);
      else if (size && node.localName === 't' && (child.nodeType === 3 || child.nodeType === 4)) {
        consume(size, child.data);
      }
    }
  }
  visit(doc.documentElement);
}

const printPart = /^Contents\/(?:section|masterpage)\d+\.xml$/i;

// Bound the work needed to materialize very dense XML before building a
// DOM. XML validity, references and namespace handling remain with P2.
export function checkStructure(entries, pkg) {
  const paragraph = /<(?:[A-Za-z_][\w.-]*:)?p(?=[\s/>])/y;
  let letters = 0;
  let paragraphs = 0;
  let tags = 0;
  for (const [name, bytes] of entries) {
    if (!printPart.test(name)) continue;
    const xml = new TextDecoder().decode(bytes);
    let start = 0;
    while (start < xml.length) {
      const open = xml.indexOf('<', start);
      if (open < 0) break;
      letters += open - start;
      paragraph.lastIndex = open;
      if (paragraph.test(xml)) paragraphs++;
      const cdata = xml.startsWith('<![CDATA[', open);
      const stop = cdata ? ']]>' : xml.startsWith('<!--', open) ? '-->' : '>';
      const end = xml.indexOf(stop, open + stop.length);
      if (end < 0) break;
      if (cdata) letters += end - open - 9;
      start = end + stop.length;
      if (++tags > 200_000 || paragraphs > 12_000 || letters > 200_000) {
        throw new DocError('too-large', '서식 본문이 너무 큽니다. 12,000문단, XML 태그 20만 개, 본문 20만 자 이내로 나누십시오.');
      }
    }
  }
  for (const name of entries.keys()) {
    if (printPart.test(name)) checkParagraphs(pkg ? pkg.xml(name) : xmlPart(entries, name));
  }
}

async function checkPackage(bytes, measure = true) {
  const pkg = await openHwpx(bytes);
  checkStructure(readZip(bytes), pkg);
  const sections = pkg.names().filter(name => /^Contents\/section\d+\.xml$/.test(name));
  if (!sections.length) throw new DocError('bad-file', '서식에 본문이 없습니다.');
  if (measure) await rememberGaps(pkg, bytes, sections);
}

async function convert(bytes, sha256, dir, env) {
  if (!dir) return hwpToHwpx(bytes);
  const file = join(dir, sha256 + '.hwpx');
  const stored = await cached(file, 100_000_000, env);
  if (stored) {
    const checksum = await cached(file + '.sha256', maxBytes, env);
    if (checksum?.toString() !== digest(stored)) throw unavailable();
    // The same check that a fresh conversion passes in the adapter.
    checkedPackage(stored);
    return stored;
  }
  const converted = await hwpToHwpx(bytes);
  await checkPackage(converted, false);
  await saveCache(file + '.sha256', digest(converted));
  await saveCache(file, converted);
  return converted;
}

async function prepare(bytes, format, sha256, dir, env) {
  let hwpx = bytes;
  if (format === 'hwp') {
    const key = (dir ?? 'own') + '/' + sha256;
    if (!pending.has(key)) {
      pending.set(key, convert(bytes, sha256, dir, env).finally(() => pending.delete(key)));
    }
    hwpx = Uint8Array.from(await pending.get(key));
    conversions.set(hwpx, { sha256, hwpxSha256: digest(hwpx) });
  }
  await checkPackage(hwpx);
  return hwpx;
}

/**
 * @param {{id:string,network?:boolean,env?:NodeJS.ProcessEnv}} input
 * @param {{source?:URL|string,root?:string,request?:typeof fetch}} [options]
 * @returns {Promise<{entry:Entry,bytes:Uint8Array,hwpx:Uint8Array,from:'skill'|'cache'|'network',
 * file:string,hwpxSha256:string}>}
 */
export async function loadForm({ id, network = false, env = process.env }, options = {}) {
  checkId(id);
  if (id.startsWith('own-')) return loadOwn(id, env);
  const { source, root = skill, request = globalThis.fetch } = options;
  const entry = (await readCatalogue(source ?? join(root, 'data/forms.ndjson'))).find(row => row.id === id);
  if (!entry) {
    throw new DocError('form-unknown', '목록에 없는 서식입니다. 기관과 서식 번호를 확인하십시오.');
  }
  if (!['mapped', 'listed'].includes(entry.status) || !['hwpx', 'hwp'].includes(entry.format) ||
      !/^[0-9a-f]{64}$/.test(entry.sha256)) throw unavailable();
  checkSize(entry.bytes);
  const name = id + '.' + entry.format;
  let dir;
  let file;
  let from = 'cache';
  if (entry.status === 'mapped') {
    if (entry.licence?.ship !== true || entry.file !== 'data/files/' + name) throw unavailable();
    file = join(root, entry.file);
    from = 'skill';
  } else {
    dir = await privateArea(env, '.forms', false);
    if (dir) file = join(dir, name);
  }
  let bytes = file ? await cached(file, maxBytes, from === 'cache' ? env : undefined) : null;
  if (bytes === null) {
    if (from === 'skill' || network !== true) throw unavailable();
    bytes = await download(entry, request);
    from = 'network';
  }
  verify(bytes, entry);
  if (entry.format === 'hwp' || from === 'network') {
    dir ??= await privateArea(env, '.forms', true);
    file ??= join(dir, name);
  }
  const hwpx = await prepare(bytes, entry.format, entry.sha256, dir, env);
  if (from === 'network') await saveCache(file, bytes);
  sources.set(hwpx, { type: entry.type, institution: entry.institution });
  return { entry, bytes, hwpx, from, file, hwpxSha256: digest(hwpx) };
}

async function loadOwn(id, env) {
  const dir = await privateArea(env, '.forms', false);
  const info = dir && await cached(join(dir, id + '.json'), maxBytes, env);
  if (!info) throw new DocError('form-unknown', connected(env) ? formForgotten : '저장된 서식이 없습니다.');
  let meta;
  try {
    meta = JSON.parse(info);
  } catch {
    throw unavailable();
  }
  if (!['hwp', 'hwpx'].includes(meta?.format) || typeof meta.sha256 !== 'string' ||
      id !== 'own-' + meta.sha256.slice(0, 12)) throw unavailable();
  const file = join(dir, id + '.hwpx');
  const hwpx = await cached(file, 100_000_000, env);
  const bytes = meta.format === 'hwp' ? await cached(join(dir, id + '.hwp'), maxBytes, env) : hwpx;
  if (!bytes || !hwpx) throw unavailable();
  verify(bytes, meta);
  if (digest(hwpx) !== meta.hwpxSha256) throw new DocError('form-changed', '저장된 서식이 바뀌었습니다.');
  if (meta.format === 'hwp') checkedPackage(hwpx);
  await checkPackage(hwpx);
  conversions.set(hwpx, meta);
  sources.set(hwpx, { id });
  const entry = { id, format: meta.format, sha256: meta.sha256, name: '사용자 서식',
    bytes: bytes.length, institution: '', kind: 'private', type: '서식', basis: '', effective: '',
    url: '', checked: '', licence: { id: 'unknown', ship: false }, status: 'listed' };
  return { entry, bytes, hwpx, from: 'cache', file, hwpxSha256: meta.hwpxSha256 };
}

/** @param {Uint8Array} bytes @param {string} name @param {NodeJS.ProcessEnv} [env] */
export async function openOwnForm(bytes, name, env = process.env) {
  const format = typeof name === 'string' ? extname(name).slice(1).toLowerCase() : '';
  if (!(bytes instanceof Uint8Array) || !['hwp', 'hwpx'].includes(format)) {
    throw new DocError('bad-file', '빈 HWP 또는 HWPX 서식을 지정하십시오.');
  }
  checkSize(bytes.length);
  const sha256 = digest(bytes);
  const id = 'own-' + sha256.slice(0, 12);
  checkId(id);
  const existing = await privateArea(env, '.forms', false);
  if (existing && await cached(join(existing, id + '.json'), maxBytes, env)) {
    const found = await loadOwn(id, env);
    if (found.entry.sha256 !== sha256 || found.entry.format !== format) throw unavailable();
    return { id, hwpx: found.hwpx, sha256, hwpxSha256: found.hwpxSha256 };
  }
  const hwpx = await prepare(bytes, format, sha256, undefined, env);
  const hwpxSha256 = digest(hwpx);
  const dir = existing ?? await privateArea(env, '.forms', true);
  if (format === 'hwp') await saveCache(join(dir, id + '.hwp'), bytes);
  await saveCache(join(dir, id + '.hwpx'), hwpx);
  // The metadata is the commit point. Never persist the original file name.
  await saveCache(join(dir, id + '.json'), JSON.stringify({ format, sha256, hwpxSha256 }));
  sources.set(hwpx, { id });
  return { id, hwpx, sha256, hwpxSha256 };
}
