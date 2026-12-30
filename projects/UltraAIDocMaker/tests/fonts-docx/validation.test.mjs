import assert from 'node:assert/strict';
import test from 'node:test';
import { readZip } from '../../skills/ultra-ai-doc-maker/lib/adapters/zip.mjs';
import { DocError } from '../../skills/ultra-ai-doc-maker/lib/core/types.mjs';
import { hwpxToDocx } from '../../skills/ultra-ai-doc-maker/lib/docx/convert.mjs';
import { paragraph } from '../docx/helpers.mjs';
import { sfnt, source } from './helpers.mjs';

const input = source([['휴먼명조']], paragraph('<hp:t>안내</hp:t>'));
const convert = bytes => hwpxToDocx(input, { embedFonts: true, loadFont: async () => bytes });

function badFile(error) {
  assert.ok(error instanceof DocError);
  assert.equal(error.code, 'bad-file');
  assert.match(error.message, /[가-힣].*습니다\.$/);
  return true;
}

for (const flags of [0x0002, 0x0102, 0x0200, 0x020c]) {
  test('refuse restricted or bitmap-only embedding, fsType ' + flags, async () => {
    await assert.rejects(convert(sfnt('Haedeun', flags)), badFile);
  });
}

for (const flags of [0x0006, 0x000a, 0x0100]) {
  test('allow whole-file embedding, fsType ' + flags, async () => {
    const font = sfnt('Haedeun', flags);
    const { bytes } = await convert(font);
    assert.equal(readZip(bytes).get('word/fonts/font1.odttf').length, font.length);
  });
}

for (const [name, edit] of [
  ['non-sfnt signature', data => data.write('wOF2')],
  ['truncated directory', data => data.writeUInt16BE(100, 4)],
  ['missing OS/2', data => data.write('xxxx', 12)],
  ['short OS/2', data => data.writeUInt32BE(9, 24)],
  ['missing glyf', data => data.write('CFF ', 28)],
  ['empty glyf', data => data.writeUInt32BE(0, 40)],
  ['offset inside directory', data => data.writeUInt32BE(12, 36)],
  ['offset outside file', data => data.writeUInt32BE(0xffffffff, 20)],
  ['overlapping tables', data => data.writeUInt32BE(data.readUInt32BE(20), 36)],
  ['duplicate table', data => data.write('OS/2', 44)],
]) {
  test('reject invalid font: ' + name, async () => {
    const data = sfnt();
    edit(data);
    await assert.rejects(convert(data), badFile);
  });
}

test('a truncated font raises a document error and a loader failure reaches the caller unchanged', async () => {
  await assert.rejects(convert(new Uint8Array(6)), badFile);
  const both = source([['바탕', 'Dotum']], paragraph('<hp:t>내용</hp:t>'));
  const failure = new DocError('not-set-up', '글꼴 파일을 확인하십시오.');
  const calls = [];
  async function loadFont(file) {
    calls.push(file);
    if (calls.length === 2) throw failure;
    return sfnt(file);
  }
  await assert.rejects(hwpxToDocx(both, { embedFonts: true, loadFont }), error => error === failure);
  assert.equal(calls.length, 2);
});
