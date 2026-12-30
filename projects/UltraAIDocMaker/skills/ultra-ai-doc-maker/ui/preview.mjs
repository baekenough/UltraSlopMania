import { units } from './geometry.mjs';

/** @typedef {import('./geometry.mjs').Pages} Pages */
/** @typedef {{url:string, image:HTMLImageElement, width:number, height:number}} Sheet */
/** @typedef {{id:string,rev:number,pages:Pages,sheets:Sheet[]}} Frame */

function release(frame, urls) {
  if (!frame) return;
  for (const sheet of frame.sheets) urls.revokeObjectURL(sheet.url);
  frame.pages.close();
}

// Blob images inherit the page's CSP in WebKit. Keep rhwp's scale and rendering
// hints as SVG attributes. Embedded font rules cannot load under font-src 'self'.
function presentation(tag) {
  let scale;
  const attributes = /\s([\w:-]+)\s*=\s*("[^"]*"|'[^']*')/g;
  const result = tag.replace(attributes, (attribute, key, quoted) => {
    if (key.toLowerCase() !== 'style') return attribute;
    const hints = [];
    for (const declaration of quoted.slice(1, -1).split(';')) {
      const [name, value] = declaration.split(':').map(part => part.trim());
      if (!value) continue;
      if (name === 'scale' && /^-?\d*\.?\d+(?:\s+-?\d*\.?\d+)?$/.test(value)) {
        scale = 'scale(' + value + ')';
      } else if (name === 'image-rendering' && /^[a-zA-Z-]+$/.test(value) && !tag.includes(' image-rendering=')) {
        hints.push(' image-rendering="' + value + '"');
      } else if (name === 'font-kerning' && value === 'none' && !tag.includes(' kerning=')) {
        hints.push(' kerning="0"');
      }
    }
    return hints.join('');
  });
  if (!scale) return result;
  if (/\stransform\s*=/.test(result)) {
    return result.replace(/(\stransform\s*=\s*["'])/, '$1' + scale + ' ');
  }
  return result.replace(/(\/?>)$/, ' transform="' + scale + '"$1');
}

/** @param {string} svg */
export function pageImage(svg) {
  if (!/style/i.test(svg)) return svg;
  // A quoted value may contain '>'. Keep the entire opening tag together,
  // including in nested SVGs, without attaching any markup to the document.
  const element = /<[a-zA-Z](?:[^<>"']|"[^"]*"|'[^']*')*>/g;
  return svg.replace(/<\?xml-stylesheet\b[^>]*\?>/gi, '')
    .replace(/<(?:\w+:)?style\b[^>]*\/>|<(?:\w+:)?style\b[^>]*>[\s\S]*?<\/(?:\w+:)?style\s*>/gi, '')
    .replace(element, tag => /\sstyle\s*=/i.test(tag) ? presentation(tag) : tag);
}

/** @param {Pages} pages @param {number} index @param {typeof URL} urls */
function createSheet(pages, index, urls, image) {
  const svg = pageImage(pages.svg(index));
  const url = urls.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  image.alt = (index + 1) + '쪽';
  image.src = url;
  return { url, image, ...units(svg, { width: 0, height: 0 }) };
}

/**
 * Only decoded frames may replace the visible frame. A new document also
 * invalidates pending work when its revision number coincides with the old one.
 * @param {{load:Function, renderer:Function, image:Function, urls:typeof URL,
 *   present:(frame:Frame|null)=>void, fail:Function}} deps
 */
export function createPreview({ load, renderer, image, urls, present, fail }) {
  let pending = null;
  let current = null;
  let id = '';
  let latest = -1;

  function clear() {
    pending?.abort();
    pending = null;
    id = '';
    latest = -1;
    present(null);
    release(current, urls);
    current = null;
  }

  async function update(docId, rev, retry = false, rollback = false) {
    if (id && id !== docId) clear();
    if (rev < latest && !rollback) return;
    if (rev === latest && !retry) return;
    id = docId;
    latest = rev;
    pending?.abort();
    const job = new AbortController();
    pending = job;
    const { signal } = job;
    let candidate;
    function discard() {
      release(candidate, urls);
      candidate = null;
    }
    signal.addEventListener('abort', discard, { once: true });
    try {
      const [data, engine] = await Promise.all([load(id, signal), renderer()]);
      if (signal.aborted) return;
      if (data.rev !== rev) throw new Error('revision');
      const pages = engine.open(data.bytes);
      candidate = { id: docId, rev, pages, sheets: [] };
      if (!pages.pages) throw new Error('empty');
      for (let i = 0; i < pages.pages; i++) {
        const sheet = createSheet(pages, i, urls, image());
        candidate.sheets.push(sheet);
        await sheet.image.decode();
        if (signal.aborted) return;
        if (!sheet.width) {
          sheet.width = sheet.image.naturalWidth;
          sheet.height = sheet.image.naturalHeight;
        }
      }
      const previous = current;
      present(candidate);
      current = candidate;
      candidate = null;
      release(previous, urls);
    } catch (error) {
      if (!signal.aborted) fail(error);
    } finally {
      signal.removeEventListener('abort', discard);
      discard();
      if (pending === job) pending = null;
    }
  }

  return { update, clear, current: () => current };
}
