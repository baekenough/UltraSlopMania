import test from 'node:test';
import assert from 'node:assert/strict';
import { analyseForm } from '../../skills/ultra-ai-doc-maker/lib/forms/analyse.mjs';
import { fillForm } from '../../skills/ultra-ai-doc-maker/lib/forms/fill.mjs';
import { guardForm } from '../../skills/ultra-ai-doc-maker/lib/forms/guard.mjs';
import { inspectMap, loadMap, validateMap } from '../../skills/ultra-ai-doc-maker/lib/forms/map.mjs';
import { distributed, field, mapFor, synthetic, xmlParagraph as p } from './helpers.mjs';

const at = { paragraph: 0 };
const block = text => ({ kind: 'p', text, where: 'body' });
const own = { id: 'own-aaaaaaaaaaaa', sha256: 'a'.repeat(64) };
const invalid = { code: 'model-invalid' };

test('fix3.1 neither a confirmed map nor its change log permits additions in prose', () => {
  for (const [before, text, slots] of [
    ['간주처리  됩니다.', '간주처리  아니 됩니다.', ['됩니다.']],
    ['1. 결격사유가 없는 자', '1. 결격사유가 없는 자 또는 위원장이 인정하는 자'],
    ['○ 제재부가금', '○ 제재부가금 면제'],
    ['□ 단위업무', '□ 단위업무 해든군'],
    ['주소', '주소 가온시'],
    ['신청서', '신청서 취소'],
    ['주소(   )를 적으십시오.', '주소( 가온시  )를 적으십시오.', [')']],
    ['제  목', '제  가온목', ['목']],
    ['', '이름'],
  ]) {
    const action = slots || !before ? 'put' : 'append';
    const f = field('item', at, before, { action, slots });
    const changes = [{ key: 'item', action, at, before, text }];
    for (const id of [own.id, 'F0899']) {
      assert.ok(validateMap(mapFor({ ...own, id }, [f]), [block(before)]).length, before);
    }
    assert.equal(guardForm({ before: [block(before)], after: [block(text)], changes }).ok, false, before);
  }
});

test('fix3.1 an altered shipped map loses its reviewed positions', async () => {
  const src = await distributed('F0899');
  const map = await loadMap(src.id);
  const bad = structuredClone(map);
  bad.fields.find(f => f.key === 'goods').label += '변경';
  assert.ok(validateMap(bad, src.content).length);
  assert.ok(validateMap({ ...map, form: own.id }, src.content).length);
  const f = map.fields.find(f => f.key === 'priceBand');
  const after = structuredClone(src.content);
  const text = f.expect.replace('10억원', '1억원').replace(f.find, '미만');
  after.find(b => b.text === f.expect).text = text;
  const changes = [{ key: f.key, at: f.at, action: 'swap', before: f.expect, find: f.find, text }];
  assert.equal(guardForm({ before: src.content, after, changes }).ok, false);
});

test('fix3.3 approval on the right and circulation and cooperation rows remain manual', () => {
  for (const label of ['결재', '회람', '협조자']) {
    const table = { kind: 'table', where: 'body', rows: 2, cols: 2, cells: [
      { r: 0, c: 0, rs: 1, cs: 1, content: [block('과장')] },
      { r: 0, c: 1, rs: 2, cs: 1, content: [block(label)] },
      { r: 1, c: 0, rs: 1, cs: 1, content: [block('')] },
    ] };
    const { map } = analyseForm([table], own);
    assert.equal(map.fields.find(f => f.at.row === 1).kind, 'human');
    const f = field('name', { table: 0, row: 1, col: 0 });
    assert.equal(validateMap(mapFor(own, [f]), [table])[0].code, 'human-only');
  }
});

test('fix3.4 signed chairperson and already issued document number are rejected on own forms', async () => {
  for (const text of ['위원장 한가람 (서명)', '시행 회계과-1182']) {
    const src = await synthetic(p(text));
    await assert.rejects(inspectMap(src.hwpx, mapFor(src, [])), { code: 'human-only' });
  }
});

test('fix3.6 invisible characters are refused in values, body, keys, options and omissions', async () => {
  const { hwpx, content } = await distributed('F0398');
  const map = await loadMap('F0398');
  for (const c of ['\u202e', '\u200b', '\u200d', '\ufeff', '\u2060', '\u2067']) {
    await assert.rejects(fillForm({ hwpx, map, values: { overlap: c } }), invalid);
    await assert.rejects(fillForm({ hwpx, map, body: [{ t: 'para', text: c + '[[q:name]]' }] }), invalid);
    for (const patch of [{ key: c }, { label: '성명' + c }, { options: [c] }, { group: c, index: 1 }, { [c]: '값' }]) {
      const f = field('name', at, '성명:', { action: 'append', ...patch });
      assert.ok(validateMap(mapFor(own, [f]), [block('성명:')]).length);
    }
    const tampered = structuredClone(map);
    tampered.omit[0].find += c;
    assert.ok(validateMap(tampered, content).length);
  }
});

test('fix3.7 validates month, length of month and leap years for both formats', async () => {
  const src = await synthetic(p('년  월  일'));
  const { map } = analyseForm(src.content, src);
  const run = date => fillForm({ hwpx: src.hwpx, map, values: { [map.fields[0].key]: date } });
  for (const value of ['2027. 13. 45.', '2027. 0. 1.', '2027. 4. 31.', '2100. 2. 29.', ['2027', '2', '29']]) {
    await assert.rejects(run(value), invalid);
  }
  assert.equal((await run('2028. 2. 29.')).changes.length, 1);
});
