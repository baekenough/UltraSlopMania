/** @typedef {{page:number,x:number,y:number,w:number,h:number}} Hit */
/** @typedef {{width:number,height:number}} Size */
/** @typedef {{pages:number,svg:(index:number)=>string,find:(text:string)=>Hit[],close:()=>void}} Pages */

/** @param {string} svg @param {Size} fallback */
export function units(svg, fallback) {
  const root = svg.match(/<svg\b[^>]*>/i)?.[0];
  const box = root?.match(/\bviewBox\s*=\s*["']([^"']+)["']/i)?.[1];
  const values = box?.trim().split(/[\s,]+/).map(Number);
  if (values?.length === 4 && values.every(Number.isFinite) && values[2] > 0 && values[3] > 0) {
    return { width: values[2], height: values[3] };
  }
  return fallback;
}

/** @param {Pages} pages @param {string} text */
export function matches(pages, text) {
  if (!pages || !text?.trim()) return [];
  try {
    return pages.find(text);
  } catch {
    return [];
  }
}

function usable(hit, size) {
  return size && [hit.x, hit.y, hit.w, hit.h].every(Number.isFinite) &&
    hit.w > 0 && hit.h > 0 && hit.x >= 0 && hit.y >= 0 &&
    hit.x + hit.w <= size.width && hit.y + hit.h <= size.height;
}

/** @param {Hit[]} hits @param {Size[]} sizes @param {number} selected */
export function enlargement(hits, sizes, selected) {
  const first = hits[0];
  const page = sizes[first?.page] ? first.page : selected;
  const size = sizes[page];
  if (hits.length !== 1 || !usable(first, size)) return { page, crop: null };
  const { x, y, w, h } = first;
  const width = Math.min(size.width, Math.max(w + 48, size.width * 0.32));
  const height = Math.min(size.height, Math.max(h + 48, width / 4));
  const left = Math.max(0, Math.min(size.width - width, x + (w - width) / 2));
  const top = Math.max(0, Math.min(size.height - height, y + (h - height) / 2));
  return {
    page,
    crop: {
      ratio: width / height, width: 100 * size.width / width,
      left: -100 * left / width, top: -100 * top / height,
    },
  };
}

/** @param {Hit[]} hits @param {number} page @param {Size} size */
export function cursor(hits, page, size) {
  if (hits.length !== 1 || hits[0].page !== page || !usable(hits[0], size)) return null;
  return (hits[0].y + hits[0].h / 2) * 100 / size.height;
}

/**
 * Match the closing table by row order as well as text. Body paragraphs can
 * contain the same words. An ambiguous or split row is not a reliable anchor.
 * @param {object} labels @param {(text:string)=>Hit[]} find @param {Size[]} sizes
 */
export function closingAreas(labels, find, sizes) {
  if (!labels) return {};
  const valid = text => find(text).filter(hit => usable(hit, sizes[hit.page]));
  const people = valid(labels.cooperator);
  const issues = valid(labels.issue);
  const receipts = valid(labels.receipt);
  const rows = [];
  for (const person of people) {
    for (const issue of issues) {
      if (issue.page !== person.page || issue.y <= person.y || issue.y - person.y > 6 * person.h ||
          Math.abs(issue.x - person.x) > person.w) continue;
      for (const receipt of receipts) {
        if (receipt.page === issue.page && receipt.x > issue.x + issue.w &&
            Math.abs(issue.y - receipt.y) < Math.max(issue.h, receipt.h)) {
          rows.push({ person, issue, receipt });
          if (rows.length > 1) return {};
        }
      }
    }
  }
  if (!rows.length) return {};
  const { person, issue, receipt } = rows[0];
  const size = sizes[issue.page];
  const column = receipt.x - issue.x;
  const right = Math.min(size.width, receipt.x + column);
  const top = Math.max(0, person.y - 4 * person.h);
  const approval = { ...person, y: top, h: person.y + person.h - top, w: right - person.x };
  const dispatch = { ...issue, w: column };
  const intake = { ...receipt, w: right - receipt.x };
  const areas = {
    approval, signature: approval, docNumber: dispatch, enforcedate: dispatch,
    receipt: intake, receiptDate: intake,
  };
  if (labels.sender) {
    const senders = valid(labels.sender).filter(hit => hit.page === person.page && hit.y < person.y);
    if (senders.length === 1) areas.seal = senders[0];
  }
  return areas;
}

// In the vehicle request form the number examples repeat both column names
// in parentheses. Exclude only occurrences enclosed by those printed examples.
function columnLabels(text, find) {
  const hits = find(text);
  if (hits.length < 2) return hits;
  const examples = find('(' + text + ')');
  return hits.filter(hit => !examples.some(example =>
    hit.page === example.page && Math.abs(hit.y - example.y) < hit.h &&
    hit.x >= example.x && hit.x + hit.w <= example.x + example.w));
}

/** @param {(text:string)=>Hit[]} find @param {Size[]} sizes */
export function vehicleFormAreas(find, sizes) {
  const labels = { cooperator: '협조자', issue: '시행', receipt: '접수' };
  const lookup = text => text === labels.issue || text === labels.receipt ? columnLabels(text, find) : find(text);
  const row = closingAreas(labels, lookup, sizes);
  const seal = find('직인');
  const areas = {};
  if (seal.length === 1 && usable(seal[0], sizes[seal[0].page])) areas.seal = seal[0];
  if (row.docNumber) {
    areas.dispatch = row.docNumber;
    areas.receipt = row.receipt;
    areas.drafter = row.approval;
  }
  return areas;
}

/** @param {Pages} pages @param {Size[]} sizes @param {string} label */
export function labelArea(pages, sizes, label) {
  // The analyser compacts spaces and joins a heading with its parenthetical
  // explanation. In the file these can be separate paragraphs in one cell.
  const name = label.split(/[（(]/u)[0].trim();
  const queries = new Set([label, name]);
  if (/^[가-힣]{2,12}$/u.test(name)) queries.add([...name].join(' '));
  let hits = [];
  for (const query of queries) {
    hits = matches(pages, query);
    if (hits.length) break;
  }
  const hit = hits[0];
  if (hits.length !== 1 || !usable(hit, sizes[hit.page])) return hits;
  // The value lies beside a row label or below a column heading.
  const size = sizes[hit.page];
  return [{
    ...hit, w: Math.min(size.width - hit.x, hit.w + size.width * 0.18),
    h: Math.min(size.height - hit.y, hit.h * 4),
  }];
}
