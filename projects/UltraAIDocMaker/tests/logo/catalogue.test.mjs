import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fetchLogo, findSource, officialAddress, officialHost } from '../../skills/ultra-ai-doc-maker/lib/logo/catalogue.mjs';
import { chunk, jpeg, png } from './draw.mjs';

const page = 'https://www.gaon.example.go.kr/symbol';
const file = 'https://www.gaon.example.go.kr/files/mark.png';
const base = { institution: 'org-000000000001', name: '가온시', page, file, format: 'png',
  terms: { id: 'unknown', text: '이용 조건이 적혀 있지 않습니다.', url: null }, access: 'open', checked: '2026-12-30' };
const row = (changes = {}) => [{ ...base, ...changes }];
const never = () => assert.fail('network used');

function answer(body, { status = 200, type = 'image/png', ...headers } = {}) {
  return new Response(body, { status, headers: { 'content-type': type, ...headers } });
}

test('L11 finding uses no network, whole names only, missing data allowed', () => {
  const original = globalThis.fetch;
  globalThis.fetch = never;
  try {
    assert.equal(findSource('가온시', { source: row() }).fetchable, true);
    assert.equal(findSource('가 온시', { source: row() }).page, page);
    for (const name of ['가온', '가온시보건소', '*', '', undefined]) assert.equal(findSource(name, { source: row() }), null);
    assert.equal(findSource('가온시', { source: new URL('file:///nowhere/logos.json') }), null);
    assert.equal(findSource('가온시', { source: [...row(), ...row()] }), null);
    assert.equal(findSource('이름이 없는 가온기관'), null);
  } finally {
    globalThis.fetch = original;
  }
});

test('L11 without a usable file only the page is named', async () => {
  const cases = [
    [[], 'none'], [row({ page: null, file: null, format: 'none' }), 'none'], [row({ file: null, format: 'zip' }), 'page-only'],
    [row({ terms: { ...base.terms, id: 'permission' } }), 'permission'], [row({ access: 'login' }), 'blocked'],
    [row({ access: 'blocked', file: null }), 'blocked'], [row({ access: 'script' }), 'page-only'], [row({ format: 'svg' }), 'page-only'],
  ];
  for (const [source, reason] of cases) {
    assert.deepEqual(await fetchLogo('가온시', { source, request: never }), { status: 'page', page: source[0]?.page ?? null, reason });
  }
});

test('L11 only official addresses by https', async () => {
  for (const address of [file, 'https://gaon.or.kr/a.png']) assert.equal(officialAddress(address, '가온시'), true);
  for (const address of ['http://www.gaon.go.kr/a.png', 'https://127.0.0.1/a.png', 'https://[::1]/a.png', 'https://localhost/a.png',
    'https://go.kr.example.com/a.png', 'https://www.gaon.go.kr:8443/a.png', 'https://user@www.gaon.go.kr/a.png', 'https://go.kr/a.png',
    'https://printer.local/a.png', 'https://www.gaon.go.kr:443/a.png', 'https://@www.gaon.go.kr/a.png',
    'https://www.gaon.go.kr\\a.png', 'https:\\\\www.gaon.go.kr/a.png', ' https://www.gaon.go.kr/a.png', 'https://www.gaon.go.kr/a.png\n',
    'https://www.gaon.go.kr/\u202ea.png', 'https:///www.gaon.go.kr/a.png', 'javascript:alert(1)', 'file:///a.png', null]) {
    assert.equal(officialAddress(address, '가온시'), false, address);
    assert.equal((await fetchLogo('가온시', { source: row({ file: address }), request: never })).status, 'page');
  }
});

test('L11 a host outside the official endings serves its own institution only', async () => {
  const hosts = {
    'bukgu.gwangju.kr': '전남광주통합특별시 북구', 'www.dhsisul.org': '동해시시설관리공단', 'www.donggu.ulsan.kr': '울산광역시 동구',
    'www.junggu.seoul.kr': '서울특별시 중구', 'www.yuc.co.kr': '용인도시공사', 'www.gbe.kr': '경상북도교육청',
    'www.buk.daegu.kr': '대구광역시 북구', 'www.dong.daegu.kr': '대구광역시 동구', 'www.seogu.gwangju.kr': '전남광주통합특별시 서구',
  };
  const path = new URL('../../skills/ultra-ai-doc-maker/data/institutions.json', import.meta.url);
  const names = JSON.parse(readFileSync(path, 'utf8')).map(entry => entry.name);
  for (const [host, owner] of Object.entries(hosts)) {
    assert.deepEqual(names.filter(name => officialHost(host, name)), [owner], host);
    for (const name of ['가온시', '', undefined]) assert.equal(officialHost(host, name), false);
    const address = 'https://' + host + '/mark.png';
    assert.equal(officialAddress(address, owner), true);
    for (const near of ['x.' + host, host + '.example.com', host.replace(/^[^.]+/, 'other'), host + '.']) {
      assert.equal(officialAddress('https://' + near + '/mark.png', owner), false, near);
    }
    assert.equal(findSource(owner, { source: row({ name: owner, institution: 'x', file: address }) }).fetchable, true);
    const foreign = await fetchLogo('가온시', { source: row({ file: address }), request: never });
    assert.equal(foreign.status, 'page');
  }
});

test('L11 one checked picture, one request, nothing about the user', async () => {
  const calls = [];
  const request = async (address, options) => {
    calls.push([address, options]);
    return answer(png({ extra: [chunk('tEXt', Buffer.from('a\0b'))] }));
  };
  const result = await fetchLogo('가온시', { source: row(), request });
  assert.deepEqual([result.status, result.type, result.width, result.page, result.checked], ['fetched', 'png', 300, page, '2026-12-30']);
  assert.equal(result.terms.id, 'unknown');
  assert.ok(!Buffer.from(result.bytes).includes('tEXt'));
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], file);
  assert.deepEqual(Object.keys(calls[0][1]).sort(), ['credentials', 'redirect', 'signal']);
  assert.deepEqual([calls[0][1].credentials, calls[0][1].redirect], ['omit', 'manual']);
  const photo = await fetchLogo('가온시', { source: row({ format: 'jpeg' }), request: async () => answer(jpeg(), { type: 'application/octet-stream' }) });
  assert.deepEqual([photo.type, photo.width, photo.height], ['png', 200, 120]);
});

test('L11 redirects stay on the host and on https', async () => {
  async function through(...locations) {
    let calls = 0;
    const request = async () => {
      const location = locations[calls++];
      return location ? answer(null, { status: 302, location }) : answer(png());
    };
    const { status, reason } = await fetchLogo('가온시', { source: row(), request });
    return [status, reason, calls];
  }
  assert.deepEqual(await through('/a.png', 'https://www.gaon.example.go.kr/b.png', '/c.png'), ['fetched', undefined, 4]);
  assert.deepEqual(await through('/a', '/b', '/c', '/d'), ['page', 'blocked', 4]);
  for (const location of ['http://www.gaon.example.go.kr/a.png', 'https://other.go.kr/a.png', '//other.go.kr/a.png',
    'https://www.gaon.example.go.kr:444/a.png', 'https://www.gaon.example.go.kr:443/a.png', 'https://@www.gaon.example.go.kr/a.png',
    'https://a@www.gaon.example.go.kr/a.png', '\\\\other.go.kr\\a.png']) {
    assert.deepEqual(await through(location), ['page', 'blocked', 1], location);
  }
});

test('L11 a false length and the limit of 15 seconds', async t => {
  let sent = 0;
  let cancelled = false;
  const long = () => new ReadableStream({
    pull(controller) {
      sent += 100_000;
      controller.enqueue(new Uint8Array(100_000));
      if (sent >= 2_000_000) controller.close();
    },
    cancel() { cancelled = true; },
  });
  const liar = await fetchLogo('가온시', { source: row(), request: async () => answer(long(), { 'content-length': '10' }) });
  assert.deepEqual([liar.status, liar.reason, cancelled], ['page', 'too-large', true]);
  assert.ok(sent < 1_300_000);

  const clock = new AbortController();
  const limits = [];
  t.mock.method(AbortSignal, 'timeout', ms => {
    limits.push(ms);
    return clock.signal;
  });
  const slow = fetchLogo('가온시', { source: row(), request: (_, { signal }) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason));
  }) });
  clock.abort(new DOMException('time', 'TimeoutError'));
  assert.deepEqual([await slow, limits], [{ status: 'page', page, reason: 'blocked' }, [15_000]]);
});

test('L11 answers that are no picture', async () => {
  const offline = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
  const endless = () => new ReadableStream({ pull(controller) { controller.enqueue(new Uint8Array(100_000)); } });
  const cases = [
    ['type', () => answer('<html>', { type: 'text/html; charset=utf-8' })], ['type', () => new Response(png())],
    ['bad-file', () => answer('<html>')], ['bad-file', () => answer(jpeg())], ['blocked', () => answer('', { status: 403 })],
    ['blocked', () => answer('', { status: 404 })], ['too-large', () => answer(png(), { 'content-length': '1000001' })],
    ['too-large', () => answer(endless())], ['offline', () => { throw offline; }], ['blocked', () => { throw new TypeError('reset'); }],
    ['bad-file', () => answer(null)],
  ];
  for (const [reason, request] of cases) {
    const result = await fetchLogo('가온시', { source: row(), request: async () => request() });
    assert.deepEqual(result, { status: 'page', page, reason: result.reason });
    // An answer without a body may end as an empty file or as an unusable answer.
    if (reason === 'bad-file') assert.ok(['bad-file', 'blocked'].includes(result.reason));
    else assert.equal(result.reason, reason);
  }
});
