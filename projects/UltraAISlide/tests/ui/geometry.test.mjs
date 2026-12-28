import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, sampleScene } from './fixtures.mjs';
import { arc, chooseGrid, glide, placeLabel, placeTip } from '../../skills/ultra-ai-slide/ui/geometry.mjs';
import { cursorPlan, followTip, project } from '../../skills/ultra-ai-slide/ui/cursors.mjs';
import { initialState, reduce } from '../../skills/ultra-ai-slide/ui/state.mjs';
import { frameAt } from '../../skills/ultra-ai-slide/ui/pacing.mjs';

const viewports = [[1440, 900], [1920, 1080], [1280, 720], [1024, 768], [700, 760]];
const intersects = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const fits = (a, w, h) => a.x > -1e-6 && a.y > -1e-6 && a.x + a.w <= w + 1e-6 && a.y + a.h <= h + 1e-6;

for (const [width, height] of viewports) {
  const w = width - Math.min(72, width * .04);
  const h = height - (height <= 760 ? 136 : 166);
  test(`grid | ${width}×${height}, 3 through 20 slides, maximal uncropped 16:9`, t => {
    const samples = [];
    for (let count = 3; count <= 20; count++) {
      const grid = chooseGrid(count, w, h);
      const { gap, boxes, cols, rows } = grid;
      assert.equal(boxes.length, count);
      assert.equal(rows, Math.ceil(count / cols));
      const counts = new Map();
      for (const { y } of boxes) counts.set(y, (counts.get(y) ?? 0) + 1);
      const lengths = [...counts.values()];
      assert.equal(lengths.length, rows);
      assert.ok(Math.max(...lengths) - Math.min(...lengths) <= 1);
      if (rows === 3 && count === 10) assert.deepEqual(lengths, [3, 4, 3]);
      for (let c = 1; c <= count; c++) {
        const r = Math.ceil(count / c);
        const bigger = grid.w + .001;
        assert.ok(bigger * c + (c - 1) * gap > w || bigger * 9 / 16 * r + (r - 1) * gap > h);
      }
      for (const [i, box] of boxes.entries()) {
        assert.ok(fits(box, w, h));
        assert.ok(Math.abs(box.w / box.h - 16 / 9) < 1e-8);
        assert.ok(boxes.slice(i + 1).every(b => !intersects(box, b)));
      }
      if (width === 1440 && count === 10) assert.ok(grid.w >= 320);
      if ([3, 10, 20].includes(count)) samples.push({ count, cols, width: grid.w.toFixed(1) });
    }
    t.diagnostic(JSON.stringify(samples));
  });

  test(`labels | ${width}×${height}, adjacent slides, gutters, edges and dense scenes`, () => {
    for (const count of [3, 10, 20]) {
      const { boxes } = chooseGrid(count, w, h);
      const text = boxes.flatMap((card, i) => sampleScene(i + 1).elements
        .filter(e => e.type === 'text').map(e => project(card, e)));
      let shown = 0;
      for (let j = 0; j < 90; j++) {
        const occupied = text.slice();
        boxes.forEach((card, i) => {
          const tip = { x: card.x + card.w * ((j * 17 + i) % 91) / 90, y: card.y + card.h * ((j * 13 + i) % 91) / 90 };
          const pos = placeLabel(tip, { w: 48 + 16 * (j % 2), h: 24 }, card, { w, h }, occupied);
          if (!pos) return;
          const dx = Math.max(0, pos.x - tip.x, tip.x - pos.x - pos.w);
          const dy = Math.max(0, pos.y - tip.y, tip.y - pos.y - pos.h);
          assert.ok(Math.hypot(dx, dy) <= 24);
          assert.ok(fits(pos, w, h));
          assert.ok(occupied.every(b => !intersects(b, pos)));
          occupied.push(pos);
          shown++;
        });
      }
      assert.ok(shown > .7 * count * 90, `${shown} of ${count * 90} labels`);
    }
  });
}

test('labels | hidden when blocked, including blockers outside the target card', () => {
  const board = { w: 400, h: 120 };
  const card = { x: 0, y: 0, w: 180, h: 120 };
  const full = { x: 0, y: 0, ...board };
  const adjacent = { x: 190, y: 0, w: 210, h: 120 };
  const tip = { x: 178, y: 45 };
  const size = { w: 54, h: 24 };
  assert.equal(placeLabel(tip, size, card, board, [full]), null);
  assert.equal(placeLabel(tip, size, card, board, [card, adjacent]), null);
  const pos = placeLabel(tip, size, card, board, [adjacent]);
  assert.ok(pos && !intersects(pos, adjacent));
});

test('cursor | curved travel, one worker per slide, placement over the next element', () => {
  const a = { x: 10, y: 20 }, b = { x: 80, y: 20 };
  assert.deepEqual(arc(a, b, 0, 1), a);
  assert.deepEqual(arc(a, b, 1, 1), b);
  assert.ok(arc(a, b, .5, 1).y > 20);
  const boxes = chooseGrid(10, 1382, 734).boxes;
  const records = fixture('normal');
  let state = initialState();
  for (const { at, event } of records) if (at <= 4400) state = reduce(state, event, at);
  const plan = now => cursorPlan(state, frameAt(state, now), boxes, [], now, false);
  const positions = plan(4400);
  assert.equal(positions.length, 10);
  assert.equal(new Set(positions.map(p => p.color)).size, 10);
  assert.ok(positions.every(p => p.label && Number.isFinite(p.tip.x) && Number.isFinite(p.tip.y)));
  const slot = state.slides[0].slots[2];
  const tip = plan(slot.at)[0].tip;
  const rect = project(boxes[0], slot.el);
  assert.ok(tip.x >= rect.x && tip.x <= rect.x + rect.w && tip.y >= rect.y && tip.y <= rect.y + rect.h);
});

test('labels | keep the previous slot, move only on collision and never jump to an edge', () => {
  const board = { w: 800, h: 600 };
  const card = { x: 0, y: 0, ...board };
  const tip = { x: 400, y: 300 };
  const size = { w: 54, h: 24 };
  const first = placeLabel(tip, size, card, board, []);
  const second = placeLabel(tip, size, card, board, [first], first.slot);
  assert.ok(second && second.slot !== first.slot);
  assert.deepEqual(placeLabel(tip, size, card, board, [], second.slot), second);
  const nearby = { x: 346, y: 246, w: 108, h: 108 };
  assert.equal(placeLabel(tip, size, card, board, [nearby]), null);
});

test('cursor | only the active writer can touch its own text', () => {
  const board = { w: 860, h: 520 };
  const text = { x: 50, y: 80, w: 241, h: 37, writer: 5 };
  const obstacle = { x: 289, y: 60, w: 180, h: 100 };
  const point = { x: 100, y: 94 };
  assert.ok(intersects(placeTip(point, board, [text], 5), text));
  for (const key of [0, 1, 5]) {
    for (let x = 10; x < 600; x += 3) {
      const p = placeTip({ x, y: 92 }, board, [text, obstacle], key);
      assert.ok(p && fits(p, board.w, board.h));
      assert.ok(!intersects(p, obstacle));
      if (key !== text.writer) assert.ok(!intersects(p, text));
    }
  }
  assert.equal(placeTip(point, board, [{ x: 0, y: 0, ...board }], 1), null);
});

test('host | one cursor drifts over the next card when no worker is active, even after outline.done', () => {
  const boxes = chooseGrid(10, 1382, 734).boxes;
  let state = initialState();
  for (const { at, event } of fixture('host')) {
    if (event.type === 'run.done') break;
    if (!event.type.startsWith('slide.') || event.n === 1) state = reduce(state, event, at);
  }
  const plan = now => cursorPlan(state, frameAt(state, now), boxes, [], now, false);
  assert.ok(state.outlineDone);
  assert.equal(plan(6000).length, 1);
  assert.equal(plan(6000)[0].index, 1);
  assert.notDeepEqual(plan(6000)[0].tip, plan(6290)[0].tip);
});

test('cursor | workers and nearby outline targets glide at 65 ms with a 50 ms frame cap', () => {
  const size = { w: 900, h: 520 };
  const start = { x: 26, y: 32 };
  const end = { x: 191, y: 81 };
  for (const key of [0, 1, 10]) {
    const motion = {};
    const move = (tip, now, reduced = false) => followTip(motion, { key, tip, index: 0 }, size, [], reduced, now);
    move(start, 0);
    const p = move(end, 16);
    assert.equal(p.x, start.x + 165 * (1 - Math.exp(-16 / 65)));
    assert.equal(p.y, start.y + 49 * (1 - Math.exp(-16 / 65)));
    assert.equal(move(end, 600).x, glide(p, end, 50).x);
    assert.equal(move(start, 616, true).x, start.x);
    assert.equal(move(end, 632, true).y, end.y);
  }
});

test('cursor | long outline travel bends round body text, keeps moving and lands in 180 to 260 ms', () => {
  const size = { w: 1400, h: 720 };
  const motion = {};
  const start = { x: 60, y: 300 };
  const target = { x: 1262, y: 300 };
  const obstacle = { x: 500, y: 264, w: 250, h: 125 };
  const travel = (time, index, tip) => followTip(motion, { key: 0, index, tip }, size, [obstacle], false, time);
  let p = travel(-16, 0, start);
  let arrival;
  let peak = 0;
  for (let t = 0; t < 290; t += 16) {
    const q = travel(t, 4, target);
    assert.ok(q && !intersects(q, obstacle));
    if (q.x > 500 && q.x < 750) assert.ok(q.y + q.h < obstacle.y);
    assert.ok(q.x >= p.x);
    peak = Math.max(peak, Math.hypot(q.x - p.x, q.y - p.y));
    if (q.x === target.x) arrival ??= t;
    p = q;
  }
  assert.ok(peak < 145);
  assert.ok(arrival >= 180 && arrival <= 260);
});

test('cursor | outline partials share one arrival even if the worker starts in flight', () => {
  const size = { w: 1382, h: 734 };
  const boxes = chooseGrid(10, size.w, size.h).boxes;
  const records = fixture('normal');
  let state = initialState();
  const motion = {};
  const take = (event, now) => { state = reduce(state, { runId: state.id, ...event }, now); };
  take(records[0].event, 0);
  take(records[1].event, 0);
  const title = '도시 사진전 기획안';
  const landing = boxes[6];
  const draw = now => {
    const view = frameAt(state, now);
    const plan = cursorPlan(state, view, boxes, [], now, false);
    const cursor = plan.find(entry => entry.key === 0);
    const p = followTip(motion, cursor, size, [], false, now);
    return { text: view.slides[6].text, p };
  };
  const depart = 960;
  const origin = draw(depart - 16).p;
  take({ type: 'outline.partial', n: 7, title: '도' }, depart);
  const at = state.slides[6].draft.at;
  assert.ok(at - depart >= 180 && at - depart <= 260);
  assert.equal(frameAt(state, depart, true).slides[6].text, '도');
  for (let t = depart; t < at; t += 16) {
    if (t === depart + 80) take({ type: 'outline.partial', n: 7, title: '도시 사진' }, t);
    if (t === depart + 128) take({ type: 'outline.line', n: 7, title, label: '사진' }, t);
    if (t === depart + 144) take({ type: 'slide.start', n: 7, attempt: 1 }, t);
    assert.equal(state.slides[6].draft.at, at);
    const { text, p } = draw(t);
    assert.equal(text, '');
    if (t > depart) assert.ok(p.x > origin.x && p.x < landing.x + landing.w * .08);
  }
  const first = draw(at);
  assert.equal(first.text, '도');
  assert.ok(Math.abs(first.p.x - (landing.x + landing.w * .08)) < .01);
  assert.equal(frameAt(state, at + 720).slides[6].text, title);
});

test('cursor | a new body box during a glide never covers the nib', () => {
  const board = { w: 900, h: 500 };
  const motion = {};
  const obstacle = { x: 166, y: 174, w: 124, h: 41 };
  const move = (x, now) => followTip(motion, { key: 2, index: 1, tip: { x, y: 190 } }, board, [obstacle], false, now);
  move(60, 0);
  for (let t = 16; t <= 400; t += 16) {
    const p = move(334, t);
    assert.ok(p && !intersects(p, obstacle));
  }
  assert.ok(motion.point.x > 330);
});
