import { fontFiles, openFont, outlineText } from '../lib/fonts/outline.mjs';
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

const opened = new Map();

/** @param {string} file @returns {Promise<import('../lib/fonts/outline.mjs').Outlines>} */
function shippedFont(file) {
  if (!opened.has(file)) {
    const font = fetch('/lib/fonts/files/' + file).then(async response => {
      if (!response.ok) throw new Error('font');
      return openFont(new Uint8Array(await response.arrayBuffer()));
    });
    font.catch(() => opened.delete(file));
    opened.set(file, font);
  }
  return opened.get(file);
}

// A font that does not load costs the common look, never the page.
async function withFonts(svg, load) {
  const files = [...fontFiles(svg)];
  try {
    const fonts = await Promise.all(files.map(load));
    return outlineText(svg, new Map(files.map((file, i) => [file, fonts[i]])));
  } catch {
    return svg;
  }
}

/** @param {string} svg @param {number} index @param {typeof URL} urls */
function createSheet(svg, index, urls, image) {
  const url = urls.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  image.alt = (index + 1) + '쪽';
  image.src = url;
  return { url, image, ...units(svg, { width: 0, height: 0 }) };
}

/**
 * Only decoded frames may replace the visible frame. A new document also
 * invalidates pending work when its revision number coincides with the old one.
 * @param {{load:Function, renderer:Function, image:Function, urls:typeof URL,
 *   present:(frame:Frame|null)=>void, fail:Function, font?:Function}} deps
 */
export function createPreview({ load, renderer, image, urls, present, fail, font = shippedFont }) {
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
        let svg = pageImage(pages.svg(i));
        if (fontFiles(svg).size) svg = await withFonts(svg, font);
        if (signal.aborted) return;
        const sheet = createSheet(svg, i, urls, image());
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
