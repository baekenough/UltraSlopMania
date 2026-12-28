import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, hostChange, sampleScene } from './fixtures.mjs';
import { initialState, reduce } from '../../skills/ultra-ai-slide/ui/state.mjs';
import { actionDelay, arrivalDuration, enqueue, frameAt, formatTime, sweepDelay } from '../../skills/ultra-ai-slide/ui/pacing.mjs';
import { chooseGrid } from '../../skills/ultra-ai-slide/ui/geometry.mjs';
import { cursorPlan } from '../../skills/ultra-ai-slide/ui/cursors.mjs';

const boxes = chooseGrid(10, 1382, 734).boxes;

function through(records, limit = Infinity, state = initialState()) {
  for (const { event, at } of records) if (at <= limit) state = reduce(state, event, at);
  return state;
}

function visible(state, frame, now) {
  const carets = frame.slides.map((s, i) => s.text ? { x: boxes[i].x + s.text.length * 6, y: boxes[i].y + 60 } : null);
  const plan = cursorPlan(state, frame, boxes, carets, now, false);
  return JSON.stringify([
    frame.packing, frame.done, frame.slides.map(s => [s.text, s.elements.length]),
    plan.map(c => [c.key, Math.round(c.tip.x), Math.round(c.tip.y)]),
  ]);
}

for (const mode of ['normal', 'burst', 'slow']) {
  test('A14 G9 | simulated clock, ' + mode, t => {
    const records = fixture(mode);
    const end = records.at(-1).at;
    const due = new Map();
    const checks = new Map();
    let lastChange = 0;
    let gap = 0;
    let signature = '';
    let state = initialState();
    let i = 0;
    let lag = Infinity;
    let first = Infinity;
    const tick = 10;
    for (let now = 0; now <= end + 600; now += tick) {
      while (records[i]?.at <= now) {
        const { event, at } = records[i++];
        if (event.type === 'slide.done') due.set(event.n, at);
        state = reduce(state, event, at);
      }
      const frame = frameAt(state, now);
      if (frame.slides[0].text) first = Math.min(now, first);
      const current = visible(state, frame, now);
      if (signature !== current) {
        signature = current;
        gap = Math.max(gap, now - lastChange);
        lastChange = now;
      }
      for (const slide of frame.slides) {
        if (slide.final && !checks.has(slide.n)) {
          checks.set(slide.n, now);
          assert.deepEqual(slide.elements, sampleScene(slide.n).elements);
          assert.ok(now - due.get(slide.n) <= 400);
        }
      }
      if (frame.finished) {
        lag = now - end;
        assert.equal(frame.status, '10장 완성');
        assert.equal(frame.elapsed, now);
        const frozen = reduce(state, { type: 'painted' }, now);
        assert.equal(frameAt(frozen, now + 5000).elapsed, now);
        break;
      }
    }
    assert.ok(first < 1000);
    assert.ok(gap <= 1000, 'longest static interval ' + gap);
    assert.ok(lag >= 0 && lag <= 600);
    assert.equal(checks.size, 10);
    if (mode === 'burst') assert.ok(end <= 300);
    let last = -Infinity;
    let compressed = 0;
    for (const [n, at] of checks) {
      if (at - last < 120) {
        assert.ok(last + 120 > due.get(n) + 400, 'could still leave 120 ms on ' + n);
        compressed++;
      }
      last = at;
    }
    if (mode !== 'burst') assert.equal(compressed, 0);
    const max = Math.max(...Array.from(checks, ([n, at]) => at - due.get(n)));
    t.diagnostic(JSON.stringify({ mode, first, gap, maxSlideDelay: max, runDelay: lag, compressed }));
  });
}

test('A14 | working title, outline takeover, status and typed scene text', () => {
  const records = fixture('normal');
  const start = through(records, 0);
  const title = records[1].event.topic;
  assert.equal(frameAt(start, 0).slides[0].text, title[0]);
  assert.equal(frameAt(start, 800).slides[0].text, title);
  assert.equal(frameAt(start, 800).status, '목차 짜는 중');
  const partial = records.find(r => r.event.type === 'outline.partial');
  assert.equal(frameAt(through(records, partial.at), partial.at).slides[0].text, partial.event.title);
  const working = through(records, 2500);
  assert.equal(frameAt(working, 2500).status, '0 / 10장');
  const slot = working.slides[0].slots[1];
  const typing = frameAt(working, slot.at + 40).slides[0].elements[1].lines[0].runs[0].text;
  assert.ok(typing.length > 0 && typing.length < slot.el.lines[0].runs[0].text.length);
  assert.equal(frameAt(working, slot.end).slides[0].elements[1], slot.el);
  assert.equal(frameAt(through(records, 6000), 6000).status, '3 / 10장');
});

test('A14 | capped 900 ms queue, slow singles, reduced motion and immediate replay', () => {
  const scene = sampleScene(4);
  const queue = enqueue([], scene.elements, 0, false, 4);
  assert.equal(queue[1].at, queue[0].at);
  assert.ok(Math.abs(queue[2].at - queue[1].at - 900 / (queue.length - 1)) < 1e-6);
  assert.ok(queue.at(-1).at >= 800 && queue.at(-1).at <= 1050);
  assert.equal(enqueue([], [scene.elements[0]], 1200, false, 1)[0].at, 1200);
  assert.ok(enqueue([], scene.elements, 150, true, 4).every(s => s.end === 150));
  const state = through(fixture('normal'), 3100);
  const a = frameAt(state, 3100, true);
  assert.equal(a.slides[0].elements.length, state.slides[0].slots.length);
  assert.deepEqual(cursorPlan(state, a, boxes, [], 3100, true), cursorPlan(state, a, boxes, [], 3500, true));
});

test('A14 | retry clears the card before attempt 2 and marks the fallback', () => {
  const records = fixture('retry');
  const retry = records.find(r => r.event.type === 'slide.retry').at;
  const before = through(records, retry - 1);
  assert.ok(before.slides[1].slots.length);
  const after = through(records, retry);
  assert.equal(after.slides[1].slots.length, 0);
  assert.equal(after.slides[1].draft.title, '');
  assert.equal(after.slides[1].retry, true);
  assert.equal(through(records, retry + 300).slides[1].attempt, 2);
  const end = through(records);
  assert.deepEqual(end.slides.filter(s => s.fallback).map(s => s.n), [2]);
  assert.equal(frameAt(end, 9600).finished, true);
});

test('A14 | host correction reopens only the edited slide after the first finish', () => {
  const records = fixture('host');
  const hello = through(records.slice(0, 1));
  assert.equal(hello.engine, 'host');
  assert.ok(hello.notice);
  const correction = records.findIndex(r => r.event.attempt === 2);
  const previous = reduce(through(records.slice(0, correction)), { type: 'painted' }, 9100);
  const { event, at } = records[correction];
  const reopened = reduce(previous, event, at);
  assert.equal(reopened.status, 'building');
  assert.equal(reopened.result, null);
  assert.equal(reopened.frozen, null);
  assert.equal(frameAt(reopened, at).done, 9);
  assert.equal(previous.slides[2].scene.title, sampleScene(3).title);
  const done = through(records.slice(correction + 1), Infinity, reopened);
  for (let i = 0; i < 10; i++) if (i !== 2) assert.equal(done.slides[i], previous.slides[i]);
  assert.equal(done.slides[2].scene.title, sampleScene(3, true).title);
  assert.equal(done.slides[2].draft.title, sampleScene(3, true).title);
  assert.equal(frameAt(done, 13000).finished, true);
});

test('A14 | restored run and completed replay have no choreography', () => {
  const restored = through(fixture('restored'));
  assert.equal(frameAt(restored, 0).finished, true);
  assert.equal(frameAt(restored, 3000).elapsed, 9008);
  assert.ok(restored.slides.every(s => !s.animate));
  const records = fixture('normal');
  records[0].event.run = { id: 'exhibition', status: 'done', elapsedMs: 9008 };
  const joined = through(records.map(r => ({ ...r, at: 33 })));
  assert.equal(frameAt(joined, 33).finished, true);
  assert.equal(frameAt(joined, 33).elapsed, 9008);
  assert.ok(joined.slides.every(s => !s.animate));
});

test('A14 | reconnect catches up missed events, rejects duplicate IDs, resumes pacing', () => {
  const records = fixture('reconnect');
  assert.equal(through(records, 4200).connection, 'reconnecting');
  const state = through(records, 6200);
  const view = frameAt(state, 6200);
  assert.equal(state.connection, 'online');
  assert.equal(view.done, 3);
  assert.equal(view.elapsed, 6200);
  assert.ok(state.slides.every(s => s.slots.every(slot => slot.end <= 6200)));
  assert.equal(reduce(state, records[4].event, 6210), state);
  assert.ok(through(records).slides.at(-1).animate);
  const hello = { ...records[0].event, run: { id: state.id, status: 'running', elapsedMs: 6200 } };
  const reload = through([{ event: hello, at: 30 }, ...fixture('normal').slice(1)
    .filter(r => r.at <= 6200).map(r => ({ ...r, at: 30 }))]);
  assert.equal(frameAt(reload, 310).elapsed, 6480);
  assert.equal(frameAt(reload, 30).done, 3);
});

test('A14 | click to paint includes transport and display, without rounding down', () => {
  const records = fixture('normal');
  let state = reduce(initialState(), { type: 'submit' }, 50);
  state = through(records.map(r => ({ ...r, at: r.at + 210 })), Infinity, state);
  state = reduce(state, { type: 'painted' }, 9251);
  assert.equal(frameAt(state, 12000).elapsed, 9201);
  assert.equal(formatTime(9201), '0:09.3');
  assert.equal(formatTime(10100), '0:10.1');
  assert.equal(formatTime(59999), '1:00.0');
});

test('A14 | final count, cancellation, server loss and clear recovery', () => {
  const state = through(fixture('normal'), 2000);
  const shorter = reduce(state, { type: 'outline.done', runId: state.id, count: 3 }, 2100);
  assert.equal(shorter.slides.length, 3);
  const error = reduce(shorter, { type: 'run.error', runId: state.id, message: '생성에 실패했습니다.' }, 3000);
  assert.equal(error.status, 'error');
  assert.equal(error.frozen, 3000);
  assert.ok(error.error.includes('실패'));
  assert.equal(reduce(state, { type: 'run.cancelled', runId: state.id }, 2200).status, 'error');
  assert.equal(reduce(error, { type: 'gone' }, 3500).connection, 'gone');
  const fresh = reduce(error, { type: 'new' }, 4000);
  assert.equal(fresh.status, 'start');
  assert.equal(fresh.slides.length, 0);
});

test('G9 | simultaneous finishes keep 120 ms when four checks fit, isolated bursts use remaining time', () => {
  for (const count of [3, 4, 10, 20]) {
    const records = fixture('normal', count);
    let state = initialState();
    for (const { event } of records) state = reduce(state, event, 0);
    const checks = state.slides.map(s => s.checkAt);
    assert.ok(checks.every(at => at <= 400));
    assert.ok(frameAt(state, 400).finished);
    if (count === 3) assert.ok(checks[0] >= 100);
    for (let i = 1; i < 4 && i < count; i++) assert.ok(checks[i] - checks[i - 1] >= 120);
  }
});

test('A14 | a replay can include the original finish and multiple host corrections', () => {
  const records = fixture('host');
  records[0].event.run = { id: 'exhibition', status: 'done', elapsedMs: records.at(-1).at };
  const state = through(records.map(r => ({ ...r, at: 0 })));
  assert.equal(frameAt(state, 0).finished, true);
  assert.ok(state.slides.every(s => !s.animate));
  assert.equal(state.slides[2].scene.title, sampleScene(3, true).title);
});

test('A14 | two headers consume no interval and there is no empty frame before the headline', () => {
  const scene = sampleScene(1);
  const first = scene.elements[0];
  const second = { ...first, id: 'header.number', x: 1100, w: 110 };
  const elements = [first, second, ...scene.elements.slice(1)];
  const slots = enqueue([], elements, 2000, false, 1);
  assert.equal(slots[0].at, slots[1].at);
  assert.equal(slots[1].at, slots[2].at);
  assert.ok(slots[2].at - 2000 <= 90);
  for (const separate of [true, false]) {
    let state = through(fixture('normal'), 1600);
    const patch = (start, end, now) => {
      state = reduce(state, {
        type: 'slide.patch', n: 1, runId: state.id, t: now,
        patch: { bg: scene.bg, remove: [], upsert: elements.slice(start, end).map((el, i) => ({ el, index: start + i })) },
      }, now);
    };
    if (separate) patch(0, 2, 1700);
    let firstHead = null;
    for (let now = 1700; now <= 2500; now++) {
      if (now === 2200) patch(separate ? 2 : 0, elements.length, now);
      const slide = frameAt(state, now).slides[0];
      const head = slide.elements.find(e => e.id === 'head.title');
      if (head) firstHead ??= now;
      assert.ok(slide.text.length || head?.lines[0].runs[0].text.length);
      if (!head) assert.equal(slide.elements.length, 0);
    }
    assert.ok(firstHead >= 2200 && firstHead - 2200 <= 90);
  }
});

test('A14 | hidden tab freezes on the server finish, independent of the next paint', () => {
  const records = fixture('normal');
  const { event } = records.pop();
  const state = reduce(through(records), { ...event, elapsedMs: 9400, hidden: true }, 9401);
  const frame = frameAt(state, 20100);
  assert.equal(frame.timer, '0:09.4');
  assert.equal(frame.finished, true);
  assert.equal(state.status, 'finished');
  assert.equal(reduce(state, { type: 'painted' }, 20100).frozen, 9400);
});

test('finish | the entire sweep, pause and button entrance fit in 700 ms for 3 through 20 cards', () => {
  assert.equal(actionDelay(3), 460);
  assert.equal(actionDelay(10), 540);
  assert.equal(actionDelay(20), 540);
  for (let count = 3; count <= 20; count++) {
    let last = sweepDelay(count, 0);
    assert.equal(last, 0);
    for (let index = 1; index < count; index++) {
      const delay = sweepDelay(count, index);
      assert.ok(delay > last && delay - last <= 40);
      last = delay;
    }
    const show = actionDelay(count);
    assert.equal(show, last + 260 + 120);
    for (const elapsed of [show, show + 17, show + 34, 675, 700]) {
      assert.ok(elapsed + arrivalDuration(elapsed) <= 700);
    }
  }
  assert.equal(arrivalDuration(1200), 0);
});

test('A14 | a lost server freezes the timer and removes cursors, a replacement run cannot mask the error', () => {
  const records = fixture('normal');
  const gone = reduce(through(records, 3300), { type: 'gone' }, 3500);
  const frame = frameAt(gone, 19000);
  assert.equal(frame.elapsed, 3500);
  assert.deepEqual(cursorPlan(gone, frame, boxes, [], 19000, false), []);
  const hello = records[0].event;
  for (const run of [null, { id: 'different', elapsedMs: 20, status: 'running' }]) {
    const restarted = reduce(gone, { ...hello, run }, 19500);
    assert.equal(restarted.status, 'error');
    assert.match(restarted.error, /찾을 수 없습니다/);
    assert.equal(restarted.frozen, 3500);
    const replay = reduce(restarted, { ...records[1].event, runId: 'different' }, 19600);
    assert.equal(replay.status, 'error');
    assert.equal(reduce(replay, { type: 'new' }, 20000).status, 'start');
  }
  const same = reduce(gone, { ...hello, run: { id: gone.id, elapsedMs: 19500, status: 'running' } }, 19500);
  assert.equal(frameAt(same, 20000).elapsed, 20000);
  assert.equal(same.status, 'building');
});

test('A14 | a restarted server can restore the same run ID with fresh sequence numbers', () => {
  const active = through(fixture('normal'), 7300);
  const gone = reduce(active, { type: 'gone' }, 7400);
  const snapshot = fixture('restored').map(record => ({ ...record, at: 7600 }));
  const restored = through(snapshot, 7600, gone);
  assert.ok(restored.restored);
  assert.equal(restored.status, 'finished');
  assert.equal(frameAt(restored, 7600).done, 10);
});

test('A14 | readiness hello only updates metadata, preserving patches, timer, sequence and board', () => {
  const records = fixture('normal');
  records[0].event.starting = true;
  const active = through(records, 2220);
  assert.ok(active.starting && active.slides[0].slots.some(slot => slot.at > 2220));
  for (const run of [null, { id: active.id, status: 'running', elapsedMs: 2270 }]) {
    const ready = reduce(active, { ...records[0].event, starting: false, engine: 'codex', run }, 2270);
    assert.equal(ready.status, 'building');
    assert.equal(ready.starting, false);
    assert.equal(ready.engine, 'codex');
    assert.equal(ready.slides, active.slides);
    assert.equal(ready.seq, active.seq);
    assert.equal(ready.start, active.start);
    assert.deepEqual(frameAt(ready, 2270), frameAt(active, 2270));
  }
  const restored = through(fixture('restored'));
  const warming = { ...restored, starting: true };
  const refreshed = reduce(warming, { ...records[0].event, starting: false, run: null }, 22000);
  assert.equal(refreshed.slides, restored.slides);
  assert.equal(refreshed.result, restored.result);
  assert.equal(refreshed.frozen, restored.frozen);
});

test('A14 | queued start preserves the click clock through readiness and connection loss', () => {
  const [hello, start] = fixture('normal');
  let state = reduce(initialState(), { ...hello.event, starting: true }, 0);
  state = reduce(state, { type: 'submit' }, 50);
  state = reduce(state, { type: 'gone' }, 300);
  assert.ok(state.queued);
  state = reduce(state, hello.event, 900);
  assert.equal(state.queued, false);
  state = reduce(state, start.event, 950);
  assert.equal(frameAt(state, 1100).elapsed, 1050);
});

test('A14 | six engine error codes have a Korean cause and a concrete next action', () => {
  const records = fixture('normal');
  records[0].event.engine = 'claude';
  const state = through(records, 2100);
  const cases = {
    limit: [/사용 한도/, /다른 엔진/],
    'not-logged-in': [/로그인/, /다시 로그인/],
    timeout: [/응답 시간/, /연결을 확인/],
    failed: [/만들지 못/, /다시 시도/],
    'start-failed': [/실행에 실패/, /서버를 다시 시작/],
    'outline-failed': [/목차/, /대상과 목적/],
  };
  for (const [code, [cause, action]] of Object.entries(cases)) {
    const error = reduce(state, { type: 'run.error', runId: state.id, code, message: '오류' }, 2200);
    assert.equal(error.status, 'error');
    assert.match(error.error, /Claude/);
    assert.match(error.error, cause);
    assert.match(error.error, action);
    assert.match(error.error, /주십시오\.$/);
  }
  const message = 'Claude 사용 한도에 도달했습니다. 내일 다시 시도해 주십시오.';
  assert.equal(reduce(state, { type: 'run.error', runId: state.id, code: 'limit', message }, 2300).error, message);
});

test('A14 | a delayed continuation keeps the visible prefix while the cursor comes back', () => {
  const records = fixture('normal');
  const partial = records.find(r => r.event.type === 'outline.partial');
  const line = records.find(r => r.event.type === 'outline.line');
  let state = through(records, partial.at);
  const now = partial.at + 1200;
  const before = frameAt(state, now);
  assert.notEqual(cursorPlan(state, before, boxes, [], now, false)[0].index, 0);
  state = reduce(state, line.event, now);
  const arrival = state.slides[0].draft.at;
  assert.ok(arrival - now >= 180 && arrival - now <= 260);
  assert.equal(frameAt(state, arrival - 1).slides[0].text, partial.event.title);
  assert.equal(frameAt(state, arrival).slides[0].text, line.event.title.slice(0, partial.event.title.length + 1));
  assert.equal(frameAt(state, now, true).slides[0].text, line.event.title);
  assert.equal(frameAt(state, arrival + 720).slides[0].text, line.event.title);
});

test('A20 | one atomic revision preserves the finished clock, addresses and untouched slides', () => {
  const records = fixture('edit');
  const [start, done] = records.slice(-2);
  const finished = reduce(through(records.slice(0, -2)), { type: 'painted' }, 9020);
  const active = reduce(finished, start.event, 9021);
  assert.equal(active.editing, true);
  assert.equal(active.status, 'finished');
  assert.equal(active.slides, finished.slides);
  assert.equal(active.result, finished.result);
  const used = reduce(active, { type: 'result.used' }, 9150);
  const edited = reduce(used, done.event, 11021);
  assert.equal(edited.resultUsed, true);
  assert.equal(edited.editing, false);
  assert.equal(edited.editedCount, 2);
  assert.equal(edited.frozen, finished.frozen);
  assert.equal(edited.result, finished.result);
  assert.equal(edited.replay, finished.replay);
  assert.equal(edited.status, 'finished');
  const view = frameAt(edited, 11021);
  assert.equal(view.status, '10장 완성');
  assert.equal(view.timer, frameAt(finished, 9020).timer);
  assert.deepEqual(cursorPlan(edited, view, boxes, [], 11021, false), []);
  for (const slide of view.slides) {
    const i = slide.n - 1;
    const replacement = done.event.slides.find(s => s.n === slide.n);
    if (!replacement) {
      assert.equal(edited.slides[i], finished.slides[i]);
      continue;
    }
    assert.equal(slide.final, replacement.scene);
    assert.equal(slide.draft.title, replacement.title);
    assert.equal(slide.animate, false);
    assert.equal(slide.highlight, true);
    assert.deepEqual(slide.slots, []);
    assert.equal(finished.slides[i].scene.title, sampleScene(slide.n).title);
  }
  assert.equal(reduce(edited, done.event, 12000), edited);
  assert.equal(reduce(edited, start.event, 13000), edited);
});

test('A20 | a result received before the last element waits without accelerating the reveal', () => {
  const records = fixture('burst');
  const base = through(records);
  const now = records.at(-1).at;
  const changes = fixture('edit').at(-1).event.slides;
  const pending = reduce(reduce(base, { type: 'edit.start', runId: base.id, t: now }, now),
    { type: 'edit.done', runId: base.id, t: now + 1, slides: changes }, now + 1);
  assert.equal(pending.slides, base.slides);
  assert.equal(pending.frozen, null);
  const last = Math.max(...base.slides.map(s => s.checkAt));
  assert.ok(last > now + 1);
  assert.equal(frameAt(pending, last - 1).finished, false);
  assert.equal(frameAt(pending, last).finished, true);
  const shown = reduce(pending, { type: 'painted' }, last);
  assert.equal(shown.pendingEdit, null);
  assert.equal(shown.frozen, last - base.start);
  assert.equal(shown.editedCount, 2);
  for (const { n, scene } of changes) assert.equal(frameAt(shown, last).slides[n - 1].final, scene);
});

test('A20 | replay uses sequence even when the edit is later than the frozen time or has the same timestamp', () => {
  const records = fixture('edit', 3);
  const [finish, start, done] = records.slice(-3).map(r => r.event);
  const join = seq => ({ ...records[0].event, run: { id: finish.runId, status: 'done', elapsedMs: finish.elapsedMs, seq } });
  function replayTo(seq) {
    return through([{ at: 10, event: join(seq) }, ...records.slice(1, seq + 1).map(r => ({ ...r, at: 10 }))]);
  }
  const after = replayTo(done.seq);
  assert.equal(after.editedCount, 2);
  assert.equal(after.frozen, finish.elapsedMs);
  assert.ok(after.slides.every(s => !s.highlight && !s.animate));
  const during = replayTo(start.seq);
  assert.equal(during.editing, true);
  assert.ok(during.slides.every(s => !s.highlight && !s.animate));
  const live = reduce(during, { ...done, t: finish.elapsedMs }, 11);
  assert.equal(live.editedCount, 2);
  assert.equal(live.slides[0].highlight, true);
  assert.equal(live.replay, true, 'the build must never celebrate again');
  const reconnected = reduce(reduce(during, { type: 'reconnecting' }, 12), join(done.seq), 3010);
  const caughtUp = reduce(reconnected, done, 3011);
  assert.equal(caughtUp.editedCount, 2);
  assert.equal(caughtUp.slides[0].highlight, false);
  assert.equal(caughtUp.frozen, finish.elapsedMs);
});

test('A20 | an empty result at the 40 second limit leaves no revision or error', () => {
  const records = fixture('edit', 3);
  const now = records.at(-2).at;
  const active = reduce(through(records.slice(0, -1)), { type: 'painted' }, now);
  const done = reduce(active, { ...records.at(-1).event, t: now + 40000, slides: [] }, now + 40000);
  assert.equal(done.editing, false);
  assert.equal(done.editedCount, 0);
  assert.equal(done.slides, active.slides);
  assert.equal(done.result, active.result);
  assert.equal(done.frozen, active.frozen);
  assert.equal(done.error, '');
  assert.equal(done.status, 'finished');
});

test('A20 | shorter history drops a pending edit, equal or longer history keeps it until paint', () => {
  const records = fixture('burst', 3);
  const base = through(records);
  const [start, done] = fixture('edit', 3).slice(-2).map(r => r.event);
  const waiting = reduce(reduce(base, start, 301), done, 302);
  assert.ok(waiting.pendingEdit && waiting.editing && waiting.result);
  const dropped = reduce(waiting, { type: 'reconnecting' }, 303);
  const rejoin = seq => reduce(dropped, { ...records[0].event,
    run: { id: waiting.id, seq, status: 'done', elapsedMs: 300 } }, 800);
  for (const seq of [waiting.seq, waiting.seq + 1, undefined]) {
    const connected = rejoin(seq);
    assert.equal(connected.seq, waiting.seq);
    assert.equal(connected.pendingEdit, waiting.pendingEdit);
    assert.equal(reduce(connected, { type: 'painted' }, 801).editedCount, 2);
  }
  const restored = rejoin(10);
  assert.equal(restored.seq, 10);
  assert.equal(restored.pendingEdit, null);
  assert.equal(restored.editing, false);
  assert.equal(restored.slides, base.slides);
  assert.equal(restored.result, base.result);
  assert.equal(reduce(restored, { type: 'painted' }, 801).editedCount, 0);
});

test('A20 | using a revised result clears the offer and repeated use never brings it back', () => {
  const records = fixture('edit', 3);
  const active = reduce(through(records.slice(0, -1)), { type: 'painted' }, 6000);
  const original = reduce(active, { type: 'result.used' }, 6100);
  const edited = reduce(original, records.at(-1).event, 7900);
  assert.equal(edited.resultUsed, true);
  const acknowledged = reduce(edited, { type: 'result.used' }, 7950);
  assert.equal(acknowledged.resultUsed, false);
  assert.equal(acknowledged.editedCount, 2);
  assert.equal(acknowledged.result, active.result);
  assert.equal(acknowledged.frozen, active.frozen);
  assert.equal(reduce(acknowledged, { type: 'result.used' }, 8000), acknowledged);
});

test('A14 | a live host handoff preserves the current engine, reveal queue, clock and cursor targets', () => {
  const events = fixture('normal');
  events[0].event.engine = 'codex';
  for (const now of [1150, 2220, 4520, 9010]) {
    const active = through(events, now);
    if (now === 2220) assert.ok(active.slides[0].slots.some(s => s.end > now));
    const update = hostChange({
      id: active.id, status: active.result ? 'done' : 'running', elapsedMs: now + 55, seq: active.seq,
    });
    const before = frameAt(active, now);
    const changed = reduce(active, update, now);
    assert.equal(changed.engine, 'host');
    assert.equal(changed.runEngine, 'codex');
    assert.equal(changed.notice, update.notice.message);
    assert.equal(changed.slides, active.slides);
    assert.equal(changed.seq, active.seq);
    assert.equal(changed.start, active.start);
    assert.equal(changed.join, active.join);
    assert.equal(changed.result, active.result);
    assert.deepEqual(frameAt(changed, now), before);
    assert.deepEqual(cursorPlan(changed, before, boxes, [], now, false),
      cursorPlan(active, before, boxes, [], now, false));
    const repeated = reduce(changed, update, now + 10);
    assert.deepEqual(repeated, changed);
    const rest = through(events.filter(r => r.at > now), Infinity, repeated);
    assert.equal(frameAt(rest, 9500).status, '10장 완성');
    const finished = reduce(rest, { type: 'painted' }, 9500);
    const home = reduce(finished, { type: 'new' }, 9600);
    assert.equal(home.status, 'start');
    assert.equal(home.engine, 'host');
    const next = reduce(home, { ...events[1].event, runId: 'chat-run' }, 9700);
    assert.equal(next.runEngine, 'host');
    assert.equal(next.notice, update.notice.message);
  }
});

test('A14 | a late host hello cannot lose an active Codex error or invalidate completed links', () => {
  const events = fixture('normal', 3);
  events[0].event.engine = 'codex';
  const active = through(events, 2120);
  const switched = reduce(active, hostChange(), 2200);
  assert.equal(switched.status, 'building');
  const failure = { type: 'run.error', runId: active.id, code: 'start-failed' };
  assert.match(reduce(switched, failure, 2300).error, /Codex/);
  const message = 'Codex에서 MCP 서버를 끌 수 없습니다. 채팅창에서 다시 요청해 주십시오.';
  const error = reduce(switched, { ...failure, message }, 2300);
  assert.equal(error.error, message);
  assert.equal(reduce(error, { type: 'back' }, 2500).engine, 'host');
  const done = reduce(through(events), { type: 'painted' }, 5900);
  const changed = reduce(done, hostChange(), 9000);
  assert.equal(changed.frozen, done.frozen);
  assert.equal(changed.result, done.result);
  assert.equal(changed.slides, done.slides);
  assert.equal(changed.status, 'finished');
  const disconnected = reduce(done, { type: 'reconnecting' }, 9200);
  assert.equal(reduce(disconnected, hostChange(), 9500).status, 'error');
});
