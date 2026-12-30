import test from 'node:test';
import assert from 'node:assert/strict';
import { harness, tick } from './fake.mjs';
import { checked, done, draft, entry, letter } from './fixtures.mjs';

const second = { id: 'person', label: '담당 부서', ask: '담당 부서는 어디입니까?' };
const first = draft[3][1].questions[0];

function controls(get, index = 1) {
  const form = get('open').children[index];
  const [label, button, notice] = form.children;
  return { form, input: label.children[0], label, button, notice };
}

function buttons(node) {
  if (node.tag === 'button') return [node];
  return node.children.flatMap(buttons);
}

test('A17 | a listed form opens the named field from its local original and disposes it on a new selection', async t => {
  const listed = { ...entry, status: 'listed' };
  const { calls, get, urls, closed } = await harness(t, {
    forms: [listed],
    respond(path, response) {
      if (path.endsWith('/original.hwpx')) response.arrayBuffer = async () => new Uint8Array([18]).buffer;
    },
  });
  get('forms').value = listed.id;
  get('forms').fire('change');
  get('analyse').click();
  await tick();
  assert.equal(calls.some(call => call.path.endsWith('/original.hwpx')), false);
  const button = buttons(get('proposal-body'))[0];
  assert.equal(button.textContent, '부서');
  button.click();
  await tick();
  const request = calls.at(-1);
  assert.equal(request.path, '/api/forms/F0123/original.hwpx');
  assert.ok(request.authenticated);
  assert.equal(request.init.credentials, 'omit');
  assert.equal(request.init.body, undefined);
  assert.equal(get('detail-title').textContent, '부분 확대');
  const crop = get('detail-body').children.find(child => child.className === 'crop');
  assert.match(await urls.blobs.get(crop.children[0].src).text(), /18-1/);
  get('close').click();
  button.click();
  await tick();
  assert.equal(calls.filter(call => call.path.endsWith('/original.hwpx')).length, 1);
  get('close').click();
  get('refuse').click();
  assert.equal(urls.blobs.size, 0);
  assert.deepEqual(closed, [18]);
});

test('A17 | unavailable originals show a local-file option, never a remote URL', async t => {
  const { calls, get } = await harness(t, {
    forms: [{ ...entry, status: 'listed' }],
    respond(path) {
      if (path.endsWith('/original.hwpx')) return { ok: false, status: 404, json: async () => ({}) };
    },
  });
  get('forms').value = entry.id;
  get('forms').fire('change');
  get('analyse').click();
  await tick();
  buttons(get('proposal-body'))[0].click();
  await tick();
  assert.match(get('original-status').textContent, /내 서식 사용/);
  assert.equal(calls.every(call => call.path.startsWith('/api/')), true);
  assert.ok(!get('detail').open);
});

test('A17 | Hangul composition commits one answer, a new revision retains other answers and refreshes the model', async t => {
  const { get, play, calls } = await harness(t);
  play([...letter.slice(0, 3), ['checks', { ...checked(), questions: [first, second] }], draft.at(-1)]);
  await tick();
  const one = controls(get);
  const two = controls(get, 2);
  assert.match(one.label.textContent, /기간.*언제까지/);
  assert.match(two.label.textContent, /담당 부서/);
  two.input.value = '안전과';
  one.input.fire('compositionstart');
  one.input.value = '이번 주까';
  one.form.requestSubmit();
  assert.notEqual(calls.at(-1).path, '/api/docs/d1/answer');
  one.input.value = '이번 주까지';
  one.input.fire('compositionend');
  await tick();
  const request = calls.at(-1);
  assert.equal(request.path, '/api/docs/d1/answer');
  assert.equal(request.init.method, 'POST');
  assert.ok(request.authenticated);
  assert.deepEqual(JSON.parse(request.init.body), { t: 'answer', id: 'due', value: '이번 주까지' });
  assert.ok(one.button.disabled && two.button.disabled);
  one.form.requestSubmit();
  assert.equal(calls.filter(call => call.path.endsWith('/answer')).length, 1);
  assert.equal(calls.some(call => /\/(lines|edits|shutdown)(?:$|\?)/.test(call.path)), false);
  play([['line', { id: first.id, field: 'question:due', change: 'removed' }],
    ['preview', { rev: 2 }], ['checks', { ...checked(2), questions: [second] }],
    ['doc.done', { ...done(2), final: false, reasons: [second.label] }]]);
  await tick();
  const remaining = controls(get);
  assert.equal(remaining.input.value, '안전과');
  assert.equal(remaining.button.disabled, false);
  assert.doesNotMatch(get('open').textContent, /언제까지/);
  assert.equal(calls.filter(call => call.path.endsWith('model.ndjson')).length, 2);
  remaining.form.requestSubmit();
  await tick();
  assert.deepEqual(JSON.parse(calls.at(-1).init.body), { t: 'answer', id: 'person', value: '안전과' });
  play([['preview', { rev: 3 }], ['checks', checked(3)], ['doc.done', done(3)]]);
  assert.equal(get('open').hidden, true);
  assert.equal(get('outcome').textContent, '작성 완료');
});

test('A17 | validation, refusal, absent correction service and expired session keep answers out of other documents', async t => {
  for (const status of [200, 409, 404, 403]) {
    const { get, calls, play } = await harness(t, {
      respond(path) {
        if (!path.endsWith('/answer')) return;
        const refused = [{ reason: 'question-not-found' }];
        return { ok: status === 200, status, json: async () => ({ refused, error: { code: 'invalid-answer' } }) };
      },
    });
    play(draft);
    await tick();
    const { input, form, notice, button } = controls(get);
    const count = calls.length;
    for (const value of ['  ', '[[q:due]]']) {
      input.value = value;
      form.requestSubmit();
      assert.ok(input.problem);
    }
    assert.equal(calls.length, count);
    input.value = '내일';
    input.fire('input');
    form.requestSubmit();
    await tick();
    if (status === 403) {
      assert.equal(get('login').hidden, false);
      assert.equal(get('open').children.length, 0);
      continue;
    }
    assert.match(notice.textContent, status === 404 ? /채팅창/ : status === 200 ? /처리한 질문/ : /질문 표시/);
    assert.equal(input.value, '내일');
    assert.equal(button.disabled, false);
    assert.equal(get('hwpx').disabled, false);
    get('again').click();
    assert.equal(get('open').children.length, 0);
    assert.equal(get('request').value, '');
  }
});
