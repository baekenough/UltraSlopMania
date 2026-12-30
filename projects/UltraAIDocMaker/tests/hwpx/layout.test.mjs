import test from 'node:test';
import assert from 'node:assert/strict';
import { composeHwpx } from '../../skills/ultra-ai-doc-maker/lib/hwpx/compose.mjs';
import { openHwpx } from '../../skills/ultra-ai-doc-maker/lib/hwpx/package.mjs';
import { readHwpxContent } from '../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs';
import { model, paragraphs, table } from './model.mjs';

const item = (level, text) => ({ t: 'item', level, text, id: text });
const before = ['1.', '가.', '1)', '가)', '(1)', '(가)', '①', '㉮'];
const after = ['2.', '나.', '2)', '나)', '(2)', '(나)', '②', '㉯'];
const bullets = ['□', '○', '-', 'ㆍ', 'ㆍ', 'ㆍ', 'ㆍ', 'ㆍ'];

test('A4: eight levels across each interruption retain both neighbouring marks', async () => {
  const errors = [];
  const interruptions = [
    { ...table(), caption: '' }, { t: 'para', text: '설명' }, { t: 'note', text: '참고' },
    { t: 'heading', level: 2, text: '다음 일정' },
  ];
  for (const type of ['letter', 'announcement', 'report', 'press']) {
    for (const interruption of interruptions) {
      for (let level = 1; level <= 8; level++) {
        const doc = model(type);
        doc.body = [];
        for (let i = 1; i <= level; i++) doc.body.push(item(i, '앞' + i));
        doc.body.push({ id: 'between', ...interruption }, item(level, '재개'), item(level, '계속'));
        for (let i = level - 1; i >= 1; i--) doc.body.push(item(i, '이후' + i));
        const { bytes } = await composeHwpx(doc);
        const { content } = await readHwpxContent(bytes);
        const lines = paragraphs(content);
        const bullet = type === 'report' || type === 'press';
        for (const [key, symbols] of [['앞' + level, before], ['재개', after]]) {
          const expected = (bullet ? bullets : symbols)[level - 1];
          const actual = lines.find(s => s.includes(key))?.split(' ')[0];
          if (actual !== expected) errors.push({ type, kind: interruption.t, level, key, actual, expected });
        }
      }
    }
  }
  assert.equal(errors.length, 0, JSON.stringify({ count: errors.length, examples: errors.slice(0, 3) }));
});

test('Fix3: R026 uses one ordinary space after each generated item symbol', async () => {
  const standard = ['1.', '가.', '1)', '2)', '나.', '2.'];
  const report = ['□', '○', '-', '-', '○', '□'];
  const ministry = ['Ⅰ.', '1.', '가.', '나.', '2.', 'Ⅱ.'];
  for (const type of ['letter', 'internal', 'announcement', 'minutes', 'report', 'plan', 'press']) {
    const doc = model(type);
    doc.body = [1, 2, 3, 3, 2, 1].map((level, i) => item(level, '항목' + i));
    doc.body.push({ t: 'para', id: 'tail', text: '안내\t자료' });
    const check = async marks => {
      const lines = await printed(doc);
      assert.deepEqual(lines.filter(line => line.includes('항목')),
        marks.map((mark, i) => mark + ' 항목' + i), type);
      assert.ok(lines.some(line => line.includes('안내\t자료')));
    };
    await check(['report', 'plan', 'press'].includes(type) ? report : standard);
    if (type === 'report' || type === 'plan') {
      doc.institution = { name: '행정안전부', id: null, kind: 'central' };
      await check(ministry);
    }
  }
});

function all(node, name) {
  return Array.from(node.getElementsByTagNameNS('*', name));
}

async function xml(doc) {
  const { bytes } = await composeHwpx(doc);
  const pkg = await openHwpx(bytes);
  const section = pkg.xml('Contents/section0.xml');
  const header = pkg.xml('Contents/header.xml');
  const lookup = (tag, id) => all(header, tag).find(n => n.getAttribute('id') === id);
  const data = all(section, 'tbl').find(n => n.textContent.includes('산책로'));
  return { section, header, lookup, cells: data ? all(data, 'tc') : [] };
}

function dataTable() {
  return { ...table(), head: ['곳', '내용', '수'], align: ['center', 'left', 'right'],
    rows: [['역', '산책로 보수 공사, 야간 조명 설치와 구간별 정기 안전 검사', '2']] };
}

test('A4: long table text gets more column width even with literal Markdown', async () => {
  for (const suffix of ['', ' <안내> | **가온시**']) {
    const doc = model();
    const data = dataTable();
    data.rows[0][1] += suffix;
    doc.body.push(data);
    const { cells } = await xml(doc);
    const widths = cells.slice(3).map(cell => Number(all(cell, 'cellSz')[0].getAttribute('width')));
    assert.ok(widths[1] > widths[0] * 1.5 && widths[1] > widths[2] * 1.5, widths.join(', '));
    assert.equal(cells[4].textContent, data.rows[0][1]);
  }
});

test('A4: alignment follows the model in each column', async () => {
  const doc = model('report');
  doc.body.push(dataTable());
  const { cells, lookup } = await xml(doc);
  const alignments = cells.map(cell => {
    const pr = lookup('paraPr', all(cell, 'p')[0].getAttribute('paraPrIDRef'));
    return all(pr, 'align')[0].getAttribute('horizontal');
  });
  assert.deepEqual(alignments, ['CENTER', 'LEFT', 'RIGHT', 'CENTER', 'LEFT', 'RIGHT']);
});

test('A4: a two-column data table has no inferred shaded row titles', async () => {
  const doc = model();
  doc.body.push({ ...table(), rows: [['산책로', '1'], ['공원', '2']] });
  const { cells, lookup } = await xml(doc);
  for (const index of [2, 4]) {
    const border = lookup('borderFill', cells[index].getAttribute('borderFillIDRef'));
    assert.equal(all(border, 'winBrush').length, 0);
    const style = cell => all(cell, 'run')[0].getAttribute('charPrIDRef');
    assert.equal(style(cells[index]), style(cells[index + 1]));
  }
});

test('A4: a long report title is fitted once on its cover', async () => {
  async function heights(title) {
    const doc = model('report');
    doc.info.date = '2027. 2. 1.';
    doc.title = title;
    const { section, lookup } = await xml(doc);
    return all(section, 't').filter(t => t.textContent === title).map(t =>
      Number(lookup('charPr', t.parentNode.getAttribute('charPrIDRef')).getAttribute('height')));
  }
  const short = await heights('운영 결과');
  const long = await heights('작은도서관 야간 운영 시범사업 6개월 운영 결과와 2027년 확대 방안 검토 보고');
  assert.equal(short.length, 1);
  assert.equal(long.length, 1);
  assert.ok(long[0] < short[0]);
});

test('A4: department, contact and phone appear or have an explicit issue', async () => {
  for (const type of ['report', 'plan', 'announcement', 'minutes']) {
    const doc = model(type);
    doc.info = { date: '2027. 2. 1.', dept: '가온공원과', contact: '김해든' };
    doc.foot.phone = '000-0000-0000';
    const { bytes, warnings } = await composeHwpx(doc);
    const lines = paragraphs((await readHwpxContent(bytes)).content);
    for (const [field, label] of [[doc.info.dept, '부서'], [doc.info.contact, '담당자'], [doc.foot.phone, '전화']]) {
      assert.ok(lines.some(s => s.includes(field)) || warnings.some(s => s.includes(label)), type + ' ' + label);
    }
  }
});

test('A4: a skipped level is reported instead of silently changing the depth', async () => {
  const doc = model();
  doc.body = [item(1, '정비'), item(3, '장소'), item(3, '일정'), item(1, '안내')];
  const { warnings } = await composeHwpx(doc);
  assert.ok(warnings.some(s => s.includes('단계') && s.includes('3')));
});

test('A4: the last body paragraph requests pagination with the letter footer', async () => {
  const doc = model();
  doc.body = Array.from({ length: 22 }, (_, i) => ({ id: 'p' + i, t: 'para', text: '산책로 안내 ' + i }));
  const { section, lookup } = await xml(doc);
  const last = all(section, 'p').find(p => p.textContent.includes('끝.'));
  const property = lookup('paraPr', last.getAttribute('paraPrIDRef'));
  const settings = all(property, 'breakSetting')[0];
  assert.equal(settings.getAttribute('keepWithNext'), '1');
  assert.equal(settings.getAttribute('widowOrphan'), '1');
});

const heading = (level, text) => ({ id: text, t: 'heading', level, text });

async function printed(doc) {
  const { bytes } = await composeHwpx(doc);
  return paragraphs((await readHwpxContent(bytes)).content).filter(Boolean);
}

test('Fix2: R008 gives the largest headings Roman numerals and resets each chapter', async () => {
  for (const type of ['report', 'plan']) {
    const doc = model(type);
    doc.institution = { name: '행정안전부', id: null, kind: 'central' };
    doc.body = [
      heading(1, '추진 배경'), item(1, '대상'), item(2, '지역'), item(3, '마을'), item(4, '공원'),
      item(1, '일정'), heading(1, '점검 계획'), heading(2, '공원과 도로'), item(1, '방법'),
      item(2, '절차'), heading(1, '소요 예산'), item(1, '비용'), heading(1, '향후 계획'), item(1, '공고'),
    ];
    const lines = (await printed(doc)).map(s => s.replace(/\s+/g, ' '));
    assert.deepEqual(lines.slice(-doc.body.length), [
      'Ⅰ. 추진 배경', '1. 대상', '가. 지역', '1) 마을', '가) 공원', '2. 일정',
      'Ⅱ. 점검 계획', '공원과 도로', '1. 방법', '가. 절차', 'Ⅲ. 소요 예산', '1. 비용', 'Ⅳ. 향후 계획', '1. 공고',
    ]);
  }
});

test('Fix2: a long body table splits between rows and repeats only the header', async () => {
  const doc = model();
  const data = dataTable();
  data.rows = Array.from({ length: 50 }, (_, i) => ['산책로', '나무를 점검하고 안내판과 바닥을 확인합니다.', String(i + 1)]);
  doc.body.push(data);
  const { section } = await xml(doc);
  const tables = all(section, 'tbl');
  const body = tables.find(t => t.textContent.includes('산책로'));
  assert.equal(body.getAttribute('pageBreak'), 'TABLE');
  assert.equal(body.getAttribute('repeatHeader'), '1');
  for (const cell of all(body, 'tc')) {
    const first = all(cell, 'cellAddr')[0].getAttribute('rowAddr') === '0';
    assert.equal(cell.getAttribute('header'), first ? '1' : '0');
  }
  assert.equal(tables[0].getAttribute('repeatHeader'), '0');
  assert.equal(tables.at(-1).getAttribute('repeatHeader'), '0');
});

test('Fix2: minutes restart numbering after each heading, including a table before the list', async () => {
  const doc = model('minutes');
  doc.body = [
    item(1, '일시'), item(1, '장소'), heading(2, '주요 발언'), table(), item(1, '첫 의견'),
    item(1, '다음 의견'), heading(1, '결정 사항'), item(1, '점검'), item(1, '정비'),
  ];
  const lines = (await printed(doc)).filter(s => /^\d+\.\s/.test(s)).map(s => s.replace(/\s+/g, ' '));
  assert.deepEqual(lines, ['1. 일시', '2. 장소', '1. 첫 의견', '2. 다음 의견', '1. 점검', '2. 정비']);
});

test('Fix2: the announcement number has a four-space blank for a person', async () => {
  const doc = model('announcement');
  assert.ok((await printed(doc)).includes('가온시 공고 제    호'));
});

test('Fix2: dates and amounts retain their searchable ordinary blanks in titles and cells', async () => {
  for (const type of ['letter', 'report']) {
    const doc = model(type);
    doc.title = '2027. 1. 5. 회의';
    doc.body.push({ ...table(), rows: [['2027. 1. 5.', '1,000 원'], ['3 개', '제 5 조']] });
    const lines = await printed(doc);
    for (const text of [doc.title, ...doc.body.at(-1).rows.flat()]) assert.ok(lines.includes(text), text);
    assert.ok(lines.every(line => !line.includes('\u00a0')));
  }
});
