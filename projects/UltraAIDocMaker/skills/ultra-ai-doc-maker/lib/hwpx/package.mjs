import { DocError } from '../core/types.mjs';
import { readZip, writeZip } from '../adapters/zip.mjs';
import { parseXml, writeXml } from '../adapters/xml.mjs';

const utf8 = new TextDecoder('utf-8', { fatal: true });
const encoder = new TextEncoder();

function invalid() {
  throw new DocError('bad-file', 'HWPX 파일의 구성이나 문자 인코딩이 올바르지 않습니다.');
}

export function xmlPart(entries, name) {
  if (!entries.has(name)) invalid();
  let text;
  try {
    text = utf8.decode(entries.get(name));
  } catch {
    invalid();
  }
  return parseXml(text);
}

export function packHwpx(entries) {
  const first = new Map([['mimetype', entries.get('mimetype')]]);
  for (const [name, data] of entries) first.set(name, data);
  return writeZip(first, { stored: ['mimetype'] });
}

function layouts(p) {
  return Array.from(p.childNodes).filter(child => child.localName === 'linesegarray');
}

// A changed cell must not invalidate the enclosing table's anchor paragraph.
function paragraphState(p) {
  const parts = [];
  function visit(node) {
    if (node !== p && (node.localName === 'p' || node.localName === 'linesegarray')) return;
    parts.push(node.nodeName, node.nodeValue);
    if (node.attributes) {
      for (const attr of node.attributes) parts.push(attr.name, attr.value);
    }
    for (let child = node.firstChild; child; child = child.nextSibling) visit(child);
    parts.push(null);
  }
  visit(p);
  return JSON.stringify(parts);
}

function remember(document) {
  const states = new WeakMap();
  for (const p of document.getElementsByTagNameNS('*', 'p')) {
    if (layouts(p).length) states.set(p, paragraphState(p));
  }
  return states;
}

// xmldom reindexes every sibling on removal. If a paragraph contains
// duplicate caches, copy the tree once, omitting only the stale copies.
function withoutCaches(node, stale) {
  const copy = node.cloneNode(false);
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (!stale.has(child)) copy.appendChild(withoutCaches(child, stale));
  }
  return copy;
}

function clearStale(document, states) {
  const duplicates = new Set();
  for (const p of Array.from(document.getElementsByTagNameNS('*', 'p'))) {
    const layout = layouts(p);
    if (layout.length && states.get(p) !== paragraphState(p)) {
      if (layout.length === 1) {
        p.removeChild(layout[0]);
      } else {
        for (const node of layout) duplicates.add(node);
      }
    }
  }
  if (duplicates.size) {
    const root = document.documentElement;
    document.replaceChild(withoutCaches(root, duplicates), root);
  }
}

/**
 * @param {Uint8Array} bytes
 * @returns {Promise<{names():string[],xml(name:string):Document,
 * setXml(name:string,document:Document):void,save():Uint8Array}>}
 */
export async function openHwpx(bytes) {
  const entries = readZip(bytes, { hwpx: true });
  if (new TextDecoder().decode(entries.get('mimetype')) !== 'application/hwp+zip') invalid();
  const cache = new Map();

  function xml(name) {
    if (!cache.has(name)) {
      const document = xmlPart(entries, name);
      cache.set(name, { document, states: remember(document), original: writeXml(document) });
    }
    return cache.get(name).document;
  }

  function setXml(name, document) {
    const prev = cache.get(name);
    if (prev?.document === document) {
      clearStale(document, prev.states);
    } else if (entries.has(name)) {
      const original = xmlPart(entries, name);
      const old = Array.from(original.getElementsByTagNameNS('*', 'p'));
      const states = new WeakMap();
      Array.from(document.getElementsByTagNameNS('*', 'p')).forEach((p, i) => {
        if (old[i] && layouts(p).length) states.set(p, paragraphState(old[i]));
      });
      clearStale(document, states);
    }
    const text = writeXml(document);
    if (text !== prev?.original) entries.set(name, encoder.encode(text));
    cache.set(name, { document, states: remember(document), original: text });
  }

  return { names: () => Array.from(entries.keys()), xml, setXml, save: () => packHwpx(entries) };
}
