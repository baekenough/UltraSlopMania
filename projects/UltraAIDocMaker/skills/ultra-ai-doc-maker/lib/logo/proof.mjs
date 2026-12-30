import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import { parseXml } from '../adapters/xml.mjs';
import { readZip } from '../adapters/zip.mjs';
import { headCell } from '../hwpx/logo.mjs';

const decoder = new TextDecoder();
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const emuPerUnit = 127;
// 20 mm x 18 mm in units of 1/7200 inch.
const limit = { width: 5669, height: 5102 };

const hancom = 'http://www.hancom.co.kr/hwpml/2011/';
const drawingNs = 'http://schemas.openxmlformats.org/drawingml/2006/';
const relationsNs = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

function elements(node, name) {
  return Array.from(node.getElementsByTagNameNS('*', name));
}

const children = node => Array.from(node.childNodes).filter(child => child.nodeType === 1);
const compact = text => text.replace(/\s/gu, '');
const escape = text => text.replace(/[&<>"]/g, sign => '&#' + sign.charCodeAt(0) + ';');

function documents(entries, pattern) {
  return Array.from(entries).filter(([name]) => pattern.test(name))
    .map(([name, bytes]) => [name, parseXml(decoder.decode(bytes))]);
}

// Written out or left out, these mean the same.
const defaults = new Set(['xfrm@rot=0', 'srcRect@l=0', 'srcRect@t=0', 'srcRect@r=0', 'srcRect@b=0']);

/** Everything that an element says, except defaults and the attributes named in `free`. */
function shape(node, free) {
  const attributes = Array.from(node.attributes)
    .filter(({ name, localName }) => !/^xmlns(?::|$)/.test(name) && !free.includes(node.localName + '@' + localName))
    .filter(({ localName, value }) => !defaults.has(node.localName + '@' + localName + '=' + value))
    .map(({ namespaceURI, localName, value }) => [namespaceURI ?? '', localName, value].join(' ')).sort();
  const inner = Array.from(node.childNodes).flatMap(child => {
    if (child.nodeType === 1) return [shape(child, free)];
    return child.nodeType === 8 || !child.nodeValue.trim() ? [] : [child.nodeValue];
  });
  return [node.namespaceURI, node.localName, attributes, inner];
}

// A list of forbidden changes would always miss one. The picture must be
// exactly what stands in the text: whole, upright, not moved, not recoloured.
function same(node, expected, free) {
  return JSON.stringify(shape(node, free)) === JSON.stringify(shape(parseXml(expected).documentElement, free));
}

const matrix = name => `<hc:${name} e1="1" e2="0" e3="0" e4="0" e5="1" e6="0"/>`;
const none = 'left="0" right="0" top="0" bottom="0"';
// Order and lock say nothing about the only picture, which stands in the text.
const hwpxFree = ['pic@id', 'pic@instid', 'pic@zOrder', 'pic@lock', 'img@binaryItemIDRef'];
const hwpxPicture = (w, h, text) => `<hp:pic xmlns:hp="${hancom}paragraph" xmlns:hc="${hancom}core" zOrder="0"
  numberingType="PICTURE" textWrap="TOP_AND_BOTTOM" textFlow="BOTH_SIDES" lock="0" dropcapstyle="None" href="" groupLevel="0" reverse="0">
  <hp:offset x="0" y="0"/><hp:orgSz width="${w}" height="${h}"/><hp:curSz width="${w}" height="${h}"/><hp:flip horizontal="0" vertical="0"/>
  <hp:rotationInfo angle="0" centerX="${Math.floor(w / 2)}" centerY="${Math.floor(h / 2)}" rotateimage="1"/>
  <hp:renderingInfo>${['transMatrix', 'scaMatrix', 'rotMatrix'].map(matrix).join('')}</hp:renderingInfo>
  <hp:imgRect><hc:pt0 x="0" y="0"/><hc:pt1 x="${w}" y="0"/><hc:pt2 x="${w}" y="${h}"/><hc:pt3 x="0" y="${h}"/></hp:imgRect>
  <hp:imgClip left="0" right="${w}" top="0" bottom="${h}"/><hp:inMargin ${none}/><hp:imgDim dimwidth="${w}" dimheight="${h}"/>
  <hc:img bright="0" contrast="0" effect="REAL_PIC" alpha="0"/><hp:effects/>
  <hp:sz width="${w}" widthRelTo="ABSOLUTE" height="${h}" heightRelTo="ABSOLUTE" protect="0"/>
  <hp:pos treatAsChar="1" affectLSpacing="0" flowWithText="1" allowOverlap="0" holdAnchorAndSO="0" vertRelTo="PARA" horzRelTo="PARA"
    vertAlign="TOP" horzAlign="LEFT" vertOffset="0" horzOffset="0"/>
  <hp:outMargin ${none}/><hp:shapeComment>${escape(text)}</hp:shapeComment></hp:pic>`;

const wordFree = ['docPr@id', 'docPr@name', 'blip@embed'];
const wordPicture = (w, h, text) => `<wp:inline xmlns:wp="${drawingNs}wordprocessingDrawing" xmlns:a="${drawingNs}main"
  xmlns:pic="${drawingNs}picture" distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${w}" cy="${h}"/>
  <wp:effectExtent t="0" r="0" b="0" l="0"/><wp:docPr descr="${escape(text)}"/>
  <wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>
  <a:graphic><a:graphicData uri="${drawingNs}picture"><pic:pic>
  <pic:nvPicPr><pic:cNvPr id="0" name="" descr=""/><pic:cNvPicPr><a:picLocks noChangeAspect="1" noChangeArrowheads="1"/></pic:cNvPicPr></pic:nvPicPr>
  <pic:blipFill><a:blip cstate="none"/><a:srcRect/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>
  <pic:spPr bwMode="auto"><a:xfrm><a:off x="0" y="0"/><a:ext cx="${w}" cy="${h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>
  </pic:pic></a:graphicData></a:graphic></wp:inline>`;

// Bold that is switched off. Any other property may hide or move the picture.
function plainRun(node) {
  return node.localName === 'rPr' && children(node).every(child =>
    ['b', 'bCs'].includes(child.localName) && ['0', 'false', 'off'].includes(attribute(child, 'val')));
}

/** The picture alone in its run, the run alone in its paragraph, the paragraph alone in the cell. */
function alone(node, names) {
  let current = node;
  for (const name of names) {
    const parent = current.parentNode;
    // The generator leaves an empty text element behind the picture.
    const others = children(parent).filter(child => child !== current && !['cellAddr', 'cellSpan', 'cellSz', 'cellMargin', 'tcPr', 'pPr'].includes(child.localName));
    const silent = child => plainRun(child) || (child.localName === 't' && !child.textContent && !children(child).length);
    if (parent.localName !== name || !others.every(silent)) return null;
    current = parent;
  }
  return current;
}

const zero = attribute => Number(attribute.value) === 0;
const attribute = (node, name) => Array.from(node?.attributes ?? []).find(item => item.localName === name)?.value;
const child = (node, name) => node && children(node).find(item => item.localName === name);
const has = (node, expected) => Boolean(node) && Object.entries(expected).every(([name, value]) => attribute(node, name) === String(value));

function hwpxLine(entries, id) {
  const header = parseXml(decoder.decode(entries.get('Contents/header.xml')));
  const [style, ...more] = elements(header, 'paraPr').filter(node => node.getAttribute('id') === id);
  if (!style || more.length) return false;
  const margins = elements(style, 'margin').flatMap(children);
  const aligned = elements(style, 'align');
  const spacing = elements(style, 'lineSpacing');
  // A line of fixed height would cut the picture off.
  return aligned.length > 0 && aligned.every(node => node.getAttribute('horizontal') === 'LEFT') &&
    spacing.length > 0 && spacing.every(node => has(node, { type: 'PERCENT', value: 100 })) &&
    elements(style, 'heading').every(node => node.getAttribute('type') === 'NONE') &&
    margins.length > 0 && margins.every(node => Number(node.getAttribute('value')) === 0);
}

/** The letterhead itself: where the table stands, how the cell reads, and that the picture has room in it. */
function hwpxRoom(cell, width, height) {
  const table = cell.parentNode?.parentNode;
  const [run, line, section] = [table?.parentNode, table?.parentNode?.parentNode, table?.parentNode?.parentNode?.parentNode];
  const row = children(cell.parentNode).filter(node => node.localName === 'tc');
  const total = row.reduce((sum, node) => sum + Number(attribute(child(node, 'cellSz'), 'width')), 0);
  const size = child(cell, 'cellSz');
  const margin = Object.fromEntries(['left', 'right', 'top', 'bottom'].map(side => [side, 141]));
  return table?.localName === 'tbl' && run?.localName === 'run' && line?.localName === 'p' && section?.localName === 'sec' &&
    has(table, { cellSpacing: 0, textWrap: 'TOP_AND_BOTTOM' }) &&
    has(child(table, 'sz'), { width: total, widthRelTo: 'ABSOLUTE' }) &&
    has(child(table, 'pos'), { treatAsChar: 1, vertRelTo: 'PARA', horzRelTo: 'PARA', vertAlign: 'TOP', horzAlign: 'LEFT', vertOffset: 0, horzOffset: 0 }) &&
    has(child(table, 'outMargin'), { left: 0, right: 0, top: 0 }) &&
    has(child(table, 'inMargin'), { left: 140, right: 140, top: 140, bottom: 140 }) &&
    has(cell, { hasMargin: 0 }) && has(child(cell, 'cellSpan'), { colSpan: 1, rowSpan: 1 }) && has(child(cell, 'cellMargin'), margin) &&
    has(child(cell, 'subList'), { textDirection: 'HORIZONTAL', lineWrap: 'BREAK', vertAlign: 'CENTER' }) &&
    width + 282 <= Number(attribute(size, 'width')) && height + 282 <= Number(attribute(size, 'height'));
}

function fromHwpx(bytes) {
  const entries = readZip(bytes);
  const manifest = parseXml(decoder.decode(entries.get('Contents/content.hpf')));
  const parts = documents(entries, /^Contents\/(?:section|masterpage)\d+\.xml$/i);
  const pictures = parts.flatMap(([, document]) => elements(document, 'pic'));
  const files = Array.from(entries.keys()).filter(name => /^BinData\/./i.test(name));
  const [picture] = pictures;
  if (pictures.length !== 1 || files.length !== 1) return { count: Math.max(pictures.length, files.length) };
  const id = elements(picture, 'img')[0]?.getAttribute('binaryItemIDRef');
  const items = elements(manifest, 'item').filter(node => node.getAttribute('id') === id);
  const embedded = items.length === 1 && has(items[0], { 'media-type': 'image/png', isEmbeded: 1 });
  const data = embedded ? entries.get(items[0].getAttribute('href')) : null;
  const [size] = elements(picture, 'sz');
  const width = Number(size?.getAttribute('width'));
  const height = Number(size?.getAttribute('height'));
  const first = parts.find(([name]) => /section0\.xml$/i.test(name))?.[1];
  const cell = first && headCell(first, 1, 0);
  const name = compact((first && headCell(first, 1, 1))?.textContent ?? '');
  const paragraph = alone(picture, ['run', 'p']);
  return {
    count: 1, data, name, width: width * emuPerUnit, height: height * emuPerUnit,
    placed: Boolean(cell && paragraph) && alone(picture, ['run', 'p', 'subList', 'tc']) === cell &&
      hwpxLine(entries, paragraph.getAttribute('paraPrIDRef')) && hwpxRoom(cell, width, height),
    whole: same(picture, hwpxPicture(width, height, name + ' 로고'), hwpxFree),
  };
}

function wordCells(document) {
  const [table] = elements(document, 'tbl');
  const row = table && children(table).filter(node => node.localName === 'tr')[1];
  return row ? children(row).filter(node => node.localName === 'tc') : [];
}

function wordLine(paragraph) {
  const [style] = children(paragraph).filter(node => node.localName === 'pPr');
  if (!style) return false;
  const rules = {
    wordWrap: () => true,
    ind: node => Array.from(node.attributes).every(zero),
    jc: node => Array.from(node.attributes).every(({ value }) => value === 'left'),
    // A line of exact height would cut the picture off.
    spacing: node => Array.from(node.attributes).every(attribute => {
      if (['after', 'before'].includes(attribute.localName)) return zero(attribute);
      return attribute.localName !== 'lineRule' || attribute.value !== 'exact';
    }),
  };
  const list = children(style);
  return list.some(node => node.localName === 'jc') &&
    list.every(node => Object.hasOwn(rules, node.localName) && rules[node.localName](node));
}

const only = (node, names) => Boolean(node) && children(node).every(item => names.includes(item.localName));
const twipsPerEmu = 1 / 635;

/** The same for Word. A property that is not in these lists could move, turn or hide the picture. */
function wordRoom(document, cell, width, height) {
  const row = cell.parentNode;
  const table = row.parentNode;
  const style = child(table, 'tblPr');
  const own = child(cell, 'tcPr');
  const grid = child(table, 'tblGrid');
  const columns = grid ? children(grid).map(node => Number(attribute(node, 'w'))) : [];
  const margins = child(own, 'tcMar');
  const limits = child(row, 'trPr');
  const height20 = child(limits, 'trHeight');
  const needed = height * twipsPerEmu + 56;
  const free = ['atLeast', 'auto', undefined].includes(attribute(height20, 'hRule'));
  return table.parentNode === child(document.documentElement, 'body') &&
    only(style, ['tblW', 'jc', 'tblInd', 'tblBorders', 'tblLayout']) && has(child(style, 'jc'), { val: 'left' }) &&
    has(child(style, 'tblInd'), { type: 'dxa', w: 0 }) && has(child(style, 'tblLayout'), { type: 'fixed' }) &&
    has(child(style, 'tblW'), { type: 'dxa', w: columns.reduce((sum, value) => sum + value, 0) }) &&
    only(limits, ['cantSplit', 'trHeight']) && (free || Number(attribute(height20, 'val')) >= needed) &&
    only(own, ['tcW', 'gridSpan', 'tcBorders', 'tcMar', 'vAlign']) && has(child(own, 'tcW'), { type: 'dxa', w: columns[0] }) &&
    (!child(own, 'gridSpan') || has(child(own, 'gridSpan'), { val: 1 })) && has(child(own, 'vAlign'), { val: 'center' }) &&
    margins && children(margins).length === 4 && children(margins).every(node => has(node, { type: 'dxa', w: 28 })) &&
    width * twipsPerEmu + 56 <= columns[0];
}

/** Type of a part as Word looks it up: its own entry, else that of the file ending. */
function partType(entries, name) {
  const types = parseXml(decoder.decode(entries.get('[Content_Types].xml'))).documentElement;
  const own = children(types).filter(node => node.localName === 'Override' && node.getAttribute('PartName') === '/' + name);
  const ending = posix.extname(name).slice(1).toLowerCase();
  const found = own.length ? own : children(types)
    .filter(node => node.localName === 'Default' && node.getAttribute('Extension').toLowerCase() === ending);
  return found.length === 1 ? found[0].getAttribute('ContentType') : null;
}

function relationTarget(entries, part, id) {
  const relations = entries.get(posix.dirname(part) + '/_rels/' + posix.basename(part) + '.rels');
  if (!relations) return null;
  const found = elements(parseXml(decoder.decode(relations)), 'Relationship').filter(node => node.getAttribute('Id') === id);
  const [relation] = found;
  if (found.length !== 1 || relation.getAttribute('TargetMode') === 'External' ||
      relation.getAttribute('Type') !== relationsNs + '/image') return null;
  const target = relation.getAttribute('Target');
  const name = posix.join(target.startsWith('/') ? '' : posix.dirname(part), target).replace(/^\//, '');
  return partType(entries, name) === 'image/png' ? entries.get(name) : null;
}

function fromDocx(bytes) {
  const entries = readZip(bytes);
  const pictures = documents(entries, /^word\/[^/]+\.xml$/).flatMap(([part, document]) =>
    ['blip', 'imagedata'].flatMap(name => elements(document, name)).map(node => ({ part, document, node })));
  const files = Array.from(entries.keys()).filter(name => /^word\/(?:media|embeddings)\/./i.test(name));
  if (pictures.length !== 1 || files.length !== 1) return { count: Math.max(pictures.length, files.length) };
  const [{ part, document, node }] = pictures;
  const data = relationTarget(entries, part, node.getAttributeNS(relationsNs, 'embed'));
  let drawing = node;
  while (drawing && drawing.localName !== 'drawing') drawing = drawing.parentNode;
  const frames = drawing ? children(drawing) : [];
  const [extent] = drawing ? elements(drawing, 'extent') : [];
  const width = Number(extent?.getAttribute('cx'));
  const height = Number(extent?.getAttribute('cy'));
  const [cell, next] = part === 'word/document.xml' ? wordCells(document) : [];
  const name = compact(next?.textContent ?? '');
  const paragraph = drawing && alone(drawing, ['r', 'p']);
  return {
    count: 1, data, name, width, height,
    placed: Boolean(cell && paragraph) && alone(drawing, ['r', 'p', 'tc']) === cell && wordLine(paragraph) &&
      wordRoom(document, cell, width, height),
    whole: frames.length === 1 && same(frames[0], wordPicture(width, height, name + ' 로고'), wordFree),
  };
}

/** Width and height as the file of the picture itself says. */
function pictureSize(data) {
  const view = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  const png = view.length > 24 && view.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));
  return png ? { width: view.readUInt32BE(16), height: view.readUInt32BE(20) } : null;
}

function fits(found, size) {
  const width = found.width / emuPerUnit;
  const height = found.height / emuPerUnit;
  // Both sides are rounded down to whole units, so the ratio may be off by one unit.
  const straight = Math.abs(width * size.height - height * size.width) <= Math.max(size.width, size.height);
  return straight && width <= limit.width && height <= limit.height &&
    (width >= limit.width / 2 || height >= limit.height / 2);
}

function inspect(label, read, bytes, logo, differences) {
  let found;
  try {
    found = read(bytes);
  } catch {
    differences.push(label + '의 그림을 읽지 못했습니다.');
    return;
  }
  if (found.count !== 1) {
    differences.push(label + '의 그림 수가 ' + found.count + '개입니다.');
    return;
  }
  const size = found.data ? pictureSize(found.data) : null;
  if (!found.data || digest(found.data) !== logo.sha256) differences.push(label + '의 그림이 등록한 로고와 다릅니다.');
  else if (!size || !fits(found, size)) differences.push(label + '의 로고 크기나 비율이 맞지 않습니다.');
  if (!found.placed) differences.push(label + '의 로고가 기관명 줄 왼쪽 끝에 있지 않습니다.');
  if (!found.whole) differences.push(label + '의 로고가 잘리거나 옮겨지거나 바뀌었습니다.');
  return found;
}

/**
 * Independent of the converter: both files hold exactly one picture, the
 * registered one, whole and unchanged, in the same place and size.
 * @param {Uint8Array} hwpx @param {Uint8Array} docx @param {{sha256:string}} logo
 * @returns {{equal:boolean, differences:string[]}}
 */
export function proveLogo(hwpx, docx, logo) {
  const differences = [];
  const a = inspect('HWPX', fromHwpx, hwpx, logo, differences);
  const b = inspect('DOCX', fromDocx, docx, logo, differences);
  if (a && b) {
    const near = (x, y) => Math.abs(x - y) <= emuPerUnit;
    if (!near(a.width, b.width) || !near(a.height, b.height)) differences.push('두 파일에서 로고의 크기가 다릅니다.');
    if (!a.name || a.name !== b.name) differences.push('두 파일에서 로고 옆의 기관명이 다릅니다.');
  }
  return { equal: differences.length === 0, differences };
}
