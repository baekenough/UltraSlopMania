import test from 'node:test';
import assert from 'node:assert/strict';
import { createApi, connect } from '../../skills/ultra-ai-doc-maker/ui/api.mjs';
import { harness, testPeer, tick, until } from './fake.mjs';
import { draft, entry } from './fixtures.mjs';

function eventBody() {
  const events = [
    'event: hello\ndata: {"engine":"host","ready":true,"doc":null}\n\n',
    'id: d1:1\nevent: doc.start\ndata: {"id":"d1","type":"letter"}\n\n',
  ];
  return new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(events.join('')));
      controller.close();
    },
  });
}

test('SEC-02 | an unproved reconnect never receives credentials, replay position or document input', async t => {
  const peer = testPeer();
  const timer = [];
  let lost = false;
  let locked = false;
  let sentSession = false;
  let sentPosition = false;
  let sentInput = false;
  let acceptedHello = false;
  const api = createApi(async (path, init) => {
    if (path === '/api/session') return peer.login();
    if (!lost && path === '/api/proof') return peer.proof(init);
    if (lost) {
      sentSession ||= Boolean(init.headers['X-UADM-Session']);
      sentPosition ||= Boolean(init.headers['Last-Event-ID']);
      sentInput ||= path.startsWith('/api/docs') || path.includes('?q=') || Boolean(init.body);
    }
    const reply = { ok: true, body: eventBody(), json: async () => ({}) };
    return lost ? reply : peer.signed(path, init, reply);
  });
  await api.login('x'.repeat(8));
  const stop = connect(api, event => {
    if (lost && event.kind === 'hello') acceptedHello = true;
    if (event.kind === 'reconnecting') lost = true;
  }, () => { locked = true; }, {
    setTimeout(run) { timer.push(run); },
    clearTimeout() {},
  });
  t.after(stop);
  await until(() => timer.length);
  assert.equal(lost, true);
  await timer.shift()();
  await api.submit({ request: '가온시 점검 요청' }).catch(() => {});
  assert.deepEqual({ sentSession, sentPosition, sentInput, acceptedHello, locked }, {
    sentSession: false, sentPosition: false, sentInput: false, acceptedHello: false, locked: true,
  });
  assert.equal(timer.length, 0);
});

test('SEC-06 | external labels, manual fields and uncertain places are bounded, direction-safe plain text', async t => {
  const listed = { ...entry, status: 'listed' };
  const long = '가'.repeat(410);
  const { get } = await harness(t, {
    forms: [listed],
    respond(path, response) {
      if (path.endsWith('/analyse') || path.endsWith('/own')) {
        response.json = async () => ({
          id: listed.id,
          fields: [{ key: 'place', label: '<b>신청</b>\u202e', place: '위치\u2066', goesIn: '부서\u2069' }],
          human: ['<img>서명\u202e' + long],
          unclear: [{ text: '<i>확인</i>\u202e' + long, reason: '방향\u2067' + long, at: '자리\u2068' }],
        });
      }
    },
  });
  for (const own of [false, true]) {
    if (own) {
      get('file').files = [Object.assign(new Blob(['0']), { name: '가온시.hwpx' })];
      get('file').fire('change');
    } else {
      get('forms').value = listed.id;
      get('forms').fire('change');
      get('analyse').click();
    }
    await tick();
    const body = get('proposal-body');
    assert.ok(body.textContent.includes('<b>신청</b>') && body.textContent.includes('<img>서명'));
    assert.ok(body.textContent.includes('<i>확인</i>') && body.textContent.includes('방향'));
    const nodes = element => [element, ...element.children.flatMap(nodes)];
    const all = nodes(body);
    assert.ok(!all.some(el => ['b', 'i', 'img', 'script'].includes(el.tag)));
    const labels = all.map(el => el.getAttribute('aria-label') || '').join('');
    assert.ok(!/[\u202a-\u202e\u2066-\u2069]/u.test(body.textContent + labels));
    assert.ok(!(body.textContent + labels).includes('가'.repeat(301)));
    assert.ok(get('confirm').disabled);
    get('refuse').click();
  }
});

const file = Object.assign(new Blob(['0']), { name: '가온시.hwpx' });
const actions = [
  api => api.events('d1:1'),
  api => api.events('d1:2'),
  api => api.submit({ request: '시설 점검' }),
  api => api.answer('d1', { t: 'answer', id: 'dept', value: '안전과' }),
  api => api.forms('신청', '가온시'),
  api => api.institutions('가온시'),
  api => api.own(file),
  api => api.analyse('F0123'),
  api => api.original('F0123'),
  api => api.confirm('F0123', 'a'.repeat(64)),
  api => api.preview('d1'),
  api => api.model('d1'),
  api => api.content('d1'),
  api => api.download('d1', 'hwpx', 1, false),
  api => api.skip('d1'),
  api => api.cancel('d1'),
  api => api.wasm(),
];

function blankResponse() {
  return {
    ok: true, status: 200, json: async () => ({}), text: async () => '',
    headers: { get: name => name === 'X-UADM-Rev' ? '1' : null },
    arrayBuffer: async () => new ArrayBuffer(0), blob: async () => new Blob(),
  };
}

function onlyProof(init) {
  const names = Object.keys(init.headers).sort().join(',');
  return names === 'X-UADM-Challenge,X-UADM-Peer' && !init.body &&
    /^[0-9a-f]{32}$/.test(init.headers['X-UADM-Peer']) &&
    /^[0-9a-f]{64}$/.test(init.headers['X-UADM-Challenge']) &&
    init.method === 'GET' && init.credentials === 'omit' && init.cache === 'no-store' &&
    init.mode === 'same-origin' && init.redirect === 'error' && init.referrer === '/';
}

test('SEC-02 | a fresh bodyless proof precedes every operation, including concurrent requests', async () => {
  const peer = testPeer();
  const nonces = new Set();
  const order = [];
  let valid = true;
  const api = createApi(async (path, init) => {
    if (path === '/api/session') return peer.login();
    if (path === '/api/proof') {
      valid &&= onlyProof(init);
      nonces.add(init.headers['X-UADM-Challenge']);
      order.push('proof');
      return peer.proof(init);
    }
    const challenge = init.headers['X-UADM-Challenge'];
    valid &&= peer.authorized(init) && !init.headers['X-UADM-Peer'] && /^[0-9a-f]{64}$/.test(challenge);
    nonces.add(challenge);
    order.push('request');
    return peer.signed(path, init, blankResponse());
  });
  await api.login('x'.repeat(8));
  for (const action of actions) {
    await action(api);
    assert.deepEqual(order.splice(0), ['proof', 'request']);
  }
  await Promise.all([api.forms(), api.forms(), api.institutions('')]);
  assert.deepEqual(order, ['proof', 'proof', 'proof', 'request', 'request', 'request']);
  assert.ok(valid);
  assert.equal(nonces.size, 2 * (actions.length + 3));
  api.reset();
});

test('SEC-02 | no route can send its request after a missing proof, even with a live session', async () => {
  for (const action of actions) {
    const peer = testPeer();
    let proofs = 0;
    let sent = false;
    const api = createApi(async (path, init) => {
      if (path === '/api/session') return peer.login();
      if (path === '/api/proof' && onlyProof(init)) proofs++;
      else sent = true;
      return blankResponse();
    });
    await api.login('x'.repeat(8));
    await assert.rejects(action(api), { status: 403, code: 'bad-proof' });
    await assert.rejects(api.forms(), { status: 403, code: 'bad-code' });
    assert.equal(proofs, 1);
    assert.equal(sent, false);
  }
});

test('SEC-02 | replay, refusal, malformed proof, another key and invalid JSON all clear the session', async () => {
  for (const fault of ['replay', 'refused', 'malformed', 'foreign', 'json', 'wrong-status']) {
    const peer = testPeer();
    let previous;
    let verified = 0;
    let proofs = 0;
    const api = createApi(async (path, init) => {
      if (path === '/api/session') return peer.login();
      if (path !== '/api/proof') {
        verified++;
        return peer.signed(path, init, blankResponse());
      }
      proofs++;
      if (!previous) {
        previous = peer.proof(init);
        return previous;
      }
      if (fault === 'replay') return previous;
      if (fault === 'refused') return { ok: false, status: 403 };
      if (fault === 'wrong-status') return { ...peer.proof(init), status: 201 };
      if (fault === 'json') return { ...blankResponse(), json: async () => { throw new Error(); } };
      const proof = fault === 'foreign' ? '0'.repeat(64) : '0'.repeat(63);
      return { ...blankResponse(), json: async () => ({ proof }) };
    });
    await api.login('x'.repeat(8));
    await api.events('');
    await assert.rejects(api.events('d1:1'), { code: 'bad-proof' });
    await assert.rejects(api.own(file), { status: 403, code: 'bad-code' });
    assert.equal(verified, 1);
    assert.equal(proofs, 2);
  }
});

test('SEC-02 | a legacy or malformed login cannot authorize a single request', async () => {
  for (const field of ['peer', 'peerId']) {
    const peer = testPeer();
    let sent = false;
    const api = createApi(async path => {
      if (path !== '/api/session') sent = true;
      const response = peer.login();
      const data = await response.json();
      delete data[field];
      return { ...response, json: async () => data };
    });
    await assert.rejects(api.login('x'.repeat(8)), { code: 'bad-proof' });
    await assert.rejects(api.forms(), { status: 403 });
    assert.ok(!sent);
  }
});

test('SEC-02 | abort and session rotation invalidate in-flight proofs without locking a new session', async () => {
  for (const reason of ['abort', 'login', 'invalidated']) {
    let peer;
    let release;
    let sent = 0;
    let locks = 0;
    const api = createApi(async (path, init) => {
      if (path === '/api/session') {
        peer = testPeer();
        return peer.login();
      }
      if (path !== '/api/proof') {
        sent++;
        return peer.signed(path, init, blankResponse());
      }
      const reply = peer.proof(init);
      if (release) return reason === 'invalidated' ? blankResponse() : reply;
      return new Promise(resolve => { release = () => resolve(reply); });
    });
    api.onProofFailure(() => { locks++; });
    await api.login('x'.repeat(8));
    const controller = new AbortController();
    const waiting = api.events('d1:4', controller.signal);
    if (reason === 'abort') controller.abort();
    if (reason === 'login') await api.login('y'.repeat(8));
    if (reason === 'invalidated') await assert.rejects(api.forms(), { code: 'bad-proof' });
    release();
    await assert.rejects(waiting, { status: 409 });
    assert.equal(sent, 0);
    if (reason === 'invalidated') {
      assert.equal(locks, 1);
      await assert.rejects(api.forms(), { status: 403 });
    } else {
      assert.equal(locks, 0);
      await api.forms();
      assert.equal(sent, 1);
    }
    api.reset();
  }
});

test('SEC-02 | after a network interruption only a newly proved stream receives the replay position', async t => {
  const peer = testPeer();
  const timer = [];
  const order = [];
  let locks = 0;
  let probes = 0;
  let resumed = false;
  const api = createApi(async (path, init) => {
    if (path === '/api/session') return peer.login();
    if (path === '/api/proof') {
      order.push(onlyProof(init) ? 'proof' : 'unsafe');
      if (++probes === 2) throw new TypeError('offline');
      return peer.proof(init);
    }
    order.push('stream');
    if (init.headers['Last-Event-ID'] === 'd1:1' && peer.authorized(init)) resumed = true;
    return peer.signed(path, init, { ok: true, body: eventBody() });
  });
  await api.login('x'.repeat(8));
  const stop = connect(api, () => {}, () => { locks++; }, {
    setTimeout(run) { timer.push(run); }, clearTimeout() {},
  });
  t.after(stop);
  await until(() => timer.length);
  await timer.shift()();
  assert.equal(locks, 0);
  assert.deepEqual(order, ['proof', 'stream', 'proof']);
  await timer.shift()();
  assert.ok(resumed);
  assert.deepEqual(order, ['proof', 'stream', 'proof', 'proof', 'stream']);
});

test('SEC-02 | failed reconnect locks the page and keeps only typed inputs available to copy', async t => {
  let fail = false;
  let closed;
  const timer = [];
  const { get, document, calls, api, app } = await harness(t, {
    proof() { if (fail) return blankResponse(); },
    subscribe(client, dispatch, lock) {
      return connect(client, dispatch, lock, {
        setTimeout(run) { timer.push(run); }, clearTimeout() {},
      });
    },
    respond(path) {
      if (path !== '/api/events') return;
      const body = new ReadableStream({
        start(controller) {
          closed = () => controller.close();
          const data = 'event: hello\ndata: {"engine":"codex","ready":true,"doc":null}\n\n';
          controller.enqueue(new TextEncoder().encode(data));
        },
      });
      return { ok: true, body };
    },
  });
  await tick();
  assert.equal(get('create').disabled, false);
  get('request').value = '점검 안내문';
  get('institution').value = '가온시';
  get('query').value = '신청서';
  fail = true;
  closed();
  await until(() => timer.length);
  const count = calls.length;
  await timer.shift()();
  await tick();
  assert.equal(timer.length, 0);
  assert.equal(get('login').hidden, false);
  assert.equal(get('workspace').hidden, true);
  assert.equal(get('start').hidden, true);
  assert.equal(get('create').disabled, true);
  assert.equal(get('request').value, '점검 안내문');
  assert.equal(get('recovery').hidden, false);
  assert.match(get('draft-text').textContent, /점검 안내문.*가온시.*신청서/);
  assert.match(get('error').textContent, /프로그램.*종료.*새 링크/);
  assert.ok(document.activeElement === get('code') && !get('code').value);
  await assert.rejects(api.submit({ request: '점검' }), { status: 403 });
  assert.equal(calls.length, count);
  app.dispose();
  assert.equal(get('request').value, '');
  assert.equal(get('draft-text').textContent, '');
});

test('SEC-02 | answering while disconnected cannot send text, and the unsent answer remains copyable', async t => {
  let fail = false;
  const { get, play, calls, streams } = await harness(t, {
    proof() { if (fail) return { status: 403, ok: false }; },
  });
  play(draft);
  await tick();
  const field = get('open').children[1];
  const input = field.children[0].children[0];
  input.value = '금요일까지';
  fail = true;
  field.requestSubmit();
  await tick();
  assert.equal(get('login').hidden, false);
  assert.ok(streams[0].closed);
  assert.match(get('draft-text').textContent, /금요일까지/);
  assert.equal(get('open').children.length, 0);
  assert.equal(calls.some(call => call.path.endsWith('/answer')), false);
});
