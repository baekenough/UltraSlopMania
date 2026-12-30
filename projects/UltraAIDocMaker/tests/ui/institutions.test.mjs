import test from 'node:test';
import assert from 'node:assert/strict';
import { harness, tick } from './fake.mjs';
import { entry } from './fixtures.mjs';

const listed = { ...entry, status: 'listed' };

function select(get, item = entry) {
  get('forms').value = item.id;
  get('forms').fire('change');
}

function agency(get, name) {
  get('institution').value = name;
  get('institution').fire('input');
}

function consent(get) {
  get('allow-other').checked = true;
  get('allow-other').fire('change');
}

function requests(calls) {
  return calls.filter(call => call.path === '/api/docs').map(call => JSON.parse(call.init.body));
}

test('A17 | an empty or entirely manual proposal cannot be confirmed, including by a synthetic click', async t => {
  for (const manual of [false, true]) {
    const { get, calls } = await harness(t, {
      forms: [listed],
      respond(path, response) {
        if (path.endsWith('/analyse')) response.json = async () => ({
          id: listed.id, sha256: 'a'.repeat(64), unclear: [],
          fields: manual ? [{ key: 'signature', label: '서명', goesIn: '사람이 채울 곳' }] : [],
          human: manual ? ['서명'] : [],
        });
      },
    });
    get('request').value = '시설 점검 요청';
    select(get);
    get('analyse').click();
    await tick();
    assert.match(get('proposal-status').textContent, /찾지 못했습니다.*다른 서식.*서식 없이.*채팅창.*위치/);
    assert.ok(get('confirm').hidden && get('confirm').disabled);
    assert.match(get('guidance').textContent, /채울 수 있는 항목이 없는/);
    assert.equal(get('create').disabled, true);
    get('confirm').disabled = false;
    get('confirm').fire('click');
    get('compose').requestSubmit();
    assert.equal(calls.some(call => call.path.endsWith('/confirm')), false);
    assert.equal(requests(calls).length, 0);
    if (manual) {
      get('refuse').click();
      assert.equal(get('forms').value, '');
      assert.equal(get('proposal').hidden, true);
    } else {
      get('free-document').click();
      assert.equal(get('create').disabled, false);
      get('compose').requestSubmit();
      await tick();
      assert.deepEqual(requests(calls), [{ request: '시설 점검 요청', institution: '가온시' }]);
    }
  }
});

test('A17 | a selected form and the writer institution stay independent, consent belongs to this pair only', async t => {
  const second = { ...entry, id: 'F0125', name: '시설 점검 결과서' };
  const { get, calls } = await harness(t, { forms: [entry, second] });
  get('request').value = '점검 요청';
  agency(get, '해든군');
  select(get);
  await tick();
  assert.equal(get('institution').value, '해든군');
  assert.equal(get('other-institution').hidden, false);
  assert.match(get('institution-pair').textContent, /해든군.*가온시.*시설 점검 신청서/);
  get('compose').requestSubmit();
  assert.deepEqual(requests(calls), []);
  consent(get);
  assert.equal(get('create').disabled, false);
  select(get, second);
  assert.equal(get('allow-other').checked, false);
  assert.equal(get('create').disabled, true);
  consent(get);
  agency(get, '가온시');
  assert.equal(get('forms').value, second.id);
  assert.equal(get('other-institution').hidden, true);
  agency(get, '해든군');
  assert.equal(get('allow-other').checked, false);
  consent(get);
  get('compose').requestSubmit();
  await tick();
  assert.deepEqual(requests(calls), [{
    request: '점검 요청', type: 'form', form: second.id, institution: '해든군', allowOtherInstitution: true,
  }]);
});

test('A17 | searching all institutions and editing the writer preserve a confirmed listed form', async t => {
  const { get, calls } = await harness(t, { forms: [listed] });
  agency(get, '해든군');
  get('all-institutions').checked = true;
  get('search').click();
  await tick();
  assert.ok(calls.some(call => call.path === '/api/forms?q=&institution='));
  select(get);
  get('analyse').click();
  await tick();
  get('confirm').click();
  await tick();
  assert.equal(get('create').disabled, true);
  agency(get, '가온시');
  assert.equal(get('forms').value, entry.id);
  assert.equal(get('proposal').hidden, false);
  assert.equal(get('create').disabled, false);
  get('request').value = '신청';
  get('compose').requestSubmit();
  await tick();
  assert.deepEqual(requests(calls), [{ request: '신청', type: 'form', form: entry.id, institution: '가온시' }]);
});

test('A17 | shared forms obey known institution kinds, without inferring kinds from a name', async t => {
  for (const sharedKinds of [undefined, ['local'], ['central']]) {
    const item = { ...entry, kind: 'shared', institution: '해든군', sharedKinds };
    const { get, calls } = await harness(t, { forms: [item] });
    agency(get, '가온시');
    select(get, item);
    await tick();
    const restricted = sharedKinds?.[0] === 'central';
    assert.equal(get('other-institution').hidden, !restricted);
    get('request').value = '신청';
    get('compose').requestSubmit();
    await tick();
    assert.equal(requests(calls).length, restricted ? 0 : 1);
    assert.ok(!requests(calls)[0]?.allowOtherInstitution);
  }
});

test('A17 | map-mismatch from the server asks once, names both institutions and never auto-retries', async t => {
  const item = { ...entry, kind: 'shared', sharedKinds: ['central'] };
  let attempts = 0;
  const { get, calls, document } = await harness(t, {
    forms: [item],
    respond(path) {
      if (path === '/api/docs' && ++attempts === 1) {
        return { ok: false, status: 409, json: async () => ({ error: { code: 'map-mismatch' } }) };
      }
    },
  });
  agency(get, '해든군');
  select(get, item);
  get('request').value = '신청';
  get('compose').requestSubmit();
  await tick();
  assert.equal(requests(calls).length, 1);
  assert.equal(requests(calls)[0].allowOtherInstitution, undefined);
  assert.equal(document.activeElement, get('allow-other'));
  assert.equal(get('other-institution').hidden, false);
  assert.match(get('institution-pair').textContent, /해든군.*가온시/);
  assert.doesNotMatch(get('error').textContent, /연결/);
  assert.equal(get('create').disabled, true);
  consent(get);
  get('compose').requestSubmit();
  await tick();
  assert.equal(requests(calls)[1].allowOtherInstitution, true);
});
