import { displayText, node } from './content.mjs';

// The proposal contains text extracted from someone else's form. Bound each
// display field independently, including the names read by assistive tools.
function formText(value) {
  if (typeof value !== 'string') return '';
  const text = value.replace(/\r\n|[\r\n\v\f\u0085\u2028\u2029]/gu, ' ')
    .replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Default_Ignorable_Code_Point}]/gu, '');
  if (text.length <= 300) return text;
  const symbols = [...text.slice(0, 601)];
  return symbols.length > 300 ? symbols.slice(0, 299).join('') + '…' : text;
}

function placeText(place) {
  if (typeof place === 'string') return formText(place.replace(/^1번째 /, '첫 번째 '));
  if (place?.paragraph != null) return formText((place.paragraph + 1) + '번째 문단');
  if (place?.table != null) {
    const table = place.table === 0 ? '첫 번째 표' : (place.table + 1) + '번째 표';
    return formText(table + ' ' + (place.row + 1) + '행 ' + (place.col + 1) + '열');
  }
  return '';
}

function nameOf(item) {
  if (typeof item === 'string') return formText(item);
  return formText(item.label || item.near?.left || item.near?.above || item.text).trim();
}

function fillable(field) {
  return field.kind !== 'human' && field.goesIn !== '사람이 채울 곳';
}

function valueText(field) {
  if (!fillable(field)) return '담당자가 직접 작성합니다.';
  if (field.goesIn === '글') return '요청에 적은 ' + (nameOf(field) || '내용');
  if (field.goesIn === '선택') return '해당하는 항목에 표시합니다.';
  return formText(field.goesIn);
}

function positionLink(document, item, inspect) {
  const label = nameOf(item);
  const place = placeText(item.place ?? item.at);
  const button = node(document, 'button', label, 'textlink');
  button.type = 'button';
  button.setAttribute('aria-haspopup', 'dialog');
  button.setAttribute('aria-label', displayText([label, place, '원본 보기'].filter(Boolean).join(' · ')));
  button.addEventListener('click', () => inspect({
    verdict: label, query: label, message: place || '서식 원본에서 위치를 확인하십시오.',
    block: valueText(item) || formText(item.reason) || label,
  }));
  return button;
}

function fieldTable(document, fields, inspect) {
  const wrapper = node(document, 'div', '', 'table-wrap');
  wrapper.tabIndex = 0;
  wrapper.setAttribute('role', 'region');
  wrapper.setAttribute('aria-label', '서식의 입력 위치');
  const table = node(document, 'table');
  const head = node(document, 'tr');
  for (const title of ['항목', '자리', '들어갈 내용']) {
    const th = node(document, 'th', title);
    th.scope = 'col';
    head.append(th);
  }
  table.append(head);
  for (const field of fields) {
    const row = node(document, 'tr');
    const title = node(document, 'td');
    const place = node(document, 'td', placeText(field.place));
    if (inspect && nameOf(field)) {
      const button = positionLink(document, field, inspect);
      title.append(button);
      place.className = 'address';
      place.addEventListener('click', () => {
        button.focus();
        button.click();
      });
    } else {
      title.textContent = displayText(nameOf(field)) || '이름 미확인';
    }
    row.append(title, place, node(document, 'td', valueText(field)));
    for (const cell of row.children) cell.setAttribute('dir', 'auto');
    table.append(row);
  }
  wrapper.append(table);
  return wrapper;
}

function list(document, title, items, inspect) {
  const section = node(document, 'section');
  section.append(node(document, 'h3', title));
  const ul = node(document, 'ul');
  for (const item of items) {
    const li = node(document, 'li');
    li.setAttribute('dir', 'auto');
    const label = nameOf(item);
    const rest = [placeText(item.place ?? item.at), formText(item.reason)].filter(Boolean);
    if (inspect && label) {
      li.append(positionLink(document, item, inspect));
      if (rest.length) li.append(node(document, 'span', ' · ' + rest.join(' · ')));
    } else {
      li.textContent = displayText([label || '이름 미확인', ...rest].join(' · '));
    }
    ul.append(li);
  }
  section.append(ul);
  return section;
}

/** @param {Document} document @param {object} options */
export function createProposal(document, { api, changed, refused, report }) {
  const get = id => document.getElementById(id);
  const area = get('proposal');
  const body = get('proposal-body');
  const status = get('proposal-status');
  const confirm = get('confirm');
  const refuse = get('refuse');
  const free = get('free-document');
  let sequence = 0;
  let offered = null;
  let confirmed = '';

  function clear() {
    sequence++;
    offered = null;
    confirmed = '';
    area.hidden = true;
    confirm.hidden = false;
    free.hidden = true;
    status.textContent = '';
    body.replaceChildren();
  }

  function display(proposal, inspect) {
    const { fields, unclear, human } = proposal;
    const empty = !fields.some(fillable);
    confirm.disabled = empty || unclear.length > 0;
    confirm.hidden = empty;
    free.hidden = !empty;
    if (empty) {
      status.textContent = '자동으로 채울 자리를 찾지 못했습니다. 다른 서식을 선택하거나 서식 없이 작성할 수 있습니다. 이 서식을 쓰려면 채팅창에서 채울 항목과 위치를 알려 주십시오.';
      refuse.textContent = '다른 서식 선택';
    } else {
      status.textContent = unclear.length
        ? '불분명한 자리는 채팅창에서 확인하십시오. 확인 전에는 이 서식을 사용할 수 없습니다.'
        : '항목과 위치를 확인한 뒤 선택하십시오.';
    }
    if (inspect && fields.length) body.append(node(document, 'p', '항목 이름이나 자리를 누르면 원본을 볼 수 있습니다.', 'sub'));
    if (fields.length) body.append(fieldTable(document, fields, inspect));
    const labels = new Map(fields.map(field => [field.key, field.label]));
    const manual = [...new Set(human.map(place => labels.get(place) ?? place))];
    if (manual.length) body.append(list(document, '사람이 채울 곳', manual, inspect));
    else if (!empty) body.append(list(document, '사람이 채울 곳', ['지정된 곳이 없습니다.']));
    if (unclear.length) body.append(list(document, '확인할 자리', unclear, inspect));
    get('proposal-title').focus();
  }

  async function analyse(load, inspect) {
    clear();
    const ticket = sequence;
    area.hidden = false;
    confirm.disabled = true;
    refuse.disabled = false;
    refuse.textContent = '사용하지 않기';
    status.textContent = '입력할 자리를 찾고 있습니다.';
    changed();
    try {
      const result = await load();
      if (ticket !== sequence) return;
      offered = result;
      display(result, inspect);
      changed();
    } catch (error) {
      if (ticket !== sequence) return;
      status.textContent = '서식을 분석하지 못했습니다. 원본을 확인하십시오.';
      report(error);
    }
  }

  confirm.addEventListener('click', async () => {
    if (confirm.disabled || !offered || offered.unclear.length || !offered.fields.some(fillable)) return;
    const ticket = sequence;
    confirm.disabled = true;
    refuse.disabled = true;
    try {
      await api.confirm(offered.id, offered.sha256);
      if (ticket !== sequence) return;
      confirmed = offered.id;
      refuse.textContent = '선택 해제';
      status.textContent = '입력 위치를 확인했습니다.';
      changed();
    } catch (error) {
      if (ticket !== sequence) return;
      confirm.disabled = false;
      status.textContent = '입력 위치를 저장하지 못했습니다. 다시 확인하십시오.';
      report(error);
    } finally {
      if (ticket === sequence) refuse.disabled = false;
    }
  });
  refuse.addEventListener('click', () => refused(false));
  free.addEventListener('click', () => refused(true));
  return {
    clear, analyse, confirmed: () => confirmed,
    empty: () => offered && !offered.fields.some(fillable),
  };
}
