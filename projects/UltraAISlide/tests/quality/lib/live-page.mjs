/** Runs in the page before any script of the product. Records what a viewer could see and when. */
export function instrument(sel) {
  const qa = window.__qa = { t0: null, topic: '', events: [], firstVisible: null, firstModel: null, done: {}, firstElement: {}, finish: null, timerAtFinish: '', labels: [], labelPairs: 0, labelSeen: 0, farthest: null, content: [], card: null };
  const model = {}, scenes = {};
  const names = ['hello', 'run.start', 'deck.meta', 'outline.partial', 'outline.line', 'outline.done', 'slide.start', 'slide.patch', 'slide.retry', 'slide.done', 'run.done', 'run.error', 'run.cancelled', 'edit.start', 'edit.done'];
  const Native = window.EventSource;
  window.EventSource = class extends Native {
    constructor(...a) {
      super(...a);
      for (const type of names) this.addEventListener(type, e => {
        const d = JSON.parse(e.data), at = performance.now();
        const row = { type, at, t: d.t, n: d.n };
        if (type === 'outline.partial' || type === 'outline.line') model[d.n] = d.title;
        if (type === 'slide.retry') { row.reason = d.reason; delete scenes[d.n]; delete qa.done[d.n]; }
        if (type === 'slide.done') { row.fallback = d.fallback; scenes[d.n] = { els: d.scene.elements.length, chars: d.scene.elements.flatMap(x => x.lines ?? []).flatMap(l => l.runs).reduce((s, r) => s + r.text.length, 0) }; }
        if (type === 'run.start') row.count = d.count;
        if (type === 'run.done') Object.assign(row, { count: d.count, fallbacks: d.fallbacks, urls: d.urls, elapsedMs: d.elapsedMs });
        if (type === 'edit.done') row.slides = d.slides.map(({ n, why, title }) => ({ n, why, title }));
        if (type === 'run.error') Object.assign(row, { code: d.code, message: d.message });
        if (type === 'hello') Object.assign(row, { engine: d.engine, notice: d.notice });
        qa.events.push(row);
      });
    }
  };
  document.addEventListener('submit', () => { if (qa.t0 === null) { qa.t0 = performance.now(); qa.topic = document.querySelector(sel.topic).value; } }, true);
  const shown = n => n.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true });
  const hit = (a, b) => Math.min(Math.min(a.right, b.right) - Math.max(a.left, b.left), Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  function textBoxes() {
    const boxes = [], root = document.querySelector(sel.workspace), pointers = document.querySelector(sel.pointers);
    if (!root) return boxes;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node; (node = walker.nextNode());) {
      const parent = node.parentElement;
      if (!node.data.trim() || pointers.contains(node) || !shown(parent) || parent.getBoundingClientRect().width <= 2) continue;
      const card = parent.closest(sel.card)?.getBoundingClientRect(), range = document.createRange();
      range.selectNodeContents(node);
      for (const r of range.getClientRects()) {
        // Trim the empty part of the line box and whatever the card cuts off.
        const b = { left: r.left, right: r.right, top: r.top + r.height * 0.13, bottom: r.bottom - r.height * 0.13 };
        if (card) { b.left = Math.max(b.left, card.left); b.right = Math.min(b.right, card.right); b.top = Math.max(b.top, card.top); b.bottom = Math.min(b.bottom, card.bottom); }
        if (b.right - b.left > 2 && b.bottom - b.top > 2) boxes.push({ ...b, text: node.data.trim() });
      }
    }
    return boxes;
  }
  let tick = 0, signature = '';
  function sample() {
    requestAnimationFrame(sample);
    if (qa.t0 === null || qa.finish !== null) return;
    const now = performance.now(), t = now - qa.t0, cards = [...document.querySelectorAll(sel.card)];
    let sig = '';
    cards.forEach((card, i) => {
      const n = i + 1, picture = card.querySelector(sel.picture);
      const els = picture ? picture.querySelectorAll(sel.el).length : 0;
      const inSlide = [...picture?.querySelectorAll('text') ?? []].map(x => x.textContent).join('');
      let draft = '';
      const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
      for (let x; (x = walker.nextNode());) if (!picture?.contains(x) && /\p{L}/u.test(x.data) && shown(x.parentElement) && x.parentElement.getBoundingClientRect().width > 3) draft += x.data;
      sig += els + ':' + inSlide.length + ':' + draft.length + ',';
      if ((inSlide || draft) && qa.firstVisible === null) qa.firstVisible = { t, text: (draft || inSlide).slice(0, 60) };
      if (qa.firstModel === null && ((draft.length > 0 && model[n]?.startsWith(draft.trim())) || inSlide)) qa.firstModel = { t, n, text: (draft || inSlide).slice(0, 60) };
      if (els && !qa.firstElement[n]) qa.firstElement[n] = t;
      if (scenes[n] && !qa.done[n] && els >= scenes[n].els && inSlide.length >= scenes[n].chars) qa.done[n] = t;
    });
    if (sig !== signature) { signature = sig; qa.content.push(t); }
    if (cards[0] && !qa.card) { const b = cards[0].getBoundingClientRect(); if (b.width) qa.card = { width: b.width, height: b.height }; }
    if (tick++ % 4 === 0) {
      const labels = [...document.querySelectorAll(sel.pointers + ' *')].filter(x => [...x.childNodes].some(c => c.nodeType === 3 && c.data.trim()) && shown(x)).map(x => ({ text: x.textContent.trim(), r: x.getBoundingClientRect() }));
      qa.labelSeen += labels.length;
      // A label belongs to the cursor right before it. Far away from it, nobody can tell whose it is.
      for (const x of document.querySelectorAll(sel.pointers + ' *')) {
        const p = x.previousElementSibling;
        if (!x.textContent.trim() || !p || p.textContent.trim() || !shown(x)) continue;
        const a = x.getBoundingClientRect(), b = p.getBoundingClientRect(), px = Math.round(-Math.min(0, hit(a, b)));
        if (px > (qa.farthest?.px ?? 0)) qa.farthest = { px, label: x.textContent.trim(), t: Math.round(t) };
      }
      if (labels.length) {
        const boxes = textBoxes();
        for (const l of labels) for (const b of boxes) { const px = hit(l.r, b); if (px > 1) qa.labels.push({ t: Math.round(t), label: l.text, over: b.text.slice(0, 40), px: Math.round(px * 10) / 10 }); }
        for (let i = 0; i < labels.length; i++) for (let j = i + 1; j < labels.length; j++) if (hit(labels[i].r, labels[j].r) > 1) qa.labelPairs++;
      }
    }
    const end = qa.events.findLast(e => e.type === 'run.done');
    const actions = document.querySelector(sel.actions);
    if (end && actions && shown(actions) && Object.keys(qa.done).length >= end.count) { qa.finish = t; qa.timerAtFinish = ''; setTimeout(() => { qa.timerAtFinish = document.querySelector(sel.timer).textContent.trim(); }, 250); }
  }
  requestAnimationFrame(sample);
}
