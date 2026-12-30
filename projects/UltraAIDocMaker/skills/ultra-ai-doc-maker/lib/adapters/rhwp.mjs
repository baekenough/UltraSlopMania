import { DocError } from '../core/types.mjs';

/** @typedef {{page:number,x:number,y:number,w:number,h:number}} Rectangle
 * @typedef {{pages:number,svg(page:number):string,find(text:string):Rectangle[],close():void}} Pages
 * @typedef {{text:string,x:number,y:number,w:number,h:number,charX:number[],
 * displayText?:string,displayCharX?:number[],secIdx?:number,paraIdx?:number,
 * parentParaIdx?:number,controlIdx?:number,cellIdx?:number,cellParaIdx?:number,cellPath?:object[]}} Run
 */

function paragraphKey(run) {
  return JSON.stringify([run.secIdx, run.paraIdx, run.parentParaIdx, run.controlIdx,
    run.cellIdx, run.cellParaIdx, run.cellPath]);
}

function* groups(runs) {
  let previous;
  let group = [];
  for (const run of runs) {
    const key = paragraphKey(run);
    if (key !== previous && group.length) {
      yield group;
      group = [];
    }
    group.push(run);
    previous = key;
  }
  if (group.length) yield group;
}

// charX is indexed by Unicode scalar, while string offsets use UTF-16.
function characterBoxes(runs) {
  let text = '';
  const boxes = [];
  for (const run of runs) {
    const displayed = run.displayText != null && run.displayCharX != null;
    const value = displayed ? run.displayText : run.text;
    const positions = displayed ? run.displayCharX : run.charX;
    let i = 0;
    for (const char of value) {
      const box = {
        left: run.x + positions[i], right: run.x + positions[i + 1],
        top: run.y, bottom: run.y + run.h,
      };
      boxes.push(box);
      if (char.length === 2) boxes.push(box);
      i++;
    }
    text += value;
  }
  return { text, boxes };
}

function union(a, b) {
  if (!a) return b;
  if (!b) return a;
  return {
    left: Math.min(a.left, b.left), top: Math.min(a.top, b.top),
    right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom),
  };
}

// Hits arrive in order. Each spans a suffix of one query-sized chunk
// and a growing prefix of the next, even when every offset is a hit.
function hitBounds(page, boxes, length) {
  const suffix = [];
  let boundary = 0;
  let end = 0;
  let prefix;
  return start => {
    if (start >= boundary) {
      boundary = start + length;
      end = boundary;
      prefix = undefined;
      let box;
      for (let i = boundary - 1; i >= start; i--) {
        box = union(boxes[i], box);
        suffix[boundary - i] = box;
      }
    }
    while (end < start + length) prefix = union(prefix, boxes[end++]);
    const { left, top, right, bottom } = union(suffix[boundary - start], prefix);
    return { page, x: left, y: top, w: right - left, h: bottom - top };
  };
}

// KMP keeps a matching suffix instead of searching it again after a hit.
function matcher(query) {
  const fallback = new Uint32Array(query.length);
  function advance(length, char) {
    while (length && query[length] !== char) length = fallback[length - 1];
    return length + Number(query[length] === char);
  }
  for (let i = 1; i < query.length; i++) fallback[i] = advance(fallback[i - 1], query[i]);
  return function* matches(text) {
    let length = 0;
    for (let i = 0; i < text.length; i++) {
      length = advance(length, text[i]);
      if (length === query.length) {
        yield i + 1 - length;
        length = fallback[length - 1];
      }
    }
  };
}

function search(doc, pages, query) {
  const hits = [];
  if (!query) return hits;
  const matches = matcher(query);
  for (let page = 0; page < pages; page++) {
    const { runs } = JSON.parse(doc.getPageTextLayout(page));
    for (const group of groups(runs)) {
      const { text, boxes } = characterBoxes(group);
      const bounds = hitBounds(page, boxes, query.length);
      for (const index of matches(text)) hits.push(bounds(index));
    }
  }
  return hits;
}

/** @returns {Pages} Page indices are zero-based, in SVG page units. */
function pageView(doc) {
  const pages = doc.pageCount();
  function current() {
    if (!doc) throw new DocError('bad-file', '이미 닫은 문서입니다.');
    return doc;
  }
  return {
    pages,
    svg(page) {
      if (!Number.isInteger(page) || page < 0 || page >= pages) {
        throw new DocError('usage', '쪽 번호를 확인하십시오.');
      }
      return current().renderPageSvg(page);
    },
    find(text) {
      return search(current(), pages, text);
    },
    close() {
      doc?.free();
      doc = null;
    },
  };
}

/**
 * @param {{module:object,wasm:Uint8Array|ArrayBuffer|WebAssembly.Module}} input
 * @returns {Promise<{open(bytes:Uint8Array):Pages}>}
 */
export async function openRhwp({ module, wasm }) {
  await module.default({ module_or_path: wasm });
  return {
    open(bytes) {
      try {
        return pageView(new module.HwpDocument(bytes));
      } catch {
        throw new DocError('bad-file', '미리 볼 문서를 열지 못했습니다.');
      }
    },
  };
}
