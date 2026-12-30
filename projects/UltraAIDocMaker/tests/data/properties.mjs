import { inflateRawSync } from 'node:zlib';
import { parseXml } from '../../skills/ultra-ai-doc-maker/lib/adapters/xml.mjs';
import { readZip } from '../../skills/ultra-ai-doc-maker/lib/adapters/zip.mjs';

// Diagnostics must never interpolate document data.
function requireClean(valid, code) {
  if (!valid) throw new Error(code);
}

/** @param {Buffer} bytes */
function words(bytes) {
  return Array.from({ length: bytes.length / 4 }, (_, i) => bytes.readUInt32LE(i * 4));
}

/** @param {Buffer} data @param {number[]} allocation @param {number} size @param {number} first */
function chain(data, allocation, size, first) {
  const seen = new Set();
  const chunks = [];
  for (let index = first; index !== 0xfffffffe; index = allocation[index]) {
    const end = (index + 1) * size;
    requireClean(index < allocation.length && !seen.has(index) && end <= data.length, 'OLE chain');
    seen.add(index);
    chunks.push(data.subarray(end - size, end));
  }
  return Buffer.concat(chunks);
}

/** The published forms use small CFB containers with an inline DIFAT.
 * @param {Buffer} bytes @param {boolean} [checkFree] */
export function oleStreams(bytes, checkFree = false) {
  requireClean(bytes.subarray(0, 8).toString('hex') === 'd0cf11e0a1b11ae1', 'OLE header');
  const size = 2 ** bytes.readUInt16LE(30);
  const small = 2 ** bytes.readUInt16LE(32);
  const count = bytes.readUInt32LE(44);
  requireClean(size === 512 && small === 64 && count <= 109 && !bytes.readUInt32LE(72), 'OLE layout');
  const data = bytes.subarray(size);
  const sectors = words(bytes.subarray(76, 76 + count * 4));
  const fat = sectors.flatMap(i => words(data.subarray(i * size, (i + 1) * size)));
  if (checkFree) {
    for (let i = 0; (i + 1) * size <= data.length; i++) {
      if (fat[i] === 0xffffffff) {
        requireClean(!data.subarray(i * size, (i + 1) * size).some(Boolean), 'OLE released sector');
      }
    }
  }
  const directory = chain(data, fat, size, bytes.readUInt32LE(48));
  const miniFat = words(chain(data, fat, size, bytes.readUInt32LE(60)));
  const miniStream = chain(data, fat, size, directory.readUInt32LE(116));
  const streams = new Map();
  for (let p = 0; p < directory.length; p += 128) {
    if (directory[p + 66] !== 2) continue;
    const length = directory.readUInt16LE(p + 64);
    requireClean(length >= 2 && length <= 64, 'OLE directory');
    const key = directory.toString('utf16le', p, p + length - 2);
    const start = directory.readUInt32LE(p + 116);
    const bytesUsed = Number(directory.readBigUInt64LE(p + 120));
    const payload = bytesUsed < bytes.readUInt32LE(56)
      ? chain(miniStream, miniFat, small, start) : chain(data, fat, size, start);
    requireClean(bytesUsed <= payload.length && !streams.has(key), 'OLE stream');
    streams.set(key, payload.subarray(0, bytesUsed));
  }
  return streams;
}

/** @param {Buffer} stream */
export function summarySlots(stream) {
  requireClean(stream?.readUInt32LE(24) === 1, 'HwpSummaryInformation');
  const section = stream.readUInt32LE(44);
  const count = stream.readUInt32LE(section + 4);
  const entries = [];
  for (let i = 0; i < count; i++) {
    const entry = section + 8 + 8 * i;
    entries.push({ id: stream.readUInt32LE(entry), offset: section + stream.readUInt32LE(entry + 4) });
  }
  entries.sort((a, b) => a.offset - b.offset);
  return entries.map((entry, i) => ({
    ...entry, end: entries[i + 1]?.offset ?? section + stream.readUInt32LE(section),
  }));
}

/** @param {Buffer} bytes @param {Set<string>} markers */
function checkResidue(bytes, markers) {
  const path = /[/\\](?:users|home|documents and settings|사용자)[/\\][^/\\\0\r\n]+/iu;
  const texts = [bytes.toString(), bytes.toString('utf16le'), bytes.toString('utf16le', 1)];
  if (markers.size) texts.push(new TextDecoder('euc-kr').decode(bytes));
  for (const text of texts) {
    const decoded = text.replace(/%([a-f0-9]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
    requireClean(!path.test(decoded), 'User directory');
    if (markers.size) {
      const normalized = text.normalize('NFC');
      for (const marker of markers) requireClean(!normalized.includes(marker), 'Identity residue');
    }
  }
}

/** @param {Buffer} bytes @param {Set<string>} markers */
function inspectHwp(bytes, markers) {
  const streams = oleStreams(bytes, true);
  const summary = streams.get('\u0005HwpSummaryInformation');
  const slots = summarySlots(summary);
  for (const id of [4, 8]) {
    const match = slots.filter(item => item.id === id);
    const label = id === 4 ? 'author' : 'last saved by';
    requireClean(match.length === 1, label);
    const { offset, end } = match[0];
    requireClean(summary.readUInt32LE(offset) === 31 && summary.readUInt32LE(offset + 4) === 1, label);
    requireClean(end >= offset + 10 && end <= summary.length, label);
    requireClean(!summary.subarray(offset + 8, end).some(Boolean), label);
  }
  const link = streams.get('_LinkDoc');
  requireClean(link?.length === 524 && !link.subarray(0, 520).some(Boolean), '_LinkDoc');
  requireClean(streams.get('FileHeader')?.readUInt32LE(36) === 1, 'HWP file flags');
  requireClean(streams.has('DocInfo') && streams.has('Section0'), 'HWP content');
  for (const [name, stream] of streams) {
    requireClean(!/history|versionlog|comment|trackchange|revision|author/i.test(name), 'HWP history');
    checkResidue(stream, markers);
    if (/^(DocInfo|Section\d+|DefaultJScript|JScriptVersion|BIN\d+\.bmp)$/i.test(name)) {
      checkResidue(inflateRawSync(stream, { maxOutputLength: 20_000_000 }), markers);
    }
  }
}

const identity = /^(?:creator|author|lastsaved?by|lastmodifiedby|modifiedby|editor|username|writer)$/i;

/** @param {Buffer} bytes @param {Set<string>} markers */
function inspectHwpx(bytes, markers) {
  const entries = readZip(bytes);
  const found = [];
  for (const [name, raw] of entries) {
    requireClean(!/history|comment|trackchange|revision|author/i.test(name), 'HWPX history');
    const data = Buffer.from(raw);
    checkResidue(data, markers);
    if (!/\.(xml|rdf|hpf)$/i.test(name)) continue;
    const xml = parseXml(data.toString());
    for (const element of Array.from(xml.getElementsByTagName('*'))) {
      const tag = element.localName;
      const key = tag === 'meta' ? element.getAttribute('name') : tag;
      if (identity.test(key)) {
        requireClean(!element.textContent && !element.getAttribute('value'), 'HWPX author');
        if (tag === 'meta') requireClean(['text', '', null].includes(element.getAttribute('content')), 'HWPX value');
        if (name === 'Contents/content.hpf') found.push(key.toLowerCase());
      }
      requireClean(!/^(?:comment|memo|trackchange|revision|history)$/i.test(tag), 'HWPX comment');
      for (const attr of Array.from(element.attributes)) {
        if (identity.test(attr.localName)) requireClean(!attr.value, 'HWPX identity attribute');
        if (attr.localName === 'user') {
          const metric = ['fontRef', 'relSz', 'offset', 'ratio', 'spacing'].includes(tag);
          requireClean(metric && /^-?\d+$/.test(attr.value), 'HWPX numeric user setting');
        }
      }
    }
  }
  requireClean(found.sort().join(',') === 'creator,lastsaveby', 'HWPX metadata');
}

/** @param {Buffer} bytes @param {string} format @param {Set<string>} [markers] */
export function checkProperties(bytes, format, markers = new Set()) {
  checkResidue(bytes, markers);
  if (format === 'hwp') inspectHwp(bytes, markers);
  else if (format === 'hwpx') inspectHwpx(bytes, markers);
  else throw new Error('Unexpected form format');
}
