import test from 'node:test';
import assert from 'node:assert/strict';
import { readZip, writeZip } from '../../skills/ultra-ai-doc-maker/lib/adapters/zip.mjs';
import { readHwpxContent } from '../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs';
import { digest } from '../../skills/ultra-ai-doc-maker/lib/forms/fetch.mjs';
import { analyseForm } from '../../skills/ultra-ai-doc-maker/lib/forms/analyse.mjs';
import { fillForm } from '../../skills/ultra-ai-doc-maker/lib/forms/fill.mjs';
import { guardForm } from '../../skills/ultra-ai-doc-maker/lib/forms/guard.mjs';
import { addressKey, inspectMap, placesOf, validateMap, loadMap } from '../../skills/ultra-ai-doc-maker/lib/forms/map.mjs';
import { cell, distributed, field, mapFor, source, synthetic, xmlParagraph as p } from './helpers.mjs';

const paragraph = (text, where = 'body') => ({ kind: 'p', where, text });
const at = { paragraph: 0 };
const src = { id: 'F0001', sha256: 'a'.repeat(64) };

async function filled(form, fields, values, omit = []) {
  const result = await fillForm({ hwpx: form.hwpx, map: mapFor(form, fields, omit), values });
  return (await readHwpxContent(result.bytes)).content;
}

async function reviewedFill(form, values) {
  const map = await loadMap(form.id);
  const result = await fillForm({ hwpx: form.hwpx, map, values });
  return (await readHwpxContent(result.bytes)).content;
}

test('fix1.1 generated numbering, composed text and a nested text box use the reader positions', async () => {
  const original = await synthetic(p('목록').replace('paraPrIDRef="7"', 'paraPrIDRef="9"') +
    '<hp:p><hp:run><hp:ctrl><hp:compose composeText="⑩"/></hp:ctrl><hp:t> 안내</hp:t>' +
    '<hp:rect><hp:drawText><hp:subList>' + p('주소:') + '</hp:subList></hp:drawText></hp:rect>' +
    '<hp:t>뒤</hp:t></hp:run></hp:p>' + p('성명:'));
  const zip = readZip(original.hwpx);
  zip.set('Contents/header.xml', new TextEncoder().encode(
    '<head><paraPr id="9"><heading type="NUMBER" idRef="1" level="0"/></paraPr>' +
    '<numbering id="1"><paraHead level="1" numFormat="DIGIT">^1.</paraHead></numbering></head>'));
  const hwpx = writeZip(zip, { stored: ['mimetype'] });
  const form = { hwpx, sha256: digest(hwpx), id: 'F0887' };
  const before = (await readHwpxContent(hwpx)).content;
  assert.deepEqual(before.map(p => p.text), ['1. 목록', '⑩ 안내', '주소:', '뒤', '성명:']);
  const after = await filled(form, [
    field('box', { paragraph: 2 }, '주소:', { action: 'append' }),
    field('last', { paragraph: 4 }, '성명:', { action: 'append' }),
  ], { box: '가온시', last: '해든군' });
  assert.deepEqual(after.map(p => p.text), ['1. 목록', '⑩ 안내', '주소: 가온시', '뒤', '성명: 해든군']);
});

const unsafe = [
  ['책임기술자 등록(변경) 신청서', 'put', '등록', '미등록'],
  ['입찰자는 전자입찰로 제출합니다.', 'put', '전자입찰', '비전자입찰'],
  ['전문분야', 'put', '문', '가문'],
  ['책임기술자 등록(변경) 신청서', 'append', '신청서', '신청서 취소'],
  ['1. 등록한 경우 [ ]등록란에, 재등록한 경우 [ ]재등록란에 표시한다.', 'check', '[ ]', '[√]'],
];

for (const [before, action, target, replacement] of unsafe) {
  test('fix1.2 map and independent guard refuse unsafe ' + action + ' on ' + target, () => {
    const content = [paragraph(before)];
    const extra = action === 'put' ? { slots: [target] } : action === 'check'
      ? { kind: 'choice', options: ['등록란에, 재등록한 경우', '재등록란에 표시한다.'] } : {};
    const f = field('a', at, before, { action, ...extra });
    const text = before.replace(target, replacement);
    const check = guardForm({ before: content, after: [paragraph(text)], changes: [{ key: 'a', at, action, before, text }] });
    assert.deepEqual([validateMap(mapFor(src, [f]), content).length > 0, check.ok], [true, false]);
  });
}

test('fix1.3 printed placeholders on own forms stay human, real values are rejected', async () => {
  const blank = await synthetic(p('문서번호') + p('위원 성명: (서명 또는 인)') + p('협조자 (직위/직급) 서명'));
  const { map } = analyseForm(blank.content, blank);
  assert.equal(map.fields.filter(f => f.kind === 'human').length, 3);
  await inspectMap(blank.hwpx, map);
  for (const text of ['위원 성명: 이가온 (서명 또는 인)', '문서번호: 총무과-123', '서명 이가온']) {
    const signed = await synthetic(p(text));
    await assert.rejects(inspectMap(signed.hwpx, analyseForm(signed.content, signed).map), { code: 'human-only' });
  }
});

test('fix1.4 infer row labels and column heads over blank rows, ignore spacer strips', () => {
  const c = (r, col, text, cs = 1) => ({ r, c: col, rs: 1, cs, content: [paragraph(text)] });
  const content = [{ kind: 'table', where: 'body', rows: 5, cols: 2, cells: [
    c(0, 0, '검사 항목'), c(0, 1, '검사 방법'), c(1, 0, ''), c(1, 1, ''),
    c(2, 0, ''), c(2, 1, ''), c(3, 0, '보관 부서'), c(3, 1, ''), c(4, 0, '', 2),
  ] }];
  const { map, unclear } = analyseForm(content, src);
  assert.deepEqual(map.fields.map(f => f.label.replace(/\s/g, '')), ['검사항목', '검사방법', '검사항목', '검사방법', '보관부서']);
  assert.equal(unclear.length, 0);
});

test('fix1.5 unreviewed samples and English words cannot be swapped', async () => {
  const samples = ['ㅇㅇ', 'OO', 'oo', '__', '△△'];
  const form = await synthetic(samples.map(s => p(s)).join(''));
  const fields = samples.map((find, i) => field('x' + i, { paragraph: i }, find, { action: 'swap', find }));
  for (const f of fields) assert.ok(validateMap(mapFor(form, [f]), form.content).length);
  assert.ok(validateMap(mapFor(src, [field('x', at, 'school', { action: 'swap', find: 'oo' })]),
    [paragraph('school')]).length);
});

test('fix1.6 a double space between labels is not a public input', async () => {
  const text = '직급:   성명:';
  const form = await synthetic(p(text));
  const fields = [field('role', at, text, { slots: ['성명:'] }), field('name', at, text, { action: 'append' })];
  await assert.rejects(filled(form, fields, { role: '주무관', name: '이가온' }), { code: 'map-mismatch' });
});

test('fix1.6 qualification identifiers are distinct from document registration numbers', async () => {
  const form = await source('18380135');
  const fields = [field('license', cell(16, 24), '', { label: '등록번호' })];
  const [table] = await filled(form, fields, { license: '가온-1' });
  assert.equal(table.cells.find(c => c.r === 16 && c.c === 24).content[0].text, '가온-1');
  assert.ok(validateMap(mapFor(form, [field('other', cell(3, 1), '', { label: '등록번호' })]), form.content).length);
});

test('fix1.6 only the explicitly excluded note of F0633 may be omitted', async () => {
  const find = '비고(이 난은 서식에 포함하지 아니한다)';
  const form = await synthetic(p(find) + p(''));
  const fields = [field('value', { paragraph: 1 })];
  const omit = [{ at, find, expect: find }];
  const real = await distributed('F0633');
  const title = cell(11, 0, 1);
  const after = await reviewedFill(real, { handoverDate: '2027. 2. 1.' });
  assert.equal(printed({ content: after }, title), '');
  await assert.rejects(filled({ ...form, id: 'F0633' }, fields, { value: '해든군' }, omit), { code: 'map-mismatch' });
  await assert.rejects(filled(form, fields, { value: '해든군' }, omit), { code: 'map-mismatch' });
});

test('fix1.7 row overflow names the group and its capacity without echoing the input', async () => {
  const form = await synthetic(p('소속:') + p('소속:'));
  const fields = [0, 1].map(index => field('구분' + (index + 1), { paragraph: index }, '소속:', { action: 'append', group: '교육', index }));
  await assert.rejects(filled(form, fields, { 구분1: '기본', 구분2: '보수', 구분3: '입력값' }),
    e => e.code === 'model-invalid' && /교육/.test(e.message) && /2행|2개/.test(e.message) && !e.message.includes('입력값'));
});

test('fix1.1 an analysed second section is rebound without accepting a wrong explicit address', async () => {
  const form = await synthetic(p('목록'), p('주소:'));
  const { map } = analyseForm(form.content, form);
  const values = { [map.fields[0].key]: '해든군' };
  const result = await fillForm({ hwpx: form.hwpx, map, values });
  assert.deepEqual((await readHwpxContent(result.bytes)).content.map(b => b.text), ['목록', '주소: 해든군']);
  assert.equal(result.changes[0].at.section, 1);
  assert.equal(result.changes[0].offset.paragraph, 1);
  const wrong = field('manual', { section: 0, paragraph: 1 }, '주소:', { action: 'append' });
  await assert.rejects(filled(form, [wrong], { manual: '가온시' }), { code: 'map-mismatch' });
});

test('fix1.2 a forged change cannot join an adjacent word or tick a box in instructions using put', () => {
  for (const [before, text] of [
    ['대상  등록', '대상  미등록'],
    ['입찰  전자입찰', '입찰  비전자입찰'],
    ['등록  대상', '등록취소  대상'],
    ['[ ]에 표시하십시오.', '[ √]에 표시하십시오.'],
  ]) {
    const changes = [{ key: 'x', at, action: 'put', before, text }];
    assert.equal(guardForm({ before: [paragraph(before)], after: [paragraph(text)], changes }).ok, false);
  }
});

test('fix1.5 repeated samples are assigned in printed order even if a value is missing', async () => {
  const text = '재적위원 oo명, 출석위원 oo명, 불참위원 oo명(대리출석 oo명)';
  const form = await synthetic(p(text));
  const fields = ['all', 'present', 'absent', 'proxy'].map(key =>
    field(key, at, text, { action: 'swap', find: 'oo' }));
  const real = await distributed('F0764');
  const after = await reviewedFill(real, { membersTotal: '10', membersAbsent: '3', membersByProxy: '2' });
  assert.equal(printed({ content: after }, cell(1, 0, 0, 2)).replace(/\s/g, ''),
    '재적위원10명,출석위원oo명,불참위원3명(대리출석2명)');
  await assert.rejects(filled(form, fields, { all: '10' }), { code: 'map-mismatch' });
  await assert.rejects(filled(form, fields.slice(0, 1), { all: '10' }), { code: 'map-mismatch' });
});

test('fix1.1 whitespace after a floating table stays in the same reader block', async () => {
  const table = '<hp:tbl rowCnt="1" colCnt="1">' +
    '<hp:pos treatAsChar="0" vertRelTo="PARA" vertAlign="TOP" vertOffset="500"/>' +
    '<hp:tr><hp:tc><hp:subList>' + p('주소:') + '</hp:subList>' +
    '<hp:cellAddr rowAddr="0" colAddr="0"/></hp:tc></hp:tr></hp:tbl>';
  const form = await synthetic('<hp:p><hp:run><hp:compose composeText="⑩"/><hp:t> 안내</hp:t>' +
    table + '<hp:t> </hp:t></hp:run></hp:p>');
  const map = mapFor(form, [field('place', cell(0, 0), '주소:', { action: 'append' })]);
  const { before } = await inspectMap(form.hwpx, map);
  assert.deepEqual(before, form.content);
  const after = await filled(form, map.fields, { place: '해든군' });
  assert.equal(after[1].cells[0].content[0].text, '주소: 해든군');
  assert.equal(after[2].text, ' ');
});

function printed(form, address) {
  return placesOf(form.content).get(addressKey(address)).text;
}

function swap(form, address, key, find) {
  return field(key, address, printed(form, address), { action: 'swap', find });
}

test('fix1.a a sample city and the actual probation period require the exact reviewed original', async () => {
  const form = await distributed('F0398');
  const city = swap(form, cell(1, 3, 0, 1), 'city', '서울');
  const period = swap(form, { paragraph: 17 }, 'period', '_개월');
  const fields = [city, period];
  const after = await reviewedFill(form, { region: '가온시', probation: '2개월' });
  assert.equal(printed({ content: after }, city.at), '가온시');
  assert.equal(printed({ content: after }, period.at), period.expect.replace('_개월', '2개월'));
  const altered = structuredClone(form.content);
  altered[0].text += ' ';
  assert.ok(validateMap(mapFor(form, fields), altered).length);
  assert.ok(validateMap(mapFor(form, [{ ...period, expect: period.expect.trim() }]), form.content).length);
  assert.ok(validateMap(mapFor(form, [{ ...period, find: '수습기간' }]), form.content).length);
});

test('fix1.b keep the printed article and paragraph in the legal basis even with a forged change', async () => {
  const form = await distributed('F0425');
  const at = cell(4, 0, 1, 1);
  const f = swap(form, at, 'basis', '제12조 제2항 각호 중 해당사항을 기재');
  const after = await reviewedFill(form, { knownGround: '제12조 제2항 제1호' });
  assert.equal(printed({ content: after }, at), f.expect.replace(f.find, '제12조 제2항 제1호'));
  const text = f.expect.replace(f.find, '제13조 제2항 제1호');
  const table = after.filter(b => b.kind === 'table')[1];
  table.cells.find(c => c.r === 4 && c.c === 0).content[1].text = text;
  const changes = [{ at, before: f.expect, text, find: f.find, action: 'swap', key: 'knownGround' }];
  assert.equal(guardForm({ before: form.content, after, changes }).ok, false);
  await assert.rejects(reviewedFill(form, { knownGround: '제13조 제2항 제1호' }));
});

test('fix1.c replace only the district and the bracketed telephone while leaving the number manual', async () => {
  const form = await distributed('F0181');
  const notice = swap(form, cell(0, 0), 'district', '○○');
  const contact = swap(form, cell(0, 0, 12), 'office', '○○');
  const fields = [
    field('number', notice.at, notice.expect, { kind: 'human', action: 'none' }),
    notice, contact, field('telephone', contact.at, contact.expect, { slots: [')로'] }),
  ];
  const values = { district: '가온', office: '가온', telephone: '000-0000-0000' };
  const after = await reviewedFill(form, { headerTown: values.district, inquiryTown: values.office, inquiryPhone: values.telephone });
  assert.equal(printed({ content: after }, notice.at), notice.expect.replace('○○', '가온'));
  assert.equal(printed({ content: after }, contact.at),
    contact.expect.replace('○○', '가온').replace(')로', '000-0000-0000)로'));
  await assert.rejects(filled(form, fields, { number: '1' }), { code: 'human-only' });
});

test('fix3 a signature sample in a listed form cannot be omitted or populated', async () => {
  const form = await synthetic(p('간사 ○ ○ ○ (서명)'));
  const expect = printed(form, at);
  const find = '○ ○ ○';
  await assert.rejects(filled(form, [], {}, [{ at, expect, find }]), { code: 'map-mismatch' });
  await assert.rejects(filled(form, [swap(form, at, 'x', find)], { x: '이가온' }), { code: 'human-only' });
});

test('fix1.c keep the punctuation around two ellipses and the year unit in a printed clause', async () => {
  const form = await distributed('F0761');
  const term = cell(2, 0, 7);
  const years = cell(1, 0, 2, 1);
  const fields = [swap(form, term, 'term', '……'), swap(form, term, 'meaning', '……'), swap(form, years, 'years', '○')];
  const after = await reviewedFill(form, { term1: '가온', definition1: '해든', duration: '2' });
  assert.equal(printed({ content: after }, term), fields[0].expect.replace('……', '가온').replace('……', '해든'));
  assert.equal(printed({ content: after }, years), fields[2].expect.replace('○년', '2년'));
  assert.ok(validateMap(mapFor(form, [{ ...fields[2], find: '제7조' }]), form.content).length);
});

test('fix1.b append at the five reviewed item and contact ends, exact originals only', async () => {
  for (const [id, addresses] of [
    ['F0890', [cell(3, 0, 3), cell(0, 0, 0, 1), cell(0, 2, 0, 1)]],
    ['F0731', [{ paragraph: 26 }, { paragraph: 27 }]],
  ]) {
    const form = await distributed(id);
    const map = await loadMap(id);
    const fields = addresses.map(a => map.fields.find(f => f.action === 'append' && addressKey(f.at) === addressKey(a)));
    const values = Object.fromEntries(fields.map(f => [f.key, '가온시']));
    const after = await reviewedFill(form, values);
    for (const f of fields) {
      assert.equal(printed({ content: after }, f.at), f.expect + (/\s$/u.test(f.expect) ? '' : ' ') + '가온시');
      const other = { ...f, expect: f.expect + ' ' };
      assert.ok(validateMap(mapFor(form, [other]), form.content).length);
    }
  }
  for (const before of ['1. 등록 자료를 제출한다.', '□ 회의록', '성명 (서명 또는 인)', '위원 서명:', '1. 일반 문장이다.']) {
    const text = before + ' 가온시';
    const changes = [{ key: 'item', at, before, action: 'append', text }];
    assert.equal(guardForm({ before: [paragraph(before)], after: [paragraph(text)], changes }).ok, false);
  }
});

test('fix2 printed master fields are immutable and control text follows P2 offsets', async () => {
  const src = await synthetic('<hp:p><hp:run><hp:secPr><hp:masterPage idRef="sample"/></hp:secPr>' +
    '<hp:textart text="가온시"/><hp:comboBox selectedValue="a"><hp:listItem value="a" displayText="해든군"/></hp:comboBox>' +
    '<hp:t>\u{f02ee} ○○○</hp:t></hp:run></hp:p>');
  const zip = readZip(src.hwpx);
  zip.set('Contents/masterpage0.xml', new TextEncoder().encode(
    '<masterPage xmlns:hp="urn:hp" id="sample"><hp:subList>' + p('○○○') +
    p('쪽 </hp:t><hp:autoNum numType="PAGE"/><hp:t>') + '</hp:subList></masterPage>'));
  const hwpx = writeZip(zip, { stored: ['mimetype'] });
  const form = { id: 'F0001', sha256: digest(hwpx), hwpx, content: (await readHwpxContent(hwpx)).content };
  const master = { where: 'header', paragraph: 0 };
  const fields = [swap(form, at, 'value', '○○○')];
  assert.equal(printed(form, at), '가온시해든군◆ ○○○');
  assert.ok(validateMap(mapFor(form, [swap(form, master, 'other', '○○○')]), form.content).length);
  await assert.rejects(filled(form, fields, { value: '가온' }), { code: 'map-mismatch' });
  const after = await filled(form, [], {});
  assert.equal(printed({ content: after }, at), '가온시해든군◆ ○○○');
  assert.deepEqual(after.filter(b => b.masterPage), form.content.filter(b => b.masterPage));
  const altered = structuredClone(form.content);
  altered.find(b => b.pageNumbers).pageNumbers[0].offset++;
  assert.equal(guardForm({ before: form.content, after: altered, changes: [] }).ok, false);
});

test('fix2 an unfilled transfer role and seal marker stay human', async () => {
  const form = await synthetic(p('인수자     직성명                     (인)'));
  const { map } = analyseForm(form.content, form);
  assert.equal(map.fields[0].kind, 'human');
  await inspectMap(form.hwpx, map);
});
