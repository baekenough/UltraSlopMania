import { randomBytes } from 'node:crypto';
import { LIMITS } from '../core/constants.mjs';
import { DocError } from '../core/types.mjs';
import { createModelBuilder } from '../core/parse.mjs';
import {
  buildVersion, checksOf, confirmationNeeded, conversionErrorInfo, documentRules, docxIssue, editVersion, editsOf, InputError, inspectEdits,
  judgeVerdicts, makePreview, prepareEdits, refusedError, reviewsClosed, wordingFor,
} from '../make.mjs';
import { applyContact } from './contact.mjs';
import { errorInfo } from './state.mjs';

/** @typedef {{now:()=>number,setTimeout:Function,clearTimeout:Function}} Clock */
const systemClock = { now: Date.now, setTimeout, clearTimeout };
const fail = code => new DocError(code, errorInfo(code).message);
const cancelled = () => fail('doc-mismatch');
const draftTimeout = 30 * 60000;
const editTimeout = Symbol('edit timeout');
const maxEngineCalls = 4;
const judgeGroupSize = 10;
const isolationFailure = error => ['engine-isolation', 'tool-blocked'].includes(error?.code);

function changeOf(row, known) {
  if (row.t === 'end') return null;
  if (row.t === 'rows') return { id: row.id, change: 'replaced', field: 'rows' };
  if (row.t === 'answer' || (row.t === 'del' && (row.target === 'question' || !known.has(row.id)))) {
    return { id: row.id, change: 'removed', field: 'question:' + row.id };
  }
  if (row.t === 'del') {
    known.delete(row.id);
    return { id: row.id, change: 'removed' };
  }
  if (['item', 'para', 'table', 'note', 'heading'].includes(row.t)) {
    const change = known.has(row.id) ? 'replaced' : 'added';
    known.set(row.id, row);
    return { id: row.id, change, block: row };
  }
  const field = row.t === 'value' ? 'value:' + row.key : row.t;
  return { id: row.id ?? field, change: 'replaced', field };
}

function batch(model, answers = [], rules) {
  return {
    builder: createModelBuilder(model),
    rules,
    answers: [...answers],
    // Keep contact ids stable when a colliding authored question is answered first.
    questionIds: new Set(model?.questions.map(q => q.id)),
    known: new Map(model?.body.map(block => [block.id, block])),
    questionsChanged: false,
    bytes: 0, line: 0, changes: [], writer: null, confirmed: false,
  };
}

function feed(target, text, onLine) {
  target.bytes += Buffer.byteLength(text);
  if (target.bytes > LIMITS.modelBytes) throw fail('too-large');
  const rows = text.split('\n');
  if (rows.at(-1) === '') rows.pop();
  const refused = [];
  let accepted = 0;
  for (const row of rows) {
    let result = target.builder.push(row);
    if (result.reason === 'question-not-found') {
      const data = JSON.parse(row);
      if (data.t === 'answer' && data.id.startsWith('contact.')) {
        target.rules ??= documentRules();
        result = applyContact(target.builder, data, target.rules, target.questionIds) ?? result;
      }
    }
    target.line++;
    if (result.type === 'refused') {
      refused.push({ line: target.line, reason: result.reason, field: result.field });
      continue;
    }
    accepted++;
    const data = JSON.parse(row);
    if (data.t === 'question') target.questionIds.add(data.id);
    if (data.t === 'answer') target.answers.push(data.value);
    const change = changeOf(data, target.known);
    if (change?.field?.startsWith('question:')) target.questionsChanged = true;
    if (change) onLine?.(change, data);
  }
  return { accepted, refused };
}

/** Keep file builds, prose and corrections on the same P1 builder. */
export function parseDocumentLines(text, rules) {
  const input = batch(undefined, [], rules);
  const { refused } = feed(input, text);
  if (refused.length) throw refusedError(refused);
  return { model: input.builder.model(), answers: input.answers, rules: input.rules };
}

function doneData(id, { rev, result }) {
  const base = '/api/docs/' + id + '/';
  return {
    rev, final: result.final, reasons: result.reasons, logo: result.logo, ...docxIssue(result),
    urls: {
      hwpx: base + 'document.hwpx',
      docx: result.docx ? base + 'document.docx' : null,
      model: base + 'model.ndjson',
    },
  };
}

function pushResult(reply, result) {
  const { findings = [], places = [], human = [], questions = [], final = false, logo } = result ?? {};
  const wording = result?.wording ?? wordingFor({ places: 0, portions: [] }, findings);
  return { ...reply, findings, places, human, questions, final, wording, ...(logo && { logo }), ...docxIssue(result) };
}

// A correction must leave the existing pair available if conversion fails.
function requirePair({ result, code }) {
  if (result.docx) return;
  if (result.docxError) throw new InputError(code, result.docxError.message);
  throw fail(code);
}

// A process-backed engine stays busy until its killed child closes. This wait is
// only for cleanup. Output is already closed and the pass deadline still applies.
async function waitForRelease(operation, clock, deadline) {
  const remaining = deadline - clock.now();
  if (remaining <= 0) return;
  let timer;
  const limit = new Promise(resolve => {
    timer = clock.setTimeout(resolve, Math.min(500, remaining));
  });
  try {
    await Promise.race([operation, limit]);
  } catch (error) {
    if (isolationFailure(error)) throw error;
  } finally {
    clock.clearTimeout(timer);
  }
}

// Race even engines which ignore abort. No late callback can append to the batch.
async function engineCall({ clock, controller, engine, stage, input, append, deadline, onIsolationFailure, onClosing }) {
  const { signal } = controller;
  const expire = () => controller.abort(stage === 'write' ? fail('internal') : editTimeout);
  const first = stage === 'write' ? clock.setTimeout(expire, 20000) : null;
  const limit = stage === 'judge' ? 15000 : 60000;
  const total = clock.setTimeout(expire, stage === 'write' ? 120000 : Math.min(limit, deadline - clock.now()));
  let active = true;
  let bytes = 0;
  let abort;
  const interrupted = new Promise((_, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
  });
  function accept(delta) {
    if (!active || signal.aborted || !delta) return;
    clock.clearTimeout(first);
    bytes += Buffer.byteLength(delta);
    if (bytes > LIMITS.modelBytes) return controller.abort(fail('too-large'));
    append(delta);
  }
  try {
    signal.throwIfAborted();
    const operation = Promise.resolve(engine[stage](input, accept, signal));
    try {
      await Promise.race([operation, interrupted]);
    } catch (error) {
      if (signal.aborted && stage !== 'write') {
        // A blocked tool may only be reported after the process has shut down.
        operation.catch(late => {
          if (!active && isolationFailure(late)) onIsolationFailure?.();
        });
        if (signal.reason === editTimeout && ['claude', 'codex'].includes(engine.name)) {
          await waitForRelease(operation, clock, deadline);
        }
        onClosing?.(operation);
      }
      throw error;
    }
    signal.throwIfAborted();
  } finally {
    active = false;
    clock.clearTimeout(total);
    clock.clearTimeout(first);
    signal.removeEventListener('abort', abort);
  }
}

// An editor can only propose changes to its own portion.
function editorReply(text, input) {
  return text.split('\n').filter(line => {
    try {
      const row = JSON.parse(line);
      if (row?.t === 'done') return row.portion === input.portion;
      return !row?.at || input.places.some(p => p.at === row.at);
    } catch {
      return true;
    }
  }).join('\n');
}

/** @param {{engine?:object,emit?:Function,store?:object,clock?:Clock,edit?:boolean,
 * rules?:object[],env?:NodeJS.ProcessEnv,input?:object,allowOtherInstitution?:boolean,logo?:boolean,embedFonts?:boolean,
 * onSaveError?:Function,onIsolationFailure?:Function}} options */
export function createSession(options = {}) {
  const { engine = null, emit = () => {}, store, clock = systemClock, env = process.env, input = {} } = options;
  const id = randomBytes(16).toString('hex');
  const fromChat = engine === null;
  const context = { rules: options.rules, env, given: fromChat ? input.given : input.request };
  let header = {
    id, type: input.type ?? null, title: input.title ?? '',
    institution: input.institution ?? '', form: input.form ?? null,
  };
  let status = 'writing';
  let phase = 'input';
  let current = batch(undefined, [], options.rules);
  let generation = 0;
  let rev = 0;
  let saved = null;
  let answers = [];
  let confirmed = false;
  // Kept apart from input, because the engine receives input.
  let withLogo = options.logo !== false;
  let withFonts = options.embedFonts === true;
  let preview = null;
  let edited = false;
  let pendingReview = null;
  let controller;
  let timeout;
  let previewTimer;
  let previewTime = -Infinity;
  let previewing = false;
  let dirty = false;
  let finish;
  let done = new Promise(resolve => { finish = resolve; });

  function begin(kind) {
    status = 'writing';
    phase = kind;
    generation++;
    current = batch(saved.model, answers, saved.rules);
    done = new Promise(resolve => { finish = resolve; });
  }

  function stopTimers() {
    clock.clearTimeout(timeout);
    clock.clearTimeout(previewTimer);
    previewTimer = undefined;
    dirty = false;
  }

  function settle(next) {
    stopTimers();
    generation++;
    status = next;
    phase = 'idle';
    current = null;
    controller = null;
    finish({ id, status });
  }

  function rollback(error, message = '문서 작성을 취소했습니다.') {
    const old = controller;
    settle(saved ? 'done' : error ? 'error' : 'cancelled');
    old?.abort(cancelled());
    preview = saved ? { rev: saved.rev, ...saved.result } : null;
    if (error) emit('doc.error', conversionErrorInfo(error) ?? errorInfo(error));
    else emit('doc.cancelled', { code: 'not-ready', message });
  }

  function cancel() {
    if (status !== 'writing') return;
    rollback();
  }

  function skipEdit() {
    if (phase === 'auto-edit') controller.abort(cancelled());
  }

  function renew() {
    clock.clearTimeout(timeout);
    if (fromChat && !saved) {
      timeout = clock.setTimeout(() => rollback(null, '30분 동안 입력이 없어 초안 작성을 취소했습니다.'), draftTimeout);
    } else {
      timeout = clock.setTimeout(cancel, 60000);
    }
  }

  function confirmationFor(model) {
    if (current.confirmed) return true;
    if (!saved) return options.allowOtherInstitution === true;
    return confirmed && model.form?.id === saved.model.form?.id
      && model.institution.name === saved.model.institution.name
      && model.institution.kind === saved.model.institution.kind
      && model.institution.id === saved.model.institution.id;
  }

  function buildInput(model) {
    return {
      ...context, model, answers: current.answers, allowOtherInstitution: confirmationFor(model),
      logo: current.logo ?? withLogo, embedFonts: current.embedFonts ?? withFonts,
    };
  }

  function live(ticket) {
    return status === 'writing' && ticket === generation;
  }

  function show(value) {
    preview = { rev: ++rev, hwpx: value.hwpx, content: value.content };
    emit('preview', { rev });
  }

  async function refresh() {
    previewTimer = undefined;
    previewTime = clock.now();
    previewing = true;
    dirty = false;
    const target = current;
    try {
      const value = await makePreview(buildInput(target.builder.model()));
      if (target === current && phase === 'input' && !saved) show(value);
    } catch {
      // An incomplete question, table or form keeps the last readable preview.
    } finally {
      previewing = false;
      if (dirty) schedulePreview();
    }
  }

  function schedulePreview() {
    dirty = true;
    if (previewing || previewTimer !== undefined) return;
    const delay = Math.max(0, previewTime + 300 - clock.now());
    previewTimer = clock.setTimeout(refresh, delay);
  }

  function updateHeader({ title, type, institution, form }) {
    const formId = typeof form === 'string' ? form : form?.id;
    let selected = header.form;
    if (form === null) selected = null;
    else if (formId && formId !== selected?.id) selected = { id: formId };
    const next = {
      id, title: title ?? header.title, type: type ?? header.type,
      institution: institution?.name ?? institution ?? header.institution,
      form: selected,
    };
    if (JSON.stringify(header) === JSON.stringify(next)) return;
    header = next;
    emit('doc.start', header);
  }

  function accept(text) {
    const result = feed(current, text, (change, row) => {
      if (saved) current.changes.push(change);
      else {
        if (row.t === 'doc') updateHeader(row);
        emit('line', change);
      }
    });
    generation++;
    if (!saved && result.accepted) schedulePreview();
    return result;
  }

  async function readPortions(version, signal, isolate) {
    const { portions } = version.prose;
    const deadline = clock.now() + 180000;
    const replies = portions.map(() => ({ lines: '', groups: [] }));
    const pool = new AbortController();
    const stop = () => pool.abort(signal.reason);
    signal.addEventListener('abort', stop, { once: true });
    let reason = 'engine';
    const editors = portions.map((part, i) => ({ part, reply: replies[i] }));
    const judges = [];
    const active = new Set();
    const closing = new Set();

    // A timed-out process may still occupy an engine slot. Never reuse that
    // slot before it settles, but do not wait for it when the queue is empty.
    function onClosing(operation) {
      if (pool.signal.aborted) return;
      const release = () => closing.delete(slot);
      const slot = operation.then(release, release);
      closing.add(slot);
    }

    function canStart() {
      if (signal.aborted || pool.signal.aborted) return false;
      if (clock.now() < deadline) return true;
      reason = 'time';
      return false;
    }

    async function ask(stage, input) {
      const call = new AbortController();
      const abort = () => call.abort(pool.signal.reason);
      pool.signal.addEventListener('abort', abort, { once: true });
      let text = '';
      try {
        await engineCall({
          clock, engine, input: structuredClone(input), deadline, stage, controller: call,
          onIsolationFailure: isolate, onClosing,
          append(delta) { text += delta; },
        });
        // A foreign pair or trailing line must invalidate the entire judge call.
        return stage === 'edit' ? editorReply(text, input) : text;
      } catch (error) {
        if (isolationFailure(error)) isolate();
        else if (['limit', 'not-logged-in'].includes(error?.code)) pool.abort(error);
        else if (call.signal.reason === editTimeout || error?.code === 'timeout') reason = 'time';
        return '';
      } finally {
        pool.signal.removeEventListener('abort', abort);
      }
    }

    async function edit({ part, reply }) {
      reply.lines = await ask('edit', part);
      if (!reply.lines || !canStart()) return;
      const [review] = inspectEdits(version, reply.lines, [part], context.given).reviews;
      if (!review) return;
      reply.done = JSON.stringify({ t: 'done', portion: review.portion, pairs: review.pairs.length, key: review.key });
      // Slice complete pairs. The portion key covers every field, including only.
      for (let i = 0; i < review.pairs.length; i += judgeGroupSize) {
        const pairs = review.pairs.slice(i, i + judgeGroupSize);
        judges.push({ group: { ...review, pairs }, reply, index: i / judgeGroupSize });
      }
      // Give each ready portion its first call before starting another round.
      judges.sort((a, b) => a.index - b.index);
    }

    async function judge({ group, reply, index }) {
      const text = await ask('judge', group);
      const decisions = judgeVerdicts(group, text);
      if (decisions) reply.groups[index] = decisions.map(row => JSON.stringify(row)).join('\n');
    }

    // An editor produces more work while other editors are still running.
    // Refill all available slots from the judge queue first.
    const expired = clock.setTimeout(() => {
      reason = 'time';
      pool.abort(editTimeout);
    }, deadline - clock.now());
    const stopped = new Promise(resolve => pool.signal.addEventListener('abort', resolve, { once: true }));
    try {
      while (active.size || editors.length || judges.length) {
        while (active.size + closing.size < maxEngineCalls && (judges.length || editors.length) && canStart()) {
          const job = judges.length ? judge(judges.shift()) : edit(editors.shift());
          const task = job.finally(() => active.delete(task));
          active.add(task);
        }
        if (pool.signal.aborted || (!active.size && !canStart())) break;
        await Promise.race([...active, ...closing, stopped]);
      }
    } finally {
      clock.clearTimeout(expired);
      signal.removeEventListener('abort', stop);
      pool.abort();
      await Promise.allSettled(active);
    }
    // Join by portion, never by completion time. Separate truncated final lines.
    return {
      lines: replies.map(reply => reply.lines).join('\n'),
      // Close each portion once with our own key, after all its valid groups.
      verdicts: replies.flatMap(reply => reply.groups.length ? [...reply.groups, reply.done] : []).join('\n'),
      reason,
    };
  }

  async function automatic(version, ticket, source) {
    const { prose } = version;
    if (!prose.portions.length) return buildVersion(source, { prose, read: [], judged: [] });
    phase = 'auto-edit';
    const pass = new AbortController();
    controller = pass;
    const { signal } = pass;
    let isolated = false;
    function isolate() {
      if (isolated) return;
      isolated = true;
      pass.abort(cancelled());
      options.onIsolationFailure?.();
    }
    emit('edit.start', { places: prose.places });
    let result;
    try {
      const { lines, verdicts, reason } = await readPortions(version, signal, isolate);
      if (live(ticket) && !signal.aborted) {
        const checked = inspectEdits(version, lines, prose.portions, source.given);
        const candidate = await editVersion(version, checked, source, verdicts, reason);
        if (!signal.aborted && candidate.result.docx) result = candidate;
      }
    } catch {
      // A rejected rebuild must not prevent delivery of the original.
    }
    if (!live(ticket)) throw cancelled();
    phase = 'building';
    result ??= await buildVersion(source, { prose, reason: signal.aborted && !isolated ? 'skipped' : 'engine' });
    if (!live(ticket)) throw cancelled();
    emit('edit.done', editsOf(result));
    return result;
  }

  function publishChanges(model) {
    updateHeader(model);
    for (const change of current.changes) emit('line', change);
    if (!current.questionsChanged) return;
    // Answering one question can replace text in several blocks without any block lines.
    for (const block of model.body) {
      if (JSON.stringify(current.known.get(block.id)) !== JSON.stringify(block)) {
        emit('line', { id: block.id, change: 'replaced', block });
      }
    }
  }

  async function commit(version, ticket, usedEdit) {
    if (!live(ticket)) throw cancelled();
    phase = 'saving';
    version.rev = rev + 1;
    if (store) {
      try {
        await store.save(id, version, () => live(ticket));
      } catch (error) {
        if (!live(ticket)) throw cancelled();
        options.onSaveError?.(errorInfo(error));
      }
    }
    if (!live(ticket)) throw cancelled();
    publishChanges(version.model);
    confirmed = confirmationFor(version.model);
    withLogo = current.logo ?? withLogo;
    withFonts = current.embedFonts ?? withFonts;
    answers = current.answers;
    saved = version;
    pendingReview = null;
    edited = usedEdit;
    show(version.result);
    emit('checks', { rev, ...checksOf(version) });
    settle('done');
    emit('doc.done', doneData(id, version));
    return version.result;
  }

  async function complete() {
    stopTimers();
    phase = 'building';
    const ticket = ++generation;
    const model = current.builder.model();
    if (!fromChat && !saved && (input.form?.id ?? null) !== (model.form?.id ?? null)) throw fail('map-mismatch');
    const source = buildInput(model);
    let version;
    if (!fromChat && !saved && options.edit !== false) {
      const prepared = await prepareEdits(source);
      if (!live(ticket)) throw cancelled();
      version = await automatic(prepared, ticket, source);
    }
    if (!live(ticket)) throw cancelled();
    version ??= await buildVersion(source, { reason: !fromChat && !saved ? 'off' : 'chat' });
    if (saved) requirePair(version);
    return commit(version, ticket, !fromChat && !saved);
  }

  async function push(lines, final = false, writer = 'chat', allowOtherInstitution = false, noLogo, embedFonts) {
    if ((!fromChat && !saved) || !['done', 'writing'].includes(status)) throw fail('not-ready');
    const logo = noLogo === undefined ? undefined : !noLogo;
    if (status === 'done') {
      // Commit an explicit choice even if no matching picture exists yet.
      const change = (logo !== undefined && logo !== withLogo)
        || (embedFonts !== undefined && embedFonts !== withFonts);
      if (lines === '' && !change) {
        return pushResult({ accepted: 0, refused: [] }, saved.result);
      }
      begin('input');
    }
    if (phase !== 'input' || (current.writer && current.writer !== writer)) throw fail('busy');
    current.writer = writer;
    if (allowOtherInstitution === true) current.confirmed = true;
    if (logo !== undefined) current.logo = logo;
    if (embedFonts !== undefined) current.embedFonts = embedFonts;
    const target = current;
    try {
      const reply = accept(lines);
      if (reply.refused.length && saved) {
        rollback(refusedError(reply.refused));
        return pushResult({ ...reply, accepted: 0 }, saved.result);
      }
      // Refused draft lines never entered the builder. A later push may repair them.
      if (!final || reply.refused.length) {
        renew();
        return pushResult(reply);
      }
      return pushResult(reply, await complete());
    } catch (error) {
      if (target === current) rollback(error);
      throw error;
    }
  }

  function confirmation() {
    return pendingReview && confirmationNeeded(pendingReview, id);
  }

  async function edit(lines) {
    if (status !== 'done') throw fail('not-ready');
    if (pendingReview) throw confirmation();
    if (edited) throw fail('edit-done');
    const checked = inspectEdits(saved, lines, saved.prose.portions, context.given);
    if (checked.reviews.length) {
      // Only the in-memory view changes. The page can still download the last
      // complete pair, and a confirmation must refer to this exact revision.
      pendingReview = checked;
      generation++;
      const wording = wordingFor(saved.prose, [], { reason: 'confirm' });
      saved = { ...saved, result: { ...saved.result, wording } };
      emit('checks', { rev, ...checksOf(saved) });
      throw confirmation();
    }
    return finishEdit(checked, '');
  }

  async function confirm(verdicts) {
    if (status !== 'done' || !pendingReview) throw fail('not-ready');
    if (!reviewsClosed(pendingReview.reviews, verdicts)) throw confirmation();
    return finishEdit(pendingReview, verdicts);
  }

  async function finishEdit(checked, verdicts) {
    edited = true;
    begin('chat-edit');
    const ticket = generation;
    emit('edit.start', { places: saved.prose.places });
    try {
      const next = await editVersion(saved, checked, buildInput(saved.model), verdicts);
      if (!live(ticket)) throw cancelled();
      requirePair(next);
      emit('edit.done', editsOf(next));
      const { findings, human, questions, final, logo } = await commit(next, ticket, true);
      return { ...editsOf(next), findings, human, questions, final, logo };
    } catch (error) {
      if (live(ticket)) rollback(error);
      throw error;
    }
  }

  async function run() {
    controller = new AbortController();
    const target = current;
    let pending = '';
    const refused = [];
    function receive(lines) {
      const result = accept(lines);
      if (!refused.length && result.refused.length) refused.push(result.refused[0]);
    }
    try {
      await engineCall({
        clock, controller, engine, stage: 'write', input,
        append(delta) {
          pending += delta;
          const at = pending.lastIndexOf('\n');
          if (at < 0) return;
          receive(pending.slice(0, at + 1));
          pending = pending.slice(at + 1);
        },
      });
      if (current !== target) return;
      if (pending) receive(pending);
      if (refused.length) throw refusedError(refused);
      await complete();
    } catch (error) {
      if (current !== target) return;
      rollback(error);
      if (isolationFailure(error)) options.onIsolationFailure?.();
    }
  }

  emit('doc.start', header);
  if (fromChat) renew();
  else queueMicrotask(() => { if (status === 'writing') void run(); });

  return {
    id, push, edit, confirm, confirmation, skipEdit, cancel,
    get status() { return status; },
    get editing() { return phase === 'auto-edit'; },
    get generation() { return generation; },
    get done() { return done; },
    preview: () => preview,
    version: () => status === 'done' ? saved : null,
    files() {
      return saved && { rev: saved.rev, hwpx: saved.result.hwpx, docx: saved.result.docx };
    },
  };
}
