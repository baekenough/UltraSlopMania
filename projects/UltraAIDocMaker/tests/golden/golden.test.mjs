import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { DOC_TYPES } from '../../skills/ultra-ai-doc-maker/lib/core/constants.mjs';
import { readDocxContent } from '../../skills/ultra-ai-doc-maker/lib/docx/content.mjs';
import { compareContent } from '../../skills/ultra-ai-doc-maker/lib/docx/parity.mjs';
import { readHwpxContent } from '../../skills/ultra-ai-doc-maker/lib/hwpx/content.mjs';
import { buildEdited, goldenDocuments, linesOf, pagesOf, run, sandbox } from './helpers.mjs';

const documents = goldenDocuments();
const short = finding => `${finding.rule} ${finding.where.block ?? finding.where.field ?? finding.where.path} ${finding.text}`;
const checked = result => result.findings.filter(finding => ['rule', 'style'].includes(finding.group));

test('the set covers every type, three forms, two drafts and two pairs before and after editing', () => {
  const types = documents.map(({ model }) => JSON.parse(readFileSync(model, 'utf8').split('\n')[0]).type);
  assert.deepEqual([...new Set(types)].sort(), Object.keys(DOC_TYPES).sort());
  assert.ok(types.filter(type => type === 'form').length >= 3);
  assert.ok(documents.filter(({ edits }) => !edits).length >= 12);
  assert.equal(documents.filter(({ edits }) => edits).length, 2);
  assert.equal(documents.filter(({ expected }) => !expected.final).length, 2);
});

for (const { name, model, edits, expected } of documents) {
  test(name, async t => {
    const box = sandbox(t);
    const args = [model, '--out', join(box.folder, 'out'), '--name', name,
      ...(expected.otherInstitution ? ['--allow-other-institution'] : [])];
    const { code, result } = edits ? (await buildEdited(box, edits, args)).last : await run(box, 'build', ...args);
    assert.equal(code, 0);
    const hwpx = readFileSync(result.hwpx);
    const reading = await readHwpxContent(hwpx);

    await t.test('A10: both files hold the same text and tables', async () => {
      assert.ok(result.docx, 'no DOCX was made');
      assert.equal(compareContent(reading, await readDocxContent(readFileSync(result.docx))).equal, true);
    });
    await t.test('text and pages', async () => {
      const lines = linesOf(reading.content);
      if (expected.content) assert.deepEqual(lines, expected.content);
      else for (const line of expected.contains) assert.ok(lines.includes(line), `missing: ${line}`);
      assert.equal(await pagesOf(hwpx), expected.pages);
    });
    await t.test('A12: no finding of the groups rule and style', () => {
      assert.deepEqual(checked(result).map(short), expected.findings);
    });
    await t.test('draft or final, and why', () => {
      assert.deepEqual(result.reasons, expected.reasons);
      assert.equal(result.final, expected.final);
    });
    await t.test('places for people', () => {
      assert.deepEqual(result.human.map(place => place.label), expected.human);
    });
    if (expected.otherInstitution) await t.test('the form of another institution needs a clear yes', async () => {
      const refused = await run(box, 'build', model, '--out', join(box.folder, 'refused'));
      assert.deepEqual([refused.code, refused.result.error.code], [7, 'map-mismatch']);
    });
    if (edits) await t.test('A21: the style findings are gone after one reading of the whole text', async () => {
      const before = await run(box, 'build', model, '--out', join(box.folder, 'out'), '--name', 'before');
      assert.ok(before.result.places.length >= 2);
      assert.deepEqual(before.result.places.map(place => place.at), expected.edited);
      assert.equal(before.result.wording.state, 'unchecked');
      const { places, state } = result.wording;
      assert.deepEqual([state, result.wording.read, places], ['checked', before.result.wording.places, before.result.wording.places]);
      assert.deepEqual(result.edited.map(edit => edit.at), expected.edited);
      assert.deepEqual(result.rejected, []);
      assert.deepEqual(result.places, []);
    });
  });
}
