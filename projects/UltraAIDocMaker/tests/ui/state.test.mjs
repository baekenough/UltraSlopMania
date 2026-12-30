import test from 'node:test';
import assert from 'node:assert/strict';
import { events, initialState, reduce } from '../../skills/ultra-ai-doc-maker/ui/state.mjs';
import { decode } from '../../skills/ultra-ai-doc-maker/ui/api.mjs';
import { correction, done, draft, edited, error, form, hello, letter, reconnect, skip, unchanged } from './fixtures.mjs';

function play(sequence, state = initialState(), id = 'd1', from = state.seq < 0 ? 0 : state.seq) {
  let seq = from;
  for (const [kind, data] of sequence) {
    if (kind !== 'hello') seq++;
    state = reduce(state, decode(kind, { lastEventId: id + ':' + seq, data: JSON.stringify(data) }));
  }
  return state;
}

test('A17 | complete event vocabulary and doc.start type survive transport', () => {
  const used = new Set([...letter, ...form, ...edited, ...error, ...reconnect].map(([kind]) => kind));
  used.add('doc.cancelled');
  assert.deepEqual(new Set(events), used);
  const state = play(reconnect);
  assert.equal(state.engine, 'codex');
  assert.equal(state.header.type, 'letter');
  assert.equal(state.seq, 5);
  assert.equal(state.status, 'done');
  assert.equal(state.checks.human.length, 2);
  assert.equal(state.blocks.get('b1'), '시설 점검을 요청합니다.');
  assert.equal(play(form).header.form.institution, '가온시');
});

test('A17 | drafts, open questions, edits, skipped editing and no edit request', () => {
  const open = play(draft);
  assert.equal(open.result.final, false);
  assert.equal(open.checks.questions[0].label, '기간');
  const revised = play(edited);
  assert.equal(revised.rev, 2);
  assert.equal(revised.editing, false);
  assert.equal(revised.edits.kept[0].why, 'term');
  assert.deepEqual(revised.edits.rejected, [{ at: 'b5', reason: 'fact' }]);
  assert.deepEqual(play(skip).edits.edited, []);
  assert.equal(play(unchanged).edits, null);
  const aborted = play([['edit.start', { places: 2 }], ['doc.done', done()]], play(letter));
  assert.equal(aborted.editing, false);
});

test('A17 | native reconnect and duplicate, foreign and stale events do not rewind a correction', () => {
  const original = play(letter);
  const linking = reduce(original, { kind: 'reconnecting' });
  assert.equal(linking.connection, 'reconnecting');
  const replay = play(reconnect, linking, 'd1', 0);
  assert.equal(replay.result, original.result);
  assert.equal(replay.connection, 'online');
  const corrected = play(correction, replay);
  assert.equal(corrected.rev, 2);
  assert.equal(corrected.status, 'done');
  assert.equal(play([['preview', { rev: 1 }]], corrected), corrected);
  assert.equal(play([['doc.done', done(3)]], corrected, 'd2'), corrected);
  const next = play([['doc.start', { id: 'd2', title: '새 문서' }]], corrected, 'd2', 0);
  assert.equal(next.rev, -1);
  assert.equal(play(letter, next), next);
});

test('A17 | cancellation and failure preserve the last complete document', () => {
  const first = play(letter);
  const second = play(correction.slice(0, 3), first);
  for (const kind of ['doc.error', 'doc.cancelled']) {
    const recovered = play([[kind, { message: '이전 판을 사용하십시오.' }]], second);
    assert.equal(recovered.result, first.result);
    assert.equal(recovered.checks, first.checks);
    assert.equal(recovered.rev, first.rev);
    assert.equal(recovered.status, 'done');
    assert.match(recovered.error, /이전 판/);
  }
  assert.equal(play(error).status, 'error');
  assert.equal(play([...letter.slice(0, 2), ['doc.cancelled', {}]]).status, 'cancelled');
});

test('A17 | line delete, agent editing after done, new document and lost session', () => {
  const first = play(letter);
  const removed = play([['line', { id: 'b1', change: 'removed' }]], first);
  assert.ok(first.blocks.has('b1'));
  assert.equal(removed.blocks.size, 0);
  const after = play(edited.slice(5), first);
  assert.equal(after.edits.edited.length, 1);
  assert.equal(after.rev, 2);
  const start = reduce(after, { kind: 'new' });
  assert.equal(start.result, null);
  assert.equal(play([['doc.done', done(3)]], start), start);
  assert.equal(play([['hello', hello]], first).status, 'start');
});
