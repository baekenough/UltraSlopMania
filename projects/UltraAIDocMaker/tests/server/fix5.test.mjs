import test from 'node:test';
import assert from 'node:assert/strict';
import { basename } from 'node:path';
import { readFile } from 'node:fs/promises';
import { parseModel } from '../../skills/ultra-ai-doc-maker/lib/core/parse.mjs';
import { readZip } from '../../skills/ultra-ai-doc-maker/lib/adapters/zip.mjs';
import { readHwpxContent } from '../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs';
import { readDocxContent } from '../../skills/ultra-ai-doc-maker/lib/docx/content.mjs';
import { compareContent } from '../../skills/ultra-ai-doc-maker/lib/docx/parity.mjs';
import { makeDocument } from '../../skills/ultra-ai-doc-maker/lib/make.mjs';
import { main } from '../../skills/ultra-ai-doc-maker/lib/server/cli.mjs';
import { writeState } from '../../skills/ultra-ai-doc-maker/lib/server/state.mjs';
import { cli, host, io, meta, ndjson, para, setup, temp, transport, until } from './helpers.mjs';
import { pageClient, pageState } from './page.mjs';
import { writer } from './stubs/engine.mjs';

const header = { t: 'doc', type: 'letter', title: '자료 의견 요청', institution: '가온시', kind: 'local' };
const head = { t: 'head', to: ['해든군수(도서관장)'] };
const body = para('의견을 보내 주시기 바랍니다.');
const foot = { t: 'foot', sender: '가온시장' };
const end = { t: 'end' };
const letter = ndjson(header, head, body, foot, meta, end);
const fields = {
  zip: '우편번호', address: '주소', phone: '전화', fax: '팩스', email: '전자우편', site: '누리집', disclosure: '공개구분',
};
const complete = {
  zip: '00000', address: '가온시 해든로 10', phone: '000-0000-0000', fax: '없음',
  email: 'team@gaon.example', site: 'https://gaon.example', disclosure: '공개',
};
const answer = (key, value) => ({ t: 'answer', id: 'contact.' + key, value });
const answers = values => ndjson(...Object.entries(values).map(([key, value]) => answer(key, value)));
const publication = { level: 'public', reasons: [] };

async function chat(t) {
  const server = await setup(t);
  const { env, token, dir, app } = server;
  await writeState({ url: 'http://' + host + '/', port: 4220, instanceId: 'test', pid: process.pid,
    startedAt: 1, token }, env);
  const request = transport(app.handler);
  const push = async (text, id, flag = '--final') => {
    const args = ['push', '-', flag];
    if (id) args.push('--doc', id);
    return cli(dir, args, text, { request });
  };
  return { ...server, push, api: await pageClient(server) };
}

function checkQuestions(questions, missing) {
  assert.deepEqual(questions.map(q => q.id), missing.map(key => 'contact.' + key));
  assert.deepEqual(questions.map(q => q.label), missing.map(key => fields[key]));
  for (const q of questions) {
    assert.ok(q.ask);
    if (q.id !== 'contact.disclosure') assert.match(q.ask, /없음/);
  }
}

async function pair(hwpx, docx) {
  const first = await readHwpxContent(hwpx);
  const second = await readDocxContent(docx);
  assert.ok(compareContent(first, second).equal);
  return first.content;
}

function properties(hwpx, docx) {
  const parts = (bytes, path) => Buffer.from(readZip(bytes).get(path)).toString();
  const opf = parts(hwpx, 'Contents/content.hpf');
  const core = parts(docx, 'docProps/core.xml');
  return [opf.match(/<opf:title>(.*?)<\/opf:title>/u)?.[1], core.match(/<dc:title>(.*?)<\/dc:title>/u)?.[1]];
}

test('5.1 titles are clean in download names and both property files, while the unanswered question survives', async t => {
  const { dir, api, push, get } = await chat(t);
  const title = '[[q:topic]] 의견 요청';
  const lines = ndjson({ ...header, title }, head, body, foot, meta,
    { t: 'question', id: 'topic', label: '주제', ask: '어떤 주제입니까?' }, end);
  const { id } = (await push(lines)).data;
  const path = '/api/docs/' + id + '/';
  for (const ext of ['hwpx', 'docx', 'ndjson']) {
    const file = await get(path + (ext === 'ndjson' ? 'model.ndjson' : 'document.' + ext));
    const disposition = decodeURIComponent(file.headers['content-disposition']);
    assert.ok(disposition.endsWith("''의견 요청-초안." + ext));
  }
  const saved = await api.model(id);
  assert.equal(parseModel(saved.lines).model.title, title);
  const hwpx = (await get(path + 'document.hwpx')).bytes();
  const docx = (await get(path + 'document.docx')).bytes();
  assert.deepEqual(properties(hwpx, docx), ['의견 요청', '의견 요청']);
  assert.match(JSON.stringify(await pair(hwpx, docx)), /확인 필요: 주제/);
  const local = await cli(dir, ['build', '-', '--name', title, '--out', 'files'], lines);
  assert.equal(basename(local.data.hwpx), '의견 요청-초안.hwpx');
  assert.equal(basename(local.data.docx), '의견 요청-초안.docx');
  await api.answer(id, { t: 'answer', id: 'topic', value: '교통' });
  const updated = await get(path + 'document.hwpx');
  assert.match(decodeURIComponent(updated.headers['content-disposition']), /교통 의견 요청-초안\.hwpx/);
  assert.deepEqual(properties(updated.bytes(), (await get(path + 'document.docx')).bytes()),
    ['교통 의견 요청', '교통 의견 요청']);
});

test('5.2 file build asks once for required contacts and accepts one group of ordinary answers', async t => {
  const dir = await temp(t);
  const initial = await cli(dir, ['build', '-', '--out', 'first'], letter);
  assert.equal(initial.data.final, false);
  checkQuestions(initial.data.questions, Object.keys(fields));
  const context = io(dir, letter);
  assert.equal(await main(['build', '-', '--out', 'human'], context), 0);
  assert.equal(context.stderr.text.match(/함께 알려 주십시오/g)?.length, 1);
  assert.match(context.stderr.text, /전화·팩스/);
  const output = await cli(dir, ['build', '-', '--out', 'complete'], letter + answers(complete));
  assert.equal(output.code, 0, output.message);
  assert.ok(output.data.final, output.data.reasons.join(', '));
  assert.deepEqual(output.data.questions, []);
  const reasons = output.data.findings.filter(f => f.rule === 'R043');
  assert.deepEqual(reasons.map(f => [f.where.field, f.severity]), [['foot.fax', 'info']]);
  const content = await pair(await readFile(output.data.hwpx), await readFile(output.data.docx));
  const printed = JSON.stringify(content);
  for (const [key, value] of Object.entries(complete)) {
    if (key !== 'fax') assert.ok(printed.includes(value), key);
  }
  assert.doesNotMatch(printed, /전송|팩스|없음|contact\.|확인 필요/);
});

test('5.2 page and chat share contact questions and only the omitted item is informational', async t => {
  const { push, api } = await chat(t);
  const first = await push(letter);
  const { id } = first.data;
  checkQuestions(first.data.questions, Object.keys(fields));
  const state = await pageState(api);
  assert.deepEqual(first.data.questions, state.checks.questions);
  const edited = await push(ndjson({ t: 'done', portion: 1, read: 3 }), id, '--edit');
  assert.deepEqual(edited.data.questions, first.data.questions);
  await api.answer(id, answer('fax', '없음'));
  const next = await pageState(api);
  const remaining = Object.keys(fields).filter(k => k !== 'fax');
  checkQuestions(next.checks.questions, remaining);
  const findings = next.checks.findings.filter(f => f.rule === 'R043');
  assert.deepEqual(findings.filter(f => f.severity === 'info').map(f => f.where.field), ['foot.fax']);
  assert.deepEqual(findings.filter(f => f.severity === 'error').map(f => f.where.field).sort(),
    remaining.map(k => 'foot.' + k).sort());
  const before = await api.model(id);
  assert.equal(parseModel(before.lines).model.foot.fax, '없음');
  await assert.rejects(api.answer(id, answer('fax', '000-0000-0000')), { status: 400 });
  for (const value of ['없음', '미정', '공개(1)', '부분공개', '비공개()', '부분공개(9)', '비공개(1, 1)']) {
    await assert.rejects(api.answer(id, answer('disclosure', value)), { status: 400 });
  }
  assert.deepEqual(await api.model(id), before);
  const rejected = await push(answers({ phone: complete.phone, disclosure: '없음' }), id);
  assert.equal(rejected.code, 2);
  assert.deepEqual(await api.model(id), before);
  const { fax, ...rest } = complete;
  const finished = await push(answers(rest), id);
  assert.equal(finished.data.final, true);
  assert.deepEqual(finished.data.questions, []);
  const saved = parseModel((await api.model(id)).lines).model;
  assert.deepEqual(saved.foot, { sender: foot.sender, cooperators: [], ...complete, disclosure: publication });
  const reopen = await push(ndjson({ t: 'foot', fax: '' }), id);
  checkQuestions(reopen.data.questions, ['fax']);
  await api.answer(id, answer('fax', complete.phone));
  const fixed = await pageState(api);
  assert.deepEqual(fixed.checks.questions, []);
  assert.ok(!fixed.checks.findings.some(f => f.rule === 'R043'));
});

test('5.2 the engine can leave all seven unanswered and a page answer can explicitly give disclosure reasons', async t => {
  const engine = writer(letter, null);
  const server = await setup(t, { engine, edit: false });
  const api = await pageClient(server);
  const stream = await server.get('/api/events');
  const { id } = await api.submit({ request: '의견 요청', institution: '가온시', type: 'letter' });
  await until(() => stream.events().at(-1)?.type === 'doc.done');
  checkQuestions((await pageState(api)).checks.questions, Object.keys(fields));
  await api.answer(id, answer('disclosure', '부분공개(1, 6)'));
  const saved = await api.model(id);
  assert.deepEqual(parseModel(saved.lines).model.foot.disclosure, { level: 'partial', reasons: [1, 6] });
  const state = await pageState(api);
  checkQuestions(state.checks.questions, Object.keys(fields).filter(key => key !== 'disclosure'));
  assert.deepEqual(engine.calls, ['write']);
  const closed = await cli(server.dir, ['build', '-', '--out', 'closed'], letter + answers({ disclosure: '비공개(6)' }));
  assert.equal(closed.code, 0);
  const reading = await readHwpxContent(await readFile(closed.data.hwpx));
  assert.match(JSON.stringify(reading.content), /비공개\(6\)/);
});

test('5.2 only administrative letters get derived questions, and authored question IDs do not get taken over', async t => {
  const { push, api } = await chat(t);
  for (const kind of ['central', 'local', 'education', 'military', 'private', 'public', null]) {
    const lines = ndjson({ ...header, kind }, head, body, { ...foot, phone: complete.phone }, meta, end);
    const { model } = parseModel(lines);
    const result = await makeDocument({ model });
    const expected = ['central', 'local', 'education', 'military'].includes(kind)
      ? Object.keys(fields).filter(key => key !== 'phone') : [];
    checkQuestions(result.questions, expected);
  }
  const lines = ndjson(header, head, para('담당은 [[q:contact.fax]]입니다.'), foot, meta,
    { t: 'question', id: 'contact.fax', label: '담당', ask: '담당 부서는 어디입니까?' }, end);
  const { data } = await push(lines);
  const contact = data.questions.find(q => q.label === '팩스');
  assert.equal(contact.id, 'contact.fax.2');
  await api.answer(data.id, { t: 'answer', id: contact.id, value: complete.phone });
  await api.answer(data.id, answer('fax', '안전과'));
  const saved = parseModel((await api.model(data.id)).lines).model;
  assert.equal(saved.body[0].text, '담당은 안전과입니다.');
  assert.equal(saved.foot.fax, complete.phone);
});

test('5.2 absence is never inferred from whitespace, and saved contact decisions survive a file rebuild', async t => {
  const { push, api, dir } = await chat(t);
  const first = await push(ndjson(header, head, body, { ...foot, address: '  ' }, meta, end));
  checkQuestions(first.data.questions, Object.keys(fields));
  const values = Object.fromEntries(Object.keys(fields).map(key => [key, key === 'disclosure' ? '공개' : '없음']));
  const finished = await push(answers(values), first.data.id);
  assert.equal(finished.data.final, true);
  assert.deepEqual(finished.data.questions, []);
  const saved = await api.model(first.data.id);
  const built = await cli(dir, ['build', '-', '--out', 'again'], saved.lines);
  assert.equal(built.data.final, true);
  assert.equal(built.data.findings.filter(f => f.rule === 'R043' && f.severity === 'info').length, 6);
  const text = JSON.stringify(await pair(await readFile(built.data.hwpx), await readFile(built.data.docx)));
  assert.doesNotMatch(text, /없음|전화|전송|팩스|우편번호/);
  assert.match(text, /공개/);
});

test('5.2 a batch preserves question identity and cannot replace existing contact data or waive disclosure', async t => {
  const { push, api } = await chat(t);
  const lines = ndjson(header, head, para('담당은 [[q:contact.phone]]입니다.'),
    { ...foot, email: complete.email }, { t: 'question', id: 'contact.phone', label: '부서', ask: '담당 부서는 어디입니까?' },
    meta, end);
  const { id, questions } = (await push(lines)).data;
  const phone = questions.find(q => q.label === '전화');
  assert.equal(phone.id, 'contact.phone.2');
  const combined = ndjson(answer('phone', '안전과'), { t: 'answer', id: phone.id, value: complete.phone });
  const saved = await push(combined, id);
  assert.equal(saved.code, 0, saved.message);
  const before = await api.model(id);
  const { model } = parseModel(before.lines);
  assert.equal(model.foot.phone, complete.phone);
  assert.equal(model.body[0].text, '담당은 안전과입니다.');
  for (const wrong of [answer('email', '없음'), answer('sender', '없음'), answer('phone', '없음'),
    answer('disclosure', '없음'), { ...answer('site', '없음'), extra: '무시' }]) {
    const refused = await push(ndjson(wrong), id);
    assert.equal(refused.code, 2);
    assert.equal(refused.data.accepted, 0);
    assert.deepEqual(await api.model(id), before);
  }
  const changed = await push(ndjson({ t: 'doc', kind: 'private' }, answer('fax', '없음')), id);
  assert.equal(changed.code, 2);
  assert.deepEqual(await api.model(id), before);
});

test('5.2 the configured R043 requirement controls questions and omission notices', async () => {
  const { model } = parseModel(letter + ndjson({ t: 'foot', fax: '없음' }));
  const result = await makeDocument({ model, rules: [] });
  assert.deepEqual(result.questions, []);
  assert.ok(!result.findings.some(f => f.rule === 'R043'));
});

function paragraphs(content) {
  const lines = [];
  for (const block of content) {
    if (block.kind === 'p') lines.push(block.text.trim());
    else for (const cell of block.cells) lines.push(...paragraphs(cell.content));
  }
  return lines.filter(Boolean);
}

test('P2 footer: independently omit phone and fax in both outputs, preserving body text and separators', async () => {
  for (const phone of ['없음', complete.phone]) {
    for (const fax of ['없음', complete.phone]) {
      const contact = { ...foot, ...complete, phone, fax, disclosure: publication };
      const { model } = parseModel(ndjson(header, head, para('자료 전송 방법을 안내합니다.'), contact, meta, end));
      const result = await makeDocument({ model });
      assert.equal(result.final, true);
      const hwpx = await readHwpxContent(result.hwpx);
      const docx = await readDocxContent(result.docx);
      assert.ok(compareContent(hwpx, docx).equal);
      const expected = [];
      if (phone !== '없음') expected.push('전화', phone);
      if (fax !== '없음') expected.push('팩스', fax);
      if (expected.length) expected.push('/');
      expected.push(complete.email, '/', '공개');
      for (const { content } of [hwpx, docx]) {
        const lines = paragraphs(content);
        assert.ok(lines.some(line => line.includes('자료 전송 방법을 안내합니다.')));
        assert.ok(lines.includes(complete.site));
        assert.deepEqual(lines.slice(lines.lastIndexOf(complete.site) + 1), expected);
      }
    }
  }
});

test('P2 footer: current and former labels both populate contact.fax, without renaming foot.fax', async t => {
  const { api, push } = await chat(t);
  for (const label of ['전송', '팩스']) {
    const { data } = await push(letter);
    const question = data.questions.find(q => q.id === 'contact.fax');
    assert.equal(question.label, '팩스');
    assert.match(question.ask, /팩스/);
    await api.answer(data.id, answer('fax', label + '번호: ' + complete.phone));
    assert.equal(parseModel((await api.model(data.id)).lines).model.foot.fax, complete.phone);
    await push(ndjson({ t: 'foot', fax: '' }), data.id);
    const updated = await push(ndjson(answer('fax', label + ' 없음')), data.id);
    const info = updated.data.findings.find(f => f.where?.field === 'foot.fax' && f.rule === 'R043');
    assert.equal(info.severity, 'info');
    assert.match(info.message, /팩스/);
    assert.equal(parseModel((await api.model(data.id)).lines).model.foot.fax, '없음');
  }
});
