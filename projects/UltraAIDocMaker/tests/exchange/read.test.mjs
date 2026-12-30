import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readExchange } from '../../skills/ultra-ai-doc-maker/lib/exchange/read.mjs';
import { pack, pubdoc, images, exchangepack, approval } from './fixtures.mjs';

const read = xml => readExchange(Buffer.from(xml));
const paragraph = text => ({ kind: 'p', where: 'body', text });

function expectIssue(xml, path, message) {
  const result = read(xml);
  assert.ok(result.issues.some(i => i.severity === 'error' && i.path.endsWith(path)
    && message.test(i.message) && i.source), path + ' ' + JSON.stringify(result.issues));
}

test('A19 pack decodes every EUC-KR field and keeps the original part bytes', () => {
  const bytes = new Uint8Array(Buffer.from(pack));
  const result = readExchange(bytes);
  assert.deepEqual(bytes, new Uint8Array(Buffer.from(pack)));
  assert.equal(result.kind, 'pack');
  assert.equal(result.valid, true);
  assert.equal(result.document, null);
  assert.deepEqual(result.issues, []);
  assert.equal(result.header['send-name'], '가온시');
  assert.equal(result.header.title, '가온시 시험');
  assert.equal(result.header['send-gw'], '시험');
  assert.equal(result.header['doc-type/@dept'], '가온과');
  assert.equal(result.header['doc-type/@name'], '가온인');
  assert.equal(result.header['doc-type/@type'], 'normal-resend');
  assert.deepEqual(result.parts, [{
    name: '가온시.txt', role: 'attach', type: 'text/plain', size: 4, bytes: Buffer.from('b3bbbFeb', 'hex'),
  }]);
  assert.deepEqual(read(pack.replace(/<contents>[\s\S]*<\/contents>/, '<contents/>')).issues, []);
});

test('A19 pubdoc retains heading, fields, inline text, lists, caption, spans and nested cells in order', () => {
  const { kind, valid, header, document, parts, issues } = read(pubdoc);
  assert.equal(kind, 'pubdoc');
  assert.equal(valid, true);
  assert.deepEqual(issues, []);
  assert.deepEqual(header, {});
  assert.deepEqual(parts, []);
  assert.equal(document.organ, '가온시');
  assert.equal(document.title, '가온시 시험');
  assert.equal(document.fields['head/receiptinfo/recipient/rec'], '해든군수, 가온시장');
  assert.equal(document.fields['attach/title[2]'], '가온시.txt');
  assert.equal(document.fields['foot/processinfo/regnumber/@regnumbercode'], '0000000000000');
  assert.equal(document.fields['foot/approvalinfo/assist/name'], '해든인');
  assert.equal(document.fields['foot/sendinfo/publication/@code'], '1NNNNNNNN');
  const nested = { kind: 'table', where: 'body', rows: 1, cols: 1,
    cells: [{ r: 0, c: 0, rs: 1, cs: 1, content: [paragraph('안')] }] };
  assert.deepEqual(document.content, [
    paragraph('앞가나다12끝'), paragraph('하나'), paragraph('둘'), paragraph('표 제목'),
    { kind: 'table', where: 'body', rows: 4, cols: 2, cells: [
      { r: 0, c: 0, rs: 1, cs: 2, content: [paragraph('구분')] },
      { r: 1, c: 0, rs: 1, cs: 2, content: [paragraph('합계')] },
      { r: 2, c: 0, rs: 2, cs: 1, content: [paragraph('가')] },
      { r: 2, c: 1, rs: 1, cs: 1, content: [paragraph('나'), nested, paragraph('다')] },
      { r: 3, c: 1, rs: 1, cs: 1, content: [paragraph('라')] },
    ] }, paragraph('끝.'),
  ]);
});

test('A19 exchangepack uses DTD optionality, case and CDATA, including repeated addenda', () => {
  const result = read(exchangepack);
  assert.equal(result.kind, 'exchangepack');
  assert.equal(result.valid, true);
  assert.deepEqual(result.issues, []);
  assert.equal(result.header['sender/organ/orgname'], '가온시');
  assert.equal(result.header['sender/organ/deptname'], '가온과');
  assert.equal(result.header['sender/username'], '가온인');
  assert.equal(result.header['sender/userposition'], '시험');
  assert.equal(result.header['receiver/organ/orgname'], '해든군');
  assert.equal(result.header['addenda/addendum/@Name'], '보조');
  assert.equal(result.header['addenda/addendum/@comment'], '설명');
  assert.equal(result.header['addenda/addendum[2]'], '추가');
  assert.equal(result.header.sendersystemname, '시험');
  assert.equal(result.header.title, '가온시 시험');
  assert.deepEqual(result.parts, [{ role: 'body', name: 'test.txt', type: '', size: 6, bytes: Buffer.from('내용') }]);
  assert.equal(read(exchangepack.replace(/<contents>.+<\/contents>/, '')).valid, true);
  assert.equal(read(exchangepack.replace('content-role="body"', 'content-role="custom"')).valid, true);
  assert.equal(read(exchangepack.replace('Name=', 'name=')).valid, false);
  assert.equal(read(exchangepack.replace(/<sendersystemname>.*?<\/sendersystemname>/, '')).valid, false);
});

test('A19 approval-pack uses the other header and has no positive DTD verdict', () => {
  const result = read(approval);
  assert.equal(result.kind, 'approval-pack');
  assert.equal(result.valid, false);
  assert.equal(result.header.sender_orgname, '가온시');
  assert.equal(result.header['type/@doc-type'], 'receive');
  assert.equal(result.issues.length, 1);
  assert.equal(result.issues[0].severity, 'warning');
  assert.match(result.issues[0].message, /검사하지 않/);
  assert.equal(read(approval.replace('receive"', 'other"')).issues.length, 1);
  assert.equal(read(pack.replace('<send-orgcode>0000000</send-orgcode>', '')).kind, 'pack');
});

const withImages = pack.replace('<contents>', '<contents>' +
  '<content content-role="pubdoc" filename="cHViZG9jLnhtbA==" content-type="text/xml" charset="UTF-8">' +
  Buffer.from(images).toString('base64') + '</content>' +
  '<content content-role="seal" filename="c2VhbC5naWY=" content-type="image/gif" charset="binary">AA==</content>' +
  '<content content-role="sign" filename="c2lnbi5naWY=" content-type="image/gif" charset="binary">AA==</content>' +
  '<content content-role="logo" filename="bG9nby5naWY=" content-type="image/gif" charset="binary">AA==</content>' +
  '<content content-role="symbol" filename="c3ltYm9sLmdpZg==" content-type="image/gif" charset="binary">AA==</content>');

test('A19 standalone pubdoc warns for each referenced image without a container', () => {
  const result = read(images.replace('끝.', '<img src="body.gif" alt="시험"/>끝.'));
  assert.equal(result.valid, true);
  assert.deepEqual(result.parts, []);
  assert.ok(result.issues.every(item => item.severity === 'warning'));
  const pictures = result.issues.filter(item => item.path.endsWith('/img/@src'));
  assert.equal(pictures.length, 5);
  for (const item of pictures) assert.match(item.message, /그림.*포함되어 있지 않/);
});

test('A19 checks all referenced images after later parts, never authenticates signatures or opens a link', () => {
  const input = withImages.replace('</contents>',
    '<content content-role="gpki" filename="c21pbWUucDdt" content-type="application/gcc-mime" charset="binary">AA==</content>' +
    '<content content-role="attach_body" filename="dGVzdC5wZGY=" content-type="application/pdf" charset="binary">JVBERg==</content>' +
    '<content content-role="attach" filename="bGluay5odG1s" content-type="sepFile" charset="UTF-8">' +
    'PGEgaHJlZj0iaHR0cHM6Ly9leGFtcGxlLmludmFsaWQvZmlsZSI+dGVzdDwvYT4=</content></contents>');
  const result = read(input);
  assert.equal(result.valid, true);
  assert.equal(result.parts.length, 9);
  assert.deepEqual(result.document, read(images).document);
  assert.deepEqual(result.parts[0].bytes, Buffer.from(images));
  assert.equal(result.header['/pack/contents/content[9]/sepFile'], 'https://example.invalid/file');
  assert.ok(result.issues.every(i => i.severity === 'warning'));
  for (const notice of [/진본/, /별송/, /관인 이미지 검증하지 않음/, /행정전자서명 검증하지 않음/]) {
    assert.ok(result.issues.some(i => notice.test(i.message)));
  }
  const missing = withImages.replace('c2lnbi5naWY=', 'YS50eHQ=');
  expectIssue(missing, '/signimage/img/@src', /그림/);
  expectIssue(withImages.replace('cHViZG9jLnhtbA==', 'YS50eHQ='), '/@filename', /pubdoc\.xml/);
});

test('A19 bad embedded pubdoc gets a qualified path and valid siblings remain readable', () => {
  const bad = images.replace('<name>가온인</name>', '');
  const result = read(withImages.replace(Buffer.from(images).toString('base64'), Buffer.from(bad).toString('base64')));
  assert.equal(result.valid, false);
  assert.ok(result.issues.some(i => i.path === '/pack/contents/content[1]/pubdoc/foot/approvalinfo/approval'));
  assert.equal(result.parts.at(-1).name, '가온시.txt');
  const unreadable = withImages.replace(Buffer.from(images).toString('base64'), '/w==');
  expectIssue(unreadable, '/contents/content[1]', /1번째 바이트/);
  assert.equal(read(unreadable).document, null);
});

test('A19 checks 30 characters before .xml and the lengths of each code', () => {
  expectIssue(pack.replace('01.xml', '1.xml'), '/pack/@filename', /30자/);
  expectIssue(pack.replace('01.xml', '01.txt'), '/pack/@filename', /30자/);
  expectIssue(pack.replace('0000000;0000000', '0000000;000000'), '/receive-id', /7자리/);
  expectIssue(pack.replace('0000000</send-id>', '000000</send-id>'), '/send-id', /7자리/);
  expectIssue(exchangepack.replace('0000000</maintype>', '000000</maintype>'), '/maintype', /7자리/);
  expectIssue(exchangepack.replace('orgcode="0000000"', 'orgcode="0"'), '/@orgcode', /7자리/);
  expectIssue(exchangepack.replace('deptcode="0000000"', 'deptcode="0"'), '/@deptcode', /7자리/);
  expectIssue(exchangepack.replace('0</sendserverid>', '</sendserverid>'), '/sendserverid', /12자리/);
  expectIssue(pubdoc.replace('0000000000000', '0000000'), '/@regnumbercode', /6자리/);
  expectIssue(pubdoc.replace('1NNNNNNNN', '4NNNNNNNN'), '/@code', /공개/);
});

test('A19 notice 74 annexes 4 and 6, pp. 55–56, 59: omissions, invalid markup and unencoded values', () => {
  expectIssue(pack.replace('0000000</send-orgcode>', '00000000</send-orgcode>'), '/send-orgcode', /7자리/);
  expectIssue(pack.replace(' content-type="text/plain"', ''), '/@content-type', /필수/);
  expectIssue(pack.replace(' charset="EUC-KR"', ''), '/@charset', /필수/);
  expectIssue(pack.replace('sKG/wr3DLnR4dA==', 'attach.bmp'), '/@filename', /Base64/);
  expectIssue(pack.replace('sKG/wr3D</send-name>', 'TEST!</send-name>'), '/send-name', /Base64/);
  expectIssue(pack.replace('vcPH6A==', 'GroupwareName(v3.3)'), '/send-gw', /Base64/);
  expectIssue(pack.replace('>s7u/6w==', '>>s7u/6w=='), '/content[1]', /Base64/);
  for (const [before, after] of [['"normal-resend"', '“send”'], ['</header>', ''],
    ['content-type="text/plain"', 'content-type:application/gcc-mime;']]) {
    assert.throws(() => read(pack.replace(before, after)), { code: 'bad-file' });
  }
});

test('A19 notice 74 annex 5 p. 58: two missing names, stray text, empty signimage and XSL-only opinion', () => {
  const cases = [
    images.replace('<name>가온인</name>', ''),
    pubdoc.replace('<name>가온인</name>', ''),
    pubdoc.replace('</name>', '</name> y'),
  ];
  for (const xml of cases) expectIssue(xml, '/approval', /name/);
  expectIssue(pubdoc.replace('<name>', '<signimage> </signimage><name>'), '/signimage', /img/);
  expectIssue(pubdoc.replace('<approval ', '<approval opinion="yes" '), '/@opinion', /속성/);
  assert.equal(read(pubdoc.replace('<seal omit="true"/>', '')).valid, true);
});

test('A19 sequences, quantifiers, exclusive alternatives, mixed content and ID references', () => {
  for (const [before, after] of [
    ['<organ>가온시</organ>', '<organ/><organ/>'],
    ['<organ>가온시</organ>', 'text<organ/>'],
    ['<date/><time/>', '<time/><date/>'],
    ['<recipient refer="true">', '<recipient><rec/>'],
    ['<assist order="1">', '<assist order="1"><signposition/>'],
    ['<name>해든인</name>', '<signimage><img alt="" src="x"/></signimage><name/>'],
    ['<colgroup>', '<col/><colgroup>'],
    ['</tbody>', '</tbody><tr><td/></tr>'],
    ['</thead>', '</thead><thead><tr><td/></tr></thead>'],
    ['<tr><td>안</td></tr>', '<tr/>'],
    ['<li>하나</li>', ''],
    ['<b>', '<b><p/>'],
    ['<a href=', '<a><a/></a><a href='],
    ['<p>끝.</p>', '<p><br/></p>'],
    ['<p>끝.</p>', '<p id="top"/>'],
    ['headers="top"', 'headers="top missing"'],
    ['align="adjust"', 'align="justify"'],
    ['align="justify"', 'align="adjust"'],
    ['<col/>', '<col> </col>'],
    ['<title>시험.txt</title><title>가온시.txt</title>', ''],
  ]) {
    assert.equal(read(pubdoc.replace(before, after)).valid, false, after);
  }
  assert.equal(read(pubdoc.replace(/<approval order=[\s\S]*?<\/approval>/, '')).valid, false);
  assert.equal(read(pubdoc.replace('<name>해든인</name>', '')).valid, true);
  assert.equal(read(pubdoc.replace('id="top"', 'id="제목"').replace('headers="top"', 'headers="제목"')).valid, true);
  assert.equal(read(pubdoc.replace(/<content>[\s\S]*?<\/content>/, '<content/>')).valid, true);
});

test('A19 DTD verdict is independent of other transfer findings', () => {
  for (const input of [pack.replace('01.xml', '1.xml'), pack.replace('s7u/6w==', 'AA=!'),
    pack.replace('0000000</send-id>', '00</send-id>'), withImages.replace('c2lnbi5naWY=', 'YS50eHQ=')]) {
    const result = read(input);
    assert.equal(result.valid, true);
    assert.ok(result.issues.some(i => i.severity === 'error'));
  }
  assert.equal(read(pack.replace('type="normal-resend"', 'type="other"')).valid, false);
  assert.equal(read(pack.replace('role="attach"', 'role="other"')).valid, false);
  assert.equal(read(withImages.replace('role="pubdoc"', 'role=" pubdoc "')).document.title, '가온시 시험');
});

test('A19 image references cannot resolve to a replacement name or to the pubdoc itself', () => {
  const changed = images.replace('seal.gif', 'part-2.bin').replace('sign.gif', 'pubdoc.xml');
  const input = withImages.replace(Buffer.from(images).toString('base64'), Buffer.from(changed).toString('base64'))
    .replace('c2VhbC5naWY=', 'Li4veA==');
  const result = read(input);
  assert.equal(result.parts[1].name, 'part-2.bin');
  assert.equal(result.issues.filter(i => i.message.includes('그림')).length, 2);
});

test('A19 span handling stays sparse and preserves merged column positions', () => {
  const input = pubdoc.replace(/<content>[\s\S]*?<\/content>/, '<content><table>' +
    '<tr><td rowspan="2"/><td rowspan="2" colspan="4000000000"/></tr>' +
    '<tr><td>끝</td></tr></table></content>');
  const result = read(input);
  assert.equal(result.valid, true);
  assert.equal(result.document.content[0].cells[2].c, 4000000001);
});
