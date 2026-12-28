// Functions that run inside the page. Each must be self-contained.

/** Geometry of the active slide in stage units, read from the rendered DOM. */
export function probeSlide(sel) {
  const page = document.querySelector(sel.active);
  const svg = page?.querySelector('svg');
  if (!svg) return null;
  const inv = svg.getScreenCTM().inverse();
  const stage = r => {
    const a = new DOMPoint(r.left, r.top).matrixTransform(inv), b = new DOMPoint(r.right, r.bottom).matrixTransform(inv);
    return { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y };
  };
  const seen = node => {
    let opacity = 1;
    for (let n = node; n && n !== document; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (s.display === 'none') return 0;
      if (n === node && s.visibility !== 'visible') return 0;
      opacity *= Number(s.opacity);
    }
    return opacity;
  };
  const rgb = c => { const m = /rgba?\(([^)]+)\)/.exec(c); return m ? m[1].split(/[ ,/]+/).map(Number) : null; };
  const nodes = [...svg.querySelectorAll(sel.el)];
  const shapesOf = g => [...g.querySelectorAll('rect,ellipse,circle,path,line,polygon,polyline')];
  const elements = nodes.map((g, order) => {
    const opacity = seen(g);
    const texts = [...g.querySelectorAll('text')].map(t => {
      const runs = [...(t.querySelector('tspan') ? t.querySelectorAll('tspan') : [t])].map(r => {
        const range = document.createRange();
        range.selectNodeContents(r);
        const s = getComputedStyle(r);
        const scale = r.getScreenCTM ? t.getScreenCTM().a / svg.getScreenCTM().a : 1;
        const fill = rgb(s.fill);
        return { text: r.textContent, fill, alpha: seen(r) * Number(s.fillOpacity) * (fill?.[3] ?? 1), size: parseFloat(s.fontSize) * scale,
          spacing: Math.abs(parseFloat(s.letterSpacing) || 0) * scale, rects: [...range.getClientRects()].filter(b => b.width > 0.01).map(stage) };
      });
      return { text: t.textContent, runs };
    });
    const shapes = shapesOf(g).map(s => {
      const c = getComputedStyle(s);
      const icon = /scale\(/.test(s.getAttribute('transform') || '');
      return { tag: s.tagName, icon, box: stage(s.getBoundingClientRect()), fill: c.fill !== 'none', stroke: c.stroke !== 'none' && parseFloat(c.strokeWidth) > 0,
        paint: rgb(c.stroke !== 'none' ? c.stroke : c.fill), alpha: seen(s) * Number(c.stroke !== 'none' ? c.strokeOpacity : c.fillOpacity) };
    });
    return { id: g.dataset.id, group: g.dataset.group, step: Number(g.dataset.step), order, opacity, visible: opacity > 0.02, texts, shapes };
  });
  // Text covered by something painted later: ask the shape itself, not its bounding box.
  const covered = [];
  for (const el of elements) {
    if (!el.visible) continue;
    const points = el.texts.flatMap(t => t.runs.flatMap(r => r.rects.flatMap(b => [0.05, 0.25, 0.5, 0.75, 0.95].flatMap(fx => [0.35, 0.55, 0.72].map(fy => [b.x + b.w * fx, b.y + b.h * fy])))));
    if (!points.length) continue;
    for (const later of elements.slice(el.order + 1)) {
      if (!later.visible || later.opacity < 0.2) continue;
      for (const shape of shapesOf(nodes[later.order])) {
        const c = getComputedStyle(shape), m = svg.getCTM().inverse().multiply(shape.getCTM()).inverse();
        const hits = points.filter(([x, y]) => {
          const p = new DOMPoint(x, y).matrixTransform(m);
          return (c.fill !== 'none' && shape.isPointInFill(p)) || (c.stroke !== 'none' && shape.isPointInStroke(p));
        }).length;
        if (hits) { covered.push({ id: el.id, by: later.id, share: hits / points.length }); break; }
      }
    }
  }
  const pages = [...document.querySelectorAll(sel.page)];
  return { slide: pages.indexOf(page) + 1, elements, covered, svgBox: (({ x, y, width, height }) => ({ x, y, width, height }))(svg.getBoundingClientRect()) };
}

/** Position from the DOM: active page plus the highest visible step, and the hash beside it. */
export function readPosition(sel) {
  const pages = [...document.querySelectorAll(sel.page)];
  const active = pages.filter(p => p.matches(sel.active));
  const m = /^#(\d+)(?:\.(\d+))?$/.exec(location.hash);
  let step = 0;
  for (const el of active[0]?.querySelectorAll(sel.el) ?? []) {
    const s = getComputedStyle(el);
    if (s.display !== 'none' && s.visibility === 'visible' && Number(s.opacity) > 0.02) step = Math.max(step, Number(el.dataset.step));
  }
  return { slide: pages.indexOf(active[0]) + 1, actives: active.length, domStep: step, hashSlide: m ? +m[1] : null, hashStep: m ? +(m[2] || 0) : null };
}

/** HTML text (player interface, not SVG) that is cut off by its own box. */
export function htmlClipping(root) {
  const out = [];
  for (const el of document.querySelectorAll(root + ', ' + root + ' *')) {
    if (el instanceof SVGElement || el.closest('svg') || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    if (![...el.childNodes].some(n => n.nodeType === 3 && n.data.trim())) continue;
    const s = getComputedStyle(el);
    if (s.display === 'inline' || el.clientWidth <= 2) continue;   // 1 px boxes are screen-reader text
    const scrolls = v => v === 'auto' || v === 'scroll';
    const dx = el.scrollWidth - el.clientWidth, dy = el.scrollHeight - el.clientHeight;
    // With overflow visible nothing is cut: a tight line height alone is no defect, a line outside the box is.
    const spare = s.overflowY === 'visible' ? parseFloat(s.fontSize) / 2 : 1;
    if ((dx > 1 && !scrolls(s.overflowX)) || (dy > spare && !scrolls(s.overflowY))) {
      out.push({ text: el.textContent.trim().slice(0, 40), dx, dy, ellipsis: s.textOverflow === 'ellipsis' || s.webkitLineClamp !== 'none' });
    }
  }
  return out;
}

/** Lines as the browser wrapped them, with whether the break fell on whitespace. */
export function wrappedLines(selector) {
  const el = document.querySelector(selector);
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const lines = [];
  let top = null, line = '';
  for (let node; (node = walker.nextNode());) for (let i = 0; i < node.data.length; i++) {
    const range = document.createRange();
    range.setStart(node, i); range.setEnd(node, i + 1);
    const r = [...range.getClientRects()].find(b => b.width > 0);
    if (r && !/\s/.test(node.data[i])) {
      if (top !== null && Math.abs(r.top - top) > r.height * 0.5) { lines.push(line); line = ''; }
      top = r.top;
    }
    line += node.data[i];
  }
  if (line) lines.push(line);
  return lines.map((text, i) => ({ text, spaceBefore: i === 0 || /\s$/.test(lines[i - 1]) || /^\s/.test(text) }));
}
