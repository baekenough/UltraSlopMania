import test from 'node:test';
import assert from 'node:assert/strict';
import { readZip } from '../../skills/ultra-ai-doc-maker/lib/adapters/zip.mjs';
import { openHwpx } from '../../skills/ultra-ai-doc-maker/lib/hwpx/package.mjs';
import { readHwpxContent } from '../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs';
import { validateMap } from '../../skills/ultra-ai-doc-maker/lib/forms/map.mjs';
import { fillForm, itemSymbol } from '../../skills/ultra-ai-doc-maker/lib/forms/fill.mjs';
import { guardForm } from '../../skills/ultra-ai-doc-maker/lib/forms/guard.mjs';
import { assertPreserved, source, field, cell, mapFor, synthetic, xmlParagraph as p } from './helpers.mjs';

const paragraph = paragraph => ({ paragraph });
const mismatch = { code: 'map-mismatch' };
const human = { code: 'human-only' };
const textOf = (table, r, c) => table.cells.find(x => x.r === r && x.c === c).content.map(b => b.text);

async function run(src, map, values, body) {
  const result = await fillForm({ hwpx: src.hwpx, map, values, body });
  const { content: after } = await readHwpxContent(result.bytes);
  const check = guardForm({ before: src.content, after, changes: structuredClone(result.changes) });
  assert.deepEqual(check, { ok: true, violations: [] });
  return { ...result, after };
}

test('A7 put, slots and check preserve original text, runs and other package entries', async () => {
  const src = await source('18380135');
  const map = mapFor(src, [
    field('consent', cell(8, 2, 1), '[ ] 동의함 [ ] 동의하지 않음',
      { kind: 'choice', action: 'check', options: ['동의함', '동의하지 않음'] }),
    field('work', cell(11, 2)),
    field('expertise', cell(11, 14)),
    field('date', cell(35, 0), '년 월 일', { kind: 'date', slots: ['년', '월', '일'] }),
    field('sign', cell(36, 25), '(서명 또는 인)', { kind: 'human', action: 'none' }),
  ]);
  const result = await run(src, map, { consent: '동의함', work: '토목', expertise: '토질', date: '2027. 2. 1.' });
  const [table] = result.after;
  assert.deepEqual(textOf(table, 5, 2), ['성명']);
  assert.deepEqual(textOf(table, 6, 2), ['연락처']);
  assert.equal(textOf(table, 8, 2)[1], '   [√] 동의함   [  ] 동의하지 않음');
  assert.deepEqual(textOf(table, 10, 8), ['기술등급', '(등급 취득일)']);
  assert.deepEqual(textOf(table, 10, 14), ['전문분야']);
  assert.deepEqual(textOf(table, 11, 2), ['토목']);
  assert.deepEqual(textOf(table, 11, 14), ['토질']);
  assert.equal(textOf(table, 35, 0)[0].replace(/\s/g, ''), '2027년2월1일');
  assert.equal(textOf(table, 36, 25)[0], '(서명 또는 인)');
  assert.equal(result.changes.length, 4);
  const old = readZip(src.hwpx);
  const current = readZip(result.bytes);
  assert.equal([...current.keys()][0], 'mimetype');
  assert.equal(current.size, old.size);
  assertPreserved(src.hwpx, result.bytes, ['Contents/section0.xml']);
});

test('A7 actual HWP box line and three printed labels survive conversion and filling', async () => {
  const src = await source('seal');
  const boxLine = '［  ］청인 ［  ］직인 ［  ］특수관인';
  const map = mapFor(src, [
    field('type', cell(4, 1), boxLine, { kind: 'choice', action: 'check', options: ['청인', '직인', '특수관인'] }),
    field('department', cell(4, 5)),
    field('address', cell(7, 3), '주소:', { action: 'append' }),
    field('name', cell(7, 3, 1), '성명 및 상호:', { action: 'append' }),
  ]);
  const { after } = await run(src, map, { type: '직인', department: '총무과', address: '가온시', name: '이해든' });
  assert.deepEqual(textOf(after[0], 4, 1), ['［  ］청인 ［√］직인 ［  ］특수관인']);
  assert.deepEqual(textOf(after[0], 7, 3), ['주소: 가온시', '성명 및 상호: 이해든', '생년월일:']);
  for (const f of [field('type', cell(4, 1), boxLine), field('name', cell(7, 3), '주소:')]) {
    await assert.rejects(run(src, mapFor(src, [f]), { [f.key]: '이해든' }), mismatch);
  }
  src.hwpx[10] ^= 1;
  await assert.rejects(run(src, map, {}), mismatch);
});

test('A7 reject headings, arbitrary label swaps, wrong expectations, duplicate addresses and wrong files', async () => {
  const src = await source('18380135');
  for (const f of [
    field('work', cell(10, 8), '기술등급'),
    field('expertise', cell(10, 14), '전문분야', { action: 'append' }),
    field('name', cell(5, 2), '성명', { action: 'swap', find: '성명' }),
    field('wrong', cell(5, 2), ''),
    field('absent', cell(5, 3)),
  ]) {
    await assert.rejects(run(src, mapFor(src, [f]), { [f.key]: '토질' }), mismatch);
  }
  const valid = field('work', cell(11, 2));
  const map = mapFor(src, [valid]);
  await assert.rejects(run(src, mapFor(src, [valid, { ...valid, key: 'duplicate' }]), {}), mismatch);
  await assert.rejects(run(src, mapFor(src, [valid], ['전문분야']), { work: '토목' }), mismatch);
  await assert.rejects(run(await source('18269889'), map, {}), mismatch);
  await assert.rejects(run(src, null, {}), { code: 'map-missing' });
  await assert.rejects(run(src, map, { bad: '토목' }), { code: 'model-invalid' });
  assert.ok(validateMap(null, src.content).length);
});

test('A7 refuse human values, disguised manual fields, prefilled text or images on own forms', async () => {
  const src = await source('18269889');
  const sign = field('person', cell(19, 15), '(서명 또는 인)', { kind: 'human', action: 'none' });
  await assert.rejects(run(src, mapFor(src, [sign]), { person: '이가온' }), human);
  for (const key of ['approval', 'seal', 'regNumber', 'docNumber', 'enforcedate', 'receipt', 'institutionCode']) {
    await assert.rejects(run(src, mapFor(src, []), { [key]: '값' }), human);
  }
  for (const f of [field('x', cell(3, 1)), field('y', cell(3, 5)),
    field('z', cell(8, 4), '', { label: '기관 코드' }), { ...sign, kind: 'text', action: 'append' }]) {
    await assert.rejects(run(src, mapFor(src, [f]), { [f.key]: '값' }), human);
  }
  const approval = await source('18201177');
  await assert.rejects(run(approval, mapFor(approval, [field('name', cell(3, 23))]), { name: '이가온' }), human);
  for (const text of ['이가온', '서명 이가온', '</hp:t><hp:pic/><hp:t>']) {
    const own = await synthetic(p(text));
    const f = field('manual', paragraph(0), own.content[0].text, { kind: 'human', label: '서명', action: 'none' });
    await assert.rejects(run(own, mapFor(own, [f]), {}), human);
  }
});

test('A7 split-run underline, protected hint, square check, literal XML and no layout changes elsewhere', async () => {
  const hint = '(본문 15 point)';
  const src = await synthetic(
    p('제목: _</hp:t></hp:run><hp:run charPrIDRef="4"><hp:t>__') +
    p(hint) + p('□신규 □교체') + p('행 정 기 관 명') + p('주소'));
  const map = mapFor(src, [
    field('title', paragraph(0), '제목: ___', { slots: ['___'] }),
    field('kind', paragraph(2), '□ 신규 □ 교체', { kind: 'choice', action: 'check', options: ['신규', '교체'] }),
  ]);
  const value = '해든군 <검사> & $& *#|_';
  const { after, bytes, changes } = await run(src, map, { title: value, kind: '교체' });
  assert.deepEqual(after.map(b => b.text), ['제목: ' + value + '___', hint, '□신규 ■교체', '행 정 기 관 명', '주소']);
  assert.equal(changes.filter(c => c.action === 'omit').length, 0);
  const doc = (await openHwpx(bytes)).xml('Contents/section0.xml');
  assert.equal(doc.getElementsByTagNameNS('*', 'linesegarray').length, 0);
  assert.equal(doc.getElementsByTagNameNS('*', 'run')[1].getAttribute('charPrIDRef'), '4');
  for (const find of ['○○', '○○○ 제목', '알림', '0000']) {
    const wrong = structuredClone(map);
    wrong.fields[0].find = find;
    await assert.rejects(run(src, wrong, { title: '해든군' }), mismatch);
  }
  await assert.rejects(run(src, map, { kind: ['신규', '교체'] }), { code: 'model-invalid' });
  const empty = await run(src, map, {});
  assertPreserved(src.hwpx, empty.bytes);
  assert.deepEqual(empty.changes, []);
});

test('A7 a copied old rule line and an ID do not authorize omission', async () => {
  for (const [id, number] of [['F0620', '2'], ['F0633', '12']]) {
    const old = '■ 행정 효율과 협업 촉진에 관한 규정 시행규칙 [별지 제' + number + '호서식] <개정 2016. 7. 11.>';
    const src = await synthetic(p(old.replace('<', '&lt;').replace('>', '&gt;')) + p(''));
    const map = mapFor({ ...src, id }, [field('org', paragraph(1))], [{ at: paragraph(0), expect: old, find: old }]);
    await assert.rejects(run(src, map, { org: '가온시' }), mismatch);
    await assert.rejects(run(src, { ...map, form: 'F0001' }, { org: '가온시' }), mismatch);
  }
});

test('A7 body keeps the paragraph shape, inserts numbered items, rejects table loss and preserves later sections', async () => {
  const src = await synthetic(p('안내') + p('내용:') + p('비고:'), p('주소:') + p('끝'));
  const map = mapFor(src, [
    field('body', paragraph(1), '내용:', { kind: 'body', action: 'append', required: true }),
    field('next', { section: 1, paragraph: 0 }, '주소:', { action: 'append' }),
    field('note', paragraph(2), '비고:', { action: 'append' }),
  ]);
  const body = [
    { t: 'para', text: '다음과 같이 알립니다.' },
    { t: 'item', level: 1, text: '가온시' },
    { t: 'item', level: 2, text: '서류 확인' },
    { t: 'item', level: 2, text: '현장 확인' },
    { t: 'item', level: 1, text: '해든군' },
    { t: 'table', head: ['제목'], rows: [['내용']] },
  ];
  const result = await run(src, map, { next: '가온시', note: '첨부' }, body);
  assert.deepEqual(result.after.map(b => b.text), ['안내', '내용:', '다음과 같이 알립니다.', '1. 가온시',
    '  가. 서류 확인', '  나. 현장 확인', '2. 해든군', '비고: 첨부', '주소: 가온시', '끝']);
  assert.deepEqual(result.open, ['body']);
  assert.equal(result.findings[0].rule, 'form-table');
  const pkg = await openHwpx(result.bytes);
  const doc = pkg.xml('Contents/section0.xml');
  const shapes = Array.from(pkg.xml('Contents/header.xml').getElementsByTagNameNS('*', 'paraPr'));
  for (const [i, node] of Array.from(doc.getElementsByTagNameNS('*', 'p')).entries()) {
    const ref = node.getAttribute('paraPrIDRef');
    if (i >= 2 && i <= 6) {
      assert.notEqual(ref, '7');
      const shape = shapes.find(s => s.getAttribute('id') === ref);
      assert.equal(shape.getElementsByTagNameNS('*', 'breakSetting')[0].getAttribute('breakNonLatinWord'), 'BREAK_WORD');
    } else assert.equal(ref, '7');
    assert.equal(node.getAttribute('styleIDRef'), '3');
    assert.equal(node.firstChild.getAttribute('charPrIDRef'), '2');
  }
});

test('A7 list marker goes into one next row, unknown answers and empty groups stay blank', async () => {
  const src = await source('18380135');
  const fields = [];
  for (let i = 0; i < 3; i++) {
    fields.push(field('car' + i, cell(11 + i, 2), '', { group: 'cars', index: i, required: i === 0 }));
    fields.push(field('area' + i, cell(11 + i, 14), '', { group: 'cars', index: i }));
  }
  const map = mapFor(src, fields);
  const { after, changes } = await run(src, map, { car0: '토목', area0: '토질' });
  assert.deepEqual(textOf(after[0], 12, 2), ['이하 빈칸']);
  assert.deepEqual(textOf(after[0], 12, 14), ['']);
  assert.equal(changes.length, 3);
  const empty = await run(src, map, { car0: '', area0: ' ' });
  assert.deepEqual(empty.open, ['car0']);
  assertPreserved(src.hwpx, empty.bytes);
  const question = await run(src, map, { car0: '[[q:work]]' });
  assert.deepEqual(question.open, ['car0']);
  assertPreserved(src.hwpx, question.bytes);
  const full = await run(src, map, { car0: '가', car1: '나', car2: '다' });
  assert.ok(!full.changes.some(c => c.text.includes('이하 빈칸')));
  const long = await run(src, map, { car0: '토목'.repeat(300) });
  assert.equal(long.findings[0].rule, 'form-length');
  assert.equal(textOf(long.after[0], 11, 2)[0].length, 600);
});

test('A7 header and footer hints cannot be removed from an own form', async () => {
  const hint = '(본문 15 point)';
  const control = where => '<hp:ctrl><hp:' + where + '><hp:subList>' + p(hint) +
    '</hp:subList></hp:' + where + '></hp:ctrl>';
  const xml = '<hp:p><hp:run>' + control('header') + control('footer') + '</hp:run></hp:p>';
  const src = await synthetic(xml + p(hint) + p('주소:') + p('※ ' + hint));
  const fields = [field('place', paragraph(1), '주소:', { action: 'append' })];
  const omit = ['header', 'footer'].map(where => ({ at: { where, paragraph: 0 }, expect: hint, find: hint }));
  await assert.rejects(run(src, mapFor(src, fields, omit), { place: '해든군' }), mismatch);
  const { after } = await run(src, mapFor(src, fields), { place: '해든군' });
  assert.deepEqual(after.map(b => [b.where, b.text]), [
    ['header', hint], ['footer', hint], ['body', hint], ['body', '주소: 해든군'], ['body', '※ ' + hint],
  ]);
  for (const wrong of [hint, { at: paragraph(0), expect: hint },
    { at: paragraph(2), expect: '※ ' + hint, find: hint },
    { at: { where: 'footer', paragraph: 0 }, expect: '주소', find: hint }]) {
    await assert.rejects(run(src, mapFor(src, fields, [wrong]), { place: '해든군' }), mismatch);
  }
});

test('A7 only a paragraph with a question stays open', async () => {
  const src = await synthetic(p('내용:') + p('제목') + p('성명:'));
  const map = mapFor(src, [
    field('content', paragraph(0), '내용:', { kind: 'body', action: 'append' }),
    field('name', paragraph(2), '성명:', { action: 'append' }),
  ]);
  const result = await run(src, map, { name: '이름 [[q:name]]' },
    [{ t: 'para', text: '내용' }, { t: 'item', level: 1, text: '[[q:who]]' }]);
  assert.deepEqual(result.open, ['content', 'name']);
  assert.deepEqual(result.after.map(b => b.text), ['내용:', '내용', '제목', '성명:']);
  const single = await run(src, map, {}, [{ t: 'item', level: 1, text: '한 항목' }]);
  assert.equal(single.after[1].text, '한 항목');
});

test('A7 all item levels of section 4, including the ministry report sequence', () => {
  const cases = [
    ['letter', '가온시', ['1.', '가.', '1)', '가)', '(1)', '(가)', '①', '㉮']],
    ['internal', '해든군', ['1.', '가.', '1)', '가)', '(1)', '(가)', '①', '㉮']],
    ['report', '가온시', ['□', '○', '-', 'ㆍ']],
    ['plan', '해든군', ['□', '○', '-', 'ㆍ']],
    ['보고서', '행정안전부', ['Ⅰ.', '1.', '가.', '1)', '가)']],
    ['plan', '행정안전부', ['Ⅰ.', '1.', '가.', '1)', '가)']],
    ['announcement', '가온시', ['1.', '가.', '1)']],
    ['minutes', '가온시', ['1.', '가.', '1)']],
    ['press', '해든군', ['□', '○', '-']],
  ];
  for (const [type, institution, expected] of cases) {
    const result = expected.map((_, i) => itemSymbol(i + 1, 1, { type, institution }));
    assert.deepEqual(result, expected);
  }
  assert.equal(itemSymbol(1, 2, { type: '보고서', institution: '행정안전부' }), 'Ⅱ.');
});

test('A7 prefix checkbox, split runs, array slots and literal spacing', async () => {
  const src = await synthetic(p('[</hp:t><hp:t> ]신규') + p('  년  월  일') + p('[ ]동의'));
  const map = mapFor(src, [
    field('storage', paragraph(0), '[ ]신규', { kind: 'choice', action: 'check', options: ['신규'] }),
    field('date', paragraph(1), '년 월 일', { kind: 'date', slots: ['년', '월', '일'] }),
    field('confirm', paragraph(2), '[ ]동의', { kind: 'choice', action: 'check', options: ['동의'] }),
  ]);
  const result = await run(src, map, { storage: true, date: ['2027', '2', '1'], confirm: false });
  assert.deepEqual(result.after.map(b => b.text), ['[√]신규', '  2027년  2월  1일', '[ ]동의']);
});
