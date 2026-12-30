/** @typedef {import('./content.mjs').Content} Content */
/** @typedef {Content | {content:Content, unread:Array<{what:string,count:number}>,
 * properties?:{summary:string, keywords:string[]}, pictures?:number,
 * appearance?:object, originalAppearance?:object,
 * lost?:Array<{what:string, count:number, text:boolean}>}} Reading */
/** @typedef {{path:string,a:unknown,b:unknown}} Difference */

const limit = 20;

function text(value) {
  return value.replace(/\s/gu, '');
}

function printed(blocks) {
  return blocks.filter(block => block.kind !== 'p' || text(block.text));
}

function luminance(rgb) {
  const channel = i => {
    const x = parseInt(rgb.slice(i, i + 2), 16) / 255;
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
}

function contrast(fg, bg) {
  const first = luminance(fg);
  const second = luminance(bg);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

// Compare printed character intervals, not run counts. Word can split or
// join runs without changing a single character. Unspecified ink is black
// on white. A lost separator next to a note can leave logical blocks intact.
function compareVisibility(source, result, differences) {
  const actual = result.appearance;
  if (!actual) return;
  const original = source.appearance ?? result.originalAppearance;
  if (original?.paragraphs != null && original.paragraphs !== actual.paragraphs) {
    differences.push({ path: 'body.paragraphs', a: original.paragraphs, b: actual.paragraphs });
  }
  // Both the source intervals and the issues advance in print order
  // within each story. A run may be split into several smaller runs.
  const cursors = new Map();
  for (const issue of actual.issues ?? []) {
    if (differences.length >= limit) return;
    if (issue.tiny) {
      const ranges = original?.small?.[issue.story] ?? [];
      let i = cursors.get(issue.story) ?? 0;
      while (i < ranges.length && ranges[i][1] <= issue.offset) i++;
      cursors.set(issue.story, i);
      if (i < ranges.length && ranges[i][0] <= issue.offset && ranges[i][1] >= issue.offset + issue.length) continue;
    }
    differences.push({ path: 'visibility.' + issue.story + '[' + issue.offset + ']', a: null, b: issue });
  }
  for (const [story, runs] of Object.entries(actual.ink)) {
    const before = original?.ink[story] ?? [];
    let index = 0;
    for (const [start, end, ink, background, hidden] of runs) {
      if (differences.length >= limit) return;
      const current = contrast(ink, background);
      if (!hidden && current >= 3) continue;
      let at = start;
      while (at < end) {
        while (index < before.length && before[index][1] <= at) index++;
        const range = before[index];
        const matched = range && range[0] <= at;
        const fg = matched ? range[2] : '000000';
        const bg = matched ? range[3] : 'FFFFFF';
        const previous = contrast(fg, bg);
        const invisible = ink === background && fg !== bg;
        const faint = (previous >= 3 && current < 3) || (previous >= 1.1 && current < 1.1);
        if (hidden || invisible || faint) {
          const what = hidden ? '숨긴 글자' : invisible ? '글자색과 배경색이 같음' : '글자와 배경의 대비 감소';
          differences.push({
            path: 'visibility.' + story + '[' + at + ']',
            a: { ink: fg, background: bg }, b: { what, ink, background },
          });
          break;
        }
        at = matched ? range[1] : range?.[0] ?? end;
      }
    }
  }
}

function compareReading(a, b, differences) {
  const textLoss = reading => reading.lost?.filter(entry => entry.text) ?? [];
  const left = textLoss(a);
  const right = textLoss(b);
  if (left.length || right.length) differences.push({ path: 'lost', a: left, b: right });
  if (a.unread?.length || b.unread?.length) {
    differences.push({ path: 'unread', a: a.unread ?? [], b: b.unread ?? [] });
  }
  if (Array.isArray(a) || Array.isArray(b)) return;
  if (b.appearance) compareVisibility(a, b, differences);
  else if (a.appearance) compareVisibility(b, a, differences);
  if (differences.length >= limit) return;
  if (a.pictures !== undefined && b.pictures !== undefined && a.pictures !== b.pictures) {
    differences.push({ path: 'pictures', a: a.pictures, b: b.pictures });
  }
  const first = a.properties ?? { summary: '', keywords: [] };
  const second = b.properties ?? { summary: '', keywords: [] };
  if (first.summary !== second.summary) {
    differences.push({ path: 'properties.summary', a: first.summary, b: second.summary });
  }
  const count = Math.max(first.keywords.length, second.keywords.length);
  for (let i = 0; i < count && differences.length < limit; i++) {
    const x = first.keywords[i] ?? null;
    const y = second.keywords[i] ?? null;
    if (x !== y) differences.push({ path: 'properties.keywords[' + i + ']', a: x, b: y });
  }
}

// Map the source boundaries only for an explicitly compressed grid. Compare
// every resulting cell address, span and row against the actual Word table.
function project(block, other) {
  const map = other.projection;
  if (!map || block.cols <= 63 || map.length !== block.cols + 1 || other.cols !== 63) return block;
  const cells = block.cells.map(cell => ({
    ...cell, c: map[cell.c], cs: map[cell.c + cell.cs] - map[cell.c],
  }));
  return { ...block, cols: 63, cells };
}

function compareBlocks(left, right, path, differences) {
  const a = printed(left);
  const b = printed(right);

  function check(key, x, y) {
    if (x !== y && differences.length < limit) differences.push({ path: key, a: x, b: y });
  }

  check(path + '.length', a.length, b.length);
  for (let i = 0; i < Math.min(a.length, b.length) && differences.length < limit; i++) {
    const x = project(a[i], b[i]);
    const y = project(b[i], a[i]);
    const at = path + '[' + i + ']';
    check(at + '.kind', x.kind, y.kind);
    check(at + '.where', x.where, y.where);
    check(at + '.note', x.note ?? null, y.note ?? null);
    if (x.kind !== y.kind) continue;
    if (x.kind === 'p') {
      check(at + '.text', text(x.text), text(y.text));
      continue;
    }
    check(at + '.rows', x.rows, y.rows);
    check(at + '.cols', x.cols, y.cols);
    check(at + '.cells.length', x.cells.length, y.cells.length);
    const count = Math.min(x.cells.length, y.cells.length);
    for (let j = 0; j < count && differences.length < limit; j++) {
      const first = x.cells[j];
      const second = y.cells[j];
      const cell = at + '.cells[' + j + ']';
      for (const key of ['r', 'c', 'rs', 'cs']) {
        check(cell + '.' + key, first[key], second[key]);
      }
      compareBlocks(first.content, second.content, cell + '.content', differences);
    }
  }
}

/**
 * HWPX anchors headers and footers in runs. Word references them at the section
 * boundary. Compare each story in its own reading order, including nested tables.
 * @param {Reading} a
 * @param {Reading} b
 * @returns {{equal:boolean,differences:Difference[]}}
 */
export function compareContent(a, b) {
  const left = Array.isArray(a) ? a : a.content;
  const right = Array.isArray(b) ? b : b.content;
  const differences = [];
  compareReading(a, b, differences);
  const locations = new Map();
  for (const [side, blocks] of [left, right].entries()) {
    for (const block of blocks) {
      if (!locations.has(block.where)) locations.set(block.where, [[], []]);
      locations.get(block.where)[side].push(block);
    }
  }
  for (const [where, [first, second]] of locations) {
    if (differences.length >= limit) break;
    compareBlocks(first, second, where, differences);
  }
  return { equal: differences.length === 0, differences: differences.slice(0, limit) };
}
