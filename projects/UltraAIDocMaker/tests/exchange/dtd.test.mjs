import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { entities, models } from '../../skills/ultra-ai-doc-maker/lib/exchange/models.mjs';
import { readExchange } from '../../skills/ultra-ai-doc-maker/lib/exchange/read.mjs';
import { checkStructure } from '../../skills/ultra-ai-doc-maker/lib/exchange/check.mjs';
import { pack, exchangepack, pubdoc, images } from './fixtures.mjs';

const dir = new URL('../../skills/ultra-ai-doc-maker/data/exchange/', import.meta.url);
const source = file => readFileSync(new URL(file, dir), 'utf8');

// Independent, test-only reader for these trusted declarations. Expand the
// module locally and never follow a PUBLIC or SYSTEM identifier.
function declarations(kind) {
  let text = source(kind + '.dtd');
  if (kind === 'pubdoc') text = text.replace('%xhtml4pubdoc.mod;', source('xhtml4pubdoc.mod'));
  const params = new Map();
  const expand = line => line.replace(/%([\w.]+);/g, (_, name) => {
    assert.ok(params.has(name), name);
    return params.get(name);
  });
  text = text.replace(/<!--[\s\S]*?-->/g, '');
  for (const [, name, raw] of text.matchAll(/<!ENTITY\s+%\s+(\w+)\s+"([^"]+)"/g)) {
    params.set(name, expand(raw));
  }
  const elements = {};
  const attributes = {};
  for (const [, name, raw] of text.matchAll(/<!ELEMENT\s+([\w-]+)\s+([^>]+)>/g)) {
    assert.ok(!Object.hasOwn(elements, name));
    elements[name] = expand(raw).replace(/\s/g, '');
  }
  for (const [, name, raw] of text.matchAll(/<!ATTLIST\s+([\w-]+)\s+([^>]+)>/g)) {
    const fields = attributes[name] ??= {};
    let body = expand(raw).trim();
    while (body) {
      const match = /^([\w-]+)\s+(\w+|\([^)]+\))\s+(#\w+|"[^"]*")/.exec(body);
      assert.ok(match, body);
      const [all, key, type, mode] = match;
      assert.ok(!Object.hasOwn(fields, key));
      fields[key] = type.replace(/\s/g, '') + ' ' + mode;
      body = body.slice(all.length).trim();
    }
  }
  return { elements, attributes };
}

const fixtures = { pack, exchangepack, pubdoc: images };
const dtd = {};
for (const [kind, xml] of Object.entries(fixtures)) {
  const model = dtd[kind] = declarations(kind);
  test('A19 ' + kind + ' matches all declarations and defaults', () => {
    assert.deepEqual(models[kind], model);
  });

  for (const name of Object.keys(model.elements)) {
    test('A19 ' + kind + ' rejects illegal children of ' + name, () => {
      // position is declared but unreachable from the pubdoc root.
      const input = name === 'position' ? xml.replace('</head>', '<position/></head>') : xml;
      const tag = new RegExp('<' + name + '(?=[\\s/>])[^>]*>').exec(input)?.[0];
      assert.ok(tag, name);
      const broken = tag.endsWith('/>')
        ? tag.slice(0, -2) + '><invalid/></' + name + '>'
        : tag + '<invalid/>';
      const result = readExchange(Buffer.from(input.replace(tag, broken)));
      assert.equal(result.valid, false);
      assert.ok(result.issues.some(i => i.path.endsWith('/' + name) && i.source.includes(kind + '.dtd')));
    });
  }

  for (const [element, rules] of Object.entries(model.attributes)) {
    for (const [key, rule] of Object.entries(rules)) {
      test('A19 ' + kind + ' checks ' + element + '/@' + key, () => {
        const tag = new RegExp('<' + element + '(?=[\\s/>])[^>]*>').exec(xml)?.[0];
        assert.ok(tag, element);
        const bare = tag.replace(new RegExp(' ' + key + '="[^"]*"'), '');
        const required = rule.includes('#REQUIRED');
        // CDATA admits every value, so test an undeclared spelling instead.
        const attribute = !required && rule.startsWith('CDATA') ? key + '-unknown' : key;
        const invalid = rule.startsWith('ID') ? '0bad' : 'invalid';
        const broken = required ? bare
          : bare.replace('<' + element, '<' + element + ' ' + attribute + '="' + invalid + '"');
        assert.notEqual(tag, broken);
        const result = readExchange(Buffer.from(xml.replace(tag, broken)));
        assert.equal(result.valid, false);
        assert.ok(result.issues.some(i => i.path.endsWith('/' + element + '/@' + attribute)
          && i.source.includes(kind + '.dtd')), JSON.stringify(result.issues));
      });
    }
  }
}

test('A19 fixed entities equal the three complete local XHTML sets', () => {
  const expected = {};
  for (const set of ['lat1', 'symbol', 'special']) {
    for (const [, name, raw] of source('xhtml-' + set + '.ent').matchAll(/^<!ENTITY\s+(\w+)\s+"([^"]+)">/gm)) {
      const normalized = raw.replace('&#38;#', '&#');
      assert.match(normalized, /^&#\d+;$/);
      expected[name] = Number(normalized.slice(2, -1));
    }
  }
  assert.equal(Object.keys(expected).length, 253);
  assert.deepEqual(entities, expected);
});

test('A19 section 10 table lists the DTD paths and attributes', () => {
  const contract = readFileSync(new URL('../../docs/CONTRACT.md', import.meta.url), 'utf8');
  const rows = contract.split('| Our field |')[1].split('## 11.')[0].trim().split('\n').slice(2);
  const assist = rows.find(line => line.includes('`foot/approvalinfo/assist`'));
  assert.equal(assist.split('|')[3].trim(), 'names us; position, order, type, signature, date **system**');
  assert.match(dtd.pubdoc.elements.assist, /^\(signposition,/);
  assert.equal(dtd.pubdoc.attributes.assist.order, 'CDATA #REQUIRED');
  const names = rows.map(line => [...line.split('|')[2].matchAll(/`([^`]+)`/g)].map(m => m[1]));
  assert.deepEqual(names, [
    ['head/organ'], ['head/receiptinfo/recipient/rec', 'rec', '@refer="true"'], ['head/receiptinfo/via'],
    ['body/title', 'body/content', 'p', 'table'], ['attach/title'], ['foot/sendername'],
    ['foot/sendinfo/', 'zipcode', 'address', 'homeurl', 'telephone', 'fax', 'email'],
    ['foot/sendinfo/publication', '@code'], ['foot/approvalinfo/assist'], ['pubdoc'],
    ['foot/approvalinfo/approval'], ['foot/processinfo/', 'regnumber', '@regnumbercode', 'enforcedate', 'receipt'],
    ['foot/seal', 'foot/sendinfo/symbol', 'foot/sendinfo/logo', 'foot/campaign'], ['pack/header', 'doc-id'],
  ]);
  for (const row of names) {
    const kind = row[0] === 'pack/header' ? 'pack' : 'pubdoc';
    const { elements, attributes } = dtd[kind];
    let parent = kind;
    let last = kind;
    for (const token of row) {
      if (token.startsWith('@')) {
        const target = last === 'rec' ? 'recipient' : last;
        assert.ok(attributes[target][token.slice(1).split('=')[0]]);
        continue;
      }
      if (token === 'rec' || token === kind) continue;
      if (token.includes('/')) parent = kind;
      let from = parent;
      for (const name of token.split('/').filter(Boolean)) {
        if (name === kind) continue;
        assert.ok(elements[from].match(/[a-z-]+/g).includes(name), from + '/' + name);
        from = name;
      }
      last = from;
      if (token.endsWith('/') || token === 'body/content' || token === 'pack/header') parent = last;
    }
  }
});

test('A19 checkStructure accepts DOM shapes and checks the root', () => {
  const document = { documentElement: { nodeName: 'pack', nodeType: 1, childNodes: [], attributes: [] } };
  assert.deepEqual(checkStructure(document, 'pack').map(i => i.path), ['/pack', '/pack/@filename']);
  assert.equal(checkStructure(document, 'pubdoc')[0].path, '/');
  assert.throws(() => checkStructure(document, '__proto__'), { code: 'bad-file' });
});

const lint = '/usr/bin/xmllint';
test('A19 local xmllint independently validates the three fixtures and rejects a missing name',
  { skip: !existsSync(lint) }, () => {
    for (const [kind, input] of Object.entries({ pack, pubdoc, exchangepack })) {
      const args = ['--noout', '--nonet', '--dtdvalid', fileURLToPath(new URL(kind + '.dtd', dir)), '-'];
      const run = spawnSync(lint, args, { input, encoding: 'utf8' });
      assert.equal(run.status, 0, run.stderr);
      if (kind === 'pubdoc') {
        const broken = input.replace('<name>가온인</name>', '');
        const fail = spawnSync(lint, args, { input: broken, encoding: 'utf8' });
        assert.notEqual(fail.status, 0);
        assert.match(fail.stderr, /approval/);
      }
    }
  });
