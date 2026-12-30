import assert from 'node:assert/strict';
import test from 'node:test';
import { harness, tick, hit } from './fake.mjs';
import { correction, draft, edited, entry, error, form, hello, letter, skip, unchanged } from './fixtures.mjs';

test('A17 | one-time code only without a session, no session value retained', async t => {
  const { get, calls, streams, play } = await harness(t, { locked: true });
  assert.equal(get('login').hidden, false);
  assert.equal(get('start').hidden, true);
  assert.equal(streams.length, 0);
  get('code').value = 'x'.repeat(8);
  get('login').requestSubmit();
  assert.equal(get('code').value, '');
  await tick();
  assert.equal(streams.length, 1);
  assert.equal(calls[0].path, '/api/session');
  play([['hello', hello]]);
  assert.equal(get('login').hidden, true);
  assert.equal(get('start').hidden, false);
});

test('A17 | keyboard and Korean composition send exactly the committed value', async t => {
  const { calls, get } = await harness(t);
  const request = get('request');
  calls.length = 0;
  request.value = '공무';
  request.fire('compositionstart');
  request.fire('keydown', { key: 'Enter', keyCode: 229, isComposing: true });
  get('compose').requestSubmit();
  assert.equal(calls.length, 0);
  request.value = '공문';
  request.fire('compositionend');
  await tick();
  assert.equal(calls.length, 1);
  assert.deepEqual(JSON.parse(calls[0].init.body), { request: '공문' });
  request.fire('keydown', { key: 'Enter', repeat: true });
  request.fire('keydown', { key: 'Enter', ctrlKey: true });
  assert.equal(calls.length, 1);
  request.value = '공문 작성';
  const event = request.fire('keydown', { key: 'Enter' });
  assert.equal(event.defaultPrevented, true);
  await tick();
  assert.equal(calls[1].path, '/api/docs');
  assert.equal(JSON.parse(calls[1].init.body).request, '공문 작성');
});

test('A17 | real catalogue labels, listed gate, search and mapped form submission', async t => {
  const listed = { ...entry, status: 'listed', id: 'F0124' };
  const { calls, get, play } = await harness(t, { forms: [entry, listed] });
  get('request').value = '시설 점검 신청';
  get('query').value = '점검';
  get('institution').value = '가온시';
  get('search').click();
  await tick();
  const path = decodeURIComponent(calls.at(-1).path);
  assert.equal(path, '/api/forms?q=점검&institution=가온시');
  const selector = get('forms');
  selector.value = listed.id;
  selector.fire('change');
  for (const field of ['name', 'basis', 'effective', 'institution']) {
    assert.ok(get('basis').textContent.includes(entry[field]));
  }
  assert.match(get('basis').textContent, /입력 위치를 확인/);
  assert.equal(get('create').disabled, true);
  selector.value = entry.id;
  selector.fire('change');
  get('compose').requestSubmit();
  await tick();
  assert.deepEqual(JSON.parse(calls.at(-1).init.body), {
    type: 'form', request: '시설 점검 신청', form: entry.id, institution: '가온시',
  });
  play(form);
  await tick();
  assert.match(get('meta').textContent, /시설 점검 신청서/);
});

test('A17 | real page images, thumbnails, reading only file content, merged and nested tables', async t => {
  const { get, play, urls, document } = await harness(t);
  play(letter);
  await tick();
  assert.equal(get('workspace').hidden, false);
  assert.equal(document.activeElement, get('doc-title'));
  assert.equal(get('paper').children[0].tag, 'img');
  assert.ok(urls.blobs.has(get('paper').children[0].src));
  assert.equal(get('thumbs').children.length, 2);
  get('thumbs').children[1].click();
  assert.equal(get('page-info').textContent, '2 / 2쪽');
  assert.equal(get('paper').children[0].src, get('thumbs').children[1].children[0].src);
  get('read').click();
  const reading = get('reading');
  assert.equal(get('view').hidden, true);
  assert.equal(reading.hidden, false);
  assert.match(reading.textContent, /가온시.*점검표.*해든군.*000-0000-0000/);
  assert.doesNotMatch(reading.textContent, /모델 문장/);
  assert.equal(reading.children[2].children[0].children[0].children[0].colSpan, 2);
  assert.match(get('metadata').textContent, /R096/);
  assert.match(get('metadata').textContent, /문서요지.*키워드/);
  get('fit').click();
  assert.equal(get('view').hidden, false);
  assert.equal(get('hwpx').textContent, 'HWPX로 받기');
  assert.equal(get('docx').textContent, 'DOCX로 받기');
  assert.equal(get('docx').disabled, false);
  assert.match(get('human').textContent, /사람이 채울 곳.*서명.*결재/);
});

test('A17 | single hit zoom with source, focus return, and manual label lookup', async t => {
  const queries = [];
  const { get, play, document } = await harness(t, { find: value => {
    queries.push(value);
    return [hit];
  } });
  play(letter);
  await tick();
  const button = get('findings').children[0];
  button.click();
  const detail = get('detail-body');
  assert.match(detail.textContent, /주의.*날짜를 확인.*2쪽.*가온시 문서 규칙.*제2조.*2026-01-12/);
  assert.ok(detail.children.some(child => child.className === 'crop'));
  assert.equal(detail.children.at(-1).rel, 'noopener noreferrer');
  assert.equal(document.activeElement, get('close'));
  get('close').click();
  assert.equal(document.activeElement, button);
  get('human').children[1].click();
  assert.ok(queries.includes('서명'));
  assert.match(get('detail-body').textContent, /서명/);
  assert.equal(get('detail-title').textContent, '부분 확대');
});

for (const count of [0, 2]) {
  test('A17 | fallback page and block text for hit count ' + count, async t => {
    const { get, play } = await harness(t, { find: () => Array(count).fill(hit) });
    play(letter);
    await tick();
    get('findings').children[0].click();
    const detail = get('detail-body');
    assert.ok(detail.children.some(child => child.className === 'whole'));
    assert.match(detail.textContent, /모델 문장/);
    assert.equal(get('detail-title').textContent, '위치 확인');
  });
}

test('A17 | both draft labels and questions, DOCX missing, a successful correction', async t => {
  const { get, play } = await harness(t);
  play(draft);
  await tick();
  assert.match(get('open').textContent, /언제까지/);
  assert.match(get('hwpx').textContent, /초안/);
  assert.match(get('docx').textContent, /초안/);
  const partial = structuredClone(draft.at(-1));
  partial[1].urls.docx = null;
  play([partial]);
  assert.equal(get('docx').disabled, true);
  play(correction);
  await tick();
  assert.equal(get('docx').textContent, 'DOCX로 받기');
  assert.equal(get('open').hidden, true);
});

test('A17 | edit, kept reason, deletion, legal and help separation, rejected edits separate from changes', async t => {
  const { get, play } = await harness(t);
  play(edited.slice(0, 5));
  assert.equal(get('activity').textContent, '문장을 다듬고 있습니다');
  play(edited.slice(5));
  await tick();
  assert.match(get('changes').textContent, /고친 문장.*검토를 진행합니다.*검토합니다/);
  assert.doesNotMatch(get('changes').textContent, /fact|b5/);
  assert.equal(get('rejected').open, false);
  assert.match(get('rejected').textContent, /반영하지 않은 수정안 1건.*사실관계/);
  assert.doesNotMatch(get('findings').textContent, /문체|도움말/);
  assert.match(get('help').textContent, /도움말/);
  assert.match(get('style-notes').textContent, /남은 문체 지적.*삭제.*용어/);
  for (const [why, label] of [['name', '이름'], ['quote', '인용'], ['fact', '사실']]) {
    play([['edit.done', { kept: [{ at: 'b2', why }] }]]);
    assert.ok(get('style-notes').textContent.includes(label));
  }
});

test('A17 | skip uses edit/skip, no changes to show, new document with no editing', async t => {
  const { get, calls, play } = await harness(t);
  play(skip.slice(0, 4));
  assert.match(get('cancel').textContent, /건너뛰기/);
  get('cancel').click();
  await tick();
  // Preview requests verify concurrently and may finish after the click.
  const posts = calls.filter(call => call.init?.method === 'POST');
  assert.deepEqual(posts.map(call => call.path), ['/api/docs/d1/edit/skip']);
  play(skip.slice(4));
  await tick();
  assert.equal(get('changes').hidden, true);
  get('again').click();
  assert.equal(get('start').hidden, false);
  play(unchanged.map(([kind, data]) => [kind, kind === 'doc.start' ? { ...data, id: 'd2' } : data]), 'd2', 0);
  await tick();
  assert.equal(get('style-notes').hidden, true);
  assert.equal(get('cancel').hidden, true);
  assert.equal(get('outcome').textContent, '작성 완료');
});

test('A17 | host handoff, stream reconnect, late duplicate, error and retry', async t => {
  const { get, calls, streams, play } = await harness(t, { hello: { ...hello, engine: 'host' } });
  assert.equal(get('create').disabled, true);
  assert.match(get('guidance').textContent, /채팅/);
  play(error.slice(0, 3));
  await tick();
  const before = calls.length;
  streams[0].onerror();
  assert.match(get('connection').textContent, /다시 연결/);
  play([['hello', { ...hello, doc: { id: 'd1', seq: 3 } }], ...error.slice(0, 3)], 'd1', 0);
  assert.equal(calls.length, before);
  assert.equal(get('connection').textContent, '');
  play(error.slice(3));
  assert.match(get('error').textContent, /본문 형식/);
  get('again').click();
  assert.equal(get('request').value, '');
});

test('A17 | cancelled correction restores the complete revision and its downloads', async t => {
  let version = 1;
  const { play, get, urls } = await harness(t, {
    respond(path, response) {
      if (path.startsWith('/api/docs/d1/')) {
        const captured = version;
        response.headers.get = () => String(captured);
        response.arrayBuffer = async () => new Uint8Array([captured]).buffer;
      }
    },
  });
  play(letter);
  await tick();
  const src = () => get('paper').children[0].src;
  const previous = src();
  version = 2;
  play(correction.slice(0, 3));
  await tick();
  assert.notEqual(src(), previous);
  assert.equal(get('hwpx').disabled, true);
  version = 1;
  play([['doc.cancelled', { message: '수정을 취소했습니다.' }]]);
  await tick();
  assert.equal(get('hwpx').disabled, false);
  assert.match(await urls.blobs.get(src()).text(), /1-1/);
  const first = get('thumbs').children[0].children[0].src;
  assert.match(await urls.blobs.get(first).text(), /1-0/);
  assert.equal(urls.blobs.size, 2);
});

test('A17 | late model and content cannot overwrite a newer document with the same rev', async t => {
  const releases = [];
  const { play, get } = await harness(t, {
    respond(path, response) {
      if (/d1\/(model.ndjson|content.json)$/.test(path)) {
        return new Promise(resolve => {
          releases.push(() => resolve({
            ...response,
            text: async () => JSON.stringify({ t: 'meta', summary: '이전 문서' }),
            json: async () => [{ kind: 'p', text: '이전 문서' }],
          }));
        });
      }
    },
  });
  play(letter);
  await tick();
  assert.equal(releases.length, 2);
  const next = structuredClone(letter);
  next[0][1].id = 'd2';
  play(next, 'd2', 0);
  await tick();
  for (const release of releases) release();
  await tick();
  assert.doesNotMatch(get('reading').textContent + get('metadata').textContent, /이전 문서/);
  assert.match(get('reading').textContent, /시설 점검/);
  assert.match(get('metadata').textContent, /해든군 점검 계획/);
});
