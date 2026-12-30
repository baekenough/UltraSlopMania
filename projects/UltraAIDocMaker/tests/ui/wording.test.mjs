import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { harness, tick, ui } from './fake.mjs';
import { checked, done, letter, rule } from './fixtures.mjs';
import { pageImage } from '../../skills/ultra-ai-doc-maker/ui/preview.mjs';

test('A17 | wording arrives with edit.done, checks provide final coverage, deleted sentences are separate', async t => {
  const { get, play } = await harness(t);
  const wording = { state: 'checked', reason: null, read: 4, places: 4 };
  play([...letter.slice(0, 3), ['edit.start', { places: 4 }]]);
  assert.equal(get('wording').hidden, true);
  play([['edit.done', {
    wording, kept: [], rejected: [],
    edited: [
      { at: 'b1', rule: 'S05', before: '검토를 진행합니다.', after: '검토합니다.' },
      { at: 'b2', rule: 'S01', before: '뜻깊은 기회입니다.', after: '' },
      { at: 'b3', rule: 'S01', before: '새로운 시작입니다. 내일 만납니다.', after: '내일 만납니다.' },
    ],
  }]]);
  assert.match(get('wording').textContent, /문체를 확인했습니다.*4곳 중 4곳/);
  play([['checks', { ...checked(), wording }], ['doc.done', done()]]);
  await tick();
  assert.match(get('changes').textContent, /고친 문장.*수정 전.*검토를 진행합니다.*수정 후.*검토합니다/);
  assert.doesNotMatch(get('changes').textContent, /뜻깊은 기회|S05/);
  assert.match(get('deletions').textContent, /삭제한 문장.*뜻깊은 기회.*새로운 시작/);
  assert.doesNotMatch(get('deletions').textContent, /검토를 진행|내일 만납니다/);
  play([['preview', { rev: 2 }], ['checks', {
    ...checked(2), wording: { state: 'unchecked', reason: 'off', read: 0, places: 3 },
  }], ['doc.done', done(2)]]);
  assert.match(get('wording').textContent, /꺼져/);
  assert.equal(get('changes').hidden, true);
  assert.equal(get('deletions').hidden, true);
});

test('A17 | each partial or missing wording reason has a plain explanation, without changing final status', async t => {
  const { get, play } = await harness(t);
  play(letter.slice(0, 3));
  for (const [reason, expected] of [
    ['off', /꺼져/], ['skipped', /건너뛰/], ['time', /시간/],
    ['engine', /오류/], ['size', /길어/], ['chat', /채팅창/],
    ['judge', /고친 문장을 다시 확인하지 못해 원문을 유지했습니다\.$/],
    ['confirm', /채팅창에서 고친 문장을 확인하고 있습니다\.$/],
  ]) {
    const partial = ['time', 'size', 'judge'].includes(reason);
    const wording = { state: partial ? 'partly' : 'unchecked', reason, read: partial ? 2 : 0, places: 3 };
    const warning = { ...rule, rule: 'wording-unchecked', group: 'help', message: '문체를 확인하지 못했습니다.' };
    play([['checks', { ...checked(), wording, findings: [warning] }], ['doc.done', done()]]);
    const status = get('wording').textContent;
    assert.match(status, partial ? /일부만 확인.*3곳 중 2곳/ : /확인하지 못했습니다.*3곳 중 0곳/);
    assert.match(status, expected);
    assert.doesNotMatch(get('help').textContent, /문체를 확인/);
    assert.equal(get('outcome').textContent, '작성 완료');
  }
});

test('A17 | a second reading keeps the same activity and skip action until edit.done', async t => {
  const { get, play, calls } = await harness(t);
  play([...letter.slice(0, 3), ['edit.start', { places: 3 }]]);
  await tick();
  assert.equal(get('activity').textContent, '문장을 다듬고 있습니다');
  assert.equal(get('cancel').textContent, '다듬기 건너뛰기');
  assert.ok(!get('cancel').hidden && !get('cancel').disabled);
  get('cancel').click();
  await tick();
  assert.equal(calls.at(-1).path, '/api/docs/d1/edit/skip');
  assert.equal(get('activity').textContent, '문장을 다듬고 있습니다');
  const wording = { state: 'unchecked', reason: 'skipped', read: 0, places: 3 };
  play([['edit.done', { edited: [], kept: [], rejected: [], wording }],
    ['checks', { ...checked(), wording }], ['doc.done', done()]]);
  assert.equal(get('cancel').hidden, true);
  assert.match(get('wording').textContent, /건너뛰었습니다/);
});

test('A17 | edit refusals support both gates and keep a lost message as literal text', async t => {
  const { get, play } = await harness(t);
  const markup = '<b>담당 부서</b>가 빠집니다. <img src="x">';
  const rejected = [
    { at: 'b1', reason: 'binding', message: '요청 변경' },
    { at: 'b2', reason: 'not-judged', message: '미확인' },
    { at: 'b3', reason: 'lost', message: markup },
    { at: 'b4', reason: 'lost', message: '<em>group</em>' },
  ];
  const wording = { state: 'unchecked', reason: 'judge', read: 0, places: 4 };
  play([...letter.slice(0, 3), ['edit.start', { places: 4 }],
    ['edit.done', { edited: [], kept: [], rejected, wording }],
    ['checks', { ...checked(), wording }], ['doc.done', done()]]);
  await tick();
  assert.equal(get('rejected').open, false);
  const reasons = get('rejected-list').children.map(row => row.children.at(-1));
  assert.deepEqual(reasons.map(item => item.textContent), [
    '요청이나 의무가 달라집니다.', '다시 확인하지 못해 원문을 유지했습니다.', markup, '<em>group</em>',
  ]);
  assert.ok(reasons.every(item => item.tag === 'p' && !item.children.length));
  assert.match(get('wording').textContent, /고친 문장을 다시 확인하지 못해 원문을 유지했습니다\.$/);
});

test('A17 | older saved refusals still explain negation, certainty and scope', async t => {
  const { get, play } = await harness(t);
  const rejected = ['negation', 'certainty', 'scope'].map((reason, index) => ({
    at: 'b' + (index + 1), reason, message: '',
  }));
  const wording = { state: 'checked', reason: null, read: 3, places: 3 };
  play([...letter.slice(0, 3), ['edit.start', { places: 3 }],
    ['edit.done', { edited: [], kept: [], rejected, wording }],
    ['checks', { ...checked(), wording }], ['doc.done', done()]]);
  assert.deepEqual(get('rejected-list').children.map(row => row.children.at(-1).textContent), [
    '긍정과 부정의 뜻이 바뀝니다.',
    '계획이나 의무 등 원문의 뜻이 달라집니다.',
    '적용 범위나 조건이 달라집니다.',
  ]);
});

test('A17 | actionable rule text stays in the list, rule codes and secondary references are in details', async t => {
  const { get, play } = await harness(t);
  const message = '왼쪽 여백을 확인하십시오. 다른 기준은 편람 32쪽과 2026. 12. 22. 수정표의 해당 항목을 참고하십시오.';
  play([...letter.slice(0, 3), ['checks', {
    ...checked(), findings: [{ ...rule, rule: 'R069', message }],
    fixes: [{ rule: 'R069', before: '이전 표기', after: '고친 표기' }],
  }], ['doc.done', { ...done(), final: false, reasons: [message] }]]);
  await tick();
  for (const id of ['open', 'findings']) {
    assert.match(get(id).textContent, /왼쪽 여백을 확인/);
    assert.doesNotMatch(get(id).textContent, /R069|편람 32쪽|다른 기준/);
  }
  get('findings').children[0].click();
  assert.match(get('detail-body').textContent, /R069.*왼쪽 여백.*관련 자료.*편람 32쪽/);
  assert.doesNotMatch(get('detail-body').textContent, /다른 기준은/);
  const fix = get('fixes').children[1];
  assert.equal(fix.children.at(-1).tag, 'details');
  assert.match(fix.children.at(-1).textContent, /R069/);
});

test('A17 | form proposals use a field name followed by location and meaningful content', async t => {
  const { get } = await harness(t, {
    respond(path, response) {
      if (path.endsWith('/own')) response.json = async () => ({
        id: 'own-123456abcdef', sha256: 'a'.repeat(64), unclear: [], human: [],
        fields: [{ key: 'dept', label: '담당 부서', place: '1번째 표 5행 15열', goesIn: '글' }],
      });
    },
  });
  get('file').files = [Object.assign(new Blob(['sample']), { name: '해든군 신청서.hwpx' })];
  get('file').fire('change');
  await tick();
  const content = get('proposal-body').textContent;
  assert.match(content, /담당 부서.*첫 번째 표 5행 15열.*요청에 적은 담당 부서/);
  assert.doesNotMatch(content, /15열글/);
});

test('A17 | long titles give the two view controls their full width above and below 960px', async t => {
  const css = readFileSync(new URL('styles.css', ui), 'utf8');
  assert.match(css, /\.tools > div:first-child\s*\{[^}]*min-width: 0;[^}]*overflow-wrap: anywhere;/);
  assert.match(css, /\.tools \.switch\s*\{[^}]*flex: 0 0 auto;[^}]*min-width: max-content;/);
  assert.match(css, /@media \(max-width: 560px\)[\s\S]*\.tools\s*\{\s*flex-wrap: wrap;/);
  const title = '가온시 공공시설 점검 계획에 관한 의견 제출 요청 '.repeat(5).trim();
  const { get, play } = await harness(t);
  play([['doc.start', { ...letter[0][1], title }]]);
  assert.equal(get('doc-title').textContent, title);
  assert.equal(get('read').hidden, false);
  get('read').click();
  assert.equal(get('reading').hidden, false);
});

test('A17 | nested image styles, XML stylesheet references and quoted delimiters never become inline CSS', () => {
  const svg = '<?xml-stylesheet href="local.css"?>' +
    '<svg><svg:style type="text/css">g{fill:red}</svg:style><svg><g data-tag="x > y" style="scale:1.1 1">' +
    '<text style="font-kerning:none" font-style="italic">표시할 문장</text></g></svg></svg>';
  const result = pageImage(svg);
  assert.doesNotMatch(result, /xml-stylesheet|svg:style|\sstyle=/);
  assert.match(result, /data-tag="x > y" transform="scale\(1.1 1\)"/);
  assert.match(result, /kerning="0" font-style="italic">표시할 문장/);
});
