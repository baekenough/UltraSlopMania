import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutDeck } from '../../skills/ultra-ai-slide/lib/core/layout.mjs';
import { applyScenePatch, validateScene } from '../../skills/ultra-ai-slide/lib/core/scene.mjs';
import { parseDeckText, serializeDeck } from '../../skills/ultra-ai-slide/lib/core/spec.mjs';
import { buildDeckHtml } from '../../skills/ultra-ai-slide/lib/deck/build-html.mjs';
import { buildPptx } from '../../skills/ultra-ai-slide/lib/deck/build-pptx.mjs';
import { verifyDeckHtml } from '../../skills/ultra-ai-slide/lib/deck/verify-html.mjs';
import { main } from '../../skills/ultra-ai-slide/lib/server/cli.mjs';
import { createEngine } from '../../skills/ultra-ai-slide/lib/server/engines/index.mjs';
import { createApp } from '../../skills/ultra-ai-slide/lib/server/http.mjs';
import { createRun } from '../../skills/ultra-ai-slide/lib/server/orchestrator.mjs';
import { frameAt } from '../../skills/ultra-ai-slide/ui/pacing.mjs';
import { initialState, reduce } from '../../skills/ultra-ai-slide/ui/state.mjs';
import { cliIo, deckData, mockRun, request, serveIo, skillRoot, tempDir, TOPIC, unzip, waitFor } from './helpers.mjs';

const ndjson = rows => rows.map(r => JSON.stringify(r)).join('\n') + '\n';

/** Side of the picture, seen from the headline: beside it, or stacked with it. */
function pictureSide(scene) {
  const span = els => [Math.min(...els.map(el => el.x)), Math.max(...els.map(el => el.x + el.w))];
  const [left, right] = span(scene.elements.filter(el => el.group === 'art'));
  // The real ink of the headline: its text box may be wider than its lines.
  const [from, to] = span(scene.elements.filter(el => el.id === 'head.title').map(el => {
    const w = Math.max(...el.lines.map(line => line.w));
    return { x: el.x + { left: 0, center: (el.w - w) / 2, right: el.w - w }[el.align], w };
  }));
  return right <= from ? 'left' : left >= to ? 'right' : 'center';
}

/** The data block holds these fields and no others. */
function assertDeckData(slides, scenes) {
  assert.equal(slides.length, scenes.length);
  scenes.forEach((scene, i) => {
    const { artSide, resultGroup, ...rest } = slides[i];
    const { title, notes, steps, kind } = scene;
    assert.deepEqual(rest, { title, notes, steps, kind }, `slide ${i + 1}`);
    // Only a calculation names its result: the last of its item groups.
    const items = scene.elements.map(el => /^item-(\d+)$/.exec(el.group)?.[1]).filter(Boolean).map(Number);
    const result = kind === 'equation' ? `item-${Math.max(...items)}` : undefined;
    assert.equal(resultGroup, result, `slide ${i + 1}: group of the result`);
    assert.equal('resultGroup' in slides[i], kind === 'equation', `slide ${i + 1}`);
    const picture = scene.elements.filter(el => el.group === 'art');
    // A picture made only of drawn strokes has its own motion and needs no side.
    const expected = picture.some(el => el.anim !== 'draw') ? pictureSide(scene) : undefined;
    assert.equal(artSide, expected, `slide ${i + 1}: side of the picture`);
    assert.equal('artSide' in slides[i], expected !== undefined, `slide ${i + 1}`);
  });
}

/** Rules of the editing step (contract 8.6 and 10) for the replacements and the deck that contains them. */
function assertEdit(edits, first, deck) {
  const [before, after] = [first, deck].map(d => layoutDeck(d).scenes);
  assert.ok(edits.length >= 1 && edits.length <= 4);
  assert.deepEqual(edits.map(e => e.n), [...new Set(edits.map(e => e.n))].sort((a, b) => a - b));
  const groups = scene => [...new Set(scene.elements.map(el => el.group))];
  const picture = scene => scene.elements.filter(el => el.group === 'art').map(el => [el.id, el.type, el.d ?? null, el.fill ?? null]);
  for (const { n, why, title, scene } of edits) {
    const [old, slide] = [first, deck].map(d => d.slides[n - 1]);
    assert.ok(['figure', 'assumption', 'contact', 'term', 'unclear', 'filler', 'tone'].includes(why), why);
    assert.deepEqual(validateScene(scene), [], `edited slide ${n}`);
    assert.deepEqual(scene.issues, [], `edited slide ${n}`);
    assert.deepEqual(scene, after[n - 1], `edited slide ${n}: screen and file show the same`);
    assert.deepEqual([title, slide.outlineTitle, slide.brief], [scene.title, scene.title, ''], `edited slide ${n}: outline title and headline`);
    assert.notDeepEqual(scene, before[n - 1], `edited slide ${n}: something changed`);
    assert.deepEqual([scene.n, scene.kind, scene.tone, scene.steps, slide.variant, slide.items.length, slide.art],
      [n, before[n - 1].kind, before[n - 1].tone, before[n - 1].steps, old.variant, old.items.length, old.art], `edited slide ${n}`);
    assert.deepEqual(groups(scene), groups(before[n - 1]), `edited slide ${n}`);
    assert.deepEqual(picture(scene).map(x => x[0]), picture(before[n - 1]).map(x => x[0]), `edited slide ${n}: same picture`);
  }
  const changed = new Set(edits.map(e => e.n));
  for (const scene of after) if (!changed.has(scene.n)) assert.deepEqual(scene, before[scene.n - 1], `slide ${scene.n} was not edited`);
}

for (const count of [3, 10, 20]) {
  test(`mock run with ${count} slides: ordered events, valid scenes, nothing cut`, async () => {
    const { run, first, events, status, of } = await mockRun({ count });
    assert.equal(status, 'done');
    assert.equal(events[0].type, 'run.start');
    // The build ends with run.done. The editing step follows it once, as a pair.
    assert.deepEqual(events.slice(-3).map(e => e.type), ['run.done', 'edit.start', 'edit.done']);
    for (const type of ['run.done', 'edit.start', 'edit.done']) assert.equal(of(type).length, 1, type);
    const end = events.findIndex(e => e.type === 'run.done');
    const at = (type, n) => events.findIndex(e => e.type === type && e.n === n);
    assert.ok(events.findIndex(e => e.type === 'deck.meta') < events.findIndex(e => e.type === 'outline.line'));
    for (let n = 1; n <= count; n++) {
      const patches = events.flatMap((e, i) => e.type === 'slide.patch' && e.n === n ? [i] : []);
      assert.ok(patches.length > 1, `slide ${n} arrives in pieces`);
      assert.ok(at('outline.line', n) < at('slide.start', n) && at('slide.start', n) < patches[0]);
      assert.ok(patches.at(-1) < at('slide.done', n) && at('slide.done', n) < end);
    }
    assert.deepEqual(of('run.done')[0].fallbacks, []);
    const { scenes } = layoutDeck(first);
    assert.equal(scenes.length, count);
    for (const scene of scenes) {
      assert.deepEqual(validateScene(scene), [], `slide ${scene.n}`);
      assert.deepEqual(scene.issues, [], `slide ${scene.n}`);
      assert.ok(scene.notes.length > 10, `slide ${scene.n} has notes`);
      assert.deepEqual(of('slide.done', scene.n)[0].scene, scene, `slide ${scene.n}: screen and file show the same`);
    }
    scenes.slice(1).forEach((s, i) => assert.notEqual(s.kind, scenes[i].kind, `slides ${i + 1} and ${i + 2}`));
    if (count === 10) assert.ok(new Set(scenes.map(s => s.kind)).size >= 8);
    assertEdit(of('edit.done')[0].slides, first, run.deck());
  });
}

test('without the editing step run.done is the last event and the deck stays as it is', async () => {
  const { run, first, events } = await mockRun({ edit: false });
  assert.equal(events.at(-1).type, 'run.done');
  assert.equal(events.some(e => e.type.startsWith('edit.')), false);
  assert.deepEqual(run.deck(), first);
});

test('an editing step that fails changes nothing and says nothing', async () => {
  const { run, first, events, of } = await mockRun({ env: { UAS_MOCK_FAIL: 'edit' } });
  assert.deepEqual(events.slice(-3).map(e => e.type), ['run.done', 'edit.start', 'edit.done']);
  assert.deepEqual(of('edit.done')[0].slides, []);
  assert.equal(events.some(e => e.type === 'run.error'), false);
  assert.equal(run.status, 'done');
  assert.deepEqual(run.deck(), first);
});

test('serve announces the edited file, and with --no-edit the first one is final', async t => {
  for (const edit of [true, false]) {
    const dir = await tempDir(t);
    const io = serveIo(dir);
    const flags = ['serve', '--engine', 'mock', '--topic', TOPIC, '--count', '4', '--out', 'deck.html', '--once', '--fresh', '--json'];
    assert.equal(await main(edit ? flags : [...flags, '--no-edit'], io), 0, io.stderr.text);
    const lines = io.stdout.text.trim().split('\n').map(line => JSON.parse(line));
    assert.deepEqual(lines.map(l => l.event), edit ? ['ready', 'done', 'edited'] : ['ready', 'done']);
    assert.equal(lines[1].editing, edit);
    if (edit) assert.deepEqual(lines[2].changed, [1]);
    const title = deckData(await readFile(join(dir, 'deck.html'), 'utf8')).slides[0].title;
    const { first, run } = await mockRun({ count: 4 });
    assert.equal(title, layoutDeck(edit ? run.deck() : first).scenes[0].title);
  }
});

test('the UI reducer reaches the finished state from the same events, and the editing step keeps it', async () => {
  const { events, run, first } = await mockRun();
  const end = events.findIndex(e => e.type === 'run.done') + 1;
  let state = initialState();
  let now = 1000;
  const feed = list => { for (const event of list) state = reduce(state, { ...event, seq: events.indexOf(event) + 1 }, now += 5); };
  const look = () => frameAt(state, now += 1000);
  feed(events.slice(0, end));
  now += 2000;
  assert.equal(frameAt(state, now).finished, true);
  state = reduce(state, { type: 'painted' }, now);
  const before = look();
  assert.deepEqual([before.finished, before.status], [true, '10장 완성']);
  assert.deepEqual(before.slides.map(s => s.final), layoutDeck(first).scenes);
  const { result } = state;
  feed(events.slice(end, end + 1));
  assert.equal(state.editing, true);
  const during = look();
  assert.deepEqual([during.finished, during.status, during.timer], [true, before.status, before.timer]);
  assert.deepEqual(during.slides.map(s => s.final), layoutDeck(first).scenes);
  feed(events.slice(end + 1));
  const after = look();
  assert.deepEqual([after.finished, after.status, after.timer], [true, before.status, before.timer]);
  assert.deepEqual(after.slides.map(s => s.final), layoutDeck(run.deck()).scenes);
  assert.notDeepEqual(after.slides.map(s => s.final), before.slides.map(s => s.final));
  assert.deepEqual([state.editing, state.editedCount, state.result], [false, events.at(-1).slides.length, result]);
  // A lost completion must not look finished.
  let broken = initialState();
  events.filter(e => !(e.type === 'slide.done' && e.n === 4)).forEach((event, i) => { broken = reduce(broken, { ...event, seq: i + 1 }, 1000 + i); });
  assert.equal(frameAt(broken, 1e6).finished, false);
});

test('patches rebuild every slide piece by piece', async () => {
  const { of, events } = await mockRun();
  for (let n = 1; n <= 10; n++) {
    let elements = [];
    for (const { patch } of of('slide.patch', n)) {
      const before = new Set(elements.map(el => el.id));
      elements = applyScenePatch(elements, patch);
      assert.equal(new Set(elements.map(el => el.id)).size, elements.length);
      assert.ok([...before].every(id => elements.some(el => el.id === id) || patch.remove.includes(id)));
    }
    const final = events.find(e => e.type === 'slide.done' && e.n === n).scene.elements;
    const drawn = new Set(elements.map(el => el.id));
    const kept = new Set(final.map(el => el.id));
    assert.deepEqual([...drawn].filter(id => !kept.has(id)), [], `slide ${n}: nothing drawn live disappears at the end`);
    // Only a default picture may appear with the last step, when no art line was sent.
    assert.deepEqual(final.filter(el => !drawn.has(el.id) && el.group !== 'art').map(el => el.id), [], `slide ${n}`);
  }
});

test('spec -> HTML and PPTX: self-contained, same slides, titles, notes and steps', async () => {
  const { run } = await mockRun();
  const deck = layoutDeck(run.deck());
  const html = await buildDeckHtml(deck);
  assert.deepEqual(verifyDeckHtml(html), { ok: true, problems: [] });
  assert.equal(verifyDeckHtml(html.replace('</main>', '<img src="https://example.invalid/a.png"></main>')).ok, false);
  assert.ok(Buffer.byteLength(html) < 4 * 1024 * 1024);
  const { slides } = deckData(html);
  assertDeckData(slides, deck.scenes);

  const files = unzip(await buildPptx(deck));
  const plain = s => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/\s+/g, '');
  const text = xml => plain([...xml.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map(m => m[1]).join(''));
  deck.scenes.forEach((scene, i) => {
    assert.ok(text(files.get(`ppt/slides/slide${i + 1}.xml`)).includes(plain(scene.title)), `slide ${i + 1} title`);
    assert.ok(text(files.get(`ppt/notesSlides/notesSlide${i + 1}.xml`)).includes(plain(scene.notes)), `slide ${i + 1} notes`);
    assert.doesNotMatch(files.get(`ppt/slides/slide${i + 1}.xml`), /<p:pic\b/);
  });
  assert.equal(files.has('ppt/slides/slide11.xml'), false);
});

test('the data block names the real side of every picture and the result of every calculation', async () => {
  const deck = layoutDeck((await mockRun({ count: 20 })).run.deck());
  const { slides } = deckData(await buildDeckHtml(deck));
  assertDeckData(slides, deck.scenes);
  assert.ok(slides.some(s => s.kind === 'equation'));
  assert.ok(new Set(slides.map(s => s.artSide).filter(Boolean)).size >= 2, 'pictures on more than one side');
});

test('a downloaded spec builds the same file through the command line', async t => {
  const dir = await tempDir(t);
  const { run } = await mockRun({ count: 6 });
  const spec = serializeDeck(run.deck());
  const again = parseDeckText(spec);
  assert.deepEqual(again.skipped, []);
  assert.deepEqual(layoutDeck(again.deck).scenes, layoutDeck(run.deck()).scenes);
  await writeFile(join(dir, 'deck.ndjson'), spec);
  const io = cliIo(dir);
  assert.equal(await main(['build', 'deck.ndjson', '--out', 'deck.html', '--pptx', 'deck.pptx', '--json'], io), 0, io.stderr.text);
  const line = JSON.parse(io.stdout.text);
  assert.deepEqual([line.slides, line.skipped, line.issues], [6, [], []]);
  assert.equal(await readFile(join(dir, 'deck.html'), 'utf8'), await buildDeckHtml(layoutDeck(run.deck())));
  assert.ok(unzip(await readFile(join(dir, 'deck.pptx'))).has('ppt/slides/slide6.xml'));
  assert.equal(await main(['build', '-', '--out', 'none.html'], cliIo(dir, 'no slides here')), 5);
});

test('one failed attempt is repaired, a slide that always fails becomes a usable fallback', async () => {
  const once = await mockRun({ env: { UAS_MOCK_FAIL: '3' } });
  assert.deepEqual(once.of('slide.start', 3).map(e => e.attempt), [1, 2]);
  assert.equal(once.of('slide.retry', 3).length, 1);
  assert.deepEqual(once.of('run.done')[0].fallbacks, []);
  const always = await mockRun({ env: { UAS_MOCK_FAIL: '3!' } });
  assert.equal(always.status, 'done');
  assert.deepEqual(always.of('run.done')[0].fallbacks, [3]);
  const deck = layoutDeck(always.run.deck());
  assert.equal(deck.scenes.length, 10);
  assert.deepEqual(validateScene(deck.scenes[2]), []);
  assert.equal(verifyDeckHtml(await buildDeckHtml(deck)).ok, true);
});

test('host mode: outline, slides from several writers, correction after the end', async () => {
  const source = parseDeckText(serializeDeck((await mockRun({ count: 4 })).run.deck())).deck;
  const rows = serializeDeck(source).trim().split('\n').map(line => JSON.parse(line));
  const outline = rows.filter(r => r.t === 'deck' || r.t === 'slide');
  const events = [];
  const run = createRun({ engine: createEngine('host', { env: {} }), topic: TOPIC, count: 4, emit: (type, data) => events.push({ type, ...data }) });
  const lines = n => {
    const from = rows.findIndex(r => r.t === 'slide' && r.n === n);
    const next = rows.findIndex((r, i) => i > from && r.t === 'slide');
    return ndjson(rows.slice(from + 1, next < 0 ? undefined : next).filter(r => !['deck', 'slide'].includes(r.t)));
  };
  assert.deepEqual(run.push({ source: 'slide', n: 1, writer: 'a' }, lines(1), true), { ok: false, code: 'no-outline' });
  assert.equal(run.push({ source: 'outline', writer: 'main' }, ndjson(outline), true).ok, true);
  for (const n of [3, 1, 4, 2]) {
    const result = run.push({ source: 'slide', n, writer: 'w' + n }, lines(n), true);
    assert.deepEqual([result.ok, result.skipped], [true, []], `slide ${n}`);
  }
  assert.equal((await run.done).status, 'done');
  assert.deepEqual(events.findLast(e => e.type === 'run.done').fallbacks, []);
  assert.deepEqual(layoutDeck(run.deck()).scenes.map(s => s.title), layoutDeck(source).scenes.map(s => s.title));
  const fixed = lines(2).replace(/"title":"[^"]*"/, '"title":"겨울에는 *창가*를 비웁니다"');
  assert.equal(run.push({ source: 'slide', n: 2, writer: 'again' }, fixed, true).ok, true);
  assert.equal((await run.done).status, 'done');
  assert.equal(events.filter(e => e.type === 'run.done').length, 2);
  assert.equal(layoutDeck(run.deck()).scenes[1].title, '겨울에는 창가를 비웁니다');
});

test('web request to finished download, without opening a port', async t => {
  const engine = createEngine('mock', { env: {}, mockSpeed: 0 });
  await engine.start();
  const token = 'integration-token-integration-token';
  const app = createApp({ engine, token, instanceId: 'integration', getPort: () => 4210, skillRoot });
  t.after(async () => { await app.close(); await engine.stop(); });
  const page = await request(app.handler, '/');
  assert.equal(page.status, 200);
  assert.ok(page.text.includes(token));
  for (const [, path] of page.text.matchAll(/(?:src|href)="(\/[^"]+)"/g)) assert.equal((await request(app.handler, path)).status, 200, path);
  const stream = await request(app.handler, '/api/events');
  const body = JSON.stringify({ topic: TOPIC, count: 5 });
  assert.equal((await request(app.handler, '/api/runs', { method: 'POST', body })).status, 403);
  const started = await request(app.handler, '/api/runs', { method: 'POST', body, headers: { 'x-uas-token': token, 'content-type': 'application/json' } });
  assert.equal(started.status, 202);
  const { runId } = JSON.parse(started.text);
  const base = `/api/runs/${runId}/`;
  await waitFor(() => stream.text.includes('event: edit.done'));
  const seen = [...stream.text.matchAll(/^event: (.+)$/gm)].map(m => m[1]);
  assert.equal(seen[0], 'hello');
  assert.equal(seen.filter(x => x === 'slide.done').length, 5);
  assert.deepEqual(seen.slice(-3), ['run.done', 'edit.start', 'edit.done']);
  const html = await waitFor(async () => { const r = await request(app.handler, base + 'deck.html'); return r.status === 200 && r.text; });
  const spec = (await request(app.handler, base + 'spec.ndjson')).text;
  assert.equal(html, await buildDeckHtml(layoutDeck(parseDeckText(spec).deck)));
  assert.equal(deckData(html).slides.length, 5);
  assert.ok(unzip((await request(app.handler, base + 'deck.pptx')).bytes).has('ppt/slides/slide5.xml'));
  assert.equal((await request(app.handler, '/../SKILL.md')).status, 404);
  assert.equal((await request(app.handler, '/', { headers: { host: 'example.invalid' } })).status, 403);
});
