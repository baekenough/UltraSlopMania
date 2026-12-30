import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { goldenDocuments, run, sandbox } from '../golden/helpers.mjs';
import { mix } from './mix.mjs';

test('mixed texts carry no origin, and the key stays outside the folder of the reader', async t => {
  const box = sandbox(t);
  const chosen = goldenDocuments().filter(({ name }) => !name.startsWith('form-')).slice(0, 8);
  const list = [];
  for (const [i, { name, model }] of chosen.entries()) {
    const { result } = await run(box, 'build', model, '--out', 'in', '--name', name);
    writeFileSync(join(box.folder, `${name}.txt`), '요청 ' + i);
    const { type } = JSON.parse(readFileSync(model, 'utf8').split('\n')[0]);
    list.push({ file: result.hwpx, request: `${name}.txt`, type, way: ['claude', 'codex', 'chat'][i % 3] });
  }
  const path = join(box.folder, 'list.json');
  const out = join(box.folder, 'reading');
  const people = [1, 2, 3, 4].map(n => {
    writeFileSync(join(box.folder, `p${n}.txt`), `시험기관은 자리 ${n}개를 채우는 글을 넣습니다. `.repeat(6));
    writeFileSync(join(box.folder, `q${n}.txt`), '시험기관 요청');
    return { file: `p${n}.txt`, request: `q${n}.txt`, type: 'press', way: 'people', replace: { 시험기관: '가온시' } };
  });
  writeFileSync(path, JSON.stringify([...list.slice(1), ...people]));
  await assert.rejects(mix(path, out), /at least 8/);
  assert.ok(!existsSync(out));

  writeFileSync(path, JSON.stringify([...list, ...people.slice(1)]));
  await assert.rejects(mix(path, out), /at least 4 texts written by people/);
  writeFileSync(path, JSON.stringify([...list, ...people]));
  assert.equal(await mix(path, out), 12);
  assert.deepEqual(readdirSync(out).sort(), ['key.json', 'reader']);
  const key = JSON.parse(readFileSync(join(out, 'key.json'), 'utf8'));
  assert.equal(new Set(key.map(entry => entry.origin)).size, 12);
  assert.equal(key.filter(entry => entry.way === 'people').length, 4);
  const form = readFileSync(join(out, 'reader/reading-form.md'), 'utf8');
  for (const { number, origin, way } of key) {
    const text = readFileSync(join(out, 'reader/documents', `${number}.txt`), 'utf8');
    assert.doesNotMatch(text, /시험기관/);
    assert.match(text, /^\[요청\]\n[^]+\n\n\[본문\]\n[^]{80}/);
    assert.ok(!text.includes(origin) && !new RegExp(`\\b(?:${way}|S\\d\\d|R\\d{3})\\b`).test(text), number);
    assert.ok(form.includes(`| ${number} |`));
  }
  assert.doesNotMatch(form, /claude|codex|chat|people|key/i);
  await assert.rejects(mix(path, out), /EEXIST/);
});
