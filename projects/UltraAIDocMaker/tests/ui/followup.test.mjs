import test from 'node:test';
import assert from 'node:assert/strict';
import { harness, tick, until } from './fake.mjs';
import { checked, done, draft, letter, rule } from './fixtures.mjs';

function issue(key, message) {
  return { ...rule, rule: 'R043', severity: 'error', where: { field: 'foot.' + key }, message };
}

function finish(rev, questions, findings) {
  const reasons = [
    ...questions.map(item => item.label),
    ...findings.filter(item => item.severity === 'error').map(item => item.message),
  ];
  return [
    ['preview', { rev }],
    ['checks', { ...checked(rev), questions, findings }],
    ['doc.done', { ...done(rev), final: !reasons.length, reasons }],
  ];
}

test('A17 | five contact questions replace only their own draft reasons and rule rows', async t => {
  const { get, play } = await harness(t);
  const contacts = [
    ['zip', '우편번호'], ['address', '주소'], ['fax', '팩스'], ['email', '전자우편'], ['site', '누리집'],
  ];
  const questions = contacts.map(([key, label]) => ({
    id: 'contact.' + key + (key === 'fax' ? '.2' : ''), label, ask: label + ' 정보를 적으십시오.',
  }));
  const duplicate = contacts.map(([key, label]) => issue(key, label + ' 항목이 비었습니다.'));
  const remaining = [
    issue('phone', '전화번호를 확인하십시오.'),
    { ...rule, rule: 'R032', severity: 'error', where: { field: 'head.to' }, message: '수신자를 확인하십시오.' },
    { ...rule, rule: 'unsupported-fact', group: 'help', where: { field: 'foot.fax' }, message: '근거를 대조하십시오.' },
  ];
  play([letter[0], ...finish(1, questions, [...duplicate, ...remaining])]);
  await tick();
  assert.equal(get('open').children.filter(item => item.tag === 'form').length, 5);
  assert.doesNotMatch(get('open').textContent, /항목이 비었습니다/);
  assert.doesNotMatch(get('findings').textContent, /항목이 비었습니다/);
  assert.match(get('open').textContent, /전화번호를 확인하십시오/);
  assert.match(get('findings').textContent, /수신자를 확인하십시오/);
  assert.match(get('help').textContent, /근거를 대조하십시오/);
  assert.equal(get('count').textContent, '3건');
  const omitted = { ...duplicate[2], severity: 'info', message: '팩스가 없다고 확인했습니다.' };
  play(finish(2, [], [omitted, duplicate[0]]));
  assert.match(get('findings').textContent, /팩스가 없다고 확인했습니다/);
  assert.match(get('findings').textContent, /우편번호 항목이 비었습니다/);
  assert.equal(get('count').textContent, '2건');
});

function delayed(path, verified, status) {
  let resume;
  return {
    unsigned: target => !verified && target === path,
    respond(target, response) {
      if (target !== path) return;
      return new Promise(resolve => {
        resume = () => resolve({ ...response, status, headers: new Headers() });
      });
    },
    ready: () => Boolean(resume),
    release: () => resume(),
  };
}

test('A17 | early document events cannot discard a request before its POST response is verified', async t => {
  const delay = delayed('/api/docs', false, 202);
  const { get, play, document, calls } = await harness(t, delay);
  get('request').value = '  안전 시설 점검을 요청합니다.  ';
  get('institution').value = '가온시';
  get('query').value = '시설 확인서';
  get('compose').requestSubmit();
  await until(delay.ready);
  play(letter);
  await tick();
  assert.equal(get('workspace').hidden, false);
  delay.release();
  await until(() => !get('login').hidden);
  assert.equal(get('recovery').hidden, false);
  assert.match(get('draft-text').textContent, /  안전 시설 점검을 요청합니다\.  .*가온시.*시설 확인서/);
  assert.ok(document.activeElement === get('code'));
  assert.equal(calls.filter(call => call.path === '/api/docs').length, 1);
});

test('A17 | a verified POST releases its text after an early doc.start, without overwriting a new request', async t => {
  for (const again of [false, true]) {
    const delay = delayed('/api/docs', true, 202);
    const { get, play } = await harness(t, delay);
    get('request').value = '시설 확인 요청';
    get('compose').requestSubmit();
    await until(delay.ready);
    play(letter);
    await tick();
    assert.equal(get('request').value, '시설 확인 요청');
    if (again) {
      get('again').click();
      get('request').value = '다음 문서';
    }
    delay.release();
    await tick();
    assert.equal(get('request').value, again ? '다음 문서' : '');
    assert.equal(get('recovery').hidden, true);
  }
});

test('A17 | an early corrected revision cannot lose an unverified answer on lock', async t => {
  const delay = delayed('/api/docs/d1/answer', false, 204);
  const { get, play } = await harness(t, delay);
  play(draft);
  await tick();
  const field = get('open').children[1];
  field.children[0].children[0].value = '다음 달 초까지';
  field.requestSubmit();
  await until(delay.ready);
  play(finish(2, [], []));
  await tick();
  assert.equal(get('open').hidden, true);
  delay.release();
  await until(() => !get('login').hidden);
  assert.equal(get('recovery').hidden, false);
  assert.match(get('draft-text').textContent, /다음 달 초까지/);
});

test('A17 | the disclosure question covers only the matching error once its input is visible', async t => {
  const { get, play } = await harness(t);
  const question = { id: 'contact.disclosure.2', label: '공개구분', ask: '공개 여부를 적으십시오.' };
  const error = issue('disclosure', '공개 구분을 확인하십시오.');
  const events = finish(1, [question], [error]);
  play([letter[0], ...events.slice(0, 2)]);
  assert.match(get('findings').textContent, /공개 구분을 확인하십시오/);
  play(events.slice(2));
  await tick();
  assert.match(get('open').textContent, /공개 여부를 적으십시오/);
  assert.doesNotMatch(get('open').textContent + get('findings').textContent, /공개 구분을 확인하십시오/);
  assert.equal(get('count').textContent, '0건');
  play(finish(2, [{ ...question, label: '공개 장소' }], [error]));
  assert.match(get('findings').textContent, /공개 구분을 확인하십시오/);
  assert.equal(get('count').textContent, '1건');
});

function dept(id, recipient) {
  return { id, label: recipient + ' 처리 부서장 직위', ask: '받는 기관의 담당 부서장 직위를 적으십시오.' };
}

function recipientError(text) {
  return {
    ...rule, rule: 'R032', severity: 'error', where: { field: 'head.to' }, text,
    message: '수신자의 담당 부서장 직위를 확인하십시오.',
  };
}

test('A17 | a single receiver needs a position without parentheses, line breaks or absence', async t => {
  const { get, play, calls } = await harness(t, {
    respond(path) {
      if (path.endsWith('/answer')) return { status: 204, ok: true };
    },
  });
  const question = dept('contact.dept', '해든군수');
  play([letter[0], ...finish(1, [question], [recipientError('해든군수')])]);
  await tick();
  const form = get('open').children[1];
  assert.ok(form.textContent.includes(question.label) && form.textContent.includes(question.ask));
  assert.equal(form.children.filter(item => item.tag === 'button').length, 1);
  assert.doesNotMatch(get('open').textContent + get('findings').textContent, /직위를 확인하십시오/);
  const input = form.children[0].children[0];
  for (const value of [' ', '없음', '(안전과장)', '안전\n과장']) {
    input.value = value;
    input.fire('input');
    form.requestSubmit();
    assert.ok(input.problem);
  }
  await tick();
  assert.equal(calls.filter(call => call.path.endsWith('/answer')).length, 0);
  input.value = '안전과장';
  input.fire('input');
  form.requestSubmit();
  await tick();
  assert.deepEqual(JSON.parse(calls.at(-1).init.body), { t: 'answer', id: 'contact.dept', value: '안전과장' });
  play(finish(2, [], []));
  assert.equal(get('open').hidden, true);
});

test('A17 | numbered department questions stay independent and keep their server ids on retry', async t => {
  let sent = 0;
  const { get, play, document, calls } = await harness(t, {
    respond(path) {
      if (!path.endsWith('/answer')) return;
      if (++sent === 1) return { ok: false, status: 400, json: async () => ({ error: { code: 'invalid-answer' } }) };
      return { ok: true, status: 204 };
    },
  });
  const first = dept('contact.dept.2', '수신자 2 해든군수');
  const second = dept('contact.dept.5', '수신자 4 가온시장');
  const fax = { id: 'contact.fax', label: '팩스', ask: '팩스 번호를 입력하십시오.' };
  const issues = [recipientError('해든군수'), recipientError('가온시장'), issue('fax', '팩스 입력이 필요합니다.')];
  play([letter[0], ...finish(1, [first, second, fax], issues)]);
  await tick();
  assert.equal(get('count').textContent, '0건');
  const [one, two, three] = get('open').children.slice(1);
  assert.ok(one.textContent.includes(first.label) && two.textContent.includes(second.label));
  assert.doesNotMatch(one.textContent + two.textContent, /없음/);
  assert.match(three.textContent, /없음/);
  const input = two.children[0].children[0];
  input.value = '안전과장';
  two.requestSubmit();
  await tick();
  assert.ok(document.activeElement === input);
  assert.equal(input.value, '안전과장');
  assert.match(two.children.at(-1).textContent, /직위/);
  two.requestSubmit();
  await tick();
  const answers = calls.filter(call => call.path.endsWith('/answer')).map(call => JSON.parse(call.init.body));
  assert.equal(answers.length, 2);
  for (const answer of answers) assert.deepEqual(answer, { t: 'answer', id: 'contact.dept.5', value: '안전과장' });
  play(finish(2, [first, fax], [issues[0], issues[2]]));
  assert.doesNotMatch(get('open').textContent, /수신자 4/);
  assert.ok(document.activeElement === get('open').children[2].children[0].children[0]);
});
