import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readExchange } from '../../skills/ultra-ai-doc-maker/lib/exchange/read.mjs';
import { entities } from '../../skills/ultra-ai-doc-maker/lib/exchange/models.mjs';
import { pack, exchangepack, pubdoc } from './fixtures.mjs';

const read = xml => readExchange(Buffer.from(xml));
const badFile = { code: 'bad-file' };
const tooLarge = { code: 'too-large' };

test('A19 PUBLIC and SYSTEM identifiers, XSL and processing instructions are inert', () => {
  for (const external of ['', ' SYSTEM "file:///unavailable/none.dtd"',
    ' PUBLIC "-//KORGOVERN//DTD PUBDOC 2.0//EN" "https://example.invalid/test.dtd"']) {
    const xml = pubdoc.replace('<pubdoc>', '<?xml-stylesheet href="file:///no-sheet"?>' +
      '<!DOCTYPE pubdoc' + external + '><pubdoc>');
    assert.deepEqual(read(xml), read(pubdoc));
  }
});

test('A19 internal subsets, external entity declarations, expansion bomb and duplicate DOCTYPE fail closed', () => {
  const doc = '<!DOCTYPE pubdoc>';
  for (const declaration of [
    '<!DOCTYPE pubdoc []>',
    '<!DOCTYPE pubdoc SYSTEM "ignore" [<!ENTITY local SYSTEM "file:///no">]>',
    '<!DOCTYPE pubdoc [<!ENTITY a "x"><!ENTITY b "&a;&a;&a;"><!ENTITY c "&b;&b;&b;">]>',
    '<!ENTITY a "x">',
    doc + doc,
    '<!DOCTYPE pack>',
    '<!doctype pubdoc>',
    '<!DOCTYPE pubdoc PUBLIC "missing">',
  ]) {
    const xml = pubdoc.replace('<pubdoc>', declaration + '<pubdoc>').replace('끝.', '&c;');
    assert.throws(() => read(xml), badFile);
    assert.throws(() => read(xml.replace('&c;', 'ok')), badFile);
  }
  const embedded = pubdoc.replace('<pubdoc>', '<!DOCTYPE pubdoc []><pubdoc>');
  const nested = pack.replace('role="attach"', 'role="pubdoc"')
    .replace('sKG/wr3DLnR4dA==', 'cHViZG9jLnhtbA==')
    .replace('s7u/6w==', Buffer.from(embedded).toString('base64'));
  assert.equal(read(nested).document, null);
  assert.match(read(nested).issues[0].message, /DOCTYPE/);
});

test('A19 XML, numeric and all fixed XHTML references work once in text and attributes', () => {
  const references = Object.keys(entities).map(name => '&' + name + ';').join('');
  const xml = pubdoc.replace('끝.', references + '&#44032;&#x1F604;&amp;lt;<![CDATA[&notAnEntity;]]>')
    .replace('href="https://example.invalid"', 'href="a&amp;b&#x2f;c"');
  const { document, issues } = read(xml);
  assert.deepEqual(issues, []);
  assert.equal(document.content.at(-1).text,
    String.fromCodePoint(...Object.values(entities)) + '가😄&lt;&notAnEntity;');
  assert.equal(document.fields['body/content/p/a/@href'], 'a&b/c');
  for (const token of ['&unknown;', '&constructor;', '&__proto__;', '&#0;', '&#xD800;', '&#1114112;',
    '&#xFFFF;', '&#X41;', '&#;', '&amp', ']]>', '\u0001']) {
    assert.throws(() => read(pubdoc.replace('끝.', token)), badFile);
    if (token !== ']]>') assert.throws(() => read(pubdoc.replace('adjust', token)), badFile);
  }
});

test('A19 malformed XML is never repaired by the reader', () => {
  assert.throws(() => readExchange('text'), badFile);
  assert.throws(() => read(''), badFile);
  for (const [before, after] of [
    ['<organ>', '<organ bad>'], ['<p>', '<p class="a"class="b">'],
    ['<p>', '<p class="a" class="a">'], ['<p>', '<p class="<">'], ['<p>', '<p / >'],
    ['<p>', '<p class=abc>'], ['<p>', '<1name>'], ['</organ>', '</ORGan>'],
    ['</pubdoc>', ''], ['</pubdoc>', '</pubdoc><pubdoc/>'], ['</pubdoc>', '</pubdoc>bad'],
    ['<pubdoc>', '<!-- a -- b --><pubdoc>'], ['<pubdoc>', '<?XML?><pubdoc>'],
    ['<pubdoc>', '<![CDATA[outside]]><pubdoc>'], ['encoding', 'bad-encoding'],
    ['<pubdoc>', '<pubdoc><!DOCTYPE pubdoc>'], ['<?xml', ' <?xml'],
  ]) assert.throws(() => read(pubdoc.replace(before, after)), badFile);
  assert.throws(() => read(pubdoc.replaceAll('pubdoc', 'constructor')), badFile);
  const unexpected = read(pack.replace('<header>', '<header><__proto__/>'));
  assert.equal(unexpected.valid, false);
  assert.equal(Object.getPrototypeOf(unexpected.header), Object.prototype);
});

test('A19 absent encoding uses EUC-KR, declared encodings are fatal with byte location', () => {
  const noDeclaration = pack.slice(pack.indexOf('\n'));
  assert.equal(read(noDeclaration).header.title, '가온시 시험');
  const ascii = pubdoc.replace(/[^\x00-\x7F]/g, '?').replace(/^<\?xml.+\?>/, '');
  const position = ascii.indexOf('<organ>') + '<organ>'.length;
  const korean = Buffer.concat([Buffer.from(ascii.slice(0, position)),
    Buffer.from([0xb0, 0xa1, 0xbf, 0xc2, 0xbd, 0xc3]), Buffer.from(ascii.slice(position + 3))]);
  assert.equal(readExchange(korean).document.organ, '가온시');
  assert.equal(readExchange(Buffer.from('\ufeff' + pubdoc.replace('UTF-8', 'UTF-16'), 'utf16le')).document.organ, '가온시');
  assert.equal(read('\ufeff' + pubdoc).document.organ, '가온시');
  assert.throws(() => read('\ufeff' + pack), badFile);
  assert.throws(() => read(pubdoc.replace('UTF-8', 'not-a-charset')), badFile);
  for (const input of [korean, Buffer.from(pubdoc)]) {
    const index = input.indexOf('<organ>') + '<organ>'.length;
    input[index] = 0xff;
    assert.throws(() => readExchange(input), error => {
      assert.equal(error.code, 'bad-file');
      assert.equal(error.detail.issues[0].path, '/');
      assert.ok(error.message.includes(index + 1 + '번째 바이트'));
      return true;
    });
  }
  const broken = read(pack.replace('sKG/wr3D</send-name>', '/w==</send-name>'));
  assert.equal(broken.header['send-name'], '');
  assert.ok(broken.issues.some(i => i.path.endsWith('/send-name') && i.message.includes('1번째 바이트')));
  const wrongName = read(pack.replace('sKG/wr3DLnR4dA==', '/w=='));
  assert.ok(wrongName.issues.some(i => i.path.endsWith('/@filename') && i.message.includes('바이트')));
  assert.equal(wrongName.parts[0].name, 'part-1.bin');
});

test('A19 Base64 alphabet, padding, nonzero unused bits, transfer encoding and wrapping', () => {
  for (const invalid of ['!', 'AAA', 'AA=Z', 'AB==', 'AAB=', 'A===', 'AAAA====', '____', '-abc', 'AAA\u000b']) {
    if (invalid.endsWith('\u000b')) {
      assert.throws(() => read(pack.replace('s7u/6w==', invalid)), badFile);
      continue;
    }
    const result = read(pack.replace('s7u/6w==', invalid));
    assert.equal(result.parts.length, 0, invalid);
    assert.match(result.issues[0].message, /Base64/);
  }
  const wrapped = pack.replace('s7u/6w==', '\r\ns7u/\t 6w==\r\n');
  assert.deepEqual(read(wrapped), read(pack));
  assert.equal(read(pack.replace('role="attach"', 'role="attach" content-transfer-encoding="text"')).parts.length, 0);
  assert.match(read(exchangepack.replace('64K07Jqp', 'AAAA'.repeat(20))).issues[0].message, /76자/);
  assert.deepEqual(read(exchangepack.replace('64K07Jqp', 'AAAA'.repeat(19) + '\nAAAA')).issues, []);
  for (const field of ['doc-type/@dept', 'doc-type/@name', 'title']) {
    const before = { 'doc-type/@dept': 'sKG/wrD6', 'doc-type/@name': 'sKG/wsDO', title: 'sKG/wr3DIL3Dx+g=' }[field];
    assert.ok(read(pack.replace(before, '!')).issues.some(i => i.path.endsWith(field)));
  }
});

test('A19 no directory traversal, ambiguous names, control characters or case-insensitive collisions', () => {
  const utf = pack.replace('encoding="EUC-KR"', 'encoding="UTF-8"')
    .replace(/<send-name>.*?<\/send-name>/, '<send-name/>')
    .replace(/<title>.*?<\/title>/, '<title/>').replace(/<send-gw>.*?<\/send-gw>/, '<send-gw/>')
    .replace('dept="sKG/wrD6" name="sKG/wsDO"', 'dept="" name=""');
  for (const name of ['../x', '..\\x', '/etc/x', 'C:\\x', 'a:b', 'NUL.txt', 'aux', '.env', '.', '..', '',
    'test.', 'test ', 'a\0b', 'test\u202Efdp', '긴'.repeat(90)]) {
    const result = read(utf.replace('sKG/wr3DLnR4dA==', Buffer.from(name).toString('base64')));
    assert.equal(result.parts[0].name, 'part-1.bin', name);
    assert.ok(result.issues.some(i => i.path.endsWith('/@filename')));
  }
  const names = ['A.txt', 'a.txt', '가.txt', '가.txt'.normalize('NFD'), 'part-2.bin'];
  const sample = utf.match(/<content .*?<\/content>/)[0];
  const result = read(utf.replace(sample, names.map(name =>
    sample.replace('sKG/wr3DLnR4dA==', Buffer.from(name).toString('base64'))).join('')));
  assert.deepEqual(result.parts.map(p => p.name), ['A.txt', 'part-2.bin', '가.txt', 'part-4.bin', 'part-5.bin']);
});

test('A19 maximum depth 100 and 1,000 parts are inclusive; checks precede part decoding', () => {
  const deep = pubdoc.replace('끝.', '<b>'.repeat(96) + '끝.' + '</b>'.repeat(96));
  assert.equal(read(deep).valid, true);
  assert.throws(() => read(deep.replace('끝.', '<b>끝.</b>')), tooLarge);
  const part = pack.match(/<content .*?<\/content>/)[0];
  assert.equal(read(pack.replace(part, part.repeat(1000))).parts.length, 1000);
  assert.throws(() => read(pack.replace(part, part.replace('s7u/6w==', '!').repeat(1001))), tooLarge);
  assert.throws(() => readExchange(new Uint8Array(100 * 1024 * 1024 + 1)), tooLarge);
});

test('A19 200 MiB aggregate decode budget includes nested XML, even across duplicate parts', () => {
  // Deliberately invalid, repeated zero-code documents. Keep each blob small
  // so the reader must share one budget across all parts.
  const fragment = '<!-- 0000000 NOT FOR EXCHANGE --><pubdoc>' + ' '.repeat(64 * 1024) + '</pubdoc>';
  const many = pack.match(/<content .*?<\/content>/)[0].replace('role="attach"', 'role="pubdoc"')
    .replace('sKG/wr3DLnR4dA==', 'cHViZG9jLnhtbA==')
    .replace('s7u/6w==', Buffer.from(fragment).toString('base64'));
  const input = pack.replace(/<content .*?<\/content>/, many.repeat(970));
  assert.ok(input.length < 100 * 1024 * 1024);
  assert.throws(() => read(input), { code: 'too-large', message: /200MB/ });
});

test('A19 streaming decoder handles split UTF-8 characters and locates a late error', () => {
  const start = Buffer.byteLength(pubdoc.split('가온시')[0]);
  const padding = ' '.repeat(256 * 1024 - 1 - start);
  const input = Buffer.from(pubdoc.replace('가온시', padding + '가온시'));
  assert.equal(readExchange(input).document.organ, padding + '가온시');
  const index = input.indexOf('해든군');
  input[index] = 0xff;
  assert.throws(() => readExchange(input), error =>
    error.code === 'bad-file' && error.message.includes(index + 1 + '번째 바이트'));
});
