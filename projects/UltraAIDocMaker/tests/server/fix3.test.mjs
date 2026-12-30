import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseModel } from '../../skills/ultra-ai-doc-maker/lib/core/parse.mjs';
import { INSTITUTION_KINDS } from '../../skills/ultra-ai-doc-maker/lib/core/constants.mjs';
import { checkFormInstitution, makeDocument } from '../../skills/ultra-ai-doc-maker/lib/make.mjs';
import { openHwpx } from '../../skills/ultra-ai-doc-maker/lib/hwpx/package.mjs';
import { readHwpxContent } from '../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs';
import { readDocxContent } from '../../skills/ultra-ai-doc-maker/lib/docx/content.mjs';
import { compareContent } from '../../skills/ultra-ai-doc-maker/lib/docx/parity.mjs';
import { readCatalogue } from '../../skills/ultra-ai-doc-maker/lib/forms/catalog.mjs';
import { writeState } from '../../skills/ultra-ai-doc-maker/lib/server/state.mjs';
import { cli, documentBytes, envFor, header, host, ndjson, setup, temp, transport } from './helpers.mjs';

const sample = (name, file = 'model.ndjson') => readFile(new URL('../golden/form-' + name + '/' + file, import.meta.url), 'utf8');
const end = { t: 'end' };

test('R003: all three filled golden forms keep the model properties in both files and are final', async t => {
  const env = envFor(await temp(t));
  for (const name of ['draft-road', 'handover', 'trip-report']) {
    const { model, refused } = parseModel(await sample(name));
    const expected = JSON.parse(await sample(name, 'expected.json'));
    assert.deepEqual(refused, []);
    const result = await makeDocument({ model, env, allowOtherInstitution: name === 'trip-report' });
    const hwpx = await readHwpxContent(result.hwpx);
    const docx = await readDocxContent(result.docx);
    assert.deepEqual(hwpx.properties, model.meta, name);
    assert.deepEqual(docx.properties, model.meta, name);
    assert.ok(compareContent(hwpx, docx).equal);
    assert.ok(!result.findings.some(f => f.rule === 'R003'));
    assert.equal(result.final, true, name + ' ' + result.reasons.join(' '));
    assert.deepEqual(result.human.map(f => f.label), expected.human);
  }
});

test('R003: user template metadata is replaced, not duplicated or used to fill in missing answers', async t => {
  const dir = await temp(t);
  const original = await documentBytes();
  await writeFile(join(dir, '원본.hwpx'), original);
  const proposal = await cli(dir, ['forms', 'analyse', '원본.hwpx', '--out', 'map.json']);
  const form = proposal.data.untrusted.map.form;
  const confirm = await cli(dir, ['forms', 'confirm', 'map.json', '--form', form]);
  assert.equal(confirm.code, 0);
  const doc = { ...header, type: 'form', form, kind: 'local' };
  const meta = { summary: '시설 <점검> & 보수', keywords: ['시설', '점검', '가온시'] };
  const build = async values => {
    const { model } = parseModel(ndjson(doc, { t: 'meta', ...values }, end));
    return makeDocument({ model, env: envFor(dir) });
  };
  const result = await build(meta);
  const reading = await readHwpxContent(result.hwpx);
  assert.deepEqual(reading.properties, meta);
  assert.deepEqual(reading.content, (await readHwpxContent(original)).content);
  assert.deepEqual((await readDocxContent(result.docx)).properties, meta);
  const hpf = (await openHwpx(result.hwpx)).xml('Contents/content.hpf');
  const props = Array.from(hpf.getElementsByTagNameNS('*', 'meta'));
  for (const key of ['description', 'keyword']) {
    assert.equal(props.filter(node => node.getAttribute('name') === key).length, 1);
  }
  const missing = await build({});
  assert.deepEqual((await readHwpxContent(missing.hwpx)).properties, { summary: '', keywords: [] });
  assert.equal(missing.final, false);
  assert.equal(missing.findings.filter(item => item.rule === 'R003').length, 2);
  assert.deepEqual(await readFile(join(dir, '원본.hwpx')), Buffer.from(original));
});

test('push, edit, retry and refusal return human and final for the version they describe', async t => {
  const { app, env, dir, token, get } = await setup(t);
  await writeState({ url: 'http://' + host + '/', port: 4220, instanceId: 'test', pid: process.pid,
    startedAt: 1, token }, env);
  const request = transport(app.handler);
  const push = (args, text) => cli(dir, ['push', '-', ...args], text, { request });
  const first = await push([], await sample('handover'));
  assert.deepEqual([first.data.final, first.data.human], [false, []]);
  const id = first.data.id;
  const args = ['--doc', id, '--final'];
  const finished = await push(args, '');
  const expected = JSON.parse(await sample('handover', 'expected.json'));
  const { human, final } = finished.data;
  assert.equal(final, true);
  assert.deepEqual(human.map(f => f.label), expected.human);
  const stream = await get('/api/events');
  assert.deepEqual(stream.events().filter(e => e.type === 'checks').at(-1).data.human, human);
  const part = (await get('/api/docs/' + id + '/prose?portion=1')).data();
  const edited = await push(['--doc', id, '--edit'], ndjson({ t: 'done', portion: 1, read: part.places.length }));
  assert.equal(edited.data.wording.state, 'checked');
  const invalid = await push(args, 'bad\n');
  const retry = await push(args, '');
  assert.equal(invalid.code, 2);
  for (const result of [edited, invalid, retry]) {
    assert.deepEqual([result.data.final, result.data.human], [true, human]);
  }
  const draft = await push(args, ndjson({ t: 'meta', summary: '' }));
  assert.deepEqual([draft.data.final, draft.data.human], [false, human]);
  assert.ok(draft.data.findings.some(f => f.rule === 'R003'));
});

test('sharedKinds is restricted to the four confirmed kinds, even on name matches and subsequent corrections', async t => {
  const entries = await readCatalogue();
  const restricted = entries.filter(entry => entry.sharedKinds);
  const allowed = ['central', 'local', 'education', 'military'];
  const ids = Array.from({ length: 15 }, (_, i) => 'F0' + (619 + i));
  assert.deepEqual(restricted.map(entry => entry.id), ids);
  for (const entry of restricted) {
    assert.deepEqual(entry.sharedKinds, allowed);
    for (const kind of [...Object.keys(INSTITUTION_KINDS), null]) {
      const institution = { name: '가온시', kind };
      const check = () => checkFormInstitution(entry, institution);
      if (allowed.includes(kind)) assert.doesNotThrow(check);
      else assert.throws(check, { code: 'map-mismatch' });
      assert.doesNotThrow(() => checkFormInstitution(entry, institution, true));
    }
  }
  const { start, get, post } = await setup(t);
  const lookup = (await get('/api/forms?q=F0633')).data().find(e => e.id === 'F0633');
  assert.deepEqual(lookup.sharedKinds, allowed);
  assert.throws(() => checkFormInstitution(lookup, { name: lookup.institution, kind: 'private' }), { code: 'map-mismatch' });
  const base = '/api/docs/' + await start() + '/';
  const path = base + 'lines?final=1';
  assert.equal((await post(path, await sample('handover'))).data().final, true);
  for (const kind of ['public', 'private']) {
    const reply = await post(path, ndjson({ t: 'doc', kind }));
    assert.equal(reply.data().error.code, 'map-mismatch');
    assert.equal(parseModel((await get(base + 'model.ndjson')).text()).model.institution.kind, 'local');
  }
  const confirmed = await post(path + '&allowOtherInstitution=1', ndjson({ t: 'doc', kind: 'public' }));
  assert.equal(confirmed.status, 200);
  assert.equal((await post(path, ndjson({ t: 'doc', kind: 'private' }))).data().error.code, 'map-mismatch');
  const shared = entries.find(entry => entry.id === 'F1172');
  assert.doesNotThrow(() => checkFormInstitution(shared, { name: '해든군', kind: 'private' }));
});
