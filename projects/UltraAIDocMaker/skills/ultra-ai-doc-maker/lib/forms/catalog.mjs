import { readFile, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DocError } from '../core/types.mjs';

export { loadForm, openOwnForm } from './fetch.mjs';
export { loadMap, saveMap } from './map.mjs';

/**
 * @typedef {{id:string, institution:string, kind:string, name:string, type:string,
 * basis:string, effective:string, url:string, format:'hwpx'|'hwp', sha256:string, originalSha256?:string,
 * bytes:number, licence:{id:string,ship:boolean}, status:'mapped'|'built'|'listed'|'link',
 * file?:string|null, checked:string}} Entry
 */

const catalogue = fileURLToPath(new URL('../../data/forms.ndjson', import.meta.url));

export function checkId(id) {
  if (typeof id !== 'string' || !/^(?:F\d{4}|own-[0-9a-f]{12})$/.test(id)) {
    throw new DocError('form-unknown', '서식 번호를 확인하십시오.');
  }
}

function folded(value) {
  return value.normalize('NFC').replace(/\s+/g, '').toLowerCase();
}

async function filesIn(folder) {
  try {
    const files = await readdir(folder, { withFileTypes: true });
    return new Set(files.filter(f => f.isFile()).map(f => f.name));
  } catch (error) {
    if (error.code === 'ENOENT') return new Set();
    throw error;
  }
}

/** @param {URL|string} [source] @returns {Promise<Entry[]>} */
export async function readCatalogue(source = catalogue) {
  try {
    const folder = dirname(source instanceof URL ? fileURLToPath(source) : source);
    const [data, maps, files] = await Promise.all([
      readFile(source, 'utf8'), filesIn(join(folder, 'maps')), filesIn(join(folder, 'files')),
    ]);
    const entries = data.split(/\r?\n/).filter(line => line.trim()).map(line => JSON.parse(line));
    for (const row of entries) {
      checkId(row.id);
      if (!row.id.startsWith('F') || !['listed', 'built', 'link'].includes(row.status)) {
        throw new DocError('form-unavailable', '서식 목록의 상태를 확인하십시오.');
      }
      delete row.file;
      const name = row.id + '.' + row.format;
      if (row.status === 'listed' && row.licence?.ship === true && maps.has(row.id + '.json') && files.has(name)) {
        row.status = 'mapped';
        row.file = 'data/files/' + name;
      }
    }
    return entries;
  } catch (error) {
    if (error instanceof DocError) throw error;
    throw new DocError('form-unavailable', '서식 목록을 읽을 수 없습니다.');
  }
}

/**
 * @param {{text?:string,institution?:string,status?:string,limit?:number}} [query]
 * @param {URL|string} [source]
 * @returns {Promise<Entry[]>}
 */
export async function searchForms({ text = '', institution = '', status = '', limit } = {}, source) {
  if (![text, institution, status].every(s => typeof s === 'string') ||
      (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 0))) {
    throw new DocError('usage', '검색어와 결과 개수를 확인하십시오.');
  }
  const terms = text.toLowerCase().normalize('NFC').split(/\s+/).filter(Boolean);
  const org = folded(institution);
  const results = [];
  for (const entry of await readCatalogue(source)) {
    if (results.length === limit) break;
    if (status && entry.status !== status) continue;
    if (org && folded(entry.institution) !== org) continue;
    const haystack = [entry.id, entry.name, entry.institution, entry.type, entry.basis]
      .map(folded).join('\n');
    if (terms.every(term => haystack.includes(term))) results.push(entry);
  }
  return results;
}
