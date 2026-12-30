export function model(type = 'letter') {
  return {
    v: 1,
    type,
    title: '공원 정비 안내',
    institution: { name: '가온시', id: null, kind: 'local' },
    form: null,
    head: { to: type === 'letter' ? ['해든군수'] : [], via: '' },
    body: [{ id: 'p1', t: 'para', text: '공원을 정비합니다.' }],
    attachments: [],
    foot: {
      sender: type === 'internal' ? '' : '가온시장',
      zip: '', address: '', site: '', phone: '', fax: '', email: '', cooperators: [],
      disclosure: null,
    },
    meta: { summary: '정비 범위 요약', keywords: ['조경', '휴식'] },
    info: { date: '', dept: '', contact: '' },
    questions: [],
  };
}

export function table() {
  return {
    id: 't1', t: 'table', caption: '정비 내역', head: ['장소', '개수'],
    rows: [['북쪽', '1'], ['남쪽', '2'], ['합계', '3']], align: ['left', 'right'],
  };
}

export function paragraphs(content) {
  return content.flatMap(block => block.kind === 'p'
    ? [block.text]
    : block.cells.flatMap(cell => paragraphs(cell.content)));
}
