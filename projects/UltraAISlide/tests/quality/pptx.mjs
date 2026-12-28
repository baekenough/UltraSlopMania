#!/usr/bin/env node
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, posix, relative, resolve } from 'node:path';
import { args, outDir, run, stripWs, tool } from './lib/common.mjs';
import { middleDots, sentencePeriods, twoSentences, specStrings } from './lib/korean.mjs';

const usage = `node pptx.mjs <deck.pptx> [--html deck.html] [--slides N] [--spec deck.ndjson] [--out dir] [--render]
--html    slide count, titles and notes must equal the HTML deck.
--render  first slide through macOS QuickLook (qlmanage): no application is opened and no permission is asked.`;
await tool('pptx', usage, async () => {
  const { values, positionals } = args({ html: 'string', slides: 'string', spec: 'string', render: 'boolean' });
  if (!positionals[0]) throw new Error(usage);
  const file = resolve(positionals[0]), out = outDir(values.out, 'pptx'), dir = join(out, 'unzipped');
  const problems = [], warnings = [];
  const fail = (code, detail = {}) => problems.push({ code, ...detail });
  const done = data => ({ ok: !problems.length, out, file, ...data, problems, warnings });
  const list = run('unzip', ['-Z1', file]);
  if (run('unzip', ['-tq', file]).status !== 0 || list.status !== 0) { fail('not-a-valid-zip'); return done({}); }
  if (list.stdout.split('\n').some(n => n.startsWith('/') || n.split('/').includes('..'))) { fail('unsafe-path-in-zip'); return done({}); }
  if (existsSync(dir)) throw new Error('output folder is not empty: ' + dir);
  mkdirSync(dir);
  run('unzip', ['-q', file, '-d', dir]);
  const files = [];
  (function walk(d) { for (const e of readdirSync(d, { withFileTypes: true })) e.isDirectory() ? walk(join(d, e.name)) : files.push(relative(dir, join(d, e.name))); })(dir);
  const read = f => readFileSync(join(dir, f), 'utf8');
  for (const f of files.filter(f => /\.(xml|rels)$/.test(f))) {
    const r = run('xmllint', ['--noout', '--nonet', join(dir, f)]);
    if (r.status) fail('invalid-xml', { file: f, message: r.stderr.split('\n')[0].replace(dir, '') });
  }
  for (const f of ['[Content_Types].xml', '_rels/.rels', 'ppt/presentation.xml']) if (!files.includes(f)) fail('missing-part', { file: f });
  if (problems.length) return done({ parts: files.length });
  // Every relationship must lead to a part, and every part needs a content type, or PowerPoint offers a repair.
  const types = read('[Content_Types].xml');
  for (const f of files) {
    if (f === '[Content_Types].xml') continue;
    if (!types.includes(`PartName="/${f}"`) && !new RegExp(`<Default[^>]*Extension="${f.split('.').pop()}"`, 'i').test(types)) fail('part-without-content-type', { file: f });
  }
  const unused = [];
  for (const m of types.matchAll(/PartName="\/([^"]+)"/g)) if (!files.includes(m[1])) unused.push(m[1]);
  if (unused.length) warnings.push({ code: 'content-type-for-missing-part', count: unused.length, files: unused.slice(0, 3), reason: 'PptxGenJS declares one slide master per slide; confirm once that PowerPoint opens the file without a repair prompt' });
  const links = f => [...read(f).matchAll(/<Relationship\b[^>]*>/g)].map(([tag]) => ({ type: /Type="[^"]*\/([^"/]+)"/.exec(tag)?.[1], target: /Target="([^"]*)"/.exec(tag)?.[1], external: /TargetMode="External"/.test(tag) }));
  const follow = (rels, target) => target.startsWith('/') ? target.slice(1) : posix.normalize(posix.join(posix.dirname(posix.dirname(rels)), target));
  for (const f of files.filter(f => f.endsWith('.rels'))) for (const l of links(f)) {
    if (l.external) fail('external-link', { file: f, target: l.target });
    else if (!files.includes(follow(f, l.target))) fail('broken-relationship', { file: f, target: l.target });
  }
  const order = [...read('ppt/presentation.xml').matchAll(/<p:sldId\b[^>]*r:id="([^"]+)"/g)].map(m => m[1]);
  const presRels = 'ppt/_rels/presentation.xml.rels';
  const target = id => follow(presRels, new RegExp(`<Relationship\\b(?=[^>]*Id="${id}")[^>]*Target="([^"]+)"`).exec(read(presRels))[1]);
  const size = /<p:sldSz[^>]*cx="(\d+)"[^>]*cy="(\d+)"/.exec(read('ppt/presentation.xml'));
  if (!size || Math.abs(size[1] / 914400 - 13.333) > 0.01 || Math.abs(size[2] / 914400 - 7.5) > 0.01) fail('wrong-slide-size', { size: size?.slice(1, 3) });
  const html = values.html ? JSON.parse(/<script type="application\/json" id="uas-deck">([\s\S]*?)<\/script>/.exec(readFileSync(values.html, 'utf8'))[1]) : null;
  const expected = html ? html.slides.length : values.slides ? Number(values.slides) : null;
  if (expected !== null && order.length !== expected) fail('slide-count', { slides: order.length, expected });
  if (!order.length) fail('no-slides');
  const unescape = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&amp;/g, '&');
  const textOf = xml => unescape([...xml.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map(m => m[1]).join(' '));
  // Lines as PowerPoint shows them: paragraphs and <a:br>. A newline inside <a:t> is only a space there. Slide number fields are not text.
  const linesOf = xml => [...xml.replace(/<a:fld\b[\s\S]*?<\/a:fld>/g, '').matchAll(/<a:p>([\s\S]*?)<\/a:p>|<a:p\s[^>]*[^/]>([\s\S]*?)<\/a:p>/g)]
    .flatMap(m => (m[1] ?? m[2]).split(/<a:br\b[^>]*\/>|<a:br\b[^>]*>[\s\S]*?<\/a:br>/)).map(x => unescape([...x.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map(m => m[1]).join('')).replace(/\s+/g, ' ').trim()).filter(Boolean);
  const media = files.filter(f => f.startsWith('ppt/media/'));
  if (media.length) fail('picture-files', { files: media.slice(0, 5) });
  const allText = [];
  const slides = order.map((id, i) => {
    const f = target(id), xml = read(f), n = i + 1;
    if (/<p:pic\b|<a:blip\b|<p:oleObj\b/.test(xml)) fail('picture-on-slide', { slide: n });
    const shapes = [...xml.matchAll(/<p:(?:sp|cxnSp)>[\s\S]*?<\/p:(?:sp|cxnSp)>/g)].map(m => m[0]);
    const kinds = {};
    for (const s of shapes) { const k = /<a:prstGeom prst="([^"]+)"/.exec(s)?.[1] ?? (/<a:custGeom>/.test(s) ? 'custom' : 'none'); kinds[k] = (kinds[k] ?? 0) + 1; }
    if (!shapes.some(s => /<a:t>[^<]*\S/.test(s))) fail('no-editable-text', { slide: n });
    if (!shapes.some(s => !/<a:t>/.test(s) && /<a:(?:prstGeom|custGeom)/.test(s))) warnings.push({ code: 'no-native-shape', slide: n });
    if (!/<p:bg>/.test(xml)) fail('no-native-background', { slide: n });
    for (const s of shapes) {
      const box = /<a:off x="(-?\d+)" y="(-?\d+)"\/>\s*<a:ext cx="(-?\d+)" cy="(-?\d+)"/.exec(s)?.slice(1).map(Number);
      if (box && size && (box[0] < -9525 || box[1] < -9525 || box[0] + box[2] > +size[1] + 9525 || box[1] + box[3] > +size[2] + 9525)) fail('shape-off-slide', { slide: n, inches: box.map(v => +(v / 914400).toFixed(2)) });
      if (box && (box[2] < 0 || box[3] < 0)) fail('negative-size', { slide: n });
    }
    const rels = posix.join(posix.dirname(f), '_rels', posix.basename(f) + '.rels');
    const note = files.includes(rels) ? links(rels).find(l => l.type === 'notesSlide') : null;
    const noteLines = note && files.includes(follow(rels, note.target)) ? linesOf(read(follow(rels, note.target))) : [];
    const notes = noteLines.join('\n');
    for (const s of shapes) for (const text of sentencePeriods(linesOf(s).join(' '))) fail('sentence-ends-with-period', { slide: n, where: 'slide', text });
    for (const s of shapes) for (const text of middleDots(linesOf(s).join(' '))) fail('middle-dot', { slide: n, where: 'slide', text });
    for (const text of middleDots(notes)) fail('middle-dot', { slide: n, where: 'notes', text });
    for (const text of sentencePeriods(notes)) fail('sentence-ends-with-period', { slide: n, where: 'notes', text });
    for (const line of noteLines) if (twoSentences(line)) fail('sentences-run-together', { slide: n, where: 'notes', text: twoSentences(line) });
    if (!notes) fail('no-notes', { slide: n });
    const text = textOf(xml);
    allText.push(text);
    if (html?.slides[i]) {
      if (!stripWs(text).includes(stripWs(html.slides[i].title))) fail('title-differs-from-html', { slide: n, title: html.slides[i].title });
      if (html.slides[i].notes && !stripWs(notes).includes(stripWs(html.slides[i].notes))) fail('notes-differ-from-html', { slide: n });
      else for (const line of (html.slides[i].notes ?? '').split('\n').filter(x => x.trim())) if (!noteLines.some(x => stripWs(x) === stripWs(line))) { fail('note-line-not-separate', { slide: n, text: line.slice(0, 60) }); break; }
    }
    return { n, shapes: shapes.length, kinds, notes: notes.length, text: text.slice(0, 80) };
  });
  if (values.spec) {
    const all = stripWs(allText.join(''));
    const { length } = specStrings(readFileSync(values.spec, 'utf8')).filter(s => /[가-힣]/.test(s) && !all.includes(stripWs(s)));
    if (length) warnings.push({ code: 'spec-strings-not-on-slides', count: length, reason: 'briefs, notes and cut text are expected here' });
  }
  const tail = {};
  if (values.render) {
    const r = run('qlmanage', ['-t', '-s', '1280', '-o', out, file], { timeout: 30000 });
    const image = join(out, file.split('/').pop() + '.png');
    if (existsSync(image) && statSync(image).size) tail.firstSlide = image; else warnings.push({ code: 'not-rendered', message: (r.stderr || r.stdout || '').slice(0, 200) });
  }
  return done({ parts: files.length, bytes: statSync(file).size, slides, ...tail });
});
