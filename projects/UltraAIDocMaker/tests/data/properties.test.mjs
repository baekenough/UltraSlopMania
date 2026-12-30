import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { readZip, writeZip } from '../../skills/ultra-ai-doc-maker/lib/adapters/zip.mjs';
import { skill } from './build.mjs';
import { checkProperties, oleStreams, summarySlots } from './properties.mjs';

const files = new URL('data/files/', skill);
const shipped = readdirSync(files, { withFileTypes: true }).filter(entry => entry.isFile());
const rows = readFileSync(new URL('data/forms.ndjson', skill), 'utf8').trimEnd().split('\n').map(JSON.parse);
const byId = new Map(rows.map(row => [row.id, row]));

test('All shipped files have a public original and a distinct distribution digest', () => {
  assert.equal(shipped.length, 26);
  const changed = rows.filter(row => Object.hasOwn(row, 'originalSha256'));
  assert.deepEqual(changed.map(row => row.id), shipped.map(f => f.name.split('.')[0]).sort());
  assert.equal(new Set(changed.map(row => row.originalSha256)).size, 26);
  for (const row of changed) {
    assert.match(row.originalSha256, /^[a-f0-9]{64}$/);
    assert.notEqual(row.originalSha256, row.sha256);
  }
});

for (const entry of shipped) {
  const [id] = entry.name.split('.');
  assert.ok(/^F\d{4}$/.test(id));
  test(id + ' has empty identity properties and matches its catalogue and map', () => {
    const row = byId.get(id);
    assert.equal(entry.name, id + '.' + row.format);
    const bytes = readFileSync(new URL(entry.name, files));
    checkProperties(bytes, row.format);
    assert.equal(bytes.length, row.bytes);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), row.sha256);
    const map = JSON.parse(readFileSync(new URL('data/maps/' + id + '.json', skill), 'utf8'));
    assert.equal(map.form, id);
    assert.equal(map.sha256, row.sha256);
  });
}

test('The HWP check rejects data in either cleared string, including stale padding', () => {
  const bytes = readFileSync(new URL('F0620.hwp', files));
  const summary = oleStreams(bytes).get('\u0005HwpSummaryInformation');
  const start = bytes.indexOf(summary);
  assert.ok(start >= 0);
  for (const id of [4, 8]) {
    const { offset, end } = summarySlots(summary).find(slot => slot.id === id);
    const altered = Buffer.from(bytes);
    altered[start + end - 1] = 1;
    assert.throws(() => checkProperties(altered, 'hwp'), /author|last saved by/);
    altered.writeUInt32LE(2, start + offset + 4);
    assert.throws(() => checkProperties(altered, 'hwp'), /author|last saved by/);
  }
});

test('The HWPX check rejects a nonempty creator or last saver without printing it', () => {
  const bytes = readFileSync(new URL('F0289.hwpx', files));
  const entries = readZip(bytes);
  const part = 'Contents/content.hpf';
  const original = Buffer.from(entries.get(part)).toString();
  for (const key of ['creator', 'lastsaveby']) {
    const tag = new RegExp('(<opf:meta name="' + key + '"[^>]*>)');
    entries.set(part, Buffer.from(original.replace(tag, '$1' + '&#49;')));
    assert.throws(() => checkProperties(Buffer.from(writeZip(entries)), 'hwpx'), /HWPX author/);
  }
});
