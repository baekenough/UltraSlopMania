import { createHash } from 'node:crypto';
import { parseXml, writeXml } from '../adapters/xml.mjs';
import { readZip, writeZip } from '../adapters/zip.mjs';
import { DocError } from '../core/types.mjs';
import { fontBytes, replacement } from '../fonts/table.mjs';

const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const relationships = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const packageRels = 'http://schemas.openxmlformats.org/package/2006/relationships';
const declaration = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

/** @typedef {{substitute?:import('../fonts/table.mjs').Replacement, weights:Set<string>}} Font */

/** Declaring the document default alone does not require a file until a run inherits it.
 * @param {{font:object, language:object}} defaults @param {boolean} embedFonts */
export function documentFonts(defaults, embedFonts) {
  /** @type {Map<string, Font>} */
  const names = new Map();

  function register(name, weight) {
    const substitute = replacement(name);
    const output = embedFonts && substitute ? substitute.face : name;
    let entry = names.get(output);
    if (!entry) {
      entry = { weights: new Set() };
      names.set(output, entry);
    }
    if (substitute) {
      entry.substitute = substitute;
      if (embedFonts && weight) entry.weights.add(weight);
    }
    return output;
  }

  function mapped(style, weight) {
    const font = style.font ?? defaults.font;
    if (typeof font === 'string') return { ...style, font: register(font, weight) };
    const result = { ...font };
    for (const key of ['ascii', 'hAnsi', 'eastAsia', 'cs']) {
      if (font[key]) result[key] = register(font[key], weight);
    }
    return embedFonts ? { ...style, font: result } : style;
  }

  return {
    names, defaults: mapped(defaults),
    style: style => mapped(style, style.bold ? 'bold' : 'regular'),
  };
}

function invalid() {
  throw new DocError('bad-file', '트루타입 글꼴 파일 형식이 올바르지 않습니다.');
}

function checkFont(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 32) invalid();
  const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (data.readUInt32BE(0) !== 0x00010000 && data.toString('latin1', 0, 4) !== 'true') invalid();
  const end = 12 + 16 * data.readUInt16BE(4);
  if (end > data.length) invalid();
  const tables = new Map();
  for (let i = 12; i < end; i += 16) {
    const tag = data.toString('latin1', i, i + 4);
    const start = data.readUInt32BE(i + 8);
    const length = data.readUInt32BE(i + 12);
    if (tables.has(tag) || start < end || start + length > data.length) invalid();
    tables.set(tag, data.subarray(start, start + length));
  }
  const os = tables.get('OS/2');
  if (!tables.get('glyf')?.length || !os || os.length < 10) invalid();
  const ranges = [...tables.values()].filter(table => table.length).sort((a, b) => a.byteOffset - b.byteOffset);
  for (let i = 1; i < ranges.length; i++) {
    if (ranges[i].byteOffset < ranges[i - 1].byteOffset + ranges[i - 1].length) invalid();
  }
  const fsType = os.readUInt16BE(8);
  if ((fsType & 0x0200) || ((fsType & 0x0002) && !(fsType & 0x000c))) {
    throw new DocError('bad-file', '이 글꼴의 사용 권한으로는 DOCX에 글꼴을 포함할 수 없습니다.');
  }
}

function obfuscate(bytes, weight) {
  const key = createHash('sha256').update(bytes).update(weight).digest().subarray(0, 16);
  const hex = key.toString('hex').toUpperCase();
  const guid = [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)];
  // OOXML applies the GUID in reverse byte order twice. Keep the loader's
  // buffer intact: a one-weight family may use it for both slots.
  const data = new Uint8Array(bytes);
  for (let i = 0; i < 32; i++) data[i] ^= key[15 - i % 16];
  return { key: '{' + guid.join('-') + '}', data };
}

function escape(value) {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll("'", '&apos;')
    .replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function properties(name, substitute) {
  const charset = '<w:charset w:val="81"/>';
  if (!substitute) return charset;
  const { face, latin, generic, panose } = substitute;
  const alt = name === face ? latin : face + ',' + latin;
  const family = generic === 'serif' ? 'roman' : 'swiss';
  return '<w:altName w:val="' + escape(alt) + '"/><w:panose1 w:val="' + panose + '"/>'
    + charset + '<w:family w:val="' + family + '"/><w:pitch w:val="variable"/>';
}

/** @param {Map<string, Font>} names @param {typeof fontBytes} [loadFont] */
export async function fontTable(names, loadFont = fontBytes) {
  const loaded = new Map();
  const files = [];
  let data = declaration + '<w:fonts xmlns:w="' + word + '" xmlns:r="' + relationships + '">';
  for (const [name, { substitute, weights }] of names) {
    data += '<w:font w:name="' + escape(name) + '">' + properties(name, substitute);
    for (const weight of ['regular', 'bold']) {
      if (!weights.has(weight)) continue;
      const file = substitute[weight] ?? substitute.regular;
      if (!loaded.has(file)) {
        const bytes = await loadFont(file);
        checkFont(bytes);
        loaded.set(file, bytes);
      }
      const embedded = obfuscate(loaded.get(file), weight);
      const id = files.push(embedded.data);
      const tag = weight === 'regular' ? 'embedRegular' : 'embedBold';
      data += '<w:' + tag + ' r:id="rId' + id + '" w:fontKey="' + embedded.key + '"/>';
    }
    data += '</w:font>';
  }
  return { table: { path: 'word/fontTable.xml', data: data + '</w:fonts>' }, files };
}

/** docx registers fontTable.xml, its document relationship and the odttf
 * content type. Add the files after packing so they are compressed once.
 * @param {Uint8Array} bytes @param {Uint8Array[]} files */
export function embedFontFiles(bytes, files) {
  const entries = readZip(bytes);
  const encode = new TextEncoder();
  const decode = new TextDecoder();
  const core = 'docProps/core.xml';
  // Packer inserts the wall clock even when the source has no dates.
  // Omit those optional properties and use writeZip's fixed entry dates.
  const props = parseXml(decode.decode(entries.get(core)));
  for (const tag of ['dcterms:created', 'dcterms:modified']) {
    const date = props.getElementsByTagName(tag).item(0);
    if (date) date.parentNode.removeChild(date);
  }
  entries.set(core, encode.encode(writeXml(props)));
  if (files.length) {
    const path = 'word/settings.xml';
    const settings = parseXml(decode.decode(entries.get(path)));
    const tabStop = settings.getElementsByTagNameNS(word, 'defaultTabStop').item(0);
    settings.documentElement.insertBefore(settings.createElementNS(word, 'w:embedTrueTypeFonts'), tabStop);
    entries.set(path, encode.encode(writeXml(settings)));
    let rels = declaration + '<Relationships xmlns="' + packageRels + '">';
    for (const [index, data] of files.entries()) {
      const target = 'fonts/font' + (index + 1) + '.odttf';
      entries.set('word/' + target, data);
      rels += '<Relationship Id="rId' + (index + 1) + '" Type="' + relationships + '/font" Target="' + target + '"/>';
    }
    entries.set('word/_rels/fontTable.xml.rels', encode.encode(rels + '</Relationships>'));
  }
  return writeZip(entries);
}
