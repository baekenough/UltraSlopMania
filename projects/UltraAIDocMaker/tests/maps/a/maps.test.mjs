import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { parseXml } from '../../../skills/ultra-ai-doc-maker/lib/adapters/xml.mjs';
import { readZip } from '../../../skills/ultra-ai-doc-maker/lib/adapters/zip.mjs';
import { loadForm, loadMap } from '../../../skills/ultra-ai-doc-maker/lib/forms/catalog.mjs';
import { inspectMap, validateMap } from '../../../skills/ultra-ai-doc-maker/lib/forms/map.mjs';
import { fillForm } from '../../../skills/ultra-ai-doc-maker/lib/forms/fill.mjs';
import { formLayout, guardForm } from '../../../skills/ultra-ai-doc-maker/lib/forms/guard.mjs';
import { readHwpxContent } from '../../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs';
import { openHwpx } from '../../../skills/ultra-ai-doc-maker/lib/hwpx/package.mjs';
import { checkHwpx } from '../../../skills/ultra-ai-doc-maker/lib/hwpx/validate.mjs';
import { hwpxToDocx } from '../../../skills/ultra-ai-doc-maker/lib/docx/convert.mjs';
import { readDocxContent } from '../../../skills/ultra-ai-doc-maker/lib/docx/content.mjs';
import { compareContent } from '../../../skills/ultra-ai-doc-maker/lib/docx/parity.mjs';

/** @typedef {import('../../../skills/ultra-ai-doc-maker/lib/forms/map.mjs').FieldMap} FieldMap
 * @typedef {import('../../../skills/ultra-ai-doc-maker/lib/forms/map.mjs').Address} Address
 * @typedef {import('../../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs').Content} Content
 * @typedef {import('../../../skills/ultra-ai-doc-maker/lib/core/types.mjs').Block} Block
 * @typedef {import('../../../skills/ultra-ai-doc-maker/lib/forms/guard.mjs').Change} Change
 * @typedef {Awaited<ReturnType<typeof source>>} Source
 * @typedef {{values:Record<string,string|string[]|boolean>,body:Block[]}} Sample
 */

const cache = await mkdtemp(join(tmpdir(), 'uadm-maps-a-'));
after(() => rm(cache, { recursive: true, force: true }));
const env = { UADM_DATA_DIR: cache };
const data = new URL('../../../skills/ultra-ai-doc-maker/data/', import.meta.url);
const samples = JSON.parse(await readFile(new URL('values.json', import.meta.url), 'utf8'));
const notices = await readFile(new URL('files/notices/part-a.md', data), 'utf8');

// These are the printed cells of the originals, independent of map keys.
const manual = {
  F0620: { 2: [1, 4, 5, 8, 10], 3: [1, 4, 5, 8, 10], 4: [1], 5: [5] },
  F0633: { 6: [1], 7: [1], 8: [1] },
  F1172: { 5: [4, 34], 14: [0, 15, 32], 15: [3, 7, 16, 17, 31, 44, 47], 16: [3, 31] },
  F1176: { 3: [3, 22], 13: [0, 9, 21], 14: [2, 8, 10, 11, 20, 28, 31], 15: [2, 20] },
  F1184: { 4: [2], 10: [0, 4, 11], 11: [1, 3, 5, 6, 10, 13, 14], 12: [1, 6, 10] },
  F1192: { 3: [0, 11], 24: [0, 5, 17], 25: [1, 3, 7, 10, 15, 21, 22], 26: [1, 10, 15] },
  F1195: { 3: [0, 11], 21: [0, 5, 18], 22: [1, 3, 7, 10, 16, 21, 22], 23: [1, 10, 16] },
  F0289: {},
  F0398: {},
};

/** @param {Address} at */
function location(at) {
  if (at.paragraph !== undefined) return 'p/' + at.paragraph;
  return [at.table, at.row, at.col, at.p ?? 0].join('/');
}

/** @param {string} id */
function humanLocations(id) {
  const list = [];
  for (const [row, columns] of Object.entries(manual[id])) {
    for (const col of columns) list.push([0, row, col, 0].join('/'));
  }
  if (id.startsWith('F11')) list.push('1/0/0/0', '1/0/1/0');
  if (id === 'F0398') list.push('p/2');
  return list.sort();
}

/** @param {Content} content */
function paragraphs(content) {
  const texts = new Map();
  let number = 0;
  function walk(blocks, parent) {
    let p = 0;
    for (const block of blocks) {
      if (block.kind === 'p') {
        texts.set(parent + '/' + p++, block.text);
      } else {
        const table = number++;
        for (const cell of block.cells) {
          walk(cell.content, [table, cell.r, cell.c].join('/'));
        }
      }
    }
  }
  walk(content, 'p');
  return texts;
}

/** @param {FieldMap} map @param {Sample} sample */
function checkFields(map, sample) {
  const editable = map.fields.filter(field => !['human', 'body'].includes(field.kind));
  assert.deepEqual(editable.map(field => field.key).sort(), Object.keys(sample.values).sort());
  assert.equal(map.fields.filter(field => field.kind === 'body').length, 1);
  // The interview document cell in the recruitment notice fits one line.
  assert.equal(sample.body.length, map.form === 'F0398' ? 1 : 2);
  const human = map.fields.filter(field => field.kind === 'human');
  assert.deepEqual(human.map(field => location(field.at)).sort(), humanLocations(map.form));
  for (const field of map.fields) {
    assert.match(field.label, /[가-힣]/u);
    if (field.kind === 'human') {
      assert.equal(field.required, false);
      assert.equal(field.action, 'none');
    }
  }
}

/** @param {FieldMap} map */
function checkRows(map) {
  const groups = {
    F1176: [['reviews', 0, 7, [4, 4, 4]]],
    F0398: [
      ['jobs', 1, 1, [5]],
      ['preferences', 3, 1, [1, 1, 1, 1, 1]],
      ['schedule', 5, 1, [1, 1, 2, 1, 2, 1, 1]],
    ],
  };
  for (const [name, table, first, counts] of groups[map.form] ?? []) {
    const rows = map.fields.filter(field => field.group === name);
    for (const [index, count] of counts.entries()) {
      const fields = rows.filter(field => field.index === index);
      assert.equal(fields.length, count, name);
      for (const field of fields) {
        assert.equal(field.at.table, table, field.key);
        assert.equal(field.at.row, first + index, field.key);
      }
    }
  }
}

/** @param {FieldMap} map @param {Content} content */
function checkAnchors(map, content) {
  const original = paragraphs(content);
  for (const item of [...map.fields, ...map.omit]) {
    const at = location(item.at);
    assert.equal(item.expect, original.get(at), at);
    if (item.find) {
      assert.equal(item.expect.split(item.find).length, 2, at);
    }
    if (!('slots' in item) || !item.slots) continue;
    let start = 0;
    for (const slot of item.slots) {
      const offset = item.expect.indexOf(slot, start);
      assert.ok(offset >= 0, at);
      // A bare unit has its blank at the beginning of the paragraph.
      const unit = offset === 0 && ['년', '원'].includes(slot);
      // A domain begins at the left edge of the printed gap after @.
      const domain = item.key === 'returnEmail' && item.expect[offset - 1] === '@' && /^ {2,}\)/u.test(slot);
      assert.ok(unit || domain || /\s{2,}$/u.test(item.expect.slice(0, offset)), at);
      start = offset + slot.length;
    }
  }
}

/** @param {string} id */
async function source(id) {
  const { entry, from, bytes, hwpx } = await loadForm({ id, network: false, env });
  /** @type {FieldMap} */
  const map = JSON.parse(await readFile(new URL('maps/' + id + '.json', data), 'utf8'));
  const original = await readHwpxContent(hwpx);
  return { entry, from, bytes, hwpx, map, original };
}

/** @param {string} id @param {Source} input */
function checkSource(id, input) {
  const { entry, from, bytes, map, original } = input;
  assert.equal(from, 'skill');
  assert.equal(entry.status, 'mapped');
  assert.equal(entry.licence.ship, true);
  assert.equal(bytes.length, entry.bytes);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), entry.sha256);
  assert.equal(map.form, id);
  assert.equal(map.sha256, entry.sha256);
  const notice = notices.split('\n').find(line => line.includes('| ' + id + ' |'));
  for (const value of [entry.institution, entry.name, entry.basis, entry.effective, entry.url]) {
    assert.ok(notice?.includes(value), id + ' ' + value);
  }
  assert.deepEqual(original.unread, []);
  checkFields(map, samples[id]);
  checkRows(map);
  checkAnchors(map, original.content);
}

/** @param {string} id @param {Source} input */
async function checkMap(id, input) {
  const { hwpx, map, original } = input;
  assert.deepEqual(validateMap(map, original.content), []);
  assert.deepEqual(await loadMap(id, env), map);
  for (const human of map.fields.filter(field => field.kind === 'human')) {
    const values = { [human.key]: '시험 입력' };
    await assert.rejects(fillForm({ hwpx, map, values }), { code: 'human-only' });
  }
}

/** @param {FieldMap} map @param {Map<string,string>} printed */
function checkReplacements(map, printed) {
  // Short samples such as 0000 are also valid parts of a phone number elsewhere.
  const values = samples[map.form].values;
  for (const field of map.fields.filter(f => f.action === 'swap')) {
    const result = printed.get(location(field.at));
    const office = { bureau: values.bureau + ' ' + values.division, divisionOrg: '', division: '' };
    const expected = map.form === 'F0620' ? office[field.key] ?? values[field.key] : values[field.key];
    assert.equal(result, field.expect.replace(field.find, expected), field.key);
    assert.ok(!result.includes(field.find), field.key);
  }
  for (const item of map.omit) {
    const at = location(item.at);
    assert.ok(!printed.get(at).includes(item.find), at);
  }
}

/** @param {string} id @param {Map<string,string>} printed */
function checkAmounts(id, printed) {
  const [row, columns] = id === 'F1192' ? [15, [2, 6, 13, 19]] : [17, [2, 6, 14, 20]];
  const values = samples[id].values;
  const amounts = ['fee', 'postage', 'discount', 'total'].map((key, i) => {
    const amount = values[key];
    assert.match(amount, /^\d{1,3}(?:,\d{3})*$/u);
    assert.equal(printed.get([0, row, columns[i], 1].join('/')), amount + '원', key);
    return Number(amount.replaceAll(',', ''));
  });
  const [fee, postage, discount, total] = amounts;
  assert.equal(total, fee + postage - discount);
}

/** @param {FieldMap} map @param {Content} before @param {Content} after */
function checkPrintedText(map, before, after) {
  const original = paragraphs(before);
  const printed = paragraphs(after);
  checkReplacements(map, printed);
  if (map.form === 'F1192' || map.form === 'F1195') checkAmounts(map.form, printed);
  const text = [...printed.values()].join('\n');
  assert.doesNotMatch(text, /행정\s*효율과\s*협업\s*촉진에\s*관한\s*규정|○{2,}|행\s*정\s*기\s*관\s*명|\(\s*제\s*목\s*\)/u);
  assert.doesNotMatch(text, /(?:point|포인트|\d\s*pt)\s*\)/iu);
  const excluded = {
    F0620: ['0/11/2/0', '0/14/0/0', '0/14/0/1'],
    F0633: ['0/11/0/1', '0/11/0/2', '0/11/0/3', '0/11/0/4'],
  };
  for (const key of excluded[map.form] ?? []) {
    assert.ok(original.get(key).trim());
    assert.equal(printed.get(key), '');
    assert.ok(!text.includes(original.get(key).trim()));
  }
  assert.doesNotMatch(text, /이\s*난은\s*서식에\s*포함하지\s*아니한다/u);
  if (map.form === 'F1176') assert.doesNotMatch(text, /ooo|oo법|가\/부\/조건부 가/);
  if (map.form === 'F0398') {
    const values = samples.F0398.values;
    assert.equal(printed.get('1/1/3/0'), values.region);
    assert.ok(printed.get('p/9').endsWith('기간제근로자(' + values.substitute + ')'));
    assert.doesNotMatch(printed.get('p/9'), /\(\(|\)\)/u);
    assert.ok(printed.get('p/75').includes('이메일(   ' + values.returnEmail.join('@') + '    )로 제출'));
    assert.doesNotMatch(text, /채\s*용\s*권\s*자\s*명|20\s+년\s+월\s+일|휴직대체 여부 표시|중복인정 여부 명시/u);
    assert.doesNotMatch(text, /0000부|0000과|0000-00호|000-000-0000|0명|‘20\. 0\.|’00\.00|_개월|__세|★★|___|ㅇㅇ|안내 필요/u);
  }
  for (const field of map.fields.filter(f => f.kind === 'human')) {
    const at = location(field.at);
    let expected = original.get(at);
    for (const item of map.omit.filter(item => location(item.at) === at)) {
      const blank = map.form === 'F0398' && item.find === '0000-00' ? '       ' : '';
      expected = expected.replace(item.find, blank);
    }
    assert.equal(printed.get(at), expected, field.label);
  }
  for (const [at, line] of original) {
    if (!/^\s*(?:※|■.*별지)/u.test(line)) continue;
    if (/행정 효율과 협업 촉진/.test(line)) {
      assert.ok(['F0620', 'F0633'].includes(map.form));
      assert.equal(printed.get(at).trim(), '');
      continue;
    }
    if (map.form === 'F0620' && at === '0/11/2/0') {
      assert.equal(printed.get(at), '');
      continue;
    }
    // The probation instruction is editorial. The return period stays printed.
    let expected = line;
    if ((map.form === 'F0398' && at === 'p/18') || (map.form === 'F0289' && at === 'p/2')) {
      expected = '';
    }
    if (map.form === 'F0398' && at === 'p/76') {
      expected = line.replace('’00.00.00.( ) ~ ’00.00.00.( )', samples.F0398.values.returnPeriod);
    }
    assert.equal(printed.get(at), expected, at);
  }
}

/** @param {FieldMap} map @param {Sample} sample @param {Change[]} changes */
function checkChanges(map, sample, changes) {
  const edits = new Map(changes.filter(c => c.action !== 'omit').map(c => [c.key, c]));
  const omissions = changes.filter(c => c.action === 'omit').map(c => c.find);
  assert.deepEqual(omissions.sort(), map.omit.map(item => item.find).sort());
  for (const field of map.fields) {
    const change = edits.get(field.key);
    const value = sample.values[field.key];
    if (field.kind === 'human' || value === false) {
      assert.equal(change, undefined, field.key);
      continue;
    }
    assert.ok(change, field.key);
    assert.equal(location(change.at), location(field.at));
    if (map.form === 'F0620' && ['divisionOrg', 'division'].includes(field.key)) {
      assert.equal(change.text, '');
      const kept = edits.get(field.key === 'division' ? 'bureau' : 'bureauOrg');
      assert.ok(kept.text.includes(value));
    } else if (field.kind === 'body') {
      assert.deepEqual(change.text.slice(-sample.body.length), sample.body.map(block => block.text));
    } else if (field.kind === 'choice') {
      const option = value === true ? field.options[0] : value;
      assert.ok(change.text.replace(/\s/g, '').includes('[√]' + option.replace(/\s/g, '')), field.key);
    } else if (field.slots) {
      const parts = field.kind === 'date' ? value.match(/\d+/g) : [value].flat();
      assert.equal(parts.length, field.slots.length, field.key);
      let cursor = 0;
      for (const [index, part] of parts.entries()) {
        const pair = part + field.slots[index];
        const offset = change.text.indexOf(pair, cursor);
        assert.ok(offset >= cursor, field.key);
        cursor = offset + pair.length;
      }
    } else {
      for (const part of [value].flat()) assert.ok(change.text.includes(part), field.key);
    }
  }
}

/** @param {Source} input @param {Sample} [sample] */
async function checkOutput(input, sample) {
  const { hwpx, map, original } = input;
  const { bytes, changes, open, findings } = await fillForm({ hwpx, map, ...sample });
  assert.deepEqual(findings, []);
  const after = await readHwpxContent(bytes);
  const guard = guardForm({ before: original.content, after: after.content, changes });
  assert.deepEqual(guard, { ok: true, violations: [] });
  const validation = await checkHwpx(bytes);
  assert.equal(validation.ok, true, validation.issues.join('\n'));
  assert.deepEqual(after.unread, []);
  if (sample) {
    assert.deepEqual(open, []);
    checkChanges(map, sample, changes);
    checkPrintedText(map, original.content, after.content);
  } else {
    assert.deepEqual(changes, []);
    assert.deepEqual(bytes, hwpx);
    assert.deepEqual(open.sort(), map.fields.filter(f => f.required).map(f => f.key).sort());
  }
  const word = await checkParity(bytes, after);
  if (sample) await checkBodyAlignment(map.form, sample, bytes, word);
}

/** @param {Uint8Array} bytes @param {Awaited<ReturnType<typeof readHwpxContent>>} after */
async function checkParity(bytes, after) {
  const docx = await hwpxToDocx(bytes);
  const word = await readDocxContent(docx.bytes);
  const parity = compareContent(after, { ...word, lost: docx.lost });
  assert.deepEqual(parity, { equal: true, differences: [] });
  return docx.bytes;
}

/** @param {Document|Element} node @param {string} tag */
function elements(node, tag) {
  return Array.from(node.getElementsByTagNameNS('*', tag));
}

/** @param {string} id @param {Sample} sample @param {Uint8Array} bytes @param {Uint8Array} word */
async function checkBodyAlignment(id, sample, bytes, word) {
  const pkg = await openHwpx(bytes);
  const styles = new Map(elements(pkg.xml('Contents/header.xml'), 'paraPr').map(style => [
    style.getAttribute('id'), elements(style, 'align')[0]?.getAttribute('horizontal'),
  ]));
  const body = elements(pkg.xml('Contents/section0.xml'), 'p');
  const xml = readZip(word).get('word/document.xml');
  const paragraphs = elements(parseXml(new TextDecoder().decode(xml)), 'p');
  const equivalents = new Map([
    ['LEFT', 'left'], ['JUSTIFY', 'both'], ['RIGHT', 'right'],
    ['CENTER', 'center'], ['DISTRIBUTE', 'distribute'],
  ]);
  const extra = { F0289: ['schedule', 'conditions'], F1184: ['request', 'extension', 'remarks'] };
  const texts = sample.body.map(block => block.text);
  for (const key of extra[id] ?? []) texts.push(sample.values[key]);
  const heights = new Map(elements(pkg.xml('Contents/header.xml'), 'charPr').map(style => [
    style.getAttribute('id'), Number(style.getAttribute('height')) / 100,
  ]));
  for (const text of texts) {
    const h = body.filter(p => p.textContent === text);
    const w = paragraphs.filter(p => p.textContent === text);
    assert.equal(h.length, 1, text);
    assert.equal(w.length, 1, text);
    const align = styles.get(h[0].getAttribute('paraPrIDRef'));
    assert.ok(equivalents.has(align), text);
    assert.equal(elements(w[0], 'jc')[0]?.getAttribute('w:val'), equivalents.get(align), text);
    assert.ok(align === 'LEFT' || align === 'JUSTIFY', id + ' ' + align);
    if (id === 'F0289') {
      const run = elements(h[0], 'run').find(r => r.textContent === text);
      assert.equal(heights.get(run?.getAttribute('charPrIDRef')), 14, text);
      assert.equal(Number(elements(w[0], 'sz')[0]?.getAttribute('w:val')) / 2, 14, text);
    }
  }
}

for (const id of Object.keys(manual)) {
  test('A8 ' + id, async t => {
    const input = await source(id);
    await t.test('source, notice, printed gaps and addresses', () => checkSource(id, input));
    await t.test('map validity and refusal of every manual value', () => checkMap(id, input));
    await t.test('empty HWPX and DOCX', () => checkOutput(input));
    await t.test('filled HWPX and DOCX', () => checkOutput(input, samples[id]));
  });
}

test('F0398 editorial hints match the exact original paragraphs and all five sample labels', async () => {
  const { original } = await source('F0398');
  const hints = JSON.parse(await readFile(new URL('F0398-hints.json', import.meta.url), 'utf8'));
  const places = paragraphs(original.content);
  const labels = [...places].filter(([, line]) => line.includes('(예시)')).map(([at]) => at);
  assert.equal(labels.length, 5);
  assert.deepEqual(hints.filter(item => item.find.includes('(예시)')).map(item => location(item.at)), labels);
  assert.equal(new Set(hints.map(item => location(item.at))).size, 9);
  for (const hint of hints) {
    const at = location(hint.at);
    assert.equal(places.get(at), hint.expect, at);
    assert.equal(hint.expect.split(hint.find).length, 2, at);
    assert.doesNotMatch(hint.find, /18:00|소인분|최종합격자 발표일/u);
  }
});

test('A8 F0398 accepts a short region name and protects the printed announcement title', async () => {
  const { hwpx, original, map } = await source('F0398');
  const values = { region: '해든군' };
  const { bytes, changes } = await fillForm({ hwpx, map, values });
  const { content: after } = await readHwpxContent(bytes);
  const printed = paragraphs(after);
  assert.equal(printed.get('1/1/3/0'), values.region);
  assert.ok(guardForm({ before: original.content, after, changes }).ok);

  const altered = structuredClone(map);
  const expect = paragraphs(original.content).get('p/0');
  altered.omit.push({ at: { paragraph: 0 }, expect, find: '채용 공고문' });
  assert.ok(validateMap(altered, original.content).length);
  await assert.rejects(fillForm({ hwpx, map: altered, values }), { code: 'map-mismatch' });
  await assert.rejects(fillForm({ hwpx, map, values: { overlap: '\u200b' } }), { code: 'model-invalid' });
});

for (const id of ['F0620', 'F0633']) {
  test('A8 fix2 ' + id + ' only exact notes disappear and no empty box is left', async () => {
    const { hwpx, original, map } = await source(id);
    const { bytes, changes } = await fillForm({ hwpx, map, ...samples[id] });
    const { content: after } = await readHwpxContent(bytes);
    const item = map.omit.at(-1);
    const altered = structuredClone(map);
    altered.omit.at(-1).expect += ' ';
    assert.ok(validateMap(altered, original.content).length);
    const incomplete = changes.filter(c => c.find !== item.find);
    assert.equal(guardForm({ before: original.content, after, changes: incomplete }).ok, false);
    const pkg = await openHwpx(bytes);
    const first = elements(pkg.xml('Contents/section0.xml'), 'tbl')[0];
    const rows = Array.from(first.childNodes).filter(n => n.localName === 'tr');
    const borders = new Map(elements(pkg.xml('Contents/header.xml'), 'borderFill')
      .map(b => [b.getAttribute('id'), b]));
    function edge(cell, side) {
      const style = borders.get(cell.getAttribute('borderFillIDRef'));
      return elements(style, side + 'Border')[0].getAttribute('type');
    }
    function blankRow(row) {
      assert.equal(row.textContent.trim(), '');
      for (const cell of elements(row, 'tc')) {
        for (const side of ['top', 'bottom', 'left', 'right']) assert.equal(edge(cell, side), 'NONE');
      }
      assert.ok(elements(row, 'p').every(p => p.getAttribute('pageBreak') !== '1'));
    }
    blankRow(rows.at(-1));
    if (id === 'F0620') {
      blankRow(rows[11]);
      const neighbor = elements(rows[10], 'tc')[1];
      assert.equal(edge(neighbor, 'bottom'), 'NONE');
      assert.equal(edge(neighbor, 'top'), 'SOLID');
    }

    const { pkg: initial, index } = await inspectMap(hwpx, map);
    const layout = { source: formLayout(initial, index), result: formLayout(pkg) };
    const check = () => guardForm({ before: original.content, after, changes, layout }).ok;
    assert.equal(check(), true);
    layout.result.paragraphs[0].style = '9999';
    assert.equal(check(), false);
    layout.result = formLayout(pkg);
    layout.result.borders[0] = '9999';
    assert.equal(check(), false);
    layout.result = formLayout(pkg);
    const style = [...layout.result.styles.values()].at(-1);
    style.setAttribute('condense', '77');
    assert.equal(check(), false);
  });
}

test('A8 F0398 removes the nine reviewed editorial hints and protects the applicant instructions', async () => {
  const { hwpx, original, map } = await source('F0398');
  const hints = JSON.parse(await readFile(new URL('F0398-hints.json', import.meta.url), 'utf8'));
  const result = await fillForm({ hwpx, map, ...samples.F0398 });
  const reading = await readHwpxContent(result.bytes);
  const docx = await hwpxToDocx(result.bytes);
  const word = await readDocxContent(docx.bytes);
  const before = paragraphs(original.content);
  for (const content of [reading.content, word.content]) {
    const after = paragraphs(content);
    for (const hint of hints) {
      const key = location(hint.at);
      assert.equal(after.get(key), before.get(key).replace(hint.find, ''), key);
    }
    assert.equal(after.get('p/2'), ' 공고 제       호');
    assert.match(after.get('p/17'), /수습기간 운영\(3개월\)/u);
    assert.match(after.get('p/55'), /18:00/u);
    assert.match(after.get('p/57'), /접수기간 마감일 18:00까지 제출 시 유효함/u);
    assert.match(after.get('p/58'), /등기우편 접수는 접수마감일 소인분까지 유효함/u);
    assert.match(after.get('p/74'), /18시\)까지 정상적으로 제출된 경우에만 인정합니다/u);
    assert.match(after.get('p/76'), /최종합격자 발표일로부터 3개월/u);
  }
  assert.deepEqual(map.omit.slice(2), hints);
  assert.equal(result.pages.ok, true, result.pages.reasons.join());
  assert.equal(map.fields.some(f => f.key === 'probationNote'), false);
  for (const i of [55, 57, 58, 74, 76]) {
    const altered = structuredClone(map);
    const expect = before.get('p/' + i);
    altered.omit.push({ at: { paragraph: i }, expect, find: expect });
    assert.ok(validateMap(altered, original.content).length);
  }
});

test('A8 F0398 only the exact reserved space can replace the manual number', async () => {
  const { hwpx, original, map } = await source('F0398');
  const result = await fillForm({ hwpx, map, values: { region: '해든군' } });
  const reading = await readHwpxContent(result.bytes);
  const printed = paragraphs(reading.content).get('p/2');
  assert.equal(printed, ' 공고 제       호');
  await assert.rejects(fillForm({ hwpx, map, values: { noticeNumber: '1' } }), { code: 'human-only' });
  for (const number of ['', ' ', '0000-00', '2027-01', '해든군']) {
    const after = structuredClone(reading.content);
    const changes = structuredClone(result.changes);
    const forged = s => s.replace('제       호', '제' + number + '호');
    after.find(p => p.text === printed).text = forged(printed);
    for (const edit of changes.filter(c => c.at.paragraph === 2)) {
      edit.before = forged(edit.before);
      edit.text = forged(edit.text);
    }
    assert.equal(guardForm({ before: original.content, after, changes }).ok, false, number);
  }
});

test('A8 F0398 short fields reject prose, hidden line breaks and excessive length in both checks', async () => {
  const { hwpx, original, map } = await source('F0398');
  const fill = values => fillForm({ hwpx, map, values });
  const good = await fill({ region: '가온시 해든구', workplace: '가온시 해든구 새길 12-3 (자료관 2층)' });
  const content = (await readHwpxContent(good.bytes)).content;
  assert.equal(paragraphs(content).get('1/1/3/0'), '가온시 해든구');
  for (const [key, value] of [
    ['region', '서울. 응시자격은 제한하지 않는다.'], ['region', '근무지는 가온시입니다.'], ['region', '해든군\n가온시'],
    ['region', '근무지를 적으시오.'], ['region', '가온시'.repeat(30)], ['workplace', '가온시. 근무지는 추후 알립니다.'],
    ['workplace', '공개하지 않는다.'], ['workplace', '해든군에 오세요.'], ['workplace', '가'.repeat(201)],
  ]) {
    await assert.rejects(fill({ [key]: value }), e => e.code === 'model-invalid' && e.detail?.field === key);
    const changes = structuredClone(good.changes);
    const edit = changes.find(c => c.key === key);
    const after = structuredClone(content);
    const newText = key === 'region' ? value : edit.before + value;
    const update = list => {
      for (const b of list) {
        if (b.kind === 'table') for (const c of b.cells) update(c.content);
        else if (b.text === edit.text) b.text = newText;
      }
    };
    update(after);
    edit.text = newText;
    assert.equal(guardForm({ before: original.content, after, changes }).ok, false, key);
  }
  const bad = structuredClone(map);
  bad.fields.find(f => f.key === 'region').short.maxLength = 100;
  assert.ok(validateMap(bad, original.content).length);
});
