import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { hwpxToDocx } from '../../skills/ultra-ai-doc-maker/lib/docx/convert.mjs';
import { composeHwpx } from '../../skills/ultra-ai-doc-maker/lib/hwpx/compose.mjs';
import { guideFonts } from '../../skills/ultra-ai-doc-maker/lib/hwpx/fonts.mjs';
import { checkHwpx } from '../../skills/ultra-ai-doc-maker/lib/hwpx/validate.mjs';
import { docxLooks, elements, hwpxHeader, hwpxLooks, sample, section } from './helpers.mjs';

const rules = JSON.parse(readFileSync(new URL('../../skills/ultra-ai-doc-maker/data/rules.json', import.meta.url), 'utf8'));
const ruleText = id => rules.find(rule => rule.id === id).text;

const cases = [
  { name: 'R079', type: 'report', institution: ['국방부', 'military'],
    says: { R079: ['HY헤드라인M 20~22pt', '청색 HY헤드라인M 17pt', '휴먼명조 15pt', '170%'] },
    title: 'HY헤드라인M 22 plain 000000 170', heading: 'HY헤드라인M 17 plain 0000FF 170',
    body: '휴먼명조 15 plain 000000 170', note: '휴먼명조 15 plain 000000 170' },
  { name: 'R081', type: 'press', institution: ['방위사업청', 'military'],
    says: { R081: ['굵은 함초롬돋움 26pt', '함초롬바탕 14pt', '바탕 14pt', '160%'] },
    title: '함초롬돋움 26 bold 000000 160', heading: '함초롬바탕 14 plain 000000 160',
    body: '바탕 14 plain 000000 160', note: '바탕 14 plain 000000 160' },
  { name: 'R083 R084', type: 'press', institution: ['가온시', 'local'],
    says: { R083: ['180%'], R084: ['굵은 HY헤드라인M 20pt', 'HY헤드라인M 15pt', '휴먼명조 14pt', '돋움 12pt'] },
    title: 'HY헤드라인M 20 bold 000000 180', heading: 'HY헤드라인M 15 plain 000000 180',
    body: '휴먼명조 14 plain 000000 180', note: '돋움 12 plain 000000 180' },
];

function part(looks, text) {
  const found = [...looks].filter(([key]) => key.endsWith(text));
  assert.equal(found.length, 1, text);
  return found[0][1];
}

for (const item of cases) {
  test(item.name + ' fonts, sizes, colour and line spacing in the HWPX and in the DOCX', async () => {
    for (const [id, phrases] of Object.entries(item.says)) {
      for (const phrase of phrases) assert.ok(ruleText(id).includes(phrase), id + ' ' + phrase);
    }
    for (const date of ['2027. 1. 5.', '']) {
      const { bytes, warnings } = await composeHwpx(sample(item.type, ...item.institution, date));
      assert.ok(!warnings.some(text => text.includes('글꼴')));
      assert.equal((await checkHwpx(bytes)).ok, true);
      const looks = await hwpxLooks(bytes);
      assert.equal(part(looks, '제목글 Title'), item.title);
      for (const text of ['소제목 Head', '작은제목']) assert.equal(part(looks, text), item.heading);
      for (const text of ['본문글 Body 12', '항목일', '항목이', '항목삼', '□', '○', '표제목', '끝맺음글', '붙임글 1부.']) {
        assert.equal(part(looks, text), item.body, text);
      }
      assert.equal(part(looks, '참고글'), item.note);
      assert.deepEqual(await docxLooks((await hwpxToDocx(bytes)).bytes), looks);
    }
  });
}

test('tables, masthead, contact and cover lines keep their look, no rule names them', async () => {
  const press = await hwpxLooks((await composeHwpx(sample('press', '가온시', 'local'))).bytes);
  assert.equal(press.get('가온시 보도자료'), '함초롬바탕 20 bold 000000 130');
  assert.equal(press.get('내용칸'), '함초롬바탕 12 plain 000000 130');
  assert.equal(press.get('담당글'), '함초롬바탕 10 plain 000000 130');
  const report = await hwpxLooks((await composeHwpx(sample('report', '국방부', 'military'))).bytes);
  assert.equal(report.get('2027. 1. 5.'), 'HY헤드라인M 22 bold 000000 100');
  assert.equal(report.get('내용칸'), '한컴돋움 12 plain 000000 130');
});

test('a rule applies only to the institutions and document types that it names', () => {
  const applied = (type, name, kind) => guideFonts({ type, institution: { name, kind } })?.rules.join(' ') ?? null;
  assert.equal(applied('report', '국방부', 'military'), 'R079');
  assert.equal(applied('report', '육군', 'military'), 'R079');
  assert.equal(applied('report', '병무청', 'military'), null);
  assert.equal(applied('report', '방위 사업청', 'military'), null);
  assert.equal(applied('report', '행정안전부', 'central'), null);
  assert.equal(applied('report', '국방부', null), null);
  assert.equal(applied('press', '방위 사업청', 'military'), 'R081');
  assert.equal(applied('press', '방위사업청', null), 'R081');
  assert.equal(applied('press', '병무청', 'military'), 'R083 R084');
  assert.equal(applied('press', '해든공사', null), 'R083 R084');
  for (const type of ['letter', 'internal', 'announcement', 'minutes', 'plan', 'form']) {
    for (const name of ['국방부', '방위사업청']) assert.equal(applied(type, name, 'military'), null);
  }
});

test('documents without a rule keep the present look', async () => {
  const looks = await hwpxLooks((await composeHwpx(sample('report', '가온시', 'local'))).bytes);
  assert.equal(looks.get('제목글 Title'), 'HY헤드라인M 27 bold 000000 100');
  assert.equal(looks.get('소제목 Head'), 'HY헤드라인M 20 plain 000000 180');
  assert.equal(looks.get('본문글 Body 12'), '한컴돋움 15 plain 000000 180');
  const letter = await hwpxLooks((await composeHwpx(sample('letter', '국방부', 'military'))).bytes);
  assert.equal(letter.get('본문글 Body 12'), '굴림체 12 plain 000000 160');
});

test('repeated, short and unfinished texts find their own line', async () => {
  const model = sample('report', '국방부', 'military');
  model.title = '[[q:name]] 계획';
  model.questions = [{ id: 'name', label: '사업 이름', ask: '무엇입니까?' }];
  model.body = [
    { id: 'p1', t: 'para', text: '2027. 1. 5.' },
    { id: 'p2', t: 'para', text: '가. 점검' },
    { id: 'p3', t: 'para', text: '비 점검' },
    { id: 'h1', t: 'heading', level: 1, text: '점검' },
    { id: 'n1', t: 'note', text: '점검' },
    { id: 'p4', t: 'para', text: '점검' },
  ];
  model.attachments = [];
  const { bytes, warnings } = await composeHwpx(model);
  assert.ok(!warnings.some(text => text.includes('글꼴')));
  const looks = await hwpxLooks(bytes);
  assert.equal(looks.get('〔확인 필요: 사업 이름〕 계획'), cases[0].title);
  assert.equal(looks.get('비 점검'), cases[0].body);
  // The last line with this text is the paragraph after the heading.
  assert.equal(looks.get('점검'), cases[0].body);
  model.body.pop();
  model.body.pop();
  assert.equal((await hwpxLooks((await composeHwpx(model)).bytes)).get('점검'), cases[0].heading);
});

const long = '해든 지역 부대 노후 급수 시설 정비와 비상 급수 체계 개선 추진 계획 보고';

/** Title style and box height of a composed report. */
async function titleBox(title, date, kind = ['국방부', 'military']) {
  const { bytes, warnings } = await composeHwpx({ ...sample('report', ...kind, date), title });
  const text = elements(await section(bytes), 't').find(node => node.textContent === title);
  const style = elements(await hwpxHeader(bytes), 'charPr')
    .find(node => node.getAttribute('id') === text.parentNode.getAttribute('charPrIDRef'));
  let cell = text;
  while (cell.localName !== 'tc') cell = cell.parentNode;
  return {
    size: Number(style.getAttribute('height')) / 100,
    ratio: elements(style, 'ratio')[0].getAttribute('hangul'),
    spacing: elements(style, 'spacing')[0].getAttribute('hangul'),
    height: Number(elements(cell, 'cellSz').at(-1).getAttribute('height')) / 100,
    warnings: warnings.filter(message => message.includes('제목')),
    looks: [await hwpxLooks(bytes), await docxLooks((await hwpxToDocx(bytes)).bytes)],
  };
}

test('R079 a title that needs two lines has 20 points, normal width and room, and no false warning', async () => {
  for (const date of ['2027. 1. 5.', '']) {
    const short = await titleBox('급수 시설 정비 계획', date);
    assert.deepEqual([short.size, short.ratio, short.spacing], [22, '100', '0']);
    const box = await titleBox(long, date);
    assert.deepEqual([box.size, box.ratio, box.spacing, box.warnings], [20, '100', '0', []]);
    assert.ok(box.height >= 2 * 20 * 1.7 + 10, String(box.height));
    assert.ok(box.height > short.height);
    assert.equal(box.looks[0].get(long), 'HY헤드라인M 20 plain 000000 170');
    assert.deepEqual(box.looks[1], box.looks[0]);
    const three = await titleBox(long + '와 다음 연도 예산 편성 요구안 검토 결과', date);
    assert.deepEqual(three.warnings, ['제목이 세 줄 이상입니다. 제목을 줄이십시오.']);
    assert.ok(three.height > box.height);
  }
});

test('the warning on a long title of other reports names no size', async () => {
  const { warnings } = await titleBox(long + ' 및 예산 요구안 검토', '2027. 1. 5.', ['가온시', 'local']);
  assert.deepEqual(warnings, ['제목이 한 줄에 들어가지 않습니다. 제목을 줄이십시오.']);
});
