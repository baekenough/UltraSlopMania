import test from 'node:test';
import assert from 'node:assert/strict';
import { harness, tick, until } from './fake.mjs';
import { entry } from './fixtures.mjs';

const listed = { ...entry, status: 'listed', id: 'F0124' };

function choose(get) {
  get('forms').value = listed.id;
  get('forms').fire('change');
}

function own(name = '가온시 신청서.hwp') {
  const file = new Blob([new Uint8Array([1, 2, 3])]);
  return Object.assign(file, { name });
}

test('A17 | institution choices come from query results and stale responses do not replace them', async t => {
  // Each request waits for its own proof, so both may leave and return in either order.
  for (const order of [['가', '해'], ['해', '가']]) {
    const release = new Map();
    const { get, calls } = await harness(t, {
      respond(path) {
        if (!path.startsWith('/api/institutions?')) return;
        const q = new URLSearchParams(path.split('?')[1]).get('q');
        if (q) return new Promise(resolve => { release.set(q, resolve); });
      },
    });
    assert.equal(get('agencies').children[0].value, '가온시');
    const before = calls.length;
    for (const text of ['가', '해']) {
      get('institution').value = text;
      get('institution').fire('input');
    }
    await until(() => release.size === 2);
    for (const q of order) {
      release.get(q)({ ok: true, json: async () => q === '해' ? [{ id: 'county', name: '해든군', kind: 'local' }] : [] });
      await tick();
    }
    assert.equal(get('agencies').children[0].value, '해든군');
    assert.deepEqual(calls.slice(before).map(call => decodeURIComponent(call.path)).sort(),
      ['/api/institutions?q=가', '/api/institutions?q=해']);
  }
});

test('A17 | listed form analysis is explicit, displays the actual proposal and requires confirmation', async t => {
  const { get, calls } = await harness(t, { forms: [listed] });
  choose(get);
  // The choice also names the institution, and its mark is looked up.
  await tick();
  assert.equal(calls.some(call => call.path.endsWith('/analyse')), false);
  assert.equal(get('create').disabled, true);
  get('analyse').click();
  await tick();
  assert.equal(calls.at(-1).path, '/api/forms/F0124/analyse');
  assert.equal(get('proposal').hidden, false);
  assert.match(get('proposal-body').textContent, /항목자리들어갈 내용.*부서.*첫 표 2행.*부서 이름.*사람이 채울 곳.*서명/);
  assert.equal(get('create').disabled, true);
  get('confirm').click();
  await tick();
  assert.equal(calls.at(-1).path, '/api/forms/F0124/confirm');
  assert.deepEqual(JSON.parse(calls.at(-1).init.body), { sha256: 'b'.repeat(64) });
  assert.equal(get('create').disabled, false);
  get('request').value = '점검 신청';
  get('compose').requestSubmit();
  await tick();
  assert.equal(JSON.parse(calls.at(-1).init.body).form, listed.id);
});

test('A17 | refusal and unclear places never trigger confirmation', async t => {
  for (const unclear of [[], [{ text: '담당', place: '2행', reason: '구분 필요' }]]) {
    const { get, calls } = await harness(t, { forms: [listed], unclear });
    choose(get);
    get('analyse').click();
    await tick();
    if (unclear.length) {
      assert.match(get('proposal-body').textContent, /담당.*2행.*구분 필요/);
      assert.match(get('proposal-status').textContent, /채팅창/);
      assert.equal(get('confirm').disabled, true);
      get('confirm').click();
    }
    get('refuse').click();
    assert.equal(get('proposal').hidden, true);
    assert.equal(get('forms').value, '');
    assert.equal(calls.some(call => call.path.endsWith('/confirm')), false);
  }
});

test('A17 | own HWP drop and HWPX picker post only raw file with encoded basename, confirmation uses returned ID', async t => {
  const { get, calls } = await harness(t);
  for (const file of [own(), own('해든군.hwpx')]) {
    if (file.name.endsWith('.hwp')) {
      get('drop').fire('dragover');
      assert.match(get('file-hint').textContent, /놓으십시오/);
      get('drop').fire('drop', { dataTransfer: { files: [file] } });
    } else {
      get('file').files = [file];
      get('file').fire('change');
    }
    await tick();
    const call = calls.at(-1);
    assert.equal(call.path, '/api/forms/own');
    assert.equal(call.init.method, 'POST');
    assert.equal(call.init.body, file);
    assert.equal(call.init.headers['Content-Type'], 'application/octet-stream');
    assert.equal(call.init.headers['X-UADM-Name'], encodeURIComponent(file.name));
    assert.ok(call.authenticated);
    assert.equal(get('create').disabled, true);
    get('confirm').click();
    await tick();
    assert.equal(calls.at(-1).path, '/api/forms/own-123456abcdef/confirm');
    get('request').value = '신청서 작성';
    get('compose').requestSubmit();
    await tick();
    assert.equal(JSON.parse(calls.at(-1).init.body).form, 'own-123456abcdef');
    get('remove').click();
  }
});

test('A17 | size, extension, path and stale proposal guard', async t => {
  let release;
  const { get, calls } = await harness(t, {
    respond(path) {
      if (path === '/api/forms/own') return new Promise(resolve => { release = resolve; });
    },
  });
  const input = get('file');
  for (const file of [own('신청서.pdf'), own('../신청서.hwpx'), { name: '양식.hwp', size: 20 * 1024 * 1024 + 1 }]) {
    input.files = [file];
    input.fire('change');
    await tick();
    get('remove').click();
  }
  assert.equal(calls.some(call => call.path === '/api/forms/own'), false);
  input.files = [own()];
  input.fire('change');
  await tick();
  get('refuse').click();
  release({ ok: true, json: async () => ({ fields: [], unclear: [], human: [] }) });
  await tick();
  assert.equal(get('proposal').hidden, true);
  assert.equal(get('proposal-body').children.length, 0);
});
