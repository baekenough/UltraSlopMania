const topic = '빈 점포를 동네 사진 전시실로 바꾸는 제안';
const titles = [
  '빈 가게에 사진을 겁니다', '동네의 어제와 오늘을 만납니다', '어떤 풍경을 기억하십니까?',
  '사진 한 장이 전시가 됩니다', '창문을 전시장으로 씁니다', '낮에는 안에서 밤에는 밖에서',
  '사진마다 사연을 붙입니다', '한 달 동안 함께 준비합니다', '전시 전에 동의를 받습니다', '첫 사진을 찾습니다',
];
const captions = [
  ['빈 점포', '마을 사진전'], ['옛 골목', '지금의 골목'], ['단골 가게', '버스 정류장'],
  ['사진 모집', '장소 확인', '전시'], ['창가', '벽면'], ['실내 관람', '창밖 관람'],
  ['촬영 장소', '찍은 날', '기억 한 줄'], ['첫 주 모집', '둘째 주 선정', '마지막 주 설치'],
  ['사진 소유자', '사진 속 인물', '건물주'], ['오래된 사진첩', '오늘의 골목'],
];
const kinds = ['cover', 'statement', 'dialog', 'flow', 'statement', 'compare', 'steps', 'timeline', 'checklist', 'closing'];
const labels = ['표지', '한마디', '대화', '그림', '한마디', '비교', '순서', '시간표', '확인표', '마무리'];
const colors = ['#D73C2E','#2774D4','#1A8658','#A6660F','#8A4FD8','#108186','#CF3883','#5A811A','#5A5FDC','#B3562F'];
const palettes = [
  ['dark', '#103932', '#F2F7EE', '#86F5C4'], ['accent', '#146A52', '#FFFFFF', '#FFF3AE'],
  ['light', '#F8F5EA', '#11342E', '#176F51'], ['tint', '#CBF3DA', '#13302D', '#1F654B'],
];
const runId = 'exhibition';
const urls = { html: '/api/runs/exhibition/deck.html', pptx: '/api/runs/exhibition/deck.pptx', spec: '/api/runs/exhibition/spec.ndjson' };

function text(id, value, x, y, w, size, fill) {
  return {
    id, group: id.split('.')[0], container: null, step: 0, x, y, w, h: size * 1.25, anim: 'rise',
    type: 'text', opacity: 1, align: 'left', size, lineHeight: size * 1.25, tracking: -.02,
    lines: [{ y: y + size, w: value.length * size * .86, runs: [{ text: value, fill, weight: 800 }] }],
  };
}

function rect(id, x, y, w, h, fill, radius = 12) {
  return {
    id, group: id.split('.')[0], container: null, step: 0, x, y, w, h, opacity: 1, anim: 'grow',
    type: 'rect', rx: x, ry: y, rw: w, rh: h, radius, fill, stroke: null, strokeWidth: 0,
  };
}

/** @param {number} n @param {boolean} [correction] */
export function sampleScene(n, correction = false) {
  const i = (n - 1) % 10;
  const [tone, bg, ink, accent] = palettes[i % 4];
  const title = !correction ? titles[i] : n === 1 ? '빈 점포에 동네 사진을 겁니다' : '정류장에서 만난 풍경입니다';
  const elements = [
    text('header.page', String(n).padStart(2, '0') + '    마을 사진전', 72, 52, 640, 30, accent),
    text('head.title', title, 72, 134, 1136, 72, ink),
    rect('art.rule', 72, 262, 1136, 4, accent, 0),
  ];
  const items = captions[i];
  const width = 1152 / items.length;
  items.forEach((value, j) => {
    const x = 72 + j * width;
    const y = 312 + (i % 3 === 1 ? (items.length - 1 - j) * 52 : 0);
    const fill = j === items.length - 1 ? accent : ink;
    const group = 'item-' + (j + 1);
    elements.push(rect(group + '.tile', x, y, width - 18, 648 - y, fill, 18));
    elements.push(rect(group + '.mark', x + 34, y + 34, 68 + 32 * j, 14, bg, 7));
    elements.push(text(group + '.label', value, x + 30, 526, width - 70, 44, bg));
  });
  return { v: 1, n, kind: kinds[i], tone, bg, title, notes: '', steps: 0, issues: [], elements };
}

function patch(scene, from, to) {
  const { kind, tone, bg, elements } = scene;
  return {
    kind, tone, bg, remove: [],
    upsert: elements.slice(from, to).map((el, offset) => ({ index: from + offset, el })),
  };
}

/** @param {string} mode @param {number} [count] */
export function fixture(mode, count = 10) {
  const host = mode === 'host';
  const restored = mode === 'restored';
  const retry = mode === 'retry';
  const hello = {
    type: 'hello', starting: false, engine: host ? 'host' : 'mock', version: '0.1.0',
    notice: host ? { code: 'host', message: '채팅창의 에이전트와 연결했습니다.' } : null,
    limits: { min: 3, max: 20, default: 10 }, run: null,
  };
  const list = [];
  const push = (t, type, data = {}) => list.push({ runId, t, type, ...data });
  push(0, 'run.start', { topic, count, restored });
  push(1140, 'deck.meta', { title: topic, theme: 'forest', footer: '마을 사진전' });
  let end = 0;
  for (let n = 1; n <= count; n++) {
    const scene = sampleScene(n);
    const { title, kind, tone } = scene;
    const i = (n - 1) % 10;
    const t = 1400 + 285 * (n - 1);
    push(t - 135, 'outline.partial', { n, title: title.slice(0, 5) });
    push(t, 'outline.line', { n, kind, label: labels[i], color: colors[i], title, tone });
    push(t + 55, 'slide.start', { n, attempt: 1 });
    const first = t + 480 + (n * 147) % 460;
    push(first, 'slide.patch', { n, patch: patch(scene, 0, 3) });
    if (retry && n === 2) {
      push(first + 450, 'slide.retry', { n, reason: 'empty' });
      push(first + 680, 'slide.start', { n, attempt: 2 });
    } else {
      push(first + 740, 'slide.patch', { n, patch: patch(scene, 3, 6) });
      push(first + 1490, 'slide.patch', { n, patch: patch(scene, 6) });
    }
    const done = 4480 + n * 448;
    push(done, 'slide.done', { n, fallback: retry && n === 2, scene });
    end = Math.max(end, done);
  }
  push(1510 + 285 * (count - 1), 'outline.done', { count });
  push(end + 48, 'run.done', { count, urls, fallbacks: retry ? [2] : [], elapsedMs: end + 48 });
  if (mode === 'edit') {
    push(end + 49, 'edit.start');
    const slides = [1, 3].map(n => {
      const scene = sampleScene(n, true);
      return { n, why: 'unclear', title: scene.title, scene };
    });
    push(end + 2049, 'edit.done', { slides });
  }
  if (host) {
    const scene = sampleScene(3, true);
    push(end + 1400, 'slide.start', { n: 3, attempt: 2 });
    push(end + 1640, 'slide.patch', { n: 3, patch: patch(scene, 0) });
    push(end + 2680, 'slide.done', { n: 3, fallback: false, scene });
    push(end + 2800, 'run.done', { count, urls, fallbacks: [], elapsedMs: end + 2800 });
  }
  list.sort((a, b) => a.t - b.t);
  const records = list.map((event, i) => {
    const t = mode === 'burst' ? Math.round(event.t / (end + 48) * 300) : mode === 'slow' ? i * 2000 : event.t;
    if (event.type === 'run.done') event.elapsedMs = t;
    return { at: restored ? 0 : t, event: { ...event, t, seq: i + 1 } };
  });
  if (restored) hello.run = { id: runId, status: 'done', elapsedMs: end + 48, seq: records.at(-1).event.seq };
  if (mode === 'reconnect') {
    const index = records.findIndex(r => r.at > 3200);
    for (const r of records.slice(index)) r.at = Math.max(6200, r.at);
    records.splice(index, 0, { at: 3200, event: { type: 'reconnecting' } },
      { at: 6200, event: { ...hello, run: { id: runId, status: 'running', elapsedMs: 6200,
        seq: records.filter(r => r.event.t <= 6200).at(-1).event.seq } } });
  }
  return [{ at: 0, event: hello }, ...records];
}

/** @param {{id:string,status:string,seq:number,elapsedMs:number}|null} run */
export function hostChange(run = null) {
  return {
    type: 'hello', engine: 'host', starting: false, version: '0.1.0', run,
    limits: { min: 3, max: 20, default: 10 },
    notice: { code: 'start-failed', message: 'Codex에서 MCP 서버를 끌 수 없습니다. 다음 발표 주제는 채팅창에 말씀해 주십시오.' },
  };
}
