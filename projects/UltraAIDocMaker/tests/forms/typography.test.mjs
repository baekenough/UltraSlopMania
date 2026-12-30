import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { values, bodies } from '../maps/c/samples.mjs';
import { children, addressKey, inspectMap, parallelColumns } from '../../skills/ultra-ai-doc-maker/lib/forms/map.mjs';
import { fillForm } from '../../skills/ultra-ai-doc-maker/lib/forms/fill.mjs';
import { formLayout } from '../../skills/ultra-ai-doc-maker/lib/forms/guard.mjs';
import { openHwpx } from '../../skills/ultra-ai-doc-maker/lib/hwpx/package.mjs';
import { distributed } from './helpers.mjs';

const read = async file => JSON.parse(await readFile(new URL(file, import.meta.url), 'utf8'));
const a = await read('../maps/a/values.json');
const b = await read('../maps/b/examples.json');
const maps = new URL('../../skills/ultra-ai-doc-maker/data/maps/', import.meta.url);

function sample(map) {
  const id = map.form;
  if (a[id]) return a[id];
  if (values[id]) return { values: values[id], body: bodies[id] ?? [] };
  const input = { values: {}, body: [] };
  for (const field of map.fields) {
    if (field.kind === 'human') continue;
    const value = b[id].fields[field.key][1];
    if (field.kind === 'body') input.body = value.map(text => ({ t: 'para', text }));
    else input.values[field.key] = value;
  }
  return input;
}

const nodes = (p, tag) => Array.from(p.getElementsByTagNameNS('*', tag));
const size = (p, heights) => {
  const runs = children(p, 'run');
  const text = runs.filter(run => children(run, 't').some(t => t.textContent.trim()));
  const chosen = text.length ? text : runs;
  return Math.max(...chosen.map(r => heights.get(r.getAttribute('charPrIDRef'))));
};

function nearby(place, places, heights) {
  const at = place.at;
  const rank = other => at.table === undefined ? Math.abs(other.paragraph - at.paragraph) :
    Math.abs(other.row - at.row) * 10 + Math.abs(other.col - at.col) * 2 + Math.abs(other.p - at.p);
  const sizes = [...places.values()].filter(p => p && p !== place && p.unit?.p && p.text.trim() &&
    !p.readOnly && p.at.table === at.table && p.at.section === at.section &&
    !p.approved?.some(f => f.action === 'omit') && !/^(?:※|■|￭|\d+\s*(?:㎜|mm)×)/u.test(p.text.trim()))
    .sort((x, y) => rank(x.at) - rank(y.at)).slice(0, 3)
    .map(p => size(p.unit.p, heights)).sort((x, y) => x - y);
  return sizes[Math.floor(sizes.length / 2)];
}

test('fix5.1 all distributed fields and added paragraphs use the prepared or surrounding print size', async t => {
  const counts = { maps: 0, fields: 0, manual: 0, bodies: 0, pages: 0, adjusted: 0 };
  const sizes = [];
  const parallel = [];
  for (const name of (await readdir(maps)).filter(n => n.endsWith('.json')).sort()) {
    const map = await read(new URL(name, maps));
    const id = map.form;
    const { hwpx } = await distributed(id);
    const { pkg, index, places } = await inspectMap(hwpx, map);
    for (const pair of parallelColumns(places)) parallel.push([id, pair.labels.filter(Boolean).length]);
    const source = formLayout(pkg, index);
    const result = await fillForm({ hwpx, map, ...sample(map) });
    const output = await openHwpx(result.bytes);
    const after = formLayout(output);
    const ps = output.names().filter(n => /^Contents\/section\d+\.xml$/u.test(n)).sort()
      .flatMap(n => nodes(output.xml(n), 'p'));
    const heights = new Map(nodes(output.xml('Contents/header.xml'), 'charPr')
      .map(c => [c.getAttribute('id'), Number(c.getAttribute('height')) / 100]));
    const body = result.changes.find(c => c.action === 'body');
    const pos = body && source.positions.get(addressKey(body.at));
    const extra = body ? body.text.length - 1 : 0;
    const skipped = body ? Math.min(extra, places.get(addressKey(body.at)).review?.continuation ?? 0) +
      Number(!!body.extraBlank) : 0;
    const inserted = body && pos.p + pos.children + 1;
    for (const field of map.fields) {
      const key = addressKey(field.at);
      const place = places.get(key);
      const anchor = source.positions.get(key).p;
      const p = ps[anchor + (pos && anchor >= inserted ? extra - skipped : 0)];
      const before = size(place.unit.p, heights);
      const actual = size(p, heights);
      const local = nearby(place, places, heights);
      const label = id + ' ' + field.key;
      assert.ok(actual > 0 && Number.isFinite(actual), label);
      counts.fields++;
      if (field.kind === 'human') {
        assert.equal(actual, before, label);
        counts.manual++;
      }
      if (field.kind === 'body') {
        counts.bodies++;
        sizes.push(id + '=' + actual);
        for (let i = 0; i < extra; i++) {
          const line = ps[inserted + i];
          const style = after.styles.get(line.getAttribute('paraPrIDRef'));
          assert.equal(nodes(style, 'breakSetting')[0].getAttribute('breakNonLatinWord'), 'BREAK_WORD', label);
          assert.equal(size(line, heights), actual, label);
        }
      }
      if (before !== actual) {
        counts.adjusted++;
        // A larger run inside the sample can disappear (stars and dummy
        // dates). The replacement must still match the printed text.
        assert.ok(actual > before || (field.action === 'swap' && actual === local), label + ' became smaller');
      }
      // A header, subtitle or printed contact line can have its own smaller
      // font. An empty anchor is where spacer styles are dangerous.
      if (!place.text.trim() && local && field.kind !== 'human') {
        assert.ok(actual >= local * 0.75, label + ' ' + actual + ' vs ' + local);
      }
      if (id === 'F0620' && field.kind === 'body') assert.equal(actual, 12);
    }
    assert.ok(result.pages.ok, id + ' ' + result.pages.reasons.join());
    counts.pages += result.pages.pages;
    counts.maps++;
  }
  assert.equal(counts.maps, 26);
  assert.deepEqual(parallel, [['F0745', 7]]);
  t.diagnostic(JSON.stringify(counts));
  t.diagnostic(sizes.join(' '));
});
