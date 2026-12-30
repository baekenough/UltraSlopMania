import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { openRhwp } from '../../skills/ultra-ai-doc-maker/lib/adapters/rhwp.mjs';
import { parseXml } from '../../skills/ultra-ai-doc-maker/lib/adapters/xml.mjs';
import { readZip } from '../../skills/ultra-ai-doc-maker/lib/adapters/zip.mjs';
import { loadDependency } from '../../skills/ultra-ai-doc-maker/lib/setup/runtime.mjs';
import { skill } from './build.mjs';
import { checkProperties, oleStreams, summarySlots } from './properties.mjs';

// Compare originals in place. Only identifiers, counts and result codes may be printed.
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

function same(left, right) {
  if (!isDeepStrictEqual(left, right)) throw new Error('Comparison failed');
}

// Only hold extracted search strings in memory. Never include them in assertion output.
/** @param {Buffer} bytes @param {string} format */
function originalFields(bytes, format) {
  if (format === 'hwp') {
    const summary = oleStreams(bytes).get('\u0005HwpSummaryInformation');
    const values = new Map();
    for (const { id, offset } of summarySlots(summary)) {
      if (![4, 5, 8].includes(id)) continue;
      same(summary.readUInt32LE(offset), 31);
      const length = summary.readUInt32LE(offset + 4);
      values.set(id, summary.toString('utf16le', offset + 8, offset + 8 + 2 * (length - 1)));
    }
    return [values.get(4), values.get(8), values.get(5)];
  }
  const part = readZip(bytes).get('Contents/content.hpf');
  const xml = parseXml(Buffer.from(part).toString());
  const values = new Map(Array.from(xml.getElementsByTagName('opf:meta'),
    node => [node.getAttribute('name'), node.textContent]));
  return [values.get('creator'), values.get('lastsaveby'), values.get('keyword')];
}

/** @param {object[]} rows @param {object[]} research @param {string} directory */
function personalMarkers(rows, research, directory) {
  const markers = new Set();
  for (const row of rows) {
    const source = research.find(item => item.id === row.id);
    const original = readFileSync(join(directory, source.path));
    same(digest(original), row.originalSha256);
    const [creator, editor, keyword] = originalFields(original, row.format);
    for (const field of [creator, editor]) {
      same(typeof field, 'string');
      // Short tokens, the built-in XML metric and a repeated publication keyword
      // occur in legitimate content. The properties themselves must always be empty.
      if (field.length > 1 && !/^user$/i.test(field) && field !== keyword) {
        markers.add(field.normalize('NFC'));
      }
    }
  }
  return markers;
}

/** @param {Buffer} original @param {Buffer} shipped */
function compareHwp(original, shipped) {
  same(original.length, shipped.length);
  const before = oleStreams(original);
  const after = oleStreams(shipped, true);
  same([...before.keys()], [...after.keys()]);
  for (const [name, bytes] of before) {
    const expected = Buffer.from(bytes);
    if (name === '\u0005HwpSummaryInformation') {
      for (const { id, offset } of summarySlots(bytes)) {
        if (id !== 4 && id !== 8) continue;
        same(bytes.readUInt32LE(offset), 31);
        const length = bytes.readUInt32LE(offset + 4);
        expected.writeUInt32LE(1, offset + 4);
        expected.fill(0, offset + 8, offset + 8 + length * 2);
      }
    } else if (name === '_LinkDoc') {
      // The first UTF-16 code unit is already NUL. Preserve the four option bytes.
      same(bytes.readUInt16LE(0), 0);
      expected.fill(0, 0, 520);
    }
    same(expected, after.get(name));
  }
}

/** @param {Buffer} bytes */
function zipLayout(bytes) {
  const end = bytes.lastIndexOf(Buffer.from('504b0506', 'hex'));
  let p = bytes.readUInt32LE(end + 16);
  const records = [];
  for (let i = 0; i < bytes.readUInt16LE(end + 10); i++) {
    same(bytes.readUInt32LE(p), 0x02014b50);
    const length = bytes.readUInt16LE(p + 28);
    const offset = bytes.readUInt32LE(p + 42);
    const method = bytes.readUInt16LE(p + 10);
    same(method, bytes.readUInt16LE(offset + 8));
    const id = bytes.toString('utf8', p + 46, p + 46 + length);
    records.push({ id, offset, method, timestamp: bytes.readUInt32LE(p + 12) });
    p += 46 + length + bytes.readUInt16LE(p + 30) + bytes.readUInt16LE(p + 32);
  }
  same(p, end);
  return {
    central: records.map(({ id, method, timestamp }) => ({ id, method, timestamp })),
    local: records.sort((a, b) => a.offset - b.offset).map(record => record.id),
  };
}

/** @param {Buffer} original @param {Buffer} shipped */
function compareHwpx(original, shipped) {
  same(zipLayout(original), zipLayout(shipped));
  const before = readZip(original);
  const after = readZip(shipped);
  same([...before.keys()], [...after.keys()]);
  for (const [part, payload] of before) {
    let expected = Buffer.from(payload);
    if (part === 'Contents/content.hpf') {
      const field = /(<opf:meta\b[^>]*\bname="(?:creator|lastsaveby)"[^>]*>)[^<]*(<\/opf:meta>)/gu;
      expected = Buffer.from(expected.toString().replace(field, '$1$2'));
    }
    same(expected, Buffer.from(after.get(part)));
  }
}

/** @param {object} viewer @param {Buffer} bytes */
function renderedPages(viewer, bytes) {
  const document = viewer.open(bytes);
  try {
    return Array.from({ length: document.pages }, (_, page) => {
      const svg = document.svg(page);
      same(svg.includes('<svg'), true);
      return digest(svg);
    });
  } finally {
    document.close();
  }
}

/** @param {object} kordoc @param {object} viewer @param {Buffer} bytes @param {string} format
 * @param {boolean} distributed */
async function measure(kordoc, viewer, bytes, format, distributed) {
  const hwp = format === 'hwp';
  const doc = await (hwp ? kordoc.parseHwp(bytes) : kordoc.parseHwpx(bytes));
  same(doc.success, true);
  if (distributed) same(Boolean(doc.metadata.author), false);
  const { title, createdAt, modifiedAt, pageCount } = doc.metadata;
  const graph = hwp ? kordoc.renderHwp5Pages(bytes, {}) : await kordoc.renderHwpxToSvg(bytes, {});
  const images = hwp ? [...graph.pageSvgs.values()] : [graph.svg];
  const count = hwp ? images.length : graph.pageCount;
  same(count > 0 && images.every(svg => svg.includes('<svg')), true);
  const rhwp = renderedPages(viewer, bytes);
  same(rhwp.length > 0, true);
  return {
    text: doc.markdown, blocks: doc.blocks, pictures: doc.images, outline: doc.outline,
    title, createdAt, modifiedAt, pageCount, count, kordoc: images.map(digest), rhwp,
  };
}

/** @param {string} directory */
async function verify(directory) {
  const research = JSON.parse(readFileSync(join(directory, 'forms.json'), 'utf8')).forms;
  const catalogue = readFileSync(new URL('data/forms.ndjson', skill), 'utf8').trimEnd().split('\n').map(JSON.parse);
  const rows = catalogue.filter(row => row.originalSha256);
  same(rows.length, 26);
  const markers = personalMarkers(rows, research, directory);
  const kordoc = await loadDependency('kordoc');
  const viewer = await openRhwp({
    module: await loadDependency('@rhwp/core'),
    wasm: readFileSync(join(process.env.UADM_RUNTIME_DIR, 'node_modules/@rhwp/core/rhwp_bg.wasm')),
  });
  for (const row of rows) {
    let stage = 'hash';
    try {
      const published = research.find(item => item.id === row.id);
      const original = readFileSync(join(directory, published.path));
      const shipped = readFileSync(new URL('data/files/' + row.id + '.' + row.format, skill));
      same(digest(original), published.sha256);
      same(published.sha256, row.originalSha256);
      same(digest(shipped), row.sha256);
      same(shipped.length, row.bytes);
      stage = 'streams';
      checkProperties(shipped, row.format, markers);
      if (row.format === 'hwp') compareHwp(original, shipped);
      else compareHwpx(original, shipped);
      stage = 'original';
      const before = await measure(kordoc, viewer, original, row.format, false);
      stage = 'distribution';
      const after = await measure(kordoc, viewer, shipped, row.format, true);
      for (const key of Object.keys(before)) {
        stage = key;
        same(before[key], after[key]);
      }
      console.log(row.id, before.count, before.rhwp.length, 'PASS');
    } catch {
      console.error(row.id, stage, 'FAIL');
      process.exitCode = 1;
    }
  }
}

verify(process.argv[2]).catch(() => {
  console.error('Publication check failed');
  process.exitCode = 1;
});
