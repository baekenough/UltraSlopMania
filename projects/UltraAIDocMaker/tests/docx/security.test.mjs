import assert from 'node:assert/strict';
import test from 'node:test';
import { writeZip } from '../../skills/ultra-ai-doc-maker/lib/adapters/zip.mjs';
import { hwpxToDocx } from '../../skills/ultra-ai-doc-maker/lib/docx/convert.mjs';
import { readDocxContent } from '../../skills/ultra-ai-doc-maker/lib/docx/content.mjs';
import { compareContent } from '../../skills/ultra-ai-doc-maker/lib/docx/parity.mjs';
import { reconcileGrid } from '../../skills/ultra-ai-doc-maker/lib/docx/widths.mjs';
import { hwpx, paragraph, put } from './helpers.mjs';

const main = 'word/document.xml';
const rels = 'word/_rels/document.xml.rels';
const ns = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="r"';

function word(body, parts = {}) {
  const entries = new Map();
  put(entries, main, '<w:document ' + ns + '><w:body>' + body + '</w:body></w:document>');
  for (const [path, value] of Object.entries(parts)) put(entries, path, value);
  return writeZip(entries);
}

function list(n, make) {
  return Array.from({ length: n }, (_, i) => make(i)).join('');
}

// Scope counters to the synthetic records being measured. Restore even on
// a deliberate refusal. Node runs this test file in its own process.
async function countSteps(hooks, action) {
  let steps = 0;
  const undo = [];
  for (const [target, key, cost] of hooks) {
    const method = target[key];
    target[key] = function (...args) {
      steps += cost(this, args[0]);
      return Reflect.apply(method, this, args);
    };
    undo.push(() => { target[key] = method; });
  }
  try {
    await action();
    return steps;
  } finally {
    for (const restore of undo) restore();
  }
}

test('A10 distinct equation messages take one lookup per occurrence', async () => {
  const n = 256;
  const equation = i => '<hp:equation><hp:script>q' + i + '</hp:script></hp:equation>';
  const input = hwpx(paragraph(list(n, equation) + equation(0)));
  const steps = await countSteps([
    [Map.prototype, 'get', (_, key) => typeof key === 'string' && key.startsWith('수식 “q') ? 1 : 0],
    [Array.prototype, 'find', row => row[0]?.what?.startsWith('수식 “q') ? row.length : 0],
  ], async () => {
    const { lost } = await hwpxToDocx(input);
    assert.equal(lost.length, n);
    assert.deepEqual(lost[0], { what: '수식 “q0”', count: 2, text: true });
    assert.equal(lost.at(-1).what, '수식 “q255”');
  });
  assert.ok(steps >= n && steps <= n * 2, 'loss lookups ' + steps);
});

test('A10 reverse cell edges visit only incident spans before the Word width check', async () => {
  const n = 512;
  const rows = list(n, i => '<hp:tr><hp:tc><hp:cellAddr colAddr="' + (n - i - 1)
    + '"/><hp:cellSz width="10"/></hp:tc></hp:tr>');
  const input = hwpx(paragraph('<hp:tbl colCnt="' + n + '">' + rows + '</hp:tbl>'));
  const steps = await countSteps([
    [Array.prototype, Symbol.iterator, row => row[0]?.cell?.localName === 'tc' ? row.length : 0],
  ], () => assert.rejects(hwpxToDocx(input), /63열/));
  assert.ok(steps >= n && steps <= n * 10, 'cell visits ' + steps);
});

function styled(n, properties = '', last = '') {
  const chain = list(n, i => '<w:style w:styleId="Chain' + i + '">'
    + (i < n - 1 ? '<w:basedOn w:val="Chain' + (i + 1) + '"/>' : last) + properties + '</w:style>');
  const run = '<w:r><w:rPr><w:rStyle w:val="Chain0"/></w:rPr><w:t>가</w:t></w:r>';
  const body = list(n, i => '<w:p><w:pPr><w:shd w:fill="' + (i % 2 ? 'FFFFFF' : '000000')
    + '"/></w:pPr>' + run + '</w:p>');
  return word(body, { 'word/styles.xml': '<w:styles ' + ns + '>' + chain + '</w:styles>' });
}

test('A11 inherited styles resolve once and keep the caller background', async () => {
  const n = 256;
  const input = styled(n, '', '<w:rPr><w:color w:val="001122"/>'
    + '<w:shd w:val="pct50" w:color="0000FE"/></w:rPr>');
  const steps = await countSteps([
    [Map.prototype, 'get', (_, key) => typeof key === 'string' && key.startsWith('Chain') ? 1 : 0],
  ], async () => {
    const { appearance } = await readDocxContent(input);
    assert.equal(appearance.ink.body.length, n);
    assert.deepEqual(appearance.ink.body[0].slice(2, 4), ['001122', '00007F']);
    assert.deepEqual(appearance.ink.body[1].slice(2, 4), ['001122', '8080FF']);
  });
  assert.ok(steps >= n && steps <= n * 5, 'style lookups ' + steps);
});

test('A11 cyclic styles and too many unresolved background layers fail explicitly', async () => {
  await assert.rejects(readDocxContent(styled(2, '', '<w:basedOn w:val="Chain0"/>')), /순환/);
  await assert.rejects(readDocxContent(styled(65, '<w:rPr><w:shd w:val="pct50"/></w:rPr>')), /64겹/);
});

test('A11 many pictures in one run share its visibility check', async () => {
  const n = 512;
  const pics = '<a:blip xmlns:a="a" r:embed="i"/>'.repeat(n);
  const input = word('<w:p><w:r>' + pics + '</w:r><w:r><w:rPr><w:vanish/></w:rPr>'
    + pics + '</w:r></w:p>', {
    [rels]: '<Relationships><Relationship Id="i" Type="r/image" Target="media/i.png"/></Relationships>',
    'word/media/i.png': 'image',
  });
  const steps = await countSteps([
    [Array, 'from', (_, items) => items?.[1]?.localName === 'blip' ? items.length : 0],
    [WeakMap.prototype, 'has', (_, item) => item?.localName === 'r' ? 1 : 0],
  ], async () => assert.equal((await readDocxContent(input)).pictures, n));
  assert.ok(steps >= n && steps <= n * 16, 'run child visits ' + steps);
});

test('A11 a reference to a directory takes one reverse path scan and fails explicitly', async () => {
  const path = 'a'.repeat(4096) + '/';
  const input = word('<w:sectPr><w:headerReference r:id="h"/></w:sectPr>', {
    [rels]: '<Relationships><Relationship Id="h" Target="' + path + '"/></Relationships>',
    ['word/' + path]: '<w:hdr ' + ns + '/>',
  });
  const steps = await countSteps([
    [String.prototype, 'lastIndexOf', (s, token) => token === '/' && String(s) === 'word/' + path ? 1 : 0],
  ], () => assert.rejects(readDocxContent(input), /경로/));
  assert.equal(steps, 1);
});

test('A11 nested field results do not rescan all open instructions per character', async () => {
  const n = 256;
  const field = type => '<w:fldChar w:fldCharType="' + type + '"/>';
  const input = word('<w:p><w:r>' + (field('begin') + field('separate')).repeat(n)
    + '<w:t>군</w:t>'.repeat(n) + field('end').repeat(n) + '</w:r></w:p>');
  const steps = await countSteps([
    [Array.prototype, 'some', fields => fields[0]?.skip === false ? fields.length : 0],
    [Array.prototype, 'includes', fields => fields[0] === false ? fields.length : 0],
  ], async () => assert.equal((await readDocxContent(input)).content[0].text, '군'.repeat(n)));
  assert.ok(steps <= n * 2, 'field visits ' + steps);
});

test('A11 tiny type ranges advance independently in each story', () => {
  const n = 256;
  let steps = 0;
  const small = {};
  const issues = [];
  for (const story of ['body', 'footNote']) {
    const spans = Array.from({ length: n }, (_, i) => [2 * i, 2 * i + 2]);
    small[story] = new Proxy(spans, {
      get(target, key) {
        if (typeof key === 'string' && /^\d+$/.test(key)) steps++;
        return target[key];
      },
    });
  }
  for (let offset = 0; offset < n * 2; offset++) {
    for (const story of Object.keys(small)) issues.push({ story, offset, length: 1, tiny: true });
  }
  const before = { content: [] };
  const after = { content: [], originalAppearance: { small, ink: {} }, appearance: { issues, ink: {} } };
  assert.equal(compareContent(before, after).equal, true);
  assert.ok(steps > 0 && steps < 20 * n, 'small type range visits ' + steps);
  issues.at(-1).length = 2;
  assert.equal(compareContent(before, after).equal, false);
});

test('A10 incompatible widths never sort an entire tall column', async () => {
  const n = 257;
  const rows = Array.from({ length: n }, (_, i) => [{ c: 0, cs: 1, width: (i * 79 % n) * 50 + 15 }]);
  const largeSorts = await countSteps([
    [Array.prototype, 'sort', values => values.length > 32 ? 1 : 0],
  ], () => assert.deepEqual(reconcileGrid(rows, [500]), [1283]));
  assert.equal(largeSorts, 0);
});

test('A10 sparse declared columns cannot allocate an unbounded grid', async () => {
  const table = '<hp:tbl colCnt="16385"><hp:tr><hp:tc><hp:cellSpan colSpan="16385"/>'
    + '<hp:cellSz width="81925"/></hp:tc></hp:tr></hp:tbl>';
  await assert.rejects(hwpxToDocx(hwpx(paragraph(table))), /열 수가 16,384/);
});

test('A10 compact references cannot multiply large master pages', async () => {
  const refs = '<hp:masterPage idRef="m"/>'.repeat(33);
  await assert.rejects(hwpxToDocx(hwpx(paragraph(refs))), /바탕쪽 참조가 32/);
});

test('A10 repeated numbering and tab definitions are checked before expansion', async () => {
  const body = paragraph('<hp:t>가온시</hp:t>');
  function withHeader(xml) {
    return hwpx(body, entries => put(entries, 'Contents/header.xml', '<header>' + xml + '</header>'));
  }
  await assert.rejects(hwpxToDocx(withHeader('<paraHead>' + 'x'.repeat(257) + '</paraHead>')), /문단 번호 형식/);
  await assert.rejects(hwpxToDocx(withHeader('<bullet char="' + 'x'.repeat(257) + '"/>')), /글머리표/);
  await assert.rejects(hwpxToDocx(withHeader('<tabPr>' + '<tabItem/>'.repeat(513) + '</tabPr>')), /탭이 512/);
});

test('A10 and A11 count XML markup before constructing a dense DOM', async () => {
  const input = hwpx('<hp:ignored/>'.repeat(160001));
  await assert.rejects(hwpxToDocx(input), /160,000/);
  const output = word('<w:ignored/>'.repeat(400001));
  await assert.rejects(readDocxContent(output), /400,000/);
});

test('A10 count empty sections, paragraphs and rows before creating Word objects', async () => {
  const body = paragraph('<hp:t>해든군</hp:t>');
  const sections = hwpx(body, entries => {
    for (let i = 1; i <= 128; i++) put(entries, 'Contents/section' + i + '.xml', '<sec/>');
  });
  await assert.rejects(hwpxToDocx(sections), /구역이 128/);
  await assert.rejects(hwpxToDocx(hwpx('<hp:p/>'.repeat(16385))), /문단 수가 16,384/);
  const rows = paragraph('<hp:tbl colCnt="1">' + '<hp:tr/>'.repeat(16385) + '</hp:tbl>');
  await assert.rejects(hwpxToDocx(hwpx(rows)), /표 행 수가 16,384/);
});
