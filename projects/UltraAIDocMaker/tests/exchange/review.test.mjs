import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readExchange } from '../../skills/ultra-ai-doc-maker/lib/exchange/read.mjs';
import { checkStructure } from '../../skills/ultra-ai-doc-maker/lib/exchange/check.mjs';
import { pack, pubdoc, exchangepack } from './fixtures.mjs';

const read = xml => readExchange(Buffer.from(xml));
const utfPack = pack.replace('encoding="EUC-KR"', 'encoding="UTF-8"')
  .replace(/<send-name>.*?<\/send-name>/, '<send-name/>')
  .replace(/<title>.*?<\/title>/, '<title/>').replace(/<send-gw>.*?<\/send-gw>/, '<send-gw/>')
  .replace('dept="sKG/wrD6" name="sKG/wsDO"', 'dept="" name=""');

test('P10-01 apply the shared filename policy before keeping an attachment name', () => {
  const unsafe = ['a'.repeat(120) + '.txt', 'a\u2028b.txt', 'a\u2029b.txt', 'CONIN$.txt', 'CONOUT$', 'a\u3164b.txt'];
  const names = unsafe.map(name => {
    const result = read(utfPack.replace('sKG/wr3DLnR4dA==', Buffer.from(name).toString('base64')));
    return [result.parts[0].name, result.issues.some(i => i.path.endsWith('/@filename'))];
  });
  assert.deepEqual(names, unsafe.map(() => ['part-1.bin', true]));
  const eighty = '가'.repeat(76) + '.txt';
  const accepted = read(utfPack.replace('sKG/wr3DLnR4dA==', Buffer.from(eighty).toString('base64')));
  assert.equal(accepted.parts[0].name, eighty);
  assert.deepEqual(accepted.issues, []);
});

test('P10-02 inspect at most 4096 bytes for an encoding declaration, never guess past it', () => {
  const start = '<?xml version="1.0"';
  const end = 'encoding="UTF-8"?>';
  const padding = ' '.repeat(4096 - start.length - end.length);
  const body = pubdoc.slice(pubdoc.indexOf('?>') + 2);
  assert.equal(read(start + padding + end + body).document.organ, '가온시');
  assert.throws(() => read(start + padding + ' ' + end + body), { code: 'too-large' });
  assert.throws(() => read(start + ' '.repeat(8192) + body), { code: 'too-large' });
});

test('P10-02 long XML declaration cannot cause a second unbudgeted string allocation', () => {
  const bytes = Buffer.from('<?xml version="1.0"' + ' '.repeat(50000000)
    + 'encoding="UTF-8"?><!-- 0000000 NOT FOR EXCHANGE --><pubdoc/>');
  const original = Buffer.prototype.toString;
  let largest = 0;
  try {
    Buffer.prototype.toString = function (encoding, start = 0, end = this.length) {
      if (encoding === 'latin1') largest = Math.max(largest, end - start);
      return original.call(this, encoding, start, end);
    };
    try {
      readExchange(bytes);
    } catch (error) {
      assert.equal(error.code, 'too-large');
    }
  } finally {
    Buffer.prototype.toString = original;
  }
  assert.ok(largest <= 4096, 'largest encoding probe in bytes: ' + largest);
});

test('P10-03 row spans stay inside their own thead, tfoot or tbody', () => {
  const table = '<table><thead><tr><td rowspan="5">H</td><td>H2</td></tr></thead>' +
    '<tbody><tr><td>B1</td><td>B2</td></tr></tbody></table>';
  const input = pubdoc.replace(/<content>[\s\S]*?<\/content>/, '<content>' + table + '</content>');
  const { cells, rows, cols } = read(input).document.content[0];
  assert.deepEqual([rows, cols], [2, 2]);
  assert.deepEqual(cells.map(cell => [cell.r, cell.c, cell.rs]), [[0, 0, 1], [0, 1, 1], [1, 0, 1], [1, 1, 1]]);
  const more = input.replace('<tbody>', '<tfoot><tr><td rowspan="9"/></tr></tfoot>' +
    '<tbody><tr><td rowspan="8"/></tr></tbody><tbody>');
  const expanded = read(more).document.content[0];
  assert.deepEqual(expanded.cells.map(cell => cell.c), [0, 1, 0, 0, 0, 1]);
  assert.ok(expanded.cells.every(cell => cell.rs === 1));
});

test('P10-03 place the whole colspan in a free range instead of overlapping a prior row', () => {
  const table = '<table><tr><td>A</td><td rowspan="2" colspan="2">B</td></tr>' +
    '<tr><td colspan="2">C</td><td>D</td></tr></table>';
  const input = pubdoc.replace(/<content>[\s\S]*?<\/content>/, '<content>' + table + '</content>');
  const result = read(input).document.content[0];
  assert.deepEqual(result.cells.map(cell => [cell.r, cell.c, cell.rs, cell.cs]),
    [[0, 0, 1, 1], [0, 1, 2, 2], [1, 3, 1, 2], [1, 5, 1, 1]]);
  assert.equal(result.cols, 6);
});

test('P10-04 distinguish root attributes from fields relative to the header', () => {
  for (const [xml, name] of [[pack, 'pack'], [exchangepack, 'exchangepack']]) {
    const { header } = read(xml);
    assert.equal(header['/' + name + '/@filename'], xml.match(/filename="([^"]+)"/)[1]);
    assert.ok(!Object.hasOwn(header, 'filename'));
  }
  assert.equal(read(pack).header['doc-type/@dept'], '가온과');
});

const separate = utfPack.replace('text/plain', 'sepFile').replace('charset="EUC-KR"', 'charset="UTF-8"');

test('P10-04 read escaped href once and keep literal query delimiters intact', () => {
  const html = '<a href="https://example.invalid/dl?a=1&amp;b=2">down</a>';
  const next = "<a href='https://example.invalid/?a=1&#38;b=2&c=3&amp;amp;'>test</a>";
  const second = separate.match(/<content .*?<\/content>/)[0].replace('sKG/wr3DLnR4dA==', 'YS50eHQ=')
    .replace('s7u/6w==', Buffer.from(next).toString('base64'));
  const input = separate.replace('s7u/6w==', Buffer.from(html).toString('base64')).replace('</contents>', second + '</contents>');
  const { header, parts } = read(input);
  assert.deepEqual(Object.values(header).filter(v => v.startsWith('https://')), [
    'https://example.invalid/dl?a=1&b=2', 'https://example.invalid/?a=1&b=2&c=3&amp;',
  ]);
  assert.equal(header['/pack/contents/content/sepFile'], 'https://example.invalid/dl?a=1&b=2');
  assert.equal(header['/pack/contents/content[2]/sepFile'], 'https://example.invalid/?a=1&b=2&c=3&amp;');
  assert.deepEqual(parts[0].bytes, Buffer.from(html));
});

test('P10-04 avoid copying a large href-less part to the header and preserve a plain URL', () => {
  const text = 'Z'.repeat(100000);
  const result = read(separate.replace('s7u/6w==', Buffer.from(text).toString('base64')));
  const values = Object.entries(result.header).filter(([key]) => key.endsWith('/sepFile'));
  assert.equal(values.length, 1);
  assert.ok(values[0][1].length === 0);
  assert.equal(result.parts[0].size, text.length);
  const url = 'https://example.invalid/file?a=1&b=2';
  assert.equal(read(separate.replace('s7u/6w==', Buffer.from(url).toString('base64')))
    .header['/pack/contents/content/sepFile'], url);
});

// Minimal DOM nodes for the structure-only API. Never serialized.
function element(nodeName, attributes = {}, childNodes = []) {
  return { nodeType: 1, nodeName, childNodes,
    attributes: Object.entries(attributes).map(([name, value]) => ({ name, value })) };
}

test('P10-05 direct DOM enumeration values accept XML whitespace only', () => {
  const type = element('doc-type', { type: '\tsend\n', dept: '', name: '' });
  const header = element('header', {}, [
    ...['send-orgcode', 'send-id', 'send-name', 'receive-id', 'date', 'title', 'doc-id'].map(name => element(name)),
    type, element('send-gw'), element('dtd-version'), element('xsl-version'),
  ]);
  const dom = { documentElement: element('pack', { filename: '0000000' }, [header, element('contents')]) };
  assert.deepEqual(checkStructure(dom, 'pack'), []);
  for (const invalid of ['se\tnd', 'send\u00a0']) {
    type.attributes[0].value = invalid;
    assert.deepEqual(checkStructure(dom, 'pack').map(i => i.path), ['/pack/header/doc-type/@type']);
  }
});

test('P10-05 direct DOM ID and IDREFS use the same XML whitespace rules', () => {
  const target = element('td', { headers: ' \tfirst\r\nsecond ' });
  const tr = element('tr', {}, [element('th', { id: '\tfirst ' }), element('th', { id: 'second\n' }), target]);
  const content = element('content', {}, [element('table', {}, [tr])]);
  const root = element('pubdoc', {}, [element('body', {}, [element('title'), content])]);
  // This fragment intentionally omits head and foot. Only that issue is expected.
  assert.deepEqual(checkStructure(root, 'pubdoc').map(i => i.path), ['/pubdoc']);
  target.attributes[0].value = '\r\t\n';
  assert.ok(checkStructure(root, 'pubdoc').some(i => i.path.endsWith('/@headers')));
});
