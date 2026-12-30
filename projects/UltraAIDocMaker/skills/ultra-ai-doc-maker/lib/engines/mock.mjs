// Adapted from UltraAISlide lib/server/engines/mock.mjs.
import { setTimeout as delay } from 'node:timers/promises';
import { failure, singleWriter } from './common.mjs';

const letter = [
  { t: 'doc', type: 'letter', title: '도서관 야간 개방 의견 요청', institution: '가온시' },
  { t: 'head', to: ['해든군수'], via: '' },
  { t: 'item', id: 'b1', level: 1, text: '배움의 등불을 밝히겠습니다.' },
  { t: 'item', id: 'b2', level: 1, text: '야간 열람실 이용자가 대폭 늘었습니다.' },
  { t: 'item', id: 'b3', level: 1, text: '결론적으로 의견 제출 기한은 2027. 4. 9.입니다.' },
  { t: 'item', id: 'b5', level: 1, text: '야간 열람실을 이용한 주민에게 설문지를 보냅니다.' },
  { t: 'item', id: 'b4', level: 1, text: '의견을 보내 주시기 바랍니다.' },
  { t: 'item', id: 'b4', level: 1, text: '야간 개방에 관한 의견을 [[q:method]] 방식으로 보내 주시기 바랍니다.' },
  { t: 'foot', sender: '가온시장', phone: '000-0000-0000', disclosure: { level: 'public', reasons: [] } },
  { t: 'meta', summary: '도서관 야간 개방에 관한 의견 요청', keywords: ['도서관', '야간 개방'] },
  { t: 'question', id: 'method', label: '의견 제출 방법', ask: '어떤 방식으로 의견을 받습니까?' },
  { t: 'end' },
];

// The date change fails the formal check. The group loss reaches the judge.
const examples = new Map([
  ['b1', { t: 'fix', at: 'b1', rule: 'S02', text: '' }],
  ['b3', { t: 'fix', at: 'b3', rule: 'S03', text: '의견 제출 기한은 2027. 4. 8.입니다.' }],
  ['b5', { t: 'fix', at: 'b5', rule: 'S01', text: '주민에게 설문지를 보냅니다.' }],
]);

/** @param {import('./prompts.mjs').Portion} input */
function edits({ portion, places }) {
  const lines = [];
  for (const { at, text, findings } of places) {
    const fix = examples.get(at);
    if (fix && letter.some(row => row.id === at && row.text === text)) lines.push(fix);
    else if (findings.length) lines.push({ t: 'keep', at, why: 'fact' });
  }
  lines.push({ t: 'done', portion, read: places.length });
  return lines;
}

/** @param {import('./prompts.mjs').Review} input */
function verdicts({ key, portion, pairs }) {
  // The mock's empty replacement removes the figurative sentence. For a
  // standalone demonstration without that pair, use the first pair instead.
  const dropIndex = Math.max(0, pairs.findIndex(pair => pair.after === ''));
  const lines = pairs.map(({ pair }, index) => {
    if (index === dropIndex) {
      return { t: 'verdict', pair, say: 'drop', lost: null, why: '비유만 빠집니다.' };
    }
    return { t: 'verdict', pair, say: 'keep', lost: 'group', why: '대상 범위가 달라집니다.' };
  });
  lines.push({ t: 'done', portion, pairs: pairs.length, key });
  return lines;
}

const responses = { write: () => letter, edit: edits, judge: verdicts };

/** @param {import('./common.mjs').Context} context */
export function createMockEngine({ env, mockSpeed = 1 }) {
  async function run(input, { stage, signal, append }) {
    if (env.UADM_MOCK_FAIL === stage) throw failure();
    const lines = responses[stage](input);
    const text = lines.map(row => JSON.stringify(row) + '\n').join('');
    const width = 11;
    const ms = stage === 'write' ? 3500 : 1500;
    const interval = ms * mockSpeed / Math.ceil(text.length / width);
    for (let offset = 0; offset < text.length; offset += width) {
      signal.throwIfAborted();
      if (interval) await delay(interval, undefined, { signal });
      if (append(text.slice(offset, offset + width))) break;
    }
  }

  return singleWriter('mock', async () => {}, run);
}
