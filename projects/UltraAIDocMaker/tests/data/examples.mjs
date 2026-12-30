import { readFileSync } from 'node:fs';
import { loadRules } from '../../skills/ultra-ai-doc-maker/lib/rules/engine.mjs';
import { skill } from './build.mjs';

/** @param {string} file */
function data(file) {
  return JSON.parse(readFileSync(new URL('data/' + file, skill), 'utf8'));
}

export const official = loadRules(data('rules.json'));
export const rules = loadRules(official, data('style.json'));

/** @param {string} type */
export function documentModel(type) {
  return {
    v: 1, type, title: '시설 점검 일정 안내',
    institution: { id: null, name: '가온시', kind: 'local' },
    form: type === 'form' ? { id: 'own-000000000000', values: {} } : null,
    head: { to: type === 'letter' ? ['해든군수(안전과장)'] : [], via: '' },
    body: [{ t: 'para', id: 'body1', text: '가온시는 도서관을 점검합니다.' }],
    attachments: [],
    foot: {
      sender: type === 'letter' ? '가온시장' : '',
      zip: '00000', address: '가온시 해든로 1', site: 'https://gaon.example',
      phone: '000-0000-0000', fax: '000-0000-0000', email: 'office@gaon.example',
      cooperators: [], disclosure: { level: 'public', reasons: [] },
    },
    meta: { summary: '도서관 점검 일정 안내', keywords: ['도서관', '점검'] },
    info: { date: '2027. 2. 1.', dept: '안전과', contact: '김가온' },
    questions: [],
  };
}

/** @param {string} text @param {string} [where] */
export function paragraph(text, where = 'body') {
  return { kind: 'p', where, text };
}

/** @param {object} model @param {object[]} content */
export function reading(model, content) {
  return {
    content, unread: [], properties: model.meta,
    layout: { pages: [{ width: 210, height: 297, margins: {} }], fonts: [] },
  };
}

/** @param {string} text */
function table(text) {
  const [row, ...after] = text.split('\n');
  const cells = row.split('|').map((value, c) => ({
    r: 0, c, rs: 1, cs: 1, content: [paragraph(value.trim())],
  }));
  const grid = { kind: 'table', where: 'body', rows: 1, cols: cells.length, cells };
  return [grid, ...after.map(line => paragraph(line))];
}

/** @param {string} text */
function margins(text) {
  const keys = { 위: 'top', 아래: 'bottom', 왼쪽: 'left', 오른쪽: 'right', 머리말: 'header', 꼬리말: 'footer' };
  const result = {};
  for (const [, label, mm] of text.matchAll(/(위아래|양옆|위|아래|왼쪽|오른쪽|머리말|꼬리말) (\d+)mm/gu)) {
    if (label === '양옆') result.left = result.right = Number(mm);
    else if (label === '위아래') result.top = result.bottom = Number(mm);
    else result[keys[label]] = Number(mm);
  }
  return result;
}

/** @param {string} text */
function footer(text) {
  const [, zip, address, site] = text.match(/^우 (\d+) ([^/\n]+?)(?: \/ (\S+))?$/mu) ?? [];
  const [, phone, fax, email, disclosure] = text.match(/^전화 (\S+) 팩스 (\S+) \/ (\S+) \/ (공개)$/mu) ?? [];
  return { zip, address, site, phone, fax, email, disclosure: disclosure ? { level: 'public', reasons: [] } : null };
}

/** @param {object} rule */
function exampleModel(rule) {
  const type = rule.id === 'R044' ? 'internal' : rule.types[0] ?? 'letter';
  const model = documentModel(type);
  model.institution.kind = rule.scope.includes('local') ? 'local' : rule.scope[0];
  // Named scopes require the published name. All document content is fictitious.
  if (rule.institutions.length) model.institution.name = rule.institutions[0];
  return model;
}

/** @param {string} id @param {string} text @param {object} model */
function printedExample(id, text, model) {
  const lines = text.split('\n');
  const file = reading(model, lines.map(line => paragraph(line)));
  const page = file.layout.pages[0];
  switch (id) {
    case 'R021': {
      const size = text.match(/(\d+)×(\d+)mm/u);
      page.width = Number(size[1]);
      page.height = Number(size[2]);
      break;
    }
    case 'R033':
      // The model retains both recipients even when the printed list is missing.
      model.head.to = ['해든군수(안전과장)', '해든군의회의장(사무과장)'];
      file.content.splice(1, 0, paragraph(model.body[0].text + '  끝.'));
      break;
    case 'R041':
      file.content = table(text);
      break;
    case 'R063': {
      const [position, value] = text.split(': ');
      file.content = [paragraph(value ?? text, position === '머리말' ? 'header' : 'footer')];
      break;
    }
    case 'R065':
      model.title = lines[0];
      page.margins = margins(text);
      break;
    case 'R066':
      // A printed template label alone is not an authored registration field.
      model.body = [];
      model.form.values.label = text;
      break;
    case 'R069':
    case 'R083':
      page.margins = margins(text);
      break;
  }
  if (['R021', 'R065', 'R069', 'R083'].includes(id)) {
    file.content = [paragraph(model.body[0].text + '  끝.')];
  }
  return file;
}

// Use identical field and layout conversion for both sides of a pair.
/** @param {object} rule @param {string} text */
export function exampleInputs(rule, text) {
  const model = exampleModel(rule);
  const lines = text.split('\n');
  switch (rule.id) {
    case 'R003':
      model.meta.summary = lines[0].replace(/^문서요지: /u, '');
      model.meta.keywords = lines[1]?.replace(/^키워드: /u, '').split(', ') ?? [];
      break;
    case 'R004':
    case 'R005':
      model.attachments = [{ title: text, count: 1, unit: '부' }];
      break;
    case 'R017':
    case 'R074':
      // Both examples need a fixed payment context. A bare amount only triggers help.
      model.body[0].text = '지급액 ' + text;
      return { model, bodyExample: true };
    case 'R028':
      model.institution.name = lines.find(line => !line.startsWith('수신')) ?? '';
      model.head.to = [lines.find(line => line.startsWith('수신')).replace(/^수신\s+/u, '')];
      break;
    case 'R029':
      model.title = lines.find(line => line.startsWith('제목'))?.replace(/^제목\s+/u, '') ?? '';
      model.body[0].text = lines.at(-1);
      break;
    case 'R031':
    case 'R032':
    case 'R034':
      if (rule.id === 'R034') model.title = '민원 회신';
      model.head.to = [text.replace(/^수신\s+/u, '')];
      break;
    case 'R035':
      model.head.via = text.replace(/^\(경유\)\s*/u, '');
      break;
    case 'R043':
      model.foot = { ...model.foot, ...footer(text) };
      break;
    case 'R044':
      model.head.to = [lines[0].replace(/^수신\s+/u, '')];
      model.foot.sender = lines[1]?.replace(/^발신\s+/u, '') ?? '';
      break;
    case 'R047':
      model.foot.sender = text;
      break;
    case 'R049':
    case 'R096': {
      const level = text.startsWith('부분공개') ? 'partial' : text.startsWith('비공개') ? 'closed' : 'public';
      model.foot.disclosure = { level, reasons: (text.match(/\d+/gu) ?? []).map(Number) };
      break;
    }
    case 'R056':
      model.type = text;
      break;
    case 'R081':
      model.body.unshift({ id: 'sub', t: 'heading', level: 2, text });
      break;
    case 'R085':
      model.body.unshift(...lines.map((line, i) => ({ id: 's' + i, t: 'heading', level: 2, text: line })));
      break;
    case 'R021':
    case 'R033':
    case 'R038':
    case 'R039':
    case 'R040':
    case 'R041':
    case 'R042':
    case 'R063':
    case 'R065':
    case 'R066':
    case 'R069':
    case 'R072':
    case 'R083':
      return { model, file: printedExample(rule.id, text, model) };
    default: {
      // Continuation indentation belongs to the same paragraph as the numbered item.
      const paragraphs = rule.id === 'R025' ? text.split(/\n(?=\d+\. )/u) : lines;
      model.body = paragraphs.map((line, i) => ({ t: 'para', id: 'p' + i, text: line }));
      return { model, bodyExample: true };
    }
  }
  return { model };
}
