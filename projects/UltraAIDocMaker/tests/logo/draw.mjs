// Marks drawn for the tests. No picture of a real institution is used.
import { crc32 as builtin, deflateSync } from 'node:zlib';

function slowCrc(bytes) {
  let value = 0xffffffff;
  for (const byte of bytes) {
    value ^= byte;
    for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  }
  return (value ^ 0xffffffff) >>> 0;
}
const crc = bytes => builtin ? builtin(bytes) : slowCrc(bytes);

export function chunk(type, data = Buffer.alloc(0)) {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const head = Buffer.alloc(4);
  const tail = Buffer.alloc(4);
  head.writeUInt32BE(data.length);
  tail.writeUInt32BE(crc(body));
  return Buffer.concat([head, body, tail]);
}

export const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function header({ width, height, depth = 8, color = 6, interlaced = 0 }) {
  const data = Buffer.alloc(13);
  data.writeUInt32BE(width, 0);
  data.writeUInt32BE(height, 4);
  data.set([depth, color, 0, 0, interlaced], 8);
  return chunk('IHDR', data);
}

// A blue ring on a transparent ground.
export function pixels(width, height) {
  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const r = Math.hypot((x + 0.5) / width - 0.5, (y + 0.5) / height - 0.5);
      if (r < 0.48 && r > 0.25) raw.set([28, 95, 168, 255], y * (1 + width * 4) + 1 + x * 4);
    }
  }
  return raw;
}

export function png({ width = 300, height = 300, extra = [], after = [], data, ...rest } = {}) {
  return Buffer.concat([signature, header({ width, height, ...rest }), ...extra,
    ...(data ?? [chunk('IDAT', deflateSync(pixels(width, height)))]), ...after, chunk('IEND')]);
}

export function segment(marker, data) {
  const head = Buffer.from([0xff, marker, 0, 0]);
  head.writeUInt16BE(data.length + 2, 2);
  return Buffer.concat([head, Buffer.from(data)]);
}

const quantization = segment(0xdb, [0, ...Array(64).fill(8)]);
// Two DC codes (difference 0, or 7 bits) and one AC code (end of block).
const dcTable = segment(0xc4, [0x00, 0, 2, ...Array(14).fill(0), 0, 7]);
const acTable = segment(0xc4, [0x10, 0, 1, ...Array(14).fill(0), 0]);
const jfif = segment(0xe0, [0x4a, 0x46, 0x49, 0x46, 0, 1, 2, 1, 0, 72, 0, 72, 0, 0]);

function frame(width, height, components, marker = 0xc0) {
  return segment(marker, [8, height >> 8, height & 255, width >> 8, width & 255, components,
    ...Array.from({ length: components }, (_, i) => [i + 1, 0x11, 0]).flat()]);
}

export function scan(width, height, components = 3) {
  const blocks = Math.ceil(width / 8) * Math.ceil(height / 8) * components;
  let bits = '011100100' + '00';
  for (let i = 1; i < blocks; i++) bits += '0000';
  bits += '1'.repeat((8 - bits.length % 8) % 8);
  const data = bits.match(/.{8}/g).map(byte => Number.parseInt(byte, 2)).flatMap(byte => byte === 255 ? [255, 0] : [byte]);
  const parts = Array.from({ length: components }, (_, i) => [i + 1, 0]).flat();
  return Buffer.concat([segment(0xda, [components, ...parts, 0, 63, 0]), Buffer.from(data)]);
}

export function jpeg({ width = 200, height = 120, components = 3, extra = [], marker, scans = 1, after = [] } = {}) {
  return Buffer.concat([Buffer.from([0xff, 0xd8]), jfif, ...extra, quantization, dcTable, acTable,
    frame(width, height, components, marker), ...Array(scans).fill(scan(width, height, components)),
    Buffer.from([0xff, 0xd9]), ...after]);
}

export function exif(orientation) {
  const data = Buffer.alloc(32);
  data.write('Exif\0\0MM\0*', 'latin1');
  data.writeUInt32BE(8, 10);
  data.writeUInt16BE(1, 14);
  data.writeUInt16BE(0x112, 16);
  data.writeUInt16BE(3, 18);
  data.writeUInt32BE(1, 20);
  data.writeUInt16BE(orientation, 24);
  return segment(0xe1, data);
}

/** Small seeded generator, so that a failure can be repeated. */
export function random(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
