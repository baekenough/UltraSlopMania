import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { skill } from './build.mjs';
import { readSnapshot } from './source.mjs';

const read = name => readFileSync(new URL(name, skill), 'utf8');
const rules = JSON.parse(read('data/rules.json'));
const institutions = JSON.parse(read('data/institutions.json'));
const manual = read('references/rules.md');
const sources = readSnapshot().rules;
const byId = new Map(rules.map(rule => [rule.id, rule]));
const administrative = ['central', 'local', 'education', 'military'];
const publicKinds = [...administrative, 'election', 'court', 'constitutional', 'assembly', 'public'];
const kinds = [...publicKinds, 'private'];
const types = ['letter', 'internal', 'report', 'plan', 'announcement', 'minutes', 'press', 'form'];

/** @param {string[]} actual @param {string[]} allowed @param {string} id */
function subset(actual, allowed, id) {
  assert.ok(Array.isArray(actual), id);
  assert.equal(actual.length, new Set(actual).size, id);
  assert.ok(actual.every(value => allowed.includes(value)), id);
}

test('A12: R001 through R096 once each, Korean title and instruction, group rule only', () => {
  assert.ok(Array.isArray(rules));
  const expected = Array.from({ length: 96 }, (_, i) => 'R' + String(i + 1).padStart(3, '0'));
  assert.deepEqual(rules.map(r => r.id), expected);
  assert.deepEqual(rules.map(r => r.id), sources.map(s => s.id));
  for (const rule of rules) {
    assert.equal(rule.group, 'rule');
    assert.match(rule.title, /[가-힣]/);
    assert.match(rule.text, /[가-힣]/);
    assert.ok(rule.text.length > rule.title.length);
    assert.ok(['error', 'warning'].includes(rule.severity));
    assert.equal(typeof rule.edit, 'boolean');
    assert.equal(typeof rule.fix, 'boolean');
  }
});

test('A12: named and located sources, original HTTPS addresses, calendar-valid dates', () => {
  for (const origin of sources) {
    const { source } = byId.get(origin.id);
    assert.match(source.name, /[가-힣]/);
    assert.doesNotMatch(source.name, /^같은 규정/);
    assert.match(source.place, /\d/);
    assert.equal(source.url, origin.url);
    const address = new URL(source.url);
    assert.equal(address.protocol, 'https:');
    assert.ok(address.hostname.endsWith('.go.kr'));
    assert.equal(address.username + address.password, '');
    assert.equal(source.effective, origin.effective);
    assert.match(source.effective, /^\d{4}-\d{2}(-\d{2})?$/);
    const date = source.effective.length === 7 ? source.effective + '-01' : source.effective;
    assert.equal(new Date(date).toISOString().slice(0, 10), date);
    assert.ok(date <= '2026-12-30');
  }
});

test('A12: scopes and types use the model vocabulary and institution names resolve', () => {
  const names = institutions.map(i => i.name);
  for (const rule of rules) {
    subset(rule.scope, kinds, rule.id);
    subset(rule.types, types, rule.id);
    subset(rule.institutions, names, rule.id);
    assert.ok(rule.scope.length, rule.id);
    if (rule.id === 'R056') {
      assert.deepEqual(rule.types, []);
      assert.deepEqual(rule.params.types, types);
    } else {
      assert.ok(rule.types.length, rule.id);
    }
    for (const name of rule.institutions) {
      const org = institutions.find(row => row.name === name);
      assert.ok(org.rules.includes(rule.id), rule.id);
    }
    assert.ok(rule.params && typeof rule.params === 'object' && !Array.isArray(rule.params));
  }
  for (const org of institutions) assert.ok(kinds.includes(org.kind));
});

test('A12: administrative metadata and education basis, language rules exclude private', () => {
  for (const id of ['R001', 'R003']) assert.deepEqual(byId.get(id).scope, administrative);
  assert.match(byId.get('R001').source.place, /제21조 제2항/);
  assert.match(manual, /영 제21조 제2항.*지방교육행정기관/);
  const meta = byId.get('R003');
  assert.equal(meta.severity, 'error');
  assert.ok(meta.check);
  assert.equal(meta.params.since, '2026-05-19');
  assert.deepEqual(meta.institutions, []);
  assert.deepEqual(meta.types, types);
  assert.match(meta.text, /문서요지.*키워드/);
  assert.deepEqual(byId.get('R002').scope, ['public']);
  for (const id of ['R086', 'R087', 'R088']) {
    assert.deepEqual(byId.get(id).scope, publicKinds);
    assert.deepEqual(byId.get(id).institutions, []);
  }
});

test('9: institution-specific guidance does not spread to the rest of the kind', () => {
  const expected = {
    R007: '행정안전부', R008: '행정안전부', R077: '헌법재판소',
    R081: '방위사업청', R082: '경기도교육청',
  };
  for (const rule of rules) {
    const name = expected[rule.id];
    assert.deepEqual(rule.institutions, name ? [name] : [], rule.id);
    if (name) {
      const applied = institutions.filter(row => row.rules.includes(rule.id));
      assert.deepEqual(applied.map(row => row.name), [name]);
    }
  }
  assert.match(manual, /행정안전부 보고서.*Ⅰ\., 1\., 가\., 1\), 가\).*R008/);
  assert.deepEqual(byId.get('R008').types, ['report', 'plan']);
  assert.ok(!institutions.find(row => row.name === '방위사업청').rules.includes('R079'));
  assert.deepEqual(byId.get('R054').scope, administrative);
  assert.deepEqual(byId.get('R076').scope, ['court']);
  assert.match(byId.get('R075').text, /여백.*근거는 찾지 못했습니다/);
});

test('9: the handbook and guides warn, only binding provisions can give errors', () => {
  const binding = /제36728호|제408호|제642호|제547호|제3276호|제433호|제3239호|제834호/;
  for (const rule of rules) {
    const mandatory = binding.test(rule.source.name);
    assert.equal(rule.severity, mandatory ? 'error' : 'warning', rule.id);
  }
  assert.equal(rules.filter(r => r.source.name.startsWith('2025 행정업무운영 편람')).length, 27);
  for (const id of ['R067', 'R068']) {
    assert.equal(byId.get(id).source.effective, '2026-12-22');
    assert.match(byId.get(id).source.url, /nttId=132008$/);
  }
  assert.match(byId.get('R067').text, /의무/);
  assert.match(byId.get('R068').text, /백분율.*온점/);
  for (const id of ['R003', 'R008', 'R019', 'R022', 'R039', 'R041', 'R049', 'R054', 'R076']) {
    assert.ok(byId.get(id).source.note, id);
  }
});

test('A12: each rule has two distinct examples and only declared lint names', () => {
  const names = [
    'FOREIGN_FIRST', 'PLAIN_LANGUAGE', 'DATE_HYPHEN', 'DATE_NO_SPACE', 'DATE_ZERO_PAD',
    'DATE_NO_END_DOT', 'TIME_AMPM', 'TIME_24H', 'TIME_COLON_SP', 'MONEY_GEUM_SP',
    'MONEY_NO_HANGUL', 'MONEY_HANGUL_MISMATCH', 'MONEY_CHEONWON', 'COLON_SPACE',
    'TILDE_SPACE', 'BUNIM_COLON', 'BUNIM_SPACE', 'END_MARK_MISSING', 'END_MARK_SPACE',
    'SPELLING_ERROR', 'DUEUM_ERROR', 'LOANWORD_ERROR',
  ];
  for (const rule of rules) {
    subset(rule.kordoc, names, rule.id);
    if (rule.check !== null) assert.match(rule.check, /^[a-z][a-z0-9-]+$/);
    assert.ok(typeof rule.bad === 'string' && rule.bad.trim(), rule.id);
    assert.ok(typeof rule.good === 'string' && rule.good.trim(), rule.id);
    assert.notEqual(rule.bad, rule.good, rule.id);
  }
  assert.match(byId.get('R016').bad, /9:00/);
  assert.match(byId.get('R038').good, /1부\./);
  assert.match(byId.get('R039').bad, /별첨/);
  assert.match(byId.get('R042').good, /  끝\.$/);
  assert.equal(byId.get('R013').check, 'date-format');
});

test('9: manual and partial rules are present in task guidance, type size and colour are manual', () => {
  assert.equal(sources.filter(row => row.checkable === 'no').length, 12);
  assert.equal(sources.filter(row => row.checkable === 'partly').length, 15);
  for (const source of sources) {
    const rule = byId.get(source.id);
    if (source.checkable === 'no') assert.equal(rule.check, null, rule.id);
    if (rule.check === null || source.checkable === 'partly') {
      assert.ok(manual.includes(rule.id), rule.id);
    }
  }
  for (const id of ['R064', 'R070', 'R079', 'R084']) {
    assert.equal(byId.get(id).check, null, id);
    assert.deepEqual(byId.get(id).kordoc, []);
  }
  assert.equal(byId.get('R021').check, 'paper');
  for (const id of ['R065', 'R069', 'R083']) assert.equal(byId.get(id).check, 'margins');
  assert.equal(byId.get('R065').params.largePrint, true);
  assert.deepEqual(byId.get('R065').types, ['form']);
  assert.match(manual, /큰글자 서식으로 확인한 경우에만.*일반 서식이나 큰글자 여부를 모르는 서식.*R065/);
  assert.deepEqual(byId.get('R065').params.margins, { top: 20, left: 15, right: 15, bottom: 10 });
  assert.equal(byId.get('R081').check, 'subtitle');
  assert.deepEqual(byId.get('R081').params, { max: 20 });
  for (const id of ['R065', 'R081']) assert.ok(manual.includes(id));
  assert.deepEqual(byId.get('R069').params.margins, { top: 30, left: 20, right: 15, bottom: 15 });
  assert.match(manual, /국회·법원·헌법재판소.*찾지 못했습니다/);
});

test('9.2: only wording can be edited, mechanical corrections are distinct', () => {
  const permitted = ['R009', 'R010', 'R086', 'R088'];
  assert.deepEqual(rules.filter(r => r.edit).map(r => r.id), permitted);
  for (const rule of rules) {
    if (rule.edit) assert.ok(rule.check && !rule.fix);
    if (rule.fix) assert.ok(rule.check);
  }
  for (const id of ['R013', 'R014', 'R015', 'R016', 'R019']) assert.ok(byId.get(id).fix);
  for (const id of ['R094', 'R095', 'R096']) assert.equal(byId.get(id).edit, false);
  assert.match(byId.get('R096').text, /상용 AI에는 공개할 수 있는 자료만 넣어 주십시오/);
});
