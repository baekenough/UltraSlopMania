import { readFileSync } from 'node:fs'

/** @typedef {{id:string,name:string,kind:string}} Institution */

let catalog

function records() {
  if (!catalog) {
    const data = JSON.parse(readFileSync(new URL('../../data/institutions.json', import.meta.url), 'utf8'))
    catalog = Array.isArray(data) ? data : data.institutions
    if (!Array.isArray(catalog)) throw new Error('기관 목록을 읽을 수 없습니다.')
  }
  return catalog
}

export function institutionKey(text) {
  return typeof text === 'string' ? text.replace(/\s+/gu, '').normalize('NFC') : ''
}

function entry({ id, name, kind }) {
  return { id, name, kind }
}

/** @returns {Institution|null} */
export function lookupInstitution(name, rows = records()) {
  const key = institutionKey(name)
  if (!key) return null
  const hits = rows.filter(row => institutionKey(row.name) === key)
  return hits.length === 1 ? entry(hits[0]) : null
}

/** @returns {Institution[]} */
export function searchInstitutions(text, limit = 20, rows = records()) {
  const key = institutionKey(text)
  const count = Number.isInteger(limit) ? Math.max(0, limit) : 20
  const exact = []
  const partial = []
  for (const row of rows) {
    const value = institutionKey(row.name)
    if (value === key) exact.push(row)
    else if (value.includes(key)) partial.push(row)
  }
  return exact.concat(partial).slice(0, count).map(entry)
}
