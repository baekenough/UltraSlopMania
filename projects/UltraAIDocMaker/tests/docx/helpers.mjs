import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseXml } from '../../skills/ultra-ai-doc-maker/lib/adapters/xml.mjs';
import { readZip, writeZip } from '../../skills/ultra-ai-doc-maker/lib/adapters/zip.mjs';
import { readHwpxContent } from '../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs';
import { readDocxContent } from '../../skills/ultra-ai-doc-maker/lib/docx/content.mjs';
import { hwpxToDocx } from '../../skills/ultra-ai-doc-maker/lib/docx/convert.mjs';
import { compareContent } from '../../skills/ultra-ai-doc-maker/lib/docx/parity.mjs';
import { parseWithKordoc } from './stubs/lib/adapters/kordoc.mjs';

export function fixture(name) {
  return readFileSync(new URL('./fixtures/' + name + '.hwpx', import.meta.url));
}

export function text(entries, name) {
  assert.ok(entries.has(name), name);
  return new TextDecoder('utf-8', { fatal: true }).decode(entries.get(name));
}

export function put(entries, path, content) {
  entries.set(path, new TextEncoder().encode(content));
}

export function paragraph(parts) {
  return '<hp:p paraPrIDRef="0"><hp:run charPrIDRef="0">' + parts + '</hp:run></hp:p>';
}

export function section(body) {
  return '<hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" '
    + 'xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph" '
    + 'xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core">' + body + '</hs:sec>';
}

export function hwpx(body, edit) {
  const entries = readZip(fixture('notice'));
  put(entries, 'Contents/section0.xml', section(body));
  edit?.(entries);
  return writeZip(entries, { stored: ['mimetype'] });
}

export function part(kind, value) {
  const body = paragraph('<hp:t>' + value + '</hp:t>');
  return '<hp:ctrl><hp:' + kind + '><hp:subList>' + body
    + '</hp:subList></hp:' + kind + '></hp:ctrl>';
}

export function table(rows, floating = false) {
  const grid = rows.map((row, r) => {
    const cells = row.map((label, c) => {
      const body = paragraph('<hp:t>' + label + '</hp:t>');
      return '<hp:tc borderFillIDRef="1"><hp:subList>' + body + '</hp:subList>'
        + '<hp:cellAddr rowAddr="' + r + '" colAddr="' + c + '"/>'
        + '<hp:cellSpan rowSpan="1" colSpan="1"/><hp:cellSz width="5000" height="1500"/></hp:tc>';
    });
    return '<hp:tr>' + cells.join('') + '</hp:tr>';
  });
  return '<hp:tbl rowCnt="' + rows.length + '" colCnt="' + rows[0].length + '">'
    + '<hp:pos treatAsChar="' + (floating ? '0' : '1') + '"/>' + grid.join('') + '</hp:tbl>';
}

export function allText(content) {
  return content.map(item => item.kind === 'p' ? item.text
    : item.cells.map(cell => allText(cell.content)).join('')).join('').replace(/\s/gu, '');
}

export async function checkDocx(bytes) {
  const entries = readZip(bytes);
  let count = 0;
  for (const name of entries.keys()) {
    if (!/\.(?:xml|rels)$/i.test(name)) continue;
    assert.ok(parseXml(text(entries, name)).documentElement, name);
    count++;
  }
  assert.ok(count > 0);
  const parsed = await parseWithKordoc(bytes);
  assert.equal(parsed.fileType, 'docx');
  assert.equal(parsed.success, true);
  return { entries, count, parsed };
}

export async function roundTrip(input) {
  const before = await readHwpxContent(input);
  const { bytes, lost } = await hwpxToDocx(input);
  const after = await readDocxContent(bytes);
  assert.deepEqual(lost.filter(item => item.text), []);
  assert.deepEqual(before.unread, []);
  assert.deepEqual(after.unread, []);
  assert.deepEqual(compareContent(before.content, after.content), { equal: true, differences: [] });
  const checked = await checkDocx(bytes);
  return { ...checked, before, after, bytes, lost, document: text(checked.entries, 'word/document.xml') };
}
