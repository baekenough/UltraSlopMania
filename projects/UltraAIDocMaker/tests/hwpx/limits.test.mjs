import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hwpToHwpx, validateHwpx } from '../../skills/ultra-ai-doc-maker/lib/adapters/kordoc.mjs';
import { readZip, writeZip } from '../../skills/ultra-ai-doc-maker/lib/adapters/zip.mjs';
import { loadDependency } from '../../skills/ultra-ai-doc-maker/lib/setup/runtime.mjs';
import { openHwpx } from '../../skills/ultra-ai-doc-maker/lib/hwpx/package.mjs';
import { readHwpxContent } from '../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs';
import { checkHwpx } from '../../skills/ultra-ai-doc-maker/lib/hwpx/validate.mjs';
import { hwpxToDocx } from '../../skills/ultra-ai-doc-maker/lib/docx/convert.mjs';
import { digest, loadForm, openOwnForm } from '../../skills/ultra-ai-doc-maker/lib/forms/fetch.mjs';
import { readExchange } from '../../skills/ultra-ai-doc-maker/lib/exchange/read.mjs';

const marks = { code: 'too-large', message: /160,000/ };
const size = { code: 'too-large', message: /32\s?MB/ };

function pack(parts) {
  return writeZip(new Map([
    ['mimetype', Buffer.from('application/hwp+zip')],
    ['Contents/header.xml', Buffer.from('<h/>')],
    ['Contents/section0.xml', Buffer.from('<s/>')],
    ['Contents/content.hpf', Buffer.from('<p/>')],
    ...parts,
  ]), { stored: ['mimetype'] });
}

// Count raw opening delimiters even in CDATA. This exercises both boundaries
// without ever building a large tree on a version missing the check.
function marked(total) {
  const literal = n => Buffer.from('<r><![CDATA[' + '<'.repeat(n - 3) + ']]></r>');
  return pack([
    ['META-INF/metadata.RDF', literal(80_000)],
    ['Contents/other.XML', literal(total - 80_003)],
    ['BinData/picture.bin', Buffer.alloc(200_000, 60)],
  ]);
}

async function assertEarly(t, operation, expected = marks) {
  const { DOMParser } = await loadDependency('@xmldom/xmldom');
  const parse = t.mock.method(DOMParser.prototype, 'parseFromString');
  await assert.rejects(operation, expected);
  assert.equal(parse.mock.callCount(), 0);
}

test('SEC-15: count XML, HPF and RDF together and exclude binary parts', async t => {
  const pkg = await openHwpx(marked(160_000));
  assert.equal(pkg.xml('Contents/header.xml').documentElement.localName, 'h');
  await assertEarly(t, () => openHwpx(marked(160_001)));
});

test('SEC-15: respect the inclusive 32 MB limit across compressed parts', async t => {
  const xml = Buffer.alloc(16_000_000, 32);
  xml.write('<r/>');
  const document = extra => pack([
    ['Contents/a.xml', xml],
    ['Contents/b.xml', xml.subarray(0, xml.length - 12 + extra)],
  ]);
  const pkg = await openHwpx(document(0));
  assert.equal(pkg.names().length, 6);
  await assertEarly(t, () => openHwpx(document(1)), size);
});

for (const inspect of [hwpToHwpx, validateHwpx, checkHwpx, readHwpxContent, hwpxToDocx]) {
  test('SEC-15: reject all excess parts before the first DOM in ' + inspect.name, async t => {
    await assertEarly(t, () => inspect(marked(160_001)));
  });
}

test('SEC-15: a missing header does not exempt other XML from the limit', async t => {
  const entries = readZip(marked(160_000));
  entries.delete('Contents/header.xml');
  entries.set('extra.xml', Buffer.from('<x></x>'));
  await assertEarly(t, () => openHwpx(writeZip(entries)));
});

test('SEC-15: a plain ZIP with XML follows the general ZIP limits', () => {
  const data = Buffer.from('<r><![CDATA[' + '<'.repeat(160_001) + ']]></r>');
  const zip = writeZip(new Map([['unrelated.xml', data]]));
  assert.equal(readZip(zip).get('unrelated.xml').length, data.length);
});

for (const route of ['own', 'download', 'exchange']) {
  test('SEC-15: refuse an HWPX before parsing a form from ' + route, async t => {
    const home = await mkdtemp(join(tmpdir(), 'uadm-budget-'));
    t.after(() => rm(home, { recursive: true, force: true }));
    const env = { HOME: home, UADM_DATA_DIR: join(home, 'data') };
    const bytes = marked(160_001);
    if (route === 'own') {
      return assertEarly(t, () => openOwnForm(bytes, '가온시.hwpx', env));
    }
    if (route === 'exchange') {
      const name = Buffer.from('form.hwpx').toString('base64');
      const payload = Buffer.from(bytes).toString('base64');
      const xml = '<pack><header/><contents><content content-role="attach" filename="' + name +
        '" content-type="application/hwp+zip">' + payload + '</content></contents></pack>';
      const [part] = readExchange(Buffer.from(xml)).parts;
      assert.equal(part.name, 'form.hwpx');
      return assertEarly(t, () => openOwnForm(part.bytes, part.name, env));
    }
    const source = join(home, 'forms.ndjson');
    const entry = { id: 'F0001', name: '가온시', status: 'listed', licence: { ship: false },
      url: 'https://www.law.go.kr/test', format: 'hwpx', bytes: bytes.length, sha256: digest(bytes) };
    await writeFile(source, JSON.stringify(entry));
    const options = { source, root: home, request: async () => new Response(bytes) };
    return assertEarly(t, () => loadForm({ id: entry.id, network: true, env }, options));
  });
}
