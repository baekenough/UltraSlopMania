import test from 'node:test';
import assert from 'node:assert/strict';
import { DOC_TYPES, LIMITS } from '../../skills/ultra-ai-doc-maker/lib/core/constants.mjs';
import { createModelBuilder, parseModel, serializeModel } from '../../skills/ultra-ai-doc-maker/lib/core/parse.mjs';
import { validateModel } from '../../skills/ultra-ai-doc-maker/lib/core/model.mjs';
import { doc, input, para, read } from './fixtures.mjs';

function roundTrip(model) {
  const encoded = serializeModel(model);
  assert.equal(encoded, serializeModel(model));
  for (const line of encoded.split('\n')) assert.ok(Buffer.byteLength(line) <= LIMITS.lineBytes);
  assert.deepEqual(parseModel(encoded), { model, refused: [] });
}

test('A1 all document types, sections and blocks survive a round trip', () => {
  for (const type of Object.keys(DOC_TYPES)) roundTrip(read(doc(type)));
  const model = read(
    { ...doc(), institution: '가온시' },
    { t: 'head', to: ['해든군수'] },
    { t: 'head', via: '안전과' },
    { t: 'heading', id: 'h', level: 2, text: '점검 일정' },
    { t: 'item', id: 'i', level: 8, text: '기간: [[q:period]]' },
    para('첫 줄\n둘째 줄'),
    { t: 'note', id: 'n', text: '기상 상황을 확인합니다.' },
    { t: 'table', id: 'tb', head: ['구분', '수량'], rows: [['가', '1']], align: ['left', 'right'] },
    { t: 'attach', title: '점검표', count: 1, unit: '부' },
    { t: 'foot', sender: '가온시장', disclosure: { level: 'partial', reasons: [1, 8] } },
    { t: 'foot', phone: '000-0000-0000', cooperators: ['나가온'] },
    { t: 'meta', summary: '점검 협조', keywords: ['점검', '안전'] },
    { t: 'info', date: '2027. 2. 1.', dept: '안전과', contact: '나가온' },
    { t: 'question', id: 'period', label: '기간', ask: '점검 기간은 언제입니까?' },
    { t: 'end' },
  );
  assert.deepEqual(validateModel(model), []);
  assert.equal(model.institution.name, '가온시');
  assert.equal(model.institution.id, null);
  assert.equal(model.institution.kind, null);
  assert.deepEqual(JSON.parse(serializeModel(model).split('\n')[0]).institution, model.institution);
  assert.deepEqual(model.head, { to: ['해든군수'], via: '안전과' });
  assert.deepEqual(model.body.map(row => row.t), ['heading', 'item', 'para', 'note', 'table']);
  assert.equal(model.body.at(-1).caption, '');
  assert.equal(model.attachments[0].title, '점검표');
  assert.equal(model.foot.sender, '가온시장');
  assert.equal(model.foot.phone, '000-0000-0000');
  assert.deepEqual(model.foot.disclosure.reasons, [1, 8]);
  assert.equal(model.info.dept, '안전과');
  assert.deepEqual(model.meta.keywords, ['점검', '안전']);
  roundTrip(model);
});

test('A1 form strings, flags, lists and questions persist without coercion', () => {
  const model = read(
    doc('form'),
    { t: 'value', key: 'name', value: '이전 이름' },
    { t: 'value', key: 'name', value: '[[q:name]]' },
    { t: 'value', key: 'agree', value: false },
    { t: 'value', key: 'cities', value: ['가온시', '해든군'] },
    { t: 'question', id: 'name', label: '이름', ask: '이름은 무엇입니까?' },
    { t: 'question', id: 'name', label: '성명', ask: '신청인 성명은 무엇입니까?' },
  );
  assert.deepEqual(model.form, { id: 'F0001', values: { name: '[[q:name]]', agree: false, cities: ['가온시', '해든군'] } });
  assert.deepEqual(validateModel(model), []);
  assert.equal(model.questions.length, 1);
  assert.equal(model.questions[0].label, '성명');
  roundTrip(model);
  const invalid = [
    [doc(), { t: 'value', key: 'name', value: '이름' }],
    [doc('form'), { t: 'value', key: 'name', value: 12 }],
    [doc('form'), { t: 'value', key: 'name', value: [false] }],
    [{ ...doc(), form: 'F0001' }],
    [{ ...doc('form'), form: null }],
  ];
  for (const rows of invalid) assert.equal(parseModel(input(...rows)).refused.length, 1);
});

test('A1 edits by id, insertion order, deletion, field patches and isolated snapshots', () => {
  const initial = read(doc(), para('하나', 'a'), para('셋', 'c'));
  const builder = createModelBuilder(initial);
  const push = row => builder.push(input(row));
  assert.deepEqual(push({ ...para('둘', 'b'), after: 'a' }), { type: 'accepted', id: 'b' });
  assert.deepEqual(push({ t: 'note', id: 'a', text: '변경' }), { type: 'accepted', id: 'a' });
  assert.deepEqual(builder.model().body.map(block => block.text), ['변경', '둘', '셋']);
  const snapshot = builder.model();
  assert.equal(push({ ...para('실패', 'd'), after: 'x' }).type, 'refused');
  assert.equal(push({ t: 'del', id: 'x' }).type, 'refused');
  assert.equal(push({ t: 'head', to: ['받는 곳'], via: 10 }).type, 'refused');
  assert.deepEqual(builder.model(), snapshot);
  assert.deepEqual(push({ t: 'del', id: 'b' }), { type: 'accepted', id: 'b' });
  assert.deepEqual(push({ t: 'doc', title: '수정' }), { type: 'accepted', id: null });
  assert.deepEqual(builder.model().body.map(block => block.id), ['a', 'c']);
  assert.equal(snapshot.body.length, 3);
  snapshot.body[0].text = '다른 값';
  assert.equal(initial.body[0].text, '하나');
  assert.equal(builder.model().body[0].text, '변경');
  assert.deepEqual(builder.problems(), []);
  roundTrip(builder.model());
});

test('A1 CRLF, final unterminated line, Hangul and surrogate pairs at every split', () => {
  const raw = input(doc(), para('가온시 한글과 𠀀'), { t: 'end' }).replaceAll('\n', '\r\n');
  const expected = parseModel(raw);
  assert.equal(expected.model.body[0].text, '가온시 한글과 𠀀');
  assert.deepEqual(expected.refused, []);
  assert.deepEqual(parseModel(raw.split('')), expected);
  const bytes = new TextEncoder().encode(raw);
  for (let i = 0; i <= bytes.length; i++) {
    assert.deepEqual(parseModel([bytes.slice(0, i), bytes.slice(i)]), expected);
  }
  assert.deepEqual(parseModel(Array.from(bytes, n => Uint8Array.of(n))), expected);
  const damaged = parseModel([input(doc()) + '\n', Uint8Array.of(0xff, 10), input(para('다음'))]);
  assert.deepEqual(damaged.refused, [{ line: 2, reason: 'invalid-json', field: null }]);
  assert.equal(damaged.model.body[0].text, '다음');
});

test('A1 line byte budget excludes CRLF, oversized lines are discarded exactly once', () => {
  const prefix = input(doc());
  const valid = prefix + ' '.repeat(16384 - Buffer.byteLength(prefix));
  const data = [valid + '\r', '\n' + valid + ' ', '\n', '가'.repeat(5462), '\r\n', 'x'.repeat(50000), '\n', input(para('다음'))];
  const { model, refused } = parseModel(data);
  assert.deepEqual(refused.map(x => [x.line, x.reason]), [[2, 'too-large'], [3, 'too-large'], [4, 'too-large']]);
  assert.equal(model.body[0].text, '다음');
  const builder = createModelBuilder();
  assert.equal(builder.push(valid).type, 'accepted');
  assert.equal(builder.push(valid + ' ').reason, 'too-large');
  assert.equal(builder.push(input(para('a'.repeat(4000)))).type, 'accepted');
  assert.equal(builder.push(input(para('a'.repeat(4001)))).reason, 'too-large');
  assert.equal(builder.model().body[0].text.length, 4000);
});

test('A1 exactly 400 blocks and 20 attachments allow replacement and deletion at capacity', () => {
  const builder = createModelBuilder(read(doc()));
  for (let i = 0; i < 400; i++) assert.equal(builder.push(input(para('내용', 'b' + i))).type, 'accepted');
  assert.equal(builder.push(input(para('내용', 'extra'))).reason, 'too-large');
  assert.equal(builder.push(input(para('수정', 'b399'))).type, 'accepted');
  assert.equal(builder.push(input({ t: 'del', id: 'b0' })).type, 'accepted');
  assert.equal(builder.push(input(para('추가', 'extra'))).type, 'accepted');
  const item = input({ t: 'attach', title: '일정', count: 1, unit: '부' });
  for (let i = 0; i < 20; i++) assert.equal(builder.push(item).type, 'accepted');
  assert.equal(builder.push(item).reason, 'too-large');
  assert.deepEqual(builder.problems(), []);
  roundTrip(builder.model());
});

test('A1 a 2 MiB model is accepted, a one-byte increase is atomic, deletion frees space', () => {
  const builder = createModelBuilder(read(doc()));
  const line = i => input(para('가'.repeat(2400), 'p' + i));
  let i = 0;
  while (i < 400 && builder.push(line(i)).type === 'accepted') i++;
  assert.ok(i > 250 && i < 400);
  const spare = 2 * 1024 * 1024 - Buffer.byteLength(JSON.stringify(builder.model()));
  const update = value => input(para('가'.repeat(2400) + value, 'p0'));
  const last = builder.model().body.at(-1);
  const target = para('', 'tail');
  const overhead = Buffer.byteLength(input(para('', 'tail'))) + 1;
  const remaining = spare - overhead;
  assert.ok(remaining > 0);
  target.text = '가'.repeat(Math.floor(remaining / 3)) + 'x'.repeat(remaining % 3);
  assert.equal(builder.push(input(target)).type, 'accepted');
  const exact = builder.model();
  assert.equal(Buffer.byteLength(JSON.stringify(exact)), 2097152);
  assert.equal(builder.push(input({ ...target, text: target.text + 'x' })).reason, 'too-large');
  assert.equal(builder.push(update('x')).reason, 'too-large');
  assert.deepEqual(builder.model(), exact);
  assert.deepEqual(builder.problems(), []);
  roundTrip(exact);
  assert.equal(builder.push(input({ t: 'del', id: last.id })).type, 'accepted');
  assert.equal(builder.push(update('x')).type, 'accepted');
});

test('A1 oversized merged fields are serialised as independent updates', () => {
  const long = '가'.repeat(4000);
  const model = read(doc(), { t: 'doc', title: long }, { t: 'doc', institution: long },
    { t: 'head', to: [long] }, { t: 'head', via: long },
    { t: 'foot', address: long }, { t: 'foot', site: long });
  roundTrip(model);
  const records = serializeModel(model).trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(records.find(line => line.institution).institution, { name: long, id: null, kind: null });
  roundTrip(read(doc(), { t: 'doc', institution: '𠀀'.repeat(4000) }));
});

test('A1 strict NDJSON, no alias, guessing, wrapper stripping or fallback', () => {
  const rows = [
    input(para('이전')), input(doc()), '{"t":"paragraph","text":"다른 이름"}',
    '---', input(para('시험')) + ',', '- ' + input(para('시험')),
    '[]', 'null', 'false', '{}', input({ t: 'para', text: '번호 없음' }),
    input({ t: 'item', id: 'b', text: '수준 없음' }), input(para('정상')),
  ];
  const { model, refused } = parseModel(rows.join('\n'));
  assert.deepEqual(refused.map(row => row.line), [1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  assert.deepEqual(model.body, [para('정상')]);
  for (const invalid of [null, undefined, 1, {}, Symbol(), true]) assert.doesNotThrow(() => parseModel(invalid));
});

test('A1 replay 1,000 seeded broken lines, preserving valid neighbours', () => {
  const seed = 0x6a09e667;
  let state = seed;
  function next() {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state;
  }
  function brokenLine(i) {
    const chars = Array.from('가온시🧾[]{}"\\:0123!# \t');
    let fragment = '';
    const width = next() % 128;
    for (let j = 0; j < width; j++) fragment += chars[next() % chars.length];
    switch (i % 5) {
      case 0: return '{"t":' + JSON.stringify(fragment);
      case 1: return input([i, fragment]);
      case 2: return input({ t: 'para', id: String(i), text: { value: fragment } });
      case 3: return input(para(fragment)) + '!';
      default: return input({ t: 'table', id: String(i), head: [fragment], rows: [[fragment, fragment]] });
    }
  }
  const broken = Array.from({ length: 1000 }, (_, i) => brokenLine(i));
  const raw = [input(doc()), ...broken, input(para('유효한 줄'))].join('\r\n');
  const parts = [];
  let offset = 0;
  while (offset < raw.length) {
    const end = offset + 1 + (next() % 113);
    parts.push(raw.slice(offset, end));
    offset = end;
  }
  const result = parseModel(parts);
  assert.deepEqual(result, parseModel(raw), 'seed ' + seed);
  assert.deepEqual(result.refused.map(row => row.line), Array.from({ length: 1000 }, (_, i) => i + 2));
  assert.deepEqual(result.model.body, [para('유효한 줄')]);
});
