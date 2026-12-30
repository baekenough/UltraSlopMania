import test from 'node:test';
import assert from 'node:assert/strict';
import { harness, tick, until } from './fake.mjs';
import { checked, done, letter, rule } from './fixtures.mjs';

const owner = '가온시';
const id = 'c'.repeat(32);
const terms = { id: 'unknown', text: '이용 조건이 적혀 있지 않습니다.', url: null };
const page = 'https://www.example.go.kr/symbol';
const info = { institution: owner, type: 'png', width: 200, height: 180, registered: '2026-12-30', source: null };
const png = (name = '로고.png', size = 40) => new File([new Uint8Array(size)], name);

/** A small server of one mark. `site` is the answer of /api/logos/fetch. */
async function open(t, { stored = null, damaged = false, site, refuse, preview, expired, ...options } = {}) {
  const store = { logo: stored, damaged };
  const run = await harness(t, {
    ...options,
    respond(path, response) {
      if (!path.startsWith('/api/logos')) return options.respond?.(path, response);
      const route = path.slice('/api/logos'.length).split('?')[0];
      if (route === '/image' || route.startsWith('/candidate/')) {
        response.headers = { get: name => name === 'Content-Type' ? options.type ?? 'image/png' : null };
        return response;
      }
      if (route === '/preview') {
        if (refuse) return { ok: false, status: refuse.status, json: async () => ({ error: refuse }) };
        response.json = async () => ({ status: 'ready', candidate: id, type: 'png', width: 200, height: 180, hint: null, ...preview });
      } else if (path === '/api/logos') {
        if (expired) return { ok: false, status: 404, json: async () => ({ error: { code: 'usage' } }) };
        if (refuse) return { ok: false, status: refuse.status, json: async () => ({ error: refuse }) };
        const replaced = Boolean(store.logo);
        Object.assign(store, { logo: info, damaged: false });
        response.json = async () => ({ ...info, replaced, hint: null });
      } else if (route === '/remove') {
        Object.assign(store, { logo: null, damaged: false });
        response.json = async () => ({ removed: true });
      } else if (route === '/fetch') {
        response.json = async () => site;
      } else {
        response.json = async () => store.damaged ? { logo: null, damaged: true } : { logo: store.logo };
      }
      return response;
    },
  });
  const { get, calls } = run;
  return {
    ...run, store,
    logos: () => calls.filter(call => call.path.startsWith('/api/logos')),
    async agency(name = owner) {
      get('institution').value = name;
      get('institution').fire('input');
      get('institution').fire('change');
      await until(() => get('logo-state').textContent || !name);
      await tick();
    },
    async choose(file = png()) {
      get('logo-file').files = [file];
      get('logo-file').fire('change');
      await until(() => !get('logo-pick').disabled);
    },
    async agree() {
      for (const name of ['logo-right', 'logo-not-seal']) {
        get(name).checked = true;
        get(name).fire('change');
      }
    },
    type(value) {
      get('kind').value = value;
      get('kind').fire('change');
    },
  };
}

const posts = calls => calls.filter(call => call.init.method === 'POST');

test('L7 | a file is registered only after both statements, with an encoded name and the shown institution', async t => {
  const { get, agency, choose, agree, logos, urls, document } = await open(t);
  assert.equal(logos().length, 0);
  await agency();
  assert.equal(get('logo-state').textContent, '등록된 로고 없음');
  assert.equal(get('logo-choose').hidden, false);
  await choose();
  assert.equal(document.activeElement, get('logo-new-title'));
  assert.equal(urls.blobs.get(get('logo-preview').src).type, 'image/png');
  for (const name of ['logo-right', 'logo-not-seal']) assert.ok(!get(name).checked);
  assert.equal(get('logo-register').disabled, true);
  const [upload] = posts(logos());
  assert.equal(upload.path, '/api/logos/preview');
  assert.equal(decodeURIComponent(upload.init.headers['X-UADM-Name']), '로고.png');
  assert.equal(decodeURIComponent(upload.init.headers['X-UADM-Institution']), owner);
  assert.ok(!('X-UADM-Agree' in upload.init.headers));
  assert.ok(logos().some(call => call.path === '/api/logos/candidate/' + id));
  get('logo-right').checked = true;
  get('logo-right').fire('change');
  assert.equal(get('logo-register').disabled, true);
  get('logo-register').fire('click');
  await tick();
  assert.equal(posts(logos()).length, 1);
  await agree();
  get('logo-register').click();
  await until(() => get('logo-state').textContent === '등록됨');
  const [, sent] = posts(logos());
  assert.equal(sent.path, '/api/logos');
  assert.equal(sent.init.headers['X-UADM-Agree'], 'use,not-seal');
  assert.equal(decodeURIComponent(sent.init.headers['X-UADM-Institution']), owner);
  assert.equal(sent.init.headers['X-UADM-Candidate'], id);
  assert.equal(sent.init.body.length, 0);
  assert.match(get('logo-status').textContent, /등록했습니다/);
  assert.equal(document.activeElement, get('logo-replace'));
  assert.equal(get('logo-image').alt, '등록된 가온시 로고');
  assert.equal(urls.blobs.size, 1);
});

test('L7 | wrong files are refused before a request, and the reason of the server is shown', async t => {
  const { get, agency, choose, agree, logos } = await open(t, {
    refuse: { status: 400, code: 'human-only', message: '관인과 서명은 넣을 수 없습니다. 결재 뒤 소속 기관의 문서시스템에서 처리해 주십시오.' },
  });
  await agency();
  for (const [file, text] of [[png('로고.svg'), /PNG나 JPEG/], [png('로고.png', 1_000_001), /1MB/]]) {
    await choose(file);
    assert.match(get('logo-status').textContent, text);
    assert.equal(get('logo-new').hidden, true);
  }
  await choose(png('직인.png', 1_000_000));
  assert.match(get('logo-status').textContent, /관인과 서명은/);
  assert.equal(get('logo-new').hidden, true);
  assert.equal(posts(logos()).length, 1);
});

test('L7 | replacing asks for the consent again and removing asks a question in the page', async t => {
  const { get, agency, choose, agree, logos, document, store, urls } = await open(t, { stored: info });
  await agency();
  assert.equal(get('logo-current').hidden, false);
  assert.match(get('logo-info').textContent, /가온시.*2026-12-30/);
  get('logo-replace').click();
  assert.equal(document.activeElement, get('logo-pick'));
  await choose();
  assert.equal(get('logo-register').disabled, true);
  await agree();
  get('logo-cancel').click();
  assert.equal(get('logo-right').checked, false);
  get('logo-back').click();
  assert.equal(get('logo-current').hidden, false);

  get('logo-remove').click();
  assert.equal(get('logo-ask').hidden, false);
  assert.match(get('logo-question').textContent, /가온시.*지우시겠습니까/);
  assert.equal(document.activeElement, get('logo-keep'));
  get('logo-ask').fire('keydown', { key: 'Escape' });
  assert.equal(get('logo-ask').hidden, true);
  assert.deepEqual(posts(logos()).map(call => call.path), ['/api/logos/preview']);
  get('logo-remove').click();
  get('logo-delete').click();
  await until(() => /지웠습니다/.test(get('logo-status').textContent));
  assert.deepEqual(JSON.parse(posts(logos()).at(-1).init.body), { institution: owner });
  assert.equal(store.logo, null);
  assert.equal(get('logo-state').textContent, '등록된 로고 없음');
  assert.equal(urls.blobs.size, 0);
});

test('L7 | the official address is asked only after a click and shows source, terms, date and warning', async t => {
  const site = { status: 'fetched', candidate: id, type: 'png', width: 200, height: 180, page, terms, checked: '2026-12-30' };
  const { get, agency, agree, logos } = await open(t, { site });
  await agency();
  assert.ok(!logos().some(call => /fetch|source/.test(call.path)));
  get('logo-fetch').click();
  await until(() => !get('logo-new').hidden);
  const text = get('logo-source').textContent;
  for (const part of ['출처: ' + page, '이용 조건: ' + terms.text, '주소 확인일: 2026-12-30',
    '기관이 그 뒤에 로고를 바꾸었을 수 있습니다. 지금 쓰는 로고가 맞는지 확인해 주십시오.',
    '이용 조건을 찾지 못했습니다. 기관의 담당 부서에 확인해 주십시오.']) assert.ok(text.includes(part), part);
  const link = get('logo-source').children.find(child => child.tag === 'a');
  assert.deepEqual([link.href, link.rel, link.referrerPolicy], [page, 'noopener noreferrer', 'no-referrer']);
  await agree();
  get('logo-register').click();
  await until(() => get('logo-state').textContent === '등록됨');
  const sent = posts(logos()).at(-1);
  assert.equal(sent.init.headers['X-UADM-Candidate'], id);
  assert.equal(sent.init.body.length, 0);
});

test('L7 | without a picture the page offers a safe link and the file field', async t => {
  for (const [reason, address] of [['page-only', page], ['none', null], ['offline', page], ['permission', page],
    ['page-only', 'javascript:alert(1)'], ['new-reason', page]]) {
    const { get, agency } = await open(t, { site: { status: 'page', page: address, reason } });
    await agency();
    get('logo-fetch').click();
    await until(() => !/받고 있습니다|^$/.test(get('logo-status').textContent));
    assert.equal(get('logo-page').children.length, address === page ? 1 : 0, reason);
    assert.equal(get('logo-choose').hidden, false);
    assert.equal(get('logo-pick').disabled, false);
    assert.equal(get('logo-new').hidden, true);
  }
});

test('L7 | the box shows for a registered mark unless the type never carries one, and sends logo:false', async t => {
  const { get, agency, type, calls } = await open(t, { stored: info });
  await agency();
  for (const kind of ['report', 'plan', 'announcement', 'minutes', 'press', 'form']) {
    type(kind);
    assert.equal(get('logo-row').hidden, true, kind);
  }
  for (const kind of ['letter', 'internal', '']) {
    type(kind);
    assert.deepEqual([get('logo-row').hidden, get('logo-use').checked], [false, true]);
    assert.match(get('logo-row').textContent, /시행문과 내부결재/);
  }
  get('request').value = '점검 요청';
  get('logo-use').checked = false;
  get('logo-use').fire('change');
  get('compose').requestSubmit();
  await until(() => calls.some(call => call.path === '/api/docs'));
  const body = JSON.parse(calls.find(call => call.path === '/api/docs').init.body);
  assert.deepEqual(body, { request: '점검 요청', institution: owner, logo: false });

  const other = await open(t);
  await other.agency();
  other.type('letter');
  assert.equal(other.get('logo-row').hidden, true);
  other.get('request').value = '점검 요청';
  other.get('compose').requestSubmit();
  await until(() => other.calls.some(call => call.path === '/api/docs'));
  assert.ok(!('logo' in JSON.parse(other.calls.find(call => call.path === '/api/docs').init.body)));
});

test('L7 | another name, a damaged mark and a new session leave nothing of the old picture', async t => {
  const { get, agency, choose, agree, urls, play } = await open(t, { damaged: true });
  await agency();
  assert.equal(get('logo-state').textContent, '다시 등록해야 합니다.');
  assert.match(get('logo-info').textContent, /^등록된 로고를 읽을 수 없습니다. 다시 등록해 주십시오.$/);
  assert.equal(get('logo-image').hidden, true);
  get('logo-replace').click();
  await choose();
  await agree();
  get('institution').value = '가온시의회';
  get('institution').fire('input');
  assert.equal(get('logo-new').hidden, true);
  assert.ok(!get('logo-right').checked && !get('logo-not-seal').checked);
  assert.equal(urls.blobs.size, 0);
  await agency();
  get('logo-replace').click();
  await choose();
  play(letter);
  await tick();
  assert.equal(get('logo-new').hidden, true);
  assert.ok(!get('logo-preview').alt);
});

test('L7 | an answer for the previous institution is dropped, also if it is no picture', async t => {
  let release;
  const { get, agency } = await open(t, {
    stored: info, type: 'text/html',
  });
  await agency();
  assert.equal(get('logo-state').textContent, '확인하지 못했습니다.');
  assert.ok(get('logo-status').textContent);
  assert.equal(get('logo-image').hidden, true);

  const late = await harness(t, {
    respond(path, response) {
      if (!path.startsWith('/api/logos')) return;
      if (path.includes(encodeURIComponent('해든군'))) {
        response.json = async () => ({ logo: null });
        return;
      }
      return new Promise(resolve => { release = () => resolve({ ...response, json: async () => ({ logo: info }) }); });
    },
  });
  for (const name of [owner, '해든군']) {
    late.get('institution').value = name;
    late.get('institution').fire('input');
    late.get('institution').fire('change');
    if (name === owner) await until(() => release);
  }
  await until(() => late.get('logo-state').textContent === '등록된 로고 없음');
  release();
  await tick();
  assert.equal(late.get('logo-state').textContent, '등록된 로고 없음');
  assert.equal(late.get('logo-image').hidden, true);
});

test('A17 | the reason of a failed DOCX stands at its button and not in the list', async t => {
  const fault = '도구 오류로 두 파일의 내용을 일치시키지 못했습니다. HWPX 초안만 제공합니다.';
  const large = 'DOCX로 바꿀 수 있는 표의 크기를 넘었습니다.';
  for (const [reasons, extra, shown] of [
    [['기간', '수신자 확인', fault], {}, fault], [['기간', large], { docxError: { code: 'too-large', message: large } }, large],
    [['not-equal'], {}, '두 파일의 내용이 다릅니다.'], [['기간'], {}, 'HWPX 초안을 확인하십시오.'],
  ]) {
    const { get, play } = await harness(t);
    const result = done();
    play([...letter.slice(0, 4), ['doc.done', { ...result, ...extra, final: false, reasons, urls: { ...result.urls, docx: null } }]]);
    assert.equal(get('missing').textContent, 'DOCX를 만들지 못했습니다. ' + shown);
    assert.ok(!get('open').textContent.includes(shown));
    if (reasons[0] === '기간') assert.ok(get('open').textContent.includes('기간'));
    assert.equal(get('docx').disabled, true);
    play([['doc.done', result]]);
    assert.equal(get('missing').textContent, '');
  }
});

test('A17 | internal field names stay out of notes, units in brackets stay in', async t => {
  const { get, play } = await harness(t);
  const text = '3쪽 업무(field1) 항목을 줄이십시오.';
  const known = '성명(duties) 항목은 줄바꿈을 반영해 배치한 뒤 1줄까지 들어갑니다.';
  const unit = '무게(kg) 항목을 확인하십시오.';
  const note = (message, field) => ({ ...rule, rule: 'form-length', group: 'help', source: null, text: '', where: { field }, message });
  play([...letter.slice(0, 3), ['checks', { ...checked(), findings: [note(text, 'field1'), note(known, 'duties'), note(unit, 'weight')] }],
    ['doc.done', { ...done(), final: false, reasons: [text, known, unit] }]]);
  for (const part of ['help', 'open']) {
    assert.doesNotMatch(get(part).textContent, /field1|duties/);
    assert.match(get(part).textContent, /3쪽 업무 항목을 줄이십시오/);
    assert.match(get(part).textContent, /무게\(kg\) 항목/);
  }
  play([['doc.error', { code: 'model-invalid', message: '서식의 ‘업무’(field2) 항목을 확인하십시오.' }]]);
  assert.equal(get('error').textContent, '서식의 ‘업무’ 항목을 확인하십시오.');
});

test('L7 | the result says in one line whether the mark is in', async t => {
  for (const [logo, text] of [[{ used: true, reason: null }, '넣었습니다'], [{ used: false, reason: 'left-out' }, '넣지 않았습니다'],
    [{ used: false, reason: 'damaged' }, '다시 등록'], [{ used: false, reason: 'not-placed' }, '로고 없이'], [{ used: false, reason: 'denied' }, '다른 사람이'], [{ used: false, reason: 'none' }, ''], [undefined, '']]) {
    const { get, play } = await harness(t);
    play([...letter.slice(0, 4), ['doc.done', { ...done(), logo }]]);
    if (text) assert.ok(get('logo-used').textContent.includes(text));
    else assert.equal(get('logo-used').textContent, '');
    get('again').click();
    assert.equal(get('logo-used').textContent, '');
  }
});

test('L7 | a hint about the picture is shown, an expired picture has to be chosen again', async t => {
  const hint = '투명한 부분을 흰색으로 바꾸었습니다.';
  const { get, agency, choose, agree } = await open(t, { preview: { hint }, expired: true });
  await agency();
  await choose();
  assert.ok(get('logo-source').textContent.includes(hint));
  await agree();
  get('logo-register').click();
  await until(() => /보관 시간이 지났습니다/.test(get('logo-status').textContent));
  assert.equal(get('logo-new').hidden, true);
  assert.equal(get('logo-choose').hidden, false);
});

test('L7 | the sentence of the server about too many fetches is shown as it is', async t => {
  const message = '한 시간에 10번까지 가져올 수 있습니다. 잠시 뒤 다시 시도하십시오.';
  const other = await harness(t, {
    respond(path, response) {
      if (path === '/api/logos/fetch') return { ok: false, status: 409, json: async () => ({ error: { code: 'busy', message } }) };
      if (path.startsWith('/api/logos')) response.json = async () => ({ logo: null });
    },
  });
  other.get('institution').value = owner;
  other.get('institution').fire('change');
  await until(() => other.get('logo-state').textContent);
  await tick();
  other.get('logo-fetch').click();
  await until(() => other.get('logo-status').textContent === message);
});

for (const early of [true, false]) test('A17 | free fonts are off at the start, sent with the request and chosen again at the DOCX, first event ' + (early ? 'early' : 'late'), async t => {
  const { get, play, calls } = await harness(t);
  assert.ok(!get('embed-fonts').checked);
  assert.match(get('embed-note').textContent, /5MB.*편람.*무료 글꼴/);
  get('request').value = '점검 요청';
  get('embed-fonts').checked = true;
  get('compose').requestSubmit();
  if (!early) await tick();
  play(letter);
  await tick();
  assert.deepEqual(JSON.parse(calls.find(call => call.path === '/api/docs').init.body), { request: '점검 요청', embedFonts: true });
  assert.equal(get('docx-fonts').checked, true);
  const downloads = () => calls.map(call => call.path).filter(path => /document\./.test(path));
  get('docx').click();
  await until(() => downloads().length === 1 && !get('docx').disabled);
  get('docx-fonts').checked = false;
  get('docx').click();
  await until(() => downloads().length === 2 && !get('docx').disabled);
  get('hwpx').click();
  await until(() => downloads().length === 3);
  assert.deepEqual(downloads(), ['/api/docs/d1/document.docx?embedFonts=1', '/api/docs/d1/document.docx?embedFonts=0', '/api/docs/d1/document.hwpx']);
  await tick();
  get('again').click();
  play([['doc.start', { ...letter[0][1], id: 'd2' }], ...letter.slice(1)], 'd2');
  await tick();
  assert.equal(get('docx-fonts').checked, false);
  get('docx-fonts').checked = true;
  get('docx').click();
  await until(() => downloads().at(-1) === '/api/docs/d2/document.docx?embedFonts=1');
  await tick();
  get('again').click();
  assert.equal(get('embed-fonts').checked, false);
  assert.equal(get('docx-fonts').checked, false);
});
