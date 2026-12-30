import { readFileSync } from 'node:fs';
import { randomInt } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { join } from 'node:path';
import { DocError } from '../core/types.mjs';
import { readZip } from '../adapters/zip.mjs';
import { writeXml } from '../adapters/xml.mjs';
import { openHwpx, packHwpx } from '../hwpx/package.mjs';
import { readableSymbols } from '../hwpx/symbols.mjs';
import { controlText, readHwpxContent } from '../hwpx/content.mjs';
import { analyseForm } from './analyse.mjs';
import { checkId } from './catalog.mjs';
import { cached, checkStructure, checkValueSize, digest, inputDigest, loadForm, matchesSource, privateArea, saveCache, skill, sourceOf } from './fetch.mjs';

/** @typedef {import('../hwpx/content.mjs').Content} Content
 * @typedef {import('../core/types.mjs').Problem} Problem
 * @typedef {{section?:number,where?:'header'|'footer'|'body',paragraph?:number,table?:number,row?:number,col?:number,p?:number}} Address
 * @typedef {{key:string,label:string,kind:'text'|'choice'|'date'|'body'|'human',
 * action:'put'|'append'|'check'|'swap'|'none',at:Address,expect:string,required:boolean,
 * multiLine?:boolean,short?:{maxLength:number,format?:'region'|'address'},
 * slots?:string[],options?:string[],find?:string,group?:string,index?:number}} Field
 * @typedef {{v:1,form:string,sha256:string,fields:Field[],omit:Array<{at:Address,expect:string,find:string}>}} FieldMap
 */

export function compact(text) {
  return text.replace(/\s+/gu, '');
}

function index(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

/** @param {Address} at */
export function addressKey(at) {
  if (!at || !index(at.section ?? 0)) return null;
  const section = at.section ?? 0;
  const where = at.where ?? 'body';
  if (!['body', 'header', 'footer'].includes(where)) return null;
  if (at.paragraph !== undefined) {
    if (!index(at.paragraph) || ['table', 'row', 'col', 'p'].some(k => k in at)) return null;
    return [section, where, 'p', at.paragraph].join('/');
  }
  if (![at.table, at.row, at.col, at.p ?? 0].every(index)) return null;
  return [section, where, 't', at.table, at.row, at.col, at.p ?? 0].join('/');
}

const personalKeys = new Set([
  'approval', 'approvalinfo', 'approvaldate', 'approvedby', 'approver', 'approvalline', 'approvedate',
  'sign', 'signature', 'signer', 'signedby', 'signdate', 'digitalsignature', 'seal', 'stamp', 'officialseal',
  'regnumber', 'regno', 'regdate', 'registrationnumber', 'registrationdate', 'registrationno', 'regnumbercode',
  'docid', 'docnumber', 'docno', 'documentnumber', 'documentno', 'enforcedate', 'enforcementdate',
  'enforcenumber', 'enforceno', 'enforcementnumber', 'issuedate', 'issuenumber', 'dispatchnumber', 'dispatchdate',
  'receipt', 'receiptinfo', 'receiptnumber', 'receiptno', 'receiptdate', 'receiptregnumber', 'receivedate',
  'receivenumber', 'institutioncode', 'orgcode', 'organcode', 'agencycode', 'organizationcode',
  'sendercode', 'recipientcode', 'instcode',
]);

export function reservedName(key) {
  const clean = key.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  return personalKeys.has(clean) || humanLabel(key) !== '';
}

/** Recognize printed manual fields, excluding instructions and seal type choices. */
export function humanLabel(text) {
  const s = compact(text).normalize('NFKC');
  if (s.length > 90 || /^※|^■|^\d+\.|(?:한다|습니다|한다면|됩니다|작성|기재)\.?$/.test(s)) return '';
  if (/(?<![관부문도])서명(?!부|절차|한다|하[고며여])|날인|사인란|\(인\)|\(서명또는인\)/.test(s)) return '서명';
  if (/^(?:회람|협조자?|공람|합의자?|기안자|검토자|승인자)$/.test(s)) return s;
  if (/결재|전결|대결/.test(s)) return '결재';
  if (/인영|^인장$|^(?:관인|직인)$|[\[(](?:관인|직인)[\])]|장직인$|\[인\]|󰃡/u.test(s)) return '관인';
  if (/기관코드/.test(s)) return '기관코드';
  if (/접수(?:등록)?번호|^접수$/.test(s)) return '접수번호';
  if (/접수일/.test(s)) return '접수일';
  if (/시행일/.test(s)) return '시행일';
  if (/문서번호/.test(s)) return '문서번호';
  if (/시행번호|^시행(?:$|[가-힣A-Za-z]+-\d+)/.test(s)) return '시행번호';
  if (/^(?:생산)?(?:문서)?등록(?:번호|일)/.test(s)) return s.includes('번호') ? '등록번호' : '등록일';
  return '';
}

// A run of underscores is a single token, even when followed by other
// tokens. Keep the end of the last non-token instead of retrying suffixes.
function withoutFieldSuffix(source) {
  let end = 0;
  for (let i = 0; i < source.length;) {
    const ch = source[i++];
    if (ch === ':' || ch === '-') continue;
    if ((ch === '(' && source[i] === ')') || (ch === '[' && source[i] === ']')) {
      i++;
      continue;
    }
    if (ch === '_' && source[i] === '_') {
      while (source[i] === '_') i++;
      continue;
    }
    end = i;
  }
  return source.slice(0, end);
}

// A position printed by itself can denote an approval even without a
// signature marker. A contact detail such as 담당자 연락처 is a different label.
function officeLabel(raw) {
  const name = compact(raw.normalize('NFKC')).replace(/^(?:\d{1,3}[.)]|\(\d{1,3}\)|[가-하]\.)/u, '');
  const text = withoutFieldSuffix(name);
  if (!text || text.length > 32 || /[.「」,]/u.test(text) || /(?:귀중|귀하)$/u.test(text)) return '';
  if (/^(?:(?:\[\]|□)(?:직인|특수관인|청인|관인))+$/u.test(text)) return '';
  const office = /(?:계장|과장|국장|실장|부장|원장|이사장|기관장|조장|반장|소장|회장|관장|팀장|처장|사장|차장|단장|위원장|청장|시장|군수|읍장|면장|동장|수장|지사장|센터장|본부장|학교장|교장|의장|서장|총장|대장|장장|부서장|조합장|장관|차관|사무관|조사관|감사관|감독관|징수관|심사관|조정관|재판관|수사관|담당관|주무관?|서기관|주무자|주사보?|서기보?|교육감|교육장|담당(?:자|직원|공무원)?|이사|위원|간사|대표자?|책임자|연구원|공무원|관리자|총리|도지사|특별자치도지사|대통령|소대장|부총리|교감|비서관|사령관|참모장|영관|준사관|병장|감사자|작성자|인계자|인수자|보고자|검토자|확인자|발의자|주관|군무원|직원|보조원|필수요원|제안자|제출자|확인|입회|심사|검토|전결|협조|결재|감독자|서명자|인감|권한자|권자|간부|책임관|연구자|지도자|전임자|후임자|지사|사무총장|이사장대행|직무대리|직무대행|직무대리자)$/u;
  const rank = /(?:주임|판사|총재|의원|관리관|공보관|집행관|재무관|경리관|회계관|예산관|기획관|연구관|심의관|보좌관|교수|교사|전무|상무|전문관|비서|소방경|소방위|대리|경리|차관보|총괄|주무관보|승인관|대리자)$/u;
  const part = s => approvalMark(s) || office.test(s) || rank.test(s) ||
    /^(?:장|관|상장|상사|중사|하사|원사|연구보조원|수령인|수령자|보증인|인계인|인수인|공약자|확인자|접수자|관계인|직원|인장|직인|관인|날인|출석간사및서기)$/u.test(s);
  // An explanatory parenthesis after an ordinary label does not
  // turn the entire label into the job title inside the parenthesis.
  const qualifier = /^([^()]+)\([^()]+\)$/u.exec(text);
  if (qualifier && !part(qualifier[1]) && !humanLabel(text)) return '';
  const parts = text.split(/[·ᆞㆍ・‧/|,()【】\[\]]/u).filter(Boolean);
  if (parts.some(part) || part(text) || /^(?:신고확인|확인자|검토자직[·ㆍᆞ]성명)/u.test(text)) return text;
  return '';
}

export function signatureValue(value) {
  if (typeof value === 'string') {
    const text = value.normalize('NFKC');
    return /\((?:인|서명(?:또는인)?)\)|印/u.test(compact(text)) || /(?:^|\s)인\)\s*$/u.test(text);
  }
  return !!value && typeof value === 'object' && Object.values(value).some(signatureValue);
}

function decorativeLabel(text) {
  return /(?:귀하|귀중)$|^(?:접수증|수령증|처리절차|처리과정|처리흐름도|년월일|유의사항|작성요령)$/u.test(text);
}

function cellText(cell) {
  return cell.content.filter(b => b.kind === 'p').map(b => b.text).join('');
}

// Stable least-significant-byte passes preserve source order on ties.
// Most documents already have their cells in reading order.
export function numericOrder(items, key) {
  let max = 0;
  let sorted = true;
  for (const item of items) {
    const value = key(item);
    if (value < max) sorted = false;
    if (!Number.isSafeInteger(value) || value < 0) mismatch();
    if (value > max) max = value;
  }
  if (sorted) return items;
  let result = items;
  for (let scale = 1; scale <= max; scale *= 256) {
    const offsets = new Uint32Array(256);
    const digit = item => Math.floor(key(item) / scale) & 255;
    for (const item of result) offsets[digit(item)]++;
    let start = 0;
    for (let i = 0; i < offsets.length; i++) {
      const count = offsets[i];
      offsets[i] = start;
      start += count;
    }
    const ordered = new Array(result.length);
    for (const item of result) ordered[offsets[digit(item)]++] = item;
    result = ordered;
  }
  return result;
}

// Two cells can spell a single approval heading with a blank in between.
// Walk each axis once. Only single letters take part in a split heading.
function splitHead(item, preceding, axis) {
  if (!item.text) {
    item[axis] = preceding?.text ? preceding : preceding?.[axis];
    return;
  }
  const first = preceding?.text ? preceding : preceding?.[axis];
  if (first?.text.length !== 1 || item.text.length !== 1 || first.office || item.office) return;
  const name = officeLabel(first.text + item.text);
  if (!name) return;
  for (let part = item; part; part = part[axis === 'across' ? 'left' : 'above']) {
    part.office = name;
    if (part === first) break;
  }
}

function linkHeadings(items, starts, endingAt, perRow, cols) {
  const roles = new Set();
  let hasDetails = false;
  const edges = new Map();
  for (const [end, row] of endingAt) endingAt.set(end, numericOrder(row, item => item.c));
  for (const item of items) {
    const { r, c, cs, rs, text } = item;
    const left = edges.get(c);
    if (left && left.r + left.rs > r) item.left = left;
    edges.set(c + cs, item);
    const row = endingAt.get(r);
    if (row) {
      let cursor = row.cursor ?? 0;
      while (cursor < row.length && row[cursor].c + row[cursor].cs <= c) cursor++;
      row.cursor = cursor;
      if (row[cursor]?.c <= c) item.above = row[cursor];
    }
    const right = starts.get(r + '/' + (c + cs));
    const below = starts.get((r + rs) + '/' + c);
    splitHead(item, item.left?.r === r ? item.left : null, 'across');
    splitHead(item, item.above?.c === c ? item.above : null, 'down');
    if (/^(?:기안자|검토자|결재권자|협조자)$/u.test(text)) roles.add(text);
    if (/^(?:직위|성명|서명|일자)$/u.test(text)) hasDetails = true;
    // A centred caption with gutters on both sides names neither gutter
    // nor the space below it. A vertically merged caption covers both rows.
    if (text && item.left?.text === '' && (right?.text === '' || right?.text.length > 0 && cs * 2 > cols) &&
        !(perRow.get(r - 1) >= 2 && item.above?.cs === cs && item.above?.text && !item.above.caption) &&
        !item.above?.dataColumn &&
        ((item.left.c === 0 && right.c + right.cs === cols && (perRow.get(r) === 1 || cs * 2 > cols)) ||
        (perRow.get(r) === 1 && item.above?.caption && item.left.c > 0 && right.c + right.cs < cols))) {
      item.caption = true;
      item.left.gutter = true;
    }
    item.dataColumn = item.above?.cs === cs && (item.above.dataColumn ||
      (perRow.get(r - 1) >= 2 && !!item.above.text && !item.above.caption));
    if (!text && item.above?.gutter && item.above.cs === cs) item.gutter = true;
    if (item.office && right?.office) item.run = right.run = true;
    if (item.office && below?.office) item.run = below.run = true;
  }
  return roles.size >= 2 && hasDetails;
}

function approvalMark(text) {
  return /^(?:결재|결제|시행결재|확인|검토|전결|대결|협조|심사|입회|합의|승인|재가|회람|공람|경유|날인|서명|인|印|기안|기안책임|문서통제|감사|검사|감독|심의|의결|심의의결|주무|총무|P\/L)(?:란|자|인|권자)?$/iu.test(text);
}

// Follow touching cell boundaries rather than expanding merged cells into
// a dense grid. A column heading can span several columns and blank rows.
function tableContext(table) {
  const starts = new Map();
  const endingAt = new Map();
  const perRow = new Map();
  const endByColumn = new Map();
  const context = new Map();
  const qualifications = new Set();
  const arrows = new Map();
  const lettering = new Map();
  const ordered = numericOrder(numericOrder(table.cells, cell => cell.c), cell => cell.r);
  for (const cell of ordered) {
    const { r, c, rs, cs } = cell;
    const text = compact(cellText(cell));
    const office = officeLabel(text);
    const item = { cell, text, office, r, c, rs, cs };
    starts.set(r + '/' + c, item);
    if (!endingAt.has(r + rs)) endingAt.set(r + rs, []);
    endingAt.get(r + rs).push(item);
    endByColumn.set((r + rs) + '/' + c, item);
    if (/^[→➜➝➞➨➩➪➭➮⇒⇨▶]+$/u.test(text)) arrows.set(r, (arrows.get(r) ?? 0) + 1);
    if (text) perRow.set(r, (perRow.get(r) ?? 0) + 1);
    if (text.length === 1 && rs > 1 && cs === 1) lettering.set(r, (lettering.get(r) ?? 0) + 1);
    if (/국가기술자격|자격종목및등급/.test(text)) qualifications.add(r);
  }
  const roster = linkHeadings(starts.values(), starts, endingAt, perRow, table.cols);
  // A table used as a page grid (for example a certificate border) has
  // no row of column labels. Do not propose its empty grid lines as data.
  const layoutOnly = ![...perRow.values()].some(n => n >= 2);
  // Claimants usually have a name field. Beside a seal this becomes
  // a signing line; below a process diagram it identifies an actor.
  const actors = new Set();
  for (const item of starts.values()) {
    if (!item.text) continue;
    const { r, c, cs } = item;
    if (arrows.get(r - 2) >= 2 && !perRow.get(r - 1)) actors.add(r);
    const next = starts.get(r + '/' + (c + cs));
    const mark = next?.text === '' ? starts.get(r + '/' + (next.c + next.cs)) : next;
    if (/^(?:[(（](?:서명|날인|인|서명또는인)[)）]|서명|날인)$/u.test(mark?.text)) item.signer = true;
  }
  const procedure = [...starts.values()].find(a => a.cs === table.cols && /^처리(?:절차|흐름도)$/.test(a.text));
  for (const cell of ordered) {
    const { r, c, rs, cs } = cell;
    const item = starts.get(r + '/' + c);
    const { text } = item;
    const previous = item.left;
    const above = item.above;
    const header = above?.text ? above : above?.header;
    // A divider across the full table ends the previous column labels.
    if (text || cs !== table.cols) item.header = header;
    // A full-width summary between column titles and data belongs to no
    // individual column. Look up each column at its original coordinate.
    let column = header;
    if (column?.cs > cs && column.text.length > 25) {
      const prior = endByColumn.get(column.r + '/' + c);
      if (prior?.cs === cs && prior.text) column = prior;
    }
    // A full-width title is not a column name. Printed workflow arrows
    // separate stages; the blank cells below them are visual gutters.
    const diagram = actors.has(r) || arrows.get(r) >= 2 || arrows.get(r - 1) >= 2 ||
      (procedure && arrows.size && r > procedure.r);
    const left = previous && (previous.r === r || (!column?.office && !previous.office)) ? previous.text : '';
    const near = { left, above: column?.cs === table.cols ? '' : column?.text ?? '' };
    const right = starts.get(r + '/' + (c + cs));
    // A date may span six cells: blank, year, blank, month, blank, day.
    if (!text && ((left === '년' && right?.text === '월') || (left === '월' && right?.text === '일'))) {
      near.dateUnit = right.text;
    }
    const below = starts.get((r + rs) + '/' + c);
    const label = right?.text === '';
    const heading = below?.cs === cs && !below.text && perRow.get(r) >= 2;
    const registration = text === '등록번호' ? item : header;
    const credential = registration?.text === '등록번호' && qualifications.has(registration.r);
    const unaligned = above && (above.c !== c || above.cs !== cs) && below?.cs !== cs && !perRow.get(r) && perRow.has(r + rs);
    const aligned = column?.c === c && column.cs === cs;
    const margin = (!left && right?.text && right.cs > cs) ||
      (left && previous?.cs > cs && !right && starts.get(r + '/0')?.text === '');
    // Separator strips below a side heading are not a data column.
    const gutter = !left && c === 0 && table.cols > 3 && right && !right.text && right.cs < cs &&
      starts.get(r + '/' + (right.c + right.cs));
    // A name printed above a data column distinguishes the row's
    // contents (for example a member's position) from approval headings.
    const detail = column && !column.office && aligned && labelName(near.above);
    const role = previous?.office || (column?.office && /서명$/u.test(left) ? '서명' : '');
    const single = role && !previous.run && !column?.office && !previous.above?.office &&
      previous.rs === 1 && previous.cell.content.length === 1 && right?.text !== '' && !right?.office && !approvalMark(role) && !humanLabel(role) &&
      labelName(left, true) && !/[-:]$/u.test(left) && !approvalMark(left.slice(-2)) &&
      !column?.text.endsWith('년월일') && !(layoutOnly && table.rows > 2 && !perRow.has(r - 1));
    const named = !text && left && !previous.signer && (single || (role && detail && !approvalMark(role)));
    if (named && detail) near.left = '';
    else if (named) near.name = left;
    const plain = named || (left && !role && !previous.signer && labelName(left));
    // Follow each heading only across its own contiguous blanks. A new
    // label or a nonempty cell ends the run, even in a merged table.
    const side = role || previous?.acrossOffice;
    const top = column?.cs === table.cols ? '' : column?.office;
    if (!text && !plain && !diagram && cs < table.cols) {
      item.acrossOffice = side && (!detail || approvalMark(side)) ? side : '';
    }
    const office = item.office || (roster && '결재') || (!text && !plain && !diagram &&
      (item.acrossOffice || top));
    const band = starts.get((r - 1) + '/0')?.cs === table.cols &&
      starts.get((r + rs) + '/0')?.cs === table.cols && starts.get((r - 1) + '/0')?.text === '' &&
      starts.get((r + rs) + '/0')?.text === '';
    const decorativeRow = lettering.get(r) >= 3 && lettering.get(r) === perRow.get(r);
    const marginOnly = (decorativeRow || previous?.decorativeRow || (!left && column?.decorativeRow)) || (band && !right && previous?.cs <= cs && previous.left?.text === '' && !aligned) || (item.gutter && !left && !aligned) || previous?.caption || right?.caption || (!left && column?.caption) ||
      (layoutOnly && !left && !column && /^년월일/u.test(right?.text ?? ''));
    item.decorativeRow = decorativeRow;
    const spacer = !text && (marginOnly || !!gutter || decorativeLabel(left) || (!left && decorativeLabel(near.above)) ||
      decorativeLabel(right?.text ?? '') || diagram || /(?:귀중|귀하)$/u.test(left) || cs === table.cols || (layoutOnly && (table.cols >= 20 || (!left && !aligned))) ||
      (margin && perRow.get(r) === 1 && !aligned && !column?.text) || (!left && unaligned));
    const signer = !text && (previous?.signer || (role && /^(?:\(인\)|\(서명\)|서명|날인)$/u.test(right?.text ?? '')));
    const human = (text && item.office === '결재' && '결재') || (signer && '서명') || (diagram && left === '접수' ? '접수번호' : '') || (credential || spacer ? '' : manualCell(text, { left, above: plain ? '' : column?.text ?? '' }));
    context.set(cell, { human, office, near, heading, label, spacer, credential, empty: !text });
  }
  for (const cell of ordered) {
    if (cell.content.length < 2 || !cell.content.every(b => b.kind === 'p')) continue;
    const labels = cell.content.map(b => compact(b.text));
    if (labels.filter(Boolean).length < 2) continue;
    const right = starts.get(cell.r + '/' + (cell.c + cell.cs))?.cell;
    if (right?.rs !== cell.rs || right.content.length !== labels.length ||
        !right.content.every(b => b.kind === 'p')) continue;
    context.get(right).parallel = labels;
  }
  return context;
}

function manualCell(text, near) {
  if (/^(?:접수(?:번호|일시?)|생산등록번호|문서번호|결재일|등록번호|시행번호|시행일|기관코드|서명|관인|직인)$/.test(near.left)) {
    return humanLabel(near.left);
  }
  if (/^(?:서명|날인|관인|직인)$/u.test(near.above) && /^[가-힣]{2,4}$/u.test(text)) {
    return humanLabel(near.above);
  }
  if (text && text !== '년월일') return '';
  return humanLabel(near.left) || humanLabel(near.above);
}

const narrowParagraphs = new WeakSet();
const sourceHashes = new WeakMap();
const packageGaps = new WeakMap();
const measuredCells = new WeakMap();

function isGap(cell) {
  if (cell?.localName !== 'tc') return false;
  if (!measuredCells.has(cell)) measuredCells.set(cell, !!gapSize(cell));
  return measuredCells.get(cell);
}

// 7,200 HWP units per inch. Compare exact units without rounding to mm.
// A stored cell height can be zero or just a minimum. A laid-out line
// taller than this minimum sets the lower bound on the real row height.
function gapSize(cell) {
  const size = children(cell, 'cellSz')[0];
  if (!size) return null;
  const width = Number(size.getAttribute('width'));
  let height = Number(size.getAttribute('height'));
  if (height * 254 < 216000) {
    for (const list of children(cell, 'subList')) {
      for (const p of children(list, 'p')) {
        for (const cache of children(p, 'linesegarray')) {
          for (const line of children(cache, 'lineseg')) {
            height = Math.max(height, Number(line.getAttribute('vertsize')) || 0);
          }
        }
      }
    }
  }
  if ((width > 0 && width * 254 < 288000) || (height > 0 && height * 254 < 216000)) return { width, height };
  return null;
}

// Content intentionally has no cell metrics. When needed, use the same
// marked P2 reading as the writer, including floating and nested tables.
// Keep just the addresses for the lifetime of the actual opened buffer.
export async function rememberGaps(pkg, hwpx, sections) {
  const narrow = sections.some(name => {
    for (const size of pkg.xml(name).getElementsByTagNameNS('*', 'cellSz')) {
      if (isGap(size.parentNode)) return true;
    }
    return false;
  });
  if (!narrow) return;
  const { before } = await sourceIndex(pkg, hwpx);
  const keys = new Set();
  for (const [key, place] of placesOf(before)) if (place?.measuredGap) keys.add(key);
  if (keys.size) packageGaps.set(hwpx, keys);
}

/**
 * The reader flattens sections. When opening a package, supply the section
 * boundaries from the XML. Tables are numbered at entry, before nested tables.
 * @param {Content} content @param {number[]} [starts]
 */
export function placesOf(content, starts = [0], sources, hwpx) {
  const gaps = packageGaps.get(hwpx);
  if (sourceOf(hwpx)) sourceHashes.set(content, inputDigest(hwpx));
  const places = new Map();
  let section = 0;
  let table = 0;
  let numbers = { body: 0, header: 0, footer: 0 };
  const offset = { body: 0, header: 0, footer: 0, table: 0 };
  function record(at, block, extra) {
    const { text, where } = block;
    if (block.masterPage || extra.masterPage || block.note) extra.readOnly = true;
    if (sources) {
      const unit = extra.readOnly ? { readOnly: true } : sources.get(block);
      if (!unit) mismatch();
      unit.offset = { paragraph: offset[where], table: offset.table };
      extra.unit = unit;
    }
    const key = addressKey(at);
    if (gaps?.has(key)) narrowParagraphs.add(block);
    if (narrowParagraphs.has(block)) extra.measuredGap = extra.gap = extra.spacer = true;
    places.set(key, places.has(key) ? null : { at, text, ...extra });
  }
  function visit(block, masterPage = block.masterPage, parentOffice = '') {
    const number = table++;
    const context = tableContext(block);
    for (const cell of block.cells) {
      const info = context.get(cell);
      const nested = cell.content.some(b => b.kind === 'table');
      const multiple = cell.content.filter(b => b.kind === 'p').length > 1;
      let p = 0;
      for (const child of cell.content) {
        if (child.kind === 'table') {
          visit(child, masterPage, parentOffice || info.office);
          continue;
        }
        const at = { section, table: number, row: cell.r, col: cell.c, p: p++ };
        if (child.where !== 'body') at.where = child.where;
        const own = info.credential && compact(child.text) === '등록번호' ? '' : humanLabel(child.text);
        record(at, child, { ...info, office: parentOffice || info.office, masterPage, human: own || info.human, nested, multiple, where: child.where });
      }
    }
  }
  for (const [i, block] of content.entries()) {
    while (starts[section + 1] === i) {
      section++;
      for (const where of Object.keys(numbers)) offset[where] += numbers[where];
      offset.table += table;
      table = 0;
      numbers = { body: 0, header: 0, footer: 0 };
    }
    if (block.kind === 'table') visit(block);
    else {
      const at = { section, paragraph: numbers[block.where]++ };
      if (block.where !== 'body') at.where = block.where;
      record(at, block, { human: humanLabel(block.text), office: officeLabel(block.text), where: block.where });
    }
  }
  bindSamples(places, sourceHashes.get(content));
  if (trusted.has(places)) reserveBodyLines(places);
  // Identify reviewed positions before adding the stricter class B rules.
  for (const place of places.values()) {
    if (!place?.office || place.human || place.approved) continue;
    if (!compact(place.text) || /[:：]\s*$|[_＿]{2,}|\[\s*\]|\(\s*\)|□|년\s+월\s+일/u.test(place.text)) {
      place.human = place.office;
    }
  }
  return places;
}

// In some forms the cells are columns of paragraphs. Both columns have
// the same baseline grid but there is no table row for an individual item.
export function parallelColumns(places) {
  const pairs = new Map();
  for (const place of places.values()) {
    if (!place?.parallel || !place.edition || !place.approved?.some(f => f.kind && f.kind !== 'human')) continue;
    const { at, parallel } = place;
    if (!pairs.has(parallel)) pairs.set(parallel, { labels: parallel, fields: [], at, original: [] });
    const pair = pairs.get(parallel);
    pair.fields.push(place);
  }
  const groups = [];
  for (const pair of pairs.values()) {
    const { labels, fields, at, original } = pair;
    if (fields.filter(f => labels[f.at.p]).length < 2) continue;
    for (let p = 0; p < labels.length; p++) original.push(places.get(addressKey({ ...at, p })).text);
    groups.push(pair);
  }
  return groups;
}

function reserveBodyLines(places) {
  for (const { fields, labels, original } of parallelColumns(places)) {
    const body = fields.find(p => p.approved.some(f => f.kind === 'body' && f.action === 'put'));
    if (!body) continue;
    let next = body.at.p + 1;
    while (next < labels.length && !labels[next] && original[next] === '' && !fields.some(p => p.at.p === next)) next++;
    body.review = { ...body.review, form: body.edition, continuation: next - body.at.p - 1 };
  }
}

// Only the installed, human-reviewed edition is authoritative. A private
// .maps file, an ID supplied by a caller or a modified map confers no rights.
// The reader-only guard independently identifies the exact printed edition.
// Printed digest -> form id, published file digest, distributed file digest.
const editions = new Map([
  ['5a3abcd2f28666f9fe9a59d99cc72d52693cab399be3e3ff611f091380914b41', ['F0088',
    'ab20ab1f517519b6b249a9e69607265546c46440a63a8923f342e2cafdf17ef3', '12edd83d6207ded1022c0de3f528e4e837acb5189caf233935ae6f84a65f5670']],
  ['9cf1e785b02ea0d7e1c5ac6d4cd4e970d6ab1aaf20242e1a89f7b234b01772df', ['F0181',
    'cdd2a159b7a2c58ca2f47d9bc52a6fa098ab0589e6eda5bbbccbc22dd482a2b4', '565fba4eb8dcea36b27f98b12652207fc6687af2983de8c23662323d5f1d1886']],
  ['b02af083fcec08b34f1f5f312db41e00708de0973b5442087ca50b16264be32b', ['F0289',
    '4ea386311af154cba10b45767464d8e27267c3ce4b538de60aa5ce6f3e0e1837', 'b1c9c17776394286c1c9d996e16e8c0e35d23da094a7b41080fa19c9ec5e8252']],
  ['36c98cb5d66e35e1c0a2de9c10901825b2f3cfd9f7643c3a0af53d8a2579deef', ['F0398',
    '100a42ae00fd625517cbdafa9996fe48e8671a1d40d2a7eba4a965131383044a', '490762f9ed7886131180642ba709d88f8cbcfd30b58a1de2874df07f2458f462']],
  ['864b52d174a22e29a7324d770721df788bec86104bfcc0aea819482369f06266', ['F0425',
    '09cee0eb6f89325354aef2ef8f8f18e3b79482531213855a80c7cec63c2fd000', '0ccefdf51b2c1c3f654c6b508c5e8cab6a0e98a09b81fd649361a138e5332413']],
  ['04ad137fccbb0f06a745c625ff01c08c9bc589c46684d75a638612ac2452e041', ['F0547',
    '77a82ef44fe693e2dcd077c12fde14d83bb4ae7e39172f92b5f9337b8e52a70c', '768cd7bb5b57acf36a9f1e2cc808d7ff6697cc00a31ba6ae55ca1a53c6013e06']],
  ['dcc736211ed5a0b737ac5fa9b5a0329c10ec3bbe2c8060957a6c916dad9ecaab', ['F0620',
    '180fd9f6ebe204570d80801981a932a3b8084491142d3bfa22bddcf5700549ea', '4eedd66fc31e35937361494118d00777d0aff17ebebceb6c95bb98633f57c4cd']],
  ['f066d88bbd07561cf253f7b1837d81bda9c6521a885e99b9e29a244074700a50', ['F0633',
    'a45b3d07b737fd3d35a9b1ca57c14e524d16af44d7832df424d58176db4fd43c', '9ec919d743aad0833fff22c3915f9cc28400b72609d1f4bdcbff39ce793b59c2']],
  ['d2ce688ef9549fd51a7059cba7d2db59f5c562dbe5be5cf4e9cd7dcdbba30803', ['F0695',
    '0f310d6034065983befe631b3a256ade22b34fcaa18e3b1bcb12ecdc49615e1e', 'cec7b75eb67c4857f767029a5a2bee5d8663f8ee2718db23bb6de912b091d5a2']],
  ['233b9a24a80099039367cf6f24b37835842521017db6af27585f69dbc9634861', ['F0710',
    '94b026255ccec94593ffbed36e264d63b5e104436330599241ca5b22aacf5593', '04c362f42a02db1743b26a817af24997fcfa250846e23ec2a0b5ca6eba69d407']],
  ['b15a8f63c6582e574a71c1c7ec2276384cf06790336a70aeb4062a63ab2f982c', ['F0731',
    'c00b524e417c6b5a730978b716de48df52d81c05c0657290bebfa086a1db8981', '033615b663bc684ee0f6461fc483833e4591468be5040d11f734e0d28797aba5']],
  ['a7511260cff35cd9861ea3267f3bc83f4ecba5891832f881a97c287ba7edbf4c', ['F0744',
    '86c8d949da1470265da5e546280c34b4e550bcb6c11d98d6832be8362939f4e1', '89e22680fb96131a9d17dd458d44d557be4440003e947a41daa3e08ce5f1408a']],
  ['772033a7d85cb16ad288a6bf5cfdac6e3cab2964633338e3bba9ed5a2e1ac9b7', ['F0745',
    '5eb36496e947f6d42781a5f9b7116bbd07a59a64bd102e5e3103883dc24dc856', '7fb23552bd138486f49a821360f4b9e95efe4f1bd94f93f8a320b5bcb0248994']],
  ['8fe31d2d05e5578fc79596f442cfdc084f8728bed431a189785fd2c7cacd68e7', ['F0761',
    'e6975516501ad745a34c29cf5d249f98fb61ec2a8e83c15a8c485f2ce989361b', 'b955a3f92802d33e71205dfeadd8181eaac32a74b535a25c074315e9e94075c0']],
  ['690fa79faf56347898cdcd7fc3d5410d22c127cb1db22ee9ac95dbe9c0eeb9ab', ['F0764',
    '568fe0d9232469a8502e16d1ab3fd4a452fc3c248e3f4ea58a4dddeb1d5e7c47', 'd94e2420f73e287425848b98a0595116cc8daa96b1332276178eb2a2d4a466ca']],
  ['5e5314d7503765f8878b882bbd1a132fd9fa11012d152576cd6b8231b210066c', ['F0785',
    'e20a4bccc5835a4e22ea7d93bcef61490ca6a824d373d9b61dc0e3b2d1af1a29', '8b415a2e9488185aa9ded8e46685cd34d7363ab62e31272602289e3d67e568d0']],
  ['f1aaa724a61c215e1edac194428cb39077147b81f71fcca891ffc8f90ea622f0', ['F0805',
    '1e82c0489de3a4043966d12672aeb9bf5f06fa2be8df49b66bffb69f2c359dab', '3ba412e41fa955ea75bdf1ae815f482eacd5a76ae4a4824be839e8d05dc95f39']],
  ['fa64f76e3e505a58624884c6b80f0b0dca173ada9719075ce557cc1577fc79f7', ['F0887',
    'c223ff15860f2528cb2d812806a55cf15357a1d8bdc6ea814c7b8a2ed8b29fd1', '97191bbce92791ec60658973f562476e44284ec44b14b949e58ea8f9c35231e3']],
  ['ae4023ed7f65312fd14582c2ee7b9ed392c3b5025bf876bcf9e59b2958da2303', ['F0890',
    '5927e81319c48099adf8de204b1befc071e1430792563dc94aea19cbdc5211d1', '8f9f059796c5bba8f7d90999cb417ada76523edeaea6173cf0eb582863e8507f']],
  ['e2d16ca35b6932bdb59363046037f198eaf547737a982e7afd4a87d7a607db26', ['F0899',
    'f90019399a22ecb3d7307dea40be0b4d300d822b9db412459b6cefbcb6928032', '214ff352f528772a1ad5fb173090e5fc37373c9dd6143293dd98b6ea6b0f4b3e']],
  ['15a7f7a017b90c95e2564c721611db2cc62e0f78e4153d811e8c739aa877609a', ['F0900',
    'f786d4b211361c8a205f9f27129dc7feca545df886f305cc0af8afbef0ab18bb', '6e24ab4417ba7841767fa32e6e2e6f0360447873dc2a140990d6a53c83368faa']],
  ['0d3cf0e6a061ba63520c463ffa2a12f0fb5f56d41ee0b7669c8275e7e0a94d11', ['F1172',
    '26704cab95bb92de907c08c5c0580eb04fc73a9e354ae58b4a37194764755901', '0046882b07d459ea8cdc99ca247cbff83f44fbb879fbb6c9480a607d7c2686eb']],
  ['16947a4b08371e92bebd20f45b71bd9e682616d15933c83b30bafa99f8f8694c', ['F1176',
    'a6f8c0583fbb5891e369677c3aaa71fa5315d97c1c9bab3e3983887d33f11319', '74e2df696daa1e902aa2fbe6a1a9b1845928e4eb9fccef402149fd413dec5350']],
  ['d5e228fb710691db06441033583c5d28ab77d9fe1e86c8d3b9715094b6fdf421', ['F1184',
    '60f991c8136df9a01895ab09b00d6b38e9b9759f3050df3fa033cc4f86f2680c', '761d5c1d3d9c958e7a5c143a7a17f17c07d83cc6cc2acbfb3e1b8860c65270a1']],
  ['28c8a55dd70630ee3553426b259d6ac472175054b24662bb2458aa08e970b867', ['F1192',
    '22fe6038957d001d3b3a1ca0484c634281dd9f388567fd49656f31cfce9a299f', '07477f88e49abca12bee843a529c4c3cbe9de245cb7ff0d51ea082223f88f94d']],
  ['25f432a74e73aaa3c92a9ea4e6f9b943338ce24066d9995d8e1e0b8edde79a17', ['F1195',
    'd7cb152e84569c0824ec12f8e21566cb71bdea50032cf7b52df7fb9ecdb254b7', '7283d2187a506f4bafbe8959a0651c9f480a35da0f1d3561f8f93d2cdf13adaa']],
]);
const trusted = new WeakMap();
const aliases = new WeakMap();
let reviewedFiles;
let catalogue;

function catalogueRows() {
  catalogue ??= readFileSync(join(skill, 'data/forms.ndjson'), 'utf8').split('\n').filter(line => line.trim()).map(JSON.parse);
  return catalogue;
}

// Pin the pair as well as the printed layout. A new catalogue row, map
// or local conversion cannot by itself add a reviewed file.
function filesByDigest() {
  if (reviewedFiles) return reviewedFiles;
  const pins = new Map([...editions.values()].map(([id, original, shipped]) => [id, { original, shipped }]));
  const files = new Map();
  try {
    for (const entry of catalogueRows()) {
      const pin = pins.get(entry.id);
      if (entry.licence?.ship !== true || !pin || entry.sha256 !== pin.shipped ||
          (entry.originalSha256 ?? entry.sha256) !== pin.original) continue;
      files.set(pin.shipped, entry);
      files.set(pin.original, entry);
    }
  } catch {
    return new Map();
  }
  reviewedFiles = files;
  return files;
}

function installed(entry) {
  if (!entry) return null;
  try {
    const map = JSON.parse(readFileSync(join(skill, 'data/maps', entry.id + '.json'), 'utf8'));
    if (map.form === entry.id && map.sha256 === entry.sha256 && !unsafeText(map)) return map;
  } catch {
    return null;
  }
  return null;
}

function ownMap(map, id, sha256) {
  const result = { ...map, form: id, sha256 };
  aliases.set(result, { id, sha256 });
  return result;
}

// A plain Content array or an own-id prefix cannot attest to the source.
// In-memory proposals carry provenance. A serialized map must be checked
// against the opened file again before it can acquire the same privileges.
export function reviewedProposal(places, { id, sha256, hwpx }) {
  const map = trusted.get(places);
  if (!map || !hwpx || inputDigest(hwpx) !== sha256) return null;
  const entry = filesByDigest().get(sha256);
  if (entry?.id !== map.form) return null;
  if (id === entry.id && sha256 === entry.sha256) return structuredClone(map);
  if (id !== 'own-' + sha256.slice(0, 12) || sourceOf(hwpx)?.id !== id) return null;
  return ownMap(structuredClone(map), id, sha256);
}

function canonicalMap(map, places) {
  const alias = aliases.get(map);
  const installed = trusted.get(places);
  if (!alias || !installed || alias.id !== map.form || alias.sha256 !== map.sha256 ||
      filesByDigest().get(alias.sha256)?.id !== installed.form) return map;
  return { ...map, form: installed.form, sha256: installed.sha256 };
}

let exclusions;

function closedPlaces() {
  if (exclusions) return exclusions;
  try {
    const rows = JSON.parse(readFileSync(join(skill, 'data/form-exclusions.json'), 'utf8'));
    const catalogue = new Map(catalogueRows().map(entry => [entry.id, entry.sha256]));
    const rules = new Map();
    for (const row of rows) {
      if (!/^F\d{4}$/u.test(row.form) || !/^[a-f0-9]{64}$/u.test(row.sha256) ||
          catalogue.get(row.form) !== row.sha256 || !Array.isArray(row.places)) continue;
      rules.set(row.printSha256, row);
    }
    exclusions = rules;
    return rules;
  } catch {
    throw new DocError('form-unavailable', '서식별 입력 제외 목록을 읽을 수 없습니다.');
  }
}

// The reader-only guard has no file bytes. Verify the catalogue hash and
// the digest of every printed address and value, including the empty cells.
// No entry in this list can turn a place into a writable one.
function closeReviewed(places, printSha256, sourceHash) {
  const row = closedPlaces().get(printSha256);
  if (!row || (sourceHash && sourceHash !== row.sha256)) return;
  for (const { at, label, human, reason } of row.places) {
    const place = places.get(addressKey(at));
    if (!place?.empty || place.gap || !reason || place.approved) continue;
    const name = publicInput(place)?.label ?? place.office;
    if (name !== label) continue;
    if (human === true) place.human = '결재';
    else place.gap = place.spacer = true;
  }
}

function bindSamples(places, sourceHash) {
  const printed = JSON.stringify([...places].map(([key, place]) => [key, place?.text]));
  const printSha256 = digest(printed);
  const edition = editions.get(printSha256);
  if (!edition) return closeReviewed(places, printSha256, sourceHash);
  const [form, , shipped] = edition;
  const map = installed(filesByDigest().get(shipped));
  if (!map || map.form !== form) return;
  const entries = [...map.fields, ...map.omit.map((item, i) => ({ ...item, key: 'omit' + i, action: 'omit' }))];
  if (entries.some(f => places.get(addressKey(f.at))?.text !== f.expect)) return;
  trusted.set(places, map);
  for (const place of places.values()) if (place) place.edition = form;
  for (const field of entries) {
    const place = places.get(addressKey(field.at));
    if (!place.approved) place.approved = [];
    place.approved.push(field);
  }
  function allow(key, rule) {
    const place = places.get('0/body/' + key);
    if (rule.human) place.human = rule.human;
    place.review = { form, ...rule };
  }
  function swap(key, find, type) {
    allow(key, { swap: find ?? places.get('0/body/' + key).text.trim(), type });
  }
  function omit(key) {
    allow(key, { omit: [places.get('0/body/' + key).text.trim()] });
  }
  if (form === 'F0620' || form === 'F0633') {
    const report = form === 'F0620';
    const notes = report ? 't/0/14/0/' : 't/0/11/0/';
    const first = report ? 0 : 1;
    // Nine more paragraph anchors are already reserved for the draft body.
    if (report) {
      allow('t/0/12/0/0', { continuation: 9 });
      allow('t/1/0/1/0', { omit: ['또는'] });
      for (const row of [0, 1]) for (const col of [0, 2]) {
        allow('t/1/' + row + '/' + col + '/0', { alternativeOffice: true });
      }
    }
    const title = places.get('0/body/' + notes + first);
    if (title?.text !== '비고(이 난은 서식에 포함하지 아니한다)') return;
    function exclude(key, excluded) {
      const text = places.get('0/body/' + key).text;
      allow(key, { omit: [text], excluded });
    }
    for (let i = first; i <= (report ? 1 : 4); i++) exclude(notes + i, 'notes');
    if (report) exclude('t/0/11/2/0', 'instruction');
  } else if (form === 'F0289') {
    allow('p/1', { omit: ['(예시)'] });
    for (const p of [2, 3]) omit('p/' + p);
  } else if (form === 'F0398') {
    allow('p/2', { human: '공고번호', omit: ['0000부', '0000-00'], blankNumber: '0000-00' });
    // Only editorial directions. The application deadlines, postmark and
    // return conditions on p55, p57, p58, p74 and p76 remain printed.
    allow('p/0', { omit: ['(예시) * 반드시 채용계획 내용과 동일하여야 함'] });
    for (const key of ['t/0/0/0/0', 't/3/0/1/0', 't/4/0/1/0', 'p/32']) allow(key, { omit: ['(예시)'] });
    allow('p/18', { omit: [places.get('0/body/p/18').text] });
    allow('p/20', { omit: ['(응시자격 또는 우대조건은 직종의 특성에 따라 결정)'] });
    allow('t/3/1/1/1', { omit: ['(또는 심의회를 거쳐 인정 범위 결정)'] });
    allow('p/54', { omit: ['(3. 응시자격 및 우대조건과 관련있는 서류에 한하여 접수)'] });
    for (const key of ['p/4', 'p/5', 't/1/1/0/0', 't/1/1/1/0', 't/1/1/3/0']) swap(key);
    for (let r = 1; r <= 5; r++) swap('t/3/' + r + '/1/0');
    for (let r = 1; r <= 7; r++) swap('t/5/' + r + '/1/0');
    swap('p/9', '휴직대체 여부 표시');
    swap('p/11', '년(’00.00월~’00.00월 예정)');
    swap('p/17', '_개월');
    swap('p/25', '‘★★.12.31.');
    swap('p/30', '중복인정 * 또는 가장 높은 가산점 1개만 인정 등 중복인정 여부 명시');
    swap('p/55', '’00.00.00.(  ) ~ ’00.00.00.(  )');
    swap('p/57', '____________@korea.kr');
    swap('p/58', '서울특별시 ㅇㅇㅇㅇ');
    swap('p/74', '’00.00.00.( )');
    swap('p/76', '’00.00.00.( ) ~ ’00.00.00.( )');
    swap('p/80', '000-000-0000');
  } else if (form === 'F1176') {
    swap('t/0/7/0/0');
    swap('t/0/7/13/0');
  } else if (form === 'F1192' || form === 'F1195') {
    const row = form === 'F1192' ? 15 : 17;
    const cols = row === 15 ? [2, 6, 13, 19] : [2, 6, 14, 20];
    for (const col of cols) allow('t/0/' + row + '/' + col + '/1', { amount: true });
  } else if (form === 'F0181') {
    allow('t/0/0/0/0', { human: '공고번호', swap: '○○' });
    allow('t/0/0/0/12', { swap: '○○', phone: true });
  } else if (form === 'F0761') {
    swap('t/2/0/2/0', '○ ○ ○(기관명)');
    for (const p of [5, 7, 8, 11, 12, 14, 15, 17, 18]) {
      const key = 't/0/2/0/' + p;
      swap(key, places.get('0/body/' + key).text.match(/…{2,}/u)[0]);
    }
    swap('t/1/1/0/2', '○', 'number');
    swap('t/1/1/0/6', '〇', 'number');
    swap('t/2/1/2/0', '〇', 'position');
  } else if (form === 'F0805') {
    for (const p of [47, 48, 56, 57]) omit('p/' + p);
    swap('t/2/3/0/11', '부분인용, 기각, 인용, 기각, 기각, 부분인용');
    allow('t/1/0/1/0', { openEnd: true });
  } else if (form === 'F0890') {
    for (const key of ['t/0/3/0/3', 't/1/0/0/0', 't/1/0/2/0']) allow(key, { openEnd: true });
  } else if (form === 'F0731') {
    for (const key of ['p/26', 'p/27']) allow(key, { openEnd: true });
  } else if (form === 'F0425') {
    swap('p/1', '2026. 10. 2.(금) 12시', 'embargo');
    swap('t/0/0/3/1', '2026. 10. 2.(금)', 'date');
    for (const p of [1, 3]) swap('t/1/4/0/' + p, '제12조 제2항 각호 중 해당사항을 기재', 'clause');
  } else if (form === 'F0887') {
    allow('p/2', { swap: '<보고부서 ‘과’ 단위, 보고일자>', emptyPrompt: true });
    swap('p/17', '마바사아');
    // These are typesetting hints after the printed end of the report.
    for (let p = 19; p <= 27; p++) {
      const key = 'p/' + p;
      allow(key, { omit: [places.get('0/body/' + key).text.trim()], excluded: 'frame' });
    }
  } else if (form === 'F0899') {
    for (const p of [18, 22]) {
      const key = 'p/' + p;
      allow(key, { omit: [places.get('0/body/' + key).text] });
    }
    swap('p/60', '"예"  당해품목에 한한다');
    allow('p/68', { alternatives: { '(미만 또는 이상)': ['미만', '이상'], '(제조 또는 구매)': ['제조', '구매'] } });
    allow('p/70', { omit: ['(적용기준 명시)'] });
    swap('p/71', '(기준명시)');
  } else if (form === 'F0900') {
    swap('t/1/0/3/0', '08:00', 'time');
    omit('p/3');
  }
}

export function reviewed(place, action, find) {
  const rule = place?.review;
  if (!rule || !find) return false;
  if (action === 'omit') return rule.omit?.includes(find) ?? false;
  return action === 'swap' && (rule.swap === find || Object.hasOwn(rule.alternatives ?? {}, find));
}


const oldName = /^■?행정효율과협업촉진에관한규정시행규칙\[별지제(2|12)호서식\](?:<개정\d{4}\.\d{1,2}\.\d{1,2}\.>)?$/u;
const hints = /^(?:제목|소제목|본문|개요|내용|가나다라)?[（(][^()（）]{0,65}\d{1,2}(?:~\d{1,2})?(?:point|pt|포인트)[^()（）]{0,25}[）)]$/iu;

export function placeholder(text) {
  const s = compact(text);
  if (/^(?:ㅇ{2,}|[OＯ]{2,}|[oｏ]{2,}|_{2,}|△{2,})$/u.test(s)) return true;
  return /^(?:[○〇◯]{2,}(?:부\(처ㆍ청또는위원회등\)|[국과])?|0{2,}|0000\.0{1,2}\.0{1,2}\.(?:\([월화수목금토일]\))?|00:00|행정기관명|위원회명|발신명의|\(제목\)|가나다라)$/u.test(s)
    || hints.test(s);
}

export function printedHint(text, form) {
  const s = compact(text);
  const match = oldName.exec(s);
  if (match) return !form || form === (match[1] === '2' ? 'F0620' : 'F0633');
  return hints.test(s) || /^<보고부서[‘']과[’']단위,보고일자>$/.test(s);
}

function protectedLine(text) {
  const s = compact(text);
  return s.startsWith('※') || (/^■.*별지/.test(s) && !oldName.test(s));
}

// Identical samples on one line are assigned left to right, in field
// order. A partial map of repeated samples would be ambiguous.
export function sampleOffsets(text, find, place) {
  const special = reviewed(place, 'swap', find);
  if (!special && (!placeholder(find) || protectedLine(text) || place?.human)) return [];
  if (special && place.review.type === 'position') return text.startsWith(find) ? [0] : [];
  if (!find) return [];
  const sample = compact(find);
  const offsets = [];
  for (let start = text.indexOf(find); start !== -1; start = text.indexOf(find, start + find.length)) {
    const sides = text.slice(Math.max(0, start - 1), start) + text.slice(start + find.length, start + find.length + 1);
    if (/^[OoＯｏ]+$/u.test(sample) && /[a-zA-ZＯｏ]/u.test(sides)) continue;
    if (/^0+$/.test(sample) && /[0-9]/.test(sides)) continue;
    if (!special && /^[○〇◯ㅇ△_]+$/u.test(sample) && [...sides].some(c => sample.includes(c))) continue;
    offsets.push(start);
  }
  return offsets;
}

export function swapPositions(fields, places) {
  const groups = new Map();
  const positions = new Map();
  for (const field of fields) {
    if (field?.action !== 'swap' || typeof field.find !== 'string') continue;
    const key = addressKey(field.at);
    const place = places.get(key);
    if (!place) continue;
    const id = key + '/' + field.find;
    if (!groups.has(id)) groups.set(id, { offsets: sampleOffsets(place.text, field.find, place), fields: [] });
    groups.get(id).fields.push(field);
  }
  for (const { offsets, fields } of groups.values()) {
    if (offsets.length !== fields.length) continue;
    fields.forEach((field, i) => positions.set(field, offsets[i]));
  }
  return positions;
}

function singleMatch(text, find) {
  return !!find && text.indexOf(find) >= 0 && text.indexOf(find) === text.lastIndexOf(find);
}

export function resolveOmit(item, places, form) {
  const place = places.get(addressKey(item?.at));
  if (place?.readOnly) return null;
  if (reviewed(place, 'omit', item?.find) && place.review.form === form &&
      item.expect === place.text && singleMatch(place.text, item.find)) return { at: place.at, find: item.find };
  if (!place || place.human || protectedLine(place.text) ||
      typeof item.expect !== 'string' || compact(place.text) !== compact(item.expect) ||
      typeof item.find !== 'string' || !printedHint(item.find, form) || !singleMatch(place.text, item.find)) return null;
  if ((oldName.test(compact(item.find)) || compact(item.find).startsWith('비고(')) &&
      compact(item.find) !== compact(place.text)) return null;
  return { at: place.at, find: item.find };
}

const box = /\[\s*\]|［\s*］|□/gu;

/** Return the unique box for each exact option, in printed order. */
export function boxes(text, options) {
  if (instruction(text)) return null;
  const found = [...text.matchAll(box)];
  if (!found.length || found.length !== options.length || /\[√\]|［√］|■/.test(text)) return null;
  for (const prefix of [true, false]) {
    const matches = found.every((m, i) => {
      const start = prefix ? m.index + m[0].length : i ? found[i - 1].index + found[i - 1][0].length : 0;
      const end = prefix ? found[i + 1]?.index ?? text.length : m.index;
      const label = compact(text.slice(start, end));
      const option = compact(options[i]);
      if (prefix && i === found.length - 1) {
        return label === option || (label.startsWith(option) && /^[)）,.]/.test(label.slice(option.length)));
      }
      return label === option;
    });
    if (matches) return found;
  }
  return null;
}

function stringList(value) {
  return Array.isArray(value) && value.length && value.every(s => typeof s === 'string' && compact(s));
}

export function instruction(text) {
  const s = compact(text);
  return protectedLine(text) || /(?:표시|기재|작성|선택|체크|날인|서명|기입|√표|∨표|체크표)(?:를|을|해|하|한|합|할|요령|방법)/u.test(s) ||
    /(?:표시|선택|체크|작성|기입|한다|한다는|합니다|하십시오|바랍니다|됩니다|않습니다|하세요|하시오|할것)[.。]?$/u.test(s);
}

export function calendarDate(year, month, day) {
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  const leap = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
  const days = [0, 31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return y > 0 && m >= 1 && m <= 12 && d >= 1 && d <= days[m];
}

export function unsafeText(value) {
  if (typeof value === 'string') return /[\p{Cf}\u2800\u034f\u115f\u1160\u17b4\u17b5\u180b-\u180f\u3164\ufe00-\ufe0f\uffa0\u{e0100}-\u{e01ef}]/u.test(value);
  return value && typeof value === 'object' && Object.entries(value).some(([k, v]) => unsafeText(k) || unsafeText(v));
}

function labelName(value, isolated = false) {
  const name = compact(value);
  return /^[가-힣A-Za-z][가-힣A-Za-z0-9·ㆍ/()-]{0,23}$/u.test(name) &&
    !/(?:니다|시오|세요|한다|할것|해야|라면|경우|따라|대한|이하|또는|없는자|작성법|유의사항)$/u.test(name) &&
    !instruction(name) && !reservedName(name) && (isolated || !officeLabel(name)) && !decorativeLabel(name);
}

function lineLabel(value) {
  const name = compact(value);
  return labelName(name) && /^(?:[가-힣]{0,9}(?:명|번호|일자|일시|자명|금액|수량|기간|장소|연락처|전화|주소|우편|직급|직위|소속|부서|직책|내용|사유|내역|목록|항목|제목|날짜|시간|금|비고|구분|인원|대상|기관|용도|상호|업체|업무|생년월일|국적|직업|팩스|계좌|메일|성별|나이|학력|경력|지역|금융기관|대표자|담당자|성명및상호)|FAX|E-?mail|TEL)$/iu.test(name);
}

// A numbered field must be a noun label in its entirety. A suffix such as
// "장소" on its own does not make a preceding relative clause editable.
const numberedNames = new Set((
  '성명 주소 소속 직위 직급 직책 연락처 전화번호 생년월일 기관명 성명(한문) 직위(급) ' +
  '관할구역 사유 임기 안건 참석자 참석위원 제안설명 구비서류 접수처 제출서류 결과발표 문의처 문의전화 소재지 규모 명칭 ' +
  '임명(위촉)기간 입찰등록및입찰일시 입찰등록및입찰장소 현장설명실시및장소 낙찰자결정방법 보조금지원신청기간 ' +
  '보조금지원신청대상 보조금지원조건 사업량 사업비 추진시기 기대효과 보조금 소요자금조달방법 소요자금조달계획 ' +
  '급식대상 위원장 위원 간사 영문명 국문명 위치 유치업종 사업시행자 분양시기 협력분야 평가품목 평가항목 ' +
  '문제점 조치결과 담당자연락처 일시및장소 사업일시ㆍ장소 용도 회의종류 출석위원 불참위원 예산과목 ' +
  '품명ㆍ수량 수요기관 공급자 취득원가 보험료 조달수수료 납품기한 계약상대자 발언요지 수량및금액 ' +
  '이유 불참자 참관인 수신 결정이유 관련법규 의견 출장국 해당부서 단위업무 발주자명 대표자명 문서제목 ' +
  '사업수행기간 보조금소요경비조달방법 부담자주소 보조사업의효과 세부사업별소요자금 생산효과및수익성 융자금상환계획 ' +
  '기업운영실태 입찰보증금납부방법 훈련과정 훈련개시일 기타 분석시스템운영체제 복구ㆍ분석에사용한프로그램 증거번호 ' +
  '심의의결사항 위해성평가기관지정일 제거이유 복사(복제)내용 출석간사및서기 내용및결과 사업기관/사업책임자 ' +
  '리스기간 리스료지급조건 잔존가치 리스기간종료후처분조건 회의요청부서 민원인등참여여부 회사(상호)명 ' +
  '대표자(실처분자) 의안명 회의진행사항 심의안건(제목) 보고문서제출기일 계약건명 주사무소의소재지 ' +
  '지정(심사)번호 사고발생부서 수신자(참조)'
).split(' '));

function appendLabel(text) {
  const match = /^([^\r\n:：]+)[:：]\s*$/u.exec(text.trim());
  if (!match) return '';
  const ordered = /^(?:\d{1,3}[.)]|\(\d{1,3}\)|[가나다라마바사아자차카타파하]\.)/u.exec(match[1]);
  const rest = ordered ? match[1].slice(ordered[0].length).trimStart() : match[1];
  if (ordered && /[\u2028\u2029]/u.test(rest)) return '';
  const name = compact(rest);
  if (!ordered) return lineLabel(name) ? name : '';
  if (instruction(name) || reservedName(name) || officeLabel(name)) return '';
  const noun = /^(?:회의|심의|의결|개최|심사|사업|세부사업|보조사업|임명|위촉|면접|선거|입찰|신청|접수|협약|계약|공사|납품|감사|출장|사고|활동|용역|과제|교육|연구|신고|보관|제거|조치|변경|처리|운영|훈련|모집|협의|요청|제출|근무|보고|수행|집행|담당|신청인|사업장)?(?:장소|일자|날짜|시간|일시|기간|기한|목적|개요|내용|안건|결과|방법|명칭|대상|주소|부서|규모|금액|수량|사유|인원|기관|사항|제목|내역|번호|성명|명|명단)$/u;
  return numberedNames.has(name) || noun.test(name) ? name : '';
}

export function canAppend(text) {
  return !!appendLabel(text);
}

const dateLine = /^\s*년\s+월\s+일\s*$/u;

function blankLine(text) {
  const line = text.trim();
  const start = line.search(/[_＿(（\[［]/u);
  if (start < 0) return null;
  const gap = line.slice(start);
  if (!/^(?:_{2,}|＿{2,}|\(\s*\)|（\s*）|\[\s*\]|［\s*］)$/u.test(gap)) return null;
  let label = line.slice(0, start).trimEnd();
  if (label.endsWith(':') || label.endsWith('：')) label = label.slice(0, -1).trimEnd();
  if (!/^[가-힣A-Za-z·ㆍ -]*$/u.test(label)) return null;
  return { label, gap };
}

// Neither spacing nor an item marker licenses an edit. The guard repeats
// the classification from the source, independently of user confirmation.
export function publicInput(place) {
  if (!place || place.readOnly || place.gap || place.where !== 'body' || place.human || place.office || place.note || unsafeText(place.text)) return null;
  if (place.edition && !place.approved?.some(f => f.kind && f.kind !== 'human')) return null;
  const { text, at, near } = place;
  if (!compact(text)) {
    if (at.p !== 0 || place.spacer || !place.empty || place.nested) return null;
    if (place.credential) return { label: '국가기술자격 등록번호', kind: 'text', action: 'put' };
    const label = near.dateUnit ?? near.name ?? [near.left, near.above].find(labelName);
    return label ? { label, kind: 'text', action: 'put' } : null;
  }
  if (instruction(text) || /[\r\n]/u.test(text)) return null;
  if (dateLine.test(text)) return { label: '날짜', kind: 'date', action: 'put', slots: ['년', '월', '일'] };
  const name = appendLabel(text);
  if (name) return { label: name, kind: 'text', action: 'append' };
  const blank = blankLine(text);
  if (blank && (!blank.label || lineLabel(blank.label))) {
    const label = compact(blank.label) || '빈칸';
    const slot = /^[_＿]/u.test(blank.gap) ? blank.gap : blank.gap.at(-1);
    return { label, kind: 'text', action: 'put', slots: [slot] };
  }
  if (!/^\s*(?:\[\s*\]|［\s*］|□)/u.test(text)) return null;
  const options = text.split(box).slice(1).map(s => s.trim());
  if ((options.length === 1 && !/^(?:동의함?|미동의|동의하지 않음|예|아니오|해당|해당없음|신규|변경|유|무)$/u.test(options[0])) ||
      !options.length || options.some(s => !/^(?:[가-힣A-Za-z0-9]{1,12}|동의하지 않음)$/u.test(s) ||
      /(?:니다|시오|세요|한다|하십시오|할것|신청서|보고서|회의록|공고문|유의사항|제출|안내|작성|표시)$/u.test(s)) ||
      options.some(s => !['청인', '특수관인', '관인', '직인'].includes(s) && officeLabel(s)) || new Set(options.map(compact)).size !== options.length || reservedName(options.join(' / '))) return null;
  return { label: options.join(' / '), kind: 'choice', action: 'check', options };
}

// These are exact printed delimiters, not a scan for spaces. Reviewed
// delimiters come only from the installed map. Other fields are checked
// against publicInput before any offsets can be used.
export function slotOffsets(text, slots) {
  const offsets = [];
  let start = 0;
  for (const slot of slots) {
    const at = text.indexOf(slot, start);
    if (at < 0) return null;
    offsets.push(at);
    start = at + slot.length;
  }
  return offsets;
}

function validShortRule(field, shipped) {
  if (field.multiLine !== undefined) {
    return shipped && field.multiLine === true && field.kind === 'text' && !field.slots && !field.short;
  }
  const rule = field.short;
  if (rule === undefined) return true;
  return field.kind === 'text' && rule !== null && typeof rule === 'object' &&
    Number.isSafeInteger(rule.maxLength) && rule.maxLength >= 1 && rule.maxLength <= 200 &&
    [undefined, 'region', 'address'].includes(rule.format) &&
    Object.keys(rule).every(key => key === 'maxLength' || key === 'format');
}

// Only reviewed prose has explicit line breaks. This also applies to each
// slot separately; whitespace already printed on the form is not a value.
export function valueControls(value, multiLine = false) {
  if (Array.isArray(value)) return value.some(v => valueControls(v, multiLine));
  if (typeof value !== 'string') return false;
  const text = multiLine ? value.replaceAll('\n', '') : value;
  return unsafeText(text) || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(text);
}

export function shortValue(field, value) {
  if (field.kind === 'body') return true;
  if (valueControls(value, field.multiLine)) return false;
  if (!field.short) return true;
  if (Array.isArray(value)) return !!field.slots && value.length === field.slots.length &&
    value.every(part => typeof part === 'string' && shortValue(field, part));
  if (typeof value !== 'string' || !value.trim() || [...value].length > field.short.maxLength) return false;
  // A name may end in 다 and a company abbreviation may end in a dot.
  return !/\S\s+\S*[다요오]\.$/u.test(value.trim().normalize('NFC'));
}

export function publicBody(rule) {
  return rule.kind === 'text' && !rule.slots &&
    ((rule.action === 'put' && /(?:내용|본문|목록|사유|기타사항)$/u.test(rule.label)) ||
    (rule.action === 'append' && /^(?:내용|본문|목록|세부내용|주요내용|회의내용|기타사항)$/u.test(rule.label)));
}

function validAction(field, place, swaps, shipped) {
  const { kind, action, slots, find, options } = field;
  if (kind === 'human') return action === 'none';
  if (!shipped) {
    const rule = publicInput(place);
    if (!rule || rule.action !== action || rule.find !== find ||
        !isDeepStrictEqual(rule.options, options) || !isDeepStrictEqual(rule.slots, slots)) return false;
    if (rule.kind !== kind && !(rule.kind === 'text' &&
        (kind === 'date' || (kind === 'body' && publicBody(rule))))) return false;
  }
  if (action === 'check') return stringList(options) && !!boxes(place.text, options);
  if (action === 'swap') return swaps.has(field);
  if (action === 'put') return slots ? stringList(slots) && !!slotOffsets(place.text, slots) : !compact(place.text);
  return action === 'append';
}

/** @param {FieldMap} map @param {Content} content @param {number[]} [starts] @returns {Problem[]} */
export function validateMap(map, content, starts) {
  const problems = [];
  function fail(path, message = '서식과 입력 위치가 일치하지 않습니다.', code = 'map-mismatch') {
    problems.push({ path, code, message });
  }
  if (map?.v !== 1 || typeof map.form !== 'string' || !/^(?:F\d{4}|own-[0-9a-f]{12})$/.test(map.form) ||
      typeof map.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(map.sha256) ||
      !Array.isArray(map.fields) || !Array.isArray(map.omit) || !Array.isArray(content)) {
    fail('$', '서식 번호와 해시, 입력 지도를 확인하십시오.');
    return problems;
  }
  if (unsafeText(map)) {
    fail('$', '입력 지도에서 보이지 않는 문자와 글자 방향 제어 문자를 지우십시오.');
    return problems;
  }
  const places = placesOf(content, starts);
  map = canonicalMap(map, places);
  const shipped = isDeepStrictEqual(map, trusted.get(places));
  const swaps = shipped ? swapPositions(map.fields, places) : new Map();
  const keys = new Set();
  const used = new Map();
  const publicAddresses = new Set();
  function claim(at, find, path, field) {
    const key = addressKey(at);
    if (field?.kind === 'human' && places.get(key).review?.human) return;
    const prior = used.get(key) ?? [];
    const text = places.get(key).text;
    let spans = [[0, Infinity]];
    if (find) {
      const offset = swaps.get(field) ?? text.indexOf(find);
      spans = [[offset, offset + find.length]];
    } else if (field?.kind !== 'body' && field?.action === 'append') spans = [[text.length, text.length + 1]];
    else if (field?.action === 'put' && stringList(field.slots)) {
      const offsets = slotOffsets(text, field.slots, places.get(key));
      if (offsets) spans = offsets.map(pos => [pos, pos + 1]);
    }
    for (const [start, end] of spans) {
      if (prior.some(range => range.start < end && range.end > start)) fail(path, '입력 위치가 겹칩니다.');
      prior.push({ start, end });
    }
    used.set(key, prior);
  }
  let body = false;
  for (const [i, field] of map.fields.entries()) {
    const path = 'fields[' + i + ']';
    const key = addressKey(field?.at);
    const place = places.get(key);
    if (!place || place.readOnly || typeof field.key !== 'string' || !field.key.trim() || keys.has(field.key) ||
        typeof field.label !== 'string' || !field.label.trim() || typeof field.required !== 'boolean' ||
        typeof field.expect !== 'string' || compact(readableSymbols(field.expect)) !== compact(place.text)) {
      fail(path);
      continue;
    }
    keys.add(field.key);
    if (!validShortRule(field, shipped)) fail(path + '.short', '짧은 입력 항목의 형식과 최대 글자 수를 확인하십시오.');
    const reserved = name => reservedName(name) && !(place.credential && compact(name) === '등록번호');
    const sample = reviewed(place, field.action, field.find);
    const special = shipped && (sample || (field.action === 'put' && (place.review?.amount || place.review?.phone)) ||
      (field.action === 'append' && place.review?.openEnd));
    if (special && (readableSymbols(field.expect) !== place.text || map.form !== place.review.form)) {
      fail(path);
      continue;
    }
    if (field.kind !== 'human' && !shipped && (place.human || reserved(field.key) || reserved(field.label))) {
      fail(path, '사람이 직접 채울 항목입니다.', 'human-only');
      continue;
    }
    if (!validAction(field, place, swaps, shipped)) fail(path + '.action');
    if (!shipped && publicAddresses.has(key)) fail(path, '입력 위치가 겹칩니다.');
    if (!shipped) publicAddresses.add(key);
    if (field.kind === 'body') {
      if (body) fail(path, '본문은 한 곳에만 넣을 수 있습니다.');
      body = true;
    }
    if (field.group !== undefined || field.index !== undefined) {
      if (typeof field.group !== 'string' || !field.group.trim() || !index(field.index)) fail(path + '.group');
    }
    if (shipped) claim(field.at, field.action === 'swap' && typeof field.find === 'string' ? field.find : null, path, field);
  }
  for (const [i, item] of map.omit.entries()) {
    const path = 'omit[' + i + ']';
    const hint = shipped && resolveOmit(item, places, map.form);
    if (hint) claim(hint.at, hint.find, path);
    else fail(path);
  }
  return problems;
}

export function children(parent, name) {
  return Array.from(parent.childNodes).filter(n => n.nodeType === 1 && (!name || n.localName === name));
}

// A cell has one text flow. In the section body a page/column break
// starts a new flow, and a floating object has its own independent anchor.
export function paragraphFlows(parent) {
  const groups = [];
  let run;
  const cell = parent.parentNode?.localName === 'tc';
  for (const p of children(parent, 'p')) {
    const anchor = !cell && children(p, 'run').some(r =>
      children(r).some(n => ['tbl', 'pic', 'rect', 'container', 'secPr'].includes(n.localName)));
    if (!run || anchor || (!cell && ['pageBreak', 'columnBreak'].some(k => p.getAttribute(k) === '1'))) {
      run = [];
      groups.push(run);
    }
    run.push(p);
    if (anchor) run = null;
  }
  return groups;
}

// P2 determines the order, text, paragraph splits and section order. Give
// its reader a temporary view with source markers. The original package
// retains its own DOM nodes, and no marker is ever saved in the output.
// Whitespace-only markers preserve P2's distinction between a visible
// floating-table anchor and a run containing only spaces.
function spaceDigits(n) {
  return n.toString(8).replace(/[0-7]/g, digit => String.fromCharCode(0x2000 + Number(digit)));
}

function markedSection(doc, name, token, refs) {
  // Never insert then delete markers among the original DOM siblings.
  // Appending to a temporary view keeps the original nodes as edit targets.
  const controls = new Set(['tab', 'lineBreak', 'nbSpace', 'fwSpace', 'hyphen', 'compose']);
  function mark(parent, tag, node) {
    const value = token + spaceDigits(refs.size) + '\u2009';
    refs.set(value, { node, name, tag });
    const text = doc.createTextNode(value);
    if (parent.localName === 't') parent.appendChild(text);
    else {
      const marker = doc.createElementNS(parent.namespaceURI, parent.prefix ? parent.prefix + ':t' : 't');
      marker.appendChild(text);
      parent.appendChild(marker);
    }
  }
  function copy(node) {
    const view = node.cloneNode(false);
    if (node.localName === 'p') mark(view, 'B', node);
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (node.localName === 't' && (child.nodeType === 3 || child.nodeType === 4) && child.data) {
        mark(view, 'N', child);
      } else if (child.nodeType === 1 && (controls.has(child.localName) || controlText(child) !== undefined)) {
        mark(view, 'N', child);
      }
      view.appendChild(copy(child));
    }
    if (node.localName === 'p') mark(view, 'E', node);
    return view;
  }
  return new TextEncoder().encode(writeXml(copy(doc.documentElement)));
}

async function sourceIndex(pkg, hwpx) {
  const entries = readZip(hwpx);
  checkStructure(entries, pkg);
  const token = '\u200a' + spaceDigits(randomInt(2 ** 44)) + '\u2008';
  const refs = new Map();
  for (const name of pkg.names()) {
    if (/^Contents\/section\d+\.xml$/.test(name)) {
      entries.set(name, markedSection(pkg.xml(name), name, token, refs));
    }
  }
  const { content } = await readHwpxContent(packHwpx(entries));
  const pattern = new RegExp('(' + token + '[\u2000-\u2007]+\u2009)', 'gu');
  const starts = [];
  const stack = [];
  const sources = new WeakMap();
  let section;
  function decode(list) {
    const result = [];
    for (const block of list) {
      // Master pages are separate, immutable parts. Their text and page
      // fields already have their final positions in the reader's output.
      if (block.masterPage) {
        result.push(block);
        continue;
      }
      if (block.kind === 'table') {
        for (const cell of block.cells) cell.content = decode(cell.content);
        result.push(block);
        continue;
      }
      const chunks = block.text.split(pattern);
      const pieces = [];
      let text = chunks[0];
      let begin = false;
      let end = false;
      let owner = stack.at(-1);
      for (let i = 1; i < chunks.length; i += 2) {
        const ref = refs.get(chunks[i]);
        if (!ref) mismatch();
        const { tag } = ref;
        const value = chunks[i + 1];
        if (tag === 'B') {
          begin = true;
          owner = ref;
          stack.push(ref);
          if (section !== ref.name) {
            section = ref.name;
            starts.push(result.length);
          }
        } else if (tag === 'E') {
          if (stack.pop()?.node !== ref.node) mismatch();
          end = true;
        } else if (value) pieces.push({ node: ref.node, value, raw: ref.node.data });
        text += value;
      }
      // A marker alone next to a table or text box creates no real paragraph.
      if (!text && !(begin && end)) continue;
      if (!owner) mismatch();
      checkValueSize(text);
      block.text = text;
      if (isGap(owner.node.parentNode?.parentNode)) narrowParagraphs.add(block);
      sources.set(block, { name: owner.name, p: owner.node, pieces, generated: block.generated ?? '' });
      result.push(block);
    }
    return result;
  }
  const before = decode(content);
  if (sourceOf(hwpx)) sourceHashes.set(before, inputDigest(hwpx));
  if (stack.length) mismatch();
  return { before, starts, sources };
}

export function mismatch() {
  throw new DocError('map-mismatch', '서식과 입력 지도가 일치하지 않습니다.');
}

export function humanOnly() {
  throw new DocError('human-only', '사람이 채울 곳은 비워 두십시오. 서명과 관인이 없는 서식이 필요합니다.');
}

// A printed label, role, or blank signature marker is not evidence of a
// signature. Look for filled values, not for a finite list of blank forms.
export function hasManualValue(place, explicit) {
  const text = place.text.normalize('NFKC').trim();
  if (!text) return false;
  if (place.office && officeLabel(text) && !signatureValue(text) && !humanLabel(text)) return false;
  const s = compact(text);
  if (/^(?:[.()\-]+|20[.]*|[0-]+|[○〇◯ㅇO_]+)$/u.test(s)) return false;
  if (/^(?:【|■|※)/u.test(s)) return false;
  const dispatch = /^시행(?:\s*[:：])?\s*[가-힣A-Za-z]+-(\d+)(?=\s|$|\()/u.exec(text);
  if (dispatch && /[1-9]/u.test(dispatch[1])) return true;
  const number = /^(?:문서번호|접수번호|등록번호|시행번호|기관코드|시행일자?|접수일자?|결재일자?)[:：]?[가-힣A-Za-z-]*[1-9]\d*/u;
  if (number.test(s) && !/[○〇◯ㅇO_]/u.test(s)) return true;
  const signed = /^(?:서명|날인|관인|직인|결재자?)(?:\s*[:：])?\s+([가-힣]{2,5})$/u.exec(text);
  if (signed && !/^(?:또는|직위|협조자|서명|결재권자|검토자|기안자|날인|확인|성명|결재)$/.test(signed[1])) return true;
  if (/^(?:서명|날인|관인|직인|결재자?)[:：][가-힣]{2,5}$/u.test(s)) return true;
  const name = /(?:성명|서명자|신청인|위원장|위원|대표자|담당자|인계자|인수자|입회자)[:：]?([가-힣]{2,5})\((?:서명|인|날인)/u.exec(s);
  const printedRole = /^(?:(?:전?직위|직급|소속|직)?성명|(?:회)?위원장|직급|직위|(?:업체)?대표자|서명|소속|날인|기관장)$/u;
  if (name && !printedRole.test(name[1])) return true;
  const signer = /^([가-힣]{2,4})\s*\((?:서명|날인|인\))/u.exec(text);
  if (signer && !/(?:인|자|장|명|관|부|원|사|급|대표|확인|서명|직위|발신|사람|군수|회사|금고|자치회)$/u.test(signer[1])) return true;
  if (!humanLabel(text) && !/^(?:결|재|년월일|[.()\-]+|[○〇ㅇO_]+)$/u.test(s)) {
    if (explicit && !place.human) return true;
    if (/^\d[.\d/-]*$|^[가-힣]+-\d+$/.test(s)) return true;
    if (/^(서명|관인|결재)$/u.test(place.human) && /^[가-힣]{2,4}$/u.test(s) &&
        !/(?:의견|성명|위원장?|간사|비고|대표|근로자|검토자|처리일|제목|심의|보심위|결정일자?|등록|통지|수리|결과통보)$/u.test(s)) return true;
  }
  return false;
}

function cleanHumanPlaces(places, nodes, fields) {
  const manual = new Set(fields.filter(f => f.kind === 'human').map(f => addressKey(f.at)));
  for (const [key, place] of places) {
    if (place?.readOnly || (!place?.human && !manual.has(key))) continue;
    const p = nodes.get(key)?.p;
    if (!p || p.getElementsByTagNameNS('*', 'pic').length || hasManualValue(place, manual.has(key))) humanOnly();
  }
}

// Plain Content is flat. Translate only a complete, unchanged proposal from
// analyseForm. Addresses in an authored map always mean section-local numbers.
function sectionMap(map, before, starts) {
  if (starts.length < 2 || map.omit?.length !== 0 ||
      !isDeepStrictEqual(map.fields, analyseForm(before).map.fields)) return map;
  const local = [...placesOf(before, starts).values()];
  const addresses = new Map();
  let i = 0;
  for (const key of placesOf(before).keys()) addresses.set(key, local[i++]?.at);
  const fields = map.fields.map(f => ({ ...f, at: addresses.get(addressKey(f.at)) }));
  return { ...map, fields };
}

/** Validate a bound map against both the printed text and the actual XML addresses. */
export async function inspectMap(hwpx, map) {
  if (!map) throw new DocError('map-missing', '먼저 입력 위치를 확인하십시오.');
  const actual = inputDigest(hwpx);
  const entry = filesByDigest().get(actual);
  const ownId = 'own-' + actual.slice(0, 12);
  if (entry && typeof map.form === 'string' && map.form.startsWith('own-') && map.form !== ownId) mismatch();
  const alias = entry && map.form === ownId && (sourceOf(hwpx)?.id === ownId || aliases.has(map));
  if (alias || (actual !== map.sha256 && !matchesSource(hwpx, map.sha256))) {
    const approved = installed(entry);
    if (!approved || (alias && map.sha256 !== actual)) mismatch();
    const canonical = alias ? { ...map, form: entry.id, sha256: entry.sha256 } : map;
    if (!isDeepStrictEqual(approved, canonical)) mismatch();
    map = canonical;
  }
  const pkg = await openHwpx(hwpx);
  const { before, starts, sources } = await sourceIndex(pkg, hwpx);
  map = sectionMap(map, before, starts);
  const index = { starts, nodes: new Map() };
  const problems = validateMap(map, before, index.starts);
  if (problems.some(p => p.code === 'human-only')) humanOnly();
  if (problems.length) mismatch();
  const places = placesOf(before, starts, sources);
  const current = new Map();
  for (const [key, place] of places) {
    const unit = place?.unit;
    if (!unit || (!unit.readOnly && unit.generated + unit.pieces.map(part => part.value).join('') !== place.text)) mismatch();
    index.nodes.set(key, unit);
    current.set(key, place.text);
  }
  if (map.form.startsWith('own-')) cleanHumanPlaces(places, index.nodes, map.fields);
  const shipped = isDeepStrictEqual(map, trusted.get(places));
  if (shipped && entry?.id !== map.form) mismatch();
  const origin = shipped ? { type: entry.type, institution: entry.institution } : sourceOf(hwpx);
  return { pkg, before, index, places, current, map, shipped, origin };
}

async function checked(id, map, env, options) {
  if (map?.form !== id) mismatch();
  const { entry, hwpx } = await loadForm({ id, network: false, env }, options);
  if (entry.sha256 !== map.sha256) mismatch();
  const result = await inspectMap(hwpx, map);
  return result.shipped && id !== result.map.form ? ownMap(result.map, id, entry.sha256) : result.map;
}

/** @param {string} id @param {NodeJS.ProcessEnv} [env] @returns {Promise<FieldMap|null>} */
export async function loadMap(id, env = process.env, options = {}) {
  checkId(id);
  if (id.startsWith('own-') && [...filesByDigest().keys()].some(sha => 'own-' + sha.slice(0, 12) === id)) {
    const { entry, hwpx } = await loadForm({ id, network: false, env }, options);
    const edition = filesByDigest().get(entry.sha256);
    if (edition) {
      const map = installed(edition);
      if (!map) mismatch();
      const result = await inspectMap(hwpx, map);
      if (!result.shipped) mismatch();
      return ownMap(map, id, entry.sha256);
    }
  }
  const file = id + '.json';
  let bytes = id.startsWith('F') ? await cached(join(options.root ?? skill, 'data/maps', file)) : null;
  if (!bytes) {
    const dir = await privateArea(env, '.maps', false);
    if (!dir) return null;
    bytes = await cached(join(dir, file), undefined, env);
  }
  if (!bytes) return null;
  let map;
  try {
    map = JSON.parse(bytes);
  } catch {
    mismatch();
  }
  return checked(id, map, env, options);
}

/** @param {FieldMap} map @param {NodeJS.ProcessEnv} [env] */
export async function saveMap(map, env = process.env, options = {}) {
  checkId(map?.form);
  const json = JSON.stringify(map);
  const validated = await checked(map.form, JSON.parse(json), env, options);
  const dir = await privateArea(env, '.maps', true);
  await saveCache(join(dir, validated.form + '.json'), json + '\n');
}
