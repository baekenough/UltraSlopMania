import test from 'node:test';
import assert from 'node:assert/strict';
import { documentRules, makeDocument } from '../../skills/ultra-ai-doc-maker/lib/make.mjs';
import { parseModel } from '../../skills/ultra-ai-doc-maker/lib/core/parse.mjs';
import { INSTITUTION_KINDS } from '../../skills/ultra-ai-doc-maker/lib/core/constants.mjs';
import { normaliseModel } from '../../skills/ultra-ai-doc-maker/lib/core/normalise.mjs';
import { checkModel } from '../../skills/ultra-ai-doc-maker/lib/rules/engine.mjs';
import { writeState } from '../../skills/ultra-ai-doc-maker/lib/server/state.mjs';
import { contextFrom } from '../../skills/ultra-ai-doc-maker/ui/content.mjs';
import { cli, header, host, meta, ndjson, para, setup, transport, until } from './helpers.mjs';
import { pageClient, pageState } from './page.mjs';
import { writer } from './stubs/engine.mjs';

const end = { t: 'end' };
const date = '2027년 4월 9일';
const notation = para(date + ' 15시 10분에 5,000원을 냅니다.');
const draft = [
  { ...header, title: '[[q:where]] 운영 계획' }, notation,
  para('[[q:where]] 안내[[q:keep]]', 'keep'), para('삭제할 문단', 'remove'),
  para('[[q:remove]] 검토', 'last'),
  { t: 'question', id: 'where', label: '부서', ask: '어느 부서입니까?' },
  { t: 'question', id: 'keep', label: '비고', ask: '비고가 있습니까?' },
  { t: 'question', id: 'remove', label: '담당', ask: '어디서 검토합니까?' }, meta,
];
const changes = [
  { t: 'doc', kind: 'local' },
  { t: 'answer', id: 'where', value: '안전과' },
  { t: 'del', id: 'keep', target: 'question' },
  { t: 'del', id: 'remove', target: 'block' },
  { t: 'answer', id: 'remove', value: '총무과' }, end,
];

function checkFindings(findings) {
  for (const rule of ['R012', 'R015', 'R017', 'institution-kind']) {
    const hits = findings.filter(hit => hit.rule === rule);
    assert.equal(hits.length, 1, rule);
    assert.equal(hits[0].severity, rule === 'R017' ? 'info' : 'warning', rule);
    if (rule === 'R017') {
      assert.equal(hits[0].group, 'help');
      assert.equal(hits[0].suggest, null);
    }
    if (rule === 'institution-kind') {
      assert.match(hits[0].message, /지방자치단체/);
      assert.doesNotMatch(hits[0].message, /[a-z]/i);
      assert.deepEqual(hits[0].choices, Object.entries(INSTITUTION_KINDS).map(([code, label]) => ({ code, label })));
    } else {
      assert.equal(hits[0].where.block, 'b1');
      assert.ok(hits[0].text && hits[0].source?.name);
    }
  }
}

test('P1 warnings replace lower severity checks at the same block, field and table cell only', async () => {
  const rules = documentRules();
  const table = { t: 'table', id: 'dates', head: ['날짜', '예정일'], rows: [[date, date]] };
  const { model } = parseModel(ndjson({ ...header, title: date }, notation, table, meta, end));
  const issues = normaliseModel(model, rules).issues;
  const checked = checkModel(model, { rules });
  assert.equal(issues.find(i => i.rule === 'R012').severity, 'warning');
  assert.equal(checked.find(i => i.rule === 'R012').severity, 'info');
  const { findings } = await makeDocument({ model, rules });
  const dates = findings.filter(item => item.rule === 'R012');
  assert.equal(dates.length, 4);
  assert.ok(dates.every(item => item.severity === 'warning' && item.text === date));
  assert.equal(dates.filter(item => item.where.block === 'b1').length, 1);
  assert.equal(dates.filter(item => item.where.field === 'title').length, 1);
  assert.equal(new Set(dates.filter(i => i.where.block === 'dates').map(i => i.where.path)).size, 2);
});

test('P1 warnings cannot downgrade an error or permit a final document', async () => {
  const { model } = parseModel(ndjson(header, notation, meta, end));
  const rule = documentRules().find(item => item.id === 'R012');
  const rules = [{ ...rule, scope: [], severity: 'error' }];
  assert.equal(normaliseModel(model, rules).issues.find(i => i.rule === 'R012').severity, 'warning');
  const result = await makeDocument({ model, rules });
  const hits = result.findings.filter(hit => hit.rule === 'R012');
  assert.deepEqual(hits.map(hit => hit.severity), ['error']);
  assert.equal(result.final, false);
  assert.ok(result.reasons.includes(hits[0].message));
});

async function verifyPage(api, id) {
  const state = await pageState(api);
  assert.equal(state.id, id);
  assert.equal(state.status, 'done');
  assert.deepEqual(state.checks.questions, []);
  assert.ok(!state.checks.findings.some(hit => hit.rule === 'institution-kind'));
  const { rev, lines } = await api.model(id);
  assert.equal(rev, state.rev);
  const saved = contextFrom(lines);
  assert.equal(saved.header.institution.kind, 'local');
  assert.equal(saved.header.institution.name, '가온시');
  assert.equal(saved.header.title, '안전과 운영 계획');
  assert.equal(state.header.title, saved.header.title);
  assert.doesNotMatch(lines, /\[\[q:|삭제할 문단/);
  for (const blocks of [saved.blocks, state.blocks]) {
    assert.equal(blocks.get('keep'), '안전과 안내');
    assert.equal(blocks.get('last'), '총무과 검토');
    assert.ok(!blocks.has('remove'));
  }
  const content = await api.content(id);
  assert.equal(content.rev, rev);
  assert.match(JSON.stringify(content.content), /총무과 검토/);
}

test('push and page replay agree on warnings, amount guidance, answer, both del targets and a later doc.kind', async t => {
  const server = await setup(t);
  await writeState({
    url: 'http://' + host + '/', port: 4220, instanceId: 'test', pid: process.pid,
    startedAt: 1, token: server.token,
  }, server.env);
  const api = await pageClient(server);
  const request = transport(server.app.handler);
  const push = (id, ...lines) => cli(server.dir, ['push', '-', '--final', ...(id ? ['--doc', id] : [])],
    ndjson(...lines), { request });
  const first = await push(null, ...draft, end);
  assert.equal(first.code, 0, first.message);
  const { id } = first.data;
  checkFindings(first.data.findings);
  checkFindings((await pageState(api)).checks.findings);
  const before = await api.model(id);
  const conflict = await push(id, changes[1], { ...header, institution: { name: '가온시', kind: 'local', id: null }, kind: 'private' });
  assert.equal(conflict.data.refused[0].reason, 'kind-conflict');
  assert.deepEqual(await api.model(id), before);
  const corrected = await push(id, ...changes);
  assert.equal(corrected.code, 0, corrected.message);
  assert.equal(corrected.data.accepted, changes.length);
  await verifyPage(api, id);
});

test('page POST /api/docs accepts P1 lines from the writer and keeps the token-only correction route', async t => {
  const engine = writer(ndjson(...draft, ...changes), null);
  const server = await setup(t, { engine, edit: false });
  const api = await pageClient(server);
  const stream = await server.get('/api/events', await server.session());
  const { id } = await api.submit({ request: '운영 계획', institution: '가온시', type: 'report' });
  await until(() => ['doc.done', 'doc.error'].includes(stream.events().at(-1)?.type));
  const denied = await server.post('/api/docs/' + id + '/lines?final=1', ndjson(...changes), await server.session());
  assert.equal(denied.status, 403);
  await verifyPage(api, id);
});
