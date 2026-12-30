import test from 'node:test';
import assert from 'node:assert/strict';
import { harness, html, tick } from './fake.mjs';
import { checked, done, letter, rule } from './fixtures.mjs';
import { displayText } from '../../skills/ultra-ai-doc-maker/ui/content.mjs';

const topic = { id: 'topic', label: '안건', ask: '어떤 안건입니까?' };

function revision(rev, questions = []) {
  return [
    ['preview', { rev }],
    ['checks', { ...checked(rev), questions }],
    ['doc.done', { ...done(rev), final: !questions.length, reasons: questions.map(q => q.label) }],
  ];
}

function controls(get, index) {
  const form = get('open').children[index + 1];
  const [label, button] = form.children;
  const none = form.children.find(child => child.tag === 'button' && child.textContent === '없음');
  return { form, input: label.children[0], button, none, message: form.children.at(-1) };
}

test('A17 | question ids stay out of the heading, model metadata, reading view, details and edit history', async t => {
  const title = '[[q:topic]] 의견 요청';
  const header = { ...letter[0][1], title };
  const { play, get, document } = await harness(t, {
    respond(path, response) {
      if (path.endsWith('/model.ndjson')) {
        response.text = async () => [
          { t: 'doc', title }, { t: 'meta', summary: title, keywords: ['[[q:topic]]'] },
        ].map(item => JSON.stringify(item)).join('\n');
      }
      if (path.endsWith('/content.json')) {
        response.json = async () => [{ kind: 'p', where: 'body', text: title }];
      }
    },
  });
  play([['doc.start', header]]);
  assert.equal(get('doc-title').textContent, '(확인 필요) 의견 요청');
  play([
    ['preview', { rev: 1 }],
    ['edit.done', { edited: [{ at: 'title', before: title, after: '[[q:topic]] 의견 조회' }] }],
    ['checks', { ...checked(), questions: [topic], findings: [{ ...rule, message: title, text: title }] }],
    ['doc.done', { ...done(), final: false, reasons: ['questions'] }],
  ]);
  await tick();
  assert.equal(get('doc-title').textContent, '(안건 확인 필요) 의견 요청');
  get('read').click();
  get('findings').children[0].click();
  for (const id of ['reading', 'metadata', 'changes', 'detail-body']) {
    assert.match(get(id).textContent, /확인 필요/);
  }
  assert.doesNotMatch(document.body.textContent, /\[\[q:/);
  assert.equal(header.title, title);
  assert.equal(displayText('[[q:contact.fax.2]] · [[q:topic]]', [topic]), '(확인 필요) · (안건 확인 필요)');
  get('close').click();
  play([['doc.start', { ...header, title: '주차장 의견 요청' }], ...revision(2)]);
  await tick();
  assert.equal(get('doc-title').textContent, '주차장 의견 요청');
});

test('A17 | folded refusals name originals and explain reasons without leaking identifiers', async t => {
  const { get, play } = await harness(t, {
    respond(path, response) {
      if (!path.endsWith('/model.ndjson')) return;
      response.text = async () => [
        { t: 'doc', title: '시설 점검' },
        { t: 'doc', institution: '가온시' },
        { t: 'table', id: 'b3', head: ['위치'], rows: [] },
        { t: 'rows', id: 'b3', rows: [['청사 앞']] },
        { t: 'rows', id: 'b3', rows: [['두 곳을 점검합니다.']] },
        { t: 'para', id: 'b4', text: '안전과에서 확인합니다.' },
      ].map(item => JSON.stringify(item)).join('\n');
    },
  });
  const rejected = [
    { at: 'title', reason: 'new-word', message: '원문이나 허용된 대안에 없는 단어를 빼십시오.' },
    { at: 'b3:1:0', reason: 'number' },
    { at: 'b4', reason: 'new-finding', message: 'R069 지적이 생겼습니다. 날짜 형식을 확인하십시오.' },
    { at: 'b6', reason: 'other', message: '기관명이 빠졌습니다.' },
  ];
  play([...letter.slice(0, 3), ['edit.start', { places: 4 }], ['edit.done', { rejected }],
    ['checks', checked()], ['doc.done', done()]]);
  const section = get('rejected');
  assert.equal(section.tag, 'details');
  assert.equal(section.open, false);
  assert.equal(section.hidden, false);
  assert.match(get('rejected-title').textContent, /반영하지 않은 수정안 4건/);
  section.open = true;
  await tick();
  assert.equal(section.open, true);
  const rows = get('rejected-list').children.map(row => row.textContent);
  assert.equal(rows.length, 4);
  assert.match(rows[0], /시설 점검.*원문에 없던 단어/);
  assert.match(rows[1], /두 곳을 점검합니다.*수치/);
  assert.match(rows[2], /안전과에서 확인합니다.*날짜 형식/);
  assert.match(rows[3], /기관명이 빠졌습니다/);
  assert.doesNotMatch(section.textContent, /new-word|b3:|R069|number|b4|b6/);
  assert.equal(get('changes').hidden, true);
  play([['edit.start', { places: 1 }], ['edit.done', { rejected: [] }], ...revision(2)]);
  assert.equal(section.hidden, true);
  assert.equal(section.open, false);
  assert.equal(get('rejected-list').children.length, 0);
});

test('A17 | focus follows a committed answer even when the final event precedes the HTTP response', async t => {
  let finish;
  const { play, get, document, calls } = await harness(t, {
    respond(path) {
      if (path.endsWith('/answer')) return new Promise(resolve => { finish = resolve; });
    },
  });
  const when = { id: 'date', label: '기한', ask: '언제까지입니까?' };
  const who = { id: 'dept', label: '부서', ask: '어느 부서입니까?' };
  play([letter[0], ...revision(1, [topic, when, who])]);
  await tick();
  const field = controls(get, 1);
  field.input.focus();
  field.input.value = '다음 주';
  controls(get, 2).input.value = '안전과';
  field.form.requestSubmit();
  await tick();
  assert.equal(calls.at(-1).path, '/api/docs/d1/answer');
  const next = revision(2, [topic, who]);
  play(next.slice(0, 2));
  assert.ok(document.activeElement === field.input);
  play(next.slice(2));
  finish({ status: 204, ok: true });
  await tick();
  const second = controls(get, 1);
  assert.ok(document.activeElement === second.input);
  assert.equal(second.input.value, '안전과');
  second.form.requestSubmit();
  await tick();
  finish({ status: 204, ok: true });
  await tick();
  play(revision(3, [topic]));
  const remaining = controls(get, 0);
  assert.ok(document.activeElement === remaining.input);
  remaining.input.value = '시설 점검';
  remaining.form.requestSubmit();
  await tick();
  finish({ status: 204, ok: true });
  await tick();
  play(revision(4));
  await tick();
  assert.ok(get('open').hidden);
  assert.match(html, /id="summary" tabindex="-1"/);
  assert.ok(document.activeElement === get('summary'));
  assert.match(get('summary').textContent, /답변을 반영했습니다.*발송 전/);
});

test('A17 | only six contact fields offer explicit absence and use the supplied question id', async t => {
  const { play, get, document, calls } = await harness(t, {
    respond(path) {
      if (path.endsWith('/answer')) return { status: 204, ok: true };
    },
  });
  const contacts = [
    ['zip', '우편번호'], ['address', '주소'], ['phone', '전화'],
    ['fax.2', '팩스'], ['email', '전자우편'], ['site', '누리집'],
  ].map(([key, label]) => ({ id: 'contact.' + key, label, ask: label + ' 항목을 입력하십시오.' }));
  const extra = [
    { id: 'contact.fax', label: '팩스', ask: '팩스를 받을 부서는 어디입니까?' },
    { id: 'other', label: '전화', ask: '전화로 안내합니까?' },
  ];
  const disclosure = { id: 'contact.disclosure', label: '공개구분', ask: '공개구분을 입력하십시오.' };
  play([letter[0], ...revision(1, [...extra, ...contacts, disclosure])]);
  await tick();
  for (const i of [0, 1, 8]) assert.equal(controls(get, i).none, undefined);
  for (const [i, contact] of contacts.entries()) {
    const { none, input } = controls(get, i + 2);
    assert.equal(none.getAttribute('aria-label'), contact.label + ' 없음');
    assert.equal(none.type, 'button');
    assert.equal(input.value, '');
  }
  assert.equal(calls.filter(call => call.path.endsWith('/answer')).length, 0);
  const fax = controls(get, 5);
  fax.none.click();
  assert.ok(fax.button.disabled && fax.none.disabled && controls(get, 6).none.disabled);
  controls(get, 6).none.click();
  await tick();
  const answers = () => calls.filter(call => call.path.endsWith('/answer')).map(call => JSON.parse(call.init.body));
  assert.deepEqual(answers(), [{ t: 'answer', id: 'contact.fax.2', value: '없음' }]);
  play(revision(2, [...extra, ...contacts.filter(q => q.id !== 'contact.fax.2'), disclosure]));
  await tick();
  assert.ok(document.activeElement === controls(get, 5).input);
  const last = controls(get, 7);
  last.input.value = '없음';
  last.form.requestSubmit();
  assert.match(last.input.problem, /공개구분/);
  assert.equal(answers().length, 1);
  last.input.value = '부분공개(6)';
  last.input.fire('input');
  last.form.requestSubmit();
  await tick();
  assert.deepEqual(answers()[1], { t: 'answer', id: disclosure.id, value: '부분공개(6)' });
});

test('A17 | a refused disclosure keeps the input focused with a useful correction message', async t => {
  const { play, get, document } = await harness(t, {
    respond(path) {
      if (path.endsWith('/answer')) {
        return { ok: false, status: 400, json: async () => ({ error: { code: 'invalid-answer' } }) };
      }
    },
  });
  const disclosure = { id: 'contact.disclosure', label: '공개구분', ask: '공개구분을 입력하십시오.' };
  play([letter[0], ...revision(1, [disclosure])]);
  const field = controls(get, 0);
  field.input.value = '부분공개';
  field.button.focus();
  field.form.requestSubmit();
  await tick();
  assert.ok(document.activeElement === field.input);
  assert.equal(field.input.value, '부분공개');
  assert.match(field.message.textContent, /사유 번호/);
  assert.equal(field.button.disabled, false);
});

test('A17 | a failed rebuild restores the active answer and lets the user retry', async t => {
  const { play, get, document } = await harness(t, {
    respond(path) {
      if (path.endsWith('/answer')) return { ok: true, status: 204 };
    },
  });
  play([letter[0], ...revision(1, [topic])]);
  await tick();
  const field = controls(get, 0);
  field.input.value = '주차장';
  field.button.focus();
  field.form.requestSubmit();
  await tick();
  play([['preview', { rev: 2 }], ['checks', checked(2)],
    ['doc.error', { message: '[[q:topic]] 내용을 다시 확인하십시오.' }]]);
  await tick();
  assert.ok(document.activeElement === field.input && field.input.isConnected);
  assert.equal(field.input.value, '주차장');
  assert.equal(field.button.disabled, false);
  assert.equal(field.input.readOnly, false);
  assert.match(field.message.textContent, /확인 필요.*다시 확인/);
  assert.doesNotMatch(document.body.textContent, /\[\[q:/);
  field.form.requestSubmit();
  await tick();
  play(revision(3));
  assert.ok(document.activeElement === get('summary'));
});

test('A17 | a second proposal at an already edited location identifies the original sentence', async t => {
  const { play, get } = await harness(t);
  play([...letter.slice(0, 3), ['edit.done', {
    edited: [{ at: 'b1', before: '검토를 진행합니다.', after: '검토합니다.' }],
    rejected: [{ at: 'b1', reason: 'twice' }],
  }], ['checks', checked()], ['doc.done', done()]]);
  await tick();
  assert.match(get('rejected-list').textContent, /검토를 진행합니다.*두 번/);
  assert.match(get('changes').textContent, /수정 후 · 검토합니다/);
});
