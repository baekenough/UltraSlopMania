import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, symlink, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildPrompt, buildEditPrompt } from '../../skills/ultra-ai-doc-maker/lib/engines/prompts.mjs';
import { parseModel } from '../../skills/ultra-ai-doc-maker/lib/core/parse.mjs';
import { validateModel } from '../../skills/ultra-ai-doc-maker/lib/core/model.mjs';
import { collect, edit, edited, fixture, request, written } from './fakes.mjs';

async function sourceFolder(t) {
  const dir = await mkdtemp(join(tmpdir(), 'uadm-instructions-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function withSources(t, env, sources) {
  return fixture(t, 'codex', {
    env,
    rpc({ call, msg, reply }) {
      if (msg.method !== 'thread/start') return;
      const thread = { id: 'thread-' + call.ordinal };
      reply({ thread, instructionSources: sources(call.ordinal) });
      return true;
    },
  });
}

test('Fix 1.1 · global instructions produce a path-free notice and permit every stage', async t => {
  const root = await sourceFolder(t);
  for (const env of [{ CODEX_HOME: join(root, 'custom') }, { HOME: root }]) {
    const home = env.CODEX_HOME ?? join(env.HOME, '.codex');
    await mkdir(home);
    await writeFile(join(home, 'AGENTS.md'), 'sample text');
    const { engine, checks } = withSources(t, env, () => [join(home, 'AGENTS.md')]);
    await engine.start();
    assert.match(engine.notice, /Codex.*전역.*지침/);
    assert.equal(await collect(engine), written);
    assert.equal(await collect(engine, 'edit'), edited);
    assert.doesNotMatch(JSON.stringify([engine, checks]), /sample|AGENTS\.md|uadm-instructions-/);
  }
  const plain = withSources(t, { HOME: root }, () => []);
  await plain.engine.start();
  assert.equal(plain.engine.notice, null);
});

test('Fix 1.1 · outside instruction sources block preflight, writing or editing before user text', async t => {
  const root = await sourceFolder(t);
  const home = join(root, '.codex');
  await mkdir(home);
  await writeFile(join(home, 'AGENTS.md'), 'sample text');
  for (const [stage, file] of [
    ['start', home + '-backup/AGENTS.md'],
    ['write', home + '/../project/AGENTS.md'],
    ['edit', join(root, 'project/AGENTS.md')],
  ]) {
    const { engine, messages, checks, calls } = withSources(t, { CODEX_HOME: home }, n =>
      n === (stage === 'start' ? 1 : 2) ? [home + '/AGENTS.md', file] : []);
    if (stage !== 'start') await engine.start();
    await assert.rejects(stage === 'start' ? engine.start() : collect(engine, stage),
      error => error.code === 'engine-isolation' && !error.message.includes(root));
    assert.equal(messages('turn/start').length, 0);
    assert.equal(calls.length, stage === 'start' ? 1 : 2);
    assert.doesNotMatch(JSON.stringify([engine, checks]), /sample|AGENTS\.md|uadm-instructions-/);
  }
});

test('Fix 1.1 · a symlink under Codex home cannot admit instructions from a project', async t => {
  const root = await sourceFolder(t);
  const home = join(root, 'custom');
  await mkdir(home);
  const outside = join(root, 'project.md');
  const alias = join(home, 'AGENTS.md');
  await writeFile(outside, 'sample text');
  await symlink(outside, alias);
  const { engine, messages } = withSources(t, { CODEX_HOME: home }, () => [alias]);
  await assert.rejects(engine.start(), { code: 'engine-isolation' });
  assert.equal(messages('turn/start').length, 0);
});

test('Fix 1.2 · Codex limits extra tools, skills, project instructions and environment on every process', async t => {
  const { engine, calls } = fixture(t, 'codex');
  await engine.start();
  await collect(engine);
  await collect(engine, 'edit');
  for (const { args } of calls) {
    const values = flag => args.filter((_, i) => args[i - 1] === flag);
    for (const feature of ['multi_agent', 'goals']) assert.ok(values('--disable').includes(feature), feature);
    for (const setting of ['include_environment_context=false',
      'skills.include_instructions=false', 'project_doc_max_bytes=0', 'project_doc_fallback_filenames=[]']) {
      assert.ok(values('-c').includes(setting), setting);
    }
  }
});

test('Fix 1.3 · editing explains rejection and uses keep for an unsafe or unchanged correction', () => {
  const { system } = buildEditPrompt(edit);
  assert.ok(system.includes('추진합니다'));
  assert.ok(/reject.*(?:name|number)/i.test(system));
  for (const phrase of ['numbers', 'dates', 'citations', 'negation', 'degree of certainty', 'new finding']) {
    assert.ok(system.includes(phrase), phrase);
  }
  assert.ok(/unchanged.*keep/i.test(system));
});

test('Fix 1.4 · a missing letter sender has an empty slot, one candidate question and a matched token', () => {
  const { system } = buildPrompt(request);
  assert.ok(system.includes('발신 명의'));
  assert.ok(/public institution.*head/i.test(system));
  assert.ok(/exactly one.*question/i.test(system));
  const rows = Array.from(system.matchAll(/\{"t":"(?:foot|note|question)"[^{}\n]*\}/g), match => JSON.parse(match[0]));
  const sender = rows.filter(row => row.sender === '' || row.text === '[[q:sender]]' || row.id === 'sender');
  assert.equal(sender.length, 3);
  assert.equal(sender.find(row => row.t === 'foot').sender, '');
  assert.match(sender.find(row => row.t === 'question').ask, /가온시장.*\?/);
  const lines = [{ t: 'doc', type: 'letter', title: '안내', institution: '가온시' }, ...sender, { t: 'end' }];
  const { model, refused } = parseModel(lines.map(line => JSON.stringify(line)).join('\n'));
  assert.deepEqual(refused, []);
  assert.deepEqual(validateModel(model), []);
  assert.equal(model.foot.sender, '');
  assert.equal(model.questions.length, 1);
});

test('Fix 1.5 · only matching writer instructions reach the model, one short line per rule', () => {
  const base = { group: 'rule', scope: ['local'], types: ['letter'], title: 'excluded' };
  const rules = [
    { ...base, id: 'R010', text: '낯선 약어를\n  풀어 씁니다.' },
    { ...base, id: 'R037', text: '인용할 문서의 제목을 확인합니다.' },
    { ...base, id: 'R063', text: 'excluded' },
    { ...base, id: 'R045', text: 'excluded' },
    { ...base, id: 'R031', text: 'excluded', types: ['internal'] },
    { ...base, id: 'R074', text: 'excluded', scope: ['election'] },
    { ...base, id: 'R082', text: 'excluded', institutions: ['해든군'] },
    { ...base, id: 'S01', text: 'excluded', group: 'style' },
  ];
  const institution = { id: null, name: '가온시', kind: 'local' };
  const { prompt } = buildPrompt({ ...request, institution, rules });
  assert.ok(!prompt.includes('excluded'));
  assert.deepEqual(JSON.parse(prompt.split('\n')[1]).rules, [
    'R010 낯선 약어를 풀어 씁니다.', 'R037 인용할 문서의 제목을 확인합니다.',
  ]);
});

test('Fix 1.6 · a report begins with findings or a decision, never an addressee label', () => {
  const { system } = buildPrompt({ ...request, type: 'report' });
  assert.ok(/first paragraph.*(?:finding|result).*decision/i.test(system));
  assert.ok(/never.*보고 대상: 이사장/i.test(system));
});
