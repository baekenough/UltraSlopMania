// A Word grid has one shared set of column edges. HWPX can specify
// conflicting widths for the same span, so keep the cell widths separately.
export const fiveMillimetres = 5 * 1440 / 25.4;

/**
 * Convert shared HWPUNIT boundaries to positive twip widths. Distribute
 * unmeasured columns within each resolved span without moving either edge.
 * @param {Array<number|null>} edges
 * @returns {number[]|undefined}
 */
export function alignedGrid(edges) {
  const widths = [];
  let start = 0;
  for (let end = 1; end < edges.length; end++) {
    if (edges[end] === null) continue;
    const span = Math.round(edges[end] / 5) - Math.round(edges[start] / 5);
    const count = end - start;
    if (span < count) return;
    let last = 0;
    for (let column = 1; column <= count; column++) {
      const next = Math.round(span * column / count);
      widths.push(next - last);
      last = next;
    }
    start = end;
  }
  return widths;
}

// Each requested width gives an upper and a lower bound on the difference
// between two grid edges. Relax both bounds, including the minimum column
// width. Inconsistent cycles cannot fit; keep the median grid in that case.
function fitBounds(edges, spans) {
  const fit = edges.slice();
  const allowance = Math.floor(fiveMillimetres);
  const entries = spans.reduce((n, group) => n + group.length, 0);
  const passes = Math.min(64, edges.length, Math.floor(2_000_000 / (entries + edges.length)));
  for (let pass = 0; pass < passes; pass++) {
    let changed = false;
    for (let i = fit.length - 1; i >= 0; i--) {
      let bound = Math.min(fit[i], (fit[i + 1] ?? Infinity) - 1);
      for (const { other, offset } of spans[i]) {
        bound = Math.min(bound, fit[other] + offset + allowance);
      }
      if (bound < fit[i]) {
        fit[i] = bound;
        changed = true;
      }
    }
    if (!changed) return fit;
  }
  return edges;
}

// Selecting by a median of five-element groups keeps work linear even
// when thousands of conflicting rows meet the same edge in reverse order.
function select(values, rank) {
  if (values.length <= 32) return values.sort((a, b) => a - b)[rank];
  const centers = [];
  for (let i = 0; i < values.length; i += 5) {
    const group = values.slice(i, i + 5);
    centers.push(select(group, group.length >> 1));
  }
  const pivot = select(centers, centers.length >> 1);
  const lower = [];
  const upper = [];
  for (const value of values) {
    if (value < pivot) lower.push(value);
    if (value > pivot) upper.push(value);
  }
  if (rank < lower.length) return select(lower, rank);
  const start = values.length - upper.length;
  return rank >= start ? select(upper, rank - start) : pivot;
}

/**
 * @param {Array<Array<{c:number,cs:number,width:number}>>} rows
 * @param {number[]} widths Measured grid widths in twips.
 * @returns {number[]}
 */
export function reconcileGrid(rows, widths) {
  const edges = [0];
  for (const width of widths) edges.push(edges.at(-1) + width);
  const conflict = rows.some(row => row.some(({ c, cs, width }) =>
    width > 0 && Math.abs(edges[c + cs] - edges[c] - width / 5) > fiveMillimetres));
  if (!conflict) return widths;

  const spans = edges.map(() => []);
  for (const row of rows) {
    for (const { c, cs, width } of row) {
      if (width <= 0) continue;
      const length = Math.round(width / 5);
      spans[c].push({ other: c + cs, offset: -length });
      spans[c + cs].push({ other: c, offset: length });
    }
  }

  // For a single edge, the median of the incident cells' requested positions
  // minimizes total absolute error. Bound the passes for very wide forms.
  for (let pass = 0; pass < 8; pass++) {
    let changed = false;
    for (let i = edges.length - 1; i > 0; i--) {
      if (!spans[i].length) continue;
      const targets = spans[i].map(({ other, offset }) => edges[other] + offset);
      const mid = Math.floor(targets.length / 2);
      const right = select(targets, mid);
      const median = targets.length % 2 ? right : Math.round((select(targets, mid - 1) + right) / 2);
      const max = (edges[i + 1] ?? Infinity) - 1;
      const position = Math.min(max, Math.max(edges[i - 1] + 1, median));
      if (position !== edges[i]) changed = true;
      edges[i] = position;
    }
    if (!changed) break;
  }
  const fit = fitBounds(edges, spans);
  return widths.map((_, i) => fit[i + 1] - fit[i]);
}

/**
 * Partition consecutive grid edges, never joining both ends of a cell.
 * For a fixed maximum displacement, extending each group as far as possible
 * gives the minimum number of groups: removing a prefix keeps a group valid.
 * @param {Array<Array<{c:number,cs:number}>>} rows
 * @param {number[]} widths
 * @returns {{widths:number[], projection?:number[]}|undefined}
 */
export function wordGrid(rows, widths) {
  if (widths.length <= 63) return { widths };
  const positions = [0];
  for (const width of widths) positions.push(positions.at(-1) + width);
  const n = widths.length;
  const stop = Array(n + 1).fill(n + 1);
  for (const row of rows) {
    for (const { c, cs } of row) stop[c] = Math.min(stop[c], c + cs);
  }

  function groups(limit) {
    const result = [];
    for (let start = 0; start <= n;) {
      let end = start;
      let bound = stop[start];
      while (end + 1 < bound && end < n) {
        // The two outer edges cannot move.
        const reach = start === 0 || end + 1 === n ? limit : 2 * limit;
        if (positions[end + 1] - positions[start] > reach) break;
        end++;
        bound = Math.min(bound, stop[end]);
      }
      result.push([start, end]);
      if (result.length > 64) break;
      start = end + 1;
    }
    return result;
  }

  // Keep width changes within 5 mm even if both ends move inwards.
  let low = 0;
  let high = Math.floor(fiveMillimetres / 2);
  if (groups(high).length > 64) return;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (groups(mid).length > 64) low = mid + 1;
    else high = mid;
  }
  const cuts = groups(low);
  // Several pairs can tie at the optimal radius. Keep spare edges distinct.
  while (cuts.length < 64) {
    const i = cuts.findIndex(([a, b]) => b > a);
    const [start, end] = cuts[i];
    cuts.splice(i, 1, [start, start], [start + 1, end]);
  }
  const projection = [];
  const edges = cuts.map(([start, end], index) => {
    for (let i = start; i <= end; i++) projection.push(index);
    if (start === 0) return 0;
    if (end === n) return positions[n];
    return Math.round((positions[start] + positions[end]) / 2);
  });
  return { widths: edges.slice(1).map((x, i) => x - edges[i]), projection };
}
