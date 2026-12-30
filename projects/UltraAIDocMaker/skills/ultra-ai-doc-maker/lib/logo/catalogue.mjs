import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DocError } from '../core/types.mjs';
import { download, safeUrl } from '../net/download.mjs';
import { institutionKey, lookupInstitution } from '../rules/institutions.mjs';
import { checkPicture, maxPictureBytes } from './picture.mjs';

/**
 * @typedef {{institution:string, name:string, page:string|null, file:string|null, format:string,
 *   terms:{id:string, text:string, url:string|null}, access:string, checked:string, fetchable:boolean}} LogoSource
 * @typedef {'none'|'page-only'|'permission'|'blocked'|'offline'|'type'|'too-large'|'bad-file'} PageReason
 */

const catalogue = new URL('../../data/logos.json', import.meta.url);
const mediaTypes = ['image/png', 'image/jpeg', 'application/octet-stream'];
const timeout = 15_000;

// Offices whose own site does not use one of the endings below, seen on their
// official pages. Anybody may hold such a name, so each host serves one institution.
const exceptions = new Map(Object.entries({
  'bukgu.gwangju.kr': '전남광주통합특별시 북구',
  'www.dhsisul.org': '동해시시설관리공단',
  'www.donggu.ulsan.kr': '울산광역시 동구',
  'www.junggu.seoul.kr': '서울특별시 중구',
  'www.yuc.co.kr': '용인도시공사',
  'www.gbe.kr': '경상북도교육청',
  'www.buk.daegu.kr': '대구광역시 북구',
  'www.dong.daegu.kr': '대구광역시 동구',
  'www.seogu.gwangju.kr': '전남광주통합특별시 서구',
}).map(([host, name]) => [host, institutionKey(name)]));

/** @param {string} host @param {string} institution Name of the owner; an exception counts for it alone. @returns {boolean} */
export function officialHost(host, institution) {
  const owner = exceptions.get(host);
  return owner ? owner === institutionKey(institution) : /^(?:[a-z0-9-]+\.)+(?:go|or|re|ac|mil)\.kr$/.test(host);
}

/**
 * An address that may be fetched or kept as a source: written plainly, https, an official host.
 * @param {unknown} address @param {string} institution @returns {boolean}
 */
export function officialAddress(address, institution) {
  if (typeof address !== 'string' || !/^https:\/\//.test(address) || /[\s\p{C}]/u.test(address)) return false;
  try {
    return officialHost(safeUrl(address, undefined, () => new Error('address')).hostname, institution);
  } catch {
    return false;
  }
}

function records(source) {
  if (Array.isArray(source)) return source;
  let text;
  try {
    text = readFileSync(source ?? catalogue, 'utf8');
  } catch (error) {
    // The catalogue is optional. Without it every institution uses its own file.
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  const data = JSON.parse(text);
  if (!Array.isArray(data)) throw new DocError('internal', '로고 주소 목록을 읽을 수 없습니다.');
  return data;
}

function mayFetch({ name, file, access, format, terms }) {
  return access === 'open' && ['png', 'jpeg'].includes(format) && terms.id !== 'permission' &&
    officialAddress(file, name);
}

/**
 * @param {string} institution Whole name; parts and wildcards never match.
 * @param {{source?:URL|string|object[]}} [options] @returns {LogoSource|null}
 */
export function findSource(institution, { source } = {}) {
  const key = institutionKey(institution);
  if (!key) return null;
  const id = lookupInstitution(institution)?.id;
  const hits = records(source).filter(row => institutionKey(row.name) === key || (id && row.institution === id));
  if (hits.length !== 1) return null;
  const { institution: owner, name, page, file, format, terms, access, checked } = hits[0];
  return { institution: owner, name, page, file, format, terms, access, checked, fetchable: mayFetch(hits[0]) };
}

function reasonFor(entry) {
  if (!entry?.page && !entry?.file) return 'none';
  if (entry.terms.id === 'permission') return 'permission';
  return ['login', 'blocked'].includes(entry.access) ? 'blocked' : 'page-only';
}

// An answer that is no picture is a normal case. The user then takes the file from the page.
class Unusable extends Error {
  constructor(reason) {
    super(reason);
    this.reason = reason;
  }
}

/**
 * One picture of one institution, only when the user has asked for it. Nothing is stored.
 * @param {string} institution
 * @param {{request?:typeof fetch, source?:URL|string|object[]}} [options]
 */
export async function fetchLogo(institution, { request = globalThis.fetch, source } = {}) {
  const entry = findSource(institution, { source });
  const page = entry?.page ?? null;
  if (!entry?.fetchable) return { status: 'page', page, reason: reasonFor(entry) };
  try {
    const bytes = await download(entry.file, {
      request, timeout, maxBytes: maxPictureBytes, types: mediaTypes,
      failure: reason => new Unusable(['type', 'offline'].includes(reason) ? reason : 'blocked'),
      tooLarge: () => new Unusable('too-large'),
    });
    const picture = checkPicture(bytes, entry.format === 'png' ? 'logo.png' : 'logo.jpg');
    const sha256 = createHash('sha256').update(picture.bytes).digest('hex');
    return { status: 'fetched', ...picture, sha256, page, terms: entry.terms, checked: entry.checked };
  } catch (error) {
    if (error instanceof Unusable) return { status: 'page', page, reason: error.reason };
    if (error instanceof DocError && ['bad-file', 'too-large'].includes(error.code)) {
      return { status: 'page', page, reason: error.code };
    }
    throw error;
  }
}
