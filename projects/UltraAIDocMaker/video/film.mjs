// The picture of the film as a function of time: VIDEO.seek(seconds) draws one frame.
// The pages are the preview pages of documents that render.mjs has just built with the skill.
import { burst, cuts as C, duration, fps, keys, request } from './cues.mjs';

const data = await (await fetch('/data.json')).json();
const $ = id => document.getElementById(id);
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const part = (t, at, len) => clamp((t - at) / len);
const mix = (a, b, p) => a + (b - a) * p;
const out3 = p => 1 - (1 - p) ** 3;
const out5 = p => 1 - (1 - p) ** 5;
const io = p => (p < .5 ? 4 * p ** 3 : 1 - (2 - 2 * p) ** 3 / 2);
const back = p => 1 + 2.4 * (p - 1) ** 3 + 1.4 * (p - 1) ** 2;
const NS = 'http://www.w3.org/2000/svg';
// display, not visibility: a child that is visible would show through a hidden scene.
const show = (id, on) => { $(id).style.display = on ? 'block' : 'none'; };
function random(seed) {
  let s = seed;
  return () => { s = (Math.imul(1664525, s) + 1013904223) >>> 0; return s / 4294967296; };
}

// ---- a page whose letters, lines and cells can be placed one after the other

const probe = document.createElement('canvas').getContext('2d');
function parse(source) {
  const svg = new DOMParser().parseFromString(source, 'image/svg+xml').documentElement;
  for (const e of svg.querySelectorAll('[clip-path]')) e.removeAttribute('clip-path');
  svg.querySelector('defs')?.remove();
  for (const e of svg.querySelectorAll('text')) {
    e.removeAttribute('font-family');
    // The form asks for a font of fixed width. Latin letters keep their own width and sit in the middle.
    const len = Number(e.getAttribute('textLength'));
    if (len && /^[!-~]+$/.test(e.textContent)) {
      probe.font = `${e.getAttribute('font-size')}px Film`;
      const w = probe.measureText(e.textContent).width;
      e.removeAttribute('textLength'); e.removeAttribute('lengthAdjust');
      if (!e.hasAttribute('transform')) e.setAttribute('x', Number(e.getAttribute('x')) + (len - w) / 2);
    }
  }
  return document.importNode(svg, true);
}

class Page {
  constructor(source, seed, label) {
    this.el = document.createElement('div');
    this.el.className = 'page';
    this.el.innerHTML = `<div class="shade"></div>${label ? `<b>${label}</b>` : ''}`;
    this.svg = parse(source);
    this.el.append(this.svg);
    const rand = random(seed);
    const marks = [];
    for (const e of [...this.svg.querySelectorAll('text, line, rect, path')]) {
      const n = k => Number(e.getAttribute(k));
      if (e.tagName === 'rect' && /^#fff(fff)?$/i.test(e.getAttribute('fill') ?? '') && n('width') > 700) { e.remove(); continue; }
      const at = /translate\(([-\d.]+)[ ,]+([-\d.]+)/.exec(e.getAttribute('transform') ?? '');
      if (e.tagName === 'text') {
        if (!e.textContent.trim()) { e.remove(); continue; }
        const size = n('font-size');
        const x = (at ? Number(at[1]) : 0) + n('x'), y = (at ? Number(at[2]) : 0) + n('y');
        const g = document.createElementNS(NS, 'g');
        e.replaceWith(g); g.append(e);
        marks.push({ kind: 'text', e: g, text: e.textContent, ink: e.getAttribute('fill') ?? '#000', glyph: e, x, y,
          cx: x + size / 2, cy: y - size * .35, size });
      } else if (e.tagName === 'line') {
        const flat = Math.abs(n('y1') - n('y2')) < .5;
        const length = Math.hypot(n('x2') - n('x1'), n('y2') - n('y1'));
        e.setAttribute('stroke-dasharray', length);
        marks.push({ kind: 'line', e, flat, x: n('x1'), y: Math.min(n('y1'), n('y2')), end: Math.max(n('y1'), n('y2')), length });
      } else if (e.tagName === 'rect') {
        marks.push({ kind: 'rect', e, x: n('x'), y: n('y'), w: n('width') });
      }
    }
    // Rows from top to bottom. A row gets time by its number of letters.
    const letters = marks.filter(m => m.kind === 'text').sort((a, b) => a.y - b.y || a.x - b.x);
    this.rows = [];
    for (const m of letters) {
      const row = this.rows.at(-1);
      if (row && Math.abs(row.y - m.y) < 7) row.marks.push(m);
      else this.rows.push({ y: m.y, marks: [m] });
    }
    let sum = 0;
    for (const row of this.rows) {
      row.marks.sort((a, b) => a.x - b.x);
      row.text = row.marks.map(m => m.text).join('');
      row.at = sum;
      row.len = 9 + Math.min(row.marks.length, 40);
      sum += row.len;
    }
    for (const row of this.rows) { row.at /= sum; row.len /= sum; }
    for (const row of this.rows) {
      const symbol = /^(\d+\.|[가-하]\.|\d+\)|□)/.exec(row.text)?.[0].length ?? 0;
      row.marks.forEach((m, i) => {
        m.u = row.at + row.len * 1.15 * i / row.marks.length;
        m.symbol = i < symbol;
        m.dx = (rand() - .28) * 420; m.dy = -170 - rand() * 420; m.rot = (rand() - .5) * 150; m.big = 1.2 + rand() * 1.9;
        m.tint = ['#53369e', '#9983fe', '#ff6847', '#53369e'][Math.floor(rand() * 4)];
        m.late = rand() * .018;
      });
    }
    for (const m of marks) if (m.kind !== 'text') { m.u = this.when(m.y + 3); m.v = this.when((m.end ?? m.y) + 3); }
    this.marks = marks;
    this.last = -1;
  }

  /** Share of the time at which the writing reaches this height. */
  when(y) {
    const next = this.rows.find(r => r.y > y);
    return next ? next.at : 1;
  }

  height(u) {
    const i = this.rows.findLastIndex(r => r.at <= u);
    if (i < 0) return this.rows[0].y;
    const next = this.rows[i + 1]?.y ?? this.rows[i].y;
    return mix(this.rows[i].y, next, clamp((u - this.rows[i].at) / this.rows[i].len));
  }

  find(text) { return this.rows.find(r => r.text.includes(text)); }

  /** sec: time since the start. len: time in which all marks set off. life: flight of one letter. */
  draw(sec, len, life = 1.3) {
    if (sec === this.last) return;
    this.last = sec;
    for (const m of this.marks) {
      if (m.kind === 'text') {
        const p = clamp((sec - (m.u + m.late) * len) / life);
        if (p === m.p) continue;
        m.p = p;
        if (p <= 0) { m.e.setAttribute('visibility', 'hidden'); continue; }
        m.e.setAttribute('visibility', 'visible');
        if (p >= 1) { m.e.removeAttribute('transform'); m.e.removeAttribute('opacity'); m.glyph.setAttribute('fill', m.ink); continue; }
        const q = 1 - out3(p), r = (1 - p) ** 2;
        const s = m.symbol ? 1 + 2.6 * (1 - back(p)) : 1 + m.big * q;
        m.e.setAttribute('transform', `translate(${(m.dx * r).toFixed(2)} ${(m.dy * q).toFixed(2)}) rotate(${(m.rot * q).toFixed(2)} ${m.cx} ${m.cy}) translate(${m.cx} ${m.cy}) scale(${s.toFixed(3)}) translate(${-m.cx} ${-m.cy})`);
        m.e.setAttribute('opacity', clamp(p * 7).toFixed(3));
        m.glyph.setAttribute('fill', p < .84 ? m.tint : m.ink);
      } else {
        const p = m.kind === 'line' && !m.flat
          ? clamp((sec - m.u * len) / Math.max(.3, (m.v - m.u) * len + .25)) : io(clamp((sec - m.u * len) / .5));
        if (p === m.p) continue;
        m.p = p;
        m.e.setAttribute('visibility', p > 0 ? 'visible' : 'hidden');
        if (m.kind === 'line') m.e.setAttribute('stroke-dashoffset', m.length * (1 - p));
        else m.e.setAttribute('width', m.w * p);
      }
    }
  }
}

// ---- stage

await document.fonts.load('700 40px Film', '가A');
await document.fonts.ready;
const STEP = 940;
const world = $('world');
const labels = ['시행문', '보고서', '공고문', '회의록', '별지 서식', '계획서'];
const pages = data.pages.map((svg, i) => new Page(svg, 77 + i * 991, labels[i]));
pages.forEach((p, i) => { p.el.style.transform = `translate(${i * STEP}px, 0) scale(.5)`; world.append(p.el); });
const main = pages[0];

const scan = document.createElement('div');
scan.style.cssText = 'position:absolute;left:0;width:1588px;height:260px;background:linear-gradient(#9983fe00,#9983fe30 82%,#53369e88 98%,#53369e00)';
main.el.insertBefore(scan, main.svg);

/** Camera: middle of the picture in page units, size, turn. */
function camera({ x, y, z, rx = 0, ry = 0, rz = 0 }) {
  world.style.transform = `rotateX(${rx}deg) rotateY(${ry}deg) rotateZ(${rz}deg) scale(${z}) translate(${-x}px, ${-y}px)`;
}
const shots = [
  // time, x, y, zoom, rx, ry, rz
  [C.page, 397, 900, .55, 38, 0, -7],
  [C.pour + .1, 397, 150, 1.5, 20, -9, -3],
  [5.6, 345, 262, 1.95, 14, -8, -2],
  [C.table, 400, 480, 1.8, 10, 7, 2],
  [9.4, 400, 640, 1.7, 8, 5, 1.4],
  [C.done - .3, 397, 462, 1.2, 0, 0, 0],
  [C.burst, 397, 462, 1.2, 0, 0, 0],
  [15.4, 1150, 520, .82, 5, -13, 1.2],
  [17.2, 2350, 500, .8, 5, -13, 1],
  [19.2, 4000, 500, .74, 4, -9, .6],
  [C.wall + .1, 2747, 330, .342, 0, 0, 0],
  [C.style, 2747, 330, .342, 0, 0, 0],
];
function follow(t) {
  let i = shots.findLastIndex(s => s[0] <= t);
  i = clamp(i, 0, shots.length - 2);
  const a = shots[i], b = shots[i + 1];
  // Cubic path through the shots, so that the camera does not stop at each of them.
  const slope = (k, j) => {
    const p = shots[Math.max(0, k - 1)], q = shots[Math.min(shots.length - 1, k + 1)];
    const m = (q[j] - p[j]) / (q[0] - p[0]);
    const before = shots[k][j] - p[j], after = q[j] - shots[k][j];
    return before * after <= 0 ? 0 : m;
  };
  const h = b[0] - a[0], p = clamp((t - a[0]) / h);
  const [x, y, z, rx, ry, rz] = [1, 2, 3, 4, 5, 6].map(j =>
    (2 * p ** 3 - 3 * p ** 2 + 1) * a[j] + (p ** 3 - 2 * p ** 2 + p) * h * slope(i, j)
    + (3 * p ** 2 - 2 * p ** 3) * b[j] + (p ** 3 - p ** 2) * h * slope(i + 1, j));
  return { x, y, z, rx, ry, rz };
}

const POUR = C.done - C.pour - 1.45;
for (const id of ['asklogo', 'endlogo']) $(id).innerHTML = data.logo;

// ornament: the sentence in pieces, those of the findings leave
const pieces = data.sentence.map(([text, out]) => {
  const span = document.createElement('span');
  for (const c of text) {
    const s = document.createElement('span');
    s.className = 'c'; s.textContent = c === ' ' ? '\u00a0' : c;
    span.append(s);
  }
  $('line').append(span);
  const w = span.getBoundingClientRect().width;
  let bar;
  if (out) { bar = document.createElement('i'); span.append(bar); }
  else if (/\d{4}\./.test(text)) { bar = document.createElement('u'); span.append(bar); }
  const rand = random(text.length * 7919);
  return { span, out, bar, w, chars: [...span.querySelectorAll('.c')].map(e => ({ e, dx: (rand() - .5) * 320, rot: (rand() - .5) * 260, late: rand() * .22 })) };
});

const rows = data.checks.map((c, i) => {
  const e = document.createElement('div');
  e.className = 'row'; e.style.top = `${270 + i * 232}px`;
  e.innerHTML = '<p class="bad"></p><p class="arrow">→</p><p class="good"></p><small></small>';
  const [bad, arrow, good, small] = e.children;
  bad.textContent = c.bad; good.textContent = c.good; small.textContent = `${c.note ?? ''}출처: ${c.source}`;
  $('rows').append(e);
  return { e, bad, arrow, good, small };
});

// places for people: found by the printed words of the page
const seal = main.find('가온시장'), sent = main.find('시행접수') ?? main.rows.find(r => r.text.startsWith('시행'));
const coop = main.find('협조자');
if (!seal || !sent || !coop) throw new Error('The page has no place for seal, number or approval.');
const receipt = sent.marks.find(m => m.text === '접');
const holes = [
  { name: '결재', at: C.blank1, x: coop.marks[0].x + 62, y: coop.y - 34, w: 330, h: 50 },
  { name: '관인', at: C.blank2, x: seal.marks.at(-1).x + 46, y: seal.y - 52, w: 78, h: 78 },
  { name: '시행번호', at: C.blank3, x: sent.marks[1].x + 24, y: sent.y - 21, w: Math.min(230, receipt.x - sent.marks[1].x - 40), h: 29 },
].map(h => {
  const e = document.createElement('div');
  e.className = 'hole'; e.textContent = h.name;
  e.style.cssText += `left:${h.x * 2}px;top:${h.y * 2}px;width:${h.w * 2}px;height:${h.h * 2}px;font-size:${Math.min(44, h.h * 1.25)}px`;
  main.el.append(e);
  const li = document.createElement('li'); li.textContent = h.name; $('slots').append(li);
  return { ...h, e, li };
});

const files = ['HWPX', 'DOCX'].map(name => {
  const e = document.createElement('div');
  e.className = 'file'; e.append(parse(data.pages[0]));
  const b = document.createElement('b'); b.textContent = name; e.append(b);
  $('files').append(e);
  return e;
});

const names = data.names.map(([name, what], i) => {
  const e = document.createElement('div');
  e.style.top = `${300 + i * 210}px`;
  e.innerHTML = '<b></b><span></span>'; e.children[0].textContent = name; e.children[1].textContent = what;
  $('list').append(e);
  return e;
});

function rise(e, p, dy = 60) {
  e.style.opacity = clamp(p * 1.6);
  e.style.transform = `translateY(${dy * (1 - out5(p))}px)`;
}

function seek(t) {
  // request
  show('ask', t < C.page + .5);
  if (t < C.page + .5) {
    const n = keys.filter(k => k <= t).length;
    $('typed').textContent = [...request].slice(0, n).join('');
    $('caret').style.opacity = t < C.enter && (n > 0 && n < request.length || t % 1 < .55) ? 1 : 0;
    const press = Math.sin(Math.PI * part(t, C.enter - .1, .3));
    $('send').style.transform = `scale(${1 - .14 * press})`;
    const go = part(t, C.enter + .15, .75) ** 3;
    $('ask').style.transform = `translateY(${-900 * go}px) scale(${mix(1.02 - .02 * out3(part(t, 0, 1)), .8, go)})`;
  }

  // desk with the pages
  const swept = C.style + .55; // the next scene has covered the desk
  const onPages = t < swept || (t >= C.blank && t < C.files);
  show('desk', onPages);
  show('blank', t >= C.blank && t < C.files);
  show('staged', t >= C.page && t < swept);
  world.style.visibility = t >= C.page - .2 ? '' : 'hidden';
  if (onPages) {
    const film = t < swept;
    main.draw(film ? t - C.pour : 99, POUR);
    main.el.querySelector('b').style.opacity = film ? part(t, C.burst, .6) : 0;
    pages.slice(1).forEach((p, i) => {
      p.el.style.visibility = film && t > C.burst - .1 ? 'visible' : 'hidden';
      p.el.style.opacity = out3(part(t, C.burst - .1, .5));
      if (film) p.draw(t - burst[i].at, burst[i].len, .95);
    });
    $('kinds').style.visibility = film && t > C.wall - .6 ? 'visible' : 'hidden';
    if (film) rise($('kinds'), part(t, C.wall - .3, .6));
    const u = part(t, C.pour, POUR);
    scan.style.opacity = film ? clamp(u * 12) * clamp((1 - u) * 9) : 0;
    scan.style.top = `${main.height(u) * 2 - 240}px`;
    if (film) {
      const enter = out5(part(t, C.page - .15, .9));
      const c = follow(t);
      const hit = Math.max(0, 1 - (t - C.done) / .4) * (t >= C.done) * .012;
      camera({ ...c, y: c.y - (1 - enter) * 1500, z: c.z * (1 + hit) });
    } else {
      const p = t - C.blank;
      camera({ x: 12, y: 645, z: mix(1.06, 1.17, out5(clamp(p / .9))) });
      rise($('blank').querySelector('.cap'), part(t, C.blank, .6));
    }
    for (const h of holes) {
      const p = part(t, h.at, .45);
      h.e.style.visibility = !film && p > 0 ? 'visible' : 'hidden';
      h.e.style.transform = `scale(${mix(1.7, 1, back(p))})`;
      h.e.style.opacity = clamp(p * 3);
      if (!film) rise(h.li, p, 30);
    }
  }

  // ornament
  show('style', t >= C.style && t < C.checks);
  if (t >= C.style && t < C.checks) {
    const wipe = out5(part(t, C.style, .55));
    $('style').style.clipPath = `inset(0 0 0 ${100 - wipe * 100}%)`;
    const shut = io(part(t, C.strike + .75, .7));
    let x = 0;
    const kept = pieces.reduce((s, p) => s + p.w * (p.out ? 1 - shut : 1), 0);
    for (const p of pieces) {
      p.span.style.left = `${x - kept / 2}px`;
      x += p.w * (p.out ? 1 - shut : 1);
      const i = p.out ? pieces.filter(q => q.out).indexOf(p) : 0;
      if (p.out) {
        const cut = io(part(t, C.strike + i * .22, .35));
        p.bar.style.width = `${cut * (p.w - 8)}px`;
        p.span.style.color = cut > .5 ? '#ff9b84' : '#fff';
        p.bar.style.opacity = 1 - part(t, C.strike + .7, .2);
        for (const c of p.chars) {
          const f = part(t, C.strike + .62 + c.late, .8);
          c.e.style.transform = `translate(${c.dx * f}px, ${620 * f * f - 70 * f}px) rotate(${c.rot * f}deg)`;
          c.e.style.opacity = 1 - clamp((f - .45) / .4);
        }
      } else if (p.bar) p.bar.style.transform = `scaleX(${io(part(t, C.plain + .1, .4))})`;
    }
    const grow = 1 + .3 * io(part(t, C.plain - .25, .6));
    $('line').style.transform = `scale(${Math.min(grow, 1700 / kept)}) translateY(-50%)`;
    rise($('style').querySelector('.cap'), part(t, C.style + .15, .6));
    rise($('style').querySelector('.foot'), part(t, C.plain + .1, .6), 30);
  }

  // checks
  show('checks', t >= C.checks && t < C.blank);
  if (t >= C.checks && t < C.blank) {
    $('checks').style.clipPath = `inset(${100 - 100 * out5(part(t, C.checks, .55))}% 0 0 0)`;
    rise($('checks').querySelector('.cap'), part(t, C.checks + .1, .6));
    rows.forEach((r, i) => {
      const at = C.checks + .25 + i * .12;
      const p = out5(part(t, at, .7));
      r.e.style.transform = `translateX(${(1 - p) * 700}px)`; r.e.style.opacity = clamp(p * 2);
      const fix = part(t, C[`check${i + 1}`], .5);
      r.bad.style.setProperty('--cut', io(clamp(fix * 2)));
      r.arrow.style.opacity = clamp(fix * 3 - .6);
      r.good.style.transform = `translateX(${-70 * (1 - out5(fix))}px)`; r.good.style.opacity = clamp(fix * 2 - .3);
      r.small.style.opacity = part(t, C[`check${i + 1}`] + .15, .35);
      r.e.style.borderLeftColor = fix > .3 ? '#53369e' : '#943614';
    });
  }

  // two files
  show('files', t >= C.files && t < C.names);
  if (t >= C.files && t < C.names) {
    rise($('files').querySelector('.cap'), part(t, C.files + .1, .6));
    const open = out5(part(t, C.split - .55, .8));
    files.forEach((f, i) => {
      const side = i ? 1 : -1;
      const fall = part(t, C.files, 1.05);
      const drop = fall < .62 ? (fall / .62) ** 2 : 1 - .07 * Math.sin(Math.PI * (fall - .62) / .38);
      f.style.transform = `translate(-50%, -50%) translate(${side * 330 * open}px, ${mix(-1050, 20, drop)}px) rotate(${side * 4 * open + (1 - drop) * 9}deg)`;
      const b = part(t, C.split + i * .14, .4);
      f.querySelector('b').style.transform = `scale(${b > 0 ? mix(.3, 1, back(b)) : 0})`;
    });
  }

  // names
  show('names', t >= C.names && t < C.end);
  if (t >= C.names && t < C.end) {
    $('names').style.clipPath = `inset(0 ${100 - 100 * out5(part(t, C.names, .55))}% 0 0)`;
    rise($('names').querySelector('.cap'), part(t, C.names, .6));
    names.forEach((e, i) => {
      const p = out5(part(t, C[`name${i + 1}`] - .1, .7));
      e.style.opacity = clamp(p * 2);
      e.children[0].style.transform = `translateX(${(1 - p) * -260}px)`;
      e.children[1].style.transform = `translateX(${(1 - p) * 260}px)`;
    });
  }

  // end
  show('end', t >= C.end);
  if (t >= C.end) {
    $('end').style.clipPath = `circle(${140 * out3(part(t, C.end, .7))}% at 24% 38%)`;
    const p = part(t, C.end + .05, .75);
    $('endlogo').firstElementChild.style.transform = `rotate(${mix(-28, 0, back(p)) + 1.6 * Math.sin((t - C.end) * 2.2)}deg) scale(${mix(.3, 1, back(p))})`;
    [...$('end').querySelectorAll('h1 span')].forEach((e, i) => rise(e, part(t, C.end + .2 + i * .12, .7), 90));
    rise($('end').querySelector('.tag'), part(t, C.end + .5, .6), 40);
    rise($('end').querySelector('.url'), part(t, C.end + .75, .6), 40);
    rise($('end').querySelector('.note'), part(t, C.end + 1, .6), 30);
  }
}
window.VIDEO = { seek, duration, fps };
if (!location.search.includes('capture')) {
  const start = performance.now();
  (function run() { seek(((performance.now() - start) / 1000) % duration); requestAnimationFrame(run); })();
}
