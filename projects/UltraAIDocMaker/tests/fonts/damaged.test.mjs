import test from 'node:test';
import assert from 'node:assert/strict';
import { fontBytes } from '../../skills/ultra-ai-doc-maker/lib/fonts/table.mjs';
import { openFont } from '../../skills/ultra-ai-doc-maker/lib/fonts/outline.mjs';

const original = await fontBytes('NanumGothic-Regular.ttf');

/** Copy the font, and change it with access to the places of its tables. */
function changed(change) {
  const bytes = original.slice();
  const view = new DataView(bytes.buffer);
  const at = {};
  for (let i = 0; i < view.getUint16(4); i++) {
    const entry = 12 + i * 16;
    at[String.fromCharCode(...bytes.subarray(entry, entry + 4))] = { entry, start: view.getUint32(entry + 8), length: view.getUint32(entry + 12) };
  }
  return change(view, at, bytes) ?? bytes;
}

/** Replace the character map by one subtable with format 12. */
function groups(...list) {
  return changed((view, { cmap }) => {
    view.setUint16(cmap.start + 2, 1);
    view.setUint32(cmap.start + 8, 12);
    const table = cmap.start + 12;
    view.setUint16(table, 12);
    view.setUint32(table + 12, list.length);
    list.flat().forEach((value, i) => view.setUint32(table + 16 + i * 4, value));
  });
}

const quick = run => {
  const start = performance.now();
  run();
  assert.ok(performance.now() - start < 1000, 'took too long');
};

test('N6 a small correct map is read, up to the last code point', () => {
  const font = openFont(groups([0x41, 0x42, 5], [0x10ffff, 0x10ffff, 7]));
  assert.deepEqual([font.glyph(0x41).id, font.glyph(0x42).id, font.glyph(0x10ffff).id, font.glyph(0x43)], [5, 6, 7, null]);
  assert.match(font.path(font.glyph(0x41).id), /^(?:M.*Z)?$/);
});

test('N6 a damaged file is refused at once', () => {
  const damaged = {
    'all code points in one group': groups([0, 0xffffffff, 0]),
    'behind the last code point': groups([0x110000, 0x110000, 1]),
    'backwards': groups([0x42, 0x41, 1]),
    'overlapping groups': groups([0x41, 0x50, 1], [0x45, 0x60, 1]),
    'the same group again': groups([0x41, 0x50, 1], [0x41, 0x50, 1]),
    'glyph that does not exist': groups([0x41, 0x41, 0xffff]),
    'more groups than the table holds': changed((view, { cmap }) => {
      view.setUint32(cmap.start + 8, 12);
      view.setUint16(cmap.start + 12, 12);
      view.setUint32(cmap.start + 24, 0xffffffff);
    }),
    'more tables than the file': changed(view => view.setUint16(4, 0xffff)),
    'table behind the end': changed((view, { glyf }) => view.setUint32(glyf.entry + 8, original.length - 4)),
    'table longer than the file': changed((view, { glyf }) => view.setUint32(glyf.entry + 12, 0xffffffff)),
    'missing table': changed((view, { loca }) => view.setUint32(loca.entry, 0x78787878)),
    'glyph behind its table': changed((view, { loca }) => view.setUint32(loca.start + 40, 0x7fffffff)),
    'borders going back': changed((view, { loca }) => view.setUint32(loca.start + 4000, 0)),
    'more glyphs than borders': changed((view, { maxp }) => view.setUint16(maxp.start + 4, 0xffff)),
    'no width': changed((view, { hhea }) => view.setUint16(hhea.start + 34, 0)),
    'unit of zero': changed((view, { head }) => view.setUint16(head.start + 18, 0)),
    'half a file': original.slice(0, original.length / 2),
    'no file': new Uint8Array(0),
  };
  for (const [name, bytes] of Object.entries(damaged)) quick(() => assert.throws(() => openFont(bytes), undefined, name));
});

test('N6 a subtable named many times is read once', () => {
  const bytes = changed((view, { cmap }) => {
    const table = view.getUint32(cmap.start + 8);
    const count = Math.floor((table - 4) / 8);
    for (let i = 0; i < count; i++) view.setUint32(cmap.start + 8 + i * 8, table);
    view.setUint16(cmap.start + 2, count);
  });
  quick(() => assert.ok(openFont(bytes).glyph(0xac00)));
});

test('N6 a glyph that contains itself or reads into the next one is refused', () => {
  const font = openFont(original);
  const { id } = font.glyph(0xac00);
  const place = (view, { glyf, loca }, glyph) => glyf.start + view.getUint32(loca.start + glyph * 4);
  const endless = changed((view, at) => {
    const start = place(view, at, id);
    view.setInt16(start, -1);
    for (let i = 0; i < 6; i++) {
      view.setUint16(start + 10 + i * 6, i < 5 ? 0x20 : 0);
      view.setUint16(start + 12 + i * 6, id);
    }
  });
  const long = changed((view, at) => view.setInt16(place(view, at, id), 0x7fff));
  const foreign = changed((view, at) => {
    const start = place(view, at, id);
    view.setInt16(start, -1);
    view.setUint16(start + 10, 0);
    view.setUint16(start + 12, 0xffff);
  });
  for (const bytes of [endless, long, foreign]) quick(() => assert.throws(() => openFont(bytes).path(id)));
  assert.match(font.path(id), /^M/);
});
