const ink = '#12303B';
const cream = '#FFF8E9';
const coral = '#FFA36B';

function part(id, step, anim, x, y, w, h) {
  return { id, group: id.split('.')[0], container: null, step, anim, x, y, w, h, opacity: 1 };
}

function label(id, step, anim, x, y, w, size, rows, fill, weight = 700) {
  const lineHeight = Math.ceil(size * 1.3);
  const lines = rows.map((row, i) => ({
    y: y + size + i * lineHeight, w: w - 10,
    runs: typeof row === 'string' ? [{ text: row, fill, weight }] : row,
  }));
  return { ...part(id, step, anim, x, y, w, lineHeight * lines.length), type: 'text',
    size, lineHeight, tracking: -0.02, lines, align: 'left' };
}

function tile(id, step, x, y, w, h, radius, fill, anim = 'rise') {
  return { ...part(id, step, anim, x, y, w, h), type: 'rect',
    rx: x, ry: y, rw: w, rh: h, radius, fill, stroke: null, strokeWidth: 0 };
}

function cover() {
  return {
    v: 1, n: 1, kind: 'cover', tone: 'dark', bg: ink, steps: 0, issues: [],
    title: '책을 덮기 전에 한 줄을 남깁니다',
    notes: '최근에 읽은 책에서 아직도 떠오르는 문장이 있는지 묻습니다. 기록 예시는 </script> 문자를 포함해도 그대로 보입니다.',
    elements: [
      label('header.name', 0, 'none', 80, 60, 420, 22, ['독서 모임 제안서'], coral),
      label('head.title', 0, 'rise', 80, 220, 650, 76, ['책을 덮기 전에', [
        { text: '한 줄', fill: coral, weight: 800 }, { text: '을 남깁니다', fill: cream, weight: 800 },
      ]], cream, 800),
      label('head.sub', 0, 'fade', 80, 487, 650, 28, ['다음 모임의 첫 질문을 만드는 방법입니다.'], cream, 500),
      { ...part('art.disc', 0, 'grow', 746, 146, 424, 424), type: 'ellipse',
        cx: 958, cy: 358, radiusX: 212, radiusY: 212, fill: coral, stroke: null, strokeWidth: 0 },
      { ...part('art.book', 0, 'grow', 795, 228, 326, 256), type: 'path',
        d: 'M 798 244 C 850 231 912 237 958 272 C 1004 237 1066 231 1118 244 L 1118 453 C 1058 440 1004 446 958 481 C 912 446 858 440 798 453 Z M 958 272 L 958 481',
        fill: cream, stroke: ink, strokeWidth: 6 },
      tile('art.ribbon', 0, 1024, 242, 36, 106, 0, ink, 'grow'),
    ],
  };
}

function flow() {
  const elements = [label('head.title', 0, 'fade', 80, 87, 1100, 54, ['한 문장에서 질문을 찾습니다'], ink, 800)];
  const captions = ['문장 고르기', '이유 적기', '질문 붙이기', '질문 나누기'];
  captions.forEach((caption, i) => {
    const x = 80 + i * 295;
    const step = i;
    const id = 'item-' + (i + 1);
    const last = i === captions.length - 1;
    const anim = last ? 'grow' : 'rise';
    if (i) elements.push({
      ...part(id + '.arrow', step, 'draw', x - 51, 355, 42, 30), type: 'line',
      x1: x - 48, y1: 370, x2: x - 12, y2: 370, stroke: ink, strokeWidth: 5, dash: i === 1, arrow: 'end',
    });
    elements.push(tile(id + '.card', step, x, 243, 235, 254, 20, last ? coral : ink, anim),
      { ...part(id + '.check', step, anim, x + 26, 280, 48, 48), type: 'icon', name: 'check',
        ix: x + 26, iy: 280, size: 48, d: 'M 20 6 L 9 17 L 4 12', stroke: last ? ink : coral, strokeWidth: 2 },
      label(id + '.title', step, anim, x + 26, 377, 183, 32, [caption], last ? ink : cream));
  });
  return {
    v: 1, n: 2, kind: 'flow', tone: 'light', bg: cream, steps: captions.length - 1, issues: [],
    title: '한 문장에서 질문을 찾습니다',
    notes: '책에 동의하지 않는 대목도 좋습니다. 같은 문장을 다르게 읽은 사람이 있는지 물어보십시오.', elements,
  };
}

function dialog() {
  return {
    v: 1, n: 3, kind: 'dialog', tone: 'tint', bg: '#F8DFCF', steps: 2, issues: [],
    title: '다음 모임은 질문으로 시작합니다',
    notes: '두 사람이 대화하는 예시입니다. 생각할 시간을 드린 뒤 각자 고른 문장을 읽어 주시라고 요청합니다.',
    elements: [
      label('head.title', 0, 'rise', 80, 85, 1120, 54, ['다음 모임은 질문으로 시작합니다'], ink, 800),
      tile('item-1.bubble', 0, 80, 211, 792, 112, 28, cream, 'from-left'),
      label('item-1.say', 0, 'from-left', 124, 244, 708, 34, ['왜 주인공은 편지를 보내지 않았을까요?'], ink),
      tile('item-2.bubble', 1, 396, 359, 804, 112, 28, ink, 'from-right'),
      label('item-2.say', 1, 'from-right', 440, 392, 716, 34, ['저는 답장을 받기가 두려웠다고 봅니다.'], cream),
      tile('item-3.bubble', 2, 80, 507, 792, 112, 28, cream, 'from-left'),
      label('item-3.say', 2, 'from-left', 124, 540, 708, 34, ['어떤 문장에서 그렇게 느끼셨나요?'], ink),
    ],
  };
}

/** @returns {import('../../skills/ultra-ai-slide/lib/core/types.mjs').DeckScene} */
export function fixture() {
  return {
    v: 1, title: '한 줄 독서 모임', topic: '독서 모임 기록법', footer: '한 줄 독서 모임',
    theme: 'harbor', lang: 'ko', accent: coral, onAccent: ink, scenes: [cover(), flow(), dialog()],
  };
}

export const fontBytes = Uint8Array.of(119, 79, 70, 50);
