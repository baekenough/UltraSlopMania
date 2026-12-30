import { constants, deflateSync, inflateSync } from 'node:zlib';
import { DocError } from '../core/types.mjs';

/** @typedef {{type:'png', width:number, height:number, bytes:Uint8Array, hint:string|null}} Picture */

export const maxPictureBytes = 1_000_000;
const maxRaw = 68_000_000;
const maxSide = 1600;
const profileHint = '색상 프로필을 제거해 원본과 색이 조금 다를 수 있습니다.';
const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function bad(message = '그림 파일이 손상되었습니다. 원본에서 다시 저장해 주십시오.') {
  return new DocError('bad-file', message);
}

function large(message = '로고 파일은 1MB까지 등록할 수 있습니다. 크기를 줄여 주십시오.') {
  return new DocError('too-large', message);
}

function checkDimensions(width, height) {
  if (width < 64 || height < 64) throw bad('그림이 너무 작습니다. 가로와 세로가 64픽셀 이상이어야 합니다.');
  if (width > 4096 || height > 4096) throw large('그림의 가로와 세로는 4,096픽셀까지 허용합니다.');
  if (width > height * 10 || height > width * 10) throw bad('가로와 세로의 비율이 10배를 넘는 그림은 쓸 수 없습니다.');
}

const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let bit = 0; bit < 8; bit++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});

function crc(bytes) {
  let value = 0xffffffff;
  for (const byte of bytes) value = crcTable[(value ^ byte) & 0xff] ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const result = Buffer.alloc(data.length + 12);
  result.writeUInt32BE(data.length, 0);
  result.write(type, 4, 'latin1');
  result.set(data, 8);
  result.writeUInt32BE(crc(result.subarray(4, data.length + 8)), data.length + 8);
  return result;
}

const depths = new Map([[0, [1, 2, 4, 8, 16]], [2, [8, 16]], [3, [1, 2, 4, 8]], [4, [8, 16]], [6, [8, 16]]]);
const channels = new Map([[0, 1], [2, 3], [3, 1], [4, 2], [6, 4]]);

function pngHeader(data) {
  if (data.length !== 13) throw bad();
  const header = {
    width: data.readUInt32BE(0), height: data.readUInt32BE(4),
    depth: data[8], color: data[9], interlaced: data[12] === 1,
  };
  if (!depths.get(header.color)?.includes(header.depth) || data[10] || data[11] || data[12] > 1) throw bad();
  checkDimensions(header.width, header.height);
  return header;
}

// The boundary between either decoder and the writer is straight-alpha RGBA8.
// No chunk, table, compressed stream or file identifier crosses it.
function raster(width, height, hint = null) {
  return { width, height, hint, pixels: new Uint8Array(width * height * 4) };
}

function checkOrientation(tiff) {
  const order = tiff.toString('latin1', 0, 2);
  if (tiff.length < 8 || !['II', 'MM'].includes(order)) return;
  const word = at => order === 'II' ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at);
  const start = order === 'II' ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4);
  if (start + 2 > tiff.length) return;
  const end = start + 2 + word(start) * 12;
  for (let at = start + 2; at < end && at + 12 <= tiff.length; at += 12) {
    if (word(at) === 0x112 && word(at + 8) !== 1) {
      throw bad('사진이 돌아간 상태로 저장되어 있습니다. 바로 세워 저장한 파일을 써 주십시오.');
    }
  }
}

// Profile data are discarded. Only a recognised ICC description suppresses
// the warning. Do not interpret arbitrary strings in other tags as a profile.
function isSrgb(profile) {
  if (profile.length < 132 || profile.toString('ascii', 36, 40) !== 'acsp') return false;
  const count = profile.readUInt32BE(128);
  if (132 + count * 12 > profile.length) return false;
  for (let i = 0; i < count; i++) {
    const tag = 132 + i * 12;
    if (profile.toString('ascii', tag, tag + 4) !== 'desc') continue;
    const at = profile.readUInt32BE(tag + 4);
    const data = profile.subarray(at, at + profile.readUInt32BE(tag + 8));
    if (data.length < 12) return false;
    const type = data.toString('ascii', 0, 4);
    let label;
    if (type === 'desc') label = data.toString('latin1', 12, 12 + data.readUInt32BE(8));
    if (type === 'mluc' && data.length >= 28 && data.readUInt32BE(8)) {
      const offset = data.readUInt32BE(24);
      label = data.toString('latin1', offset, offset + data.readUInt32BE(20)).replaceAll('\0', '');
    }
    return /^sRGB\b/i.test(label ?? '');
  }
  return false;
}

function pngProfile(data) {
  const at = data.indexOf(0);
  if (at > 0 && at <= 79 && data[at + 1] === 0) {
    try {
      if (isSrgb(inflateSync(data.subarray(at + 2), { maxOutputLength: maxPictureBytes }))) return null;
    } catch {
      // Even an unreadable profile is discarded, with a warning.
    }
  }
  return profileHint;
}

function readChunks(bytes) {
  const found = { data: [] };
  let previous = '';
  for (let at = 8; at < bytes.length;) {
    if (at + 12 > bytes.length) throw bad();
    const length = bytes.readUInt32BE(at);
    const end = at + 12 + length;
    if (end > bytes.length) throw bad();
    const type = bytes.toString('latin1', at + 4, at + 8);
    if (!/^[A-Za-z]{4}$/.test(type) || crc(bytes.subarray(at + 4, end - 4)) !== bytes.readUInt32BE(end - 4)) throw bad();
    const data = bytes.subarray(at + 8, end - 4);
    if (!found.IHDR && type !== 'IHDR') throw bad();
    if (type === 'IEND') {
      if (length || end !== bytes.length || !found.data.length) throw bad();
      return found;
    }
    if (type === 'acTL') throw bad('움직이는 그림은 쓸 수 없습니다. 멈춘 그림으로 저장해 주십시오.');
    if (type === 'IDAT') {
      if (found.data.length && previous !== 'IDAT') throw bad();
      found.data.push(data);
    } else if (['IHDR', 'PLTE', 'tRNS', 'gAMA', 'sRGB', 'iCCP'].includes(type)) {
      if (found[type] || found.data.length || (type === 'PLTE' && found.tRNS)) throw bad();
      if (type === 'gAMA' && (length !== 4 || !data.readUInt32BE(0))) throw bad();
      if (type === 'sRGB' && (length !== 1 || data[0] > 3)) throw bad();
      found[type] = data;
    } else if (type === 'eXIf') {
      checkOrientation(data);
    } else if (/^[A-Z]/.test(type)) {
      throw bad();
    }
    previous = type;
    at = end;
  }
  throw bad();
}

function checkPalette(palette, transparency, { color, depth }) {
  if (color === 3 ? !palette : palette && ![2, 6].includes(color)) throw bad();
  if (palette && (!palette.length || palette.length % 3 || palette.length > 768)) throw bad();
  const colors = palette ? palette.length / 3 : 0;
  if (color === 3 && colors > 2 ** depth) throw bad();
  if (!transparency) return;
  if (color === 3) {
    if (!transparency.length || transparency.length > colors) throw bad();
  } else {
    if (transparency.length !== (color === 0 ? 2 : color === 2 ? 6 : -1)) throw bad();
    for (let i = 0; i < transparency.length; i += 2) if (transparency.readUInt16BE(i) >= 2 ** depth) throw bad();
  }
}

// Paeth depends only on the differences to the upper-left neighbour.
// Cache the predicted difference modulo 256 for every pair in -255..255.
let paeth;
function paethTable() {
  const table = new Uint8Array(511 * 511);
  for (let a = -255; a <= 255; a++) {
    for (let b = -255; b <= 255; b++) {
      const da = Math.abs(b), db = Math.abs(a), dc = Math.abs(a + b);
      table[(a + 255) * 511 + b + 255] = da <= db && da <= dc ? a : db <= dc ? b : 0;
    }
  }
  return table;
}

// Undo one scanline in place. Above the first row of each pass is a row of zeros.
function unfilter(raw, start, length, stride, first, zero) {
  const filter = raw[start - 1];
  if (filter > 4) throw bad();
  if (!filter || (filter === 2 && first)) return;
  const prev = start - length - 1;
  // With a zero residual Paeth reproduces the previous line exactly:
  // left equals upper-left at every step. This is common in large marks.
  if (filter >= 2 && raw.compare(zero, 0, length, start, start + length) === 0) {
    if (first) return;
    if (filter !== 3) {
      raw.copy(raw, start, prev, prev + length);
      return;
    }
    if (raw.compare(zero, 0, length, prev, prev + length) === 0) return;
  }
  if (filter === 1 || (first && filter === 4)) {
    for (let i = start + stride; i < start + length; i++) raw[i] += raw[i - stride];
    return;
  }
  if (filter === 2) {
    for (let j = 0; j < length; j++) raw[start + j] += raw[prev + j];
    return;
  }
  if (filter === 3 && first) {
    for (let i = start + stride; i < start + length; i++) raw[i] += raw[i - stride] >> 1;
    return;
  }
  // At the left edge Paeth predicts Up and Average predicts half of Up.
  const shift = filter === 3 ? 1 : 0;
  for (let j = 0; j < stride; j++) raw[start + j] += raw[prev + j] >> shift;
  if (filter === 3) {
    for (let i = stride; i < length; i++) raw[start + i] += (raw[start + i - stride] + raw[prev + i]) >> 1;
  } else {
    paeth ??= paethTable();
    for (let i = stride; i < length; i++) {
      const a = raw[start + i - stride], b = raw[prev + i], c = raw[prev + i - stride];
      raw[start + i] += c + paeth[(a - c + 255) * 511 + (b - c + 255)];
    }
  }
}

// Use an 8.8 gamma exponent and 12 fractional bits between transfer
// functions, as in the ImageIO colour transform. Keep native samples for
// transparency comparisons, and never apply a colour curve to alpha.
const fixed12 = x => Math.round(x * 4096) / 4096;

function colorMap(depth, gamma) {
  const max = (1 << depth) - 1;
  const table = new Uint8Array(max + 1);
  const exponent = gamma && gamma !== 45455 ? Math.max(1, Math.round(25_600_000 / gamma)) / 256 : 0;
  for (let i = 0; i <= max; i++) {
    let v = i / max;
    if (exponent) {
      const linear = fixed12(fixed12(v) ** exponent);
      v = fixed12(linear <= 0.0031308 ? 12.92 * linear : 1.055 * linear ** (1 / 2.4) - 0.055);
    }
    table[i] = Math.round(v * 255);
  }
  return table;
}

function pngRow(row, pixels, start, pass, format) {
  const { color, depth, map, palette, alpha, key } = format;
  const step = depth === 16 ? 2 : 1;
  const mask = (1 << depth) - 1;
  let at = 0;
  for (let x = 0, dst = start; x < pass.columns; x++, dst += 4 * pass.dx) {
    let r, g, b;
    if (depth < 8) r = (row[(x * depth) >> 3] >> (8 - depth - ((x * depth) & 7))) & mask;
    else r = step === 2 ? row[at] * 256 + row[at + 1] : row[at];
    at += step;
    if (color === 3) {
      if (r * 3 >= palette.length) throw bad();
      pixels[dst] = map[palette[3 * r]];
      pixels[dst + 1] = map[palette[3 * r + 1]];
      pixels[dst + 2] = map[palette[3 * r + 2]];
      pixels[dst + 3] = alpha?.[r] ?? 255;
      continue;
    }
    if (color === 2 || color === 6) {
      g = step === 2 ? row[at] * 256 + row[at + 1] : row[at];
      at += step;
      b = step === 2 ? row[at] * 256 + row[at + 1] : row[at];
      at += step;
    } else {
      g = b = r;
    }
    pixels[dst] = map[r];
    pixels[dst + 1] = map[g];
    pixels[dst + 2] = map[b];
    if (color === 4 || color === 6) {
      pixels[dst + 3] = step === 2 ? Math.round((row[at] * 256 + row[at + 1]) / 257) : row[at];
      at += step;
    } else {
      // tRNS matches original samples before gamma conversion or reduction to 8 bits.
      pixels[dst + 3] = key && r === key[0] && (color === 0 || (g === key[1] && b === key[2])) ? 0 : 255;
    }
  }
}

function decodePng(bytes) {
  const { IHDR, PLTE, tRNS, data, gAMA, sRGB, iCCP } = readChunks(bytes);
  const header = pngHeader(IHDR);
  const { width, height, color, depth, interlaced } = header;
  checkPalette(PLTE, tRNS, header);
  const bits = channels.get(color) * depth;
  const grid = interlaced
    ? [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]]
    : [[0, 0, 1, 1]];
  const layout = grid.map(([x, y, dx, dy]) => {
    const columns = Math.ceil((width - x) / dx);
    return { x, y, dx, dy, columns, rows: Math.ceil((height - y) / dy), length: Math.ceil(columns * bits / 8) };
  });
  const size = layout.reduce((sum, pass) => sum + (1 + pass.length) * pass.rows, 0);
  if (size > maxRaw) throw large('PNG 압축을 푼 데이터는 68MB까지 처리할 수 있습니다. 크기나 비트 깊이를 줄여 주십시오.');
  let raw;
  try {
    raw = inflateSync(Buffer.concat(data), { maxOutputLength: size });
  } catch {
    throw bad();
  }
  if (raw.length !== size) throw bad();
  const gamma = sRGB || iCCP ? 0 : gAMA?.readUInt32BE(0);
  const direct = depth === 8 && color === 6 && (!gamma || gamma === 45455);
  const hint = iCCP ? pngProfile(iCCP) : null;
  const zero = Buffer.alloc(Math.ceil(width * bits / 8));
  // Straight RGBA8 can reuse the bounded inflate buffer. Keep the previous
  // row intact for prediction until all rows have been unfiltered.
  if (direct && !interlaced) {
    const n = width * 4;
    for (let y = 0; y < height; y++) unfilter(raw, y * (n + 1) + 1, n, 4, !y, zero);
    for (let y = 0; y < height; y++) raw.copyWithin(y * n, y * (n + 1) + 1, (y + 1) * (n + 1));
    return { width, height, hint, pixels: raw.subarray(0, n * height) };
  }
  const map = colorMap(color === 3 ? 8 : depth, gamma);
  const format = { color, depth, map, palette: PLTE, alpha: tRNS };
  if (tRNS && color !== 3) format.key = Array.from({ length: tRNS.length / 2 }, (_, i) => tRNS.readUInt16BE(i * 2));
  const image = raster(width, height, hint);
  let at = 1;
  for (const pass of layout) {
    for (let r = 0; r < pass.rows; r++, at += pass.length + 1) {
      unfilter(raw, at, pass.length, Math.ceil(bits / 8), !r, zero);
      const start = 4 * ((pass.y + r * pass.dy) * width + pass.x);
      const row = raw.subarray(at, at + pass.length);
      if (direct && pass.dx === 1) image.pixels.set(row, start);
      else pngRow(row, image.pixels, start, pass, format);
    }
  }
  return image;
}

// JPEG, 8-bit Huffman DCT. Values in a segment are in zigzag order;
// coefficients and quantisation tables in memory are in spatial frequency order.
const zigzag = [
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5,
  12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
  35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51,
  58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
];

function frameOf(data, marker) {
  const count = data[5];
  if (data[0] !== 8 || data.length !== 6 + 3 * count) throw bad();
  if (count !== 1 && count !== 3) throw bad('인쇄용 CMYK 그림은 쓸 수 없습니다. RGB로 저장해 주십시오.');
  const width = data.readUInt16BE(3);
  const height = data.readUInt16BE(1);
  checkDimensions(width, height);
  const planes = [];
  for (let i = 6; i < data.length; i += 3) {
    const id = data[i], h = data[i + 1] >> 4, v = data[i + 1] & 15, table = data[i + 2];
    if (!h || !v || h > 4 || v > 4 || table > 3 || planes.some(p => p.id === id)) throw bad();
    planes.push({ id, h: count === 1 ? 1 : h, v: count === 1 ? 1 : v, table, levels: new Int8Array(64).fill(-1) });
  }
  const maxH = Math.max(...planes.map(p => p.h)), maxV = Math.max(...planes.map(p => p.v));
  if (planes.reduce((sum, p) => sum + p.h * p.v, 0) > 10) throw bad();
  const cols = Math.ceil(width / (8 * maxH)), rows = Math.ceil(height / (8 * maxV));
  for (const p of planes) {
    if (maxH % p.h || maxV % p.v) throw bad();
    p.dx = maxH / p.h;
    p.dy = maxV / p.v;
    p.width = Math.ceil(width / p.dx);
    p.height = Math.ceil(height / p.dy);
    p.stride = cols * p.h;
    p.blocks = p.stride * rows * p.v;
  }
  return { width, height, cols, rows, planes, progressive: marker === 0xc2, baseline: marker === 0xc0 };
}

function huffman(data, at, ac) {
  if (at + 16 > data.length) throw bad();
  // Canonical codes of each length form a half-open interval. All ones
  // must remain available for the fill bits at a marker boundary.
  const limit = new Int32Array(16), offset = new Int32Array(16);
  let count = 0, code = 0;
  for (let i = 0; i < 16; i++) {
    offset[i] = count - code;
    const n = data[at++];
    count += n;
    limit[i] = code + n;
    if (limit[i] >= 2 ** (i + 1)) throw bad();
    code = limit[i] * 2;
  }
  if (!count || count > 256 || at + count > data.length) throw bad();
  const values = data.subarray(at, at + count);
  const seen = new Uint8Array(256);
  for (const value of values) {
    if (seen[value] || (ac ? (value & 15) > 10 : value > 11)) throw bad();
    seen[value] = 1;
  }
  return { limit, offset, values };
}

function defineTables(state, data, quantization) {
  if (!data.length) throw bad();
  let at = 0;
  while (at < data.length) {
    const kind = data[at] >> 4, id = data[at++] & 15;
    if (kind > 1 || id > 3) throw bad();
    const key = quantization ? id : 4 + 4 * kind + id;
    if (state.pending.has(key)) throw bad();
    state.pending.add(key);
    if (quantization) {
      if (at + 64 * (1 + kind) > data.length) throw bad();
      const values = new Uint16Array(64);
      for (const index of zigzag) {
        const q = kind ? data.readUInt16BE(at) : data[at];
        if (!q) throw bad();
        values[index] = q;
        at += 1 + kind;
      }
      state.quant[id] = { values, wide: Boolean(kind) };
    } else {
      const table = huffman(data, at, kind);
      at += 16 + table.values.length;
      (kind ? state.ac : state.dc)[id] = table;
    }
  }
}

class Entropy {
  constructor(bytes, at) {
    this.bytes = bytes;
    this.at = at;
    this.left = 0;
    this.byte = 0;
    this.eob = 0;
  }

  bit() {
    if (!this.left) {
      const next = this.bytes[this.at++];
      if (next === undefined || (next === 255 && this.bytes[this.at++] !== 0)) throw bad();
      this.byte = next;
      this.left = 8;
    }
    return (this.byte >> --this.left) & 1;
  }

  read(n) {
    let value = 0;
    for (let i = 0; i < n; i++) value = (value << 1) | this.bit();
    return value;
  }

  signed(n) {
    if (!n) return 0;
    const value = this.read(n);
    return value >= (1 << (n - 1)) ? value : value + 1 - (1 << n);
  }

  symbol(table) {
    let code = 0;
    for (let i = 0; i < 16; i++) {
      code = (code << 1) | this.bit();
      if (code < table.limit[i]) return table.values[code + table.offset[i]];
    }
    throw bad();
  }

  finish(restart) {
    const mask = (1 << this.left) - 1;
    if (this.eob || (this.byte & mask) !== mask || this.bytes[this.at] !== 255) throw bad();
    this.left = 0;
    if (restart !== undefined) {
      while (this.bytes[this.at] === 255) this.at++;
      if (this.bytes[this.at++] !== 0xd0 + (restart % 8)) throw bad();
    }
  }
}

function scanOf(state, data) {
  const { planes, progressive, baseline } = state.frame;
  const count = data[0];
  if (!count || count > planes.length || data.length !== 4 + 2 * count) throw bad();
  const start = data.at(-3), end = data.at(-2), high = data.at(-1) >> 4, low = data.at(-1) & 15;
  if (baseline && (state.quant.some(q => q.wide) || state.dc.length > 2 || state.ac.length > 2)) throw bad();
  if (!progressive) {
    if (start || end !== 63 || high || low) throw bad();
    // Progressive EOB runs have no meaning in a sequential Huffman table.
    for (const table of state.ac) {
      if (table?.values.some(v => !(v & 15) && v !== 0 && v !== 0xf0)) throw bad();
    }
  } else if (end > 63 || start > end || (start ? count !== 1 : end !== 0) ||
      low > 13 || (high && high !== low + 1)) throw bad();

  const selected = [];
  for (let i = 0; i < count; i++) {
    const p = planes.find(part => part.id === data[1 + 2 * i]);
    if (!p || selected.includes(p) || (start && p.levels[0] === -1)) throw bad();
    for (let k = start; k <= end; k++) {
      if (p.levels[k] !== (high || -1)) throw bad();
      p.levels[k] = low;
    }
    const dc = data[2 + 2 * i] >> 4, ac = data[2 + 2 * i] & 15;
    if (dc > (baseline ? 1 : 3) || ac > (baseline ? 1 : 3)) throw bad();
    if ((start && dc) || (!end && ac)) throw bad();
    p.dc = state.dc[dc];
    p.ac = state.ac[ac];
    if ((!start && !high && !p.dc) || (end && !p.ac)) throw bad();
    p.quant ??= state.quant[p.table];
    if (!p.quant) throw bad();
    // Allocate only after structural checks, including the first scan's tables.
    p.base ??= new Int16Array(p.blocks);
    p.hasAC ??= new Uint8Array(p.blocks);
    p.predictor = 0;
    selected.push(p);
  }
  return { start, end, high, low, selected, progressive };
}

// First transmission of a spectral band, also used by a sequential scan.
function readAC(bits, plane, base, scan) {
  if (bits.eob) {
    bits.eob--;
    return;
  }
  let k = scan.start || 1;
  while (k <= scan.end) {
    const symbol = bits.symbol(plane.ac);
    const run = symbol >> 4, size = symbol & 15;
    if (!size) {
      if (run === 15) {
        k += 16;
        if (k > scan.end + 1) throw bad();
        continue;
      }
      if (!scan.progressive && run) throw bad();
      bits.eob = (1 << run) + bits.read(run) - 1;
      break;
    }
    k += run;
    if (k > scan.end || size + scan.low > 10) throw bad();
    plane.coefficients ??= new Int16Array(plane.blocks * 64);
    plane.hasAC[base >> 6] = 1;
    plane.coefficients[base + zigzag[k++]] = bits.signed(size) << scan.low;
  }
}

// Successive approximation: the run counts only *zero* coefficients.
// Existing nonzero values consume correction bits, even inside an EOB run.
function refineAC(bits, plane, base, scan) {
  const id = base >> 6;
  const step = 1 << scan.low;
  let k = scan.start;
  while (k <= scan.end) {
    let skip = 0, add = 0;
    if (!bits.eob) {
      const symbol = bits.symbol(plane.ac);
      skip = symbol >> 4;
      const size = symbol & 15;
      if (size === 1) add = bits.bit() ? step : -step;
      else if (size) throw bad();
      else if (skip !== 15) bits.eob = (1 << skip) + bits.read(skip);
    }
    if (bits.eob && !plane.hasAC[id]) {
      bits.eob--;
      return;
    }
    plane.coefficients ??= new Int16Array(plane.blocks * 64);
    const values = plane.coefficients;
    // ZRL consumes 16 zeros. For an insertion, the last zero becomes nonzero.
    let placed = false;
    while (k <= scan.end) {
      const index = base + zigzag[k++];
      const value = values[index];
      if (value) {
        if (bits.bit() && !(value & step)) values[index] += value < 0 ? -step : step;
      } else if (!bits.eob && skip-- === 0) {
        values[index] = add;
        if (add) plane.hasAC[id] = 1;
        placed = true;
        break;
      }
    }
    if (bits.eob) {
      bits.eob--;
      return;
    }
    if (!placed) throw bad();
  }
}

function block(bits, plane, base, scan) {
  if (!scan.start) {
    if (scan.high) plane.base[base >> 6] |= bits.bit() << scan.low;
    else {
      plane.predictor += bits.signed(bits.symbol(plane.dc));
      const dc = plane.predictor * (1 << scan.low);
      if (dc < -2048 || dc > 2047) throw bad();
      plane.base[base >> 6] = dc;
    }
  }
  if (scan.end) {
    if (scan.high) refineAC(bits, plane, base, scan);
    else readAC(bits, plane, base, scan);
  }
}

function readScan(state, data, bytes, at) {
  const scan = scanOf(state, data);
  const { selected } = scan;
  const bits = new Entropy(bytes, at);
  const single = selected.length === 1;
  const cols = single ? Math.ceil(selected[0].width / 8) : state.frame.cols;
  const rows = single ? Math.ceil(selected[0].height / 8) : state.frame.rows;
  let restart = 0;
  for (let n = 0; n < cols * rows; n++) {
    if (state.interval && n && !(n % state.interval)) {
      bits.finish(restart++);
      for (const p of selected) p.predictor = 0;
    }
    const row = Math.floor(n / cols), col = n % cols;
    if (single) {
      const p = selected[0];
      block(bits, p, (row * p.stride + col) * 64, scan);
      continue;
    }
    for (const p of selected) {
      const { h, v } = p;
      for (let y = 0; y < v; y++) {
        const first = (row * v + y) * p.stride + col * h;
        for (let x = 0; x < h; x++) block(bits, p, (first + x) * 64, scan);
      }
    }
  }
  bits.finish();
  return bits.at;
}

const clamp = n => n < 0 ? 0 : n > 255 ? 255 : n;
// First four rows of the 8-point inverse DCT, scaled by 2^13. These
// weights include the rounding of the rotations in the integer Loeffler
// transform. Rounding each cosine independently changes some weights by 1.
const cosine = new Int16Array([
  8192, 11363,  10703,   9633,  8192,   6437,   4433,   2260,
  8192,  9633,   4433,  -2259, -8192, -11362, -10704,  -6436,
  8192,  6437,  -4433, -11362, -8192,   2261,  10704,   9633,
  8192,  2260, -10703,  -6436,  8192,   9633,  -4433, -11363,
]);

// The cosine basis is symmetric for even frequencies and antisymmetric
// for odd ones. Transform the columns and then the rows of each block.
function inverseLine(a, start, stride, out, dst, step) {
  const v0 = a[start] * cosine[0], v1 = a[start + stride], v2 = a[start + 2 * stride];
  const v3 = a[start + 3 * stride], v4 = a[start + 4 * stride], v5 = a[start + 5 * stride];
  const v6 = a[start + 6 * stride], v7 = a[start + 7 * stride];
  for (let x = 0; x < 4; x++) {
    const i = x * 8;
    const even = v0 + v2 * cosine[i + 2] + v4 * cosine[i + 4] + v6 * cosine[i + 6];
    const odd = v1 * cosine[i + 1] + v3 * cosine[i + 3] + v5 * cosine[i + 5] + v7 * cosine[i + 7];
    out[dst + x * step] = even + odd;
    out[dst + (7 - x) * step] = even - odd;
  }
}

function samples(plane) {
  const { coefficients, width, height, stride, quant } = plane;
  const output = new Uint8Array(width * height);
  const work = new Float64Array(64), temp = new Float64Array(64);
  const words = width % 8 === 0 ? new Uint32Array(output.buffer) : null;
  for (let y = 0; y < height; y += 8) {
    for (let x = 0; x < width; x += 8) {
      const offset = ((y / 8) * stride + (x / 8)) * 64;
      const w = Math.min(8, width - x), h = Math.min(8, height - y);
      const average = plane.base[offset >> 6] * quant.values[0];
      if (!plane.hasAC[offset >> 6]) {
        const dc = clamp(Math.round(average / 8) + 128);
        if (words) {
          const pair = dc * 0x01010101;
          for (let j = 0, p = y * width + x; j < h; j++, p += width) words[p >> 2] = words[(p >> 2) + 1] = pair;
        } else {
          for (let j = 0, p = y * width + x; j < h; j++, p += width) output.fill(dc, p, p + w);
        }
        continue;
      }
      work[0] = average;
      for (let i = 1; i < 64; i++) work[i] = coefficients[offset + i] * quant.values[i];
      for (let i = 0; i < 8; i++) inverseLine(work, i, 8, temp, i, 8);
      // Keep two fractional bits after the column pass. The row pass
      // also removes those two bits and the factor of 8 from the basis.
      for (let i = 0; i < temp.length; i++) temp[i] = Math.round(temp[i] / (1 << 11));
      for (let j = 0; j < h; j++) {
        inverseLine(temp, j * 8, 1, work, 0, 1);
        const dst = (y + j) * width + x;
        for (let i = 0; i < w; i++) output[dst + i] = clamp(Math.round(work[i] / (1 << 18)) + 128);
      }
    }
  }
  plane.coefficients = null;
  return output;
}

// Match libjpeg's default upsampling. For 2:1 sampling the triangle
// filter mixes 3/4 of the near sample with 1/4 of its neighbour, crossing
// block boundaries and extending only the very edges of the image.
function expand(plane, width, height) {
  const { dx, dy, width: pitch } = plane;
  const src = samples(plane);
  if (dx === 1 && dy === 1) return src;
  const out = new Uint8Array(width * height);
  if (dx > 2 || dy > 2) {
    // Wider groups (including 4:1:1 and 4:1:0) use sample replication.
    for (let y = 0; y < height; y++) {
      const row = Math.floor(y / dy) * pitch;
      for (let x = 0; x < width; x++) out[y * width + x] = src[row + Math.floor(x / dx)];
    }
    return out;
  }
  const rows = Buffer.from(src.buffer);
  for (let y = 0; y < height; y++) {
    const row = Math.floor(y / dy) * pitch;
    const offset = dy === 1 ? 0 : (y & 1) ? pitch : -pitch;
    const other = Math.max(0, Math.min(row + offset, src.length - pitch));
    const dst = y * width;
    if (y && rows.compare(rows, row, row + pitch, other, other + pitch) === 0 &&
        (!row || rows.compare(rows, row, row + pitch, row - pitch, row) === 0)) {
      out.copyWithin(dst, dst - width, dst);
      continue;
    }
    // Alternate the rounding direction on ties. In two dimensions keep
    // both weights until the final division so there is only one rounding.
    if (dx === 1) {
      for (let x = 0; x < width; x++) {
        out[dst + x] = (3 * src[row + x] + src[other + x] + 1 + (y & 1)) >> 2;
      }
    } else {
      for (let x = 0; x < width; x++) {
        const i = x >> 1, j = (x & 1) ? Math.min(i + 1, pitch - 1) : Math.max(i - 1, 0);
        const main = 3 * src[row + i] + src[row + j];
        if (dy === 1) out[dst + x] = (main + 1 + (x & 1)) >> 2;
        else out[dst + x] = (3 * main + 3 * src[other + i] + src[other + j] + 8 - (x & 1)) >> 4;
      }
    }
  }
  return out;
}

function jpegPixels(frame, transform, hint) {
  const { width, height, planes } = frame;
  if (planes.some(p => p.levels.some(level => level !== 0))) {
    if (frame.progressive) throw bad('점진형 JPEG의 주파수 대역 정보가 끝까지 저장되지 않았습니다. PNG로 저장해 주십시오.');
    throw bad();
  }
  const rgb = transform === 0 || (transform === undefined && planes.map(p => p.id).join(',') === '82,71,66');
  const [a, b, c] = planes.map(p => expand(p, width, height));
  const image = raster(width, height, hint);
  const out = image.pixels;
  const yRows = Buffer.from(a.buffer);
  const cbRows = b && Buffer.from(b.buffer), crRows = c && Buffer.from(c.buffer);
  const repeated = (rows, i) => rows.compare(rows, i - width, i, i, i + width) === 0;
  for (let line = 0; line < a.length; line += width) {
    if (line && repeated(yRows, line) && (!b || (repeated(cbRows, line) && repeated(crRows, line)))) {
      out.copyWithin(line * 4, (line - width) * 4, line * 4);
      continue;
    }
    for (let i = line, j = line * 4; i < line + width; i++, j += 4) {
      if (!b) out[j] = out[j + 1] = out[j + 2] = a[i];
      else if (rgb) {
        out[j] = a[i];
        out[j + 1] = b[i];
        out[j + 2] = c[i];
      } else {
        // Full-range YCbCr to RGB with 16 fractional bits.
        const cb = b[i] - 128, cr = c[i] - 128;
        out[j] = clamp(a[i] + ((91881 * cr + 32768) >> 16));
        out[j + 1] = clamp(a[i] + ((-22554 * cb - 46802 * cr + 32768) >> 16));
        out[j + 2] = clamp(a[i] + ((116130 * cb + 32768) >> 16));
      }
      out[j + 3] = 255;
    }
  }
  return image;
}

function application(state, marker, data) {
  if (marker === 0xe1 && data.toString('latin1', 0, 6) === 'Exif\0\0') checkOrientation(data.subarray(6));
  if (marker === 0xee && data.toString('latin1', 0, 5) === 'Adobe') {
    if (data.length !== 12 || data[11] > 1 || state.transform !== undefined) throw bad();
    state.transform = data[11];
  }
  if (marker === 0xe2 && data.toString('latin1', 0, 12) === 'ICC_PROFILE\0') {
    const index = data[12], count = data[13];
    if (!index || !count || index > count || state.profile[index - 1] ||
        (state.total && count !== state.total)) state.brokenProfile = true;
    else {
      state.total = count;
      state.profile[index - 1] = data.subarray(14);
    }
  }
}

function decodeJpeg(bytes) {
  const state = { quant: [], dc: [], ac: [], pending: new Set(), interval: 0, profile: [] };
  let scans = 0, at = 2;
  while (at < bytes.length) {
    if (bytes[at] !== 255) throw bad();
    while (bytes[at] === 255) at++;
    const marker = bytes[at++];
    if (marker === 0xd9) {
      if (!scans || state.pending.size || at !== bytes.length) throw bad();
      const parts = state.profile.filter(Boolean);
      const warn = state.brokenProfile || (state.total && (parts.length !== state.total || !isSrgb(Buffer.concat(parts))));
      return jpegPixels(state.frame, state.transform, warn ? profileHint : null);
    }
    if (at + 2 > bytes.length) throw bad();
    const length = bytes.readUInt16BE(at);
    if (length < 2 || at + length > bytes.length) throw bad();
    const data = bytes.subarray(at + 2, at + length);
    at += length;
    if (marker >= 0xe0 && marker <= 0xef) application(state, marker, data);
    else if (marker === 0xfe) continue;
    else if ([0xc0, 0xc1, 0xc2].includes(marker)) {
      if (state.frame) throw bad();
      state.frame = frameOf(data, marker);
    } else if (marker === 0xdb || marker === 0xc4) {
      defineTables(state, data, marker === 0xdb);
    } else if (marker === 0xdd && data.length === 2) {
      if (state.pending.has('restart')) throw bad();
      state.pending.add('restart');
      state.interval = data.readUInt16BE(0);
    } else if (marker === 0xda && state.frame) {
      if (++scans > 32) throw bad('그림의 저장 단계가 너무 많습니다. 일반 JPEG로 저장해 주십시오.');
      at = readScan(state, data, bytes, at);
      state.pending.clear();
    } else {
      throw bad('지원하지 않는 JPEG 형식입니다. PNG나 일반 JPEG로 저장해 주십시오.');
    }
  }
  throw bad();
}

// Integrate the exact intersection of source and destination pixel rectangles.
// Integer coordinates avoid seams. Average premultiplied colour so transparent
// pixels do not leave a fringe around a mark.
function shrink(image) {
  const { width, height, pixels } = image;
  const longer = Math.max(width, height);
  if (longer <= maxSide) return image;
  const w = Math.round(width * maxSide / longer), h = Math.round(height * maxSide / longer);
  const result = raster(w, h, image.hint);
  const area = width * height;
  const rows = Buffer.from(pixels.buffer, pixels.byteOffset, pixels.byteLength);
  const horizontal = new Int32Array(w * 4);
  const sum = new Float64Array(w * 4);
  const leftEdge = new Int32Array(w);
  const firstWeight = new Int32Array(w);
  for (let x = 0; x < w; x++) {
    const left = x * width;
    leftEdge[x] = Math.floor(left / w);
    firstWeight[x] = (leftEdge[x] + 1) * w - left;
  }
  let last = -1;
  for (let y = 0; y < h; y++) {
    const top = y * height, bottom = top + height;
    sum.fill(0);
    for (let iy = Math.floor(top / h); iy * h < bottom; iy++) {
      const overlap = Math.min(bottom, (iy + 1) * h) - Math.max(top, iy * h);
      const src = iy * width * 4;
      // A flat area or a shared boundary row can reuse all horizontal integrals.
      if (src !== last && (last < 0 || rows.compare(rows, last, last + width * 4, src, src + width * 4))) {
        for (let x = 0; x < w; x++) {
          let i = src + leftEdge[x] * 4;
          let weight = firstWeight[x] * pixels[i + 3];
          let alpha = weight, r = weight * pixels[i], g = weight * pixels[i + 1], b = weight * pixels[i + 2];
          for (let remaining = width - firstWeight[x]; remaining > 0; remaining -= w) {
            i += 4;
            weight = (remaining >= w ? w : remaining) * pixels[i + 3];
            alpha += weight;
            r += weight * pixels[i];
            g += weight * pixels[i + 1];
            b += weight * pixels[i + 2];
          }
          const p = x * 4;
          horizontal[p] = r;
          horizontal[p + 1] = g;
          horizontal[p + 2] = b;
          horizontal[p + 3] = alpha;
        }
      }
      last = src;
      for (let k = 0; k < sum.length; k++) sum[k] += horizontal[k] * overlap;
    }
    for (let i = 0, j = y * w * 4; i < sum.length; i += 4, j += 4) {
      const alpha = sum[i + 3];
      if (!alpha) continue;
      result.pixels[j] = Math.round(sum[i] / alpha);
      result.pixels[j + 1] = Math.round(sum[i + 1] / alpha);
      result.pixels[j + 2] = Math.round(sum[i + 2] / alpha);
      result.pixels[j + 3] = Math.round(alpha / area);
    }
  }
  return result;
}

function pixelFormat(pixels) {
  let grey = true;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] !== 255) return 6;
    if (pixels[i] !== pixels[i + 1] || pixels[i] !== pixels[i + 2]) grey = false;
  }
  return grey ? 0 : 2;
}

function pngLines({ width, height, pixels }, color) {
  const stride = channels.get(color), length = width * stride;
  const raw = Buffer.alloc((length + 1) * height);
  let above = new Uint8Array(length), row = new Uint8Array(length);
  const rows = Buffer.from(pixels.buffer, pixels.byteOffset, pixels.byteLength);
  for (let y = 0; y < height; y++) {
    const start = y * (length + 1);
    const begin = y * width * 4;
    if (y && rows.compare(rows, begin - width * 4, begin, begin, begin + width * 4) === 0) {
      raw[start] = 2;
      continue;
    }
    for (let i = 0, p = begin; i < length; p += 4) {
      row[i++] = pixels[p];
      if (stride >= 3) {
        row[i++] = pixels[p + 1];
        row[i++] = pixels[p + 2];
      }
      if (stride === 4) row[i++] = pixels[p + 3];
    }
    // Choose Sub or Up by the sum of absolute signed residuals.
    let sub = 0, up = 0;
    for (let i = 0; i < length; i++) {
      const left = i < stride ? 0 : row[i - stride];
      sub += Math.abs(((row[i] - left) << 24) >> 24);
      up += Math.abs(((row[i] - above[i]) << 24) >> 24);
    }
    raw[start] = sub < up ? 1 : 2;
    for (let i = 0; i < length; i++) {
      const prediction = sub < up ? (i < stride ? 0 : row[i - stride]) : above[i];
      raw[start + 1 + i] = row[i] - prediction;
    }
    [row, above] = [above, row];
  }
  return raw;
}

function encodePng(image) {
  const { width, height, pixels, hint } = image;
  const color = pixelFormat(pixels);
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = color;
  // RLE avoids version-specific LZ match selection between Node 20 and 25.
  const overhead = 8 + 3 * 12 + header.length;
  let packed;
  try {
    packed = deflateSync(pngLines(image, color), {
      strategy: constants.Z_RLE, maxOutputLength: maxPictureBytes - overhead,
    });
  } catch (error) {
    if (error.code !== 'ERR_BUFFER_TOO_LARGE') throw error;
    throw large('정리한 PNG가 1MB를 넘습니다. 크기나 색상 수를 줄여 주십시오.');
  }
  const bytes = Buffer.concat([pngSignature, chunk('IHDR', header), chunk('IDAT', packed), chunk('IEND', Buffer.alloc(0))]);
  return { type: 'png', width, height, bytes: Uint8Array.from(bytes), hint };
}

const endings = new Map([['png', 'png'], ['jpg', 'jpeg'], ['jpeg', 'jpeg']]);

/**
 * Decode a user picture completely and return a freshly encoded PNG.
 * The hint describes the source file, not the new PNG.
 * @param {Uint8Array} input @param {string} name @returns {Picture}
 */
export function checkPicture(input, name) {
  if (!(input instanceof Uint8Array) || typeof name !== 'string') throw bad();
  if (input.length > maxPictureBytes) throw large();
  const bytes = Buffer.from(input.buffer, input.byteOffset, input.length);
  const type = endings.get(/\.([a-z]+)$/i.exec(name.trim())?.[1].toLowerCase());
  const png = bytes.subarray(0, 8).equals(pngSignature);
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (!type || (!png && !jpeg)) throw bad('PNG나 JPEG 파일로 저장해 등록해 주십시오.');
  if (type !== (png ? 'png' : 'jpeg')) throw bad('파일 이름의 확장자와 실제 그림 형식이 다릅니다.');
  return encodePng(shrink(png ? decodePng(bytes) : decodeJpeg(bytes)));
}
