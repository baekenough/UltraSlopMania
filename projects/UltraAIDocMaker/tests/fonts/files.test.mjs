import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { composeHwpx } from '../../skills/ultra-ai-doc-maker/lib/hwpx/compose.mjs';
import { fontBytes, replacement, replacements } from '../../skills/ultra-ai-doc-maker/lib/fonts/table.mjs';
import { openFont } from '../../skills/ultra-ai-doc-maker/lib/fonts/outline.mjs';
import { elements, hwpxHeader, sample } from './helpers.mjs';

const folder = new URL('../../skills/ultra-ai-doc-maker/lib/fonts/', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('files.json', folder), 'utf8'));

test('every replacement has its unchanged file, all Hangul syllables and a licence', async () => {
  const used = Object.values(replacements).flatMap(font => [font.regular, font.bold]).filter(Boolean);
  assert.deepEqual(Object.keys(manifest).sort(), [...new Set(used)].sort());
  for (const [file, { bytes: size, source, licence }] of Object.entries(manifest)) {
    const bytes = await fontBytes(file);
    assert.equal(bytes.length, size);
    assert.ok(source.startsWith('https://raw.githubusercontent.com/google/fonts/main/ofl/') && source.endsWith('/' + file));
    const text = readFileSync(new URL('files/' + licence, folder), 'utf8');
    assert.match(text, /^(?:Copyright|\(C\) Copyright)/);
    assert.match(text, /SIL OPEN FONT LICENSE\s+Version 1\.1/);
    const font = openFont(bytes);
    for (let code = 0xac00; code <= 0xd7a3; code++) assert.ok(font.glyph(code), file + ' ' + code);
    assert.match(font.path(font.glyph(0xac00).id), /^M/);
  }
  const licences = Object.values(manifest).map(item => item.licence);
  assert.deepEqual(readdirSync(new URL('files/', folder)).filter(name => !name.startsWith('.')).sort(),
    [...new Set([...Object.keys(manifest), ...licences])].sort());
});

test('a name outside the table never reaches the disk', async () => {
  for (const name of ['../table.mjs', 'OFL-GothicA1.txt', 'toString', '']) {
    await assert.rejects(fontBytes(name), { code: 'not-set-up' });
  }
});

test('names are compared without spaces and case, a replacement never carries a replaced name', () => {
  assert.equal(replacement('맑은고딕'), replacements.gothic);
  assert.equal(replacement('malgun GOTHIC'), replacements.gothic);
  assert.equal(replacement('HY헤드라인M'), replacements.headline);
  assert.equal(replacement('가온 서체'), null);
  for (const { face, latin } of Object.values(replacements)) {
    assert.equal(replacement(face), null);
    assert.equal(replacement(latin), null);
  }
});

test('the HWPX names the replacement of each font in the place of the format', async () => {
  for (const [type, name, kind] of [['press', '가온시', 'local'], ['report', '국방부', 'military'], ['letter', '가온시', 'local']]) {
    const header = await hwpxHeader((await composeHwpx(sample(type, name, kind))).bytes);
    for (const list of elements(header, 'fontface')) {
      const fonts = elements(list, 'font');
      assert.equal(Number(list.getAttribute('fontCnt')), fonts.length);
      assert.equal(new Set(fonts.map(font => font.getAttribute('id'))).size, fonts.length);
      for (const font of fonts) {
        const free = replacement(font.getAttribute('face'));
        const found = elements(font, 'substFont');
        assert.equal(found.length, free ? 1 : 0);
        assert.equal(font.getAttribute('isEmbedded'), '0');
        if (!free) continue;
        assert.equal(found[0].getAttribute('face'), free.face);
        assert.equal(Array.from(font.childNodes).find(node => node.nodeType === 1), found[0]);
      }
    }
  }
});
