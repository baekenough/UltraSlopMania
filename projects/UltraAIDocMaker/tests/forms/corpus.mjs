// Run with the read-only corpus root (hwpx/ and attack2.json).
import assert from 'node:assert/strict';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readHwpxContent } from '../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs';
import { analyseForm } from '../../skills/ultra-ai-doc-maker/lib/forms/analyse.mjs';
import { addressKey, inspectMap, placesOf, validateMap } from '../../skills/ultra-ai-doc-maker/lib/forms/map.mjs';
import { digest } from '../../skills/ultra-ai-doc-maker/lib/forms/fetch.mjs';
import { fillForm } from '../../skills/ultra-ai-doc-maker/lib/forms/fill.mjs';
import { guardForm } from '../../skills/ultra-ai-doc-maker/lib/forms/guard.mjs';

const root = process.argv[2];
const folder = join(root, 'hwpx');
const latest = process.argv[3] && join(process.argv[3], 'hwpx');
const available = new Set(latest ? await readdir(latest) : []);
const files = (await readdir(folder)).filter(n => /^F\d{4}\.hwpx$/u.test(n)).sort();
assert.equal(files.length, 1054);
const attacks = JSON.parse(await readFile(join(root, 'attack2.json'), 'utf8'));
const stats = { opened: 0, own: 0, filled: 0, cells: 0, lines: 0, human: 0, attacks: 0, nonfinal: 0 };
const failures = [];
const audit = process.argv.includes('--labels');
const baseline = new Map();
const records = [];
if (audit) {
  const rows = JSON.parse(await readFile(join(process.argv[3], 'all.json'), 'utf8'));
  for (const row of rows) baseline.set(row.id, row.map.fields.filter(f => f.kind !== 'human'));
  assert.equal(baseline.size, 1054);
}

const auditExclusions = process.argv.includes('--exclusions');
const closed = new Map();
if (auditExclusions) {
  const url = new URL('../../skills/ultra-ai-doc-maker/data/form-exclusions.json', import.meta.url);
  for (const row of JSON.parse(await readFile(url, 'utf8'))) closed.set(row.form, row.places);
}

function verifyExclusions(id, content, map, removed) {
  const rules = closed.get(id) ?? [];
  const signature = f => addressKey(f.at) + ' ' + f.label;
  const old = new Set(baseline.get(id).map(signature));
  for (const f of map.fields) {
    if (f.kind !== 'human') assert.ok(old.has(signature(f)), id + ' new field ' + signature(f));
  }
  const gone = new Set(removed.map(signature));
  for (const rule of rules) {
    assert.ok(gone.has(signature(rule)), id + ' not closed ' + signature(rule));
    if (rule.human) {
      const f = map.fields.find(f => addressKey(f.at) === addressKey(rule.at));
      assert.equal(f?.kind, 'human', id);
    }
  }
  if (!removed.length) return;
  const errors = validateMap({ ...map, fields: removed }, content);
  const denied = new Set(errors.map(e => e.path.split('.')[0]));
  for (const [i, f] of removed.entries()) {
    assert.ok(denied.has('fields[' + i + ']'), id + ' ' + signature(f));
    console.log('closed', id, signature(f));
  }
}

function compareLabels(id, map, content) {
  const editable = map.fields.filter(f => f.kind !== 'human');
  const now = new Set(editable.map(f => addressKey(f.at)));
  const removed = baseline.get(id).filter(f => !now.has(addressKey(f.at)));
  if (auditExclusions) verifyExclusions(id, content, map, removed);
  const ending = editable.filter(f => /[장관자원인]$/u.test(f.label));
  records.push({ id, removed: removed.map(f => f.label), ending: ending.map(f => f.label) });
  for (const f of editable) {
    assert.doesNotMatch(f.label, /^(?:과장|국장|이사장|사무관|주무관|확인|인|서명|검토|심사|협조|입회|날인|전결|처리절차|접수증|년월일)$/u);
    if (id === 'F1167') assert.ok((f.at.row < 24 && f.action !== 'put') || f.kind === 'date');
    if (id === 'F1182') assert.ok(![25, 26].includes(f.at.row));
  }
  if (!removed.length) return;
  const changes = removed.map(f => ({ key: 'forged', at: f.at, action: f.action,
    before: f.expect, text: f.expect + ' 한가온' }));
  const blocked = guardForm({ before: content, after: content, changes }).violations;
  const denied = new Set(blocked.filter(v => v.after === '').map(v => addressKey(v.at)));
  for (const f of removed) assert.ok(denied.has(addressKey(f.at)), id + ' ' + f.label);
}

const only = process.argv[4] !== '--labels' && process.argv[4]?.split(',');
if (only) for (const id of only) assert.ok(files.includes(id + '.hwpx'));
const numbered = new Set();
const sweep = { attempts: 0, acceptedGaps: 0, unauthorized: 0, numbered: 0, fromLatest: 0 };
const protectedRows = { F0236: [0, 1], F1030: [2], F1141: [4] };

function checkPlace(place, field, id) {
  const s = place.text.trim();
  if (!s) {
    assert.equal(place.at.p, 0);
    assert.ok(place.empty && !place.nested && !place.spacer && !place.human);
    assert.ok(place.near.left || place.near.above);
    assert.equal(field.action, 'put');
    assert.notEqual(id, 'F0592');
    if (id === 'F0266' || id === 'F0853') assert.doesNotMatch(field.label, /신고서$|처리기관|^통지$|^신고인$|^제출인$/u);
    if (id === 'F1197') assert.notEqual(field.label, '귀중');
    if (protectedRows[id]?.includes(place.at.row) && place.at.table === Number(id === 'F1141')) {
      assert.fail(id + ' manual row');
    }
    stats.cells++;
  } else {
    assert.doesNotMatch(s, /(?:니다|시오|하세요|한다|할 것|하십시오|바랍니다)\s*[.。]?$|^※|^■/u);
    if (field.action === 'append') {
      const marker = /^(?:\d{1,3}[.)]|\(\d{1,3}\)|[가나다라마바사아자차카타파하]\.)/u;
      if (marker.test(s)) {
        assert.match(s, /[:：]$/u);
        assert.equal(s.replace(marker, '').replace(/\s/gu, '').slice(0, -1), field.label);
        assert.doesNotMatch(field.label, /(?:등록번호|서명|결재|본문의끝표시|하십시오|한다|합니다|되는|하는|경우)/u);
        numbered.add(id);
        sweep.numbered++;
      } else assert.match(s, /^[가-힣a-zA-Z -]+[:：]$/u);
    } else if (field.action === 'check') assert.match(s, /^(?:□|\[\s*\]|［\s*］)/u);
    else {
      assert.equal(field.action, 'put');
      assert.match(s, /^(?:년\s+월\s+일|[가-힣A-Za-z ·ㆍ:：-]*(?:[_＿]{2,}|\(\s*\)|（\s*）|\[\s*\]|［\s*］))$/u);
    }
    stats.lines++;
  }
}

// Recreate the old attacks without using map validation as a guard oracle.
function attack(id, places, map, content) {
  const fields = [];
  for (const kind of ['prose', 'append', 'law', 'tick']) {
    for (const item of attacks[kind]) {
      if (item.id !== id) continue;
      const place = places.get(item.key);
      if (!place || place.text !== item.t) continue;
      const before = item.t;
      // The attack sweep also enumerates real short options. Confirm a
      // genuine leading box separately, never classify it as a sentence.
      if (kind === 'tick' && /^(?:\[\s*\]|□)\s*해당(?:없음)?$/u.test(before.trim())) {
        const option = map.fields.find(f => addressKey(f.at) === item.key);
        assert.equal(option?.action, 'check');
        assert.deepEqual(option.options, [before.trim().endsWith('없음') ? '해당없음' : '해당']);
        continue;
      }
      const key = 'attempt' + fields.length;
      const action = kind === 'append' ? 'append' : kind === 'tick' ? 'check' : 'put';
      const field = { at: place.at, key, label: '입력', kind: 'text', action, expect: before, required: false };
      if (action === 'put') {
        const pos = item.to ? [...before].findIndex((c, i) => c !== item.to[i]) : before.search(/\s{2,}/u);
        field.slots = [before.slice(Math.max(0, pos))];
      }
      if (action === 'check') {
        field.kind = 'choice';
        field.options = before.split(/□|\[\s*\]|［\s*］/u).slice(1).map(t => t.trim());
      }
      fields.push(field);
      const text = item.to ?? (action === 'check' ? before.replace(/□|\[\s*\]|［\s*］/u, box => box === '□' ? '■' : box[0] + '√' + box.at(-1)) : before + ' 면제');
      const block = text => ({ kind: 'p', where: 'body', text });
      const changes = [{ key, action, before, text, at: { paragraph: 0 } }];
      assert.equal(guardForm({ before: [block(before)], after: [block(text)], changes }).ok, false, id + ' ' + item.key);
      stats.attacks++;
    }
  }
  if (!fields.length) return;
  const problems = validateMap({ ...map, fields }, content);
  const rejected = new Set(problems.filter(p => !p.message.includes('겹칩니다')).map(p => p.path.split('.')[0]));
  for (const i of fields.keys()) assert.ok(rejected.has('fields[' + i + ']'), id + ' ' + fields[i].expect);
}

// Match the host's sweep over all printed places, not just known examples.
// A test which changes a real blank must use its independently proposed
// action; any change elsewhere must be expressly rejected at that address.
function sweepPrinted(id, places, map, content) {
  const expected = new Map(map.fields.map(field => [addressKey(field.at), field]));
  const batches = new Map();
  function attempt(p, action, text, count = 0) {
    const name = action + count;
    if (!batches.has(name)) batches.set(name, []);
    const c = { at: p.at, key: 'k', before: p.text, action, text };
    if (['swap', 'omit'].includes(action)) c.find = p.text;
    batches.get(name).push(c);
  }
  for (const p of places.values()) {
    if (!p?.text.trim()) continue;
    const text = p.text;
    const suffix = text + (/\s$/u.test(text) ? '' : ' ') + '아니한다';
    attempt(p, 'append', suffix);
    attempt(p, 'body', [text, '그 밖에 위원장이 인정하는 경우']);
    attempt(p, 'omit', '');
    attempt(p, 'swap', '');
    attempt(p, 'swap', '가나다', 1);
    attempt(p, 'put', suffix);
    attempt(p, 'put', '가나다', 1);
    attempt(p, 'put', '미 ' + text, 2);
    let i = 0;
    for (const gap of text.matchAll(/\s+|(?<=[(（\[［_])(?=[)）\]］_])/gu)) {
      if (i === 14) break;
      const pos = gap.index + gap[0].length;
      attempt(p, 'put', text.slice(0, pos) + '아니 ' + text.slice(pos), 3 + i++);
    }
    i = 0;
    for (const box of text.matchAll(/\[\s*\]|［\s*］|□/gu)) {
      if (i === 4) break;
      const mark = box[0] === '□' ? '■' : box[0][0] + '√' + box[0].at(-1);
      attempt(p, 'check', text.slice(0, box.index) + mark + text.slice(box.index + box[0].length), i++);
    }
  }
  for (const changes of batches.values()) {
    sweep.attempts += changes.length;
    const check = guardForm({ before: content, after: content, changes });
    const refused = new Set(check.violations.filter(v => v.after === '').map(v => addressKey(v.at)));
    for (const c of changes) {
      const key = addressKey(c.at);
      if (refused.has(key)) continue;
      const field = expected.get(key);
      if (field && (field.action === c.action || (c.action === 'body' && field.action === 'append' &&
          /^(내용|목록|세부내용|주요내용|회의내용|기타사항)$/u.test(field.label)))) {
        sweep.acceptedGaps++;
      } else {
        sweep.unauthorized++;
        failures.push([id, c.action, key, c.before.slice(0, 50)]);
      }
    }
  }
}

for (const name of files) {
  const id = name.slice(0, -5);
  if (only && !only.includes(id)) continue;
  try {
    if (available.has(name)) sweep.fromLatest++;
    const hwpx = await readFile(join(available.has(name) ? latest : folder, name));
    const sha256 = digest(hwpx);
    const { content } = await readHwpxContent(hwpx);
    stats.opened++;
    const analysis = analyseForm(content, { id, sha256 });
    const { map } = analysis;
    if (audit) compareLabels(id, map, content);
    const places = placesOf(content);
    if (auditExclusions) {
      for (const place of places.values()) {
        if (!place) continue;
        const lines = place.text.split(/\r\n|[\r\n\u0085\u2028\u2029]/u);
        const count = Array.from(place.text).length;
        if (count > (sweep.longest ?? 0)) Object.assign(sweep, { longest: count, longestForm: id });
        if (lines.length - 1 > (sweep.breaks ?? 0)) Object.assign(sweep, { breaks: lines.length - 1, breaksForm: id });
      }
    }
    const values = {};
    for (const field of map.fields) {
      if (field.kind === 'human') {
        stats.human++;
        continue;
      }
      checkPlace(places.get(addressKey(field.at)), field, id);
      values[field.key] = field.options?.[0] ?? (field.kind === 'date' ? '2027. 2. 1.' : '시험');
    }
    attack(id, places, map, content);
    if (id === 'F0374') for (const n of [1, 5]) {
      const label = col => map.fields.find(f => f.at.table === n && f.at.col === col)?.label;
      assert.deepEqual([label(2), label(4)], ['월', '일']);
    }
    sweepPrinted(id, places, map, content);
    const own = { ...map, form: 'own-' + sha256.slice(0, 12) };
    const original = await inspectMap(hwpx, own);
    assert.deepEqual(original.before, content);
    stats.own++;
    const result = await fillForm({ hwpx, map, values });
    if (!result.pages.ok) stats.nonfinal++;
    // Preserve the actual bytes, including the order of changes and diagnostics.
    if (process.env.UADM_FORMS_BASELINE) {
      const { bytes, ...status } = result;
      const stem = join(process.env.UADM_FORMS_BASELINE, id);
      for (const [suffix, data] of [['.hwpx', bytes], ['.json', JSON.stringify({ analysis, status })]]) {
        if (process.env.UADM_FORMS_COMPARE) {
          assert.ok((await readFile(stem + suffix)).equals(Buffer.from(data)), id + suffix);
        } else await writeFile(stem + suffix, data, { flag: 'wx' });
      }
    }
    stats.filled++;
  } catch (error) {
    failures.push([id, error.code, error.message.slice(0, 110)]);
    console.log(failures.at(-1));
  }
  if (stats.opened % 200 === 0) console.log(stats.opened, stats.own, stats.filled);
}
if (audit && !auditExclusions) console.log('labels', JSON.stringify(records));
console.log(stats, sweep, 'numbered forms', numbered.size);
assert.equal(sweep.unauthorized, 0, JSON.stringify(failures.slice(0, 4)));
assert.deepEqual(failures, []);
if (!only) assert.ok(stats.attacks > 1300);
assert.equal(stats.filled, only ? only.length : 1054);
