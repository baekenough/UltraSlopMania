import test from 'node:test';
import assert from 'node:assert/strict';
import { composeHwpx } from '../../skills/ultra-ai-doc-maker/lib/hwpx/compose.mjs';
import { openHwpx } from '../../skills/ultra-ai-doc-maker/lib/hwpx/package.mjs';
import { readHwpxContent } from '../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs';
import { checkHwpx } from '../../skills/ultra-ai-doc-maker/lib/hwpx/validate.mjs';
import { readZip } from '../../skills/ultra-ai-doc-maker/lib/adapters/zip.mjs';
import { model, table, paragraphs } from './model.mjs';

async function render(input) {
  const { bytes, warnings } = await composeHwpx(input);
  assert.ok(bytes instanceof Uint8Array);
  assert.ok(warnings.every(s => typeof s === 'string'));
  assert.deepEqual(await checkHwpx(bytes), { ok: true, issues: [] });
  const { content, unread } = await readHwpxContent(bytes);
  assert.deepEqual(unread, []);
  const lines = paragraphs(content).filter(Boolean);
  const entries = readZip(bytes);
  const section = new TextDecoder().decode(entries.get('Contents/section0.xml'));
  const preview = new TextDecoder().decode(entries.get('Preview/PrvText.txt'));
  return { content, lines, section, preview, bytes };
}

for (const type of ['letter', 'internal', 'announcement', 'minutes', 'press', 'report', 'plan']) {
  test(`A4: ${type} has a readable title and two separate body paragraphs`, async () => {
    const input = model(type);
    input.body.unshift({ t: 'para', id: 'start', text: '안내 말씀을 드립니다.' });
    const { lines, section } = await render(input);
    assert.ok(lines.includes(input.title));
    const first = lines.indexOf(input.body[0].text);
    assert.ok(first >= 0);
    assert.equal(lines[first + 1], input.body[1].text + (['letter', 'internal'].includes(type) ? '  끝.' : ''));
    assert.doesNotMatch(section, /초안|__kordoc_skip|fieldBegin|fieldEnd|CLICK_HERE/);
    if (type === 'internal') assert.ok(lines.includes('내부결재'));
    if (type === 'announcement') assert.ok(lines.some(s => s.includes('공고')));
    if (type === 'press') assert.ok(lines.includes(input.institution.name + ' 보도자료'));
  });
}

test('A4: every inline and block delimiter is literal, even in cells and document fields', async () => {
  const input = model();
  const literal = String.raw`# *가* **온** _나_ | <가> & "값" ~~나~~ $$수식$$ \ <br> [표](경로)`;
  input.title = literal;
  input.head.via = literal;
  input.body = [
    { id: 'h1', t: 'heading', level: 1, text: literal },
    { id: 'p', t: 'para', text: literal },
    { ...table(), caption: literal, head: [literal, '값'], rows: [[literal, literal]] },
  ];
  const { lines, section, preview } = await render(input);
  assert.equal(lines.filter(s => s === literal).length, 8);
  assert.ok(preview.includes(literal));
  assert.doesNotMatch(section, /<hp:(equation|pic|fieldBegin)|__kordoc_skip/);
});

test('A4: a question token becomes the visible label throughout the document', async () => {
  const input = model();
  input.questions = [{ id: 'where', label: '장소', ask: '어디입니까?' }];
  input.body[0].text = '도착지 [[q:where]]';
  input.head.to = ['[[q:where]]'];
  const { lines, section, preview } = await render(input);
  assert.ok(lines.includes('도착지 〔확인 필요: 장소〕  끝.'));
  assert.ok(lines.includes('〔확인 필요: 장소〕'));
  assert.doesNotMatch(section + preview, /\[\[q:|어디입니까/);
});

test('SEC-13: an incomplete token stays literal next to a complete question', async () => {
  const input = model();
  input.questions = [{ id: 'where', label: '장소', ask: '어디입니까?' }];
  input.body[0].text = '[[q:가] [[q:where]] ' + '[[q:'.repeat(100);
  const { lines } = await render(input);
  assert.ok(lines.some(line => line.includes('[[q:가] 〔확인 필요: 장소〕 ' + '[[q:'.repeat(100))));
});

test('A4: one end mark follows the final sentence by two spaces', async () => {
  const { lines } = await render(model());
  assert.deepEqual(lines.filter(s => s.includes('끝.')), ['공원을 정비합니다.  끝.']);
});

test('A4: a full last table has its own two-space end line', async () => {
  const input = model();
  input.body.push(table());
  const { content } = await render(input);
  const index = content.findIndex(b => b.kind === 'table' && b.cols === 2);
  assert.equal(content[index - 1].text, '정비 내역');
  assert.equal(content[index + 1].text, '  끝.');
});

test('A4: an unfinished last table marks the next blank cell without an end mark', async () => {
  const input = model();
  input.body.push({ ...table(), rows: [['동쪽', '2'], ['', '']] });
  const { lines } = await render(input);
  assert.ok(lines.includes('이하 빈칸'));
  assert.equal(lines.some(s => s.includes('끝.')), false);
});

test('A4: one attachment has two spaces, no colon and no number', async () => {
  const input = model();
  input.attachments = [{ title: '정비 계획', count: 1, unit: '부' }];
  const { lines } = await render(input);
  assert.deepEqual(lines.filter(s => /붙임|끝\./.test(s)), ['붙임  정비 계획 1부.  끝.']);
});

test('A4: only the last attachment carries the end mark', async () => {
  const input = model();
  input.body.push(table());
  input.attachments = [
    { title: '정비 계획', count: 1, unit: '부' },
    { title: '배치도', count: 2, unit: '장' },
  ];
  const { lines } = await render(input);
  assert.ok(lines.includes('붙임  1. 정비 계획 1부.'));
  assert.deepEqual(lines.filter(s => s.includes('끝.')).map(s => s.trimStart()), ['2. 배치도 2장.  끝.']);
});

test('A4: a total remains in its original row', async () => {
  const input = model('plan');
  input.body.push(table());
  const { content } = await render(input);
  const data = content.find(b => b.kind === 'table' && b.cols === 2);
  assert.deepEqual(paragraphs([data]), ['장소', '개수', '북쪽', '1', '남쪽', '2', '합계', '3']);
});

test('A4: no automatic date appears when the user omits it', async () => {
  for (const type of ['report', 'plan', 'press', 'announcement']) {
    const { lines } = await render(model(type));
    assert.doesNotMatch(lines.join(''), /\d{4}|문서번호|결재일자|공개여부|방침번호/);
  }
});

test('A4: explicit cover date survives, with no document information table or hidden fields', async () => {
  for (const type of ['report', 'plan']) {
    const input = model(type);
    input.info = { date: '2027. 2. 1.', dept: '공원과', contact: '' };
    const { lines, section } = await render(input);
    assert.ok(lines.includes(input.info.date));
    assert.ok(lines.includes(input.institution.name));
    assert.ok(lines.join('').includes(input.info.dept));
    assert.match(section, /pageHiding[^>]*hidePageNum="1"/);
    assert.doesNotMatch(section, /문서번호|결재일자|공개여부|방침번호|__kordoc_skip|CLICK_HERE|fieldBegin|fieldEnd/);
  }
});

test('A4: letter uses head and foot tables, with blank human and absent fields', async () => {
  const input = model();
  input.foot.sender = '';
  const { content, lines } = await render(input);
  assert.equal(content[0].rows, 6);
  assert.equal(content.at(-1).rows, 11);
  assert.deepEqual(lines.map(s => s.trim()), [
    '가온시', '수신', '해든군수', '(경유)', '제목', input.title, '공원을 정비합니다.  끝.',
    '협조자', '시행', '접수', '우', '/', '전화', '팩스', '/', '/',
  ]);
  assert.doesNotMatch(lines.join(''), /기안자|검토자|결재권자|직인|가온시장/);
});

test('A4: multiple recipients move below the sender, commas and foot values survive', async () => {
  const input = model();
  input.head.to.push('가온시의회 의장');
  Object.assign(input.foot, {
    phone: '000-0000-0000', address: '가온시 해오름로 1, 3층', cooperators: ['정가온', '김해든'],
    disclosure: { level: 'partial', reasons: [3, 4] },
  });
  const { lines } = await render(input);
  assert.ok(lines.includes('수신자 참조'));
  assert.deepEqual(lines.slice(lines.indexOf('가온시장'), lines.indexOf('협조자')),
    ['가온시장', '수신자', input.head.to.join(', ')]);
  for (const field of [input.foot.phone, input.foot.address, '정가온, 김해든', '부분공개(3, 4)']) {
    assert.ok(lines.includes(field), field);
  }
});

test('A4: summary and keywords are OPF properties only', async () => {
  const input = model();
  const { bytes, lines } = await render(input);
  const pkg = await openHwpx(bytes);
  const hpf = pkg.xml('Contents/content.hpf');
  const props = new Map(Array.from(hpf.getElementsByTagNameNS('*', 'meta'),
    node => [node.getAttribute('name'), node.textContent]));
  assert.equal(props.get('description'), input.meta.summary);
  assert.equal(props.get('keyword'), input.meta.keywords.join(', '));
  assert.doesNotMatch(lines.join(''), /정비 범위 요약|조경|휴식/);
});

test('A4: standard numbering covers all eight levels and suppresses singletons', async () => {
  const input = model();
  const item = (level, text) => ({ id: text, t: 'item', level, text });
  input.body = [];
  for (let i = 1; i <= 8; i++) input.body.push(item(i, '첫항목' + i));
  for (let i = 8; i >= 1; i--) input.body.push(item(i, '둘째항목' + i));
  input.body.push(item(2, '하위항목'));
  const { lines } = await render(input);
  assert.deepEqual(lines.filter(s => s.includes('첫항목')).map(s => s.split(/\s/)[0]),
    ['1.', '가.', '1)', '가)', '(1)', '(가)', '①', '㉮']);
  assert.ok(lines.includes('하위항목  끝.'));
});

test('A4: report, plan and press keep the prescribed bullet order', async () => {
  for (const type of ['report', 'plan', 'press']) {
    const input = model(type);
    const bullets = type === 'press' ? ['□', '○', '-'] : ['□', '○', '-', 'ㆍ'];
    input.body = bullets.map((_, i) => ({ id: 'i' + i, t: 'item', level: i + 1, text: '내용' + i }));
    const { lines } = await render(input);
    assert.deepEqual(lines.filter(s => s.includes('내용')).map(s => s.split(/\s/)[0]), bullets);
  }
});

test('A4: headings do not demote item levels, and tables do not restart the list', async () => {
  for (const type of ['letter', 'announcement', 'minutes']) {
    const input = model(type);
    input.body = [
      { id: 'h1', t: 'heading', level: 1, text: '일정' },
      { id: 'i1', t: 'item', level: 1, text: '나무' },
      table(),
      { id: 'i2', t: 'item', level: 1, text: '화초' },
      { id: 'n1', t: 'note', text: '일정은 바뀔 수 있습니다.' },
    ];
    const { lines } = await render(input);
    assert.ok(lines.some(s => /^1\.\s나무$/.test(s)));
    assert.ok(lines.some(s => /^2\.\s화초$/.test(s)));
    assert.ok(lines.some(s => /^※\s일정은 바뀔 수 있습니다\./.test(s)));
  }
});

test('A4: the press and announcement fields contain only the supplied facts', async () => {
  const press = model('press');
  press.info = { date: '2027. 2. 1.', dept: '공원과', contact: '김해든' };
  press.foot.phone = '000-0000-0000';
  const { lines } = await render(press);
  for (const value of ['배포: 2027. 2. 1.', '공원과', '김해든', press.foot.phone]) {
    assert.ok(lines.includes(value));
  }
  const announcement = model('announcement');
  announcement.info.date = press.info.date;
  const result = await render(announcement);
  assert.ok(result.lines.includes('가온시 공고 제    호'));
  assert.deepEqual(result.lines.slice(-2), [press.info.date, '가온시장']);
});

test('A4: a report summary remains a property without advice to duplicate it in a box', async () => {
  for (const type of ['report', 'plan']) {
    const { warnings } = await composeHwpx(model(type));
    assert.doesNotMatch(warnings.join(' '), /요약박스/);
  }
});

test('A4: slot-like text, XML escapes, consecutive spaces and a line break survive a single pass', async () => {
  const input = model();
  const value = '문서1값 & &amp;  <가온시>\n  문 서 2 값';
  input.body[0].text = value;
  const { lines, preview } = await render(input);
  assert.ok(lines.includes(value + '  끝.'));
  assert.ok(preview.includes(value));
});

test('A4: R008 applies only to the two named ministry document types, including an unknown kind', async () => {
  for (const type of ['report', 'plan']) {
    const input = model(type);
    input.institution = { name: '행정안전부', id: null, kind: null };
    input.body = [1, 2, 3, 4, 5, 5, 4, 3, 2, 1].map((level, i) =>
      ({ t: 'item', id: 'a' + i, level, text: '항목' + i }));
    const { lines } = await render(input);
    const symbols = lines.filter(s => s.includes('항목')).map(s => s.split(/\s/)[0]);
    assert.deepEqual(symbols, ['Ⅰ.', '1.', '가.', '1)', '가)', '나)', '2)', '나.', '2.', 'Ⅱ.']);
    input.institution.name = '가온시';
    assert.ok((await render(input)).lines.some(line => /^□\s항목0/.test(line)));
  }
});

test('A5: generated OPF properties and section layout are available with the content', async () => {
  const input = model();
  const { bytes } = await composeHwpx(input);
  const { properties, layout } = await readHwpxContent(bytes);
  assert.deepEqual(properties, input.meta);
  assert.equal(layout.pages.length, 1);
  assert.equal(layout.pages[0].width, 210);
  assert.equal(layout.pages[0].height, 297);
  assert.ok(layout.fonts.length > 0);
  assert.equal(layout.fonts.length, new Set(layout.fonts).size);
});
