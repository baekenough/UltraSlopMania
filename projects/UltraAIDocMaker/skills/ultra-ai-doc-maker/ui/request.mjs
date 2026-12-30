import { RequestError } from './api.mjs';
import { displayText, node } from './content.mjs';
import { createPreview } from './preview.mjs';
import { createProposal } from './proposal.mjs';

// Adapted from UltraAISlide ui/app.mjs. Let the IME commit before reading the value.
/** @param {KeyboardEvent} event */
export function submits(event) {
  return event.key === 'Enter' && event.keyCode !== 229 && !event.isComposing &&
    !event.altKey && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.repeat;
}

export function composition(form, inputs, submit) {
  let composing = false;
  let waiting = false;
  for (const input of inputs) {
    input.addEventListener('compositionstart', () => { composing = true; });
    input.addEventListener('compositionend', () => {
      composing = false;
      if (!waiting) return;
      queueMicrotask(() => {
        if (!waiting || composing) return;
        waiting = false;
        submit();
      });
    });
    input.addEventListener('keydown', event => {
      if (composing || !submits(event)) return;
      event.preventDefault();
      form.requestSubmit();
    });
  }
  form.addEventListener('submit', event => {
    event.preventDefault();
    waiting = composing;
    if (!waiting) submit();
  });
}

function formStatus(entry) {
  if (entry.status === 'listed') return '사용하기 전에 입력 위치를 확인해야 합니다.';
  if (entry.status === 'link') return '원문 위치만 등록된 서식입니다. 채팅에서 원본을 제공하십시오.';
  if (entry.status === 'built') return '시행문으로 작성합니다.';
  return '입력 위치가 확인된 서식입니다.';
}

function formLabel(entry) {
  return displayText([entry.institution, entry.name, entry.basis, entry.effective].filter(Boolean).join(' · '));
}

function institutionKey(name) {
  return (name || '').replace(/\s+/gu, '').normalize('NFC');
}

/** @param {Document} document @param {object} options */
export function createRequest(document, options) {
  const { api, submit, report } = options;
  const get = id => document.getElementById(id);
  const institution = get('institution');
  const kind = get('kind');
  const forms = get('forms');
  const file = get('file');
  const request = get('request');
  const allow = get('allow-other');
  const pair = get('other-institution');
  let choices = [];
  let approved = '';
  let challenged = '';
  const zone = get('drop');
  const hint = get('file-hint').textContent;
  let sequence = 0;
  let entries = [];
  let state = null;
  let own = null;
  let inspection = 0;
  const originalStatus = get('original-status');
  const original = createPreview({
    renderer: options.renderer, urls: options.urls,
    image: () => document.createElement('img'),
    async load(id, signal) {
      const bytes = own ? new Uint8Array(await own.arrayBuffer()) : await api.original(id, signal);
      return { bytes, rev: 0 };
    },
    present(frame) {
      if (!frame && original.current() && get('detail').open) get('detail').close();
    },
    fail(error) {
      if (error?.status === 403) report(error);
      else if (own) get('file-hint').textContent = '서식을 미리 볼 수 없습니다. 원본에서 입력 위치를 확인하십시오.';
      else originalStatus.textContent = '서식 원본을 열 수 없습니다. 원본 파일이 있으면 ‘내 서식 사용’에서 선택하십시오.';
    },
  });
  let agencyTicket = 0;
  const proposal = createProposal(document, {
    api, changed: guidance, report,
    refused(free) {
      forms.value = '';
      if (free) kind.value = '';
      get('basis').textContent = '';
      get('analyse').hidden = true;
      clearFile();
      if (free) request.focus();
      else forms.focus();
    },
  });
  let busy = false;

  function selected() {
    return entries.find(entry => entry.id === forms.value);
  }

  function forgetApproval() {
    approved = '';
    challenged = '';
    allow.checked = false;
  }

  function institutionPair(entry) {
    if (!entry || !['listed', 'mapped'].includes(entry.status)) return '';
    return JSON.stringify([entry.id, entry.institution, institution.value.trim()]);
  }

  function needsApproval(entry) {
    const key = institutionPair(entry);
    if (!key) return false;
    if (key === challenged) return true;
    const name = institutionKey(institution.value);
    if (!name) return false;
    if (Array.isArray(entry.sharedKinds)) {
      const matches = choices.filter(item => institutionKey(item.name) === name);
      return matches.length === 1 && !entry.sharedKinds.includes(matches[0].kind);
    }
    return entry.kind !== 'shared' && entry.institution && institutionKey(entry.institution) !== name;
  }

  function showApproval(entry) {
    const needed = needsApproval(entry);
    pair.hidden = !needed;
    if (!needed) {
      allow.checked = false;
      approved = '';
      return '';
    }
    const name = institution.value.trim();
    get('institution-pair').textContent = displayText(name
      ? '작성 기관은 ‘' + name + '’입니다. ‘' + entry.institution + '’에서 제공한 ‘' + entry.name + '’ 서식을 사용하시겠습니까?'
      : '‘' + entry.institution + '’ 서식을 사용할 문서의 작성 기관을 먼저 입력하십시오.');
    allow.disabled = !name;
    if (!name) return '작성 기관을 입력하십시오.';
    if (approved !== institutionPair(entry)) allow.checked = false;
    return allow.checked ? '' : '다른 기관의 서식 사용 여부를 확인하십시오.';
  }

  function guidance() {
    const entry = selected();
    let message = '';
    const confirmed = proposal.confirmed();
    const consent = showApproval(proposal.empty() ? null : entry);
    if (entry && (confirmed || proposal.empty())) get('basis').textContent = formLabel(entry);
    if (proposal.empty()) message = '채울 수 있는 항목이 없는 서식입니다.';
    else if (own && !confirmed) message = '내 서식의 입력 위치를 확인하십시오.';
    else if (state?.engine === 'host' || state?.engine === null) message = '채팅창에서 공문을 요청하십시오. 작성 과정은 이 화면에 표시됩니다.';
    else if (!state?.ready) message = '채팅에서 준비 상태를 확인하십시오.';
    else if (!confirmed && entry && ['listed', 'link'].includes(entry.status)) message = formStatus(entry);
    else if (kind.value === 'form' && !entry && !confirmed) message = '기관 서식을 찾거나 내 서식을 선택하십시오.';
    if (!message) message = consent;
    get('guidance').textContent = message || '같은 내용으로 HWPX와 DOCX를 만듭니다.';
    get('create').disabled = Boolean(message) || busy || state?.connection !== 'online';
  }

  function renderOptions(list) {
    forgetApproval();
    entries = list;
    const empty = node(document, 'option', '서식 선택 안 함');
    empty.value = '';
    forms.replaceChildren(empty);
    for (const entry of list) {
      const option = node(document, 'option', formLabel(entry));
      option.value = entry.id;
      forms.append(option);
    }
    forms.value = '';
    get('analyse').hidden = true;
    guidance();
  }

  function agencies(items) {
    choices = items;
    guidance();
    get('agencies').replaceChildren(...items.map(item => {
      const option = node(document, 'option', item.name);
      option.value = item.name;
      return option;
    }));
  }

  async function lookup() {
    const ticket = ++agencyTicket;
    try {
      const items = await api.institutions(institution.value.trim());
      if (ticket === agencyTicket) agencies(items);
    } catch (error) {
      if (ticket === agencyTicket) report(error);
    }
  }

  async function search() {
    const ticket = ++sequence;
    try {
      const owner = get('all-institutions').checked ? '' : institution.value.trim();
      const data = await api.forms(get('query').value.trim(), owner);
      if (sequence !== ticket) return;
      clearFile();
      renderOptions(data);
      get('basis').textContent = data.length ? data.length + '건을 찾았습니다.' :
        '해당 기관의 서식을 찾지 못했습니다. 보유한 서식을 확인하십시오.';
    } catch (error) {
      if (sequence === ticket) report(error);
    }
  }

  async function inspectForm(detail) {
    const id = own ? 'own' : selected()?.id;
    if (!id) return;
    const ticket = ++inspection;
    const hint = own ? get('file-hint') : originalStatus;
    if (!original.current()) {
      hint.textContent = '서식 원본을 열고 있습니다.';
      await original.update(id, 0, true);
    }
    if (ticket !== inspection || !original.current()) return;
    hint.textContent = own ? '선택한 서식입니다.' : '';
    options.inspect(detail, original.current());
  }

  function clearFile() {
    inspection++;
    forgetApproval();
    original.clear();
    originalStatus.textContent = '';
    proposal.clear();
    own = null;
    file.value = '';
    get('file-title').textContent = '내 서식 사용';
    get('file-hint').textContent = hint;
    get('remove').hidden = true;
    guidance();
  }

  function accept(list) {
    // Resetting the input also empties its live FileList.
    const files = [...list];
    if (!files.length) return;
    clearFile();
    if (files.length !== 1 || !/\.hwpx?$/i.test(files[0].name) || files[0].size > 20 * 1024 * 1024) {
      get('file-hint').textContent = '20MB 이하의 HWP 또는 HWPX 파일 한 개를 선택하십시오.';
      return;
    }
    sequence++;
    const selectedFile = files[0];
    own = selectedFile;
    kind.value = 'form';
    forms.value = '';
    get('basis').textContent = '';
    get('analyse').hidden = true;
    get('file-title').textContent = displayText(selectedFile.name);
    get('file-hint').textContent = '선택한 서식입니다.';
    get('remove').hidden = false;
    guidance();
    proposal.analyse(() => api.own(selectedFile), inspectForm);
  }

  function chooseForm() {
    sequence++;
    const entry = selected();
    clearFile();
    get('analyse').hidden = entry?.status !== 'listed';
    if (entry) {
      if (!institution.value.trim() && entry.kind !== 'shared' && !entry.sharedKinds && entry.status !== 'built') {
        agencyTicket++;
        institution.value = entry.institution;
      }
      kind.value = entry.status === 'built' ? 'letter' : 'form';
    }
    get('basis').textContent = entry ? formLabel(entry) + ' · ' + formStatus(entry) : '';
    guidance();
  }

  async function send() {
    if (get('create').disabled || state?.status !== 'start' || proposal.empty()) return;
    const input = { request: request.value.trim() };
    if (!input.request) {
      request.setCustomValidity('작성할 내용을 입력하십시오.');
      request.reportValidity();
      return;
    }
    if (institution.value.trim()) input.institution = institution.value.trim();
    if (kind.value) input.type = kind.value;
    if (proposal.confirmed()) input.form = proposal.confirmed();
    else if (selected()?.status === 'mapped') input.form = forms.value;
    const entry = selected();
    const key = institutionPair(entry);
    if (input.form && needsApproval(entry)) {
      if (!input.institution || !allow.checked || approved !== key) {
        guidance();
        return;
      }
      input.allowOtherInstitution = true;
    }
    busy = true;
    guidance();
    try {
      await submit(input);
    } catch (error) {
      if (key && error.code === 'map-mismatch' && !input.allowOtherInstitution && key === institutionPair(selected())) {
        forgetApproval();
        challenged = key;
        guidance();
        if (allow.disabled) institution.focus();
        else allow.focus();
      } else {
        report(error);
      }
    } finally {
      busy = false;
      guidance();
    }
  }

  composition(get('compose'), [request, institution], send);
  request.addEventListener('input', () => request.setCustomValidity(''));
  get('search').addEventListener('click', search);
  get('query').addEventListener('keydown', event => {
    if (submits(event)) {
      event.preventDefault();
      search();
    }
  });
  allow.addEventListener('change', () => {
    approved = !pair.hidden && allow.checked ? institutionPair(selected()) : '';
    guidance();
  });
  institution.addEventListener('input', () => {
    sequence++;
    forgetApproval();
    guidance();
    lookup();
  });
  kind.addEventListener('change', () => {
    sequence++;
    clearFile();
    get('analyse').hidden = true;
    forms.value = '';
    get('basis').textContent = '';
    guidance();
  });
  forms.addEventListener('change', chooseForm);
  get('analyse').addEventListener('click', () => {
    const entry = selected();
    if (entry?.status !== 'listed') return;
    get('analyse').hidden = true;
    proposal.analyse(async () => {
      const result = await api.analyse(entry.id);
      if (result.id !== entry.id) throw new RequestError(409, 'form-changed');
      return result;
    }, inspectForm);
  });
  get('pick').addEventListener('click', () => file.click());
  file.addEventListener('change', () => accept(file.files));
  get('remove').addEventListener('click', () => {
    clearFile();
    get('pick').focus();
  });
  zone.addEventListener('dragover', event => {
    event.preventDefault();
    zone.classList.add('over');
    get('file-hint').textContent = '여기에 서식을 놓으십시오.';
  });
  zone.addEventListener('dragleave', () => {
    zone.classList.remove('over');
    get('file-hint').textContent = own ? '선택한 서식입니다.' : hint;
  });
  zone.addEventListener('drop', event => {
    event.preventDefault();
    zone.classList.remove('over');
    accept(event.dataTransfer.files);
  });

  function clear(keepText = false) {
    sequence++;
    agencyTicket++;
    get('all-institutions').checked = false;
    get('analyse').hidden = true;
    if (!keepText) request.value = institution.value = get('query').value = '';
    kind.value = forms.value = '';
    get('basis').textContent = '';
    request.setCustomValidity('');
    clearFile();
  }

  return {
    renderOptions, agencies, clear,
    update(next) {
      state = next;
      guidance();
    },
  };
}
