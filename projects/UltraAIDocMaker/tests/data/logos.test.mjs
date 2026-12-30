import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { officialAddress, officialHost } from '../../skills/ultra-ai-doc-maker/lib/logo/catalogue.mjs';

const data = new URL('../../skills/ultra-ai-doc-maker/data/', import.meta.url);
const raw = readFileSync(new URL('logos.json', data), 'utf8');
const logos = JSON.parse(raw);
const list = JSON.parse(readFileSync(new URL('institutions.json', data), 'utf8'));
const names = new Map((Array.isArray(list) ? list : list.institutions).map(row => [row.id, row.name]));

// Official sites whose address does not end like that of a public office. A page there is only shown, never fetched.
const districts = /^(?:www\.)?[a-z]+\.(?:seoul|daegu|ulsan|gwangju)\.kr$/;
const others = new Map([
  ['www.donggu.kr', '전남광주통합특별시 동구'], ['www.nowon.kr', '서울특별시 노원구'],
  ['www.suseong.kr', '대구광역시 수성구'], ['www.ycg.kr', '경상북도 예천군'], ['www.gbe.kr', '경상북도교육청'],
  ['www.keli.kr', '한국고용노동교육원'], ['www.isdc.co.kr', '성남도시개발공사'],
  ['www.yuc.co.kr', '용인도시공사'], ['www.dhsisul.org', '동해시시설관리공단'],
]);

const keys = ['access', 'checked', 'file', 'format', 'institution', 'name', 'page', 'terms'];
const formats = ['png', 'jpeg', 'svg', 'zip', 'other', 'none'];
const accesses = ['open', 'script', 'login', 'blocked'];
const conditions = ['kogl-1', 'kogl-2', 'kogl-3', 'kogl-4', 'free', 'permission', 'unknown'];
const unopened = '검색 결과로만 찾은 주소입니다. 페이지를 열어 확인하지 못했습니다.';

function officialPage(address, name) {
  const url = new URL(address);
  assert.equal(url.protocol, 'https:', name);
  assert.equal(url.username + url.password + url.port, '', name);
  assert.ok(officialHost(url.hostname, name) || districts.test(url.hostname) || others.get(url.hostname) === name,
    `${name}: ${url.hostname}`);
}

function realDate(text) {
  return /^\d{4}-\d{2}-\d{2}$/.test(text) && new Date(`${text}T00:00:00Z`).toISOString().startsWith(text);
}

test('L10 ids and names are those of institutions.json, sorted, none double', () => {
  assert.ok(logos.length > 0);
  const ids = logos.map(row => row.institution);
  assert.deepEqual(ids, [...new Set(ids)].sort());
  for (const row of logos) assert.equal(row.name, names.get(row.institution), row.institution);
});

test('L10 every entry has the fields and values of the format', () => {
  for (const row of logos) {
    assert.deepEqual(Object.keys(row).sort(), keys, row.name);
    assert.deepEqual(Object.keys(row.terms).sort(), ['id', 'text', 'url'], row.name);
    assert.ok(formats.includes(row.format), row.name);
    assert.ok(accesses.includes(row.access), row.name);
    assert.ok(conditions.includes(row.terms.id), row.name);
    assert.ok(row.terms.text.length > 0 && row.terms.text.length <= 200, row.name);
    assert.ok(realDate(row.checked), row.name);
  }
});

test('L10 pages and terms stand on official sites, by https', () => {
  for (const row of logos) {
    if (row.page !== null) officialPage(row.page, row.name);
    if (row.terms.url !== null) officialPage(row.terms.url, row.name);
    assert.equal(row.terms.id !== 'unknown', row.terms.url !== null, row.name);
  }
});

test('L10 a file only with open access, as PNG or JPEG, without needed permission', () => {
  for (const row of logos.filter(entry => entry.file !== null)) {
    assert.ok(officialAddress(row.file, row.name), row.name);
    assert.ok(row.page, row.name);
    assert.equal(row.access, 'open', row.name);
    assert.ok(['png', 'jpeg'].includes(row.format), row.name);
    assert.notEqual(row.terms.id, 'permission', row.name);
  }
});

test('L10 a page that nobody opened says so and has no file', () => {
  const rows = logos.filter(row => row.terms.text === unopened);
  assert.ok(rows.length > 0);
  for (const row of rows) {
    assert.equal(row.file, null, row.name);
    assert.equal(row.terms.id, 'unknown', row.name);
    assert.ok(row.page, row.name);
  }
});

test('L10 the catalogue holds addresses, no picture data', () => {
  assert.doesNotMatch(raw, /data:|base64|<svg|iVBORw0KGgo|\/9j\/|[A-Za-z0-9+/]{120,}/);
  const pictures = readdirSync(data, { recursive: true }).filter(name => /\.(?:png|jpe?g|gif|svg|webp|ico|bmp)$/i.test(name));
  assert.deepEqual(pictures, []);
});
