import test from 'node:test';
import assert from 'node:assert/strict';
import { harness, hit, tick } from './fake.mjs';
import { checked, done, letter } from './fixtures.mjs';
import { closingLabels } from '../../skills/ultra-ai-doc-maker/ui/content.mjs';
import { closingAreas, vehicleFormAreas } from '../../skills/ultra-ai-doc-maker/ui/geometry.mjs';

const human = [
  { key: 'approval', label: '결재' }, { key: 'docNumber', label: '시행번호' },
  { key: 'receipt', label: '접수번호' }, { key: 'institutionCode', label: '기관코드' },
];
const events = [...letter.slice(0, 3), ['checks', { ...checked(), human }], ['doc.done', done()]];
const cell = (r, c, text) => ({ r, c, rs: 1, cs: 1, content: [{ kind: 'p', text }] });
const closing = {
  kind: 'table', where: 'body', rows: 5, cols: 4,
  cells: [cell(0, 1, '가온시장'), cell(1, 0, ''), cell(2, 0, '협조자'),
    cell(3, 0, '시행'), cell(3, 1, ''), cell(3, 2, '접수'), cell(3, 3, ''), cell(4, 0, '전화')],
};
const box = (x, y) => ({ page: 1, x, y, w: 40, h: 16 });
const printed = {
  가온시장: [box(380, 664)], 협조자: [box(84, 760)], 시행: [box(92, 350), box(84, 792)],
  접수: [box(404, 792)], 결재: [box(90, 236)],
};

test('A17 | unique closing row identifies blank areas even when a label appears in the body', () => {
  const sizes = [{ width: 800, height: 1100 }, { width: 800, height: 1100 }];
  const labels = closingLabels([closing]);
  const areas = closingAreas(labels, key => printed[key] ?? [], sizes);
  assert.ok(areas.approval.y < printed.협조자[0].y);
  assert.ok(areas.approval.y > printed.가온시장[0].y);
  assert.equal(areas.signature, areas.approval);
  assert.equal(areas.seal, printed.가온시장[0]);
  assert.equal(areas.docNumber.y, 792);
  assert.equal(areas.docNumber.x + areas.docNumber.w, areas.receipt.x);
  assert.equal(areas.enforcedate, areas.docNumber);
  assert.equal(areas.receiptDate, areas.receipt);
  for (const receipt of [[], [box(404, 230)], [box(404, 792), box(480, 792)]]) {
    const find = key => key === '접수' ? receipt : printed[key] ?? [];
    assert.deepEqual(closingAreas(labels, find, sizes), {});
  }
  const fragment = { ...closing, cells: closing.cells.slice(3) };
  assert.equal(closingLabels([fragment]), null);
});

test('A17 | late content refreshes the manual list and zooms the closing section on the right page', async t => {
  let deliver;
  const { play, get } = await harness(t, {
    find: key => printed[key] ?? [],
    respond(path, response) {
      if (path.endsWith('content.json')) {
        response.json = () => new Promise(resolve => { deliver = resolve; });
      }
    },
  });
  play(events);
  await tick();
  deliver([closing]);
  await tick();
  const list = get('human').children;
  const areas = [];
  for (const [i, label] of ['협조자', '시행', '접수'].entries()) {
    const button = list[i + 1];
    assert.ok(button.textContent.includes('2쪽 · 결문'));
    assert.ok(button.textContent.includes(label));
    button.click();
    assert.equal(get('detail-title').textContent, '부분 확대');
    const crop = get('detail-body').children.find(child => child.className === 'crop');
    assert.equal(crop.children[0].src, get('thumbs').children[1].children[0].src);
    const rule = get('page-style').sheet.cssRules.find(rule => rule.selectorText === '.crop img');
    areas.push(rule.style.left);
    get('close').click();
  }
  assert.notEqual(areas[1], areas[2]);
  assert.match(list[4].textContent, /기관 정보.*표시할 수 없습니다/);
});

test('A17 | no identifiable closing table gives a location hint in the list and whole-page fallback', async t => {
  const { play, get } = await harness(t, { find: () => [] });
  play(events);
  await tick();
  const button = get('human').children[2];
  assert.match(button.textContent, /시행번호.*결문.*시행.*표시할 수 없습니다/);
  button.click();
  assert.equal(get('detail-title').textContent, '위치 확인');
  assert.ok(get('detail-body').children.some(child => child.className === 'whole'));
  assert.match(get('detail-body').textContent, /시행번호.*결문/);
});

function file(name, byte) {
  return Object.assign(new Blob([new Uint8Array([byte])]), { name });
}

function buttons(node) {
  if (node.tag === 'button') return [node];
  return node.children.flatMap(buttons);
}

test('A17 | a live picker list is cleared synchronously, the original bytes and compacted column name still work', async t => {
  const original = file('가온시 신청서.hwpx', 8);
  const { get, calls, urls, closed, document } = await harness(t, {
    find: key => key === '소요예산' || key === '직위' ? [hit] : [],
    respond(path, response) {
      if (path.endsWith('/own')) response.json = async () => ({
        id: 'own-123456abcdef', sha256: 'b'.repeat(64), human: ['서명', '서명'],
        fields: [{ key: 'budget', label: '소요예산(운영비)', place: '1번째 표 5행 15열', goesIn: '글' }],
        unclear: [{ near: { left: '직위' }, at: { table: 0, row: 6, col: 4 }, reason: '확인하십시오.' }],
      });
    },
  });
  const input = get('file');
  input.files = [original];
  Object.defineProperty(input, 'value', {
    set(value) {
      if (value === '') input.files.length = 0;
    },
  });
  input.fire('change');
  assert.equal(input.files.length, 0);
  await tick();
  assert.equal(calls.at(-1).path, '/api/forms/own');
  assert.equal(calls.at(-1).init.body, original);
  assert.equal(get('file-title').textContent, original.name);
  assert.doesNotMatch(get('file-hint').textContent, /분석합니다/);
  assert.equal(get('confirm').disabled, true);
  assert.match(get('proposal-body').textContent, /소요예산.*첫 번째 표 5행 15열.*직위.*7행 5열/);
  const links = buttons(get('proposal-body'));
  assert.deepEqual(links.map(item => item.textContent), ['소요예산(운영비)', '서명', '직위']);
  assert.equal(urls.blobs.size, 0);
  const count = calls.length;
  for (const button of [links[0], links[2]]) {
    button.click();
    await tick();
    assert.equal(get('detail-title').textContent, '부분 확대');
    assert.match(get('detail-body').textContent, /2쪽/);
    const crop = get('detail-body').children.find(child => child.className === 'crop');
    assert.match(await urls.blobs.get(crop.children[0].src).text(), /8-1/);
    get('close').click();
    assert.equal(document.activeElement, button);
  }
  assert.equal(calls.length, count);
  assert.equal(urls.blobs.size, 2);
  links[1].click();
  await tick();
  assert.equal(get('detail-title').textContent, '위치 확인');
  get('close').click();
  get('refuse').click();
  assert.equal(urls.blobs.size, 0);
  assert.deepEqual(closed, [8]);
});

test('A17 | changing an own file cancels a pending enlargement, repeated headings show the whole page', async t => {
  const { get, urls, closed } = await harness(t, { find: () => [hit, hit] });
  const old = file('가온시 신청서.hwp', 3);
  let release;
  old.arrayBuffer = () => new Promise(resolve => { release = resolve; });
  const input = get('file');
  input.files = [old];
  input.fire('change');
  await tick();
  buttons(get('proposal-body'))[0].click();
  input.files = [file('해든군 신청서.hwp', 7)];
  input.fire('change');
  release(new Uint8Array([3]).buffer);
  await tick();
  assert.ok(!get('detail').open);
  assert.equal(urls.blobs.size, 0);
  buttons(get('proposal-body'))[0].click();
  await tick();
  assert.match(get('detail-body').textContent, /부서.*첫 표 2행.*여러 곳.*부서 이름/);
  assert.ok(get('detail-body').children.some(child => child.className === 'whole'));
  get('close').click();
  get('remove').click();
  assert.deepEqual(closed, [7]);
  assert.equal(urls.blobs.size, 0);
});

test('A17 | an ambiguous row never zooms incidental body text as an approval label', async t => {
  const { play, get } = await harness(t, {
    find: key => key === '접수' ? [box(404, 792), box(480, 792)] : printed[key] ?? [],
    respond(path, response) {
      if (path.endsWith('content.json')) response.json = async () => [closing];
    },
  });
  play(events);
  await tick();
  const button = get('human').children[1];
  assert.match(button.textContent, /결재.*협조자.*표시할 수 없습니다/);
  button.click();
  assert.equal(get('detail-title').textContent, '위치 확인');
  assert.ok(get('detail-body').children.some(child => child.className === 'whole'));
});

test('A17 | clicking an address can retry opening the local file, then return focus to the named control', async t => {
  const { get, document, urls, calls } = await harness(t);
  const original = file('해든군 신청서.hwp', 10);
  let opened = 0;
  original.arrayBuffer = async () => {
    if (++opened === 1) throw new Error('unavailable');
    return new Uint8Array([10]).buffer;
  };
  const input = get('file');
  input.files = [original];
  input.fire('change');
  await tick();
  const proposal = get('proposal-body');
  const button = buttons(proposal)[0];
  const address = button.parent.parent.children[1];
  const count = calls.length;
  address.click();
  await tick();
  assert.match(get('file-hint').textContent, /원본에서 입력 위치/);
  assert.equal(urls.blobs.size, 0);
  assert.ok(!get('detail').open);
  address.click();
  await tick();
  assert.equal(get('detail-title').textContent, '부분 확대');
  assert.equal(calls.length, count);
  get('close').click();
  assert.equal(document.activeElement, button);
  assert.equal(get('confirm').disabled, false);
  assert.doesNotMatch(get('file-hint').textContent, /분석합니다|열고 있습니다|미리 볼 수 없습니다/);
});

// The number examples include "(시행)" and "(접수)" on the same line as the labels.
const vehicleText = {
  직인: [box(444, 698)], 협조자: [box(79, 848)],
  시행: [box(79, 880), box(268, 880)], 접수: [box(393, 880), box(576, 880)],
  '(시행)': [{ ...box(262, 880), w: 52 }], '(접수)': [{ ...box(570, 880), w: 52 }],
};
const vehiclePlaces = [
  { key: 'seal', label: '발신 기관의 직인' },
  { key: 'drafter', label: '직위와 서명(기안자, 검토자, 결재권자, 협조자 7곳)' },
  { key: 'dispatch', label: '시행번호와 시행일' },
  { key: 'receipt', label: '접수번호와 접수일' },
];

function vehicleEvents(form) {
  return [
    ['doc.start', { ...letter[0][1], type: 'form', form }],
    ['preview', { rev: 1 }],
    ['checks', { ...checked(), human: vehiclePlaces }],
    ['doc.done', done()],
  ];
}

test('A17 | F0088 excludes number examples, covers the signature rows and distinguishes both columns', () => {
  const sizes = [{ width: 800, height: 1100 }, { width: 800, height: 1100 }];
  const areas = vehicleFormAreas(key => vehicleText[key] ?? [], sizes);
  assert.deepEqual(areas.seal, vehicleText.직인[0]);
  assert.ok(areas.drafter.y < 816 && areas.drafter.y + areas.drafter.h >= 864);
  assert.equal(areas.dispatch.x, 79);
  assert.equal(areas.dispatch.x + areas.dispatch.w, areas.receipt.x);
  assert.equal(areas.receipt.x, 393);
  assert.ok(areas.receipt.x + areas.receipt.w > 620);
  const duplicate = { ...vehicleText, 직인: [box(444, 698), box(80, 20)], 접수: [...vehicleText.접수, box(486, 880)] };
  assert.deepEqual(vehicleFormAreas(key => duplicate[key] ?? [], sizes), {});
});

test('A17 | each human field in filled F0088 opens a distinct enlargement on the matching page', async t => {
  for (const form of [{ id: 'F0088' }, 'F0088', null]) {
    const { play, get } = await harness(t, {
      find: key => vehicleText[key] ?? [],
      respond(path, response) {
        if (path.endsWith('model.ndjson')) {
          response.text = async () => JSON.stringify({ t: 'doc', type: 'form', form: 'F0088' });
        }
      },
    });
    play(vehicleEvents(form));
    await tick();
    const regions = new Set();
    for (const [i, place] of vehiclePlaces.entries()) {
      const button = get('human').children[i + 1];
      assert.match(button.textContent, /2쪽/);
      button.click();
      assert.equal(get('detail-title').textContent, '부분 확대');
      const body = get('detail-body');
      assert.equal(body.children[0].textContent, place.label);
      const crop = body.children.find(child => child.className === 'crop');
      assert.equal(crop.children[0].src, get('thumbs').children[1].children[0].src);
      const { left, top, width } = get('page-style').sheet.cssRules.find(rule => rule.selectorText === '.crop img').style;
      regions.add([left, top, width].join(','));
      get('close').click();
    }
    assert.equal(regions.size, 4);
  }
});

test('A17 | a different form cannot borrow F0088 positions from similar words', async t => {
  const { play, get } = await harness(t, { find: key => vehicleText[key] ?? [] });
  play(vehicleEvents({ id: 'F0123' }));
  await tick();
  for (const button of get('human').children.slice(1)) {
    assert.match(button.textContent, /한 곳으로 표시할 수 없습니다/);
    button.click();
    assert.equal(get('detail-title').textContent, '위치 확인');
    get('close').click();
  }
});
