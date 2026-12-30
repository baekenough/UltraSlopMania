import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { build, skill } from './build.mjs';
import { catalogue, institutions } from './catalogue.mjs';
import { readSnapshot, serializeResearch, snapshot } from './source.mjs';

const input = readSnapshot();
const usable = input.forms.filter(form => form.usable === 'yes');
const eligible = usable.filter(form => form.first_map && form.id !== 'F0619');
const raw = readFileSync(new URL('data/forms.ndjson', skill), 'utf8');
const forms = raw.trimEnd().split('\n').map(line => JSON.parse(line));
const registry = JSON.parse(readFileSync(new URL('data/institutions.json', skill), 'utf8'));
const rules = JSON.parse(readFileSync(new URL('data/rules.json', skill), 'utf8'));

/** @param {object[]} rows @param {string} key */
function counts(rows, key) {
  const result = {};
  for (const row of rows) result[row[key]] = (result[row[key]] ?? 0) + 1;
  return result;
}

test('A12: all four outputs reproduce byte for byte from public source metadata', () => {
  const files = build(input);
  assert.deepEqual(Object.keys(files).sort(), [
    'data/forms.ndjson', 'data/institutions.json', 'data/rules.json', 'references/rules.md',
  ]);
  for (const [name, value] of Object.entries(files)) {
    assert.equal(readFileSync(new URL(name, skill), 'utf8'), value, name);
  }
  assert.equal(serializeResearch(input), readFileSync(snapshot, 'utf8'));
  assert.doesNotMatch(serializeResearch(input), /"text_head"|"path"|\/Users\/|\/private\/tmp\//);
});

test('7.1: only the 1,054 usable forms of 339 institutions and four shared groups', () => {
  assert.equal(input.forms.length, 1199);
  assert.equal(input.forms.filter(row => row.usable === 'no').length, 145);
  assert.equal(forms.length, 1054);
  assert.deepEqual(forms.map(f => f.id), usable.map(f => f.id).sort());
  assert.equal(new Set(forms.filter(f => f.kind !== 'shared').map(f => f.institution)).size, 339);
  assert.equal(new Set(forms.filter(f => f.kind === 'shared').map(f => f.institution)).size, 4);
  for (const key of ['id', 'url', 'sha256']) {
    assert.equal(new Set(forms.map(row => row[key])).size, forms.length, key);
  }
  const identities = forms.map(f => JSON.stringify([f.institution, f.basis, f.name]));
  assert.equal(new Set(identities).size, forms.length);
});

test('7.1: catalogue has only the public columns, exact category mapping and source metadata', () => {
  assert.ok(raw.endsWith('\n'));
  assert.doesNotMatch(raw, /"text_head"|"file"|"path"|\/Users\/|\/private\/tmp\/|files\/forms\//);
  const source = new Map(usable.map(f => [f.id, f]));
  const changes = { metro: 'local', basic: 'local', constitutional_court: 'constitutional', public_corp: 'public' };
  for (const row of forms) {
    const origin = source.get(row.id);
    const kind = changes[origin.category] ?? origin.category;
    assert.deepEqual(Object.keys(row).sort(), [
      'id', 'institution', 'kind', ...(origin.legal_basis === '행정업무의 운영 및 혁신에 관한 규정 시행규칙' ? ['sharedKinds'] : []),
      'name', 'type', 'basis', 'effective', 'url',
      'format', 'sha256', ...(origin.originalSha256 ? ['originalSha256'] : []),
      'bytes', 'licence', 'status', 'checked',
    ].sort());
    assert.equal(row.kind, kind, row.id);
    assert.equal(row.institution, origin.institution);
    assert.equal(row.name, origin.form_name);
    assert.equal(row.type, origin.document_type);
    assert.equal(row.basis, origin.legal_basis);
    assert.equal(row.effective, origin.date);
    assert.equal(row.url, origin.url);
    assert.equal(row.format, origin.format);
    assert.equal(row.bytes, origin.size);
    assert.equal(row.sha256, origin.sha256);
    assert.equal(row.originalSha256, origin.originalSha256);
    assert.equal(row.checked, '2026-12-30');
  }
  assert.deepEqual(counts(forms, 'kind'), {
    local: 327, central: 399, constitutional: 4, court: 8, education: 65,
    election: 22, military: 30, public: 160, shared: 39,
  });
  assert.deepEqual(counts(usable, 'date_kind'), { effective: 697, issued: 357 });
});

test('7.1: administrative annexes retain the issuer and share only with the four R001 kinds', () => {
  const shared = forms.filter(form => Object.hasOwn(form, 'sharedKinds'));
  const ids = Array.from({ length: 15 }, (_, i) => 'F' + String(619 + i).padStart(4, '0'));
  assert.deepEqual(shared.map(form => form.id), ids);
  const scope = rules.find(rule => rule.id === 'R001').scope;
  assert.deepEqual(scope, ['central', 'local', 'education', 'military']);
  for (const form of shared) {
    assert.equal(form.basis, '행정업무의 운영 및 혁신에 관한 규정 시행규칙');
    assert.equal(form.kind, 'central');
    assert.equal(form.institution, '행정안전부');
    assert.deepEqual(form.sharedKinds, scope, form.id);
    assert.ok(!form.sharedKinds.includes('public') && !form.sharedKinds.includes('private'));
    assert.equal(form.status, form.id === 'F0619' ? 'built' : 'listed');
  }
  const existing = forms.filter(form => form.kind === 'shared');
  assert.equal(existing.length, 39);
  assert.equal(existing.filter(form => form.institution === '공통(민원)').length, 12);
  assert.equal(existing.filter(form => form.institution === '공통(정보공개)').length, 19);
  assert.ok(existing.every(form => !Object.hasOwn(form, 'sharedKinds')));
});

test('7.1: a similar title, another issuer or a public link cannot inherit the annex scope', () => {
  const original = usable.find(form => form.id === 'F0620');
  const variants = [
    { ...original, legal_basis: original.legal_basis + ' 운영지침' },
    { ...original, institution: '가온시', category: 'basic' },
    { ...original, institution: '가온시설공단', category: 'public_corp', shipping: 'LINK', licence: '표시 없음: 확인 필요' },
  ];
  for (const form of catalogue({ ...input, forms: variants })) assert.ok(!Object.hasOwn(form, 'sharedKinds'));
});

test('7.1: valid dates, addresses, file formats, sizes and hashes', () => {
  for (const form of forms) {
    assert.match(form.id, /^F\d{4}$/);
    assert.match(form.sha256, /^[0-9a-f]{64}$/);
    assert.match(form.format, /^hwpx?$/);
    assert.ok(Number.isSafeInteger(form.bytes) && form.bytes > 0 && form.bytes <= 20_000_000);
    for (const date of [form.checked, form.effective]) {
      assert.match(date, /^\d{4}-\d{2}-\d{2}$/);
      assert.equal(new Date(date).toISOString().slice(0, 10), date);
    }
    assert.ok(form.effective <= form.checked);
    const url = new URL(form.url);
    assert.equal(url.protocol, 'https:');
    assert.equal(url.username + url.password + url.port, '');
    assert.ok(['www.law.go.kr', 'opengov.seoul.go.kr'].includes(url.hostname));
    for (const field of ['name', 'type', 'basis', 'institution']) assert.ok(form[field].trim());
  }
});

test('7.1: 889 shippable entries, 165 links and only F0619 built', () => {
  assert.deepEqual(counts(usable, 'shipping'), { SHIP: 889, LINK: 165 });
  assert.deepEqual(counts(forms, 'status'), { built: 1, listed: 888, link: 165 });
  assert.deepEqual(forms.filter(f => f.status === 'built').map(f => f.id), ['F0619']);
  const ship = new Set(usable.filter(f => f.shipping === 'SHIP').map(f => f.id));
  for (const form of forms) {
    assert.equal(form.licence.ship, ship.has(form.id));
    assert.equal(form.status === 'link', !ship.has(form.id));
    if (form.kind === 'public' || /공사$|공단$/.test(form.institution)) {
      assert.equal(form.kind, 'public');
      assert.equal(form.status, 'link');
    }
  }
  assert.deepEqual(counts(forms.map(f => f.licence), 'id'), {
    'copyright-act-7': 889, 'kogl-4': 4, unknown: 161,
  });
});

test('7.1: the first 28 map candidates remain listed and have no file property', () => {
  assert.equal(eligible.length, 28);
  const index = new Map(forms.map(form => [form.id, form]));
  let total = 0;
  for (const source of eligible) {
    const row = index.get(source.id);
    assert.equal(row.status, 'listed');
    assert.equal(row.licence.ship, true);
    assert.ok(!Object.hasOwn(row, 'file'));
    total += row.bytes;
  }
  assert.equal(total, 1_815_626);
  assert.ok(total < 2_000_000);
});

test('7.1: a public corporation cannot be made shippable by changing a flag', () => {
  const sample = { ...usable[0], institution: '가온시설공단', category: 'public_corp' };
  assert.throws(() => catalogue({ ...input, forms: [sample] }), /shipping policy/);
  const unknown = { ...sample, institution: '가온시', category: 'basic', licence: '확인 전' };
  assert.throws(() => catalogue({ ...input, forms: [unknown] }), /licence/);
});

test('9: institution names and stable local ids are unique, with complete rule sets', () => {
  assert.equal(registry.length, 341);
  assert.equal(new Set(registry.map(row => row.id)).size, registry.length);
  assert.equal(new Set(registry.map(row => row.name.replace(/\s/g, ''))).size, registry.length);
  const byName = new Map(registry.map(row => [row.name, row]));
  for (const entry of forms) {
    assert.equal(byName.has(entry.institution), entry.kind !== 'shared');
  }
  for (const row of registry) {
    assert.deepEqual(Object.keys(row).sort(), ['id', 'kind', 'name', 'note', 'rules']);
    assert.match(row.id, /^org-[0-9a-f]{12}$/);
    assert.match(row.note, /[가-힣]/);
    assert.ok(row.rules.length > 0);
    const active = rules.filter(r => r.scope.includes(row.kind) &&
      (!r.institutions.length || r.institutions.includes(row.name)) &&
      !r.params.excludeInstitutions?.includes(row.name));
    assert.deepEqual(row.rules, active.map(r => r.id), row.name);
  }
  assert.deepEqual(institutions([...forms].reverse(), rules), registry);
  const base = [{ institution: '해든군', kind: 'local' }];
  const expanded = [{ institution: '가온시', kind: 'local' }, ...base];
  const id = list => institutions(list, rules).find(row => row.name === '해든군').id;
  assert.equal(id(base), id(expanded));
});

test('9: no institution repeats a word, and the road form belongs to Seoul itself', () => {
  for (const { name } of registry) {
    const words = name.split(' ');
    assert.ok(words.every(Boolean), name);
    assert.equal(new Set(words).size, words.length, name);
  }
  const road = forms.find(form => form.id === 'F0124');
  assert.deepEqual([road.institution, road.kind], ['서울특별시', 'local']);
});

test('9: the commission of F0499 is named as in its regulation', () => {
  const form = forms.find(row => row.id === 'F0499');
  assert.ok(form.basis.startsWith(form.institution + ' '));
  assert.ok(registry.some(row => row.name === form.institution));
});

test('9: public bodies, education offices and missing draft forms have specific instructions', () => {
  const byName = new Map(registry.map(row => [row.name, row]));
  for (const name of ['국회', '법원', '대법원', '헌법재판소']) {
    assert.match(byName.get(name).note, /기안문 서식을 찾지 못했습니다/);
    assert.ok(!byName.get(name).rules.includes('R003'));
  }
  for (const row of registry.filter(r => /공사$|공단$/.test(r.name))) {
    assert.equal(row.kind, 'public');
    assert.match(row.note, /직접 적용 대상이 아닙니다/);
    assert.match(row.note, /서식 파일을 먼저/);
    assert.ok(row.rules.includes('R002') && !row.rules.includes('R001') && !row.rules.includes('R003'));
  }
  for (const row of registry.filter(r => r.kind === 'education')) {
    assert.match(row.note, /제21조 제2항/);
    assert.ok(row.rules.includes('R001') && row.rules.includes('R003'));
  }
});
