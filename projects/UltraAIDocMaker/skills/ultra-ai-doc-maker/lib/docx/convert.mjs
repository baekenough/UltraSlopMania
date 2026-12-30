import { layoutReference, sourcePalette } from './reference.mjs';
import { DocError } from '../core/types.mjs';
import { fontBytes } from '../fonts/table.mjs';
import { packDocx } from '../adapters/docx.mjs';
import { readZip } from '../adapters/zip.mjs';
import { parseXml } from '../adapters/xml.mjs';
import { composedText, controlText, drawTextLists, generatedPrefixes } from '../hwpx/content.mjs';
import { readableSymbols } from '../hwpx/symbols.mjs';
import { alignedGrid, fiveMillimetres, reconcileGrid, wordGrid } from './widths.mjs';

/** @typedef {import('../adapters/docx.mjs').Block} Block */
/** @typedef {{what:string,count:number,text:boolean}} Loss */

const decoder = new TextDecoder('utf-8', { fatal: true });
const characterControls = new Map([
  ['nbSpace', '\u00a0'], ['fwSpace', '\u2007'], ['lineBreak', '\n'], ['hyphen', '-'],
]);
const alignments = {
  LEFT: 'left', RIGHT: 'right', CENTER: 'center', JUSTIFY: 'both', DISTRIBUTE: 'distribute',
};
const borderStyles = {
  SOLID: 'single', DOT: 'dotted', DASH: 'dashed', DOUBLE_SLIM: 'double',
  SLIM_THICK: 'thinThickSmallGap', THICK_SLIM: 'thickThinSmallGap',
  SLIM_THICK_SLIM: 'thinThickThinSmallGap', DASH_DOT: 'dotDash',
  DASH_DOT_DOT: 'dotDotDash', LONG_DASH: 'dashLargeGap', WAVE: 'wave',
};
const nil = { style: 'nil' };
const noBorders = {
  top: nil, bottom: nil, left: nil, right: nil, insideHorizontal: nil, insideVertical: nil,
};

function append(target, items) {
  for (const item of items) target.push(item);
}

function children(node, name) {
  const result = [];
  for (let child = node?.firstChild; child; child = child.nextSibling) {
    if (child.nodeType === 1 && (!name || child.localName === name)) result.push(child);
  }
  return result;
}

// The parsed source is immutable. Tables, shape parents and switch nodes
// can be queried once per descendant, even when the child is absent.
const childIndex = new WeakMap();
function first(node, name) {
  if (!node) return;
  let byName = childIndex.get(node);
  if (!byName) {
    byName = new Map();
    for (let item = node.firstChild; item; item = item.nextSibling) {
      if (item.nodeType === 1 && !byName.has(item.localName)) byName.set(item.localName, item);
    }
    childIndex.set(node, byName);
  }
  return byName.get(name);
}

function descendants(node, name) {
  return Array.from(node?.getElementsByTagNameNS('*', name) ?? []);
}

function find(node, name) {
  return node?.getElementsByTagNameNS('*', name).item(0);
}

function attr(node, name) {
  return node?.getAttribute?.(name) || '';
}

function number(node, name, fallback = 0) {
  const value = attr(node, name);
  return value && Number.isFinite(Number(value)) ? Number(value) : fallback;
}

function yes(node, name) {
  return ['1', 'true'].includes(attr(node, name));
}

// One HWPUNIT is 1/7200 inch. Word measures lengths in 1/1440 inch.
function twips(value) {
  return Math.round(value / 5);
}

function indexById(root, name, convert) {
  return new Map(descendants(root, name).map(node => [attr(node, 'id'), convert(node)]));
}

// HWP transparency is the inverse of opacity: 0 is solid, 255 is clear.
// A high byte in the colour value and winBrush@alpha can both supply it.
/** @param {string} raw @param {number} alpha @param {string} background */
function color(raw, alpha = 0, background = 'FFFFFF') {
  const text = raw?.trim();
  if (!text || /^(none|auto|transparent)$/i.test(text)) return;
  const match = /^(?:#|0x)?(?:([a-f\d]{2}))?([a-f\d]{6})$/i.exec(text);
  if (!match) return;
  const rgb = match[2].toUpperCase();
  const opacity = (1 - parseInt(match[1] || '00', 16) / 255)
    * (1 - Math.min(255, Math.max(0, alpha)) / 255);
  if (!opacity) return;
  if (opacity === 1) return rgb;
  return rgb.replace(/../g, (channel, index) => {
    const below = parseInt(background.slice(index, index + 2), 16);
    const mixed = Math.round(opacity * parseInt(channel, 16) + (1 - opacity) * below);
    return mixed.toString(16).toUpperCase().padStart(2, '0');
  });
}

/** @param {string|undefined} fill */
function shading(fill) {
  return fill ? { type: 'clear', fill, color: 'auto' } : undefined;
}

/** Resolve automatic ink only after the run's background is known.
 * @param {string} value @param {string} background */
function foreground(value, background) {
  const ink = color(value, 0, background);
  if (ink) return ink;
  const channel = index => parseInt(background.slice(index, index + 2), 16);
  const brightness = 299 * channel(0) + 587 * channel(2) + 114 * channel(4);
  return brightness < 128000 ? 'FFFFFF' : '000000';
}

function characterStyle(node, fonts) {
  const refs = first(node, 'fontRef');
  const eastAsia = fonts.get('HANGUL')?.get(attr(refs, 'hangul')) || '맑은 고딕';
  const latin = fonts.get('LATIN')?.get(attr(refs, 'latin')) || eastAsia;
  if (eastAsia.length > 256 || latin.length > 256) {
    throw new DocError('too-large', '글꼴 이름이 256자를 넘습니다.');
  }
  const height = number(node, 'height') || 1000;
  const ratio = number(first(node, 'ratio'), 'hangul', 100);
  const spacing = number(first(node, 'spacing'), 'hangul');
  const underline = attr(first(node, 'underline'), 'type');
  const style = {
    font: { ascii: latin, hAnsi: latin, eastAsia, cs: eastAsia },
    size: Math.round(height / 50),
    ink: attr(node, 'textColor').trim(),
    shade: attr(node, 'shadeColor').trim(),
    bold: first(node, 'bold') ? true : undefined,
    italics: first(node, 'italic') ? true : undefined,
    superScript: first(node, 'supscript') || first(node, 'superscript') ? true : undefined,
    subScript: first(node, 'subscript') ? true : undefined,
    strike: !['', 'NONE', '3D'].includes(attr(first(node, 'strikeout'), 'shape')) || undefined,
    scale: ratio !== 100 && ratio > 0 ? ratio : undefined,
    characterSpacing: spacing ? Math.round(height * spacing / 500) : undefined,
    underline: underline && underline !== 'NONE' ? {} : undefined,
  };
  return { height, style };
}

function paragraphStyle(node) {
  const alternate = first(node, 'switch');
  const branch = first(alternate, 'default') || first(alternate, 'case');
  const margin = first(node, 'margin') || first(branch, 'margin');
  const modern = children(alternate, 'case').find(item =>
    Array.from(item.attributes).some(a => a.localName === 'required-namespace' && a.value.endsWith('/HwpUnitChar')));
  const fixed = first(modern, 'margin');
  const line = first(node, 'lineSpacing') || first(branch, 'lineSpacing');
  const breaks = first(node, 'breakSetting') || first(branch, 'breakSetting');
  const korean = attr(breaks, 'breakNonLatinWord');
  function value(key) {
    // Legacy fallback margins can be doubled. Modern fixed HWPUNIT values
    // agree with lineseg positions. CHAR values still need the fallback.
    const item = first(fixed, key);
    if (attr(item, 'unit') === 'HWPUNIT') return number(item, 'value');
    return number(margin, key, number(first(margin, key), 'value'));
  }
  return {
    alignment: alignments[attr(first(node, 'align'), 'horizontal')] || 'both',
    heading: attr(first(node, 'heading'), 'type'),
    indent: value('indent') || value('intent'),
    left: value('left'), right: value('right'), before: value('prev'), after: value('next'),
    lineType: attr(line, 'type') || 'PERCENT',
    lineValue: number(line, 'value', 160),
    // Hancom KEEP_WORD allows splitting a Korean word. docx's wordWrap
    // option means "allow splitting" and writes w:wordWrap off when true.
    wordWrap: korean === 'KEEP_WORD' ? true : korean === 'BREAK_WORD' ? false : undefined,
    keepNext: yes(breaks, 'keepWithNext'),
    keepLines: yes(breaks, 'keepLines'),
    pageBreak: yes(breaks, 'pageBreakBefore'),
    tabs: attr(node, 'tabPrIDRef'),
    fill: attr(first(node, 'border'), 'borderFillIDRef'),
  };
}

function border(node) {
  const type = attr(node, 'type');
  if (!type || type === 'NONE') return nil;
  const mm = Number.parseFloat(attr(node, 'width')) || 0.12;
  return {
    style: borderStyles[type] || 'single',
    size: Math.max(2, Math.round(mm * 72 / 25.4 * 8)),
    color: color(attr(node, 'color')) || '000000',
  };
}

function brushColors(node) {
  const brush = first(node, 'fillBrush');
  const solid = first(brush, 'winBrush');
  const gradient = first(brush, 'gradation');
  const face = attr(solid, 'faceColor').trim();
  const start = attr(first(gradient, 'color'), 'value').trim();
  const alpha = number(solid, 'alpha');
  const transparency = number(gradient, 'alpha');
  return background => color(face, alpha, background) || color(start, transparency, background);
}

function cellStyle(node) {
  const gradient = find(node, 'gradation');
  const diagonal = border(first(node, 'diagonal'));
  const slash = attr(first(node, 'slash'), 'type');
  const backSlash = attr(first(node, 'backSlash'), 'type');
  return {
    gradient: Boolean(gradient),
    borders: {
      top: border(first(node, 'topBorder')), bottom: border(first(node, 'bottomBorder')),
      left: border(first(node, 'leftBorder')), right: border(first(node, 'rightBorder')),
      diagonalUp: slash && slash !== 'NONE' ? diagonal : undefined,
      diagonalDown: backSlash && backSlash !== 'NONE' ? diagonal : undefined,
    },
    fill: brushColors(node),
  };
}

function styles(header) {
  const fonts = new Map();
  for (const face of descendants(header, 'fontface')) {
    fonts.set(attr(face, 'lang'), indexById(face, 'font', node => attr(node, 'face')));
  }
  return {
    chars: indexById(header, 'charPr', node => characterStyle(node, fonts)),
    paragraphs: indexById(header, 'paraPr', paragraphStyle),
    tabs: indexById(header, 'tabPr', node => {
      const branch = find(node, 'default') || node;
      const items = descendants(branch, 'tabItem');
      if (items.length > 512) throw new DocError('too-large', '문단 서식 한 개에 탭이 512개를 넘습니다.');
      return items.map(tab => ({
        type: alignments[attr(tab, 'type')] || 'left', position: twips(number(tab, 'pos')),
      }));
    }),
    cells: indexById(header, 'borderFill', cellStyle),
  };
}

function paragraphProps(shape, height, tabs, pageBreak) {
  const indent = { left: twips(shape.left), right: twips(shape.right) };
  const tabStops = [...(tabs || [])];
  // HWPX left is the first line's position. Word left is the following lines' position.
  if (shape.indent < 0) {
    indent.left = twips(shape.left - shape.indent);
    indent.hanging = twips(-shape.indent);
    if (!tabStops.some(tab => tab.position === indent.left)) {
      tabStops.push({ type: 'left', position: indent.left });
      tabStops.sort((a, b) => a.position - b.position);
    }
  } else if (shape.indent > 0) {
    indent.firstLine = twips(shape.indent);
  }
  const line = shape.lineType === 'PERCENT'
    ? Math.round(height * shape.lineValue / 500)
    : twips(shape.lineValue);
  return {
    alignment: shape.alignment, indent, wordWrap: shape.wordWrap,
    tabStops: tabStops.filter(tab => Math.abs(tab.position) <= 31680),
    keepNext: shape.keepNext || undefined, keepLines: shape.keepLines || undefined,
    pageBreakBefore: pageBreak || undefined,
    spacing: {
      before: twips(shape.before), after: twips(shape.after),
      line, lineRule: shape.lineType === 'AT_LEAST' ? 'atLeast' : 'exact',
    },
  };
}

function spacer(pageBreak, line = 20) {
  return {
    kind: 'p', runs: [],
    props: { pageBreakBefore: pageBreak || undefined, spacing: { line, lineRule: 'exact' } },
  };
}

function highlight(node, state) {
  state.highlight = node.localName === 'markpenBegin' ? attr(node, 'color').trim() : undefined;
}

function markedStyle(style, state) {
  if (!state.highlight) return style;
  return { ...style, marker: state.highlight };
}

function printedText(value, context) {
  const result = readableSymbols(value);
  if (/\p{Co}/u.test(result)) context.lose('전용 글꼴이 필요한 문자', false);
  return result;
}

function textRuns(node, style, context) {
  const runs = [];
  let text = '';
  let source;
  function flush() {
    if (text) runs.push({ kind: 'text', source, text: printedText(text, context), style: markedStyle(style, context) });
    text = '';
  }
  for (let part = node.firstChild; part; part = part.nextSibling) {
    if (!text) source = part;
    if (part.nodeType === 3 || part.nodeType === 4) {
      text += part.data;
    } else if (part.localName === 'compose') {
      text += composedText(part);
    } else if (part.nodeType === 1 && controlText(part) !== undefined) {
      text += controlText(part);
    } else if (part.localName === 'markpenBegin' || part.localName === 'markpenEnd') {
      flush();
      highlight(part, context);
    } else if (part.localName === 'titleMark') {
      continue;
    } else if (part.localName === 'tab') {
      flush();
      runs.push({ kind: 'tab', style });
    } else if (characterControls.has(part.localName)) {
      text += characterControls.get(part.localName);
    } else if (part.nodeType === 1) {
      context.lose('지원하지 않는 문자', true);
    }
  }
  flush();
  return runs;
}

function imageType(bytes) {
  if (!bytes) return;
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'jpg';
  if (bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71) return 'png';
  if (bytes[0] === 71 && bytes[1] === 73 && bytes[2] === 70) return 'gif';
  if (bytes[0] === 66 && bytes[1] === 77) return 'bmp';
  if ((bytes[0] === 73 && bytes[1] === 73 && bytes[2] === 42 && bytes[3] === 0)
    || (bytes[0] === 77 && bytes[1] === 77 && bytes[2] === 0 && bytes[3] === 42)) return 'tif';
  if ((bytes[0] === 1 && bytes[1] === 0 && bytes[2] === 9 && bytes[3] === 0)
    || (bytes[0] === 215 && bytes[1] === 205 && bytes[2] === 198 && bytes[3] === 154)) return 'wmf';
}

function behindText(pos) {
  // HWPUNIT to English Metric Units, including signed offsets stored as DWORD.
  function offset(axis) {
    return (number(pos, axis + 'Offset') | 0) * 127;
  }
  const relative = { PAPER: 'page', PAGE: 'margin', COLUMN: 'column', PARA: 'paragraph' };
  const horizontal = relative[attr(pos, 'horzRelTo')];
  const vertical = relative[attr(pos, 'vertRelTo')];
  return {
    horizontalPosition: {
      relative: horizontal === 'paragraph' ? 'column' : horizontal || 'page', offset: offset('horz'),
    },
    verticalPosition: {
      relative: vertical === 'column' ? 'paragraph' : vertical || 'page', offset: offset('vert'),
    },
    behindDocument: true, allowOverlap: true, wrap: { type: 0 }, zIndex: 0,
  };
}

// Some sources store zero imgDim even when the clip is in unscaled pixels
// at 96 dpi. orgSz can already be rescaled independently of that clip.
function pixels(bytes, type) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (type === 'png' && bytes.length >= 24) return [view.getUint32(16), view.getUint32(20)];
  if (type === 'gif' && bytes.length >= 10) return [view.getUint16(6, true), view.getUint16(8, true)];
  if (type === 'bmp' && bytes.length >= 26) return [view.getInt32(18, true), Math.abs(view.getInt32(22, true))];
  if (type !== 'jpg') return [];
  for (let i = 2; i + 8 < bytes.length;) {
    if (bytes[i++] !== 255) break;
    while (bytes[i] === 255) i++;
    const kind = bytes[i++];
    if (kind === 0xda || kind === 0xd9 || i + 7 > bytes.length) break;
    const length = view.getUint16(i);
    if (length < 2 || i + length > bytes.length) break;
    if (length >= 7 && kind >= 0xc0 && kind <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(kind)) {
      return [view.getUint16(i + 5), view.getUint16(i + 3)];
    }
    i += length;
  }
  return [];
}

function pictureCrop(node, data, type, context) {
  const clip = first(node, 'imgClip');
  if (!clip) return;
  const [x, y, endX, endY] = ['left', 'top', 'right', 'bottom'].map(key => number(clip, key));
  if (!x && !y && !endX && !endY) return;
  const dim = first(node, 'imgDim');
  const rawWidth = number(dim, 'dimwidth');
  const rawHeight = number(dim, 'dimheight');
  const [w, h] = rawWidth && rawHeight ? [] : pixels(data, type);
  const width = rawWidth || w * 75;
  const height = rawHeight || h * 75;
  if (!(width > x && height > y && endX > x && endY > y && x >= 0 && y >= 0)) {
    context.lose('그림을 잘라 낸 범위', false);
    return;
  }
  // A raster inferred from integer pixel dimensions can differ by a pixel
  // on both axes even for a full image. Never trim its outer border for that.
  if (!rawWidth && !rawHeight && !x && !y && Math.abs(width - endX) <= 75
    && Math.abs(height - endY) <= 75 && w > 1 && h > 1) return;
  // HWPX gives the two corners. DrawingML gives fractions removed per side.
  const crop = {
    left: 100 * x / width, top: 100 * y / height,
    right: Math.max(0, 100 * (width - endX) / width),
    bottom: Math.max(0, 100 * (height - endY) / height),
  };
  const thousandths = percent => Math.round(percent * 1000);
  if (thousandths(crop.left) + thousandths(crop.right) >= 100000
    || thousandths(crop.top) + thousandths(crop.bottom) >= 100000) {
    context.lose('그림을 잘라 낸 범위', false);
    return;
  }
  if (!Object.values(crop).some(n => n > 0)) return;
  if (!rawWidth || !rawHeight) context.lose('96dpi로 추정한 그림 자르기 범위', false);
  return crop;
}

function picture(node, context) {
  const id = attr(find(node, 'img'), 'binaryItemIDRef');
  const data = context.images.get(id);
  const type = imageType(data);
  if (!type) {
    context.lose('그림', false);
    return;
  }
  // Each use is hashed and packaged separately by the Word writer.
  context.used.imageBytes += data.byteLength;
  if (++context.used.pictures > 128 || context.used.imageBytes > 32_000_000) {
    throw new DocError('too-large', '반복한 그림을 포함해 그림이 128개 또는 32MB를 넘습니다.');
  }
  const pos = first(node, 'pos');
  const floating = attr(node, 'textWrap') === 'BEHIND_TEXT' ? behindText(pos) : undefined;
  if (!floating && pos && !yes(pos, 'treatAsChar')) {
    context.lose('그림의 떠 있는 위치', false);
  }
  const size = ['sz', 'curSz', 'orgSz'].map(name => first(node, name))
    .find(item => number(item, 'width') > 0 && number(item, 'height') > 0);
  // The writer takes 96 dpi pixels.
  return {
    kind: 'picture', data, type, floating, crop: pictureCrop(node, data, type, context),
    width: Math.max(1, number(size, 'width', 7200) / 75),
    height: Math.max(1, number(size, 'height', 7200) / 75),
    description: first(node, 'shapeComment')?.textContent || '',
  };
}

function images(entries, manifest) {
  const result = new Map();
  for (const [path, bytes] of entries) {
    const match = /^BinData\/([^/]+)\.[^.]+$/i.exec(path);
    if (match) result.set(match[1], bytes);
  }
  for (const item of descendants(manifest, 'item')) {
    const path = attr(item, 'href').replace(/^(?:\.\.?\/|\/)/, '');
    if (/^BinData\/[^/]+$/i.test(path) && entries.has(path)) {
      result.set(attr(item, 'id'), entries.get(path));
    }
  }
  return result;
}

function tableGrid(node, used) {
  const source = children(node, 'tr');
  used.rows += source.length;
  if (used.rows > 16_384) throw new DocError('too-large', '문서 전체의 표 행 수가 16,384개를 넘습니다.');
  const rows = source.map(() => []);
  let cols = number(node, 'colCnt');
  for (const [index, row] of source.entries()) {
    let next = 0;
    for (const cell of children(row, 'tc')) {
      const addr = first(cell, 'cellAddr');
      const span = first(cell, 'cellSpan');
      const size = first(cell, 'cellSz');
      const r = number(addr, 'rowAddr', index);
      const c = number(addr, 'colAddr', next);
      const rs = number(span, 'rowSpan') || 1;
      const cs = number(span, 'colSpan') || 1;
      if (![r, c, rs, cs].every(Number.isSafeInteger)
        || r < 0 || c < 0 || rs < 1 || cs < 1 || r + rs > rows.length) {
        throw new DocError('bad-file', '표의 셀 주소나 병합 범위를 확인해 주십시오.');
      }
      // Count continuation cells before the writer allocates them.
      used.cells += rs;
      if (used.cells > 16_384) throw new DocError('too-large', '세로 병합을 펼친 표의 셀이 총 16,384개를 넘습니다.');
      if (rows[r].length >= 63) throw new DocError('too-large', '한 행의 셀이 Word의 63열 제한을 넘습니다.');
      rows[r].push({ cell, c, rs, cs, width: number(size, 'width'), height: number(size, 'height') });
      next = c + cs;
      cols = Math.max(cols, next);
    }
  }
  if (!Number.isSafeInteger(cols) || cols < 1 || !rows.length) {
    throw new DocError('bad-file', '표의 행과 열을 확인해 주십시오.');
  }
  used.columns += cols;
  if (used.columns > 16_384) throw new DocError('too-large', '문서 전체의 표 열 수가 16,384개를 넘습니다.');
  for (const row of rows) row.sort((a, b) => a.c - b.c);
  return { rows, cols };
}

// Resolve cell edges in reading order. When a form has conflicting widths,
// the first resolved distance wins, as in the measured forms.
function columnWidths(rows, cols) {
  const edges = Array(cols + 1).fill(null);
  edges[0] = 0;
  // Keep the first sweep in reading order. Queue only unresolved spans,
  // waking each at most twice, once for each endpoint that becomes known.
  const waiting = new Map();
  const ready = [];
  function connect(c, end, width) {
    if (edges[c] === null && edges[end] !== null) {
      edges[c] = edges[end] - width;
      ready.push(c);
    } else if (edges[end] === null && edges[c] !== null) {
      edges[end] = edges[c] + width;
      ready.push(end);
    }
  }
  for (const row of rows) {
    for (const cell of row) {
      const { c, cs, width } = cell;
      if (edges[c] === null && edges[c + cs] === null) {
        for (const key of [c, c + cs]) {
          if (!waiting.has(key)) waiting.set(key, []);
          waiting.get(key).push(cell);
        }
      } else connect(c, c + cs, width);
    }
  }
  for (const key of ready) {
    for (const { c, cs, width } of waiting.get(key) ?? []) connect(c, c + cs, width);
  }

  // In a consistent grid round coordinates once, not each cell independently.
  // A boundary inside a merged span need not occur in any row.
  const exact = cols <= 63 && edges[cols] !== null && rows.every(row =>
    row.every(({ c, cs, width }) => width > 0 && edges[c] !== null && edges[c + cs] - edges[c] === width));
  if (exact) {
    const aligned = alignedGrid(edges);
    if (aligned) return { widths: aligned, aligned: true };
  }
  const widths = [];
  for (let i = 1; i <= cols; i++) {
    if (edges[i] === null || edges[i] < edges[i - 1]) edges[i] = edges[i - 1];
    widths.push(Math.max(1, twips(edges[i] - edges[i - 1])));
  }
  return { widths: reconcileGrid(rows, widths), aligned: false };
}

function cellMargins(node) {
  return {
    marginUnitType: 'dxa',
    top: twips(number(node, 'top')), bottom: twips(number(node, 'bottom')),
    left: twips(number(node, 'left')), right: twips(number(node, 'right')),
  };
}

function tableCell(item, table, widths, context, aligned) {
  const { cell, c, cs, rs } = item;
  const ref = attr(cell, 'borderFillIDRef') || attr(table, 'borderFillIDRef');
  const style = context.cells.get(ref);
  if (style?.gradient) context.lose('셀의 그라데이션', false);
  const margin = yes(cell, 'hasMargin') ? first(cell, 'cellMargin') : first(table, 'inMargin');
  const list = first(cell, 'subList');
  const fill = style?.fill(context.background);
  const local = { ...context, background: fill || context.background };
  const content = children(cell, 'subList').flatMap(part => blocks(part, local));
  if (content.at(-1)?.kind !== 'p') content.push(spacer());
  const gridWidth = widths.slice(c, c + cs).reduce((sum, value) => sum + value, 0);
  const width = aligned || item.width <= 0 ? gridWidth : twips(item.width);
  if (Math.abs(width - gridWidth) > fiveMillimetres) {
    context.lose('표 격자와 5mm 넘게 다른 셀 너비', false);
  }
  return {
    blocks: content,
    props: {
      columnSpan: cs, rowSpan: rs, width: { size: width, type: 'dxa' },
      borders: style?.borders, shading: shading(fill), margins: cellMargins(margin),
      verticalAlign: { TOP: 'top', BOTTOM: 'bottom' }[attr(list, 'vertAlign')] || 'center',
    },
  };
}

// Some readers use only table borders. Repeat the most common visible rule
// at table level, but never introduce a line across an intentionally open edge.
// Explicit cell rules (including header separators) keep priority in Word.
function tableBorders(rows, wordRows, cols) {
  const groups = new Map();
  function add(side, edge) {
    if (!edge || edge.style === 'nil') {
      groups.set(side, null);
      return;
    }
    if (!groups.has(side)) groups.set(side, new Map());
    const counts = groups.get(side);
    if (!counts) return;
    const key = [edge.style, edge.size, edge.color].join('/');
    const item = counts.get(key) || { edge, count: 0 };
    item.count++;
    counts.set(key, item);
  }
  for (const [r, row] of rows.entries()) {
    for (const [i, { c, cs, rs }] of row.entries()) {
      const borders = wordRows[r].cells[i].props.borders;
      add(r === 0 ? 'top' : 'insideHorizontal', borders?.top);
      add(r + rs === rows.length ? 'bottom' : 'insideHorizontal', borders?.bottom);
      add(c === 0 ? 'left' : 'insideVertical', borders?.left);
      add(c + cs === cols ? 'right' : 'insideVertical', borders?.right);
    }
  }
  const borders = { ...noBorders };
  for (const [side, counts] of groups) {
    if (!counts) continue;
    let best;
    for (const entry of counts.values()) {
      if (!best || entry.count > best.count) best = entry;
    }
    borders[side] = best.edge;
  }
  return borders;
}

function tableBlock(table, shape, context) {
  const { rows, cols } = tableGrid(table, context.used);
  const measured = columnWidths(rows, cols);
  const grid = wordGrid(rows, measured.widths);
  if (!grid) {
    throw new DocError('too-large', '표의 셀을 유지하면서 Word의 63열 제한에 맞출 수 없습니다.');
  }
  const { widths, projection } = grid;
  if (projection) {
    context.lose('Word의 63열 제한에 맞춰 가까운 표 경계를 합친 표', false);
    for (const row of rows) {
      for (const item of row) {
        const end = projection[item.c + item.cs];
        item.c = projection[item.c];
        item.cs = end - item.c;
      }
    }
  }
  const pos = first(table, 'pos');
  const inline = !pos || yes(pos, 'treatAsChar');
  if (!inline) context.lose('표의 떠 있는 위치', false);
  const align = inline ? shape.alignment : alignments[attr(pos, 'horzAlign')];
  const alignment = ['center', 'right'].includes(align) ? align : 'left';
  const left = twips(shape.left + number(first(table, 'outMargin'), 'left'));
  const wordRows = rows.map(row => {
    const height = row.reduce((h, cell) => cell.rs === 1 ? Math.max(h, cell.height) : h, 0);
    return {
      cells: row.map(item => tableCell(item, table, widths, context, measured.aligned)),
      props: {
        height: { value: Math.min(twips(height), 31680), rule: 'atLeast' }, cantSplit: true,
        tableHeader: row.some(item => yes(item.cell, 'header')) || undefined,
      },
    };
  });
  return {
    kind: 'table', projection,
    props: {
      columnWidths: widths, width: { size: widths.reduce((a, b) => a + b, 0), type: 'dxa' },
      layout: 'fixed', alignment, borders: tableBorders(rows, wordRows, widths.length),
      indent: alignment === 'left' ? { size: left, type: 'dxa' } : undefined,
    },
    rows: wordRows,
  };
}

function pageField(node) {
  const side = attr(node, 'sideChar');
  // Put the decoration inside the numeric format so the whole field is a page number.
  const instruction = /^[-–—·ㆍ*]$/u.test(side) ? `PAGE \\# "'${side} '0' ${side}'"` : 'PAGE';
  return { kind: 'page', instruction };
}

const nonPrinting = new Set([
  'secPr', 'linesegarray', 'colPr', 'fieldBegin', 'fieldEnd', 'bookmark',
  'pageHiding', 'pageNum', 'newNum', 'header', 'footer', 'titleMark', 'shapeComment',
]);

function addNote(node, context, runs) {
  const kind = node.localName;
  const label = kind === 'footNote' ? '각주' : '미주';
  // Word allows note references only in the main story, including its cells.
  if (context.note || context.peripheral) {
    context.omit(node, label, true);
    return;
  }
  const local = { ...context, note: kind };
  const content = children(node, 'subList').flatMap(list => blocks(list, local));
  if (!content.length) {
    context.omit(node, label, hasText(node));
    return;
  }
  // Word adds a live number both at the anchor and in the note itself.
  const format = find(node, 'autoNumFormat');
  if (number(node, 'suffixChar') || attr(format, 'suffixChar') || attr(format, 'prefixChar')) {
    context.lose(label + ' 번호의 앞뒤 기호', false);
  }
  runs.push({ kind, blocks: content });
}

function inline(node, style, context, runs) {
  const displayed = controlText(node);
  if (displayed !== undefined) {
    if (displayed) {
      runs.push({ kind: 'text', text: printedText(displayed, context), style: markedStyle(style, context) });
      context.lose(node.localName === 'comboBox' ? '콤보 상자의 선택 기능' : '글맵시 모양', false);
    }
    return;
  }
  if (characterControls.has(node.localName)) {
    runs.push({ kind: 'text', text: characterControls.get(node.localName), style });
    return;
  }
  switch (node.localName) {
    case 't':
      context.handled.add(node);
      append(runs, textRuns(node, style, context));
      break;
    case 'markpenBegin': case 'markpenEnd':
      highlight(node, context);
      break;
    case 'compose': {
      const text = printedText(composedText(node), context);
      if (Array.from(text).length > 1 || attr(node, 'circleType').startsWith('SHAPE_')) {
        context.lose('겹친 글자의 모양', false);
      }
      runs.push({ kind: 'text', text, style: markedStyle(style, context) });
      break;
    }
    case 'tab':
      runs.push({ kind: 'tab', style });
      break;
    case 'pic': {
      const image = picture(node, context);
      if (image) runs.push(image);
      break;
    }
    case 'autoNum': {
      if (context.note && attr(node, 'numType') === context.note.toUpperCase()) break;
      const format = context.master && first(node, 'autoNumFormat');
      if (attr(node, 'numType') === 'PAGE') {
        const prefix = attr(format, 'prefixChar');
        const suffix = attr(format, 'suffixChar');
        if (prefix) runs.push({ kind: 'text', text: prefix, style });
        const field = pageField(node);
        const formats = { ROMAN_CAPITAL: 'ROMAN', ROMAN_SMALL: 'roman', LATIN_CAPITAL: 'ALPHABETIC', LATIN_SMALL: 'alphabetic' };
        const type = formats[attr(format, 'type')];
        if (type) field.instruction = 'PAGE \\* ' + type;
        runs.push(field);
        if (suffix) runs.push({ kind: 'text', text: suffix, style });
      }
      else if (attr(node, 'numType') === 'TOTAL_PAGE') runs.push({ kind: 'page', instruction: 'NUMPAGES' });
      else context.lose('자동 번호', true);
      break;
    }
    case 'equation': {
      const script = find(node, 'script')?.textContent.trim();
      context.omit(node, script ? '수식 “' + script + '”' : '수식', true);
      break;
    }
    case 'footNote':
    case 'endNote':
      addNote(node, context, runs);
      break;
    default:
      if (nonPrinting.has(node.localName)) break;
      context.omit(node, '지원하지 않는 개체', hasText(node));
  }
}

function hasText(node) {
  if (node.localName === 'shapeComment') return false;
  if (node.nodeType === 3 || node.nodeType === 4) return Boolean(node.data.trim());
  if (attr(node, 'caption') || attr(node, 'composeText') || attr(node, 'text') || attr(node, 'selectedValue')) return true;
  return Array.from(node.childNodes ?? []).some(hasText);
}

const shapes = new Set(['pic', 'rect', 'line', 'ellipse', 'curve', 'arc', 'polygon', 'container',
  'drawText', 'textart', 'textArt', 'comboBox']);

function* runParts(run, context) {
  for (const node of children(run)) {
    if (run.localName === 'container' && !shapes.has(node.localName)) continue;
    if (node.localName === 'ctrl') {
      yield* runParts(node, context);
    } else if (node.localName === 'container') {
      context.lose('묶음 개체의 배치', false);
      yield* runParts(node, context);
    } else if (node.localName === 'switch') {
      const selected = first(node, 'default') || first(node, 'case');
      for (const branch of children(node)) {
        if (branch === selected) yield* runParts(branch, context);
        else context.accountForText(branch);
      }
    } else yield node;
  }
}

function drawBox(list, context) {
  const shape = list.parentNode.parentNode;
  const line = first(shape, 'lineShape');
  const style = attr(line, 'style');
  const fill = brushColors(shape)(context.background);
  const result = blocks(list, { ...context, background: fill || context.background });
  for (const block of result) {
    if (block.kind === 'p') block.props.shading ??= shading(fill);
    else if (fill) block.props.shading = shading(fill);
  }
  const pos = first(shape, 'pos');
  const size = first(shape, 'sz');
  if (result.length === 1 && result[0].kind === 'p' && !yes(pos, 'treatAsChar')
    && attr(pos, 'vertRelTo') === 'PAPER' && attr(pos, 'horzRelTo') === 'PAPER'
    && attr(pos, 'vertAlign') === 'TOP' && attr(pos, 'horzAlign') === 'LEFT') {
    result[0].props.frame = {
      type: 'absolute', anchor: { horizontal: 'page', vertical: 'page' }, wrap: 'none',
      position: { x: twips(number(pos, 'horzOffset')), y: twips(number(pos, 'vertOffset')) },
      width: twips(number(size, 'width')) || undefined,
    };
  }
  if (style && style !== 'NONE') {
    const edge = {
      style: borderStyles[style] || 'single',
      size: Math.max(2, Math.round(number(line, 'width') * 8 / 100)),
      color: color(attr(line, 'color')) || '000000',
    };
    const border = { top: edge, bottom: edge, left: edge, right: edge, between: nil };
    for (const block of result) {
      if (block.kind === 'p') block.props.border ??= border;
    }
  }
  if (!result[0]?.props.frame) context.lose('글상자의 배치', false);
  return result;
}

function tableWithCaption(table, shape, context) {
  const above = [];
  const below = [];
  for (const caption of children(table, 'caption')) {
    const side = attr(caption, 'side');
    const target = side === 'TOP' || side === 'LEFT' ? above : below;
    for (const list of children(caption, 'subList')) append(target, blocks(list, context));
    if (['LEFT', 'RIGHT'].includes(side) && hasText(caption)) context.lose('표 제목의 위치', false);
  }
  return [...above, tableBlock(table, shape, context), ...below];
}

function belowAnchor(table, paragraph) {
  const pos = first(table, 'pos');
  const offset = number(pos, 'vertOffset');
  // HWP also writes negative offsets as unsigned 32-bit values.
  if (offset <= 0 || offset > 0x7fffffff) return false;
  // With top-and-bottom wrapping, a small inset cannot fit the anchor
  // line. This is common for the paper size printed under a full-page form.
  const line = first(first(paragraph, 'linesegarray'), 'lineseg');
  if (attr(table, 'textWrap') === 'TOP_AND_BOTTOM' && offset < number(line, 'vertsize')) return false;
  return attr(pos, 'treatAsChar') === '0' && attr(pos, 'vertRelTo') === 'PARA'
    && attr(pos, 'vertAlign') === 'TOP';
}

function appendParagraph(paragraph, context, result) {
  // Even empty paragraphs allocate a full set of Word paragraph properties.
  if (++context.used.paragraphs > 16_384) {
    throw new DocError('too-large', '빈 문단을 포함해 문단 수가 16,384개를 넘습니다.');
  }
  const shape = context.paragraphs.get(attr(paragraph, 'paraPrIDRef')) || paragraphStyle(null);
  const source = children(paragraph, 'run');
  const char = run => context.chars.get(attr(run, 'charPrIDRef'));
  const height = source.reduce((max, run) => Math.max(max, char(run)?.height || 0), 0) || 1000;
  const tabs = context.tabs.get(shape.tabs);
  const start = result.length;
  let pageBreak = yes(paragraph, 'pageBreak') || shape.pageBreak;
  let runs = [];
  const deferred = [];
  const prefix = context.prefixes.get(paragraph);
  if (prefix) runs.push({ kind: 'text', text: printedText(prefix, context), source: source[0], style: char(source[0])?.style || {} });
  else if (shape.heading && shape.heading !== 'NONE') context.lose('확인할 수 없는 문단 번호', true);

  function flush() {
    context.used.runs += runs.length;
    context.used.tabs += tabs?.length ?? 0;
    if (context.used.runs > 32_768 || context.used.tabs > 32_768) {
      throw new DocError('too-large', '문서의 글자 서식 구간 또는 적용할 탭 수가 32,768개를 넘습니다.');
    }
    const props = paragraphProps(shape, height, tabs, pageBreak);
    const fill = context.cells.get(shape.fill)?.fill(context.background);
    props.shading = shading(fill);
    for (const run of runs) {
      if (run.kind !== 'text') continue;
      const { ink, shade, marker, ...style } = run.style;
      const inherited = fill || context.background;
      const shadeColor = color(shade, 0, inherited);
      const local = color(marker, 0, shadeColor || inherited) || shadeColor;
      run.style = { ...style, color: foreground(ink, local || inherited), shading: shading(local) };
    }
    const short = runs.some(run => run.kind === 'text' && run.text.trim()
      && props.spacing.line < (run.style.size || 20) * 10 * 0.85);
    if (short || runs.some(run => run.kind === 'picture' && !run.floating)) props.spacing.lineRule = 'atLeast';
    result.push({ kind: 'p', props, runs });
    runs = [];
    pageBreak = false;
  }

  function insert(blocksAtAnchor, object) {
    if (context.master) {
      const pos = first(object, 'pos');
      const align = attr(pos, 'vertAlign');
      if (!yes(pos, 'treatAsChar') && (align === 'BOTTOM' ||
        (align === 'TOP' && number(pos, 'vertOffset') > context.midpoint))) {
        for (const block of blocksAtAnchor) block.footer = true;
      }
    }
    if (runs.length) flush();
    if (result.length === start && (pageBreak || shape.before > 0)) {
      result.push(spacer(pageBreak, Math.max(20, twips(shape.before))));
    } else if (result.at(-1)?.kind === 'table' && blocksAtAnchor[0]?.kind === 'table') {
      result.push(spacer());
    }
    pageBreak = false;
    append(result, blocksAtAnchor);
  }

  function insertDeferred() {
    for (const table of deferred) insert(tableWithCaption(table, shape, context), table);
    deferred.length = 0;
  }

  const parts = source.flatMap(run => Array.from(runParts(run, context), part => ({ run, part })));
  const lastText = parts.findLastIndex(({ part }) =>
    (part.localName === 't' || part.localName === 'compose') && hasText(part));
  for (const [index, { run, part }] of parts.entries()) {
    if (part.localName === 'header' || part.localName === 'footer') {
      if (runs.length) flush();
      continue;
    }
    if (part.localName === 'tbl') {
      if (index > lastText && deferred.length) insertDeferred();
      // A positive paragraph-relative offset places the floating table
      // below its anchor's text, even when the XML stores the table first.
      if (index < lastText && belowAnchor(part, paragraph)) deferred.push(part);
      else insert(tableWithCaption(part, shape, context), part);
      continue;
    }
    const lists = ['footNote', 'endNote', 'equation'].includes(part.localName) ? [] : drawTextLists(part);
    if (lists.length) {
      for (const list of lists) insert(drawBox(list, context), part);
    } else {
      const start = runs.length;
      inline(part, char(run)?.style || {}, context, runs);
      for (let i = start; i < runs.length; i++) {
        if (runs[i].kind === 'text') runs[i].source ??= part;
      }
    }
  }
  insertDeferred();
  if (runs.length || result.length === start) flush();
}

/** @returns {Block[]} */
function blocks(root, context) {
  const result = [];
  const local = { ...context, highlight: undefined };
  for (const paragraph of children(root, 'p')) appendParagraph(paragraph, local, result);
  return result;
}

function pageProperties(root, hidden) {
  const page = find(root, 'pagePr');
  const margin = first(page, 'margin');
  const length = key => twips(number(margin, key));
  const width = twips(number(page, 'width', 59528));
  const height = twips(number(page, 'height', 84188));
  const landscape = attr(page, 'landscape') === 'NARROWLY' || width > height;
  const restart = descendants(root, 'newNum').find(node => attr(node, 'numType') === 'PAGE');
  const initial = number(find(root, 'startNum'), 'page');
  const result = {
    size: {
      width: Math.min(width, height), height: Math.max(width, height),
      orientation: landscape ? 'landscape' : 'portrait',
    },
  };
  if (margin) {
    // The HWPX text area begins below the header and ends above the footer.
    result.margin = {
      top: length('top') + length('header'), bottom: length('bottom') + length('footer'),
      left: length('left') + length('gutter'), right: length('right'),
      header: length('top'), footer: length('bottom'), gutter: 0,
    };
  }
  if (restart || initial > 0) {
    const start = restart ? number(restart, 'num', 1) : initial;
    // The report preset restarts at one on page two. Word counts the hidden cover.
    const afterCover = hidden && restart && children(root, 'p').slice(1)
      .some(p => yes(p, 'pageBreak') && find(p, 'newNum') === restart);
    result.pageNumbers = { start: afterCover ? Math.max(0, start - 1) : start };
  }
  return result;
}

function numberedPart(pageNum, position) {
  const alignment = position.endsWith('RIGHT') ? 'right'
    : position.endsWith('LEFT') ? 'left' : 'center';
  return { kind: 'p', props: { alignment }, runs: [pageField(pageNum)] };
}

function withoutPageFields(block) {
  if (block.kind === 'p') {
    return { ...block, runs: block.runs.filter(run => run.kind !== 'page') };
  }
  const rows = block.rows.map(row => ({
    ...row,
    cells: row.cells.map(cell => ({ ...cell, blocks: cell.blocks.map(withoutPageFields) })),
  }));
  return { ...block, rows };
}

function partVariants(root, kind, pageNum, hiding, context) {
  const variants = {};
  const local = { ...context, peripheral: true };
  let odd = false;
  const masterItems = {};
  for (const master of context.masterBlocks) {
    const items = master.blocks.filter(block => Boolean(block.footer) === (kind === 'footer'));
    if (!items.length) continue;
    if (master.type === 'ODD') odd = true;
    const key = master.type === 'EVEN' ? 'even' : 'default';
    append(masterItems[key] ??= [], items);
  }
  for (const part of descendants(root, kind)) {
    const type = attr(part, 'applyPageType');
    if (type === 'ODD') odd = true;
    const key = type === 'EVEN' ? 'even' : 'default';
    const items = children(part, 'subList').flatMap(list => blocks(list, local));
    append(variants[key] ??= [], items);
  }
  for (const [key, items] of Object.entries(masterItems)) {
    const target = variants[key] ??= [];
    if (kind === 'footer') append(target, items);
    else variants[key] = items.concat(target);
  }
  if (odd && !variants.even) variants.even = [spacer()];
  if (variants.even && !variants.default) variants.default = [spacer()];
  if (hiding.title && (variants.default || pageNum)) {
    const items = hiding[kind] ? [] : (variants.default || []);
    variants.first = hiding.number ? items.map(withoutPageFields) : [...items];
  }
  if (pageNum) {
    const position = attr(pageNum, 'pos');
    variants.default ??= [];
    for (const [key, items] of Object.entries(variants)) {
      if (key === 'first' && hiding.number) continue;
      items.push(numberedPart(pageNum, position));
    }
  }
  for (const items of Object.values(variants)) {
    if (items.at(-1)?.kind !== 'p') items.push(spacer());
  }
  return variants;
}

function noteProperties(root, kind, context) {
  const firstNote = find(root, kind);
  if (!firstNote) return;
  const settings = find(root, kind + 'Pr');
  const numbering = first(settings, 'numbering');
  const restart = { CONTINUOUS: 'continuous', ON_SECTION: 'eachSect', ON_PAGE: 'eachPage' };
  const type = attr(first(settings, 'autoNumFormat'), 'type') || 'DIGIT';
  const formats = {
    DIGIT: 'decimal', ROMAN_CAPITAL: 'upperRoman', ROMAN_SMALL: 'lowerRoman',
    LATIN_CAPITAL: 'upperLetter', LATIN_SMALL: 'lowerLetter', CIRCLED_DIGIT: 'decimalEnclosedCircle',
  };
  if (!formats[type]) context.lose(kind === 'footNote' ? '각주 번호 모양' : '미주 번호 모양', false);
  return {
    numberFormat: { type: formats[type] || 'decimal' },
    start: number(firstNote, 'number') || number(numbering, 'newNum') || 1,
    restart: restart[attr(numbering, 'type')],
  };
}

function masterBlocks(root, context) {
  const seen = new Set();
  const result = [];
  const midpoint = number(find(root, 'pagePr'), 'height') / 2 || Infinity;
  for (const reference of descendants(root, 'masterPage')) {
    const master = context.masters.get(attr(reference, 'idRef'));
    if (!master) {
      context.lose('바탕쪽', true);
      continue;
    }
    if (seen.has(master)) continue;
    seen.add(master);
    context.masterPictures.count += sourcePictures(master);
    const local = {
      ...context, master: true, midpoint, peripheral: true,
      prefixes: generatedPrefixes(context.header, [master]),
    };
    const parts = children(master, 'subList').flatMap(list => blocks(list, local));
    for (const block of parts) block.masterPage = attr(reference, 'idRef');
    for (const item of descendants(master, 't')) {
      if (!context.handled.has(item) && item.textContent.trim()) context.lose('바탕쪽 글자', true);
    }
    result.push({ type: attr(master, 'type'), blocks: parts });
  }
  return result;
}

function section(root, context) {
  const fills = descendants(root, 'pageBorderFill');
  const page = fills.find(item => attr(item, 'type') === 'BOTH') || fills[0];
  const background = context.cells.get(attr(page, 'borderFillIDRef'))?.fill('FFFFFF');
  context = { ...context, background: background || 'FFFFFF' };
  context.masterBlocks = masterBlocks(root, context);
  const pageNum = find(root, 'pageNum');
  const atTop = attr(pageNum, 'pos').startsWith('TOP');
  const visibility = find(root, 'visibility');
  const hiding = find(root, 'pageHiding');
  const hidden = {
    header: yes(hiding, 'hideHeader') || yes(visibility, 'hideFirstHeader'),
    footer: yes(hiding, 'hideFooter') || yes(visibility, 'hideFirstFooter'),
    number: yes(hiding, 'hidePageNum') || yes(visibility, 'hideFirstPageNum'),
  };
  hidden.title = hidden.header || hidden.footer || hidden.number;
  const props = {
    page: pageProperties(root, hidden.number),
    footnoteProperties: noteProperties(root, 'footNote', context),
    endnoteProperties: noteProperties(root, 'endNote', context),
    titlePage: hidden.title || undefined,
  };
  const columns = find(root, 'colPr');
  const count = number(columns, 'colCount');
  if (count > 1) {
    props.column = { count, space: twips(number(columns, 'sameGap')), equalWidth: true };
    if (!yes(columns, 'sameSz')) context.lose('단 너비', false);
  }
  const body = blocks(root, context);
  if (body.at(-1)?.kind !== 'p') body.push(spacer());
  const headers = partVariants(root, 'header', atTop ? pageNum : null, hidden, context);
  const footers = partVariants(root, 'footer', atTop ? null : pageNum, hidden, context);
  // A caption or a new object type can contain text outside the known paragraph paths.
  for (const node of descendants(root, 't')) {
    if (!context.handled.has(node) && node.textContent.trim()) {
      context.lose('옮기지 못한 글자', true);
    }
  }
  return { props, blocks: body, headers, footers, background };
}

function properties(manifest) {
  const metadata = find(manifest, 'metadata');
  const result = {};
  const keys = new Map([
    ['title', 'title'], ['subject', 'subject'], ['description', 'description'],
    ['summary', 'description'], ['keywords', 'keywords'], ['keyword', 'keywords'],
  ]);
  for (const entry of children(metadata)) {
    const name = (attr(entry, 'name') || entry.localName).toLowerCase();
    const key = keys.get(name);
    const content = attr(entry, 'content');
    const value = entry.textContent || (content !== 'text' ? content : '');
    if (key && value) result[key] = value;
  }
  return result;
}

function lossTracker() {
  /** @type {Loss[]} */
  const lost = [];
  const handled = new WeakSet();
  const losses = new Map();
  const warnings = new Map();
  function lose(what, text) {
    const index = text ? losses : warnings;
    let entry = index.get(what);
    if (!entry) {
      entry = { what, count: 0, text };
      index.set(what, entry);
      lost.push(entry);
    }
    entry.count++;
  }
  function accountForText(node) {
    for (const child of descendants(node, 't')) handled.add(child);
  }
  function omit(node, what, text) {
    lose(what, text);
    accountForText(node);
  }
  return { lost, handled, lose, omit, accountForText };
}

function sectionOrder(names, manifest) {
  const items = indexById(manifest, 'item', item => attr(item, 'href'));
  const remaining = new Set(names);
  const ordered = [];
  for (const ref of descendants(manifest, 'itemref')) {
    const name = items.get(attr(ref, 'idref'));
    if (remaining.delete(name)) ordered.push(name);
  }
  return ordered.concat([...remaining]);
}

// These strings are expanded once per paragraph or master block. Bound
// them before generating prefixes or serializing the layout reference.
function checkRepeatedValues(header, roots) {
  for (const head of descendants(header, 'paraHead')) {
    if (head.textContent.length > 256) {
      throw new DocError('too-large', '문단 번호 형식이 256자를 넘습니다.');
    }
  }
  for (const item of descendants(header, 'bullet')) {
    if (attr(item, 'char').length > 256 || attr(item, 'checkedChar').length > 256) {
      throw new DocError('too-large', '글머리표가 256자를 넘습니다.');
    }
  }
  let references = 0;
  for (const root of roots) {
    for (const ref of descendants(root, 'masterPage')) {
      if (++references > 32) throw new DocError('too-large', '바탕쪽 참조가 32개를 넘습니다.');
      if (attr(ref, 'idRef').length > 256) throw new DocError('too-large', '바탕쪽 참조 이름이 256자를 넘습니다.');
    }
  }
}

// Count source picture occurrences independently of successful ImageRun creation.
// A repeated reference to one binary part still prints more than once.
function sourcePictures(root) {
  return descendants(root, 'pic').filter(pic => {
    for (let node = pic.parentNode; node && node !== root; node = node.parentNode) {
      const parent = node.parentNode;
      if (parent?.localName !== 'switch') continue;
      if (node !== (first(parent, 'default') || first(parent, 'case'))) return false;
    }
    return true;
  }).length;
}

/**
 * @param {Uint8Array} bytes
 * @param {{embedFonts?:boolean, loadFont?:typeof fontBytes}} [options]
 * @returns {Promise<{bytes:Uint8Array, lost:Loss[]}>}
 */
export async function hwpxToDocx(bytes, { embedFonts = false, loadFont = fontBytes } = {}) {
  const entries = await readZip(bytes);
  const names = [...entries.keys()].filter(name => /^Contents\/section\d+\.xml$/.test(name));
  if (names.length > 128) throw new DocError('too-large', '문서 구역이 128개를 넘습니다.');
  const order = new Map(names.map(name => [name, Number(name.slice('Contents/section'.length, -4))]));
  names.sort((a, b) => order.get(a) - order.get(b));
  if (!names.length || !entries.has('Contents/header.xml')) {
    throw new DocError('bad-file', 'HWPX 본문이나 서식 정보가 없습니다.');
  }
  let size = 0;
  let marks = 0;
  async function xml(name) {
    try {
      // Bound DOM allocation before parsing, including highly compressed XML.
      const data = entries.get(name);
      size += data.length;
      if (size > 32_000_000) throw new DocError('too-large', '변환할 HWPX의 XML이 32MB를 넘습니다.');
      for (let i = data.indexOf(60); i >= 0; i = data.indexOf(60, i + 1)) {
        if (++marks > 160_000) {
          throw new DocError('too-large', '변환할 HWPX의 XML에서 여는 꺾쇠가 160,000개를 넘습니다.');
        }
      }
      return (await parseXml(decoder.decode(data))).documentElement;
    } catch (error) {
      if (error instanceof DocError) throw error;
      throw new DocError('bad-file', 'HWPX의 XML을 읽을 수 없습니다.');
    }
  }
  const header = await xml('Contents/header.xml');
  const manifest = entries.has('Contents/content.hpf') ? await xml('Contents/content.hpf') : null;
  const roots = [];
  for (const name of sectionOrder(names, manifest)) {
    roots.push(await xml(name));
  }
  const aliases = new Map();
  for (const item of descendants(manifest, 'item')) {
    const path = attr(item, 'href');
    if (!aliases.has(path)) aliases.set(path, []);
    aliases.get(path).push(attr(item, 'id'));
  }
  const masters = new Map();
  for (const name of entries.keys()) {
    if (!/^Contents\/masterpage\d+\.xml$/i.test(name)) continue;
    const master = await xml(name);
    masters.set(attr(master, 'id') || name.slice(9, -4), master);
    for (const id of aliases.get(name) ?? []) masters.set(id, master);
  }
  checkRepeatedValues(header, roots);
  const palette = sourcePalette(header, roots, masters);
  const context = {
    header, masters, masterPictures: { count: 0 },
    used: { rows: 0, columns: 0, cells: 0, paragraphs: 0, runs: 0, tabs: 0, pictures: 0, imageBytes: 0 },
    ...styles(header), ...lossTracker(), images: images(entries, manifest),
    prefixes: generatedPrefixes(header, roots),
  };
  const sections = roots.map(root => section(root, context));
  const metadata = properties(manifest);
  if (sections[0].background) metadata.background = { color: sections[0].background };
  for (const section of sections) {
    if (section.background !== sections[0].background) context.lose('구역별 쪽 배경색', false);
  }
  const pictures = roots.reduce((count, root) => count + sourcePictures(root), context.masterPictures.count);
  const reference = layoutReference(sections, palette, pictures, context.lose);
  const output = await packDocx({ sections, metadata, reference, embedFonts, loadFont });
  return { bytes: output, lost: context.lost };
}
