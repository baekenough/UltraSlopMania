import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { validateModel } from '../../../skills/ultra-ai-doc-maker/lib/core/model.mjs';
import { parseModel } from '../../../skills/ultra-ai-doc-maker/lib/core/parse.mjs';
import { loadForm, loadMap, searchForms } from '../../../skills/ultra-ai-doc-maker/lib/forms/catalog.mjs';
import { addressKey, placesOf, validateMap } from '../../../skills/ultra-ai-doc-maker/lib/forms/map.mjs';
import { fillForm } from '../../../skills/ultra-ai-doc-maker/lib/forms/fill.mjs';
import { guardForm } from '../../../skills/ultra-ai-doc-maker/lib/forms/guard.mjs';
import { readHwpxContent } from '../../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs';
import { checkHwpx } from '../../../skills/ultra-ai-doc-maker/lib/hwpx/validate.mjs';
import { hwpxToDocx } from '../../../skills/ultra-ai-doc-maker/lib/docx/convert.mjs';
import { readDocxContent } from '../../../skills/ultra-ai-doc-maker/lib/docx/content.mjs';
import { compareContent } from '../../../skills/ultra-ai-doc-maker/lib/docx/parity.mjs';
import { bodies, values } from './samples.mjs';

/** @typedef {import('../../../skills/ultra-ai-doc-maker/lib/forms/map.mjs').FieldMap} FieldMap */
/** @typedef {import('../../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs').Content} Content */
/** @typedef {Awaited<ReturnType<typeof fillForm>>} Filled */

const notices = new URL('../../../skills/ultra-ai-doc-maker/data/files/notices/part-c.md', import.meta.url);

// These lines check ambiguous choices of anchors, including labels repeated in the same paragraph.
const expectedText = {
  F0088: ['차량정수배정요청', '수신자해든군수(재무과장)', '가온시장직인', '전화번호(000-0000-0000)'],
  F0181: [
    '순창군해솔읍면공고제호',
    '1.모집기간:2027년3월2일~2027년3월9일',
    '순창군해솔읍면주민자치위원모집공고',
    '해솔읍면사무소(☎000-0000-0000담당직원:한별빛)',
    '※기타궁금하신사항은해솔읍면사무소(☎000-0000-0000)로문의하시기바랍니다.',
  ],
  F0695: ['회의개최기관(부서)가온시기록과', '작성자한별빛'],
  F0710: ['1.2027년3월2일현재', '인계·인수서내용은사실과같이작성하였음.'],
  F0761: [
    '공동기록보존을위한업무제휴(협약)서',
    '경기도와가온시는상호간의신뢰를바탕으로기록관리협력증진을위하여',
    '지역기록물의공동보존을목적으로한다.',
    '①“자료”는두기관이보존할기록물을말한다.',
    '②“분류”는자료를주제별로나누는작업을말한다.',
    '1.보존기준마련2.보존장비지원',
    '1.기록물분류2.보존환경관리',
    '1.자료점검2.기록물목록작성',
    '유효기간은3년으로한다.',
    '협약)서2부를작성하여서명하고각1부씩보관한다.',
    '2027년3월2일',
    '도지사도해솔시장류가람',
  ],
  F0764: [
    '제7회조례규칙심의회개최결과보고',
    '2027년3월2일제7회조례규칙심의회',
    '재적위원22명,출석위원20명,불참위원2명(대리출석1명)',
    '불참(기록과장)',
    '(제7회,2027년3월2일2시간)',
  ],
  F0785: ['선물수령여부:■예□아니오', '선물신고여부:□예■아니오', '공무국외출장계획서1부', '개인정보:주민등록번호,여권번호'],
  F0805: [
    '2027.3.행정국(기록과)',
    '2027년제7차정보공개심의회회의록',
    '기록과장:강숲길☎000-0000-0000-보존팀장:홍해든☎000-0000-0000담당:주나래☎000-0000-0000',
    '｢2027년제7차정보공개심의회｣회의',
    '◆일시:2027.3.2.(화)09:15∼10:35',
    '◆장소:가온시회의실◆참석',
    '◆안건:4건',
    '◆심의결과(안건순배열)-인용,부분인용,기각,인용',
    '제목:열람실이용통계위원별발언내용(회의록)<도해솔위원>',
    '<류가람위원>○자료명과수량을공개합시다.',
  ],
};

// Addresses are fixed by the blank forms. Keys alone would miss a displaced signature.
const manual = {
  F0088: ['1/0/1', '0/7/0', '0/7/5', '0/7/13',
    ...[2, 4, 7, 9, 13, 16, 19].map(col => '0/8/' + col), '0/9/2', '0/9/13'],
  F0181: ['0/0/0', 'p2', 'p3'],
  F0695: [],
  F0710: ['p20', 'p23', 'p26'],
  F0761: ['3/0/0', '3/0/2'],
  F0764: Array.from({ length: 11 }, (_, i) => '3/' + (i + 1) + '/0'),
  F0785: [],
  F0805: ['p41', 'p50'],
};

/** @param {import('../../../skills/ultra-ai-doc-maker/lib/forms/map.mjs').Address} at */
function address(at) {
  if (at.paragraph !== undefined) return 'p' + at.paragraph;
  const cell = [at.table, at.row, at.col].join('/');
  return at.p ? cell + '/' + at.p : cell;
}

/** @param {Content} content @returns {string[]} */
function paragraphs(content) {
  return content.flatMap(block => block.kind === 'p'
    ? [block.text]
    : block.cells.flatMap(cell => paragraphs(cell.content)));
}

/** @param {Content} before @param {Filled} result */
async function verifyPackage(before, result) {
  const { ok, issues } = await checkHwpx(result.bytes);
  assert.equal(ok, true, issues.join('\n'));
  const { content: after, unread } = await readHwpxContent(result.bytes);
  assert.deepEqual(unread, []);
  const guard = guardForm({ before, after, changes: result.changes });
  assert.deepEqual(guard, { ok: true, violations: [] });
  const protectedLines = content => paragraphs(content).filter(text => /^\s*(?:■.*별지|※)/u.test(text));
  const expected = protectedLines(before);
  // Only the district and the phone in the published F0181 inquiry note are writable.
  if (result.changes.some(change => change.key === 'inquiryTown')) {
    const i = expected.findIndex(line => line.includes('○○읍면사무소(☎'));
    assert.notEqual(i, -1);
    expected[i] = expected[i].replace('○○', '해솔').replace(')로', '000-0000-0000)로');
  }
  assert.deepEqual(protectedLines(after), expected);
  assert.doesNotMatch(paragraphs(after).join('').replace(/\s/gu, ''), /행정효율과협업촉진에관한규정/u);
  return after;
}

/** @param {Uint8Array} hwpx */
async function verifyDocx(hwpx) {
  const original = await readHwpxContent(hwpx);
  const { bytes, lost } = await hwpxToDocx(hwpx);
  const docx = await readDocxContent(bytes);
  assert.deepEqual(compareContent(original, { ...docx, lost }), { equal: true, differences: [] });
}

/** @param {string} id @param {FieldMap} map @param {Filled} filled */
function verifyInputs(id, map, filled) {
  const edits = new Map(filled.changes.map(change => [change.key, change]));
  const writable = map.fields.filter(field => field.kind !== 'human');
  const expected = writable.filter(field => field.kind !== 'body').map(field => field.key);
  assert.deepEqual(Object.keys(values[id]).sort(), expected.sort());
  assert.equal(writable.filter(field => field.kind === 'body').length, bodies[id] ? 1 : 0);
  assert.deepEqual(filled.open, []);
  assert.equal(filled.changes.length, writable.length + map.omit.length);
  for (const field of writable) {
    const change = edits.get(field.key);
    assert.ok(change, field.key);
    assert.deepEqual(change.at, field.at);
    if (field.kind === 'body') {
      assert.deepEqual(change.text, bodies[id].map(block => (block.t === 'item' ? '□ ' : '') + block.text));
    } else if (field.kind === 'choice') {
      const boxes = values[id][field.key] === '예' ? '■ 예  □ 아니오' : '□ 예  ■ 아니오';
      assert.ok(change.text.endsWith(boxes), field.key);
    } else if (field.slots) {
      const value = values[id][field.key];
      const parts = field.kind === 'date' ? value.match(/\d+/g) : [value].flat();
      const printed = change.text.replace(/\s/gu, '');
      let offset = 0;
      for (const [i, part] of parts.entries()) {
        const match = (part + field.slots[i]).replace(/\s/gu, '');
        const start = printed.indexOf(match, offset);
        assert.ok(start >= 0, field.key + ' ' + match);
        offset = start + match.length;
      }
    } else {
      assert.ok(change.text.includes(values[id][field.key]), field.key);
    }
  }
}

/** @param {string} id @param {FieldMap} map @param {Content} content */
function verifySamples(id, map, content) {
  const lines = paragraphs(content).map(line => line.replace(/000\s*-\s*0000\s*-\s*0000/gu, ''));
  for (const { find } of [...map.fields.filter(field => field.action === 'swap'), ...map.omit]) {
    const matches = lines.filter(line => find === '：' ? line === find : line.includes(find));
    assert.deepEqual(matches, [], id + ' ' + find);
  }
  // Unmapped samples must also be caught. A single circle starting an item is printed punctuation.
  const patterns = [
    /^：$|\(기관명\)$/u,
    /[○〇◯]{2,}|\d{1,2}(?:point|pt|포인트)\)/iu,
    /행정기관명|발신명의|00:00|0000\.0\.0\./u,
    /…{2,}|○년|〇부|〇장|oo명/u,
    /00년|제00차|000(?:과장|팀장|☎|위원)|부분인용,기각,인용,기각,기각,부분인용/u,
  ];
  const remaining = lines.map(line => line.replace(/\s/gu, ''))
    .filter(line => patterns.some(pattern => pattern.test(line)));
  assert.deepEqual(remaining, []);
}

/** @param {string} id @param {FieldMap} map @param {Uint8Array} hwpx */
async function verifyManual(id, map, hwpx) {
  const fields = map.fields.filter(field => field.kind === 'human');
  assert.deepEqual(fields.map(field => address(field.at)), manual[id]);
  for (const field of fields) {
    assert.equal(field.action, 'none');
    assert.equal(field.required, false);
    await assert.rejects(fillForm({ hwpx, map, values: { [field.key]: '도해솔' } }), { code: 'human-only' });
  }
}

const partialLists = {
  F0764: {
    input: { role1: '위원장', name1: '도해솔', status1: '출석', category1: '조례', title1: '가온시 기록 조례안' },
    markers: ['role2', 'category2'],
  },
};

for (const id of Object.keys(manual)) {
  describe('A8 ' + id, () => {
    let directory;
    let source;
    let original;
    /** @type {FieldMap} */
    let map;
    /** @type {Filled} */
    let empty;
    /** @type {Filled} */
    let filled;

    before(async () => {
      directory = await mkdtemp(join(tmpdir(), 'uadm-c-'));
      const env = { UADM_DATA_DIR: directory };
      source = await loadForm({ id, network: false, env });
      original = await readHwpxContent(source.hwpx);
      map = await loadMap(id, env);
      empty = await fillForm({ hwpx: source.hwpx, map, values: {}, body: [] });
      filled = await fillForm({ hwpx: source.hwpx, map, values: values[id], body: bodies[id] ?? [] });
    });

    after(async () => {
      if (directory) await rm(directory, { recursive: true, force: true });
    });

    it('loads the published bytes and validates the catalogue, notice and map', async () => {
      const { entry, bytes, from } = source;
      assert.equal(from, 'skill');
      assert.equal(entry.status, 'mapped');
      assert.equal(entry.licence.ship, true);
      assert.equal(bytes.byteLength, entry.bytes);
      assert.equal(createHash('sha256').update(bytes).digest('hex'), entry.sha256);
      assert.equal(map.sha256, entry.sha256);
      assert.equal(map.form, id);
      assert.deepEqual(validateMap(map, original.content), []);
      const notice = (await readFile(notices, 'utf8')).split('\n').find(line => line.startsWith('| ' + id + ' |'));
      for (const detail of [entry.institution, entry.basis, entry.effective, entry.url]) {
        assert.ok(notice?.includes(detail), detail);
      }
    });

    it('matches each field and omission to the exact text returned by the reader', () => {
      const places = placesOf(original.content);
      for (const item of [...map.fields, ...map.omit]) {
        const key = addressKey(item.at);
        assert.equal(item.expect, places.get(key)?.text, key);
      }
    });

    it('preserves every byte with no answers and lists required questions', async () => {
      assert.deepEqual(empty.changes, []);
      assert.deepEqual(empty.bytes, source.hwpx);
      assert.deepEqual(empty.open, map.fields.filter(field => field.required).map(field => field.key));
      await verifyPackage(original.content, empty);
    });

    it('accepts every non-manual answer through the form model', () => {
      const form = { id, values: values[id] };
      const doc = { t: 'doc', type: 'form', title: '입력 시험', institution: '가온시', form };
      const lines = [doc, ...(bodies[id] ?? []), { t: 'end' }];
      const { model, refused } = parseModel(lines.map(line => JSON.stringify(line)).join('\n'));
      assert.deepEqual(refused, []);
      assert.deepEqual(validateModel(model), []);
      assert.deepEqual(model.form, form);
      assert.deepEqual(model.body, bodies[id] ?? []);
    });

    it('inserts every answer and restores the printed paragraphs and tables', async () => {
      verifyInputs(id, map, filled);
      const content = await verifyPackage(original.content, filled);
      const text = paragraphs(content).join('').replace(/\s/gu, '');
      for (const part of expectedText[id]) assert.ok(text.includes(part), part);
    });

    it('leaves no sample or formatting hint in the filled form', async () => {
      const { content } = await readHwpxContent(filled.bytes);
      verifySamples(id, map, content);
    });

    it('leaves manual places untouched and rejects supplied values', async () => {
      await verifyManual(id, map, source.hwpx);
      const keys = map.fields.filter(field => field.kind === 'human').map(field => field.key);
      assert.ok(filled.changes.every(change => !keys.includes(change.key)));
      const edits = filled.changes.filter(change => manual[id].includes(address(change.at)));
      if (id === 'F0181') {
        assert.deepEqual(edits.map(edit => edit.key), ['headerTown']);
        assert.equal(edits[0].text, '순창군 해솔읍면 공고 제    호');
      } else {
        assert.deepEqual(edits, []);
      }
    });

    it('matches the empty DOCX including properties and unread objects', () => verifyDocx(empty.bytes));
    it('matches the filled DOCX including properties and unread objects', () => verifyDocx(filled.bytes));

    it('keeps the blank and fully answered examples inside the page boundaries', () => {
      for (const result of [empty, filled]) {
        assert.equal(result.pages.ok, true, result.pages.reasons.join('\n'));
      }
    });

    if (id === 'F0088') {
      it('keeps a five-character sender separate from the seal', async () => {
        const input = { ...values[id], org: '가온시 해솔구', sender: '해솔구청장', address: '가온시 해솔구 솔길 7' };
        const result = await fillForm({ hwpx: source.hwpx, map, values: input });
        const places = placesOf(await verifyPackage(original.content, result));
        assert.equal(places.get('0/body/t/1/0/0/0').text, input.sender);
        assert.equal(result.pages.ok, false);
        assert.ok(result.pages.overflow.some(hit => hit.field === 'sender' && hit.cell && hit.px > 0));
        assert.ok(result.pages.reasons.some(reason => reason.includes('sender') && reason.includes('겹칩니다')));
        assert.equal(places.get('0/body/t/1/0/1/0').text, '직인');
        const same = { org: input.sender, sender: input.sender };
        const repeated = await fillForm({ hwpx: source.hwpx, map, values: same });
        assert.deepEqual(repeated.pages.overflow.map(item => item.field), ['sender']);
        await verifyDocx(result.bytes);
      });
    }

    if (partialLists[id]) {
      it('marks the next available list cell once per partial list', async () => {
        const { input, markers } = partialLists[id];
        const result = await fillForm({ hwpx: source.hwpx, map, values: input });
        const marked = result.changes.filter(change => change.text === '이하 빈칸');
        assert.deepEqual(marked.map(change => change.key), markers);
        await verifyPackage(original.content, result);
      });
    }
  });
}

it('F0646 stays listed because its last cell does not continue onto another page', async () => {
  const [entry] = await searchForms({ text: 'F0646' });
  assert.equal(entry.status, 'listed');
  assert.equal(entry.file, undefined);
  assert.doesNotMatch(await readFile(notices, 'utf8'), /F0646/u);
  for (const name of ['files/F0646.hwp', 'maps/F0646.json']) {
    await assert.rejects(readFile(new URL('../../' + name, notices)), { code: 'ENOENT' });
  }
});
