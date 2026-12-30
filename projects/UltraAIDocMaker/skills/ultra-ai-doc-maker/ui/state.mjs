// Adapted from UltraAISlide ui/state.mjs: retain the event sequence across reconnects.
export const events = [
  'hello', 'doc.start', 'line', 'preview', 'checks', 'edit.start', 'edit.done',
  'doc.done', 'doc.error', 'doc.cancelled',
];

/** @typedef {{kind:string, data?:object, docId?:string, seq?:number}} Update */
/** @typedef {ReturnType<typeof initialState>} State */

export function initialState() {
  return {
    connection: 'connecting', engine: '', ready: false, notice: '',
    id: '', seq: -1, rev: -1, status: 'start', error: '', retired: [],
    header: {}, checks: null, result: null, edits: null, editing: false, wording: null,
    blocks: new Map(), line: null, checkpoint: null,
  };
}

function begin(state, id) {
  const { connection, engine, ready, notice, retired } = state;
  return {
    ...initialState(), connection, engine, ready, notice, id, status: 'writing',
    retired: state.id && state.id !== id ? [...retired, state.id] : retired,
  };
}

function hello(state, data) {
  const next = {
    ...state, connection: 'online', engine: data.engine, ready: Boolean(data.ready),
    notice: data.notice?.message ?? data.notice ?? '',
  };
  if (!data.doc) {
    if (!state.id) return next;
    return { ...begin(next, ''), status: 'start', error: '서버에서 이전 문서를 찾지 못했습니다.' };
  }
  // The hello boundary is the end of the replay, not the last event seen locally.
  if (state.id !== data.doc.id) return begin(next, data.doc.id);
  return next;
}

/** @param {object} block */
export function blockText(block) {
  if (typeof block === 'string') return block;
  if (block?.t === 'table') {
    return [block.caption, block.head?.join(' '), ...block.rows.map(row => row.join(' '))]
      .filter(Boolean).join('\n');
  }
  return block?.text ?? '';
}

function change(state, data) {
  const key = data.block?.id ?? data.field ?? data.id;
  const blocks = new Map(state.blocks);
  const text = blockText(data.block);
  if (data.change === 'removed') blocks.delete(key);
  else if (key && text) blocks.set(key, text);
  return { ...state, blocks, line: data };
}

function correcting(state) {
  if (!state.result || state.checkpoint) return state;
  return {
    ...state, status: 'writing', checkpoint: state, edits: null, wording: null, line: null, error: '',
  };
}

function failure(state, data, cancelled) {
  const error = data.message || (cancelled ? '작성을 취소했습니다.' : '문서를 만들지 못했습니다.');
  if (state.result) {
    return {
      ...(state.checkpoint ?? state), seq: state.seq, connection: state.connection,
      status: 'done', editing: false, error, checkpoint: null,
    };
  }
  return { ...state, status: cancelled ? 'cancelled' : 'error', editing: false, error };
}

/** @param {State} state @param {Update} event @returns {State} */
export function reduce(state, event) {
  const { kind, data = {} } = event;
  if (kind === 'hello') return hello(state, data);
  if (kind === 'reconnecting' || kind === 'offline') return { ...state, connection: kind };
  if (kind === 'warning') return { ...state, error: data.message };
  if (kind === 'new') {
    return { ...begin(state, state.id), seq: state.seq, status: 'start' };
  }
  const id = event.docId || (kind === 'doc.start' ? data.id : state.id);
  if (!id || state.retired.includes(id)) return state;
  if (kind === 'doc.start' && data.id && data.id !== id) return state;
  if (id !== state.id && kind !== 'doc.start') return state;
  if (state.status === 'start' && id === state.id && kind !== 'doc.start') return state;
  const base = id === state.id ? state : begin(state, id);
  const seq = event.seq ?? base.seq + 1;
  if (seq <= base.seq || (data.rev != null && data.rev < base.rev)) return state;
  const next = { ...base, seq };
  switch (kind) {
    case 'doc.start':
      // A second start for this id supplies metadata while the same preview is live.
      return { ...correcting(next), header: { ...base.header, ...data }, status: 'writing', error: '' };
    case 'line':
      return change(correcting(next), data);
    case 'preview':
      return { ...(data.rev > next.rev ? correcting(next) : next), rev: data.rev };
    case 'checks': {
      const current = data.rev > next.rev ? correcting(next) : next;
      return { ...current, checks: data, rev: data.rev, wording: data.wording ?? current.wording };
    }
    case 'edit.start':
      return { ...correcting(next), editing: true, edits: null, wording: null };
    case 'edit.done':
      return {
        ...correcting(next), editing: false, wording: data.wording ?? null,
        edits: { edited: data.edited ?? [], kept: data.kept ?? [], rejected: data.rejected ?? [] },
      };
    case 'doc.done':
      return {
        ...next, rev: data.rev, result: data, editing: false, checkpoint: null,
        checks: next.checks?.rev === data.rev ? next.checks : null,
        status: 'done', error: '', line: null,
      };
    case 'doc.error':
    case 'doc.cancelled':
      return failure(next, data, kind === 'doc.cancelled');
    default:
      return state;
  }
}
