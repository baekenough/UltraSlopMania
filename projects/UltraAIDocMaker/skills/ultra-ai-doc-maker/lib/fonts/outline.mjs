// Shared with the page: no Node modules here. An SVG shown as an image cannot
// load a font, so the page and our pictures draw the glyphs of the shipped
// files as paths. Positions and widths stay those of the renderer.
import { drawnFont } from './names.mjs';

/** @typedef {{id:number, advance:number, left:number, right:number}} Glyph  Width and edges of the strokes in font units. */
/** @typedef {{unit:number, glyph:(code:number)=>Glyph|null, path:(id:number)=>string}} Outlines */

function damaged() {
  return new Error('damaged font');
}

/**
 * One view for each table. A read behind the end of its table throws by itself.
 * @param {Uint8Array} bytes @returns {Record<string, DataView>}
 */
function openTables(bytes) {
  const file = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tables = {};
  for (let i = 0; i < file.getUint16(4); i++) {
    const at = 12 + i * 16;
    const start = file.getUint32(at + 8);
    const length = file.getUint32(at + 12);
    if (start + length > bytes.byteLength) throw damaged();
    tables[String.fromCharCode(...bytes.subarray(at, at + 4))] = new DataView(bytes.buffer, bytes.byteOffset + start, length);
  }
  if (!['head', 'hhea', 'maxp', 'hmtx', 'cmap', 'loca', 'glyf'].every(name => tables[name])) throw damaged();
  return tables;
}

/**
 * Character map of the Unicode subtables with format 4 or 12. The ranges must
 * ascend, and the work of all subtables together is limited by the file.
 * @param {DataView} view @param {number} glyphs @param {number} budget
 */
function characterMap(view, glyphs, budget) {
  const map = new Map();
  const seen = new Set();
  let previous;
  function range(first, last, limit) {
    budget -= last - first + 1;
    if (first <= previous || last < first || last > limit || budget < 0) throw damaged();
    previous = last;
  }
  function add(code, id) {
    if (id >= glyphs) throw damaged();
    if (id && !map.has(code)) map.set(code, id);
  }
  for (let i = 0; i < view.getUint16(2); i++) {
    const table = view.getUint32(8 + i * 8);
    if (seen.has(table)) continue;
    seen.add(table);
    previous = -1;
    const format = view.getUint16(table);
    if (format === 12) {
      for (let k = 0; k < view.getUint32(table + 12); k++) {
        const [first, last, id] = [0, 4, 8].map(n => view.getUint32(table + 16 + k * 12 + n));
        range(first, last, 0x10ffff);
        for (let code = first; code <= last; code++) add(code, id + code - first);
      }
    } else if (format === 4) {
      const count = view.getUint16(table + 6);
      for (let k = 0; k < count; k += 2) {
        const last = view.getUint16(table + 14 + k);
        const first = view.getUint16(table + 16 + count + k);
        const delta = view.getUint16(table + 16 + count * 2 + k);
        const at = table + 16 + count * 3 + k;
        const offset = view.getUint16(at);
        range(first, last, 0xffff);
        for (let code = first; code <= last && code < 0xffff; code++) {
          const id = offset ? view.getUint16(at + offset + (code - first) * 2) : code;
          if (id) add(code, (id + delta) & 0xffff);
        }
      }
    }
  }
  return map;
}

/** Borders of all glyphs in `glyf`. @returns {(id:number)=>number} */
function glyphBorders(loca, glyphs, long, size) {
  const offset = id => long ? loca.getUint32(id * 4) : loca.getUint16(id * 2) * 2;
  let previous = 0;
  for (let id = 0; id <= glyphs; id++) {
    const next = offset(id);
    if (next < previous || next > size) throw damaged();
    previous = next;
  }
  return offset;
}

/** Quadratic outline of one contour. Two control points in a row have an implied point between them. */
function contour(points) {
  const middle = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, on: true });
  const first = points.findIndex(point => point.on);
  const start = first < 0 ? middle(points.at(-1), points[0]) : points[first];
  const rest = first < 0 ? points : [...points.slice(first + 1), ...points.slice(0, first)];
  const xy = point => point.x + ' ' + -point.y;
  let path = 'M' + xy(start);
  let control;
  for (const point of [...rest, start]) {
    if (point.on) {
      path += control ? 'Q' + xy(control) + ' ' + xy(point) : 'L' + xy(point);
      control = undefined;
    } else {
      if (control) path += 'Q' + xy(control) + ' ' + xy(middle(control, point));
      control = point;
    }
  }
  return path + 'Z';
}

/** @param {Uint8Array} bytes A TrueType file. Throws if it is damaged. @returns {Outlines} */
export function openFont(bytes) {
  const { head, hhea, maxp, hmtx, cmap, loca, glyf } = openTables(bytes);
  const unit = head.getUint16(18);
  const glyphs = maxp.getUint16(4);
  const metrics = hhea.getUint16(34);
  if (unit < 16 || unit > 16384 || !metrics || metrics > glyphs || metrics * 4 > hmtx.byteLength) throw damaged();
  const offset = glyphBorders(loca, glyphs, head.getUint16(50) === 1, glyf.byteLength);
  const map = characterMap(cmap, glyphs, bytes.byteLength);
  // Reads of one glyph cannot reach into the next one.
  const glyphView = id => new DataView(glyf.buffer, glyf.byteOffset + offset(id), offset(id + 1) - offset(id));

  function simple(view, count) {
    const ends = Array.from({ length: count }, (_, i) => view.getUint16(10 + i * 2));
    if (ends.some((end, i) => i && end <= ends[i - 1])) throw damaged();
    const total = ends.at(-1) + 1;
    let next = 10 + count * 2;
    next += 2 + view.getUint16(next);
    const flags = [];
    while (flags.length < total) {
      const flag = view.getUint8(next++);
      const repeat = flag & 8 ? view.getUint8(next++) : 0;
      for (let i = 0; i <= repeat; i++) flags.push(flag);
    }
    function axis(short, same) {
      let value = 0;
      return flags.map(flag => {
        if (flag & short) value += (flag & same ? 1 : -1) * view.getUint8(next++);
        else if (!(flag & same)) {
          value += view.getInt16(next);
          next += 2;
        }
        return value;
      });
    }
    const x = axis(2, 16);
    const y = axis(4, 32);
    const points = flags.map((flag, i) => ({ x: x[i], y: y[i], on: Boolean(flag & 1) }));
    return ends.map((end, i) => points.slice(i ? ends[i - 1] + 1 : 0, end + 1)).filter(list => list.length);
  }

  // The shipped fonts have at most four parts in one glyph.
  function contours(id, depth = 0, used = { parts: 0 }) {
    if (id >= glyphs || ++used.parts > 100) throw damaged();
    if (offset(id) === offset(id + 1) || depth > 5) return [];
    const view = glyphView(id);
    const count = view.getInt16(0);
    if (count >= 0) return count ? simple(view, count) : [];
    const result = [];
    let next = 10;
    let flags;
    do {
      flags = view.getUint16(next);
      const part = view.getUint16(next + 2);
      const wide = flags & 1;
      const dx = wide ? view.getInt16(next + 4) : view.getInt8(next + 4);
      const dy = wide ? view.getInt16(next + 6) : view.getInt8(next + 5);
      next += wide ? 8 : 6;
      const ratio = () => {
        next += 2;
        return view.getInt16(next - 2) / 16384;
      };
      let [a, b, c, d] = [1, 0, 0, 1];
      if (flags & 8) a = d = ratio();
      else if (flags & 0x40) [a, d] = [ratio(), ratio()];
      else if (flags & 0x80) [a, b, c, d] = [ratio(), ratio(), ratio(), ratio()];
      for (const list of contours(part, depth + 1, used)) {
        result.push(list.map(({ x, y, on }) => ({ x: a * x + c * y + dx, y: b * x + d * y + dy, on })));
      }
    } while (flags & 0x20);
    return result;
  }

  return {
    unit,
    glyph(code) {
      const id = map.get(code);
      if (!id) return null;
      const view = offset(id) === offset(id + 1) ? null : glyphView(id);
      return { id, advance: hmtx.getUint16(Math.min(id, metrics - 1) * 4),
        left: view ? view.getInt16(2) : 0, right: view ? view.getInt16(6) : 0 };
    },
    path: id => contours(id).map(contour).join(''),
  };
}

const element = /<text((?:\s+[\w:-]+="[^"<]*")*)\s*>([^<]*)<\/text>/g;
const known = new Set(['x', 'y', 'transform', 'font-family', 'font-size', 'font-weight', 'font-style', 'fill', 'stroke',
  'stroke-width', 'textLength', 'lengthAdjust', 'opacity', 'fill-opacity', 'kerning', 'xml:space']);
const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decode(text) {
  return text.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (all, hex, decimal, name) => {
    if (name) return entities[name] ?? all;
    return String.fromCodePoint(Number.parseInt(hex ?? decimal, hex ? 16 : 10));
  });
}

function fileOf(attributes) {
  // The first name is that of the document. The renderer adds the others.
  const [name] = decode(attributes['font-family']).split(',');
  const font = drawnFont(name.trim().replace(/^["']|["']$/g, ''));
  // The renderer thickens some bold fonts with a stroke in the text colour.
  const bold = attributes['font-weight'] === 'bold' ||
    (attributes.stroke !== undefined && attributes.stroke === attributes.fill);
  return bold && font.bold ? font.bold : font.regular;
}

function parse(source) {
  const attributes = {};
  for (const [, name, value] of source.matchAll(/([\w:-]+)="([^"]*)"/g)) attributes[name] = value;
  return attributes['font-family'] && Object.keys(attributes).every(name => known.has(name)) ? attributes : null;
}

// The renderer gives a cell to each character, often half an em. A glyph is
// never drawn wider than it is: it stands in the middle of a wider cell. In a
// narrower one it is pressed to this share and its white sides are given up.
// Only strokes that would still touch the next letter (w, M, @) are pressed more.
const narrowest = 0.85;
const strokes = 0.94;

/**
 * Positions in font units, before the common horizontal scale `squeeze`.
 * @param {Glyph[]} glyphs @param {number[]} cells Width of each cell in font units.
 */
function arrange(glyphs, cells) {
  const share = Math.min(1, ...glyphs.map(({ advance }, i) => advance ? cells[i] / advance : 1));
  const limits = glyphs.map(({ left, right }, i) => cells[i] * strokes / Math.max(right - left, 1));
  const squeeze = share >= narrowest ? share : Math.min(narrowest, ...limits);
  let start = 0;
  const at = glyphs.map(({ advance, left, right }, i) => {
    const cell = cells[i];
    let x = start + (cell - advance * squeeze) / 2;
    const outside = x + left * squeeze < start || x + right * squeeze > start + cell;
    if (squeeze < 1 && outside) x = start + (cell - (left + right) * squeeze) / 2;
    start += cell;
    return Math.round(x / squeeze * 100) / 100;
  });
  return { squeeze, at };
}

/**
 * The renderer states the width only for letters and digits. Signs of a font
 * with fixed widths have half an em, full-width signs one em. The distance to
 * the next character can contain a space, so it only limits the cell.
 */
function cellsOf(glyphs, codes, attributes, unit, distance) {
  const size = Number(attributes['font-size']);
  const natural = glyphs.reduce((sum, glyph) => sum + glyph.advance, 0);
  const length = Number(attributes.textLength) / size * unit;
  if (length > 0) return glyphs.map(({ advance }) => natural ? advance * length / natural : length / glyphs.length);
  const fixed = /monospace\s*$/.test(attributes['font-family']);
  const cells = glyphs.map(({ advance }, i) => {
    if (codes[i] >= 0x2000 && ![0x2013, 0x2014].includes(codes[i])) return unit;
    return fixed ? unit / 2 : advance;
  });
  const limit = distance / size * unit;
  return glyphs.length === 1 && limit > 0 ? [Math.min(cells[0], limit)] : cells;
}

/** Start of a text on the page and the horizontal scale of its line. */
function placeOf(attributes) {
  const moved = /^translate\(([-\d.]+)[ ,]+([-\d.]+)\)(?:\s*scale\(([\d.]+))?/.exec(attributes?.transform ?? '');
  if (moved) return { x: Number(moved[1]), y: Number(moved[2]), scale: Number(moved[3] ?? 1) };
  return { x: Number(attributes?.x), y: Number(attributes?.y), scale: 1 };
}

/** @param {string} svg @returns {Set<string>} Font files that the page needs. */
export function fontFiles(svg) {
  const files = new Set();
  for (const [, source, text] of svg.matchAll(element)) {
    const attributes = text.trim() ? parse(source) : null;
    if (attributes) files.add(fileOf(attributes));
  }
  return files;
}

/**
 * Draw the text of a page with the shipped fonts. A line with a character that
 * the font does not have, or with an attribute not known here, stays text.
 * @param {string} svg @param {Map<string, Outlines>} fonts Opened files by name.
 */
export function outlineText(svg, fonts) {
  const shapes = new Map();
  const lines = Array.from(svg.matchAll(element), ([, source]) => parse(source));
  const places = lines.map(placeOf);
  let index = -1;
  const drawn = svg.replace(element, (all, source, content) => {
    const attributes = lines[++index];
    const file = attributes && fileOf(attributes);
    const font = fonts.get(file);
    const size = Number(attributes?.['font-size']);
    const codes = Array.from(decode(content), char => char.codePointAt(0));
    const glyphs = font && size > 0 ? codes.map(font.glyph) : [null];
    if (!glyphs.every(Boolean)) return all;
    const scale = size / font.unit;
    const [here, next] = [places[index], places[index + 1]];
    const distance = next?.y === here.y ? (next.x - here.x) / here.scale : 0;
    const { squeeze, at } = arrange(glyphs, cellsOf(glyphs, codes, attributes, font.unit, distance));
    let uses = '';
    for (const [i, { id }] of glyphs.entries()) {
      const name = 'uadm-' + file.replace(/\W/g, '-') + '-' + id;
      if (!shapes.has(name)) shapes.set(name, font.path(id));
      if (shapes.get(name)) uses += '<use xlink:href="#' + name + '"' + (at[i] ? ' x="' + at[i] + '"' : '') + '/>';
    }
    if (!uses) return '';
    const place = (attributes.transform ? attributes.transform + ' ' : '') +
      'translate(' + (Number(attributes.x) || 0) + ' ' + (Number(attributes.y) || 0) + ') ' +
      'scale(' + scale * squeeze + ' ' + scale + ')' +
      // No shipped file is slanted. Browsers lean such text by 12 to 14 degrees.
      (attributes['font-style'] === 'italic' ? ' skewX(-12)' : '');
    const paint = ['fill', 'fill-opacity', 'opacity'].filter(name => attributes[name] !== undefined)
      .map(name => ' ' + name + '="' + attributes[name] + '"').join('');
    return '<g transform="' + place + '"' + paint + '>' + uses + '</g>';
  });
  if (!shapes.size) return svg;
  const paths = Array.from(shapes, ([name, path]) => path && '<path id="' + name + '" d="' + path + '"/>').join('');
  const at = drawn.lastIndexOf('</svg>');
  const link = /<svg[^>]*\sxmlns:xlink=/.test(drawn) ? '' : ' xmlns:xlink="http://www.w3.org/1999/xlink"';
  return (drawn.slice(0, at) + '<defs>' + paths + '</defs>' + drawn.slice(at)).replace(/<svg/, '<svg' + link);
}
