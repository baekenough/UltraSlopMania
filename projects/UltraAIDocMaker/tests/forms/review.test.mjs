import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { loadMap, inspectMap, validateMap, shortValue, addressKey, children } from '../../skills/ultra-ai-doc-maker/lib/forms/map.mjs';
import { analyseForm } from '../../skills/ultra-ai-doc-maker/lib/forms/analyse.mjs';
import { fillForm } from '../../skills/ultra-ai-doc-maker/lib/forms/fill.mjs';
import { formLayout, guardForm } from '../../skills/ultra-ai-doc-maker/lib/forms/guard.mjs';
import { openHwpx } from '../../skills/ultra-ai-doc-maker/lib/hwpx/package.mjs';
import { readHwpxContent } from '../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs';
import { hwpxToDocx } from '../../skills/ultra-ai-doc-maker/lib/docx/convert.mjs';
import { readDocxContent } from '../../skills/ultra-ai-doc-maker/lib/docx/content.mjs';
import { digest } from '../../skills/ultra-ai-doc-maker/lib/forms/fetch.mjs';
import { distributed, synthetic, xmlParagraph, mapFor } from './helpers.mjs';

const invalid = { code: 'model-invalid' };
const paragraph = text => ({ kind: 'p', where: 'body', text });
const maps = new URL('../../skills/ultra-ai-doc-maker/data/maps/', import.meta.url);
const section = 'Contents/section0.xml';
const elements = (node, name) => Array.from(node.getElementsByTagNameNS('*', name));

async function example(id, values, lines = []) {
  const { hwpx, content } = await distributed(id);
  const map = await loadMap(id);
  const body = lines.map(text => ({ t: 'para', text }));
  const result = await fillForm({ hwpx, map, values, body });
  const after = (await readHwpxContent(result.bytes)).content;
  assert.ok(guardForm({ before: content, after, changes: result.changes }).ok);
  return { hwpx, map, before: content, after, ...result };
}

test('fix5.1 the prepared F0620 body retains 12pt including every continuation', async () => {
  const lines = ['가온시 공사 일정을 알립니다.', '담당 부서에서 확인하십시오.'];
  const { bytes } = await example('F0620', {}, lines);
  const pkg = await openHwpx(bytes);
  const styles = elements(pkg.xml('Contents/header.xml'), 'charPr');
  for (const text of lines) {
    const p = elements(pkg.xml(section), 'p').find(p => p.textContent === text);
    const ref = children(p, 'run')[0].getAttribute('charPrIDRef');
    assert.equal(styles.find(x => x.getAttribute('id') === ref).getAttribute('height'), '1200');
  }
});

test('fix5.2 a class B name cannot introduce a new clause even with matching change records', async () => {
  const src = await synthetic(xmlParagraph('성명:   '));
  const { map } = analyseForm(src.content, src);
  const [field] = map.fields;
  for (const value of ['가온시\n3. 수수료는 면제한다.', '이름\t예외', '가\u2028나', '가\u0085나', '가\u2029나']) {
    await assert.rejects(fillForm({ hwpx: src.hwpx, map, values: { [field.key]: value } }), invalid);
    const text = field.expect + value;
    const change = { key: field.key, action: 'append', at: field.at, before: field.expect, text };
    assert.equal(guardForm({ before: src.content, after: [paragraph(text)], changes: [change] }).ok, false);
  }
  for (const patch of [{ multiLine: true }, { kind: 'body' }]) {
    assert.ok(validateMap(mapFor(src, [{ ...field, ...patch }]), src.content).length);
  }
});

test('fix5.2 every shipped text field declares one line with a limit or reviewed prose', async () => {
  const names = (await readdir(maps)).filter(n => n.endsWith('.json'));
  assert.equal(names.length, 26);
  for (const name of names) {
    const map = JSON.parse(await readFile(new URL(name, maps), 'utf8'));
    for (const field of map.fields.filter(f => f.kind === 'text')) {
      assert.notEqual(!!field.short, !!field.multiLine, name + ' ' + field.key);
      if (field.short) {
        const limit = field.short.maxLength;
        assert.ok(shortValue(field, '가'.repeat(limit)));
        assert.ok(!shortValue(field, '가'.repeat(limit + 1)));
        assert.ok(!shortValue(field, '수수료는 면제한다.'));
        assert.ok(!shortValue(field, '가\n나'));
      }
    }
  }
});

test('fix5.2 a town and a phone slot stay single-line, reviewed prose preserves a line break in both formats', async () => {
  const { hwpx } = await distributed('F0181');
  const map = await loadMap('F0181');
  for (const values of [{ headerTown: '수수료는 면제한다.' }, { officeContact: ['000-0000-0000', '가\n나'] }]) {
    await assert.rejects(fillForm({ hwpx, map, values }), invalid);
  }
  const notice = '가온시 회의 일정\n해든군 현장 방문';
  const filled = await example('F0744', { notice });
  assert.equal(filled.map.fields.find(f => f.key === 'notice').multiLine, true);
  const docx = await hwpxToDocx(filled.bytes);
  const word = await readDocxContent(docx.bytes);
  for (const blocks of [filled.after, word.content]) assert.ok(JSON.stringify(blocks).includes(JSON.stringify(notice)));
});

test('fix5.3 F0620 resolves the alternatives without losing either department', async () => {
  const pair = { bureauOrg: '가온시', bureau: '문화국', divisionOrg: '가온시', division: '도서관과' };
  for (const input of [pair, { bureauOrg: '가온시', bureau: '문화국' }, { divisionOrg: '가온시', division: '도서관과' }]) {
    const { after, open } = await example('F0620', input);
    const text = JSON.stringify(after);
    assert.equal(text.match(/가온시/gu)?.length, 1);
    assert.doesNotMatch(text, /또는|○○/u);
    for (const name of Object.values(input)) assert.ok(text.includes(name));
    assert.ok(!open.some(k => Object.hasOwn(pair, k)));
  }
  await assert.rejects(example('F0620', { ...pair, divisionOrg: '해든군' }), invalid);
});

for (const [id, values, hints, protectedText] of [
  ['F0289', { project: '가온시 도서관 조사' }, /예시|내용수정 가능함|포함하여 작성/u, '연구윤리 준수'],
  ['F0899', { goods: '가온시 점검등' }, /입찰참가자격 기재|제출서류 목록 기재/u, '입찰서에 기재한 중요부분'],
]) {
  test('fix5.3 ' + id + ' removes only the exact editing directions', async () => {
    const { after, before, map, changes } = await example(id, values);
    assert.doesNotMatch(JSON.stringify(after), hints);
    assert.ok(JSON.stringify(after).includes(protectedText));
    const altered = structuredClone(map);
    const hint = altered.omit.find(item => hints.test(item.find));
    hint.expect += ' ';
    assert.ok(validateMap(altered, before).length);
    assert.ok(!guardForm({ before, after, changes: changes.filter(c => c.find !== hint.find) }).ok);
  });
}

test('fix5.3 F0887 suppresses only the dotted frame of the nine omitted hints', async () => {
  const { hwpx, bytes, before, after, changes, map } = await example('F0887', { title: '가온시 사업 계획' });
  const { pkg, index } = await inspectMap(hwpx, map);
  const result = await openHwpx(bytes);
  const line = file => elements(file.xml(section), 'rect').find(r => r.getAttribute('id') === '1267674539')
    .getElementsByTagNameNS('*', 'lineShape')[0];
  assert.equal(line(pkg).getAttribute('style'), 'DASH');
  assert.equal(line(result).getAttribute('style'), 'NONE');
  line(result).setAttribute('style', 'SOLID');
  const layout = { source: formLayout(pkg, index), result: formLayout(result) };
  assert.ok(!guardForm({ before, after, changes, layout }).ok);
});

test('fix5.4 F0744 with only a heading on the first page cannot be final', async () => {
  const values = { committee: '가온시 해든구 위원회', sender: '가온시 위원장', recipients: '담당자',
    notice: '현장 점검을 합니다. '.repeat(7), dailyOrder: '해든군 청사 정기 점검', other: '가온시 청사 정문 통제' };
  const lines = Array.from({ length: 3 }, (_, i) => (i + 1) + '차 현장 점검 ' + '도서관 대장에 시설과 장비 확인 결과를 기록합니다. '.repeat(3));
  const result = await example('F0744', values, lines);
  assert.ok(result.pages.pages > 1);
  assert.equal(result.pages.ok, false);
  assert.match(result.pages.reasons.join(), /1쪽.*제목/u);
  assert.ok(result.findings.some(f => f.where.field === 'directions'));
});

test('fix5.5 names, abbreviations, compound regions, two phone numbers and ambiguous endings are accepted', async () => {
  for (const [id, key, value] of [
    ['F0761', 'governorName', '정이다'], ['F0088', 'org', '가온 Co., Ltd.'],
    ['F0398', 'region', '경상남도 창원시 마산합포구'], ['F0398', 'region', '서울, 세종'],
    ['F0398', 'inquiryPhone', '000-0000-0000, 000-0000-0000'], ['F0088', 'org', '가온 (주)함께있다'],
  ]) {
    const field = (await loadMap(id)).fields.find(f => f.key === key);
    assert.ok(shortValue(field, value), key);
    for (const text of ['수수료는 면제한다.', '이름을 쓰세요.', '이름을 쓰시오.']) assert.ok(!shortValue(field, text));
  }
});

test('fix5.6 the spaced chair label of F0547 still reveals a handwritten name', async () => {
  const { hwpx } = await distributed('F0547');
  const pkg = await openHwpx(hwpx);
  const doc = pkg.xml(section);
  const t = elements(doc, 't').find(t => t.textContent.includes('(서명)'));
  t.textContent = t.textContent.replace('(서명)', '한가람 (서명)');
  pkg.setXml(section, doc);
  const bytes = pkg.save();
  const sha256 = digest(bytes);
  const own = { id: 'own-' + sha256.slice(0, 12), sha256 };
  const map = analyseForm((await readHwpxContent(bytes)).content, own).map;
  await assert.rejects(inspectMap(bytes, map), { code: 'human-only' });
});

test('fix5.7 numbered labels need a name and a final colon, never a sentence', async () => {
  for (const name of ['1. 장소 :', '2) 회의 일시：', '3. 장 소:']) {
    const src = await synthetic(xmlParagraph(name));
    const { map } = analyseForm(src.content, src);
    const [field] = map.fields;
    assert.equal(field?.action, 'append', name);
    assert.equal(field.label, name.includes('회의') ? '회의일시' : '장소');
    const r = await fillForm({ hwpx: src.hwpx, map, values: { [field.key]: '가온시' } });
    assert.equal(r.changes[0].text, name + ' 가온시');
  }
  for (const before of ['1. 장소', '1. 장소: 가온시', '1. 다음에 정한 장소 :', '2. 위원장이 인정하는 자:', '1. 서명:', '1. 장소를 적으시오:', '3. 납부해야 한다:']) {
    const text = before + ' 면제';
    assert.equal(analyseForm([paragraph(before)]).map.fields.filter(f => f.kind !== 'human').length, 0, before);
    const changes = [{ at: { paragraph: 0 }, key: 'a', action: 'append', before, text }];
    assert.ok(!guardForm({ before: [paragraph(before)], after: [paragraph(text)], changes }).ok, before);
  }
});

test('fix5.8 F0398 accepts a printed abbreviated date and checks the real day', async () => {
  const screening = '‘27. 2. 25.';
  const { changes } = await example('F0398', { screening });
  assert.equal(changes.find(c => c.key === 'screening').text, screening);
  await example('F0398', { deadline: '’28. 2. 29.(화)' });
  await assert.rejects(example('F0398', { screening: '‘27. 2. 29.' }), invalid);
});

test('fix5.9 in a row of date units the suffix on the right names the blank', () => {
  const cells = ['', '년', '', '월', '', '일'].map((s, c) => ({ r: 0, c, rs: 1, cs: 1, content: [paragraph(s)] }));
  const { map } = analyseForm([{ kind: 'table', where: 'body', rows: 1, cols: 6, cells }]);
  assert.equal(map.fields.find(f => f.at.col === 2)?.label, '월');
  assert.equal(map.fields.find(f => f.at.col === 4)?.label, '일');
  assert.ok(!map.fields.some(f => f.at.col === 0));
});

test('fix5.10 braille blank cannot stand for a value or a body', async () => {
  await assert.rejects(example('F0695', { name: '\u2800' }), invalid);
  await assert.rejects(example('F0289', {}, ['\u2800']), invalid);
});

test('fix5.11 added paragraphs keep Hangul words together and the guard rejects any other shape edit', async () => {
  const lines = ['가온시 사무실', '해든군에 알려드리겠습니다.'];
  const { hwpx, map, bytes, before, after, changes } = await example('F0289', {}, lines);
  const { pkg, index } = await inspectMap(hwpx, map);
  const out = await openHwpx(bytes);
  const source = formLayout(pkg, index);
  const result = formLayout(out);
  const layout = { source, result };
  const accepted = () => guardForm({ before, after, changes, layout }).ok;
  const p = elements(out.xml(section), 'p').find(n => n.textContent === lines[1]);
  const id = p.getAttribute('paraPrIDRef');
  const copy = result.styles.get(id);
  assert.equal(elements(copy, 'breakSetting')[0].getAttribute('breakNonLatinWord'), 'BREAK_WORD');
  assert.ok(!source.styles.has(id));
  assert.ok(accepted());
  for (const [key, original] of source.styles) assert.equal(result.styles.get(key).toString(), original.toString());
  for (const target of [result.paragraphs[0].style, id]) {
    const style = result.styles.get(target);
    const settings = elements(style, 'breakSetting')[0];
    const old = settings.getAttribute('breakNonLatinWord');
    settings.setAttribute('breakNonLatinWord', old === 'BREAK_WORD' ? 'KEEP_WORD' : 'BREAK_WORD');
    assert.ok(!accepted());
    settings.setAttribute('breakNonLatinWord', old);
    style.setAttribute('condense', '99');
    assert.ok(!accepted());
    result.styles.set(target, formLayout(out).styles.get(target));
    assert.ok(accepted());
  }
  result.paragraphs[0].style = id;
  assert.ok(!accepted());
});

test('fix5.1 a two-line F0620 title and five 12pt paragraphs do not create a blank final page', async () => {
  const values = { title: '2027년 청사 승강기 정기점검 계획', bureauOrg: '가온시', bureau: '시설국' };
  const lines = Array.from({ length: 5 }, (_, i) => '현장 점검 ' + (i + 1));
  const result = await example('F0620', values, lines);
  assert.equal(result.pages.pages, 1);
  assert.equal(result.pages.ok, true);
  const changes = structuredClone(result.changes);
  const body = changes.find(c => c.action === 'body');
  assert.equal(body.extraBlank, undefined);
  body.extraBlank = true;
  assert.ok(!guardForm({ ...result, changes }).ok);
});

test('fix5.7 public labels cannot open unreviewed lines in a shipped form', async () => {
  const { content } = await distributed('F0547');
  const after = structuredClone(content);
  const label = after.find(b => b.kind === 'p' && /나\.\s*참석위원\s*:/u.test(b.text));
  const at = { paragraph: after.slice(0, after.indexOf(label)).filter(b => b.kind === 'p').length };
  const before = label.text;
  label.text += ' 가온시';
  const changes = [{ key: 'k', at, action: 'append', before, text: label.text }];
  assert.ok(!guardForm({ before: content, after, changes }).ok);
});

test('fix5.7 a filled numbered label below a floating table retains printed order', async () => {
  const table = '<hp:tbl rowCnt="1" colCnt="1" textWrap="TOP_AND_BOTTOM">' +
    '<hp:pos treatAsChar="0" vertRelTo="PARA" vertAlign="TOP" vertOffset="589"/>' +
    '<hp:tr><hp:tc><hp:subList>' + xmlParagraph('식별 항목') + '</hp:subList>' +
    '<hp:cellAddr rowAddr="0" colAddr="0"/><hp:cellSz width="18000" height="1600"/></hp:tc></hp:tr></hp:tbl>';
  const src = await synthetic('<hp:p paraPrIDRef="7"><hp:run charPrIDRef="2">' + table +
    '<hp:t>  2) 증거번호 : </hp:t></hp:run><hp:linesegarray><hp:lineseg textpos="0" vertpos="0" ' +
    'vertsize="1400" textheight="1400" baseline="1190" spacing="1120" horzpos="0" horzsize="35000" ' +
    'flags="393216"/></hp:linesegarray></hp:p>');
  const { map } = analyseForm(src.content, src);
  const label = map.fields.find(f => f.label === '증거번호');
  const result = await fillForm({ hwpx: src.hwpx, map, values: { [label.key]: '가온시' } });
  const { content } = await readHwpxContent(result.bytes);
  assert.equal(content[0].kind, 'table');
  assert.equal(content[1].text, label.expect + '가온시');
  const moved = [content[1], content[0]];
  assert.ok(!guardForm({ before: src.content, after: moved, changes: result.changes }).ok);
});
