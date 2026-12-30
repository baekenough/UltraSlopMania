import assert from 'node:assert/strict';
import { parseXml } from '../../skills/ultra-ai-doc-maker/lib/adapters/xml.mjs';
import { hwpx, put, text } from '../docx/helpers.mjs';

export const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
export const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
export const main = 'word/document.xml';
export const tablePath = 'word/fontTable.xml';
export const tableRels = 'word/_rels/fontTable.xml.rels';

export function styled(id, xml) {
  return xml.replaceAll('charPrIDRef="0"', 'charPrIDRef="' + id + '"');
}

export function source(styles, body, edit) {
  function faces(lang, index) {
    const fonts = styles.map(([hangul, latin = hangul], id) => {
      const name = (index ? latin : hangul).replaceAll('&', '&amp;').replaceAll('"', '&quot;')
        .replaceAll('<', '&lt;').replaceAll('>', '&gt;');
      return '<hh:font id="' + id + '" face="' + name + '"/>';
    });
    return '<hh:fontface lang="' + lang + '" fontCnt="' + fonts.length + '">' + fonts.join('') + '</hh:fontface>';
  }
  const chars = styles.map(([, , bold], id) => '<hh:charPr id="' + id + '" height="1200">'
    + '<hh:fontRef hangul="' + id + '" latin="' + id + '"/>' + (bold ? '<hh:bold/>' : '') + '</hh:charPr>');
  return hwpx(body, entries => {
    const path = 'Contents/header.xml';
    put(entries, path, text(entries, path)
      .replace(/<hh:fontfaces .*?<\/hh:fontfaces>/s, '<hh:fontfaces itemCnt="2">'
        + faces('HANGUL', 0) + faces('LATIN', 1) + '</hh:fontfaces>')
      .replace(/<hh:charProperties .*?<\/hh:charProperties>/s, '<hh:charProperties itemCnt="'
        + chars.length + '">' + chars.join('') + '</hh:charProperties>'));
    edit?.(entries);
  });
}

// Small sfnt directory and table payloads. No installed font is needed.
export function sfnt(label = 'Haedeun', fsType = 0) {
  const os = Buffer.alloc(78);
  os.writeUInt16BE(fsType, 8);
  const head = Buffer.alloc(54);
  head.writeUInt32BE(0x00010000);
  head.writeUInt32BE(0x5f0f3cf5, 12);
  const value = Buffer.from(label, 'utf16le').swap16();
  const name = Buffer.alloc(18 + value.length);
  [0, 1, 18, 3, 1, 0x409, 1, value.length, 0].forEach((n, i) => name.writeUInt16BE(n, i * 2));
  value.copy(name, 18);
  const tables = [['OS/2', os], ['glyf', Buffer.alloc(12)], ['head', head], ['name', name]];
  const directory = Buffer.alloc(12 + tables.length * 16);
  directory.writeUInt32BE(0x00010000);
  directory.writeUInt16BE(tables.length, 4);
  directory.writeUInt16BE(64, 6);
  directory.writeUInt16BE(2, 8);
  const pieces = [directory];
  let offset = directory.length;
  for (const [i, [tag, data]] of tables.entries()) {
    const record = 12 + i * 16;
    directory.write(tag, record);
    directory.writeUInt32BE(offset, record + 8);
    directory.writeUInt32BE(data.length, record + 12);
    const padding = Buffer.alloc((4 - data.length % 4) % 4);
    pieces.push(data, padding);
    offset += data.length + padding.length;
  }
  return Buffer.concat(pieces);
}

export function elements(entries, path, name, ns = word) {
  return Array.from(parseXml(text(entries, path)).getElementsByTagNameNS(ns, name));
}

export function runNames(entries, path) {
  return elements(entries, path, 'rFonts').map(node =>
    ['ascii', 'hAnsi', 'eastAsia', 'cs'].map(attr => node.getAttributeNS(word, attr)));
}

export function declarations(entries) {
  const fonts = elements(entries, tablePath, 'font');
  const byName = new Map(fonts.map(font => [font.getAttributeNS(word, 'name'), font]));
  assert.equal(byName.size, fonts.length);
  const used = new Set();
  for (const path of entries.keys()) {
    if (!/^word\/(?:document|styles|header\d+|footer\d+|footnotes|endnotes)\.xml$/.test(path)) continue;
    for (const name of runNames(entries, path).flat()) if (name) used.add(name);
  }
  assert.deepEqual(new Set(byName.keys()), used);
  return byName;
}
