import { connect, createApi, RequestError } from './api.mjs';
import { closingLabels, contextFrom, displayText, fieldNames, paragraphs, withoutFieldNames } from './content.mjs';
import { createPanels } from './panels.mjs';
import { createPreview } from './preview.mjs';
import { createRequest } from './request.mjs';
import { initialState, reduce } from './state.mjs';
import { createViewer } from './viewer.mjs';

const types = {
  letter: '시행문', internal: '내부결재', report: '보고서', plan: '계획서',
  announcement: '공고문', minutes: '회의록', press: '보도자료', form: '별지 서식',
};

function activity(state) {
  if (state.editing) return '문장을 다듬고 있습니다';
  if (state.status === 'error') return '작성 중 오류가 발생했습니다.';
  if (state.status === 'cancelled') return '작성을 취소했습니다.';
  if (state.status === 'done') return state.result.final ? '작성 완료' : '초안 작성 완료';
  if (state.checkpoint) return '문서를 고치고 있습니다.';
  if (state.line?.change === 'removed') return '항목을 삭제했습니다.';
  if (state.line?.change === 'replaced') return '내용을 고쳤습니다.';
  return '문서를 작성하고 있습니다.';
}

/** @param {Document} document @param {object} options */
export function mount(document, options) {
  const { api, renderer, urls, browser, subscribe = connect } = options;
  const get = id => document.getElementById(id);
  const viewer = createViewer(document);
  const { update: panels, typedAnswers } = createPanels(document, viewer.inspect, viewer.manual, answer);
  const context = { paragraphs: [], model: null, closing: null, frame: null };
  let state = initialState();
  let epoch = 0;
  let stop;
  let dataJob;
  let modelJob;
  let disposed = false;
  let authenticated = false;
  let submitting = false;
  let cancelling = false;
  let sent = null;

  function report(error) {
    if (disposed) return;
    if (error?.status === 403 && authenticated) {
      lock();
      return;
    }
    get('error').textContent = error instanceof RequestError
      ? error.message : '요청을 보내지 못했습니다. 서버 연결을 확인하십시오.';
  }

  const form = createRequest(document, {
    api, report, renderer, urls, inspect: viewer.inspect,
    async submit(input) {
      if (submitting) return;
      submitting = true;
      const fonts = input.embedFonts === true;
      get('error').textContent = '';
      const before = epoch;
      try {
        const { id } = await api.submit(input);
        // The first event of the document may come before or after this answer.
        sent = { id, fonts };
        if (epoch === before && state.id === id) get('docx-fonts').checked = fonts;
        // A committed doc.start can precede the authenticated POST response.
        if (epoch === before && state.status !== 'start') form.clear();
      } catch (error) {
        if (epoch === before && state.status === 'start') throw error;
      } finally {
        submitting = false;
      }
    },
  });

  function loadFailure(error) {
    if (error?.status === 403) return report(error);
    get('preview-note').textContent = '최신 판을 모두 표시하지 못했습니다. 다시 불러오십시오.';
    get('redraw').hidden = false;
  }

  const preview = createPreview({
    load: api.preview, renderer, urls, fail: loadFailure,
    image: () => document.createElement('img'),
    present(frame) {
      viewer.present(frame);
      context.frame = frame;
      if (frame) panels(state, context);
    },
  });

  function clearView() {
    dataJob?.abort();
    modelJob?.abort();
    preview.clear();
    context.model = null;
    context.closing = null;
    context.paragraphs = [];
    viewer.content(null);
    get('preview-note').textContent = '';
    get('redraw').hidden = true;
  }

  async function loadText(id, rev, signal) {
    try {
      const data = await api.content(id, signal);
      if (signal.aborted || state.id !== id || state.rev !== rev) return;
      if (data.rev !== rev) throw new Error('revision');
      context.paragraphs = paragraphs(data.content);
      context.closing = closingLabels(data.content);
      viewer.content(data.content);
      panels(state, context);
    } catch (error) {
      if (!signal.aborted) loadFailure(error);
    }
  }

  async function loadModel(id, rev) {
    modelJob?.abort();
    if (!state.result?.urls?.model) return;
    modelJob = new AbortController();
    const { signal } = modelJob;
    try {
      const data = await api.model(id, signal);
      if (signal.aborted || state.id !== id || state.rev !== rev) return;
      if (data.rev !== rev) throw new Error('revision');
      context.model = contextFrom(data.lines);
      heading();
      panels(state, context);
    } catch (error) {
      if (!signal.aborted) loadFailure(error);
    }
  }

  function loadRevision(force = false, rollback = false) {
    const { id, rev } = state;
    if (rev < 0) return;
    dataJob?.abort();
    dataJob = new AbortController();
    get('preview-note').textContent = '';
    get('redraw').hidden = true;
    preview.update(id, rev, force, rollback);
    loadText(id, rev, dataJob.signal);
  }

  function heading() {
    const { institution, type, title, form } = state.header;
    const model = context.model?.header;
    const agency = (institution?.name ?? institution) || (model?.institution?.name ?? model?.institution);
    const questions = state.checks?.questions;
    const name = displayText(title || model?.title || '문서 작성', questions);
    const meta = displayText([agency, types[type || model?.type], form?.name].filter(Boolean).join(' · '), questions);
    if (get('doc-title').textContent !== name) get('doc-title').textContent = name;
    if (get('meta').textContent !== meta) get('meta').textContent = meta;
  }

  function renderHead() {
    const start = state.status === 'start';
    const done = state.status === 'done';
    const writing = state.status === 'writing' || state.editing;
    get('steps').hidden = !authenticated;
    get('start').hidden = !authenticated || !start;
    get('workspace').hidden = !authenticated || start;
    const step = start ? 'request' : done && !state.editing ? 'done' : 'write';
    for (const name of ['request', 'write', 'done']) {
      const item = get('step-' + name);
      if (name === step) item.setAttribute('aria-current', 'step');
      else item.removeAttribute('aria-current');
    }
    get('connection').textContent = ({
      reconnecting: '서버에 다시 연결하고 있습니다.', offline: '서버와 연결이 끊겼습니다.',
      connecting: '서버에 연결하고 있습니다.', online: '',
    })[state.connection];
    get('notice').textContent = displayText(state.notice);
    get('error').textContent = withoutFieldNames(displayText(state.error), fieldNames(state, context));
    get('retry').hidden = state.connection !== 'offline';
    heading();
    get('activity').textContent = activity(state);
    get('again').hidden = writing;
    get('cancel').hidden = !writing;
    get('cancel').textContent = state.editing ? '다듬기 건너뛰기' : '작성 취소';
    get('cancel').disabled = cancelling || state.connection !== 'online';
    get('again').disabled = state.connection !== 'online';
  }

  function dispatch(event) {
    if (disposed) return;
    const before = state;
    state = reduce(state, event);
    if (before === state) return;
    const reset = before.id !== state.id || event.kind === 'new';
    if (reset || before.status !== state.status || before.editing !== state.editing) cancelling = false;
    if (reset || state.rev !== before.rev) {
      context.paragraphs = [];
      context.closing = null;
      context.model = null;
    }
    if (reset) {
      // The box beside the download starts with the choice made for this document.
      get('docx-fonts').checked = event.kind !== 'new' && sent?.id === state.id && sent.fonts;
      clearView();
      form.clear(submitting && event.kind !== 'new');
    }
    form.update(state);
    renderHead();
    viewer.update(state);
    panels(state, context);
    if (before.status === 'start' && state.status !== 'start') get('doc-title').focus();
    const rollback = !reset && state.rev < before.rev;
    if (reset || state.rev !== before.rev) loadRevision(false, rollback);
    if (state.result && (rollback || state.result !== before.result)) loadModel(state.id, state.rev);
    if (event.kind === 'doc.done' && !get('redraw').hidden) reload();
    if (event.kind === 'hello') {
      if (!get('redraw').hidden) reload();
    }
  }

  function reload() {
    loadRevision(true);
    loadModel(state.id, state.rev);
  }

  function disconnect() {
    epoch++;
    stop?.();
    stop = null;
  }

  function clearRecovery() {
    get('recovery').hidden = true;
    get('recovery').open = false;
    get('draft-text').replaceChildren();
  }

  function preserveText() {
    const values = [
      ['작성할 공문 내용', get('request').value],
      ['기관', get('institution').value],
      ['기관 서식 검색어', get('query').value],
      ...typedAnswers().map(value => ['입력한 답변', value]),
    ];
    const text = get('draft-text');
    for (const [name, value] of values) {
      if (!value) continue;
      const line = document.createElement('p');
      line.textContent = name + ' · ' + value;
      text.append(line);
    }
    get('recovery').hidden = !text.children.length;
  }

  function resetScreen(keepText = false) {
    authenticated = false;
    state = initialState();
    form.update(state);
    form.clear(keepText);
    clearView();
    panels(state, context);
    renderHead();
    get('connection').textContent = '';
    get('login').hidden = false;
    get('code').value = '';
    get('code').focus();
  }

  function lock(error) {
    if (disposed) return;
    const unproved = error?.code === 'bad-proof';
    disconnect();
    api.reset();
    if (unproved && get('recovery').hidden) preserveText();
    resetScreen(unproved || !get('recovery').hidden);
    if (unproved) get('error').textContent = error.message;
  }

  api.onProofFailure(lock);

  function followLink() {
    const exchange = api.fragment(browser.location, browser.history);
    if (exchange) start(exchange);
  }

  async function start(exchange = null) {
    if (disposed) return;
    disconnect();
    if (!exchange && !authenticated) {
      lock();
      return;
    }
    // The exchange has already rotated the session. Keep it while discarding the old view.
    if (exchange && authenticated) resetScreen();
    get('code').value = '';
    const ticket = epoch;
    try {
      if (exchange) await exchange;
      if (ticket !== epoch) return;
      authenticated = true;
      get('login').hidden = true;
      const [entries, agencies] = await Promise.all([api.forms(), api.institutions('')]);
      if (ticket !== epoch) return;
      clearRecovery();
      form.renderOptions(entries);
      form.agencies(agencies);
      stop = subscribe(api, dispatch, lock);
    } catch (error) {
      if (ticket !== epoch) return;
      if (!authenticated || error?.status === 403) {
        lock();
        report(error);
        return;
      }
      dispatch({ kind: 'offline' });
    }
  }

  async function login(event) {
    event.preventDefault();
    const input = get('code');
    if (input.value.length !== 8 || get('enter').disabled) return;
    get('enter').disabled = true;
    try {
      const pending = api.login(input.value);
      input.value = '';
      await start(pending);
    } finally {
      input.value = '';
      get('enter').disabled = false;
    }
  }

  async function answer(id, rev, line) {
    if (disposed || !authenticated || id !== state.id || state.rev !== rev ||
        state.status !== 'done' || state.result?.rev !== rev ||
        !state.checks?.questions.some(question => question.id === line.id)) {
      throw new RequestError(409, 'doc-mismatch');
    }
    const ticket = epoch;
    try {
      await api.answer(id, line);
    } catch (error) {
      if (ticket === epoch && error?.status === 403) lock();
      throw error;
    }
  }

  async function cancel() {
    const { id, editing } = state;
    if (cancelling) return;
    cancelling = true;
    get('cancel').disabled = true;
    try {
      if (editing) await api.skip(id);
      else await api.cancel(id);
    } catch (error) {
      if (state.id !== id || state.editing !== editing || state.status === 'done') return;
      cancelling = false;
      report(error);
      get('cancel').disabled = false;
    }
  }

  function dispose() {
    disposed = true;
    browser?.removeEventListener('hashchange', followLink);
    api.onProofFailure(null);
    clearRecovery();
    api.reset();
    disconnect();
    clearView();
    form.clear();
    get('code').value = '';
  }

  async function save(format) {
    const { id, result, rev } = state;
    if (!result?.urls?.[format] || result.rev !== rev) return;
    const button = get(format);
    button.disabled = true;
    // Always say it: a document from the chat may have been made with the other setting.
    const embed = format === 'docx' ? get('docx-fonts').checked : undefined;
    try {
      const { blob, name } = await api.download(id, format, rev, !result.final, embed);
      if (disposed || state.id !== id || state.result !== result || state.rev !== rev) return;
      const link = document.createElement('a');
      if (!('download' in link)) throw new Error('download');
      link.download = name;
      link.hidden = true;
      const url = urls.createObjectURL(blob);
      try {
        link.href = url;
        document.body.append(link);
        link.click();
      } finally {
        link.remove();
        setTimeout(() => urls.revokeObjectURL(url), 0);
      }
    } catch (error) {
      if (disposed || state.result !== result) return;
      if (error?.status === 403) lock();
      else get('save-help').textContent = '파일을 받지 못했습니다. 채팅창에서 저장을 요청하십시오.';
    } finally {
      if (state.result === result && state.rev === rev) button.disabled = false;
    }
  }

  browser?.addEventListener('hashchange', followLink);
  get('hwpx').addEventListener('click', () => save('hwpx'));
  get('docx').addEventListener('click', () => save('docx'));
  get('login').addEventListener('submit', login);
  get('retry').addEventListener('click', () => start());
  get('redraw').addEventListener('click', reload);
  get('cancel').addEventListener('click', cancel);
  get('again').addEventListener('click', () => {
    dispatch({ kind: 'new' });
    get('request').focus();
  });
  for (const kind of ['drop', 'dragover']) document.addEventListener(kind, event => event.preventDefault());
  return { start, dispose };
}

let factory;
export function registerRenderer(create) {
  factory = create;
}

// Keep login and reading available even before the local runtime has been installed.
function browserRenderer(api) {
  let pending;
  async function initialize() {
    if (!factory) {
      await new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.type = 'module';
        script.src = '/ui/renderer.mjs';
        script.onload = resolve;
        script.onerror = reject;
        document.head.append(script);
      });
    }
    return factory(await api.wasm());
  }
  return () => {
    if (!pending) {
      pending = initialize().catch(error => {
        pending = null;
        throw error;
      });
    }
    return pending;
  };
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const api = createApi(window.fetch.bind(window));
  const exchange = api.fragment(window.location, window.history);
  const app = mount(document, {
    api, renderer: browserRenderer(api), urls: URL, browser: window,
  });
  window.addEventListener('pagehide', app.dispose, { once: true });
  window.addEventListener('pageshow', event => {
    if (event.persisted) window.location.reload();
  });
  app.start(exchange);
}
