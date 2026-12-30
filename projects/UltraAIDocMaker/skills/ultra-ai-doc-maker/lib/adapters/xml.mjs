import { DocError } from '../core/types.mjs';
import { requireDependency } from '../setup/runtime.mjs';

function invalid() {
  throw new DocError('bad-file', 'XML 형식이 올바르지 않습니다.');
}

const forbidden = /[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/u;
const maxDepth = 256;

// Count SAX events before xmldom allocates each element. A post-parse walk
// would run too late: the DOM handler normalizes the tree at endDocument.
function boundedParser(DOMParser) {
  const parser = new DOMParser({ onError: invalid });
  parser.domHandler = class extends parser.domHandler {
    depth = 0;

    startElement(...args) {
      if (++this.depth > maxDepth) invalid();
      super.startElement(...args);
    }

    endElement(...args) {
      super.endElement(...args);
      this.depth--;
    }
  };
  return parser;
}

function afterLiteral(text, start, end) {
  // Openers share '-' or '?' with the closing sequence, but never '>'.
  let cursor = start + end.length - 1;
  for (;;) {
    const close = text.indexOf('>', cursor);
    if (close < 0) invalid();
    cursor = close + 1;
    if (text.endsWith(end, cursor)) return cursor;
  }
}

// xmldom accepts stray ampersands and invalid numeric character references.
function checkReferences(text) {
  const reference = /&(?:amp|lt|gt|quot|apos|#(x[0-9a-fA-F]+|[0-9]+));/y;
  let tag = text.indexOf('<');
  let amp = text.indexOf('&');
  // Keep both cursors moving forward even when one delimiter is absent.
  while (tag >= 0 || amp >= 0) {
    if (amp >= 0 && (tag < 0 || amp < tag)) {
      reference.lastIndex = amp;
      const match = reference.exec(text);
      if (!match) invalid();
      if (match[1]) {
        const n = match[1].startsWith('x') ? Number.parseInt(match[1].slice(1), 16) : Number(match[1]);
        if (n > 0x10ffff || forbidden.test(String.fromCodePoint(n))) invalid();
      }
      amp = text.indexOf('&', reference.lastIndex);
      continue;
    }
    let next = tag + 1;
    if (text.startsWith('<!--', tag)) next = afterLiteral(text, tag + 4, '-->');
    else if (text.startsWith('<![CDATA[', tag)) next = afterLiteral(text, tag + 9, ']]>');
    else if (text.startsWith('<?', tag)) next = afterLiteral(text, tag + 2, '?>');
    if (amp >= 0 && amp < next) amp = text.indexOf('&', next);
    tag = text.indexOf('<', next);
  }
}

/** @param {string} text @returns {Document} */
export function parseXml(text) {
  if (typeof text !== 'string') invalid();
  checkReferences(text);
  if (/<!DOCTYPE\b/i.test(text) || forbidden.test(text)) invalid();
  const { DOMParser } = requireDependency('@xmldom/xmldom');
  try {
    const document = boundedParser(DOMParser).parseFromString(text, 'application/xml');
    if (!document.documentElement) invalid();
    return document;
  } catch {
    invalid();
  }
}

/** @param {Document} document @returns {string} */
export function writeXml(document) {
  const { XMLSerializer } = requireDependency('@xmldom/xmldom');
  const text = new XMLSerializer().serializeToString(document);
  if (forbidden.test(text) || document.doctype) invalid();
  return text;
}
