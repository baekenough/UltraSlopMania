/** @typedef {import('../../../skills/ultra-ai-doc-maker/lib/core/types.mjs').Block} Block */
/** @typedef {Record<string, string|string[]>} Values */

const people = [
  '도해솔', '류가람', '한별빛', '주나래', '서해봄', '나솔잎', '진샛별', '문해찬',
  '오늘봄', '유새봄', '박노을', '홍해든', '신아람', '임여울', '차바다', '김달빛',
  '이한결', '고초롱', '채다솜', '방새롬', '강숲길', '송누리',
];

/** @returns {Values} */
function councilMeeting() {
  const values = {
    meeting: '7',
    membersTotal: '22',
    membersPresent: '20',
    membersAbsent: '2',
    membersByProxy: '1',
    reportDate: ['2027', '3', '2', '7'],
    when: ['2027', '3', '2', '2'],
    venue: '가온시 회의실',
    chair: '위원장 도해솔',
    resultDate: ['7', '2027', '3', '2', '2'],
  };
  for (let i = 1; i <= 22; i++) {
    values['role' + i] = i === 1 ? '위원장' : '위원';
    values['name' + i] = people[i - 1];
    values['status' + i] = i === 21 ? '불참' : '출석';
  }
  values.status22 = '불참(기록과장)';
  const topics = [
    '도서관', '체육관', '공원', '문화관', '연수원', '공영주차장',
    '박물관', '수영장', '기록관', '미술관', '청소년회관',
  ];
  for (const [index, topic] of topics.entries()) {
    const n = index + 1;
    values['category' + n] = '조례';
    values['title' + n] = '가온시 ' + topic + ' 운영 조례안';
    values['result' + n] = '원안 가결';
    values['remark' + n] = '전원 찬성';
  }
  return values;
}

/** @type {Record<string, Values>} */
export const values = {
  F0088: {
    org: '가온시',
    to: '해든군수(재무과장)',
    via: '해든군 차량관리소장',
    category: '임시정수',
    type: '승용',
    size: '소형',
    model: '가온별',
    quantity: '2대',
    budget: '오백만 원',
    remarks: '2027. 3. 2.~3. 8.',
    sender: '가온시장',
    zip: '12345',
    address: '가온시 솔길 7',
    site: 'gaon.example',
    phone: '000-0000-0000',
    fax: '000-0000-0000',
    email: 'a@gaon.example',
    disclosure: '공개',
  },
  F0181: {
    headerTown: '해솔',
    titleTown: '해솔',
    centerTown: '해솔',
    period: ['2027', '3', '2', '2027', '3', '9'],
    officeTown: '해솔',
    officeContact: ['000-0000-0000', '한별빛'],
    inquiryTown: '해솔',
    inquiryPhone: '000-0000-0000',
    noticeDate: '2027. 2. 25.',
    issuerTown: '해솔',
  },
  F0695: {
    name: '가온시 정보공개심의회',
    when: '2027. 3. 2. 09:15~10:35',
    host: '가온시 기록과',
    venue: '가온시 회의실',
    attendance: '도해솔, 류가람 2명',
    order: '개회, 안건 심의, 폐회',
    agenda: '열람실 운영 기록 공개',
    outcome: '운영 기록을 공개하기로 함',
    author: '한별빛',
  },
  F0710: { handoverDate: '2027. 3. 2.' },
  F0761: {
    subject: '공동 기록 보존',
    partner: '가온시',
    sector: '기록 관리 ',
    goal: '지역 기록물의 공동 보존',
    term1: '자료',
    definition1: '두 기관이 보존할 기록물',
    term2: '분류',
    definition2: '자료를 주제별로 나누는 작업',
    province1: '보존 기준 마련',
    province2: '보존 장비 지원',
    partnerDuties: '가온시',
    partnerTasks1: '기록물 분류',
    partnerTasks2: '보존 환경 관리',
    joint1: '자료 점검',
    joint2: '기록물 목록 작성',
    duration: '3',
    copies: '2',
    year: '27',
    month: '3',
    day: '2',
    partnerName: '가온시',
    governorName: '도해솔',
    partnerTitle: '시',
    representativeName: '류가람',
  },
  F0764: councilMeeting(),
  F0785: {
    purpose: '자료 보존 방법 조사',
    period: '2027. 3. 2.~3. 4.',
    destinations: '해든국 가온시 기록관',
    travelers: '해든군 기록과 주무관 도해솔',
    lessons: '자료별로 보존 온도를 정해야 합니다.',
    remarks: '열람실 두 곳을 추가로 방문했습니다.',
    giftReceived: '예',
    giftDeclared: '아니오',
    plan: '1부',
    tickets: '왕복 항공권 2매',
    lodging: '숙박비 영수증 1매',
    meetings: '면담 기록 1부',
    materials: '열람실 안내도 1부',
    mileage: '적립 123마일, 사용 없음',
  },
  F0805: {
    coverMonth: '27. 3',
    bureau: '행정',
    division: '기록',
    coverYear: '2027',
    coverSession: '7',
    headDivision: '기록',
    headName: '강숲길',
    headPhone: '000-0000-0000',
    team: '보존',
    teamHead: '홍해든',
    teamPhone: '000-0000-0000',
    contact: '주나래',
    contactPhone: '000-0000-0000',
    meetingYear: '2027',
    meetingSession: '7',
    meetingTime: ['2027. 3', '2', '화', '09', '15', '10'],
    endMinute: '35',
    venue: '가온시 회의실',
    members: '도해솔, 류가람, 한별빛',
    guests: '기록과 주나래',
    count: '4건',
    topic1: '열람실 이용 통계',
    topic2: '자료 구입 내역',
    topic3: '보존 서고 면적',
    topic4: '대출 권수',
    decisions: '인용, 부분인용, 기각, 인용',
    title1: '열람실 이용 통계',
    speaker1: '도해솔',
    statement1: '열람실 이용 인원을 공개합시다.',
    nextStatement1: '방문자 이름은 제외합시다.',
    title2: '자료 구입 내역',
    speaker2: '류가람',
    statement2: '자료명과 수량을 공개합시다.',
    nextStatement2: '구입 날짜도 필요합니다.',
  },
};

/** @type {Record<string, Block[]>} */
export const bodies = {
  F0695: [
    { id: 'b1', t: 'para', text: '도해솔 위원은 운영 기록을 공개하자고 했다.' },
    { id: 'b2', t: 'para', text: '류가람 위원도 동의했다.' },
  ],
  F0785: [
    { id: 'b1', t: 'item', level: 1, text: '기록관에서 보존 장비를 살펴봤습니다.' },
    { id: 'b2', t: 'item', level: 1, text: '담당자에게 온도 측정 방법을 배웠습니다.' },
  ],
  F0805: [
    { id: 'b1', t: 'para', text: '한별빛 위원은 월별 통계 공개를 제안했다.' },
    { id: 'b2', t: 'para', text: '류가람 위원은 요일별 통계도 요청했다.' },
  ],
};
