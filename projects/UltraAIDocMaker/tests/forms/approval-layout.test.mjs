import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { analyseForm } from '../../skills/ultra-ai-doc-maker/lib/forms/analyse.mjs';
import { addressKey, children, inspectMap, loadMap, validateMap } from '../../skills/ultra-ai-doc-maker/lib/forms/map.mjs';
import { checkFormPages, fillForm } from '../../skills/ultra-ai-doc-maker/lib/forms/fill.mjs';
import { guardForm, formLayout } from '../../skills/ultra-ai-doc-maker/lib/forms/guard.mjs';
import { openHwpx } from '../../skills/ultra-ai-doc-maker/lib/hwpx/package.mjs';
import { readHwpxContent } from '../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs';
import { distributed, synthetic, xmlParagraph, field, mapFor } from './helpers.mjs';

const p = text => ({ kind: 'p', text, where: 'body' });
const el = (node, name) => Array.from(node.getElementsByTagNameNS('*', name));
const section = 'Contents/section0.xml';
const bodyOf = count => Array.from({ length: count }, (_, i) => ({ t: 'para', text: (i + 1) + '번 의견은 원안에 찬성합니다.' }));
const src = { id: 'own-0123456789ab', sha256: '0'.repeat(64) };

function grid(lines) {
  const cells = lines.flatMap((row, r) => row.map((text, c) =>
    ({ r, c, rs: 1, cs: 1, content: text.split('|').map(p) })));
  return [{ kind: 'table', where: 'body', cells, rows: lines.length, cols: lines[0].length }];
}

test('fix7.1 an approval run stops when the next field has its own label', () => {
  for (const label of ['안 계장', '과장', '국 장', '실장', '부장', '원장', '이사장', '대 법 원 장', '기관장',
    '담당', '담 당 자', '주무관', '팀장', '조사관', '상임이사', '책임자', '장관', '교육감', '국장·단장', '담당|과장',
    '결재', '확인', '검토', '전결', '협조', '심사', '입회', '인', '서명', '날인']) {
    const before = grid([['구분', label, '과장'], ['주소', '', ''], ['검토', label, '']]);
    const { map } = analyseForm(before, src);
    assert.equal(map.fields.find(f => f.at.row === 1 && f.at.col === 1)?.label, '주소');
    for (const [row, col] of [[1, 2], [2, 2]]) {
      const at = { table: 0, row, col };
      assert.equal(map.fields.find(f => addressKey(f.at) === addressKey(at))?.kind, 'human', label);
      assert.ok(validateMap(mapFor(src, [field('x', at)]), before).length, label);
      const after = structuredClone(before);
      after[0].cells[row * 3 + col].content[0].text = '한가온';
      const changes = [{ at, action: 'put', key: 'x', before: '', text: '한가온' }];
      assert.ok(!guardForm({ before, after, changes }).ok, label);
    }
  }
  for (const text of ['담당자 :', '1. 위원장 :', '검 토 : ____', '확인 (  )', '주무관·사무관 :']) {
    const fields = analyseForm([p(text)]).map.fields;
    assert.equal(fields[0]?.kind, 'human', text);
  }
  for (const text of ['담당자 연락처:', '1. 사업장 주소 :']) {
    assert.equal(analyseForm([p(text)]).map.fields[0]?.action, 'append', text);
  }
});

test('fix6.1 an unnamed margin beside a dated issuer block is not an approval box', () => {
  const before = grid([['', '년   월   일|가온시의회|의장']]);
  const { map } = analyseForm(before, src);
  assert.ok(!map.fields.some(f => f.at.col === 0));
  assert.equal(map.fields.find(f => f.at.col === 1)?.kind, 'human');
  assert.ok(validateMap(mapFor(src, [field('x', { table: 0, row: 0, col: 0 })]), before).length);
});

test('fix6.1 no seal or signature in ordinary values, slots, body lines or forged changes', async () => {
  const source = await synthetic(xmlParagraph('성명:') + xmlParagraph('내용:') + xmlParagraph('주소: ___'));
  const { map } = analyseForm(source.content, source);
  Object.assign(map.fields[1], { kind: 'body' });
  for (const text of ['이해든 (인)', '한가온 (서 명)', '인)', '도장 印', '（인）', '（ 서명 또는 인 ）']) {
    for (const key of [0, 2]) {
      const values = { [map.fields[key].key]: key ? [text] : text };
      await assert.rejects(fillForm({ hwpx: source.hwpx, map, values }), { code: 'human-only' });
    }
    await assert.rejects(fillForm({ hwpx: source.hwpx, map, body: [{ t: 'para', text }] }), { code: 'human-only' });
    const changes = [{ at: { paragraph: 0 }, action: 'append', key: 'x', before: '성명:', text: '성명: ' + text }];
    assert.ok(!guardForm({ before: [p('성명:')], after: [p(changes[0].text)], changes }).ok);
  }
});

function editable(lines) {
  return analyseForm(grid(lines), src).map.fields.filter(f => f.kind !== 'human')
    .map(f => [f.at.row, f.at.col, f.label]);
}

test('fix7.1 split approval heads can contain an intervening blank in either direction', () => {
  assert.deepEqual(editable([['제목', '', '결', '', ''], ['장소', '', '', '', ''], ['안건', '', '재', '', '']]),
    [[0, 1, '제목'], [1, 1, '장소'], [2, 1, '안건']]);
  assert.deepEqual(editable([['결', '', '재'], ['', '', '']]), []);
  assert.deepEqual(editable([['기안자', '직위', '서명', '검토자', '직위', '서명'],
    ['', '', '', '', '', ''], ['협조자', '직위', '서명', '', '', ''], ['', '', '', '', '', '']]), []);
  assert.deepEqual(editable([['구분', '직위', '성명', '일자'], ['기안자', '', '', ''],
    ['검토자', '', '', ''], ['결재권자', '', '', ''], ['협조자', '', '', '']]), []);
});

test('fix7.1 isolated applicant labels may identify names but not signers', () => {
  for (const title of ['대표자', '담당자', '신청인']) {
    assert.deepEqual(editable([[title, '']]), [[0, 1, title]]);
    assert.deepEqual(editable([[title, '', '(인)']]), []);
    assert.deepEqual(editable([[title, '', '서명']]), []);
  }
  assert.deepEqual(editable([['직위', '성명', '확인'], ['위원장', '', ''], ['위원', '', '']]),
    [[1, 1, '성명'], [2, 1, '성명']]);
});

test('fix7.2 a parenthetical name or count is not a signature', async () => {
  const source = await synthetic(xmlParagraph('성명:'));
  const { map } = analyseForm(source.content, source);
  for (const text of ['(사단법인)', '(대리인)', '2명(장애인)', '외국인 1인)']) {
    const result = await fillForm({ hwpx: source.hwpx, map, values: { field1: text } });
    assert.ok(result.changes[0].text.endsWith(text));
  }
  for (const text of ['가온 인)', '한가온 (서명 또는 인)', '한가온（인）']) {
    await assert.rejects(fillForm({ hwpx: source.hwpx, map, values: { field1: text } }), { code: 'human-only' });
  }
});

test('fix7.4 title bands with surrounding margins do not identify fields', () => {
  for (const title of ['위촉장', '해든군 회의록', '가온 공사', '접수증']) {
    assert.deepEqual(editable([['', title, ''], ['', '', ''], ['주소', '', '성명']]), [[2, 1, '주소']]);
  }
});

async function minutes(count, extra = {}) {
  const { hwpx } = await distributed('F0745');
  const map = await loadMap('F0745');
  const values = { meetingTime: ['2027', '3', '4', '14'], present1: '한가온', absent1: '오해솔',
    venue: '가온시 회의실', observer1: '이해든', agenda1: '기록 보존', ...extra };
  return { map, original: hwpx, ...await fillForm({ hwpx, map, values, body: Array.isArray(count) ? count : bodyOf(count) }) };
}

test('fix6.2 four paragraphs fit the prepared lines without displacing any attendance label', async () => {
  const result = await minutes(4);
  const pkg = await openHwpx(result.bytes);
  const cells = el(pkg.xml(section), 'tc');
  const paras = i => children(el(cells[i], 'subList')[0], 'p');
  assert.equal(paras(6).length, paras(5).length);
  assert.equal(paras(6)[7].textContent, '오해솔');
  assert.equal(paras(6)[20].textContent, bodyOf(4)[3].text);
  assert.ok(result.pages.ok, result.pages.reasons.join());
  // Simulate the old insertion algorithm on a copy. Page bounds still fit.
  for (let i = 0; i < 3; i++) paras(6)[0].parentNode.appendChild(paras(6).at(-1).cloneNode(true));
  pkg.setXml(section, pkg.xml(section));
  const displaced = await checkFormPages(pkg.save(), result);
  assert.ok(!displaced.ok);
  assert.match(displaced.reasons.join(), /회의.*11줄/u);
});

test('fix7.3 count wrapped minutes by rendered lines and preserve the next baseline', async () => {
  const line = { t: 'para', text: '투표구 명칭 변경안을 원안대로 의결하고 바뀐 명칭을 주민에게 알리기로 했다.' };
  for (const body of [[line], [...bodyOf(9), line]]) {
    const result = await minutes(body);
    assert.ok(result.pages.ok, result.pages.reasons.join());
    assert.equal(result.changes.find(c => c.key === 'minutes').text.at(-1), line.text);
  }
  const long = await minutes([...bodyOf(10), line]);
  assert.ok(!long.pages.ok);
  assert.match(long.pages.reasons.join(), /배치.*11줄/u);
});

test('fix6.2 overflow or a wrapped value in a parallel column is not final', async () => {
  const long = await minutes(12);
  assert.ok(!long.pages.ok);
  assert.match(long.pages.reasons.join(), /회의.*11줄/u);
  const full = await minutes(11);
  assert.ok(full.pages.ok, full.pages.reasons.join());
  const wrapped = await minutes(1, { venue: '가온시청 별관 교육회의실 '.repeat(6) });
  assert.ok(!wrapped.pages.ok);
  assert.match(wrapped.pages.reasons.join(), /venue.*1줄/u);
});

for (const id of ['F0620', 'F0633', 'F0761']) {
  test('fix6.3 ' + id + ' clears stale lines across the changed cell and rejects forged heights', async () => {
    const { hwpx } = await distributed(id);
    const map = await loadMap(id);
    const { index, pkg, before } = await inspectMap(hwpx, map);
    const values = id === 'F0761' ? { term1: '협력사업' } : {};
    const filled = await fillForm({ hwpx, map, values, body: id === 'F0761' ? [] : bodyOf(2) });
    const out = await openHwpx(filled.bytes);
    const after = (await readHwpxContent(filled.bytes)).content;
    const source = formLayout(pkg, index);
    const ok = () => guardForm({ before, after, changes: filled.changes, layout: { source, result: formLayout(out) } }).ok;
    const pos = source.positions.get(addressKey(map.fields.find(f => f.kind === 'body' || f.key === 'term1').at));
    const target = el(out.xml(section), 'p')[pos.p];
    const ps = children(target.parentNode, 'p');
    assert.ok(ps.length >= 2);
    assert.equal(ps.flatMap(p => children(p, 'linesegarray')).length, 0);
    assert.ok(ok());
    const old = el(pkg.xml(section), 'linesegarray')[0].cloneNode(true);
    el(old, 'lineseg')[0].setAttribute('vertsize', '9000');
    ps.at(-1).appendChild(old);
    assert.ok(!ok());
  });
}

test('fix6.3 a changed run leaves line caches after an explicit page break untouched', async () => {
  const source = await synthetic(xmlParagraph('일시:') + xmlParagraph('기본 안내') +
    xmlParagraph('다음 쪽', 'pageBreak="1"') + xmlParagraph('보존할 안내'));
  const { map } = analyseForm(source.content, source);
  const { index, pkg, before } = await inspectMap(source.hwpx, map);
  const { changes, bytes } = await fillForm({ hwpx: source.hwpx, map, values: { [map.fields[0].key]: '2027년' } });
  const out = await openHwpx(bytes);
  const after = (await readHwpxContent(bytes)).content;
  const ps = el(out.xml(section), 'p');
  assert.deepEqual(ps.map(p => children(p, 'linesegarray').length), [0, 0, 1, 1]);
  ps[3].removeChild(children(ps[3], 'linesegarray')[0]);
  const layout = { source: formLayout(pkg, index), result: formLayout(out) };
  assert.ok(!guardForm({ before, after, changes, layout }).ok);
});

test('fix6.4 inquiry phone accepts multiple numbers, ranges and extensions without relaxing the surrounding print', async () => {
  const { hwpx } = await distributed('F0181');
  const map = await loadMap('F0181');
  for (const inquiryPhone of ['000-0000-0000, 000-0000-0000', '000-0000-0000~2', '000-0000-0000 내선 1234']) {
    const result = await fillForm({ hwpx, map, values: { inquiryPhone } });
    const change = result.changes.find(c => c.key === 'inquiryPhone');
    assert.equal(change.text, change.before.replace(')로', inquiryPhone + ')로'));
  }
});

test('fix6.4 every short field allows a normal pair of phone numbers', async () => {
  const dir = new URL('../../skills/ultra-ai-doc-maker/data/maps/', import.meta.url);
  const files = await readdir(dir);
  for (const file of files.filter(name => name.endsWith('.json'))) {
    const map = JSON.parse(await readFile(new URL(file, dir), 'utf8'));
    for (const f of map.fields) if (f.short) assert.ok(f.short.maxLength >= 80, map.form + ' ' + f.key);
  }
});

test('fix6.5 F0887 department and date replace the right-aligned prompt', async () => {
  const { hwpx } = await distributed('F0887');
  const map = await loadMap('F0887');
  const reportInfo = '가온과, 2027. 3. 4.';
  const filled = await fillForm({ hwpx, map, values: { reportInfo } });
  const pkg = await openHwpx(filled.bytes);
  const para = el(pkg.xml(section), 'p').find(p => p.textContent === reportInfo);
  const style = el(pkg.xml('Contents/header.xml'), 'paraPr').find(s => s.getAttribute('id') === para.getAttribute('paraPrIDRef'));
  assert.equal(el(style, 'align')[0].getAttribute('horizontal'), 'RIGHT');
});

test('fix6.5 headings surrounded by blank cells, workflow margins and date spacers are decorative', () => {
  for (const before of [grid([['기관', '신청인', '구분'], ['', '접 수 증', '']]),
    grid([['처리절차', '', ''], ['신청', '➨', '회신']]), grid([['소속', '년 월 일', '이름'], ['서식', '', '']])]) {
    const cells = analyseForm(before).map.fields;
    assert.ok(!cells.some(f => ['접수증', '처리절차', '년월일'].includes(f.label)), JSON.stringify(cells));
  }
});

test('fix6.5 an applicant next to a seal and the actor strip below an arrow diagram are not suggestions', () => {
  for (const name of ['신청인', '신고인', '청구인']) {
    const seal = grid([[name, '', '(서명 또는 인)'], ['유의사항', '', '']]);
    const flow = grid([['작성', '➨', '접수', '➨', '검토'], ['', '', '', '', ''], [name, '', '담당 부서', '', '가온시']]);
    for (const before of [seal, flow]) {
      const editable = analyseForm(before).map.fields.filter(f => f.kind !== 'human');
      assert.ok(!editable.some(f => f.label === name || f.at.row === 2), name);
    }
  }
});
