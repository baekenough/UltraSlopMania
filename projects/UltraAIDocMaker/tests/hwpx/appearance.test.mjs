import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { openRhwp } from '../../skills/ultra-ai-doc-maker/lib/adapters/rhwp.mjs';
import { parseXml } from '../../skills/ultra-ai-doc-maker/lib/adapters/xml.mjs';
import { readZip } from '../../skills/ultra-ai-doc-maker/lib/adapters/zip.mjs';
import { loadDependency, runtimeStatus } from '../../skills/ultra-ai-doc-maker/lib/setup/runtime.mjs';
import { composeHwpx } from '../../skills/ultra-ai-doc-maker/lib/hwpx/compose.mjs';
import { readHwpxContent } from '../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs';
import { checkHwpx } from '../../skills/ultra-ai-doc-maker/lib/hwpx/validate.mjs';
import { hwpxToDocx } from '../../skills/ultra-ai-doc-maker/lib/docx/convert.mjs';
import { readDocxContent } from '../../skills/ultra-ai-doc-maker/lib/docx/content.mjs';
import { compareContent } from '../../skills/ultra-ai-doc-maker/lib/docx/parity.mjs';
import { model, paragraphs, table } from './model.mjs';

function fixture(type) {
  const doc = model(type);
  const item = (level, text) => ({ t: 'item', level, id: text, text });
  doc.body = [
    { t: 'heading', level: 1, id: 'heading', text: '정비 계획' },
    { t: 'para', id: 'intro', text: '가온시 공원을 정비합니다.' },
    item(1, '정비 구역'), item(2, '점검 일정'), item(1, '담당 부서'),
    item(1, '정비 대상'), table(), item(1, '회신 기한'),
    item(1, '결과 통보: 가온시는 점검 결과를 2027. 3. 31.(수)까지 세 기관에 알려드리겠습니다.'),
    item(1, '결과 통보: 다음 일정'),
    { t: 'note', id: 'note', text: '날씨에 따라 바뀔 수 있습니다.' },
  ];
  return doc;
}

function all(node, name) {
  return Array.from(node.getElementsByTagNameNS('*', name));
}

function word(node, tag, attr) {
  return all(node, tag)[0].getAttribute('w:' + attr);
}

function checkCaption(pages, docx) {
  const [caption] = pages.find('정비 내역');
  const [head] = pages.find('장소');
  assert.equal(caption.page, head.page);
  const svg = parseXml(pages.svg(head.page));
  const edges = all(svg, 'line').filter(line =>
    line.getAttribute('x1') === line.getAttribute('x2') &&
    Number(line.getAttribute('y1')) <= head.y && Number(line.getAttribute('y2')) >= head.y);
  const left = Math.min(...edges.map(line => Number(line.getAttribute('x1'))));
  assert.ok(Math.abs(caption.x - left) < 0.2, caption.x + ' vs ' + left);

  const p = all(docx, 'p').find(node => node.textContent === '정비 내역');
  const tbl = p.nextSibling;
  assert.equal(tbl.localName, 'tbl');
  assert.equal(word(tbl, 'jc', 'val'), 'right');
  const width = word(docx, 'pgSz', 'w') - word(docx, 'pgMar', 'left') - word(docx, 'pgMar', 'right');
  const indent = width - word(tbl, 'tblW', 'w');
  // Width and the two page margins are rounded independently in twips.
  assert.ok(Math.abs(word(p, 'ind', 'left') - indent) <= 2);
}

function checkItems(pages, docx) {
  const hits = pages.find('결과 통보:');
  assert.equal(hits.length, 2);
  assert.ok(Math.abs(hits[0].w - hits[1].w) < 0.2, hits.map(hit => hit.w).join(', '));
  const items = all(docx, 'p').filter(p => /결과 통보:|점검 일정|정비 구역/.test(p.textContent));
  assert.equal(items.length, 4);
  for (const p of items) assert.equal(word(p, 'jc', 'val'), 'left');
}

function checkWrapping(bytes, pages) {
  // In Hancom's saved line positions KEEP_WORD permits a break between Hangul
  // syllables. BREAK_WORD moves a word that fits to the next line as a unit.
  const [start] = pages.find('알려드');
  const [word] = pages.find('알려드리겠습니다.');
  assert.equal(word.h, start.h, 'A final syllable must not appear on a line of its own');

  const header = parseXml(new TextDecoder().decode(readZip(bytes).get('Contents/header.xml')));
  const styles = all(header, 'paraPr');
  assert.ok(styles.length > 0);
  for (const style of styles) {
    const [settings] = all(style, 'breakSetting');
    assert.equal(settings.getAttribute('breakNonLatinWord'), 'BREAK_WORD', 'style ' + style.getAttribute('id'));
  }
}

test('Fix6: item layout in HWPX preview and Word', async t => {
  const module = await loadDependency('@rhwp/core');
  const wasm = readFileSync(join(runtimeStatus().dir, 'node_modules/@rhwp/core/rhwp_bg.wasm'));
  const rhwp = await openRhwp({ module, wasm });
  for (const type of ['letter', 'internal', 'announcement', 'minutes', 'report', 'plan', 'press']) {
    const { bytes } = await composeHwpx(fixture(type));
    assert.deepEqual(await checkHwpx(bytes), { ok: true, issues: [] });
    const output = await hwpxToDocx(bytes);
    const docx = parseXml(new TextDecoder().decode(readZip(output.bytes).get('word/document.xml')));
    const pages = rhwp.open(bytes);
    try {
      await t.test(type + ' caption and table edge', () => checkCaption(pages, docx));
      await t.test(type + ' unexpanded item spaces', () => checkItems(pages, docx));
      await t.test('Fix7: ' + type + ' whole Korean words in generated paragraphs', () => checkWrapping(bytes, pages));
    } finally {
      pages.close();
    }
    const source = await readHwpxContent(bytes);
    const result = await readDocxContent(output.bytes);
    assert.ok(compareContent(source, { ...result, lost: output.lost }).equal, type);
  }
});

test('Fix6: separate phone and fax labels without changing literal text', async () => {
  for (const type of ['letter', 'internal']) {
    const doc = model(type);
    doc.body[0].text = '/전송';
    doc.foot.phone = doc.foot.fax = '000-0000-0000';
    const { bytes } = await composeHwpx(doc);
    const output = await hwpxToDocx(bytes);
    for (const reading of [await readHwpxContent(bytes), await readDocxContent(output.bytes)]) {
      const lines = paragraphs(reading.content).filter(Boolean).map(line => line.trim());
      assert.ok(lines.includes('/전송  끝.'));
      assert.deepEqual(lines.slice(lines.lastIndexOf('전화')), ['전화', doc.foot.phone, '팩스', doc.foot.fax, '/', '/']);
    }
  }
});
