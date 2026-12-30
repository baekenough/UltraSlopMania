import * as zlib from 'node:zlib';
import { DocError } from '../core/types.mjs';

const maxEntries = 5000;
const maxBytes = 300_000_000;
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function invalid() {
  throw new DocError('bad-file', '압축 파일 형식이나 내부 경로가 올바르지 않습니다.');
}

function checkSize(count, size) {
  if (count > maxEntries || size > maxBytes) {
    throw new DocError('too-large', '압축 파일 항목이 5,000개를 넘거나 푼 크기가 300 MB를 넘습니다.');
  }
}

function checkName(name) {
  if (!name || /^(?:\/|[a-z]:)|[\\\0]/i.test(name) || name.split('/').includes('..')) invalid();
}

// Earlier Node 20 releases do not provide zlib.crc32.
function checksum(bytes) {
  if (zlib.crc32) return zlib.crc32(bytes);
  let value = -1;
  for (const byte of bytes) {
    value ^= byte;
    for (let i = 0; i < 8; i++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
  }
  return ~value >>> 0;
}

function endOffset(bytes) {
  const start = Math.max(0, bytes.length - 22 - 0xffff);
  for (let i = bytes.length - 22; i >= start; i--) {
    if (bytes.readUInt32LE(i) === 0x06054b50 && i + 22 + bytes.readUInt16LE(i + 20) === bytes.length) {
      return i;
    }
  }
  invalid();
}

// Read the original directory before any path normalisation or decompression.
function directory(bytes) {
  const end = endOffset(bytes);
  const count = bytes.readUInt16LE(end + 10);
  checkSize(count, 0);
  let pos = bytes.readUInt32LE(end + 16);
  const limit = pos;
  if (bytes.readUInt32LE(end + 4) || bytes.readUInt16LE(end + 8) !== count ||
      pos + bytes.readUInt32LE(end + 12) !== end) invalid();

  const records = new Map();
  let total = 0;
  for (let i = 0; i < count; i++) {
    if (bytes.readUInt32LE(pos) !== 0x02014b50) invalid();
    const flags = bytes.readUInt16LE(pos + 8);
    const method = bytes.readUInt16LE(pos + 10);
    const crc = bytes.readUInt32LE(pos + 16);
    const packed = bytes.readUInt32LE(pos + 20);
    const size = bytes.readUInt32LE(pos + 24);
    total += size;
    checkSize(count, total);
    if ((flags & 1) || ![0, 8].includes(method) || bytes.readUInt16LE(pos + 34)) invalid();
    const length = bytes.readUInt16LE(pos + 28);
    const name = utf8.decode(bytes.subarray(pos + 46, pos + 46 + length));
    checkName(name);
    if (records.has(name)) invalid();

    const local = bytes.readUInt32LE(pos + 42);
    if (bytes.readUInt32LE(local) !== 0x04034b50 || bytes.readUInt16LE(local + 6) !== flags ||
        bytes.readUInt16LE(local + 8) !== method || bytes.readUInt16LE(local + 26) !== length ||
        utf8.decode(bytes.subarray(local + 30, local + 30 + length)) !== name) invalid();
    const start = local + 30 + length + bytes.readUInt16LE(local + 28);
    if (start + packed > limit) invalid();
    records.set(name, { start, packed, size, method, crc });
    pos += 46 + length + bytes.readUInt16LE(pos + 30) + bytes.readUInt16LE(pos + 32);
  }
  if (pos !== end) invalid();
  return records;
}

// Count the whole package, including parts not consumed by a particular
// reader. Reject oversized XML from the directory before inflating any part.
function hwpxBudget(records) {
  const parts = new Set();
  let bytes = 0;
  for (const [name, record] of records) {
    if (!/\.(xml|hpf|rdf)$/i.test(name)) continue;
    parts.add(name);
    bytes += record.size;
    if (bytes > 32_000_000) {
      throw new DocError('too-large', 'HWPX의 XML 파일을 합친 크기가 32 MB를 넘습니다.');
    }
  }
  let marks = 0;
  return (name, raw) => {
    if (!parts.has(name)) return;
    for (let i = raw.indexOf(60); i >= 0; i = raw.indexOf(60, i + 1)) {
      if (++marks > 160_000) {
        throw new DocError('too-large', 'HWPX의 전체 XML에서 여는 꺾쇠가 160,000개를 넘습니다.');
      }
    }
  };
}

/**
 * JSZip exposes async loading only. Synchronous package edits also need a hard
 * output ceiling during inflation, even for a forged uncompressed size.
 * @param {Uint8Array} input
 * @param {{hwpx?:boolean}} [options]
 * @returns {Map<string,Uint8Array>}
 */
export function readZip(input, { hwpx = false } = {}) {
  try {
    const bytes = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
    const entries = new Map();
    const records = directory(bytes);
    // The DOCX converter reads the ZIP directly and requires the HWPX header.
    const checkXml = hwpx || records.has('Contents/header.xml') ? hwpxBudget(records) : null;
    for (const [name, record] of records) {
      const { start, packed, size, method, crc } = record;
      const data = bytes.subarray(start, start + packed);
      if (method === 0 && packed !== size) invalid();
      const raw = method === 0 ? Buffer.from(data) : zlib.inflateRawSync(data, { maxOutputLength: size || 1 });
      if (raw.length !== size || checksum(raw) !== crc) invalid();
      checkXml?.(name, raw);
      entries.set(name, new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength));
    }
    return entries;
  } catch (error) {
    if (error instanceof DocError) throw error;
    if (error.code === 'ERR_BUFFER_TOO_LARGE') throw new DocError('too-large', '압축을 푼 크기가 한도를 넘습니다.');
    invalid();
  }
}

function encodeEntry(name, raw, store, offset) {
  checkName(name);
  const path = Buffer.from(name);
  if (path.length > 0xffff) invalid();
  const data = store ? raw : zlib.deflateRawSync(raw);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(0x800, 6); // UTF-8
  local.writeUInt16LE(store ? 0 : 8, 8);
  local.writeUInt16LE(0x21, 12); // DOS epoch
  local.writeUInt32LE(checksum(raw), 14);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(raw.length, 22);
  local.writeUInt16LE(path.length, 26);

  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  local.copy(central, 6, 4);
  if (name.endsWith('/')) central.writeUInt32LE(16, 38);
  central.writeUInt32LE(offset, 42);
  return { local, path, data, central };
}

/** @param {Map<string,Uint8Array>} entries @param {{stored?:Iterable<string>}} [options] */
export function writeZip(entries, { stored = [] } = {}) {
  const uncompressed = new Set(typeof stored === 'string' ? [stored] : stored);
  const files = [];
  const index = [];
  let size = 0;
  let offset = 0;
  let directorySize = 0;
  checkSize(entries.size, 0);
  for (const [name, raw] of entries) {
    size += raw.length;
    checkSize(entries.size, size);
    const store = uncompressed.has(name) || raw.length === 0;
    const { local, path, data, central } = encodeEntry(name, raw, store, offset);
    files.push(local, path, data);
    index.push(central, path);
    offset += local.length + path.length + data.length;
    directorySize += central.length + path.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.size, 8);
  end.writeUInt16LE(entries.size, 10);
  end.writeUInt32LE(directorySize, 12);
  end.writeUInt32LE(offset, 16);
  const result = Buffer.concat([...files, ...index, end]);
  return new Uint8Array(result.buffer, result.byteOffset, result.length);
}
