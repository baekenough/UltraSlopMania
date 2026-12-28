import { setTimeout as delay } from 'node:timers/promises';
import { aborted, EngineError } from './common.mjs';

const art = (name, icon, ...extras) => ({ t: 'art', name, icon, extras });
const say = (who, text, side = 'left') => ({ t: 'say', who, text, side });
const path = (...rows) => rows.map(([label, icon], i) => ({ t: 'node', label, icon, accent: i === rows.length - 1 }));
const cards = (t, ...rows) => rows.map(([title, desc, icon]) => ({ t, title, desc, icon }));
const moment = (label, desc, icon, accent = false) => ({ t: 'moment', label, desc, icon, accent });
const term = (value, unit, label, op = '') => ({ t: 'term', value, unit, label, op, accent: op === '=' });
const side = (side, title, icon, ...points) => [
  { t: 'side', side, title, icon, mark: side === 'left' ? 'x' : 'check', accent: side === 'right' },
  ...points.map(text => ({ t: 'point', side, text }))
];
const slides = [
  ['cover', '공용 우산은 *빌리는 곳과 반납하는 곳*을 나눕니다', '퇴근길에 빌린 우산은 다음 출근길에 돌려줍니다',
    [art('storefront', 'cloud-rain', 'building', 'droplet')],
    '현관에 우산꽂이를 두 개 둡니다\n젖은 우산을 따로 두면 옆에 있는 마른 우산까지 젖지 않습니다'],
  ['statement', '게시판을 보면 *우산이 어디 있는지* 압니다', '게시판에 대여 칸과 반납 칸을 따로 둡니다',
    [art('board', 'cloud-rain', 'clock', 'sun')],
    '대여대에 빈자리가 보입니까?\n게시판을 보면 빌려 간 우산인지 아직 말리는 중인지 알 수 있습니다'],
  ['dialog', '표시가 없으면 *개인 우산*과 헷갈립니다', '퇴근할 때 현관에서 나눌 법한 대화입니다',
    [say('직원', '입구에 있는 검은 우산을 써도 됩니까?'), say('동료', '손잡이에 표시가 있습니까?', 'right'),
      say('직원', '전부 검은색이라 구별이 안 됩니다'), say('동료', '제 우산도 거기 있습니다', 'right')],
    '깊은 우산꽂이에서는 손잡이만 보입니다\n천에 공용이라고 써 놓으면 우산을 펴 봐야 읽을 수 있습니다'],
  ['flow', '돌려받은 우산은 *말린 뒤* 빌려줍니다', '젖은 우산은 입구에서 바로 반납합니다',
    path(['대여대', 'store'], ['퇴근길', 'cloud-rain'], ['반납대', 'droplet'], ['다시 대여', 'sun']),
    '출입문 가까이에 반납대를 둡니다\n젖은 우산을 들고 사무실 안까지 들어올 필요가 없습니다'],
  ['equation', '지금 빌릴 수 있는 우산은 *4개*입니다', '대여대에 6개가 있었고 그중 2개를 빌려 갔다고 가정합니다',
    [term('6', '개', '처음 수량'), term('2', '개', '빌려 간 수량', '−'), term('4', '개', '남은 수량', '=')],
    '처음에 센 6개는 모두 마른 우산입니다\n반납대에서 말리는 우산은 이 수에 넣지 않았습니다'],
  ['compare', '표시는 *손잡이*에 붙입니다', '우산을 접고도 번호를 읽을 수 있어야 합니다',
    [...side('left', '천에 쓴 글씨', 'eye', '주름에 가립니다', '펴야 읽을 수 있습니다'),
      ...side('right', '손잡이에 단 고리', 'link', '위에서 바로 읽습니다', '닳은 고리만 바꿉니다')],
    '고리에 공용이라고 쓰고 그 옆에 번호를 적습니다\n색을 구분하기 어려운 동료도 번호로 우산을 찾을 수 있습니다'],
  ['steps', '빌릴 때는 *번호표*만 옮깁니다', '게시판에 빌려 간 우산 번호가 남습니다',
    cards('step', ['번호 확인', '손잡이에서 번호를 읽습니다', 'eye'], ['표 옮기기', '같은 번호표를 대여 칸에 둡니다', 'arrow-right'],
      ['가져가기', '해당 번호의 우산을 가져갑니다', 'house']),
    '게시판에는 이름이나 전화번호를 적지 않습니다\n번호표가 어느 칸에 있는지만 확인합니다'],
  ['timeline', '다음 출근길엔 *반납대*에 놓습니다', '우산을 돌려줄 때 번호표도 옮깁니다',
    [moment('퇴근할 때', '번호표를 대여 칸으로 옮깁니다', 'moon'), moment('출근할 때', '반납 칸으로 옮깁니다', 'droplet', true),
      moment('다 마르면', '우산과 표를 제자리에 둡니다', 'sun')],
    '내일 집에서 일하십니까?\n다음에 사무실로 출근하는 날 돌려주시면 됩니다'],
  ['checklist', '다 마르면 *우산살과 손잡이*를 살핍니다', '다음 사람이 바로 펼 수 있는지 확인합니다',
    cards('check', ['우산 끝', '물방울이 맺혔습니까?', 'droplet'], ['우산살', '휘어진 곳이 있습니까?', 'wrench'],
      ['손잡이', '공용 번호를 읽을 수 있습니까?', 'search']),
    '우산 끝에 물방울이 남았으면 반납대에 더 두십시오\n물받이도 함께 비워 주십시오'],
  ['statement', '고장 난 우산은 *따로 세웁니다*', '반납대에 두면 다른 사람이 다시 빌려 갈 수 있습니다',
    [art('stack', 'wrench', 'triangle-alert', 'clipboard-list')],
    '수리를 기다리는 우산은 끈으로 묶습니다\n고장이라고 적은 종이를 손잡이에 답니다'],
  ['dialog', '우산살이 휘면 *수리함*에 둡니다', '반납자가 담당자에게 고장을 알리는 예입니다',
    [say('반납자', '바람에 우산살이 휘었습니다'), say('담당자', '수리함에 놓고 번호표도 옮겨 주십시오', 'right'),
      say('반납자', '고장 난 곳은 표 뒷면에 적겠습니다')],
    '수리함 옆에 연필을 둡니다\n표에 어느 쪽 살이 휘었는지 적어 두면 수리할 때 찾기 쉽습니다'],
  ['flow', '수리한 우산은 *한 번 펼쳐 봅니다*', '펴고 접을 때 어디가 걸리는지 살핍니다',
    path(['고장 접수', 'clipboard-list'], ['수리', 'wrench'], ['펴고 접기', 'refresh-cw'], ['다시 대여', 'check']),
    '옆 사람과 거리를 두고 통로를 비우십시오\n좁은 현관에서는 우산을 펼치지 마십시오'],
  ['compare', '안내판은 *양쪽에서* 보여야 합니다', '출근길에는 반납대를, 퇴근길에는 대여대를 찾습니다',
    [...side('left', '문 뒤에 붙인 안내', 'file-text', '문을 열면 가립니다', '반납대를 지나칩니다'),
      ...side('right', '양면 안내판', 'arrow-right', '밖에선 반납대를 봅니다', '안에선 대여대를 봅니다')],
    '문을 끝까지 열어 보십시오\n문짝이 화살표를 가리면 안내판을 옆으로 옮깁니다'],
  ['steps', '안내문은 *걸으면서* 읽어 봅니다', '한 손에 짐을 들고 반납대를 찾아봅니다',
    cards('step', ['문 열기', '한 손에 가방을 듭니다', 'package'], ['표지 찾기', '반납 화살표를 따라갑니다', 'arrow-right'],
      ['표지 옮기기', '길을 놓친 지점에 표지를 둡니다', 'map-pin']),
    '표지를 만든 사람은 이미 길을 압니다\n처음 온 동료에게도 반납대를 찾아 달라고 부탁해 보십시오'],
  ['equation', '번호표가 *1장* 모자랍니다', '필요한 표가 8장인데 게시판에는 7장뿐이라고 가정합니다',
    [term('8', '장', '필요한 표'), term('7', '장', '게시판의 표', '−'), term('1', '장', '빠진 표', '=')],
    '우산마다 번호표를 한 장씩 둔다고 가정했습니다\n표가 한 장 빠졌어도 우산은 그대로 있을 수 있습니다'],
  ['timeline', '번호가 맞지 않으면 *퇴근 전*에 고칩니다', '동료들이 우산을 빌리기 전에 빈칸을 살핍니다',
    [moment('점심 전', '빠진 번호를 적습니다', 'pencil'), moment('오후', '수리함과 반납대를 살핍니다', 'search'),
      moment('퇴근 전', '잃어버린 표만 다시 만듭니다', 'clock', true)],
    '수리함에 메모와 함께 둔 표가 있는지 먼저 확인합니다\n같은 번호가 두 장이면 우산 하나를 두 번 셀 수 있습니다'],
  ['checklist', '비가 그치면 *현관 바닥*을 살핍니다', '우산에서 떨어진 물을 닦고 통로를 비웁니다',
    cards('check', ['물받이', '고인 물을 비웠습니까?', 'droplet'], ['출입구', '바닥에 물기가 남았습니까?', 'eye'],
      ['통로', '우산 끝이 튀어나왔습니까?', 'arrow-right']),
    '출입문을 천천히 여닫아 보십시오\n문이 우산을 밀어내면 우산꽂이를 옮기십시오'],
  ['statement', '새 우산을 사기 전에 *수리함*을 봅니다', '수리를 마치면 다시 쓸 수 있는 우산부터 셉니다',
    [art('balance', 'shopping-cart', 'wrench', 'sun')],
    '비가 오는 날 퇴근 직전에 대여대에 몇 개가 남는지 적어 둡니다\n수리한 우산을 돌려놓은 뒤에도 모자라는지 살핍니다'],
  ['flow', '우산이 모자라면 *다른 층*에서 가져옵니다', '같은 시각에 층마다 몇 개가 남았는지 비교합니다',
    path(['빈칸 확인', 'search'], ['시각 기록', 'clock'], ['다른 층 확인', 'map-pin'], ['우산 옮기기', 'refresh-cw']),
    '다른 층에 여분이 있으면 모자란 층으로 옮깁니다\n다음에 비가 올 때 같은 시각에 다시 세어 봅니다'],
  ['closing', '오늘은 *현관에 두 자리*를 정합니다', '들어올 때 반납하고 나갈 때 빌립니다',
    [art('emblem', 'cloud-rain', 'droplet', 'sun'),
      { t: 'chip', icon: 'cloud-rain', text: '마른 우산을 빌리는 곳' }, { t: 'chip', icon: 'droplet', text: '젖은 우산을 돌려주는 곳' }],
    '현관문을 연 채로 우산꽂이를 놓아 보겠습니다\n문에 가리지 않는 자리에 대여대와 반납대 표시를 붙이겠습니다']
];

function selection(count) {
  return [...slides.slice(0, count - 1), slides.at(-1)];
}

function content({ stage, n, count, kind: requested }) {
  if (stage === 'edit') return [
    { t:'fix', n:1, why:'unclear' },
    { t:'head', title:'*젖은 우산*은 반납대에 따로 둡니다', sub:'퇴근길에는 대여대에서 마른 우산을 빌립니다', items:0 },
    { t:'notes', text:'다음 출근길에 반납대에 꽂아 주십시오\n대여대의 마른 우산에 물이 묻지 않습니다' },
    { t:'end' }
  ];
  const set = selection(count);
  if (stage === 'outline') return [
    { t: 'deck', title: '사무실에서 공용 우산을 빌려 씁니다', voice: '관리 담당자→동료', theme: 'harbor', footer: '사무실 우산 대여', count },
    ...set.map(([kind, title], index) => ({ t: 'slide', n: index + 1, kind, title: title.replaceAll('*', '') }))
  ];
  const [kind, title, sub, items, text] = set[n - 1];
  // The outline can redirect the demo's dialogs and checklists to steps.
  if (requested === 'steps' && kind !== requested) {
    const steps = kind === 'checklist' ? items.map(item => ({ ...item, t:'step' }))
      : title.includes('수리함') ? cards('step', ['수리함', '휘어진 우산을 따로 둡니다', 'wrench'],
        ['번호표', '뒷면에 고장 난 곳을 적습니다', 'pencil'])
      : cards('step', ['손잡이', '공용 표시를 찾습니다', 'eye'], ['번호', '대여대의 번호표와 맞춰 봅니다', 'check']);
    return [{t:'head',title,items:steps.length}, ...steps, {t:'notes',text}];
  }
  const size = kind === 'compare' ? 2 : items.filter(item => item.t !== 'art').length;
  return [{ t: 'head', title, sub, items: size }, ...items, { t: 'notes', text }];
}

/** @param {import('./common.mjs').Context} context @returns {import('./common.mjs').Engine} */
export function createMockEngine({ env, mockSpeed = 1 }) {
  const running = new Set();
  const attempted = new Set();
  return {
    name: 'mock',
    async start() {},
    async generate({ meta, signal, onText }) {
      if (signal.aborted) throw aborted();
      if (!meta) throw new EngineError('unsupported');
      const controller = new AbortController();
      const cancel = () => controller.abort();
      running.add(controller);
      signal.addEventListener('abort', cancel);
      try {
        if (meta.stage === 'outline') attempted.clear();
        const editing = meta.stage === 'edit';
        if (editing && env.UAS_MOCK_FAIL === 'edit') throw new EngineError('failed');
        const fail = meta.stage === 'slide' && (env.UAS_MOCK_FAIL === meta.n + '!' ||
          (env.UAS_MOCK_FAIL === String(meta.n) && !attempted.has(meta.n)));
        if (meta.stage === 'slide') attempted.add(meta.n);
        const lines = fail ? [] : content(meta);
        const text = [...lines, { t: editing ? 'done' : 'end' }].map(row => JSON.stringify(row) + '\n').join('');
        const ms = editing ? 2000 : meta.stage === 'outline' ? 550 + meta.count * 360 : 2650 + (meta.n * 431) % 1700;
        const width = 11;
        const interval = ms * mockSpeed / Math.ceil(text.length / width);
        for (let i = 0; i < text.length; i += width) {
          if (controller.signal.aborted) throw aborted();
          if (interval) await delay(interval, undefined, { signal: controller.signal });
          onText(text.slice(i, i + width));
        }
        return { text };
      } finally {
        running.delete(controller);
        signal.removeEventListener('abort', cancel);
      }
    },
    async stop() {
      for (const controller of running) controller.abort();
    }
  };
}
