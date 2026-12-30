import { node, readingNodes } from './content.mjs';
import { closingAreas, cursor, enlargement, labelArea, matches, vehicleFormAreas } from './geometry.mjs';
import { sourceLink } from './panels.mjs';
import { blockText } from './state.mjs';

/** @typedef {import('./preview.mjs').Frame} Frame */
const vehiclePositions = {
  seal: '발신 명의 오른쪽의 직인란',
  drafter: '기안자부터 협조자까지 직위와 서명을 적는 곳',
  dispatch: '‘시행’ 오른쪽에 번호와 날짜를 적는 곳',
  receipt: '‘접수’ 오른쪽에 번호와 날짜를 적는 곳',
};
const positions = {
  approval: '결문에서 협조자 위의 결재란',
  signature: '결문에서 협조자 위의 서명란',
  seal: '결문에서 발신 명의 옆',
  docNumber: '결문에서 ‘시행’ 오른쪽의 번호란',
  enforcedate: '결문에서 ‘시행’ 오른쪽의 날짜란',
  receipt: '결문에서 ‘접수’ 오른쪽의 번호란',
  receiptDate: '결문에서 ‘접수’ 오른쪽의 날짜란',
  regnumber: '문서 등록 시 입력하는 번호',
  institutionCode: '기관 정보에 입력하는 코드',
};
/** @param {Document} document */
export function createViewer(document) {
  const get = id => document.getElementById(id);
  const dialog = get('detail');
  // Change numeric values in the local stylesheet, without element style attributes.
  const rules = Array.from(get('page-style').sheet?.cssRules ?? []);
  const styleFor = selector => rules.find(rule => rule.selectorText === selector)?.style;
  let frame = null;
  let index = 0;
  let reading = false;
  let state;
  let opener;
  let lookup = new Map();

  function find(query) {
    if (!frame || !query) return [];
    if (!lookup.has(query)) lookup.set(query, matches(frame.pages, query));
    return lookup.get(query);
  }

  function position(id, text) {
    const target = get(id);
    const percentage = text ? cursor(find(text), index, frame.sheets[index]) : null;
    const style = styleFor('.' + id);
    target.hidden = percentage === null || !style;
    if (!target.hidden) style.top = percentage + '%';
  }

  function workers() {
    const live = frame && state?.status === 'writing' && !state.editing &&
      frame.id === state.id && frame.rev === state.rev && state.connection === 'online';
    const active = live && state.line?.change !== 'removed' && state.line?.block;
    const check = live && state.checks?.rev === frame.rev && state.checks.findings?.at(-1);
    position('writer', active && blockText(active));
    position('checker', check?.text);
  }

  function select(page) {
    index = page;
    const sheet = frame.sheets[index];
    get('paper').replaceChildren(sheet.image);
    get('view').scrollTop = 0;
    Array.from(get('thumbs').children).forEach((button, i) => {
      button.setAttribute('aria-pressed', String(i === page));
    });
    get('page-info').textContent = (index + 1) + ' / ' + frame.sheets.length + '쪽';
    workers();
  }

  function thumbnail(sheet, page) {
    const button = node(document, 'button', '', 'thumb');
    button.type = 'button';
    const image = document.createElement('img');
    image.alt = '';
    image.src = sheet.url;
    button.append(image, node(document, 'span', (page + 1) + '쪽'));
    button.addEventListener('click', () => select(page));
    return button;
  }

  function mode(showText) {
    reading = showText;
    get('reading').hidden = !reading;
    get('view').hidden = reading;
    get('thumbs').hidden = reading || !frame || (!state?.result && frame.sheets.length < 2);
    get('fit').setAttribute('aria-pressed', String(!reading));
    get('read').setAttribute('aria-pressed', String(reading));
    get('page-info').hidden = reading;
  }

  /** @param {Frame|null} next */
  function present(next) {
    if (dialog.open) dialog.close();
    frame = next;
    lookup = new Map();
    get('stack').hidden = !frame;
    get('empty').hidden = Boolean(frame);
    if (!frame) {
      index = 0;
      get('paper').replaceChildren();
      get('thumbs').replaceChildren();
      get('page-info').textContent = '';
      mode(false);
      return;
    }
    get('thumbs').replaceChildren(...frame.sheets.map(thumbnail));
    const active = state?.status === 'writing' && find(blockText(state.line?.block));
    const page = active?.length === 1 ? active[0].page : index;
    select(Math.min(page, frame.sheets.length - 1));
    mode(reading);
  }

  function cropNode(sheet, crop) {
    const image = document.createElement('img');
    image.src = sheet.url;
    image.alt = crop ? '해당 부분 확대' : '해당 쪽 전체';
    if (!crop) {
      image.className = 'whole';
      return image;
    }
    const box = node(document, 'div', '', 'crop');
    const boxStyle = styleFor('.crop');
    const imageStyle = styleFor('.crop img');
    boxStyle.aspectRatio = String(crop.ratio);
    imageStyle.width = crop.width + '%';
    imageStyle.left = crop.left + '%';
    imageStyle.top = crop.top + '%';
    box.append(image);
    return box;
  }

  function currentFrame() {
    return frame && frame.id === state.id && frame.rev === state.rev ? frame : null;
  }

  function manual(places, closing, formId) {
    const current = currentFrame();
    const letter = ['letter', 'internal'].includes(state.header.type);
    const vehicle = formId === 'F0088' && !letter;
    let areas = {};
    if (current && letter) areas = closingAreas(closing, find, current.sheets);
    if (current && vehicle) areas = vehicleFormAreas(find, current.sheets);
    return places.map(({ key, label }) => {
      const area = Object.hasOwn(areas, key) && areas[key];
      const standard = letter && Object.hasOwn(positions, key);
      const specific = vehicle && Object.hasOwn(vehiclePositions, key);
      const where = standard ? positions[key] : specific ? vehiclePositions[key] : '서식의 ‘' + label + '’ 항목';
      // In a known closing table, a match elsewhere (e.g. 내부결재) is not a label.
      const printed = !standard || !closing || closing.printed.has(label);
      const hits = area ? [area] : current && printed ? find(label) : [];
      const { page, crop } = enlargement(hits, current?.sheets ?? [], index);
      const message = crop ? (area ? where : '‘' + label + '’ 주변') :
        where + ' · 위치를 한 곳으로 표시할 수 없습니다.';
      const summary = crop ? (page + 1) + '쪽 · ' + message : message;
      return { verdict: label, message, hits, summary };
    });
  }

  /** @param {object} detail @param {Frame} [original] */
  function inspect(detail, original) {
    opener = document.activeElement;
    const body = get('detail-body');
    body.replaceChildren();
    const current = original ?? currentFrame();
    const hits = original ? labelArea(original.pages, original.sheets, detail.query) :
      current ? detail.hits ?? find(detail.query) : [];
    const target = enlargement(hits, current?.sheets ?? [], original ? 0 : index);
    const page = target.page;
    const crop = styleFor('.crop') && styleFor('.crop img') ? target.crop : null;
    get('detail-title').textContent = crop ? '부분 확대' : '위치 확인';
    body.append(node(document, 'strong', detail.verdict), node(document, 'p', detail.message));
    if (current) {
      body.append(node(document, 'p', (page + 1) + '쪽', 'sub'));
      body.append(cropNode(current.sheets[page], crop));
    }
    if (!crop) {
      const note = !current ? '이 판의 미리보기를 아직 불러오지 못했습니다.' :
        hits.length > 1 ? '같은 문구가 여러 곳에 있습니다.' : '위치를 한 곳으로 특정하지 못했습니다.';
      body.append(node(document, 'p', note, 'sub'));
    }
    if (detail.block) {
      body.append(node(document, 'p', detail.block, 'passage'));
    }
    for (const note of detail.notes ?? []) body.append(node(document, 'p', note));
    if (detail.supplement) body.append(node(document, 'p', detail.supplement, 'sub'));
    if (detail.source) body.append(sourceLink(document, detail.source));
    dialog.showModal();
    dialog.scrollTop = 0;
    get('close').focus();
  }

  function update(next) {
    state = next;
    const error = state.status === 'error' || state.status === 'cancelled';
    get('empty').textContent = error ? '표시할 쪽이 없습니다.' : '첫 쪽을 기다리고 있습니다.';
    mode(reading);
    workers();
  }

  function content(parts) {
    const reading = get('reading');
    if (parts === null) {
      reading.textContent = '파일 본문을 기다리고 있습니다.';
      return;
    }
    reading.replaceChildren(...readingNodes(document, parts));
  }

  get('close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    get('detail-body').replaceChildren();
    if (opener?.isConnected) opener.focus({ preventScroll: true });
    else get('doc-title').focus({ preventScroll: true });
  });
  get('fit').addEventListener('click', () => mode(false));
  get('read').addEventListener('click', () => mode(true));
  return { present, update, manual, inspect, content };
}
