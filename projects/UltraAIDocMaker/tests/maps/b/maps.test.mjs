import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { loadForm, loadMap, searchForms } from '../../../skills/ultra-ai-doc-maker/lib/forms/catalog.mjs';
import { validateMap } from '../../../skills/ultra-ai-doc-maker/lib/forms/map.mjs';
import { fillForm } from '../../../skills/ultra-ai-doc-maker/lib/forms/fill.mjs';
import { guardForm } from '../../../skills/ultra-ai-doc-maker/lib/forms/guard.mjs';
import { readHwpxContent } from '../../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs';
import { checkHwpx } from '../../../skills/ultra-ai-doc-maker/lib/hwpx/validate.mjs';
import { hwpxToDocx } from '../../../skills/ultra-ai-doc-maker/lib/docx/convert.mjs';
import { readDocxContent } from '../../../skills/ultra-ai-doc-maker/lib/docx/content.mjs';
import { compareContent } from '../../../skills/ultra-ai-doc-maker/lib/docx/parity.mjs';

/** @typedef {import('../../../skills/ultra-ai-doc-maker/lib/forms/map.mjs').FieldMap} FieldMap
 * @typedef {import('../../../skills/ultra-ai-doc-maker/lib/forms/map.mjs').Address} Address
 * @typedef {import('../../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs').Content} Content
 * @typedef {import('../../../skills/ultra-ai-doc-maker/lib/forms/map.mjs').Field} Field
 * @typedef {Awaited<ReturnType<typeof readHwpxContent>>} Reading
 * @typedef {{map: FieldMap, hwpx: Uint8Array, reading: Reading}} Source
 * @typedef {{sha256:string,fields:Record<string,[string,string|string[]]>,
 *   manual:Record<string,string>,omit:string[]}} Example
 * @typedef {{fields: Field[], omit: FieldMap['omit'], values: Record<string,string>}} PrintedSamples
 */

const data = new URL('../../../skills/ultra-ai-doc-maker/data/', import.meta.url);
const folder = await mkdtemp(join(tmpdir(), 'uadm-forms-b-'));
const env = { ...process.env, UADM_DATA_DIR: folder };
after(() => rm(folder, { recursive: true, force: true }));

/** @type {Record<string,Example>} */
const examples = JSON.parse(await readFile(new URL('examples.json', import.meta.url), 'utf8'));
/** @type {Record<string, PrintedSamples>} */
const printedSamples = JSON.parse(await readFile(new URL('printed-samples.json', import.meta.url), 'utf8'));
const notices = await readFile(new URL('files/notices/part-b.md', data), 'utf8');
const ids = ['F0425', 'F0547', 'F0731', 'F0744', 'F0745', 'F0887', 'F0890', 'F0899', 'F0900'];
assert.deepEqual(Object.keys(examples).sort(), ids);

/** @param {Address} at */
function location(at) {
  if (at.paragraph !== undefined) return 'p' + at.paragraph;
  const cell = [at.table, at.row, at.col].join('.');
  return at.p ? cell + '.' + at.p : cell;
}

/** Enumerate the original paragraph addresses even after a body has grown.
 * @param {Content} content @param {string} [bodyAddress] @param {number} [lineCount] */
function paragraphs(content, bodyAddress, lineCount = 1, reuse = false) {
  const out = new Map();
  let table = 0;
  function visit(list, cell) {
    let paragraph = 0;
    for (let i = 0; i < list.length; i++) {
      const block = list[i];
      if (block.kind === 'table') {
        const number = table++;
        for (const { r, c, content } of block.cells) {
          visit(content, { table: number, row: r, col: c });
        }
        continue;
      }
      const key = location(cell ? { ...cell, p: paragraph } : { paragraph });
      paragraph++;
      const count = key === bodyAddress ? lineCount : 1;
      const lines = list.slice(i, i + count);
      assert.equal(lines.length, count, key);
      assert.ok(lines.every(line => line.kind === 'p'), key);
      out.set(key, lines.map(line => line.text).join('\n'));
      if (reuse) paragraph += count - 1;
      i += count - 1;
    }
  }
  visit(content);
  return out;
}

/** @param {FieldMap} map @param {Example} example */
function inputs(map, example) {
  const values = {};
  const body = [];
  for (const field of map.fields) {
    if (field.kind === 'human') continue;
    const [address, value] = example.fields[field.key];
    assert.equal(location(field.at), address, field.key);
    if (field.kind === 'body') {
      assert.ok(Array.isArray(value));
      for (const [i, text] of value.entries()) body.push({ t: 'para', id: 'b' + i, text });
    } else {
      values[field.key] = value;
    }
  }
  return { values, body };
}

/** @param {string} id @param {Example} example @returns {Promise<Source>} */
async function original(id, example) {
  const { entry, bytes, hwpx, from } = await loadForm({ id, network: false, env });
  assert.equal(from, 'skill');
  assert.equal(entry.status, 'mapped');
  assert.equal(entry.licence.ship, true);
  assert.equal(entry.sha256, example.sha256);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), entry.sha256);
  assert.equal(bytes.length, entry.bytes);
  const notice = notices.split('\n').find(line => line.startsWith('| ' + id + ' |'));
  for (const value of [entry.institution, entry.name, entry.basis, entry.effective, entry.url]) {
    assert.ok(notice?.includes(value), value);
  }
  const map = JSON.parse(await readFile(new URL('maps/' + id + '.json', data), 'utf8'));
  const reading = await readHwpxContent(hwpx);
  assert.deepEqual(reading.unread, []);
  return { hwpx, map, reading };
}

/** @param {FieldMap} map @param {Content} content @param {Example} example */
function verifyMap(map, content, example) {
  assert.equal(map.sha256, example.sha256);
  assert.deepEqual(validateMap(map, content), []);
  const manual = {};
  const writable = {};
  const before = paragraphs(content);
  for (const field of map.fields) {
    const key = location(field.at);
    assert.equal(field.expect, before.get(key), key);
    assert.match(field.label, /[가-힣]/u);
    if (field.slots) verifyGaps(field);
    if (field.kind === 'human') {
      assert.equal(field.action, 'none');
      assert.equal(field.required, false);
      manual[field.key] = key;
    } else {
      writable[field.key] = key;
    }
  }
  assert.deepEqual(manual, example.manual);
  assert.deepEqual(writable, Object.fromEntries(Object.entries(example.fields).map(([k, [at]]) => [k, at])));
  assert.deepEqual(map.omit.map(item => location(item.at)), example.omit);
  assert.equal(map.fields.filter(f => f.kind === 'body').length, 1);
  const reviewed = printedSamples[map.form];
  if (reviewed) {
    for (const field of reviewed.fields) {
      const { short, multiLine, ...anchor } = map.fields.find(f => f.key === field.key);
      assert.deepEqual(anchor, field);
      if (field.kind === 'text') assert.notEqual(!!short, !!multiLine);
      assert.deepEqual(example.fields[field.key], [location(field.at), reviewed.values[field.key]]);
    }
    for (const hint of reviewed.omit) {
      assert.deepEqual(map.omit.find(item => location(item.at) === location(hint.at)), hint);
    }
  }
  for (const item of map.omit) {
    assert.equal(item.expect, before.get(location(item.at)));
    assert.ok(item.expect.includes(item.find));
    if (map.form === 'F0899' && [18, 22].includes(item.at.paragraph)) {
      assert.equal(item.find, item.expect);
      assert.match(item.expect.trim(), /^※ .*기재$/u);
    } else assert.doesNotMatch(item.expect.trim(), /^(?:※|■|￭)/u);
  }
}

/** A date may start with the year at a cell boundary.
 * @param {Field} field */
function verifyGaps(field) {
  let from = 0;
  for (const slot of field.slots) {
    const at = field.expect.indexOf(slot, from);
    assert.notEqual(at, -1, field.key);
    const left = field.expect.slice(0, at).match(/\s*$/u)[0];
    const right = field.expect.slice(at).match(/^\s*/u)[0];
    const startsDate = at === 0 && slot === '년' && /^년\s{2,}월\s{2,}일$/u.test(field.expect);
    assert.ok(startsDate || left.length + right.length >= 2, field.key);
    from = at + slot.length;
  }
}

/** @param {Source} source @param {{values: object, body?: object[]}} input */
async function checkOutput(source, input) {
  const { hwpx, map } = source;
  const filled = await fillForm({ hwpx, map, ...input });
  const reading = await readHwpxContent(filled.bytes);
  const guard = guardForm({ before: source.reading.content, after: reading.content, changes: filled.changes });
  assert.deepEqual(guard, { ok: true, violations: [] });
  const validation = await checkHwpx(filled.bytes);
  assert.equal(validation.ok, true, validation.issues.join('\n'));
  assert.deepEqual(reading.unread, []);
  return { ...filled, reading };
}

/** @param {Uint8Array} bytes @param {Reading} reading */
async function verifyDocx(bytes, reading) {
  const docx = await hwpxToDocx(bytes);
  const other = await readDocxContent(docx.bytes);
  const result = compareContent(reading, { ...other, lost: docx.lost });
  assert.deepEqual(result, { equal: true, differences: [] });
}

function compact(text) {
  return text.replace(/\s+/gu, '');
}

/** @param {Field} field @param {string|string[]} value @param {string} actual */
function verifyValue(field, value, actual) {
  if (field.kind === 'date' && field.slots && typeof value === 'string') {
    const [year, month, day] = value.split('. ');
    assert.equal(compact(actual), year + '년' + month + '월' + day.replace('.', '') + '일');
  } else if (Array.isArray(value)) {
    let from = 0;
    for (const part of value) {
      const start = actual.indexOf(part, from);
      assert.notEqual(start, -1, field.key);
      from = start + part.length;
    }
  } else {
    assert.ok(actual.includes(value), field.key);
  }
}

/** @param {Source} source @param {Example} example @param {Awaited<ReturnType<typeof checkOutput>>} filled */
function verifyFilled(source, example, filled) {
  const { map } = source;
  const body = map.fields.find(f => f.kind === 'body');
  const count = example.fields[body.key][1].length + Number(body.action === 'append');
  const before = paragraphs(source.reading.content);
  const reuse = map.form === 'F0745';
  const after = paragraphs(filled.reading.content, location(body.at), count, reuse);
  if (reuse) {
    // Continuing the minutes uses empty paragraphs already in the right cell.
    for (let i = 1; i < count; i++) {
      const key = location({ ...body.at, p: body.at.p + i });
      assert.equal(before.get(key), '');
      before.delete(key);
    }
  }
  assert.deepEqual([...after.keys()], [...before.keys()]);
  assert.deepEqual(filled.open, []);
  const changes = filled.changes.filter(change => change.action !== 'omit');
  assert.deepEqual(changes.map(change => change.key).sort(), Object.keys(example.fields).sort());
  assert.equal(filled.changes.length, changes.length + map.omit.length);
  for (const field of map.fields) {
    const addr = location(field.at);
    const text = after.get(addr);
    if (field.kind === 'human') {
      assert.equal(text, before.get(addr), field.key);
      assert.ok(!filled.changes.some(change => location(change.at) === addr));
    } else {
      verifyValue(field, example.fields[field.key][1], text);
    }
  }
  const touched = new Set(filled.changes.map(change => location(change.at)));
  for (const [addr, text] of before) {
    const instructions = map.form === 'F0731' && addr.startsWith('1.');
    if (map.form === 'F0899' && ['p18', 'p22'].includes(addr)) {
      assert.equal(after.get(addr), '');
    } else if (!touched.has(addr) || instructions || /^\s*(?:※|■|￭|【별지|\[별지)/u.test(text)) {
      assert.equal(after.get(addr), text, addr);
    }
  }
  return after;
}

/** F0731 quotes sample recipients in a separate, immutable instruction table.
 * @param {FieldMap} map @param {Map<string,string>} after */
function verifySamples(map, after) {
  for (const item of [...map.fields, ...map.omit]) {
    if (!item.find) continue;
    const text = after.get(location(item.at));
    assert.ok(!text.includes(item.find), item.find);
  }
  const samples = {
    F0425: /2026\.10\.2\.|(?<!\d)00-0000-0000|각호중해당사항을기재/u,
    F0731: /^위원회명$/mu,
    F0744: /^(?:위원회명|발신명의)$/mu,
    F0887: /보고부서‘과’단위|편집용지|글자크기|휴먼명조|HY헤드라인/u,
    F0899: /미만또는이상|제조또는구매|00전력사업|2079-0000|"예"당해품목|\(적용기준명시\)|\(기준명시\)/u,
    F0900: /08:00|2079-0000|가급적기사형태|함초롬/u,
  };
  const common = /○○|가나다라|마바사아|[0-9](?:pt|point)|0000\.0\.0\./iu;
  const remaining = [];
  for (const [key, text] of after) {
    const line = compact(text);
    assert.doesNotMatch(line, /행정효율과협업촉진에관한규정/u);
    if (map.form === 'F0731' && key.startsWith('1.')) continue;
    const match = common.exec(line) ?? samples[map.form]?.exec(line);
    if (match) remaining.push([key, match[0]]);
  }
  assert.deepEqual(remaining, []);
}

/** The test number 000-0000-0000 and the printed blanks share the same digits.
 * Use distinct text markers in a second pass to catch a swap in the wrong gap.
 * @param {Source} source @param {Example} example */
async function verifyRepeatedSamples(source, example) {
  const { map } = source;
  const input = inputs(map, example);
  const markers = new Map();
  for (const field of map.fields) {
    if (field.find !== '0000' && field.find !== '00') continue;
    const token = '가온' + String.fromCharCode(65 + markers.size);
    input.values[field.key] = token;
    markers.set(field.key, token);
  }
  const probe = await checkOutput(source, input);
  const body = map.fields.find(f => f.kind === 'body');
  const after = paragraphs(probe.reading.content, location(body.at), input.body.length);
  const cursor = new Map();
  for (const field of map.fields) {
    if (!markers.has(field.key)) continue;
    const addr = location(field.at);
    const offset = after.get(addr).indexOf(markers.get(field.key));
    assert.ok(offset > (cursor.get(addr) ?? -1), field.key);
    cursor.set(addr, offset);
  }
  if (map.form === 'F0425') {
    assert.equal(compact(after.get('0.1.1.1')), '전화가온A-가온B-가온C/팩스가온D-가온E-가온F');
  }
  if (map.form === 'F0899') {
    for (const [addr, prefix] of [['p101', 'contract'], ['p103', 'deposit'], ['p105', 'spec']]) {
      const division = markers.get(prefix + 'Division');
      const team = markers.get(prefix + 'Team');
      assert.ok(compact(after.get(addr)).includes(division + '전력사업지원부' + team + '전력사업'), addr);
    }
  }
  return after;
}

for (const id of ids) {
  const example = examples[id];
  let opening;
  let filling;

  function getSource() {
    opening ??= original(id, example);
    return opening;
  }

  async function getFilled() {
    const source = await getSource();
    filling ??= checkOutput(source, inputs(source.map, example));
    return filling;
  }

  test('A8 ' + id + ' source, catalogue, notice and field addresses', async () => {
    const source = await getSource();
    assert.equal(source.map.form, id);
    verifyMap(source.map, source.reading.content, example);
  });

  test('A8 ' + id + ' empty HWPX is unchanged and guarded', async () => {
    const source = await getSource();
    const empty = await checkOutput(source, { values: {}, body: [] });
    assert.deepEqual(empty.bytes, source.hwpx);
    assert.deepEqual(empty.changes, []);
    const required = source.map.fields.filter(f => f.required).map(f => f.key);
    assert.deepEqual(empty.open.sort(), required.sort());
  });

  test('A8 ' + id + ' empty DOCX matches the source HWPX', async () => {
    const source = await getSource();
    await verifyDocx(source.hwpx, source.reading);
  });

  test('A8 ' + id + ' filled HWPX, values and protected places', async () => {
    const source = await getSource();
    const filled = await getFilled();
    verifyFilled(source, example, filled);
  });

  test('A8 ' + id + ' no samples, font hints or obsolete rule names', async () => {
    const source = await getSource();
    const filled = await getFilled();
    const printed = verifyFilled(source, example, filled);
    const repeated = source.map.fields.some(field => field.find === '0000');
    const after = repeated ? await verifyRepeatedSamples(source, example) : printed;
    verifySamples(source.map, after);
  });

  const reviewed = printedSamples[id];
  if (reviewed) {
    test('A8 ' + id + ' only the reviewed spans change in the printed prompts', async () => {
      const source = await getSource();
      const after = verifyFilled(source, example, await getFilled());
      for (const item of [...reviewed.fields, ...reviewed.omit]) {
        const key = location(item.at);
        const value = 'key' in item ? reviewed.values[item.key] : '';
        let expected = item.expect.replace(item.find, value);
        // These two lines also contain another independent edit.
        if (id === 'F0887' && key === 'p17') expected = expected.replace('(휴먼명조 15 point)', '');
        if (id === 'F0900' && key === '1.0.3') {
          const date = example.fields.distributionDate[1];
          assert.ok(typeof date === 'string');
          expected = expected.replace('0000. 0. 0.(월)', date);
        }
        assert.equal(after.get(key), expected, key);
      }
    });
  }

  test('A8 ' + id + ' filled DOCX matches the filled HWPX', async () => {
    const result = await getFilled();
    await verifyDocx(result.bytes, result.reading);
  });

  test('A8 ' + id + ' load the distributed map and refuse manual entries', async () => {
    const source = await getSource();
    const map = await loadMap(id, env);
    assert.deepEqual(map, source.map);
    for (const key of Object.keys(example.manual)) {
      const values = { [key]: '가온' };
      await assert.rejects(fillForm({ hwpx: source.hwpx, map, values }), { code: 'human-only' });
    }
  });
}

// A text map cannot keep the award text inside the separate picture frame.
test('F0487 remains searchable without a distributed map or file', async () => {
  const entries = await searchForms({ text: 'F0487', institution: '소방청' });
  assert.equal(entries.length, 1);
  assert.equal(entries[0].id, 'F0487');
  assert.equal(entries[0].status, 'listed');
  assert.equal(entries[0].file, undefined);
  assert.equal(await loadMap('F0487', env), null);
  assert.doesNotMatch(notices, /F0487/u);
  for (const path of ['maps/F0487.json', 'files/F0487.hwpx']) {
    await assert.rejects(readFile(new URL(path, data)), { code: 'ENOENT' });
  }
});

test('A8 F0425 reject impossible dates in both date fields and accept leap day', async () => {
  const source = await original('F0425', examples.F0425);
  const { hwpx, map } = source;
  for (const values of [
    { pressDate: '2027. 13. 45.' },
    { pressDate: '2027. 13. 45.(금)' },
    { pressDate: '2027. 2. 29.' },
    { embargo: '2027. 13. 45.(금) 14시' },
  ]) {
    await assert.rejects(fillForm({ hwpx, map, values }), { code: 'model-invalid' });
  }
  const filled = await checkOutput(source, { values: { pressDate: '2028. 2. 29.' } });
  assert.ok(paragraphs(filled.reading.content).get('0.0.3.1').includes('2028. 2. 29.'));
});

test('A8 F0547 mark the next unused row in the attendance list', async () => {
  const source = await original('F0547', examples.F0547);
  const filled = await checkOutput(source, { values: { member1: '한가온' } });
  const cells = paragraphs(filled.reading.content);
  assert.equal(cells.get('0.1.0'), '한가온');
  assert.equal(cells.get('0.2.0'), '이하 빈칸');
  assert.equal(cells.get('0.2.1'), '');
  assert.equal(cells.get('0.3.0'), '');
});

test('A8 F0745 keep separate lists aligned with the left-hand labels', async () => {
  const source = await original('F0745', examples.F0745);
  const values = { present1: '한가온', absent1: '오해솔', agenda1: '투표소 지정안' };
  const filled = await checkOutput(source, { values });
  const cells = paragraphs(filled.reading.content);
  for (const [row, label, key] of [[4, '3. 참석위원', 'present1'], [7, '4. 결석위원', 'absent1'], [13, '6. 부의안건', 'agenda1']]) {
    assert.equal(cells.get('0.3.0.' + row), label);
    assert.equal(cells.get('0.3.1.' + row), values[key]);
    assert.equal(cells.get('0.3.1.' + (row + 1)), '이하 빈칸');
  }
  assert.equal(cells.get('0.3.1.10'), '');
});

test('A8 F0890 append the task and ordered steps, preserving separators and month headings', async () => {
  const source = await original('F0890', examples.F0890);
  const { values } = inputs(source.map, examples.F0890);
  const result = await checkOutput(source, { values });
  const cells = paragraphs(result.reading.content);
  assert.equal(cells.get('0.3.0.3'), '  □ 단위업무 : 시설 안전점검');
  const steps = source.map.fields.filter(field => field.group === 'steps');
  assert.deepEqual(steps.map(field => field.index), [0, 1, 2, 3]);
  for (const [i, addr] of ['1.0.0', '1.0.2', '1.2.0', '1.2.2'].entries()) {
    assert.equal(steps[i].key, 'step' + (i + 1));
    assert.equal(cells.get(addr), (i + 1) + '. ' + values[steps[i].key]);
  }
  for (const col of [0, 1, 2, 3]) assert.equal(cells.get('1.1.' + col), '');
  for (const addr of ['1.0.1', '1.0.3', '1.2.1']) assert.equal(cells.get(addr), '⇨');
  for (let i = 0; i < 12; i++) {
    const row = 2 * Math.floor(i / 3);
    const col = i % 3;
    assert.equal(cells.get('2.' + row + '.' + col), (i + 1) + '월');
    assert.equal(cells.get('2.' + (row + 1) + '.' + col), values['month' + (i + 1)]);
  }
});

test('A8 F0731 insert recipients, postal address and contacts inside the intended gaps', async () => {
  const source = await original('F0731', examples.F0731);
  const { values } = inputs(source.map, examples.F0731);
  const result = await checkOutput(source, { values });
  const lines = paragraphs(result.reading.content);
  assert.equal(lines.get('p20'), '발   신   명   의 [인]');
  assert.equal(compact(lines.get('p3')), '수신자해든군수(행정과장)');
  assert.equal(compact(lines.get('p26')), '우12345주소가온시해든길7/홈페이지주소https://gaon.example.invalid');
  assert.equal(compact(lines.get('p27')), '전화(000)0000-0000전송(000)0000-0000/공무원의공식전자우편주소office@example.invalid/공개구분공개');
  assert.equal(lines.get('p28'), '');
  assert.ok(!source.map.fields.some(field => field.key === 'details' || field.at.paragraph === 28));
});

for (const [id, keys] of Object.entries({ F0890: ['task', 'step1', 'step2'], F0731: ['site', 'disclosure'] })) {
  test('A8 ' + id + ' append only at exact open line ends with original spacing', async () => {
    const source = await original(id, examples[id]);
    const before = paragraphs(source.reading.content);
    const values = Object.fromEntries(keys.map(key => [key, examples[id].fields[key][1]]));
    const result = await checkOutput(source, { values });
    const after = paragraphs(result.reading.content);
    assert.deepEqual(result.changes.map(change => change.key).sort(), [...keys].sort());
    for (const key of keys) {
      const field = source.map.fields.find(item => item.key === key);
      assert.equal(field.kind, 'text');
      assert.equal(field.action, 'append');
      assert.ok(!('slots' in field || 'find' in field));
      const addr = location(field.at);
      const originalLine = before.get(addr);
      const separator = key === 'disclosure' ? ' ' : '';
      assert.equal(after.get(addr), originalLine + separator + values[key], key);
      const altered = structuredClone(source.map);
      altered.fields.find(item => item.key === key).expect += ' ';
      assert.ok(validateMap(altered, source.reading.content).some(issue => issue.code === 'map-mismatch'), key);
    }
  });
}

test('F0899 p68 accepts only one printed alternative in each pair', async () => {
  const { map, hwpx, reading } = await original('F0899', examples.F0899);
  const printed = paragraphs(reading.content).get('p68');
  for (const priceBand of ['미만', '이상']) {
    for (const supplyType of ['제조', '구매']) {
      const { bytes, changes } = await fillForm({ map, hwpx, values: { priceBand, supplyType } });
      const { content } = await readHwpxContent(bytes);
      const expected = printed.replace('(미만 또는 이상)', priceBand).replace('(제조 또는 구매)', supplyType);
      assert.equal(paragraphs(content).get('p68'), expected);
      assert.ok(guardForm({ before: reading.content, after: content, changes }).ok);
      const forged = expected.replace(priceBand, '이하');
      content.find(b => b.text === expected).text = forged;
      changes.find(c => c.key === 'priceBand').text = forged;
      assert.equal(guardForm({ before: reading.content, after: content, changes }).ok, false);
    }
  }
  for (const values of [{ priceBand: '이하' }, { priceBand: '미만 ' }, { supplyType: '제조 또는 구매' }, { supplyType: '임대' }]) {
    await assert.rejects(fillForm({ map, hwpx, values }), { code: 'model-invalid' });
  }
  const empty = await fillForm({ map, hwpx });
  assert.ok(['priceBand', 'supplyType'].every(key => empty.open.includes(key)));
});
