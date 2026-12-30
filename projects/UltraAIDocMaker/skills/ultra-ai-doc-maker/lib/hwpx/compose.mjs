import { DocError } from '../core/types.mjs';
import { markdownToHwpx } from '../adapters/kordoc.mjs';
import { writeXml } from '../adapters/xml.mjs';
import { readZip } from '../adapters/zip.mjs';
import { applyGuideFonts, declareSubstitutes } from './fonts.mjs';
import { placeLogo } from './logo.mjs';
import { packHwpx, xmlPart } from './package.mjs';

/** @typedef {import('../core/types.mjs').DocModel} DocModel */
const presets = {
  letter: 'official', internal: 'official', announcement: 'notice',
  minutes: 'minutes', press: 'press', report: 'report', plan: 'plan',
};
const encoder = new TextEncoder();

function questions(model) {
  const labels = new Map(model.questions.map(q => [q.id, q.label]));
  // Consume an unfinished token once, even when it contains many openers.
  return text => text.replace(/\[\[q:([^\]]+)(\]\])?/g, (token, id, end) => {
    if (!end) return token;
    if (!labels.has(id)) throw new DocError('model-invalid', '확인할 내용의 이름이 없습니다.');
    return '〔확인 필요: ' + labels.get(id) + '〕';
  });
}

// Let the generator measure plain titles and cells. Markdown syntax is
// represented by a width-matched token and restored in the XML text node.
function literals(expand) {
  const values = [];
  const pending = new Set();
  const markers = new Map();
  function slot(text, marker, measure = false) {
    const value = expand(text);
    if (measure && /^[가-힣A-Za-z0-9][가-힣A-Za-z0-9,.() %]*$/.test(value) &&
        !/문\s*서/.test(value) && !value.endsWith(' ') && !value.includes('  ')) return value;
    const id = values.push(value);
    pending.add(id);
    const key = '문서' + id + '값';
    if (typeof marker === 'string') markers.set(key, marker);
    if (!measure) return key;
    let units = 0;
    for (const ch of value) units += ch.codePointAt(0) > 255 ? 1 : 0.55;
    return key + '흠'.repeat(Math.max(0, Math.round(units - key.length)));
  }
  function restore(text) {
    return text.replace(/문\s*서\s*((?:\d\s*)+)값흠*/g, (_, digits) => {
      const id = Number(digits.replace(/\s/g, ''));
      pending.delete(id);
      return values[id - 1];
    });
  }
  function verify() {
    if (pending.size) throw new DocError('hwpx-invalid', '문서에 빠진 내용이 있습니다.');
  }
  return { slot, restore, verify, markers };
}

function disclosureText(disclosure) {
  if (!disclosure) return '';
  if (disclosure.level === 'public') return '공개';
  const label = disclosure.level === 'closed' ? '비공개' : '부분공개';
  return label + '(' + disclosure.reasons.join(', ') + ')';
}

function letterTables(model, field, slot) {
  const { head, foot, institution, title, type } = model;
  const recipients = head.to.length > 1 ? head.to.join(', ') : '';
  const single = head.to[0] || (type === 'internal' ? '내부결재' : '');
  return {
    docHead: {
      // Reserve the empty campaign row above the institution.
      slogan: slot(''),
      org: field(institution.name), title: title ? slot(title, null, true) : '', via: field(head.via),
      to: recipients ? '수신자 참조' : field(single),
    },
    docFoot: {
      sender: type === 'internal' ? '' : field(foot.sender),
      recipients: field(recipients), cooperator: field(foot.cooperators.join(', ')),
      zip: field(foot.zip), address: field(foot.address), site: field(foot.site),
      phone: field(foot.phone), fax: field(foot.fax), email: field(foot.email),
      disclosure: field(disclosureText(foot.disclosure)),
    },
  };
}

function contactFields({ info, foot }) {
  const manager = info.contact.trim() ? info.contact : '';
  const phone = foot.phone.trim() ? foot.phone : '';
  // Keep a combined name and number literal. Only move an unambiguous number.
  if (/^[+☎(\d][\d() .+☎/‐–-]*$/.test(manager.trim()) && /\d/.test(manager)) {
    const numbers = phone && manager.trim() !== phone.trim() ? [manager, phone] : [manager];
    return { manager: '', phone: numbers.join(', ') };
  }
  return { manager, phone };
}

function layout(model, slot) {
  const { type, institution, info, foot } = model;
  const preset = presets[type];
  const field = value => value ? slot(value) : '';
  const report = type === 'report' || type === 'plan';
  const gongmun = {
    preset, totalRow: 'keep', suppressSingle: true, endMark: false,
    numbering: report || type === 'press' ? 'report' : 'standard',
    bullet2: '○', cover: false, toc: false, bodyTitleBox: false,
    h2Marker: 'none', autoFit: false,
  };
  if (preset === 'official') Object.assign(gongmun, letterTables(model, field, slot));
  if (report && info.date) {
    gongmun.cover = { date: slot(info.date), org: field(institution.name), dept: field(info.dept) };
  }
  if (type === 'announcement') {
    gongmun.noticeHead = {
      no: slot([institution.name, '공고 제    호'].filter(Boolean).join(' ')),
      date: field(info.date), sender: field(foot.sender),
    };
  }
  if (type === 'press') {
    const { manager, phone } = contactFields(model);
    gongmun.press = {
      distribute: info.date.trim() ? field(info.date) : '',
      contact: { dept: info.dept.trim() ? field(info.dept) : '', manager: field(manager), phone: field(phone) },
    };
  }
  return gongmun;
}

function frontMatter(model, options, slot) {
  if (options.docHead) return [];
  const lines = ['# ' + slot(model.title, null, true)];
  if (options.press) return lines;
  if (!options.cover && !options.noticeHead) {
    const fields = [model.institution.name, model.info.dept];
    if (model.type === 'minutes') fields.push(model.info.date);
    const line = fields.filter(Boolean).join('  ');
    if (line) lines.push(slot(line));
  }
  const details = [];
  const { manager, phone } = contactFields(model);
  if (options.noticeHead && model.info.dept.trim()) details.push('담당 부서: ' + model.info.dept);
  if (manager) details.push('담당자: ' + manager);
  if (phone) details.push('전화: ' + phone);
  if (details.length) lines.push(slot(details.join('  ')));
  return lines;
}

function tableMarkdown(block, slot, last) {
  const align = { left: ':---', right: '---:', center: ':---:' };
  const line = values => '| ' + values.join(' | ') + ' |';
  const rows = block.rows.map(row => row.slice());
  let complete = true;
  if (last && rows.length) {
    let i = rows.length - 1;
    while (i >= 0 && rows[i].every(t => !t.trim())) i--;
    if (i >= 0 && !rows[i].at(-1).trim()) {
      const next = rows[i].findLastIndex(value => value.trim()) + 1;
      rows[i][next] = '이하 빈칸';
      complete = false;
    } else if (i + 1 < rows.length) {
      rows[i + 1][0] = '이하 빈칸';
      complete = false;
    }
  }
  const cell = value => slot(value, null, true);
  const lines = [line(block.head.map(cell)), line(block.head.map((_, i) => align[block.align[i]] || '---'))];
  for (const row of rows) lines.push(line(row.map(cell)));
  const parts = [];
  if (block.caption) parts.push(slot(block.caption));
  parts.push(lines.join('\n'));
  if (last && complete) parts.push(slot('  끝.'));
  return parts;
}

function attachmentLines(items, end, slot) {
  return items.map((item, i) => {
    const label = i === 0 ? '붙임  ' : '      ';
    const number = items.length === 1 ? '' : (i + 1) + '. ';
    const suffix = end && i === items.length - 1 ? '  끝.' : '';
    return label + number + slot(item.title + ' ' + item.count + item.unit + '.' + suffix);
  }).join('\n');
}

function chapter(number) {
  if (number <= 12) return String.fromCodePoint(0x215f + number);
  let result = '';
  for (const [amount, glyph] of [[400, 'ⅭⅮ'], [100, 'Ⅽ'], [90, 'ⅩⅭ'], [50, 'Ⅼ'], [40, 'ⅩⅬ'],
    [10, 'Ⅹ'], [9, 'Ⅸ'], [5, 'Ⅴ'], [4, 'Ⅳ'], [1, 'Ⅰ']]) {
    result += glyph.repeat(Math.floor(number / amount));
    number %= amount;
  }
  return result;
}

function ministryMarker(level, number) {
  const syllables = '가나다라마바사아자차카타파하거너더러머버서어저처커터퍼허';
  const korean = syllables[(number - 1) % syllables.length];
  return [chapter(number) + '.', number + '.', korean + '.', number + ')', korean + ')'][level - 1];
}

function announcementBody(body) {
  const blocks = [];
  for (const block of body) {
    const heading = blocks.at(-1);
    if (heading?.t === 'heading' && block.t === 'item') {
      const label = heading.text.trim();
      const item = block.text.trimStart();
      if (item.trimEnd() === label) {
        // Keep the numbered item, including the parent of any subitems.
        blocks.pop();
      } else if (label && item.startsWith(label)) {
        const rest = item.slice(label.length).trimStart();
        if ((rest[0] === ':' || rest[0] === '：') && rest.slice(1).trim()) {
          blocks.push({ ...block, text: rest.slice(1).trimStart() });
          continue;
        }
      }
    }
    blocks.push(block);
  }
  return blocks;
}

function markdown(model, options, slot) {
  const parts = frontMatter(model, options, slot);
  const counters = [];
  const ministry = (model.type === 'report' || model.type === 'plan') && model.institution.name === '행정안전부';
  const end = Boolean(options.docHead);
  const { attachments } = model;
  const body = options.noticeHead ? announcementBody(model.body) : model.body;
  const topLevel = ministry ? Math.min(...body.filter(b => b.t === 'heading').map(b => b.level)) : Infinity;
  let chapterNumber = 0;
  for (const [i, block] of body.entries()) {
    const last = end && !attachments.length && i === body.length - 1;
    if (block.t === 'table') {
      parts.push(...tableMarkdown(block, slot, last));
      continue;
    }
    const value = block.text + (last ? '  끝.' : '');
    if (block.t === 'item') {
      counters.length = block.level + 1;
      const number = (counters[block.level] ?? 0) + 1;
      counters[block.level] = number;
      const depth = chapterNumber ? block.level + 1 : block.level;
      // An empty marker keeps the generator's symbol but still identifies an item.
      const marker = ministry ? ministryMarker(depth, number) : undefined;
      const text = slot(value, marker ?? '');
      // After a non-list block, four spaces can count as two levels.
      const line = '  '.repeat(block.level - 1) + number + '. ' + text;
      if (body[i - 1]?.t === 'item') parts[parts.length - 1] += '\n' + line;
      else parts.push(line);
    } else if (block.t === 'heading') {
      const isChapter = block.level === topLevel;
      if (isChapter || model.type === 'minutes') counters.length = 0;
      const text = slot(isChapter ? chapter(++chapterNumber) + '. ' + value : value);
      // A standard h2 would shift all subsequent item levels by one.
      const heading = options.numbering === 'report' && block.level === 1;
      parts.push(heading ? '## ' + text : '**' + text + '**');
    } else {
      const text = slot(value);
      parts.push(block.t === 'note' ? '※ ' + text : text);
    }
  }
  if (attachments.length) parts.push(attachmentLines(attachments, end, slot));
  return parts.join('\n\n');
}

function elements(document, name) {
  return Array.from(document.getElementsByTagNameNS('*', name));
}

function removeRepeatedTitle(table) {
  // The pinned preset repeats the cover title even with bodyTitleBox disabled.
  const paragraph = table.parentNode.parentNode;
  let next = paragraph.nextSibling;
  while (next && next.nodeType !== 1) next = next.nextSibling;
  if (next) {
    next.setAttribute('pageBreak', '1');
    const [run] = elements(next, 'run');
    const [restart] = elements(paragraph, 'ctrl');
    if (restart) run.insertBefore(restart, run.firstChild);
  }
  paragraph.parentNode.removeChild(paragraph);
}

function cleanLayout(document, options) {
  // The report cover includes a registration table even when docInfo is omitted.
  if (options.cover) {
    const tables = elements(document, 'tbl');
    const first = tables[0];
    if (first?.textContent.includes('문서번호')) first.parentNode.removeChild(first);
    const duplicate = tables.find(t => t.getAttribute('id') === '9300503');
    if (duplicate) removeRepeatedTitle(duplicate);
  }
  for (const cell of elements(document, 'tc')) {
    if (cell.getAttribute('name') === '__kordoc_skip') cell.removeAttribute('name');
  }
  for (const name of ['fieldBegin', 'fieldEnd']) {
    for (const field of elements(document, name)) {
      const parent = field.parentNode;
      parent.removeChild(field);
      if (parent.localName === 'ctrl' && !parent.hasChildNodes()) parent.parentNode.removeChild(parent);
    }
  }
}

function restoreItem(text, marker) {
  const previous = text.parentNode.previousSibling;
  const prefix = previous && elements(previous, 't')[0];
  if (marker) {
    if (!prefix?.firstChild) throw new DocError('hwpx-invalid', '항목 번호를 넣지 못했습니다.');
    prefix.firstChild.replaceData(0, prefix.firstChild.length, marker);
  }
  // R026 requires one space. A suppressed single item has no prefix.
  const tab = prefix?.lastChild;
  if (tab?.localName === 'tab') prefix.replaceChild(text.ownerDocument.createTextNode(' '), tab);
}

function restoreSection(document, options, values) {
  cleanLayout(document, options);
  const items = [];
  // The generator protects dates and amounts from line breaks. Convert only
  // its controls, before inserting the user's literal whitespace.
  for (const space of elements(document, 'nbSpace')) {
    space.parentNode.replaceChild(document.createTextNode(' '), space);
  }
  for (const t of elements(document, 't')) {
    const marker = values.markers.get(t.textContent);
    if (marker !== undefined) {
      restoreItem(t, marker);
      items.push(t.parentNode.parentNode);
    }
    for (const node of t.childNodes) {
      if (node.nodeType !== 3) continue;
      let text = node.data;
      // Form 1 separates phone and fax in distinct cells. User text is still masked.
      if (options.docFoot && text === '/전송') text = '팩스';
      if (options.press) {
        if (text === '*' && node.nextSibling?.localName === 'tab') text = '-';
        text = text.replace(/^배포 : /, '배포: ');
      }
      node.replaceData(0, node.length, values.restore(text));
    }
  }
  values.verify();
  return items;
}

// Kordoc shares paragraph and border properties between unrelated objects.
// Add variants instead of changing the styles of other tables or the letterhead.
function variants(header, type) {
  const styles = elements(header, type);
  const byId = new Map(styles.map(n => [n.getAttribute('id'), n]));
  const cache = new Map();
  let id = Math.max(...Array.from(byId.keys(), Number));
  return (sourceId, key, edit) => {
    const signature = sourceId + '/' + key;
    if (cache.has(signature)) return cache.get(signature);
    const source = byId.get(sourceId);
    const copy = source.cloneNode(true);
    const next = String(++id);
    copy.setAttribute('id', next);
    edit(copy);
    const parent = source.parentNode;
    parent.appendChild(copy);
    byId.set(next, copy);
    parent.setAttribute('itemCnt', String(byId.size));
    cache.set(signature, next);
    return next;
  };
}

function formatDataTable(table, block, paragraph, border) {
  table.setAttribute('pageBreak', 'TABLE');
  table.setAttribute('repeatHeader', '1');
  for (const row of elements(table, 'tr')) {
    const cells = elements(row, 'tc');
    for (const cell of cells) {
      const [addr] = elements(cell, 'cellAddr');
      cell.setAttribute('header', addr.getAttribute('rowAddr') === '0' ? '1' : '0');
      const column = Number(addr.getAttribute('colAddr'));
      const alignment = (block.align[column] || 'left').toUpperCase();
      for (const p of elements(cell, 'p')) {
        const id = paragraph(p.getAttribute('paraPrIDRef'), alignment, style => {
          elements(style, 'align')[0].setAttribute('horizontal', alignment);
        });
        p.setAttribute('paraPrIDRef', id);
      }
      // Two-column data is not necessarily a list of field names and values.
      if (cells.length !== 2 || column !== 0 || addr.getAttribute('rowAddr') === '0') continue;
      const id = border(cell.getAttribute('borderFillIDRef'), 'plain', style => {
        for (const fill of elements(style, 'fillBrush')) fill.parentNode.removeChild(fill);
      });
      cell.setAttribute('borderFillIDRef', id);
      const normal = elements(cells[1], 'run')[0]?.getAttribute('charPrIDRef');
      if (normal) for (const run of elements(cell, 'run')) run.setAttribute('charPrIDRef', normal);
    }
  }
}

function formatCaption(table, paragraph, page) {
  let caption = table.parentNode.parentNode.previousSibling;
  while (caption && caption.nodeType !== 1) caption = caption.previousSibling;
  if (caption?.localName !== 'p') throw new DocError('hwpx-invalid', '표 제목을 찾지 못했습니다.');
  // The preset anchors body tables to the right edge of a single text column.
  const [margin] = elements(page, 'margin');
  const width = page.getAttribute('width') - margin.getAttribute('left') - margin.getAttribute('right');
  const [size] = elements(table, 'sz');
  const [position] = elements(table, 'pos');
  const left = position.getAttribute('horzAlign') === 'RIGHT'
    ? Math.max(0, width - size.getAttribute('width')) : 0;
  const id = paragraph(caption.getAttribute('paraPrIDRef'), 'caption-' + left, style => {
    elements(style, 'align')[0].setAttribute('horizontal', 'LEFT');
    elements(style, 'left')[0].setAttribute('value', String(left));
    elements(style, 'intent')[0].setAttribute('value', '0');
    elements(style, 'breakSetting')[0].setAttribute('keepWithNext', '1');
  });
  caption.setAttribute('paraPrIDRef', id);
}

function formatPress(tables, masthead) {
  const head = tables.get('9300001');
  if (!head) throw new DocError('hwpx-invalid', '보도자료 머리글을 찾지 못했습니다.');
  elements(head, 't')[0].textContent = masthead;
  const contact = tables.get('9300002');
  if (!contact) return;
  const cells = elements(contact, 'tc');
  const kept = [];
  for (let i = 0; i < cells.length; i += 2) {
    const label = cells[i];
    const value = cells[i + 1];
    if (value.textContent.trim()) kept.push(label, value);
    else {
      label.parentNode.removeChild(label);
      value.parentNode.removeChild(value);
    }
  }
  // Preserve the label widths. Give the remaining space to the values.
  contact.setAttribute('colCnt', String(kept.length));
  const width = Number(elements(contact, 'sz')[0].getAttribute('width'));
  const sizes = kept.map(cell => elements(cell, 'cellSz')[0]);
  const labelWidth = sizes.reduce((sum, size, i) => i % 2 ? sum : sum + Number(size.getAttribute('width')), 0);
  const share = Math.floor((width - labelWidth) / (kept.length / 2));
  let remaining = width - labelWidth;
  for (const [i, cell] of kept.entries()) {
    elements(cell, 'cellAddr')[0].setAttribute('colAddr', String(i));
    if (i % 2 === 0) continue;
    sizes[i].setAttribute('width', String(i === kept.length - 1 ? remaining : share));
    remaining -= share;
  }
}

function formatLayout(header, section, model, options, items, masthead) {
  // Hancom uses BREAK_WORD for Korean word boundaries. Set it before cloning
  // styles so the same rule covers headings, cells, captions and the footer.
  for (const settings of elements(header, 'breakSetting')) {
    settings.setAttribute('breakNonLatinWord', 'BREAK_WORD');
  }
  const paragraph = variants(header, 'paraPr');
  const border = variants(header, 'borderFill');
  // Do not expand item spaces when the next word moves to another line.
  for (const p of items) {
    const id = paragraph(p.getAttribute('paraPrIDRef'), 'item', style => {
      elements(style, 'align')[0].setAttribute('horizontal', 'LEFT');
    });
    p.setAttribute('paraPrIDRef', id);
  }
  const tables = model.body.filter(block => block.t === 'table');
  const [page] = elements(section, 'pagePr');
  // In the pinned generator user tables start at 1001. Cover and letter tables
  // have separate IDs and must not take the data columns' paragraph properties.
  const byId = new Map(elements(section, 'tbl').map(node => [node.getAttribute('id'), node]));
  if (options.press) formatPress(byId, masthead);
  for (const [index, block] of tables.entries()) {
    const table = byId.get(String(1001 + index));
    if (!table) throw new DocError('hwpx-invalid', '본문 표를 찾지 못했습니다.');
    if (block.caption) formatCaption(table, paragraph, page);
    formatDataTable(table, block, paragraph, border);
  }
  if (!options.docFoot) return;
  const body = Array.from(section.documentElement.childNodes).filter(node => node.localName === 'p');
  for (const p of body.slice(1, -1).slice(-2).reverse()) {
    if (elements(p, 'tbl').length) break;
    const id = paragraph(p.getAttribute('paraPrIDRef'), 'footer', style => {
      const [settings] = elements(style, 'breakSetting');
      settings.setAttribute('keepWithNext', '1');
      settings.setAttribute('widowOrphan', '1');
    });
    p.setAttribute('paraPrIDRef', id);
  }
}

function missingFields(model, options) {
  const warnings = [];
  const { info, foot, head } = model;
  function unused(value, label) {
    if (value) warnings.push(label + ' 항목은 이 문서 종류에 표시되지 않습니다.');
  }
  if (options.docHead) {
    unused(info.date, '표지 날짜');
    unused(info.dept, '담당 부서');
    unused(info.contact, '담당자');
    if (model.type === 'internal') unused(foot.sender, '발신 명의');
  } else {
    unused(head.to.length, '수신자');
    unused(head.via, '경유');
    if (!options.noticeHead) unused(foot.sender, '발신 명의');
    unused(foot.zip, '우편번호');
    unused(foot.address, '주소');
    unused(foot.site, '홈페이지');
    unused(foot.fax, '팩스');
    unused(foot.email, '전자우편');
    unused(foot.cooperators.length, '협조자');
    unused(foot.disclosure, '공개 구분');
  }
  let level = 0;
  for (const block of model.body) {
    if (block.t !== 'item') continue;
    if (block.level > level + 1) {
      warnings.push(block.level + '단계 항목 앞에 상위 항목이 빠져 번호가 달라질 수 있습니다.');
    }
    level = block.level;
  }
  return warnings;
}

function properties(document, model, expand) {
  const [metadata] = elements(document, 'metadata');
  const ns = metadata.namespaceURI;
  const title = document.createElementNS(ns, 'opf:title');
  title.textContent = expand(model.title);
  metadata.insertBefore(title, metadata.firstChild);
  for (const [name, value] of [['description', model.meta.summary], ['keyword', model.meta.keywords.join(', ')]]) {
    const field = document.createElementNS(ns, 'opf:meta');
    field.setAttribute('name', name);
    field.setAttribute('content', 'text');
    field.textContent = expand(value);
    metadata.appendChild(field);
  }
}

/** @param {DocModel} model @returns {Promise<{bytes:Uint8Array,warnings:string[]}>} */
export async function composeHwpx(model, { logo = null } = {}) {
  if (!Object.hasOwn(presets, model.type)) throw new DocError('model-invalid', '자유 문서 종류를 확인하십시오.');
  const expand = questions(model);
  const values = literals(expand);
  const gongmun = layout(model, values.slot);
  const source = markdown(model, gongmun, values.slot);
  const { bytes, warnings: generated } = await markdownToHwpx(source, { gongmun });
  // The summary belongs in OPF properties. The preset suggests a separate body box.
  const warnings = generated.filter(message => !message.startsWith('보고서 요약박스가 없습니다'));
  warnings.push(...missingFields(model, gongmun));
  const entries = readZip(bytes);
  const section = xmlPart(entries, 'Contents/section0.xml');
  const items = restoreSection(section, gongmun, values);
  const header = xmlPart(entries, 'Contents/header.xml');
  const masthead = gongmun.press ? [expand(model.institution.name), '보도자료'].filter(Boolean).join(' ') : '';
  formatLayout(header, section, model, gongmun, items, masthead);
  const { rules, missed, titleLines } = applyGuideFonts({ header, section, model, expand, variants });
  if (missed.length) warnings.push('기준의 글꼴을 적용하지 못한 제목이나 주석이 있습니다. ' + missed.join(', '));
  // The generator describes the size that it chose for a title, not the one of the rule.
  const crowded = warnings.findIndex(message => message.startsWith('제목이 길어 한 줄에 담지 못했습니다'));
  if (crowded >= 0) warnings.splice(crowded, 1);
  if (titleLines > 2) warnings.push('제목이 세 줄 이상입니다. 제목을 줄이십시오.');
  else if (crowded >= 0 && !rules.length) warnings.push('제목이 한 줄에 들어가지 않습니다. 제목을 줄이십시오.');
  declareSubstitutes(header);
  const hpf = xmlPart(entries, 'Contents/content.hpf');
  properties(hpf, model, expand);
  let placed = false;
  if (logo && gongmun.docHead) {
    try {
      placeLogo({ entries, section, manifest: hpf, institution: expand(model.institution.name), logo,
        paragraph: variants(header, 'paraPr') });
      placed = true;
    } catch (error) {
      // A changed letterhead costs the mark, never the document.
      if (!(error instanceof DocError)) throw error;
      warnings.push(error.message);
    }
  }
  entries.set('Contents/header.xml', encoder.encode(writeXml(header)));
  entries.set('Contents/section0.xml', encoder.encode(writeXml(section)));
  entries.set('Contents/content.hpf', encoder.encode(writeXml(hpf)));
  const preview = 'Preview/PrvText.txt';
  const text = values.restore(new TextDecoder().decode(entries.get(preview)));
  entries.set(preview, encoder.encode(masthead ? masthead + '\n' + text : text));
  return { bytes: packHwpx(entries), warnings, logo: placed };
}
