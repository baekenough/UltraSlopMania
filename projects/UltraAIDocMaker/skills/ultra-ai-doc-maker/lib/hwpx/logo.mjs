import { DocError } from '../core/types.mjs';

// The handbook allows 2 cm x 2 cm at the left end of the line with the name
// (p. 58). More than 18 mm in height would move the lines below.
const unitsPerMm = 7200 / 25.4;
const maxWidth = Math.round(20 * unitsPerMm);
const maxHeight = Math.round(18 * unitsPerMm);
const paragraphNs = 'http://www.hancom.co.kr/hwpml/2011/paragraph';
const coreNs = 'http://www.hancom.co.kr/hwpml/2011/core';

function elements(node, name) {
  return Array.from(node.getElementsByTagNameNS('*', name));
}

function noPlace() {
  return new DocError('hwpx-invalid', '로고를 넣을 자리를 찾지 못해 로고 없이 문서를 만들었습니다.');
}

const compact = text => text.replace(/\s/gu, '');

/** Cell of the first table by its printed address. */
export function headCell(section, row, column) {
  const [table] = elements(section, 'tbl');
  return table && elements(table, 'tc').find(cell => {
    const [address] = elements(cell, 'cellAddr');
    return address?.getAttribute('rowAddr') === String(row) && address.getAttribute('colAddr') === String(column);
  });
}

function numbers(node, ...names) {
  return names.map(name => Number(node?.getAttribute(name)));
}

// Leave the document alone unless the generated letterhead is exactly as expected.
function findPlace(section, institution) {
  const cell = headCell(section, 1, 0);
  const name = headCell(section, 1, 1);
  if (!cell || !name || !institution || compact(name.textContent) !== compact(institution)) throw noPlace();
  const runs = elements(cell, 'run');
  const objects = ['pic', 'tbl', 'rect', 'container', 'ole', 'ctrl'].some(kind => elements(cell, kind).length);
  if (cell.textContent.trim() || objects || runs.length !== 1 || elements(cell, 'p').length !== 1) throw noPlace();
  const [width, height] = numbers(elements(cell, 'cellSz')[0], 'width', 'height');
  const [left, right, top, bottom] = numbers(elements(cell, 'cellMargin')[0], 'left', 'right', 'top', 'bottom');
  const box = { width: Math.min(maxWidth, width - left - right), height: Math.min(maxHeight, height - top - bottom) };
  if (!(box.width >= maxWidth / 2 && box.height >= maxHeight / 2)) throw noPlace();
  return { run: runs[0], paragraph: elements(cell, 'p')[0], box };
}

function fit({ width, height }, box) {
  const scale = Math.min(box.width / width, box.height / height);
  return { width: Math.max(1, Math.floor(width * scale)), height: Math.max(1, Math.floor(height * scale)) };
}

function build(document, [name, attributes = {}, children = []]) {
  const node = document.createElementNS(name.startsWith('hc:') ? coreNs : paragraphNs, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  for (const child of children) {
    node.appendChild(typeof child === 'string' ? document.createTextNode(child) : build(document, child));
  }
  return node;
}

// The same element that the generator writes for a picture in the text.
function picture(id, item, { width, height }, description) {
  const unit = { e1: 1, e2: 0, e3: 0, e4: 0, e5: 1, e6: 0 };
  const none = { left: 0, right: 0, top: 0, bottom: 0 };
  return ['hp:pic', {
    id, zOrder: 0, numberingType: 'PICTURE', textWrap: 'TOP_AND_BOTTOM', textFlow: 'BOTH_SIDES', lock: 0,
    dropcapstyle: 'None', href: '', groupLevel: 0, instid: id, reverse: 0,
  }, [
    ['hp:offset', { x: 0, y: 0 }],
    ['hp:orgSz', { width, height }],
    ['hp:curSz', { width, height }],
    ['hp:flip', { horizontal: 0, vertical: 0 }],
    ['hp:rotationInfo', { angle: 0, centerX: Math.floor(width / 2), centerY: Math.floor(height / 2), rotateimage: 1 }],
    ['hp:renderingInfo', {}, [['hc:transMatrix', unit], ['hc:scaMatrix', unit], ['hc:rotMatrix', unit]]],
    ['hp:imgRect', {}, [
      ['hc:pt0', { x: 0, y: 0 }], ['hc:pt1', { x: width, y: 0 }],
      ['hc:pt2', { x: width, y: height }], ['hc:pt3', { x: 0, y: height }],
    ]],
    ['hp:imgClip', { left: 0, right: width, top: 0, bottom: height }],
    ['hp:inMargin', none],
    ['hp:imgDim', { dimwidth: width, dimheight: height }],
    ['hc:img', { binaryItemIDRef: item, bright: 0, contrast: 0, effect: 'REAL_PIC', alpha: 0 }],
    ['hp:effects'],
    ['hp:sz', { width, widthRelTo: 'ABSOLUTE', height, heightRelTo: 'ABSOLUTE', protect: 0 }],
    ['hp:pos', {
      treatAsChar: 1, affectLSpacing: 0, flowWithText: 1, allowOverlap: 0, holdAnchorAndSO: 0, vertRelTo: 'PARA',
      horzRelTo: 'PARA', vertAlign: 'TOP', horzAlign: 'LEFT', vertOffset: 0, horzOffset: 0,
    }],
    ['hp:outMargin', none],
    ['hp:shapeComment', {}, [description]],
  ]];
}

function freeName(taken, base) {
  let name = base;
  for (let i = 2; taken.has(name); i++) name = base + i;
  return name;
}

/**
 * Puts the mark into the empty cell beside the name of the institution. Every
 * check comes before the first change, so a refusal leaves the document whole.
 * @param {{entries:Map<string,Uint8Array>, section:Document, manifest:Document, institution:string,
 *   logo:{type:'png', width:number, height:number, bytes:Uint8Array},
 *   paragraph:(id:string, key:string, edit:(style:Element)=>void)=>string}} input
 */
export function placeLogo({ entries, section, manifest, institution, logo, paragraph }) {
  const { run, paragraph: line, box } = findPlace(section, institution);
  const [list] = elements(manifest, 'manifest');
  if (!list || logo.type !== 'png') throw noPlace();
  const items = elements(list, 'item');
  const taken = new Set([...items.map(item => item.getAttribute('id')),
    ...Array.from(entries.keys(), path => path.replace(/^BinData\/|\.[^.]*$/g, ''))]);
  const id = freeName(taken, 'logo');
  const path = 'BinData/' + id + '.png';

  const style = paragraph(line.getAttribute('paraPrIDRef'), 'logo', copy => {
    elements(copy, 'align')[0]?.setAttribute('horizontal', 'LEFT');
    for (const spacing of elements(copy, 'lineSpacing')) {
      spacing.setAttribute('type', 'PERCENT');
      spacing.setAttribute('value', '100');
    }
  });
  line.setAttribute('paraPrIDRef', style);
  const used = Math.max(0, ...['tbl', 'pic'].flatMap(name => elements(section, name))
    .map(node => Number(node.getAttribute('id'))).filter(Number.isSafeInteger));
  const node = build(section, picture(used + 1, id, fit(logo, box), compact(institution) + ' 로고'));
  run.insertBefore(node, run.firstChild);

  const item = manifest.createElementNS(list.namespaceURI, items[0]?.nodeName ?? 'opf:item');
  for (const [key, value] of [['id', id], ['href', path], ['media-type', 'image/png'], ['isEmbeded', '1']]) {
    item.setAttribute(key, value);
  }
  list.appendChild(item);
  entries.set(path, logo.bytes);
}
