import test from 'node:test';
import assert from 'node:assert/strict';
import { inflateRawSync } from 'node:zlib';
import { fixture } from './fixture.mjs';
import { buildPptx } from '../../skills/ultra-ai-slide/lib/deck/build-pptx.mjs';

class Recorder {
  static last;
  slides = [];
  constructor() { Recorder.last = this; }
  addSlide() {
    const calls = [];
    const slide = {
      calls,
      addNotes(value) { this.notes = value; },
      addText(runs, options) { calls.push({ type: 'text', options, runs }); },
      addShape(type, options) { calls.push({ type, options }); },
    };
    this.slides.push(slide);
    return slide;
  }
  async write(options) {
    assert.equal(options.outputType, 'uint8array');
    return Uint8Array.of(80, 75);
  }
}

test('A7 | editable text, explicit breaks, colors and per-element native geometry', async () => {
  const deck = fixture();
  const before = structuredClone(deck);
  const bytes = await buildPptx(deck, { PptxGenJS: Recorder });
  assert.deepEqual(bytes, Uint8Array.of(80, 75));
  const pptx = Recorder.last;
  assert.equal(pptx.layout, 'LAYOUT_WIDE');
  assert.equal(pptx.slides.length, 3);
  const seen = new Set();
  for (const [i, slide] of pptx.slides.entries()) {
    const scene = deck.scenes[i];
    assert.equal(slide.background.color, scene.bg.slice(1));
    assert.equal(slide.notes, scene.notes);
    assert.equal(slide.calls.length, scene.elements.length);
    for (const [index, { type, options: o, runs }] of slide.calls.entries()) {
      const el = scene.elements[index];
      seen.add(type);
      assert.equal(o.objectName, el.id);
      assert.equal(type, { text: 'text', rect: el.radius ? 'roundRect' : 'rect', ellipse: 'ellipse',
        line: 'line', path: 'custGeom', icon: 'custGeom' }[el.type]);
      if (type === 'text') {
        assert.equal(o.fontFace, 'Malgun Gothic');
        assert.equal(o.fontSize, el.size * 0.75 * 0.94);
        assert.equal(o.margin, 0);
        assert.equal(o.wrap, false);
        assert.equal(o.autoFit, false);
        assert.equal(o.lineSpacing, el.lineHeight * 0.75);
        assert.equal(o.x, el.x / 96);
        assert.equal(o.w, el.w / 96);
        assert.equal(runs.filter(r => r.options.breakLine).length, el.lines.length - 1);
        assert.deepEqual(runs.map(r => [r.text, r.options.bold, r.options.color]),
          el.lines.flatMap(l => l.runs.map(r => [r.text, r.weight >= 700, r.fill.slice(1)])));
      } else if (el.type === 'icon') {
        assert.deepEqual(o.points[0], { x: 40 / 96, y: 12 / 96, moveTo: true });
        assert.deepEqual(o.points[1], { x: 18 / 96, y: 34 / 96 });
        assert.equal(o.line.width, 3);
        assert.equal(o.fill, undefined);
      } else if (el.type === 'path') {
        assert.deepEqual(o.points[0], { x: 3 / 96, y: 16 / 96, moveTo: true });
        assert.deepEqual(o.points[1], { x: 163 / 96, y: 44 / 96,
          curve: { type: 'cubic', x1: 55 / 96, y1: 3 / 96, x2: 117 / 96, y2: 9 / 96 } });
        assert.ok(o.points.some(p => p.close === true));
        assert.equal(o.points.filter(p => p.moveTo).length, 2);
      } else if (el.type === 'line') {
        assert.equal(o.line.endArrowType, 'triangle');
        assert.equal(o.line.dashType, el.dash ? 'dash' : undefined);
        assert.equal(o.h, 0);
      }
    }
  }
  assert.deepEqual(seen, new Set(['text', 'ellipse', 'custGeom', 'rect', 'roundRect', 'line']));
  assert.deepEqual(deck, before);
});

test('A7 | custom face and scale, opacity, reversed lines, and no shared option objects', async () => {
  const deck = fixture();
  const line = deck.scenes[1].elements.find(el => el.type === 'line');
  Object.assign(line, { opacity: 0.35, x2: line.x1 - 46, y2: line.y1 - 9 });
  await buildPptx(deck, { PptxGenJS: Recorder, fontFace: 'Pretendard', fontScale: 1 });
  const calls = Recorder.last.slides.flatMap(slide => slide.calls);
  const first = calls[0].options;
  assert.equal(first.fontFace, 'Pretendard');
  assert.equal(first.fontSize, 22 * 0.75);
  const { options } = calls.find(c => c.type === 'line');
  assert.equal(options.line.transparency, 65);
  assert.equal(options.flipH, true);
  assert.equal(options.flipV, true);
  assert.equal(options.w, 46 / 96);
  const objects = calls.flatMap(c => [c.options, c.options.line, c.options.fill, ...(c.runs ?? []).map(r => r.options)]).filter(Boolean);
  assert.equal(objects.length, new Set(objects).size);
});

/* Read the XML parts from the zip central directory. */
function entries(bytes) {
  const zip = Buffer.from(bytes);
  const end = zip.lastIndexOf(Buffer.from([80, 75, 5, 6]));
  assert.ok(end > 0);
  const files = new Map();
  let at = zip.readUInt32LE(end + 16);
  while (at < end) {
    assert.equal(zip.readUInt32LE(at), 0x02014b50);
    const nameLength = zip.readUInt16LE(at + 28);
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength);
    const offset = zip.readUInt32LE(at + 42);
    const start = offset + 30 + zip.readUInt16LE(offset + 26) + zip.readUInt16LE(offset + 28);
    const payload = zip.subarray(start, start + zip.readUInt32LE(at + 20));
    const content = zip.readUInt16LE(at + 10) === 8 ? inflateRawSync(payload) : payload;
    if (name.endsWith('.xml')) files.set(name, content.toString('utf8'));
    assert.doesNotMatch(name, /^ppt\/media\/.+/);
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  return files;
}

test('A7 | vendored PPTX contains native shapes, Korean notes and zero slide pictures', async () => {
  const deck = fixture();
  const result = await buildPptx(deck);
  assert.ok(result instanceof Uint8Array);
  const files = entries(result);
  const credit = 'Icons: Lucide, ISC License';
  assert.ok(files.get('docProps/core.xml').includes('<dc:subject>' + credit + '</dc:subject>'));
  assert.deepEqual([...files.keys()].filter(path => files.get(path).includes(credit)), ['docProps/core.xml']);
  assert.match(files.get('ppt/presentation.xml'), /cx="12192000" cy="6858000"/);
  for (const scene of deck.scenes) {
    const xml = files.get('ppt/slides/slide' + scene.n + '.xml');
    assert.equal(xml.match(/<p:sp>/g).length, scene.elements.length);
    assert.doesNotMatch(xml, /<p:pic>|<a:blip|<a:spAutoFit|<a:normAutofit|\bNaN\b/);
    assert.match(xml, /wrap="none" lIns="0" tIns="0" rIns="0" bIns="0"/);
    assert.match(xml, /typeface="Malgun Gothic"/);
    const note = files.get('ppt/notesSlides/notesSlide' + scene.n + '.xml');
    assert.ok(note.includes(scene.notes.replaceAll('<', '&lt;').replaceAll('>', '&gt;')));
  }
  const cover = files.get('ppt/slides/slide1.xml');
  for (const tag of ['<a:custGeom>', '<a:cubicBezTo>', '<a:close', '<a:pt x="28575" y="152400"', '<a:t>한 줄</a:t>']) {
    assert.ok(cover.includes(tag), tag);
  }
  const flow = files.get('ppt/slides/slide2.xml');
  assert.match(flow, /<a:tailEnd type="triangle"/);
  assert.match(flow, /<a:prstDash val="dash"/);
  assert.match(flow, /prst="roundRect"/);
});

const entities = { amp: '&', lt: '<', gt: '>', apos: "'", quot: '"' };
const decode = value => value.replace(/&(amp|lt|gt|apos|quot);/g, (_, name) => entities[name]);

function paragraphs(shape) {
  return Array.from(shape.matchAll(/<a:p>(.*?)<\/a:p>/gs), ([, xml]) => {
    assert.ok((xml.match(/<a:pPr\b/g) ?? []).length <= 1, 'At most one set of paragraph properties');
    assert.doesNotMatch(xml, /<a:br\b/);
    return Array.from(xml.matchAll(/<a:t>([^<]*)<\/a:t>/g), ([, text]) => {
      assert.doesNotMatch(text, /[\r\n]/);
      return decode(text);
    }).join('');
  });
}

function checkParagraphs(files, deck) {
  for (const [i, scene] of deck.scenes.entries()) {
    const number = i + 1;
    const notes = files.get('ppt/notesSlides/notesSlide' + number + '.xml');
    const placeholders = notes.match(/<p:sp>.*?<\/p:sp>/gs);
    const body = placeholders.filter(sp => sp.includes('<p:ph type="body"'));
    assert.equal(body.length, 1);
    assert.deepEqual(paragraphs(body[0]), scene.notes.split(/\r?\n/));
    const field = placeholders.find(sp => sp.includes('<p:ph type="sldNum"'));
    assert.match(field, /<a:fld [^>]*type="slidenum"/);
    assert.deepEqual(paragraphs(field), [String(number)]);
    const xml = files.get('ppt/slides/slide' + number + '.xml');
    const shapes = xml.match(/<p:sp>.*?<\/p:sp>/gs);
    assert.equal(shapes.length, scene.elements.length);
    for (const [index, el] of scene.elements.entries()) {
      const shape = shapes[index];
      assert.equal(decode(shape.match(/<p:cNvPr [^>]*name="([^"]*)"/)[1]), el.id);
      if (el.type !== 'text') continue;
      const lines = el.lines.flatMap(line => line.runs.map(run => run.text).join('').split(/\r?\n/));
      assert.deepEqual(paragraphs(shape), lines, 'Slide ' + number + ' ' + el.id);
    }
  }
}

test('A7 | native paragraphs preserve LF, CRLF, blank notes, literal XML, spaces and styled slide lines', async () => {
  const deck = fixture();
  const literal = '  한글 3.14 & &lt; <a:t> "따옴표" \' $& </a:p> …  ';
  deck.scenes[0].notes = '\r\n' + literal + '\r\n\r\n둘째\n\n마지막 줄\n';
  deck.scenes[1].notes = '';
  deck.scenes[2].notes = '\n\n';
  const title = deck.scenes[0].elements.find(el => el.id === 'head.title');
  title.lines[1].runs[0].text = literal + '\r\n\n강조\n';
  title.lines[1].runs[1].text = '다음 색상 & 끝';
  title.lines.splice(1, 0, { ...title.lines[0], runs: [] });
  const caption = deck.scenes[1].elements.find(el => el.id === 'item-1.title');
  caption.lines[0].runs[0].text = '\n여백\r\n';
  const original = structuredClone(deck);
  const files = entries(await buildPptx(deck));
  checkParagraphs(files, deck);
  const xml = files.get('ppt/slides/slide1.xml');
  const runs = xml.match(/<a:r>.*?<\/a:r>/gs);
  assert.ok(runs.some(r => r.includes('val="FFA36B"') && r.includes('<a:t>강조</a:t>')));
  assert.ok(runs.some(r => r.includes('val="FFF8E9"') && r.includes('<a:t>다음 색상 &amp; 끝</a:t>')));
  assert.deepEqual(deck, original);
});

test('A7 | simultaneous exports keep paragraph changes local to each presentation', async () => {
  const decks = [fixture(), fixture()];
  decks[1].scenes[1].notes = '첫째\r\n둘째\n\n셋째';
  decks[1].scenes[2].notes = '가\n나';
  const outputs = await Promise.all(decks.map(deck => buildPptx(deck)));
  outputs.forEach((bytes, index) => checkParagraphs(entries(bytes), decks[index]));
});
