import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CHECKS, checkContent, checkModel } from '../../skills/ultra-ai-doc-maker/lib/rules/engine.mjs';
import { documentModel, exampleInputs, official, paragraph, reading, rules } from './examples.mjs';
import { readSnapshot } from './source.mjs';

const connected = official.filter(rule => rule.check !== null);

/** @param {object} rule @param {string} text */
function exercise(rule, text) {
  const { model, file } = exampleInputs(rule, text);
  return file ? checkContent(file, { rules, model }) : checkModel(model, { rules });
}

test('A12: all and only implemented checks are linked to the original rule IDs', () => {
  assert.equal(official.length, 96);
  assert.equal(rules.filter(rule => rule.group === 'style').length, 10);
  const entries = Object.values(CHECKS);
  assert.equal(entries.length, 50);
  assert.deepEqual(new Set(connected.map(rule => rule.id)), new Set(entries.flatMap(entry => entry.ids)));
  assert.deepEqual(new Set(connected.map(rule => rule.check)), new Set(Object.keys(CHECKS)));
  const checkable = new Map(readSnapshot().rules.map(row => [row.id, row.checkable]));
  const totals = { yes: 0, partly: 0, no: 0, manual: 0 };
  for (const rule of official) {
    if (rule.check === null) {
      totals.manual++;
      assert.deepEqual(rule.kordoc, [], rule.id);
      assert.equal(rule.fix, false, rule.id);
      assert.equal(rule.edit, false, rule.id);
      continue;
    }
    const entry = CHECKS[rule.check];
    assert.equal(typeof entry?.run, 'function', rule.id);
    assert.ok(entry.ids.includes(rule.id), rule.id);
    totals[checkable.get(rule.id)]++;
  }
  assert.deepEqual(totals, { yes: 56, partly: 6, no: 0, manual: 34 });
});

for (const rule of connected) {
  test(`A12: ${rule.id} ${rule.check} rejects its bad example and accepts its good example`, () => {
    const hits = exercise(rule, rule.bad).filter(hit => hit.rule === rule.id);
    assert.ok(hits.length > 0, rule.id);
    for (const hit of hits) {
      assert.equal(hit.group, 'rule');
      assert.equal(hit.severity, rule.severity);
      assert.deepEqual(hit.source, rule.source);
    }
    const findings = exercise(rule, rule.good);
    assert.ok(!findings.some(hit => hit.rule === rule.id));
    // A valid partial disclosure still requires the privacy reminder. Courts lack a draft template.
    const notices = {
      R049: [['rule', 'R096', 'warning']],
      R075: [['help', 'institution-form', 'warning']],
    };
    const expected = notices[rule.id] ?? [];
    assert.deepEqual(findings.map(hit => [hit.group, hit.rule, hit.severity]), expected);
  });
}

test('A12: prose, item and label examples produce matching findings in the model and printed text', () => {
  let count = 0;
  for (const rule of connected) {
    for (const text of [rule.bad, rule.good]) {
      const { model, bodyExample } = exampleInputs(rule, text);
      if (!bodyExample) continue;
      count++;
      const file = reading(model, model.body.map(block => paragraph(block.text)));
      const target = hits => hits.filter(hit => hit.rule === rule.id).map(hit => [hit.severity, hit.text]);
      assert.deepEqual(target(checkContent(file, { model, rules })), target(checkModel(model, { rules })), rule.id);
    }
  }
  assert.equal(count, 64);
});

test('A12: missing metadata on model and file is an error only for administrative institutions', () => {
  const kinds = ['central', 'local', 'education', 'military', 'election', 'court', 'constitutional', 'assembly', 'public', 'private'];
  for (const kind of kinds) {
    for (const field of ['summary', 'keywords']) {
      const model = documentModel('report');
      model.institution.kind = kind;
      model.meta[field] = field === 'summary' ? '' : [];
      const file = reading(model, [paragraph(model.body[0].text)]);
      const expected = ['central', 'local', 'education', 'military'].includes(kind)
        ? [['R003', 'error', 'meta.' + field]] : [];
      for (const results of [checkModel(model, { rules }), checkContent(file, { model, rules })]) {
        assert.deepEqual(results.map(hit => [hit.rule, hit.severity, hit.where.field]), expected, kind);
      }
    }
  }
});

test('A12: internal-only forms are not rejected on internal drafts', () => {
  for (const [kind, label] of [['local', '제2호'], ['local', '제4호'], ['election', '제3호의3']]) {
    const model = documentModel('internal');
    model.institution.kind = kind;
    model.head.to = ['내부결재'];
    model.body[0].text = '별지 ' + label + '서식 내부결재';
    assert.deepEqual(checkModel(model, { rules }), []);
  }
});

test('A12: checks respect named institutions and the private-sector language exemption', () => {
  for (const id of ['R008', 'R081', 'R086']) {
    const rule = connected.find(entry => entry.id === id);
    const { model } = exampleInputs(rule, rule.bad);
    if (id === 'R086') model.institution.kind = 'private';
    else model.institution.name = '해든군';
    assert.ok(!checkModel(model, { rules }).some(hit => hit.rule === id), id);
  }
});

test('A12: R065 checks the same margins only on an identified large-print form', () => {
  const model = documentModel('form');
  const file = reading(model, [paragraph('큰글자 서식도 신청할 수 있습니다.')]);
  const page = file.layout.pages[0];
  page.margins = { top: 20, bottom: 10, left: 20, right: 20 };
  const findings = map => checkContent(file, { rules, model, map }).filter(hit => hit.rule === 'R065');
  for (const title of ['', '시설 이용 신청서', '고령자 신청서']) {
    model.title = title;
    assert.deepEqual(findings(), [], title);
  }
  const expected = ['layout.pages.0.margins.left', 'layout.pages.0.margins.right'];
  const fields = map => findings(map).map(hit => hit.where.field);
  // Use an in-memory map for an invented form, never a shipped field map.
  const map = { v: 1, form: model.form.id, fields: [], omit: [] };
  assert.deepEqual(findings(map), []);
  assert.deepEqual(fields({ ...map, largePrint: true }), expected);
  model.title = '시설 이용 신청서(큰글자 서식)';
  assert.deepEqual(fields(), expected);
  page.margins.left = page.margins.right = 15;
  assert.deepEqual(findings(), []);
  const report = documentModel('report');
  report.title = '큰글자 서식 이용 현황';
  page.margins.left = 20;
  assert.ok(!checkContent(file, { rules, model: report }).some(hit => hit.rule === 'R065'));
});

/** @param {string} type */
function cleanDocument(type) {
  const model = documentModel(type);
  const lines = [model.institution.name];
  if (type === 'letter') {
    model.body[0].text = '도서관 점검표를 2027. 2. 5.까지 보내 주십시오.';
    model.attachments.push({ title: '도서관 점검표', count: 1, unit: '부' });
    lines.push('수신  ' + model.head.to[0], '(경유)', '제목  ' + model.title,
      model.body[0].text, '붙임  도서관 점검표 1부.  끝.', model.foot.sender,
      '시행       접수', '우 00000 가온시 해든로 1 / https://gaon.example',
      '전화 000-0000-0000 팩스 000-0000-0000 / office@gaon.example / 공개');
  } else if (type === 'report') {
    model.title = '도서관 시설 점검 결과 보고';
    model.meta.summary = '도서관 출입문 점검 결과';
    model.body = [
      { id: 'topic', t: 'heading', level: 1, text: '점검 결과' },
      { id: 'result', t: 'para', text: '안전과는 2027. 2. 1. 도서관 출입문 4개를 점검했습니다.' },
      { id: 'action', t: 'para', text: '손잡이가 느슨한 출입문 1개를 수리했습니다.' },
    ];
    lines.push(model.title, model.info.date, model.info.dept, ...model.body.map(block => block.text));
  } else {
    model.title = '가온시 도서관 임시 휴관 공고';
    model.meta = { summary: '시설 점검에 따른 임시 휴관', keywords: ['도서관', '휴관'] };
    model.body[0].text = '시설 점검으로 2027. 2. 8. 하루 동안 도서관 문을 닫습니다.';
    model.foot.sender = '가온시장';
    lines.push('가온시 공고', model.title, model.body[0].text, model.info.date, model.foot.sender);
  }
  const file = reading(model, lines.map(line => paragraph(line)));
  return { model, file };
}

for (const type of ['letter', 'report', 'announcement']) {
  test(`A12: clean ${type} passes model and printed checks with all 96 rules and with style`, () => {
    const { model, file } = cleanDocument(type);
    for (const set of [official, rules]) {
      assert.deepEqual(checkModel(model, { rules: set }), []);
      assert.deepEqual(checkContent(file, { model, rules: set }), []);
    }
  });
}
