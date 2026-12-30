import assert from 'node:assert/strict';
import test from 'node:test';
import { deflateSync, inflateSync } from 'node:zlib';
import { DocError } from '../../skills/ultra-ai-doc-maker/lib/core/types.mjs';
import { checkPicture } from '../../skills/ultra-ai-doc-maker/lib/logo/picture.mjs';
import { chunk, exif, header, jpeg, pixels, png, random, scan, segment, signature } from './draw.mjs';

const refused = (bytes, code = 'bad-file', name = 'mark.png') =>
  assert.throws(() => checkPicture(bytes, name), error => error instanceof DocError && error.code === code);

// Read the entire canonical output, including CRCs and the end of the deflate stream.
function unpack(picture) {
  const b = Buffer.from(picture.bytes);
  assert.equal(picture.type, 'png');
  assert.ok(b.length <= 1_000_000);
  assert.deepEqual(b.subarray(0, 8), signature);
  let pos = 8;
  function part(name) {
    const end = pos + b.readUInt32BE(pos) + 12;
    const payload = b.subarray(pos + 8, end - 4);
    assert.deepEqual(b.subarray(pos, end), chunk(name, payload));
    pos = end;
    return payload;
  }
  const h = part('IHDR');
  const { width, height } = picture;
  const color = h[9], n = { 0: 1, 2: 3, 6: 4 }[color];
  assert.ok(n && Math.max(width, height) <= 1600);
  assert.deepEqual(chunk('IHDR', h), header({ width, height, depth: 8, color }));
  const data = part('IDAT');
  const { buffer: raw, engine } = inflateSync(data, { info: true });
  assert.equal(engine.bytesWritten, data.length);
  assert.equal(part('IEND').length, 0);
  assert.equal(pos, b.length);
  const length = n * width, out = Buffer.alloc(width * height * 4);
  assert.equal(raw.length, (length + 1) * height);
  for (let y = 0; y < height; y++) {
    const first = (length + 1) * y;
    const filter = raw[first];
    assert.ok([1, 2].includes(filter));
    for (let j = 0; j < length; j++) {
      const p = first + 1 + j;
      if (filter === 1 && j >= n) raw[p] += raw[p - n];
      if (filter === 2 && y) raw[p] += raw[p - length - 1];
    }
    for (let x = 0; x < width; x++) {
      const s = first + 1 + n * x, dst = (y * width + x) * 4;
      out[dst] = raw[s];
      out[dst + 1] = raw[n === 1 ? s : s + 1];
      out[dst + 2] = raw[n === 1 ? s : s + 2];
      out[dst + 3] = n === 4 ? raw[s + 3] : 255;
    }
  }
  const again = checkPicture(picture.bytes, 'again.png');
  assert.deepEqual(again.bytes, picture.bytes);
  assert.equal(again.hint, null);
  return out;
}

const payload = Buffer.from('Author\0가온시 담당자');
test('L1 the canonical PNG depends only on samples, even with suggested palette and deflate padding', () => {
  const raw = pixels(300, 300);
  const extra = [chunk('tEXt', payload), chunk('eXIf', payload), chunk('tIME', Buffer.alloc(7)),
    chunk('prVt', payload), chunk('PLTE', Buffer.alloc(768, payload))];
  const packed = deflateSync(raw, { level: 0 });
  // An empty stored block with nonzero alignment bits before the first block.
  const padded = Buffer.concat([packed.subarray(0, 2), Buffer.from([248, 0, 0, 255, 255]), packed.subarray(2)]);
  const source = png({ extra, data: [chunk('IDAT', padded)], after: [chunk('zTXt', payload)] });
  const result = checkPicture(source, '로고.PNG');
  assert.deepEqual(result, checkPicture(png(), 'plain.png'));
  assert.ok(!Buffer.from(result.bytes).includes(payload));
  const expected = Buffer.concat(Array.from({ length: 300 }, (_, i) => raw.subarray(i * 1201 + 1, (i + 1) * 1201)));
  assert.deepEqual(unpack(result), expected);
});

test('L1 PNG data split, hidden bytes behind the stream removed', () => {
  const packed = deflateSync(pixels(100, 100));
  const hidden = Buffer.concat([packed, Buffer.from('숨긴 글')]);
  const parts = [hidden.subarray(0, 10), Buffer.alloc(0), hidden.subarray(10)].map(data => chunk('IDAT', data));
  const result = checkPicture(png({ width: 100, height: 100, data: parts }), 'mark.png');
  assert.deepEqual(result.bytes, checkPicture(png({ width: 100, height: 100 }), 'mark.png').bytes);
});

function pattern(color, depth, interlaced) {
  const width = 67, height = 69, max = 2 ** depth - 1;
  const extra = [], expected = Buffer.alloc(4 * width * height);
  if (color === 3) extra.push(chunk('PLTE', Buffer.from([1, 100, 200, 25, 80, 255])), chunk('tRNS', Buffer.from([22])));
  if (color === 0 || color === 2) extra.push(chunk('tRNS', Buffer.alloc(color === 0 ? 2 : 6)));
  const passes = interlaced ? [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4],
    [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]] : [[0, 0, 1, 1]];
  const raw = [];
  const toByte = v => Math.round(255 * v / max);
  for (const [x0, y0, dx, dy] of passes) {
    let previous;
    for (let y = y0; y < height; y += dy) {
      const samples = [];
      for (let x = x0; x < width; x += dx) {
        const i = y * width + x;
        const v = (i * 347) & max, u = (i * 81) & max, z = (i * 255) & max;
        const values = { 0: [v], 2: [v, u, z], 3: [i % 2], 4: [v, max - u], 6: [v, u, z, max - u] }[color];
        samples.push(...values);
        const rgb = [0, 4].includes(color) ? [v, v, v] : [v, u, z];
        const alpha = [4, 6].includes(color) ? toByte(max - u) : rgb.every(a => !a) ? 0 : 255;
        const indexed = i % 2 ? [25, 80, 255, 255] : [1, 100, 200, 22];
        expected.set(color === 3 ? indexed : [...rgb.map(toByte), alpha], i * 4);
      }
      const bits = samples.map(s => s.toString(2).padStart(depth, '0')).join('');
      const row = bits.match(/.{1,8}/g).map(s => parseInt(s.padEnd(8, '1'), 2));
      const step = Math.ceil(depth * [1, 0, 3, 1, 2, 0, 4][color] / 8);
      const filter = y % 5;
      raw.push(filter);
      for (let j = 0; j < row.length; j++) {
        const a = row[j - step] ?? 0, b = previous?.[j] ?? 0, c = previous?.[j - step] ?? 0;
        const distance = n => Math.abs(a + b - c - n);
        const nearest = [a, b, c].sort((l, r) => distance(l) - distance(r))[0];
        raw.push(row[j] - [0, a, b, Math.floor((a + b) / 2), nearest][filter]);
      }
      previous = row;
    }
  }
  const data = [chunk('IDAT', deflateSync(Buffer.from(raw)))];
  return { bytes: png({ width, height, depth, color, interlaced, extra, data }), expected };
}

test('L1 all 15 depth/colour pairs, five filters, odd widths and Adam7', () => {
  for (const [color, depths] of [[0, [1, 2, 4, 8, 16]], [2, [8, 16]], [3, [1, 2, 4, 8]], [4, [8, 16]], [6, [8, 16]]]) {
    for (const depth of depths) {
      const a = pattern(color, depth, 0), b = pattern(color, depth, 1);
      const result = checkPicture(a.bytes, 'a.png');
      assert.deepEqual(unpack(result), a.expected, [color, depth].join('/'));
      assert.deepEqual(checkPicture(b.bytes, 'b.png'), result);
    }
  }
});

test('L1 invalid palette index after unfiltering, bad transparency and malformed palettes', () => {
  const palette = chunk('PLTE', Buffer.from([0, 0, 0, 255, 255, 255]));
  const rows = Buffer.alloc(65 * 64);
  const options = { width: 64, height: 64, depth: 8, color: 3 };
  const data = [chunk('IDAT', deflateSync(rows))];
  refused(png({ ...options, data }));
  refused(png({ ...options, extra: [palette, chunk('tRNS', Buffer.from([0, 0, 0]))], data }));
  refused(png({ ...options, extra: [palette, palette], data }));
  rows.set([1, 1, 1]); // Sub reconstructs indices 1 and 2.
  refused(png({ ...options, extra: [palette], data: [chunk('IDAT', deflateSync(rows))] }));
  refused(png({ ...options, color: 0, extra: [chunk('tRNS', Buffer.from([1, 0]))], data }));
});

test('L1 damaged and dishonest PNG refused', () => {
  const good = png();
  const crc = Buffer.from(good);
  crc[30] ^= 1;
  refused(crc);
  refused(good.subarray(0, -12));
  refused(Buffer.concat([good, Buffer.from([0])]));
  refused(png({ extra: [header({ width: 300, height: 300 })] }));
  refused(png({ extra: [chunk('acTL', Buffer.alloc(8))] }));
  refused(png({ extra: [chunk('ABCD')] }));
  refused(png({ data: [] }));
  refused(png({ depth: 4 }));
  refused(png({ data: [chunk('IDAT', deflateSync(pixels(300, 300))), chunk('tEXt'), chunk('IDAT')] }));
  refused(png({ data: [chunk('IDAT', deflateSync(pixels(300, 299)))] }));
  const filter = pixels(300, 300);
  filter[0] = 9;
  refused(png({ data: [chunk('IDAT', deflateSync(filter))] }));
  const length = Buffer.from(good);
  length.writeUInt32BE(0xffffffff, 33);
  refused(length);
});

test('L1 a decompression bomb stops at the announced size', () => {
  const bomb = deflateSync(Buffer.alloc(500_000_000));
  assert.ok(bomb.length < 1_000_000);
  const start = process.cpuUsage();
  refused(png({ data: [chunk('IDAT', bomb)] }));
  const { user, system } = process.cpuUsage(start);
  // Unpacking all of it takes several times as long.
  assert.ok(user + system < 100_000, user + system + ' microseconds');
  refused(png({ width: 4096, height: 4096, depth: 16, data: [chunk('IDAT', bomb)] }), 'too-large');
});

test('L1 size and proportion of the picture', () => {
  for (const [width, height, code] of [[63, 100, 'bad-file'], [100, 63, 'bad-file'], [4097, 500, 'too-large'],
    [650, 64, 'bad-file'], [64, 650, 'bad-file']]) {
    refused(png({ width, height, data: [chunk('IDAT', deflateSync(pixels(8, 8)))] }), code);
    refused(jpeg({ width, height }), code, 'a.jpg');
  }
  assert.equal(checkPicture(png({ width: 640, height: 64 }), 'a.png').width, 640);
  refused(Buffer.concat([png(), Buffer.alloc(1_000_000)]), 'too-large');
});

test('L1 the real type counts and must agree with the name', () => {
  refused(png(), 'bad-file', 'mark.jpg');
  refused(jpeg(), 'bad-file', 'mark.png');
  for (const name of ['mark', 'mark.svg', 'mark.gif', '.png.', '']) refused(png(), 'bad-file', name);
  refused(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'bad-file', 'mark.png');
  refused(Buffer.alloc(0));
  refused('text');
  refused(signature);
});

test('L1 a JPEG segment that is shorter than its own length field ends the file at once', () => {
  const good = jpeg();
  for (const marker of [0xfe, 0xe1, 0xdb]) {
    for (const length of [0, 1]) {
      const short = Buffer.from([0xff, marker, 0, length]);
      refused(Buffer.concat([Buffer.from([0xff, 0xd8]), short, Buffer.from([0xff, 0xd9])]), 'bad-file', 'mark.jpg');
      refused(Buffer.concat([good.subarray(0, 2), short, good.subarray(2)]), 'bad-file', 'mark.jpg');
    }
  }
});

test('L1 the usual gamma counts as sRGB, its neighbours are converted', () => {
  const first = gamma => {
    const value = Buffer.alloc(4);
    value.writeUInt32BE(gamma);
    const raw = Buffer.alloc(65 * 64, 16);
    for (let y = 0; y < 64; y++) raw[y * 65] = 0;
    return unpack(checkPicture(png({ width: 64, height: 64, color: 0, extra: [chunk('gAMA', value)], data: [chunk('IDAT', deflateSync(raw))] }), 'a.png'))[0];
  };
  assert.deepEqual([45454, 45455, 45456].map(first), [7, 16, 7]);
});

test('L1 gamma, profile warning and orientation', () => {
  const linear = Buffer.alloc(4);
  linear.writeUInt32BE(100000);
  const raw = Buffer.alloc(64 * 65, 128);
  for (let i = 0; i < raw.length; i += 65) raw[i] = 0;
  const gray = extra => png({ width: 64, height: 64, color: 0, data: [chunk('IDAT', deflateSync(raw))], extra });
  const gamma = chunk('gAMA', linear);
  assert.equal(unpack(checkPicture(gray([gamma]), 'a.png'))[0], 188);
  assert.equal(unpack(checkPicture(gray([gamma, chunk('sRGB', Buffer.of(0))]), 'a.png'))[0], 128);
  refused(gray([chunk('gAMA', Buffer.alloc(4))]));
  const profile = Buffer.alloc(200);
  profile.write('acsp', 36);
  profile.writeUInt32BE(1, 128);
  profile.write('desc', 132);
  profile.writeUInt32BE(144, 136);
  profile.writeUInt32BE(56, 140);
  profile.write('desc', 144);
  profile.writeUInt32BE(14, 152);
  for (const label of ['Display P3', 'sRGB IEC']) {
    profile.fill(0, 156);
    profile.write(label, 156);
    const icc = chunk('iCCP', Buffer.concat([Buffer.from('ICC\0\0'), deflateSync(profile)]));
    const app = segment(0xe2, Buffer.concat([Buffer.from('ICC_PROFILE\0'), Buffer.of(1, 1), profile]));
    for (const picture of [checkPicture(gray([icc]), 'a.png'), checkPicture(jpeg({ extra: [app] }), 'a.jpg')]) {
      if (label === 'Display P3') assert.match(picture.hint, /색.*다를 수/);
      else assert.equal(picture.hint, null);
      assert.ok(!Buffer.from(picture.bytes).includes(label));
      unpack(picture);
    }
  }
  for (const orientation of [2, 3, 4, 5, 6, 7, 8]) {
    assert.throws(() => checkPicture(jpeg({ extra: [exif(orientation)] }), 'a.jpg'), /바로 세워/);
  }
});

test('L1 image gamma is converted before discarding the colour information', () => {
  const raw = Buffer.alloc(64 * (64 * 4 + 1));
  raw.set([24, 120, 219, 192, 43, 53, 105, 20], 1);
  function converted(gamma) {
    const curve = Buffer.alloc(4);
    curve.writeUInt32BE(gamma);
    const source = png({ width: 64, height: 64, extra: [chunk('gAMA', curve)], data: [chunk('IDAT', deflateSync(raw))] });
    return unpack(checkPicture(source, 'colour.png'));
  }
  // sRGB8 reference samples from ImageIO, with straight alpha preserved.
  assert.deepEqual([...converted(100000).subarray(0, 4)], [87, 183, 239, 192]);
  assert.deepEqual([...converted(20000).subarray(4, 8)], [1, 2, 29, 20]);
  assert.deepEqual([...converted(45455).subarray(0, 4)], [24, 120, 219, 192]);
});

test('L1 reduction integrates coverage and alpha, size and memory limits are explicit', () => {
  const row = Buffer.alloc(3200 * 4 + 1);
  for (let i = 1; i < row.length; i += 8) row.set([200, 50, 10, 255, 0, 255, 255, 0], i);
  const data = [chunk('IDAT', deflateSync(Buffer.concat(Array(320).fill(row))))];
  const result = checkPicture(png({ width: 3200, height: 320, data }), 'a.png');
  assert.deepEqual([result.width, result.height], [1600, 160]);
  assert.deepEqual([...unpack(result).subarray(0, 4)], [200, 50, 10, 128]);
  const raw = Buffer.alloc(240 * 2401);
  raw[1] = 255;
  const odd = png({ width: 2400, height: 240, color: 0, data: [chunk('IDAT', deflateSync(raw))] });
  const small = checkPicture(odd, 'odd.png');
  assert.deepEqual([small.width, small.height], [1600, 160]);
  assert.equal(unpack(small)[0], Math.round(255 * 4 / 9));
  const big = png({ width: 4096, height: 4096, depth: 16, data });
  assert.throws(() => checkPicture(big, 'a.png'), e => e.code === 'too-large' && /68MB/.test(e.message));
});

test('L1 reject a cleaned PNG above 1 MB even with a smaller input', () => {
  const next = random(3975);
  const raw = Buffer.alloc(901 * 900);
  for (let i = 0; i < raw.length; i++) if (i % 901) raw[i] = next() * 256;
  const extra = [chunk('PLTE', Buffer.from(Array.from({ length: 768 }, () => next() * 256)))];
  const data = [chunk('IDAT', deflateSync(raw))];
  const source = png({ color: 3, width: 900, height: 900, extra, data });
  assert.ok(source.length < 1_000_000);
  assert.throws(() => checkPicture(source, 'a.png'), e => e.code === 'too-large' && /PNG.*1MB/.test(e.message));
});

test('L1 JPEG is reconstructed as pixels, application data, comments and unused tables are gone', () => {
  const tag = Buffer.from('outside-image');
  const unreferenced = segment(0xdb, [1, ...Buffer.alloc(64, tag)]);
  const extra = [exif(1), segment(0xe2, tag), segment(0xed, tag), segment(0xfe, tag), unreferenced];
  const result = checkPicture(jpeg({ extra }), 'mark.JPG');
  assert.deepEqual(result, checkPicture(jpeg(), 'mark.jpeg'));
  assert.deepEqual([result.type, result.width, result.height], ['png', 200, 120]);
  assert.ok(!Buffer.from(result.bytes).includes(tag));
  const raster = unpack(result);
  assert.deepEqual([...raster.subarray(0, 4)], [228, 228, 228, 255]);
  assert.deepEqual([...raster.subarray(8 * 4, 9 * 4)], [228, 228, 228, 255]);
  assert.equal(unpack(checkPicture(jpeg({ components: 1 }), 'gray.jpg'))[0], 228);
  const adobe = segment(0xee, [...Buffer.from('Adobe'), 0, 100, 0, 0, 0, 0, 0]);
  const rgb = unpack(checkPicture(jpeg({ extra: [adobe] }), 'rgb.jpg'));
  assert.deepEqual([...rgb.subarray(0, 4)], [228, 128, 128, 255]);
});

test('L1 a JPEG exactly at the input limit gives a small, reusable PNG', () => {
  const extra = Array(15).fill(segment(0xfe, Buffer.alloc(65530, 7)));
  extra.push(segment(0xfe, Buffer.alloc(1_000_000 - jpeg({ extra }).length - 4)));
  const source = jpeg({ extra });
  assert.equal(source.length, 1_000_000);
  const result = checkPicture(source, 'limit.jpg');
  assert.deepEqual(result, checkPicture(jpeg(), 'a.jpg'));
  unpack(result);
  refused(Buffer.concat([source, Buffer.of(0)]), 'too-large', 'limit.jpg');
});

test('L1 JPEG chroma sampling uses the right number of blocks in every MCU', () => {
  const table = [1, ...Array(15).fill(0), 0];
  for (const [h, v] of [[1, 1], [2, 1], [1, 2], [2, 2], [4, 1], [4, 2]]) {
    const blocks = (8 / h) * (8 / v) * (h * v + 2);
    const b = Buffer.concat([
      Buffer.of(255, 216), segment(0xdb, [0, ...Array(64).fill(1)]),
      segment(0xc0, [8, 0, 64, 0, 64, 3, 1, 16 * h + v, 0, 2, 17, 0, 3, 17, 0]),
      segment(0xc4, [0, ...table, 16, ...table]), segment(0xda, [3, 1, 0, 2, 0, 3, 0, 0, 63, 0]),
      Buffer.alloc(blocks / 4), Buffer.of(255, 217),
    ]);
    const expected = Buffer.alloc(64 * 64 * 4, Buffer.of(128, 128, 128, 255));
    assert.deepEqual(unpack(checkPicture(b, 'sample.jpg')), expected);
  }
});

test('L1 wide chroma blocks reconstruct AC samples at both ends of each block', () => {
  // Four Y blocks, one Cb block and one Cr block with first AC = 42.
  // DC and EOB use code 0. The six-bit AC value uses code 10.
  const dc = [0, 1, ...Array(15).fill(0), 0];
  const ac = [16, 1, 1, ...Array(14).fill(0), 0, 6];
  const mcu = '00'.repeat(5) + '0101010100';
  const scan = Buffer.from(mcu.repeat(16).match(/.{8}/g).map(s => parseInt(s, 2)));
  const b = Buffer.concat([
    Buffer.of(255, 216), segment(0xdb, [0, ...Array(64).fill(8)]),
    segment(0xc0, [8, 0, 64, 0, 64, 3, 1, 65, 0, 2, 17, 0, 3, 17, 0]),
    segment(0xc4, [...dc, ...ac]), segment(0xda, [3, 1, 0, 2, 0, 3, 0, 0, 63, 0]),
    scan, Buffer.of(255, 217),
  ]);
  const pixels = unpack(checkPicture(b, 'chroma.jpg'));
  for (let x = 0; x < 64; x++) {
    const u = Math.floor((x % 32) / 4);
    const cr = Math.round(42 * 8 / Math.sqrt(32) * Math.cos((2 * u + 1) * Math.PI / 16));
    assert.equal(pixels[x * 4], 128 + Math.round(1.402 * cr));
  }
});

test('L1 triangle interpolation crosses chroma block boundaries and respects the outer edges', () => {
  // Odd dimensions. Constant Y and Cb, Cr alternates +64 and -64 by block.
  const dc = [0, 0, 3, ...Array(14).fill(0), 0, 7, 8];
  const ac = [16, 1, ...Array(15).fill(0), 0];
  const width = 65, height = 67;
  for (const [h, v] of [[2, 1], [1, 2], [2, 2]]) {
    let bits = '', last = 0;
    for (let y = 0; y < height; y += 8 * v) {
      for (let x = 0; x < width; x += 8 * h) {
        const value = (x / (8 * h) + y / (8 * v)) % 2 ? -64 : 64;
        const delta = value - last;
        bits += '000'.repeat(h * v + 1);
        bits += ({ 0: '000', 64: '0110000000', 128: '10100000000', '-128': '10011111110' })[delta];
        last = value;
      }
    }
    const packed = bits.match(/.{1,8}/g).map(s => parseInt(s.padEnd(8, '1'), 2));
    const source = Buffer.concat([
      Buffer.of(255, 216), segment(0xdb, [0, ...Array(64).fill(8)]),
      segment(0xc0, [8, 0, height, 0, width, 3, 1, 16 * h + v, 0, 2, 17, 0, 3, 17, 0]),
      segment(0xc4, [...dc, ...ac]), segment(0xda, [3, 1, 0, 2, 0, 3, 0, 0, 63, 0]),
      Buffer.from(packed.flatMap(n => n === 255 ? [255, 0] : [n])), Buffer.of(255, 217),
    ]);
    const out = unpack(checkPicture(source, 'edges.jpg'));
    function factor(i, ratio, length) {
      const span = ratio * 8;
      const sign = Math.floor(i / span) % 2 ? -1 : 1;
      const boundary = (i && i % span === 0) || (i + 1 < length && (i + 1) % span === 0);
      return ratio === 2 && boundary ? sign / 2 : sign;
    }
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const cr = 64 * factor(x, h, width) * factor(y, v, height);
        assert.equal(out[(y * width + x) * 4], 128 + Math.round(1.402 * cr));
      }
    }
  }
});

// Eight columns by eight rows of blocks. DC zero, first AC coefficient +3.
// Code 00 = end of block, 01 = size 1, 10 = size 2. Quantisation step 8.
function wave({ progressive = false, restart = 0, extended = false, wrongRestart = false } = {}) {
  const sof = segment(progressive ? 0xc2 : extended ? 0xc1 : 0xc0, [8, 0, 64, 0, 64, 1, 1, 17, 0]);
  const ac = [16, 0, 3, ...Array(14).fill(0), 0, 1, 2];
  const dc = [0, 1, ...Array(15).fill(0), 0];
  const output = [Buffer.of(255, 216, 255), segment(0xdb, [0, ...Array(64).fill(8)]), sof, segment(0xc4, [...dc, ...ac])];
  if (restart) output.push(segment(0xdd, [0, restart]));
  function emit(first, last, shift, bits) {
    output.push(segment(0xda, [1, 1, 0, first, last, shift]));
    let marker = 0;
    for (let i = 0; i < 64; i += restart || 64) {
      if (i) output.push(Buffer.of(255, 208 + (wrongRestart ? 7 : marker++ % 8)));
      const block = bits.repeat(Math.min(64 - i, restart || 64));
      const packed = block.match(/.{1,8}/g).map(s => parseInt(s.padEnd(8, '1'), 2));
      output.push(Buffer.from(packed.flatMap(n => n === 255 ? [255, 0] : [n])));
    }
  }
  if (progressive) {
    emit(0, 0, 0, '0');
    emit(1, 63, 1, '01100');
    emit(1, 63, 16, '001');
  } else emit(0, 63, 0, '0101100');
  return Buffer.concat([...output, Buffer.of(255, 217)]);
}

test('L1 sequential, 8-bit extended, progressive AC refinement, restart count and marker order', () => {
  const result = checkPicture(wave(), 'wave.jpg');
  const actual = unpack(result);
  for (let x = 0; x < 64; x++) {
    const expected = Math.round(128 + 24 / Math.sqrt(32) * Math.cos((2 * (x % 8) + 1) * Math.PI / 16));
    assert.equal(actual[x * 4], expected);
  }
  for (const opts of [{ extended: true }, { progressive: true }, { restart: 7 }, { progressive: true, restart: 5 }]) {
    assert.deepEqual(checkPicture(wave(opts), 'wave.jpg'), result);
  }
  refused(wave({ restart: 7, wrongRestart: true }), 'bad-file', 'a.jpg');
});

test('L1 a progressive JPEG ending before a spectral band or its refinement asks for PNG', () => {
  const all = wave({ progressive: true });
  const marker = Buffer.of(255, 218);
  const firstAC = all.indexOf(marker, all.indexOf(marker) + 2);
  const lastAC = all.lastIndexOf(marker);
  for (const end of [firstAC, lastAC]) {
    const short = Buffer.concat([all.subarray(0, end), Buffer.of(255, 217)]);
    assert.throws(() => checkPicture(short, 'short.jpg'), e =>
      e instanceof DocError && e.code === 'bad-file' && /점진형 JPEG.*대역.*PNG/.test(e.message));
  }
});

test('L1 reject unused scan bytes, missing references, illegal and trailing tables', () => {
  const source = jpeg();
  const pos = m => source.indexOf(Buffer.of(255, m));
  const sos = pos(218), start = sos + 2 + source.readUInt16BE(sos + 2);
  const q = pos(219), dc = pos(196), h = pos(192);
  const reject = bytes => refused(bytes, 'bad-file', 'a.jpg');
  const change = (i, v) => {
    const b = Buffer.from(source);
    b[i] = v;
    reject(b);
  };
  change(q + 5, 0);
  reject(jpeg({ extra: [segment(0xdd, [0, 0]), segment(0xdd, [0, 0])] }));
  reject(jpeg({ extra: [segment(0xdb, [0, ...Array(64).fill(4)])] }));
  reject(jpeg({ extra: [segment(0xc4, [0x11, 1, ...Array(15).fill(0), 0x10])] }));
  reject(jpeg({ extra: [segment(0xc4, [0x12, 1, ...Array(15).fill(0), 0])] }));
  change(dc + 5, 3);
  change(sos + 5, 7);
  change(sos + 6, 17);
  change(sos + 7, 1);
  change(h + 12, 3);
  change(start - 2, 60);
  reject(Buffer.concat([source.subarray(0, q), source.subarray(dc)]));
  reject(Buffer.concat([source.subarray(0, dc), source.subarray(h)]));
  reject(Buffer.concat([source.subarray(0, start), Buffer.of(255, 217)]));
  reject(Buffer.concat([source, payload]));
  for (const tail of [payload, segment(0xdd, [0, 1]), segment(0xdb, [0, ...Buffer.alloc(64, 8)]), Buffer.of(255, 0)]) {
    reject(Buffer.concat([source.subarray(0, -2), tail, source.subarray(-2)]));
  }
});

test('L1 JPEG that cannot be used refused', () => {
  const name = 'a.jpg';
  refused(jpeg({ extra: [exif(6)] }), 'bad-file', name);
  refused(jpeg({ components: 4 }), 'bad-file', name);
  for (const marker of [0xc3, 0xc5, 0xc9, 0xca, 0xcc]) refused(jpeg({ marker }), 'bad-file', name);
  refused(jpeg({ scans: 33 }), 'bad-file', name);
  refused(jpeg({ scans: 32 }), 'bad-file', name);
  refused(jpeg({ extra: [segment(0xdc, [0, 1])] }), 'bad-file', name);
  refused(jpeg({ extra: [segment(0xdb, [0, ...Array(64).fill(1), 7])] }), 'bad-file', name);
  refused(jpeg({ extra: [segment(0xdb, Array(60).fill(1).fill(0, 0, 1))] }), 'bad-file', name);
  refused(jpeg({ extra: [segment(0xc4, [0, 255, 255, ...Array(14).fill(0)])] }), 'bad-file', name);
  refused(jpeg({ extra: [scan(200, 120)] }), 'bad-file', name);
  const whole = jpeg();
  refused(whole.subarray(0, -2), 'bad-file', name);
  refused(whole.subarray(0, 60), 'bad-file', name);
  refused(Buffer.concat([whole.subarray(0, 2), Buffer.alloc(900_000, 0xff)]), 'bad-file', name);
});

test('L1 1,000 damaged files give a picture or a DocError, each at once', () => {
  const next = random(20261230);
  const sources = [[png({ width: 90, height: 70 }), 'a.png'], [jpeg(), 'a.jpg'], [jpeg({ extra: [exif(1)] }), 'a.jpg']];
  let valid = 0;
  let slowest = 0;
  for (let i = 0; i < 1000; i++) {
    const [source, name] = sources[i % sources.length];
    let bytes = Buffer.from(source);
    for (let n = 0; n <= next() * 4; n++) bytes[Math.floor(next() * bytes.length)] = Math.floor(next() * 256);
    if (next() < 0.3) bytes = bytes.subarray(0, Math.floor(next() * bytes.length));
    const start = process.cpuUsage();
    let result;
    try {
      result = checkPicture(bytes, name);
    } catch (error) {
      assert.ok(error instanceof DocError && ['bad-file', 'too-large'].includes(error.code), 'case ' + i + ' ' + error);
    }
    const { user, system } = process.cpuUsage(start);
    slowest = Math.max(slowest, user + system);
    if (result) {
      valid++;
      assert.deepEqual(checkPicture(result.bytes, 'again.png').bytes, result.bytes, 'case ' + i);
    }
  }
  assert.ok(valid < 1000);
  assert.ok(slowest < 100_000, 'slowest ' + slowest + ' microseconds');
});

test('L1 many tiny parts take linear time', () => {
  const tiny = Array(80_000).fill(chunk('teSt'));
  const segments = Array(200_000).fill(segment(0xfe, []));
  const start = process.cpuUsage();
  assert.equal(checkPicture(png({ width: 64, height: 64, extra: tiny }), 'a.png').width, 64);
  assert.equal(checkPicture(jpeg({ extra: segments }), 'a.jpg').width, 200);
  const { user, system } = process.cpuUsage(start);
  assert.ok(user + system < 1_500_000);
});
