import test from 'node:test';
import assert from 'node:assert/strict';
import { readHwpxContent } from '../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs';
import { openHwpx } from '../../skills/ultra-ai-doc-maker/lib/hwpx/package.mjs';
import { loadMap, children, inspectMap, addressKey } from '../../skills/ultra-ai-doc-maker/lib/forms/map.mjs';
import { checkFormPages, fillForm } from '../../skills/ultra-ai-doc-maker/lib/forms/fill.mjs';
import { guardForm, formLayout } from '../../skills/ultra-ai-doc-maker/lib/forms/guard.mjs';
import { distributed } from './helpers.mjs';

const section = 'Contents/section0.xml';
const elements = (node, name) => Array.from(node.getElementsByTagNameNS('*', name));

for (const [id, count] of [['F0633', 40], ['F1192', 45]]) {
  test('fix3.2 ' + id + ' a signature pushed beyond the page prevents a final document', async () => {
    const { hwpx } = await distributed(id);
    const map = await loadMap(id);
    const body = Array.from({ length: count }, (_, i) => ({ t: 'para', text: '가온시 점검 항목 ' + i + '입니다.' }));
    const field = map.fields.find(f => f.kind === 'body');
    const small = await fillForm({ hwpx, map, body: body.slice(0, 1) });
    assert.equal(small.pages.ok, true, small.pages.reasons.join());
    const result = await fillForm({ hwpx, map, body });
    assert.equal(result.pages.ok, false);
    const hit = result.pages.overflow.find(o => o.side === 'bottom');
    assert.ok(hit.px > 0);
    assert.equal(hit.field, field.key);
    assert.ok(result.pages.reasons.some(s => s.includes(field.label) && s.includes(hit.px + 'px')));
    assert.deepEqual(await checkFormPages(result.bytes, { map, changes: result.changes }), result.pages);
  });
}

test('fix3.2 F0620 uses prepared empty body paragraphs and detects an extra empty page', async () => {
  const { hwpx, content } = await distributed('F0620');
  const map = await loadMap('F0620');
  const values = { title: '가온대로 보도 정비', disclosure: '공개', bureauOrg: '가온시', bureau: '건설국',
    divisionOrg: '가온시', division: '도로과' };
  const body = [1, 2, 2, 2, 1].map((level, i) => ({ t: 'item', level, text: '보도 정비 계획 ' + (i + 1) }));
  const { bytes, pages, changes } = await fillForm({ hwpx, map, values, body });
  assert.equal(pages.pages, 1);
  assert.equal(pages.ok, true);
  const after = (await readHwpxContent(bytes)).content;
  assert.ok(guardForm({ before: content, after, changes }).ok);
  const pkg = await openHwpx(bytes);
  const xml = pkg.xml(section);
  children(xml.documentElement, 'p').at(-1).setAttribute('pageBreak', '1');
  pkg.setXml(section, xml);
  const empty = await checkFormPages(pkg.save(), { original: hwpx, changes, map });
  assert.deepEqual(empty.emptyPages, [2]);
  assert.equal(empty.ok, false);
  assert.match(empty.reasons.join(), /빈 쪽/u);
});

test('fix3.2 guard limits pagination changes to NONE → CELL for an edited table', async () => {
  const { hwpx, content } = await distributed('F1184');
  const map = await loadMap('F1184');
  const { bytes, changes } = await fillForm({ hwpx, map, values: { request: '가온시' } });
  const { index, pkg } = await inspectMap(hwpx, map);
  const source = formLayout(pkg, index);
  const result = formLayout(await openHwpx(bytes));
  const after = (await readHwpxContent(bytes)).content;
  const verify = () => guardForm({ before: content, after, changes, layout: { source, result } }).ok;
  source.tables[0].pageBreak = 'NONE';
  // The table anchor's original line cache is invalid after the change.
  const anchor = source.wrappers.get('table0');
  result.paragraphs[anchor].lines = '';
  result.tables[0].pageBreak = 'CELL';
  assert.ok(verify());
  result.tables[0].pageBreak = 'TABLE';
  assert.equal(verify(), false);
  result.tables[0].pageBreak = 'CELL';
  result.tables[0].textWrap = 'IN_FRONT_OF_TEXT';
  assert.equal(verify(), false);
});

test('fix3.5 F0289 uses the neighboring 14 point print and F1184 never distributes added text', async () => {
  for (const [id, key] of [['F0289', 'tasks'], ['F1184', 'request']]) {
    const { hwpx } = await distributed(id);
    const map = await loadMap(id);
    const input = id === 'F0289' ? { body: [{ t: 'para', text: '보도 점검' }] } : { values: { request: '보도 점검' } };
    const { bytes } = await fillForm({ hwpx, map, ...input });
    const pkg = await openHwpx(bytes);
    const original = await inspectMap(hwpx, map);
    const before = original.index.nodes.get(addressKey(map.fields.find(f => f.key === key).at)).p;
    const node = elements(pkg.xml(section), 'p').find(n => n.textContent === '보도 점검');
    const header = pkg.xml('Contents/header.xml');
    const style = (tag, ref) => elements(header, tag).find(n => n.getAttribute('id') === ref);
    if (id === 'F0289') {
      const height = p => style('charPr', children(p, 'run')[0].getAttribute('charPrIDRef')).getAttribute('height');
      assert.equal(height(before), '700');
      assert.equal(height(node), '1400');
    } else {
      const align = p => elements(style('paraPr', p.getAttribute('paraPrIDRef')), 'align')[0].getAttribute('horizontal');
      assert.equal(align(before), 'DISTRIBUTE');
      assert.equal(align(node), 'LEFT');
    }
  }
});
