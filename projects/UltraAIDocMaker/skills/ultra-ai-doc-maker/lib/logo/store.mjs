import { createHash, randomUUID } from 'node:crypto';
import { renameSync, unlinkSync } from 'node:fs';
import { lstat, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DocError } from '../core/types.mjs';
import { pinFolder, readBounded } from '../setup/folder.mjs';
import { privateArea } from '../forms/fetch.mjs';
import { institutionKey } from '../rules/institutions.mjs';
import { findSource, officialAddress } from './catalogue.mjs';
import { checkPicture, maxPictureBytes } from './picture.mjs';

/**
 * @typedef {{institution:string, type:'png', width:number, height:number, sha256:string,
 *   registered:string, source:string|null}} LogoInfo
 * @typedef {LogoInfo & {bytes:Uint8Array}} Logo
 */

const area = '.logos';
const statements = ['use', 'not-seal'];
const fields = ['v', 'institution', 'type', 'width', 'height', 'sha256', 'registered', 'agreed', 'source', 'data'];
// Base64 of the largest picture and room for the other fields.
const maxRecordBytes = Math.ceil(maxPictureBytes / 3) * 4 + 4096;

const digest = value => createHash('sha256').update(value).digest('hex');

function damaged() {
  return new DocError('bad-file', '저장된 로고가 손상되었습니다. 로고를 다시 등록해 주십시오.');
}

function denied() {
  return new DocError('denied', '로고를 저장할 폴더의 권한을 확인하십시오.');
}

/**
 * The one check of an institution's name, for the store and the routes.
 * @param {unknown} value @returns {string} NFC, without blanks at the ends; 'usage' for anything that is no name
 */
export function markOwner(value) {
  const text = typeof value === 'string' ? value.normalize('NFC') : '';
  const name = text.trim();
  if (!name || name.length > 120 || /[\p{C}\p{Zl}\p{Zp}\p{DI}]/u.test(text)) {
    throw new DocError('usage', '로고를 쓸 기관의 이름을 정확히 적어 주십시오.');
  }
  return name;
}

/** The name of the institution never becomes part of a path. */
function recordName(institution) {
  return digest(institutionKey(markOwner(institution))).slice(0, 32) + '.json';
}

const refused = /관인|직인|계인|인감|도장|서명|사인|seal|stamp|signature/gi;
// Ordinary words that contain one of them: 부서명, 태권도장, 조직인사, but not 기관인사본, a copy of a seal.
const people = '인(?:증|력|원(?!본)|정(?!본)|물|사(?![본진용]))';
const ordinary = new RegExp([
  '(?:도|부|문|보고|경찰|소방)서명', '(?:태권|합기|검|유)도장', '도장(?:공사|학|애)', '(?:노|법|개)인감(?:사|정|독)', '관계인', '세계인', '사인펜',
  '(?:조직|기관|도서관|박물관|미술관|체육관|회관|통계|회계|설계|단계|회사|행사|감사|조사|의사|강사|공사|검사|봉사|역사)' + people,
  'timestamp', 'stampede', 'sealand', 'sealogo',
].join('|'), 'gi');

/**
 * The one check of the file name, for the store and the routes. Only the name can be
 * judged. Whether the picture shows a seal is for the user to say.
 * @param {string} name
 */
export function refuseSeal(name) {
  const text = name.normalize('NFKC').replace(/[\p{C}\p{DI}]/gu, '');
  const spans = Array.from(text.matchAll(ordinary), ({ index, 0: word }) => [index, index + word.length]);
  const found = Array.from(text.matchAll(refused))
    .some(({ index, 0: word }) => !spans.some(([from, to]) => from <= index && index + word.length <= to));
  if (found) {
    throw new DocError('human-only', '파일 이름에 관인이나 서명을 뜻하는 말이 있어 등록하지 않았습니다. ' +
      '관인과 서명은 넣을 수 없습니다. 그림이 로고가 맞으면 파일 이름을 바꿔 다시 등록해 주십시오.');
  }
}

const bothAgreed = agreed => Array.isArray(agreed) && agreed.length === statements.length &&
  statements.every(item => agreed.includes(item));

function realDate(text) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const date = new Date(text + 'T00:00:00Z');
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text);
}

// An entry may leave the catalogue later. An official address then still counts.
function knownSource(source, institution) {
  return source === null || (typeof source === 'string' && source.length <= 2000 &&
    (officialAddress(source, institution) || findSource(institution)?.page === source));
}

function today() {
  const now = new Date();
  const pad = value => String(value).padStart(2, '0');
  return now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate());
}

async function readRecord(file, env) {
  try {
    return (await readBounded(file, { env, limit: maxRecordBytes }))?.toString('utf8') ?? null;
  } catch (error) {
    // Others can open it, or it belongs to somebody else: nothing is damaged, and the text says what to do.
    if (error.code === 'denied') throw error;
    throw damaged();
  }
}

function sameKeys(record) {
  const keys = Object.keys(record);
  return keys.length === fields.length && fields.every(key => Object.hasOwn(record, key));
}

/** @param {string} text @param {string} name File name that must belong to the institution. @returns {Logo} */
function parseRecord(text, name) {
  try {
    const record = JSON.parse(text);
    if (!record || typeof record !== 'object' || Array.isArray(record) || !sameKeys(record)) throw damaged();
    const { v, institution, type, width, height, sha256, registered, agreed, source, data } = record;
    const owned = markOwner(institution) === institution && recordName(institution) === name;
    if (v !== 1 || !owned || !bothAgreed(agreed) || typeof data !== 'string') throw damaged();
    if (typeof registered !== 'string' || !realDate(registered) || !knownSource(source, institution)) throw damaged();
    const bytes = Buffer.from(data, 'base64');
    if (bytes.toString('base64') !== data || digest(bytes) !== sha256) throw damaged();
    const picture = checkPicture(bytes, 'logo.' + type);
    if (picture.type !== type || picture.width !== width || picture.height !== height) throw damaged();
    // Another version of Node may pack the same pixels in other bytes. Only the picture built now is used.
    return { institution, type, width, height, sha256: digest(picture.bytes), registered, source, bytes: picture.bytes };
  } catch {
    // Whatever is wrong with the record, its text goes into no message.
    throw damaged();
  }
}

/**
 * @param {{institution:string, bytes:Uint8Array, name:string, agreed:string[], source?:string|null}} input
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {Promise<LogoInfo & {replaced:boolean, hint:string|null}>}
 */
export async function saveLogo({ institution, bytes, name, agreed, source = null }, env = process.env) {
  const owner = markOwner(institution);
  if (typeof name !== 'string') throw new DocError('usage', '그림 파일을 지정하십시오.');
  refuseSeal(name);
  if (!bothAgreed(agreed)) {
    throw new DocError('consent-needed', '이 로고를 이 기관의 문서에 쓸 권한이 있고, 관인이나 직인, 서명이 아니라는 확인이 필요합니다.');
  }
  if (source !== null && (!source || findSource(owner)?.page !== source)) {
    throw new DocError('usage', '출처는 목록에 있는 이 기관의 페이지여야 합니다.');
  }
  const { type, width, height, bytes: clean, hint: loss } = checkPicture(bytes, name);
  const info = { institution: owner, type, width, height,
    sha256: digest(clean), registered: today(), source };
  const { source: page, ...rest } = info;
  const record = { v: 1, ...rest, agreed: statements, source: page, data: Buffer.from(clean).toString('base64') };
  const folder = await privateArea(env, area, true);
  const target = join(folder, recordName(owner));
  const temp = target + '.' + randomUUID();
  let replaced;
  let unchanged;
  try {
    unchanged = pinFolder(folder, true);
    replaced = await lstat(target).then(() => true, error => {
      if (error.code === 'ENOENT') return false;
      throw error;
    });
    unchanged();
    await writeFile(temp, JSON.stringify(record) + '\n', { mode: 0o600, flag: 'wx' });
    unchanged();
    renameSync(temp, target);
  } catch {
    try {
      // Never remove anything through a folder that is another one now.
      unchanged();
      unlinkSync(temp);
    } catch {
      // Nothing was written, or the folder is no longer ours to clean.
    }
    throw denied();
  }
  const small = Math.max(width, height) < 150 ? '그림이 작아 인쇄하면 거칠게 보일 수 있습니다.' : null;
  return { ...info, replaced, hint: [loss, small].filter(Boolean).join(' ') || null };
}

/** @param {string} institution @param {NodeJS.ProcessEnv} [env] @returns {Promise<Logo|null>} */
export async function loadLogo(institution, env = process.env) {
  let name;
  try {
    name = recordName(institution);
  } catch {
    // A name that cannot be registered has no mark either.
    return null;
  }
  const folder = await privateArea(env, area, false);
  const text = folder && await readRecord(join(folder, name), env);
  if (text === null) return null;
  const logo = parseRecord(text, name);
  // The file name holds only a part of a hash. The names themselves decide.
  if (institutionKey(logo.institution) !== institutionKey(institution)) throw damaged();
  return logo;
}

/** @param {NodeJS.ProcessEnv} [env] @returns {Promise<Array<LogoInfo|{institution:string|null, damaged:true}|{institution:null, denied:true}>>} */
export async function listLogos(env = process.env) {
  const folder = await privateArea(env, area, false);
  if (!folder) return [];
  const names = (await readdir(folder)).filter(name => /^[0-9a-f]{32}\.json$/.test(name)).sort();
  const result = [];
  for (const name of names.slice(0, 1000)) {
    let text = null;
    try {
      text = await readRecord(join(folder, name), env);
      if (text === null) continue;
      const { bytes, ...info } = parseRecord(text, name);
      result.push(info);
    } catch (error) {
      result.push(error.code === 'denied' ? { institution: null, denied: true } : { institution: ownerOf(text, name), damaged: true });
    }
  }
  return result.sort((a, b) => (a.institution ?? '').localeCompare(b.institution ?? '', 'ko'));
}

// Name a damaged record only if the name really belongs to this file.
function ownerOf(text, name) {
  try {
    const { institution } = JSON.parse(text);
    return recordName(institution) === name ? institution : null;
  } catch {
    return null;
  }
}

/** @param {string} institution @param {NodeJS.ProcessEnv} [env] @returns {Promise<{removed:boolean}>} */
export async function removeLogo(institution, env = process.env) {
  const name = recordName(institution);
  const folder = await privateArea(env, area, false);
  if (!folder) return { removed: false };
  try {
    // Looks at the folder once more, directly before the removal.
    pinFolder(folder, true);
    unlinkSync(join(folder, name));
    return { removed: true };
  } catch (error) {
    if (error.code === 'ENOENT') return { removed: false };
    throw denied();
  }
}
