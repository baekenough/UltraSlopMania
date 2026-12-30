// The comparison must still detect an incorrect style emitted by the writer.
// Read the unmodified HWPX DOM before generating any Word properties.
function direct(parent, name) {
  for (let item = parent?.firstChild; item; item = item.nextSibling) {
    if (item.localName === name) return item;
  }
}

function declarations(root, name, read) {
  return new Map(Array.from(root.getElementsByTagNameNS('*', name),
    node => [node.getAttribute('id'), read(node)]));
}

function channels(hex) {
  return [0, 2, 4].map(i => Number.parseInt(hex.substring(i, i + 2), 16));
}

function composite(value, base, alpha = 0) {
  const hex = value?.trim().replace(/^(#|0x)/i, '');
  if (!/^([a-f0-9]{6}|[a-f0-9]{8})$/i.test(hex)) return;
  const clear = hex.length === 8 ? Number.parseInt(hex.substring(0, 2), 16) : 0;
  if (clear === 255 || alpha >= 255) return;
  if (!clear && !alpha) return hex.slice(-6).toUpperCase();
  const fraction = (255 - clear) * (255 - Math.max(0, alpha)) / 65025;
  const background = channels(base);
  return channels(hex.slice(-6)).map((channel, i) =>
    Math.round(background[i] + (channel - background[i]) * fraction).toString(16).padStart(2, '0')
  ).join('').toUpperCase();
}

function brush(node) {
  const fill = direct(node, 'fillBrush');
  const solid = direct(fill, 'winBrush');
  const gradient = direct(fill, 'gradation');
  const face = solid?.getAttribute('faceColor')?.trim();
  const alpha = Number(solid?.getAttribute('alpha')) || 0;
  const stop = direct(gradient, 'color')?.getAttribute('value')?.trim();
  const transparency = Number(gradient?.getAttribute('alpha')) || 0;
  return base => composite(face, base, alpha) || composite(stop, base, transparency) || base;
}

function inks(char, background, mark) {
  const shade = composite(char?.shade, background) || background;
  const bg = composite(mark, shade) || shade;
  const explicit = composite(char?.ink, bg);
  if (explicit) return [explicit, bg];
  const [r, g, b] = channels(bg);
  return [0.299 * r + 0.587 * g + 0.114 * b < 128 ? 'FFFFFF' : '000000', bg];
}

/**
 * Index raw text nodes, controls and list prefix anchors by their source paint.
 * Run boundaries can change when emitting tabs, note references and highlights.
 * @param {Element} header
 * @param {Element[]} roots
 * @param {Map<string,Element>} masters
 */
export function sourcePalette(header, roots, masters) {
  const characters = declarations(header, 'charPr', item => ({
    height: Number(item.getAttribute('height')),
    shade: item.getAttribute('shadeColor')?.trim(),
    ink: item.getAttribute('textColor')?.trim(),
  }));
  const paragraphs = declarations(header, 'paraPr', item => direct(item, 'border'));
  const fills = declarations(header, 'borderFill', brush);
  const colors = new WeakMap();
  const shapes = new WeakMap();
  function record(node, char, background, marker) {
    const [fg, bg] = inks(char, background, marker);
    const height = char?.height;
    colors.set(node, { fg, bg, tiny: height > 0 && height <= 100 });
  }
  const surface = (node, base) => fills.get(node?.getAttribute('borderFillIDRef'))?.(base) || base;

  function scan(root, page) {
    let marker;
    function visit(node, base, background, char) {
      switch (node.localName) {
        case 'tc': {
          const table = node.parentNode.parentNode;
          base = surface(node.hasAttribute('borderFillIDRef') ? node : table, base);
          break;
        }
        case 'drawText':
          if (!shapes.has(node.parentNode)) shapes.set(node.parentNode, brush(node.parentNode));
          base = shapes.get(node.parentNode)(base);
          break;
        case 'p': {
          const style = paragraphs.get(node.getAttribute('paraPrIDRef'));
          background = surface(style, base);
          break;
        }
        case 'run':
          char = characters.get(node.getAttribute('charPrIDRef'));
          record(node, char, background, marker);
          break;
        case 'markpenBegin': marker = node.getAttribute('color')?.trim(); return;
        case 'markpenEnd': marker = undefined; return;
        case 'compose': case 'textart': case 'comboBox': case 'hyphen': case 'autoNum':
          record(node, char, background, marker);
          break;
      }
      for (let item = node.firstChild; item; item = item.nextSibling) {
        if (item.nodeType === 1) visit(item, base, background, char);
        else if (node.localName === 't' && (item.nodeType === 3 || item.nodeType === 4)) {
          record(item, char, background, marker);
        }
      }
    }
    visit(root, page, page);
  }
  for (const root of roots) {
    const options = Array.from(root.getElementsByTagNameNS('*', 'pageBorderFill'));
    const page = surface(options.find(option => option.getAttribute('type') === 'BOTH') || options[0], 'FFFFFF');
    scan(root, page);
    for (const ref of root.getElementsByTagNameNS('*', 'masterPage')) {
      const master = masters.get(ref.getAttribute('idRef'));
      if (master) scan(master, page);
    }
  }
  return colors;
}

// Associate the independently read colours with print positions, without storing text.
// They are measured before packing. In particular, a note can split one
// physical paragraph into several blocks in either logical reading.
/** @param {object[]} sections @param {WeakMap<Node,{fg:string,bg:string,tiny:boolean}>} palette
 * @param {number} pictures @param {(what:string,text:boolean)=>void} lose */
export function layoutReference(sections, palette, pictures, lose) {
  const ink = {};
  const small = {};
  const offsets = {};
  const masters = {};
  const tables = {};
  const grids = {};
  let paragraphs = 0;
  let notes = false;

  function paragraph(block, story) {
    const start = offsets[story] || 0;
    let offset = start;
    for (const run of block.runs) {
      if (run.kind === 'footNote' || run.kind === 'endNote') {
        notes = true;
        walk(run.blocks, run.kind);
      }
      if (run.kind !== 'text') continue;
      const length = run.text.replace(/\s/gu, '').length;
      if (!length) continue;
      const { fg = '000000', bg = 'FFFFFF', tiny } = palette.get(run.source) || {};
      if (tiny) {
        (small[story] ??= []).push([offset, offset + length]);
        lose('원본에서 1포인트 이하인 글자', false);
      }
      if (fg === bg) lose('원본에서 글자색과 배경색이 같은 부분', false);
      if (fg !== '000000' || bg !== 'FFFFFF') {
        const ranges = ink[story] ??= [];
        const previous = ranges.at(-1);
        if (previous && previous[1] === offset && previous[2] === fg && previous[3] === bg) {
          previous[1] += length;
        } else {
          ranges.push([offset, offset + length, fg, bg]);
        }
      }
      offset += length;
    }
    if (story === 'body' && start !== offset) paragraphs++;
    offsets[story] = offset;
  }

  function walk(blocks, story) {
    for (const block of blocks) {
      if (block.kind === 'p') {
        paragraph(block, story);
        continue;
      }
      const index = tables[story] ?? 0;
      tables[story] = index + 1;
      if (block.projection) grids[story + '.' + index] = block.projection;
      for (const row of block.rows) for (const cell of row.cells) walk(cell.blocks, story);
    }
  }

  for (const [index, section] of sections.entries()) {
    walk(section.blocks, 'body');
    for (const where of ['header', 'footer']) {
      for (const [variant, blocks] of Object.entries(section[where + 's'])) {
        const story = where + '.' + variant;
        walk(blocks, story);
        if (blocks.some(block => block.masterPage)) {
          masters[index + '.' + story] = blocks.map(block => block.masterPage || null);
        }
      }
    }
  }
  if (!notes && !pictures && !Object.keys(small).length && !Object.keys(ink).length && !Object.keys(masters).length
    && !Object.keys(grids).length) return;
  return JSON.stringify({ ink, small, paragraphs: notes ? paragraphs : undefined, masters, grids, pictures });
}
