import { randomUUID } from 'node:crypto';
import { createLineSplitter, createDeckAssembler, peekOutlineTitle, reviseSlide } from '../core/spec.mjs';
import { getTheme } from '../core/themes.mjs';
import { layout } from '../core/layout.mjs';
import { diffScene } from '../core/scene.mjs';
import { KIND_INFO, LIMITS, MAX_SLIDES, MIN_SLIDES, WORKER_COLORS } from '../core/constants.mjs';
import { plainText, sanitizeText } from '../core/text.mjs';
import { buildOutlinePrompt, buildSlidePrompt, buildEditPrompt, createArtPicker, EDIT_REASONS, modelTheme, promptVariantFor } from './prompts.mjs';
import { engineMessage } from './engines/common.mjs';

const fatal = code => code === 'not-logged-in' || code === 'limit';
const leaseMs = 60000;

/** @typedef {import('../core/types.mjs').DeckSpec} DeckSpec */
/** @typedef {import('./engines/common.mjs').Engine} Engine */
/** @typedef {{ok:true,accepted:number,skipped:Array<{line:number,reason:string}>,unused:Array<{line:number,reason:'unused-text',detail:string}>,unusedOmitted?:number}|{ok:false,code:'no-outline'|'slide-busy'|'unknown-slide'|'not-host'|'too-large'}} PushResult */
/**
 * @typedef {Object} Run
 * @property {string} id
 * @property {'running'|'done'|'error'|'cancelled'} status
 * @property {Promise<{status:'done'|'error'|'cancelled'}>} done
 * @property {(scope:{source:'outline'|'slide'|'combined',n?:number,writer:string},text:string,final:boolean)=>PushResult} push
 * @property {()=>void} finish
 * @property {()=>void} cancel
 * @property {boolean} editing
 * @property {()=>DeckSpec} deck
 */

// Race the engine against both deadlines and the protocol's end marker.
// Resolve locally even if the engine never acknowledges the abort.
function stream(engine, input, signal, consume, partial) {
  return new Promise(resolve => {
    const ctrl = new AbortController();
    let closed = false;
    let received = false;
    const splitter = createLineSplitter(line => {
      if (!closed && consume(line)) settle(null);
    });
    const stage = input.meta.stage;
    const limit = stage === 'slide' ? 45000 : 60000;
    const deadline = setTimeout(() => settle('timeout'), limit);
    const first = stage === 'edit' ? null : setTimeout(() => settle('timeout'), 20000);
    const cancel = () => settle('cancelled');
    function settle(reason) {
      if (closed) return;
      closed = true;
      clearTimeout(first);
      clearTimeout(deadline);
      signal.removeEventListener('abort', cancel);
      resolve(reason);
      ctrl.abort();
    }
    function onText(delta) {
      if (closed || !delta) return;
      clearTimeout(first);
      received = true;
      try {
        splitter.push(delta);
        if (!closed && partial) partial(splitter.pending());
      } catch {
        settle('failed');
      }
    }
    if (signal.aborted) return cancel();
    signal.addEventListener('abort', cancel, { once: true });
    async function generate() {
      try {
        const result = await engine.generate({ ...input, signal: ctrl.signal, onText });
        if (!received) onText(result?.text);
        if (!closed) splitter.end();
        settle(null);
      } catch (error) {
        const code = error?.code;
        if (stage === 'edit' && (error?.name === 'AbortError' || code === 'cancelled')) return cancel();
        settle(fatal(code) || ['timeout', 'start-failed', 'tool-blocked'].includes(code) ? code : 'failed');
      }
    }
    void generate();
  });
}

function descriptor(line) {
  try {
    return JSON.parse(line.trim().replace(/^-\s+/, '').replace(/^```(?:ndjson|jsonl?|jsonlines)?\s*/i, '')
      .replace(/```$/, '').trim().replace(/,$/, ''));
  } catch {
    return null;
  }
}

// Only complete blocks count toward the four-block boundary. A new fix
// abandons any unterminated block. No partial response mutates the run.
async function revisions(engine, input, signal, draft) {
  const seen = new Set();
  const blocks = [];
  let block;
  let ended = 0;
  const override = engine.modelOverride;
  const claude = engine.name === 'claude';
  let figures = !claude || !override || /^(?:opus|claude-(?:[\d.]+-)?opus(?:-.+)?)$/i.test(override);
  // Both model calls share one timeout and abort signal. Only a refusal before
  // the first text of the default Opus call permits using the writer instead.
  const reviewer = {
    async generate(options) {
      if (!claude || override) return engine.generate(options);
      let received = false;
      try {
        return await engine.generate({ ...options, onText(delta) {
          if (delta) received = true;
          options.onText(delta);
        } });
      } catch (error) {
        if (received || options.signal.aborted || error?.name === 'AbortError' ||
            ['not-logged-in', 'tool-blocked', 'timeout', 'cancelled'].includes(error?.code)) throw error;
        figures = false;
        return engine.generate({ ...options, meta: { ...options.meta, writer: true } });
      }
    }
  };
  let independent = true;
  let pending = '';
  function consume(line) {
    let row = descriptor(line);
    // A truncated fix header can veto a partial edit but can never authorize a change.
    if (!row && /"t"\s*:\s*"(?:fix"|f(?:ix?)?$)/.test(line.trimEnd())) {
      row = { t:'fix', why:/"why"\s*:\s*"([^"]*)"/.exec(line)?.[1] };
    }
    if (row?.t === 'done') {
      block = null;
      return true;
    }
    if (row?.t === 'fix') {
      const { n, why } = row;
      // Count even invalid, duplicate, abandoned and model-filtered blocks.
      if (!['unclear', 'filler', 'tone'].includes(why)) independent = false;
      const valid = Number.isInteger(n) && n >= 1 && n <= draft.count && !seen.has(n) && EDIT_REASONS.includes(why);
      seen.add(n);
      block = { n, why, valid, lines: [] };
    } else if (block && row?.t === 'end') {
      if (block.valid && (figures || block.why !== 'figure')) blocks.push(block);
      block = null;
      return ++ended === 4;
    } else if (block?.valid && row?.t !== 'art') block.lines.push(line);
    return false;
  }
  const error = await stream(reviewer, input, signal, consume, line => { pending = line; });
  if (signal.aborted || error === 'cancelled' || error === 'tool-blocked') return [];
  // Normal EOF flushes the line splitter. An error can leave an end or a fix without a newline.
  if (error && pending) consume(pending);
  if ((error || block) && !independent) return [];
  const accepted = [];
  for (const { n, why, lines } of blocks) {
    const result = reviseSlide(draft, n, lines);
    if (!result.ok) continue;
    draft.slides[n - 1] = result.slide;
    accepted.push({ n, why, slide: result.slide });
  }
  return accepted.sort((a, b) => a.n - b.n);
}

// Distinguish a thank-you speech from an audit (also 감사 in Korean).
function isThanks(...sources) {
  const fields = sources.filter(text => typeof text === 'string');
  const audit = /회계|내부|외부|상반기|하반기|지적\s*사항|(?:세무|정기|종합|재무|국정|행정|업무|보안|특별)\s*감사|감사\s*(?:팀|대응|자료|결과|인사팀|대상|보고|절차|계획|실시|점검|의견|위원회|업무|준비|시정|증빙|요청|담당|수감|부서|일정|기준|항목|대비|질의|처분|조치|착수|부문|감독|교육)/;
  if (fields.some(text => audit.test(text))) return false;
  const gratitude = /감사\s*(?:인사|편지|드립니다|합니다|의\s*(?:말|마음|뜻|편지|인사))|감사를\s*(?:드리|전하|전합|표하)|노고에\s*감사|고마(?:움|워|운)|고맙|thank[- ]?you (?:speech|note|address)|speech of thanks/i;
  return fields.some(text => gratitude.test(text) ||
    /(?:께|에게).{0,24}감사(?:$|[\s,.!]|해|드리|하는|를|장)/.test(text));
}

function speechLine(row, line, previous) {
  if (!['string','number'].includes(typeof row.n) || Number(row.n) === 1) return line;
  const last = previous.filter(s => s.n < row.n).at(-1)?.kind;
  const kind = typeof row.kind === 'string' && Object.hasOwn(KIND_INFO, row.kind) ? row.kind : 'statement';
  // A consecutive kind triggers automatic reassignment in the assembler,
  // whose general-purpose alternatives can include a checklist.
  if (kind !== 'dialog' && kind !== 'checklist' && kind !== last) return line;
  const choices = typeof row.title === 'string' && /세월|지나|시절|내일|하루|앞으로|그동안|시간|추억/.test(row.title)
    ? ['timeline','statement','steps'] : kind === 'checklist'
      ? ['steps','statement','timeline'] : ['statement','steps','timeline'];
  return JSON.stringify({ ...row, kind: choices.find(k => k !== last) });
}

function session({ runId, engine, topic, count, theme, concurrency = 10, emit, onSlide, edit = true, canSave = () => true,
  dataDir, promptVariant = process.env.UAS_PROMPT_VARIANT, now = Date.now }, saved, host) {
  const variant = promptVariantFor(promptVariant);
  const hints = new Map();
  const pickArt = createArtPicker(topic, count);
  let shared;
  const id = runId ?? randomUUID();
  const started = now();
  const controller = new AbortController();
  const outlined = new Set();
  const completed = new Map();
  const attempts = new Map();
  const previous = new Map();
  const claims = new Map();
  const writers = new Map();
  const rollback = new Map();
  const failures = new Map();
  const queue = [];
  let editor;
  let outlineTimer;
  let voice = '발표자→청중';
  let selected = theme ?? (host || saved ? undefined : modelTheme(topic));
  let active = 0;
  let finalCount = 0;
  let consumed = 0;
  let sealed = false;
  let status = 'running';
  let resolveDone;
  let done = new Promise(resolve => { resolveDone = resolve; });
  const assembler = createDeckAssembler({ topic, count, theme });
  const elapsed = () => Math.max(0, now() - started);
  const send = (type, data = {}) => emit(type, { runId: id, t: elapsed(), ...data });
  const running = () => status === 'running';

  function deck() {
    const copy = assembler.deck();
    if (selected) copy.theme = selected;
    copy.count = finalCount || count;
    copy.slides = copy.slides.map(s => completed.has(s.n) ? structuredClone(completed.get(s.n)) : s);
    return copy;
  }
  function finishEdit(changes) {
    if (!editor) return;
    const slides = changes.map(({ n, why, slide }) => ({
      n, why, title: slide.outlineTitle, scene: render(slide, true)
    }));
    for (const { n, slide } of changes) {
      // Keep the assembler's deck-level findings in sync with the published replacements.
      assembler.reset(n);
      const rows = [{ t:'head', title:slide.title, sub:slide.sub, items:slide.plannedItems },
        ...slide.items, { t:'notes', text:slide.notes }];
      for (const row of rows) assembler.push(JSON.stringify(row), { source: 'slide', n });
      assembler.complete(n);
      completed.set(n, slide);
    }
    editor = null;
    send('edit.done', { slides });
  }
  async function startEdit() {
    editor = new AbortController();
    const { signal } = editor;
    send('edit.start');
    try {
      const draft = deck();
      const prompt = buildEditPrompt({ topic, voice, shared, deck: draft });
      const meta = { stage: 'edit', topic, count: finalCount };
      const changes = await revisions(engine, { ...prompt, meta }, signal, draft);
      if (!signal.aborted) finishEdit(changes);
    } catch {
      // Editing is optional. The already finished deck remains available on every failure.
      finishEdit([]);
    }
  }
  function end(result, event, data) {
    clearTimeout(outlineTimer);
    for (const claim of claims.values()) clearTimeout(claim.timer);
    claims.clear();
    writers.clear();
    status = result;
    send(event, data);
    resolveDone({ status });
    if (result !== 'done') controller.abort();
    if (!saved && !host) {
      engine.afterRun?.();
      if (result === 'done' && edit && ['claude', 'codex', 'mock'].includes(engine.name)) void startEdit();
    }
  }
  function fail(code = 'outline-failed') {
    if (!running()) return;
    let message = engineMessage(engine?.name, code);
    if (code === 'limit' && canSave() && [...completed.values()].some(slide => !slide.fallback)) {
      const dir = dataDir ? " --data-dir '" + dataDir.replaceAll("'", "'\\''") + "'" : '';
      message += ' 완성한 장은 자동 저장됩니다. serve --engine host --run ' + id + dir + ' 명령으로 저장본을 다시 여십시오.';
    }
    end('error', 'run.error', { code, message });
  }
  function cancel() {
    if (editor) {
      editor.abort();
      return finishEdit([]);
    }
    if (!running()) return;
    if (!rollback.size) return end('cancelled', 'run.cancelled');
    for (const [n, slide] of rollback) publish(n, slide);
  }
  function watchOutline() {
    clearTimeout(outlineTimer);
    outlineTimer = setTimeout(cancel, leaseMs);
    outlineTimer.unref?.();
  }
  function maybeDone() {
    if (!running() || !sealed || completed.size !== finalCount) return;
    for (const [code, total] of failures) if (total * 2 > finalCount) return fail(code);
    const base = '/api/runs/' + id + '/';
    end('done', 'run.done', {
      elapsedMs: elapsed(), count: finalCount,
      fallbacks: deck().slides.filter(s => s.fallback).map(s => s.n),
      urls: { html: base + 'deck.html', pptx: base + 'deck.pptx', spec: base + 'spec.ndjson' }
    });
  }
  function announce(n) {
    if (!outlined.size) {
      const { title, theme, footer } = deck();
      send('deck.meta', { title, theme, footer });
    }
    const slide = assembler.slide(n);
    outlined.add(n);
    send('outline.line', {
      n, kind: slide.kind, label: KIND_INFO[slide.kind].label, title: plainText(slide.outlineTitle),
      tone: slide.tone, color: WORKER_COLORS[(n - 1) % WORKER_COLORS.length]
    });
  }
  function begin(n) {
    if ((status === 'done' || rollback.size) && completed.has(n)) rollback.set(n, completed.get(n));
    if (status === 'done') {
      status = 'running';
      done = new Promise(resolve => { resolveDone = resolve; });
    }
    if (attempts.has(n)) assembler.reset(n);
    completed.delete(n);
    previous.delete(n);
    const attempt = (attempts.get(n) || 0) + 1;
    attempts.set(n, attempt);
    send('slide.start', { n, attempt });
  }
  function render(slide, complete) {
    const { theme, footer } = assembler.deck();
    return layout(slide, getTheme(selected ?? theme), { footer, count: finalCount || count, complete });
  }
  function patch(n) {
    const scene = render(assembler.slide(n), false);
    send('slide.patch', { n, patch: diffScene(previous.get(n) ?? null, scene) });
    previous.set(n, scene);
  }
  function publish(n, slide) {
    if (!running()) return;
    const scene = render(slide, true);
    rollback.delete(n);
    clearTimeout(claims.get(n)?.timer);
    completed.set(n, slide);
    previous.delete(n);
    send('slide.done', { n, fallback: slide.fallback, scene });
    onSlide?.(deck());
    maybeDone();
  }
  function completeHost(n) {
    if (completed.has(n)) return;
    if (!attempts.has(n)) begin(n);
    const result = assembler.complete(n);
    // Invalid replacement input must not destroy a previously finished slide.
    const accepted = result.ok || result.soft;
    const slide = accepted ? assembler.slide(n) : rollback.get(n) ?? assembler.fallback(n);
    if (accepted && rollback.has(n)) {
      slide.outlineTitle = plainText(slide.title);
      slide.brief = '';
    }
    publish(n, slide);
  }
  function seal(minimum = 1) {
    if (sealed) return;
    clearTimeout(outlineTimer);
    if (!outlined.size) return fail();
    finalCount = Math.max(minimum, ...outlined);
    for (let n = 1; n <= finalCount; n++) {
      if (outlined.has(n)) continue;
      const missing = assembler.fallback(n);
      announce(n);
      begin(n);
      publish(n, missing);
    }
    sealed = true;
    send('outline.done', { count: finalCount });
    maybeDone();
  }

  async function work(n) {
    let reason;
    let failure;
    const { artNames } = hints.get(n);
    for (let attempt = 1; attempt <= 2 && running(); attempt++) {
      begin(n);
      const slide = assembler.slide(n);
      const input = buildSlidePrompt({ topic, deck: deck(), slide, voice, variant, shared,
        ...hints.get(n), retryReason: reason });
      const meta = { stage: 'slide', topic, count, n, kind: slide.kind };
      const error = await stream(engine, { ...input, meta }, controller.signal, line => {
        if (artNames.length) {
          const row = descriptor(line);
          if (row?.t === 'art' && !artNames.includes(row.name)) {
            line = JSON.stringify({ ...row, name: artNames[0] });
          }
        }
        const change = assembler.push(line, { source: 'slide', n });
        if (change.type === 'slide') patch(n);
        return change.type === 'end';
      });
      if (!running()) return;
      if (fatal(error)) return fail(error);
      failure = error;
      if (error === 'tool-blocked') break;
      const result = assembler.complete(n);
      if (!error && (result.ok || result.soft)) return publish(n, assembler.slide(n));
      reason = error || result.reason;
      if (attempt === 1) send('slide.retry', { n, reason });
    }
    if (!running()) return;
    if (failure) failures.set(failure, (failures.get(failure) ?? 0) + 1);
    publish(n, assembler.fallback(n));
  }
  function drain() {
    while (running() && active < concurrency && queue.length) {
      active++;
      void work(queue.shift()).catch(() => fail('failed')).finally(() => {
        active--;
        drain();
      });
    }
  }
  async function outline() {
    let last = -Infinity;
    function partial(line) {
      if (now() - last < 80) return;
      const hint = peekOutlineTitle(line);
      if (hint && hint.n <= count && !outlined.has(hint.n)) {
        last = now();
        send('outline.partial', hint);
      }
    }
    for (let attempt = 1; attempt <= 2 && running(); attempt++) {
      if (attempt === 2) {
        // A deck header without any slides does not bind the next attempt.
        voice = '발표자→청중';
        shared = undefined;
      }
      const input = buildOutlinePrompt({ topic, count, theme, variant, retry: attempt === 2 });
      let thanks = isThanks(topic);
      const meta = { stage: 'outline', topic, count };
      const error = await stream(engine, { ...input, meta }, controller.signal, line => {
        const row = descriptor(line);
        if (thanks && row?.t === 'slide') line = speechLine(row, line, assembler.deck().slides);
        const change = assembler.push(line, { source: 'outline' });
        if (change.type === 'deck') {
          thanks = isThanks(topic, row?.title, row?.voice);
          selected = theme ?? modelTheme(topic, row?.theme);
          // Editorial context stays out of deck files and arrives before the first worker.
          if (typeof row?.voice === 'string') voice = sanitizeText(row.voice, 48) || voice;
          if (variant === 'b' && typeof row?.shared === 'string') shared = sanitizeText(row.shared, LIMITS.lineBytes) || undefined;
          if (variant !== 'b') shared = row?.shared;
        }
        if (change.type === 'outline') {
          const hint = {};
          if (variant === 'b') {
            if (typeof row?.point === 'string') hint.point = sanitizeText(row.point, 40) || undefined;
          } else if (variant === 'c') {
            // These fields belong to the outline, never to the visible slide subtitle.
            const brief = [row?.brief, row?.sub, row?.subtitle, row?.body, row?.point]
              .find(value => typeof value === 'string' && value.trim());
            if (brief) hint.outlineBrief = sanitizeText(brief, LIMITS.brief);
          }
          const slide = assembler.slide(change.n);
          hint.artNames = pickArt({ ...slide, brief: hint.outlineBrief ?? slide.brief, point: hint.point });
          hints.set(change.n, hint);
          announce(change.n);
          queue.push(change.n);
          drain();
        }
        return change.type === 'end';
      }, partial);
      if (!running()) return;
      if (fatal(error) || (error && !outlined.size && (attempt === 2 || error === 'tool-blocked'))) return fail(error);
      if (outlined.size) break;
    }
    if (running()) seal(MIN_SLIDES);
  }

  function push({ source, n, writer }, text, final) {
    const refuse = code => ({ ok: false, code });
    if (!host || !['running', 'done'].includes(status)) return refuse('not-host');
    const size = Buffer.byteLength(text);
    if (size > 256 * 1024 || consumed + size > 2 * 1024 * 1024) return refuse('too-large');
    const time = now();
    const busy = number => {
      const claim = claims.get(number);
      return claim && claim.writer !== writer && time - claim.time < leaseMs;
    };
    if (source === 'slide') {
      if (!Number.isInteger(n) || n < 1 || n > count) return refuse('unknown-slide');
      if (!outlined.has(n)) return refuse(sealed ? 'unknown-slide' : 'no-outline');
      if (busy(n)) return refuse('slide-busy');
    }
    const lines = text.split(/\r?\n/);
    if (lines.at(-1) === '') lines.pop();
    // Check the full combined request before mutating any slide owned by this writer.
    let last = writers.get(writer);
    const targets = lines.map(line => {
      if (source !== 'combined') return source === 'slide' ? n : null;
      const row = descriptor(line);
      if (row?.t === 'slide') last = Number(row.n);
      if (!row?.t || ['slide', 'deck'].includes(row.t)) return null;
      return row.n === undefined ? last : Number(row.n);
    });
    if (targets.some(busy)) return refuse('slide-busy');
    if (!sealed && source !== 'slide') watchOutline();
    consumed += size;
    const result = { ok: true, accepted: 0, skipped: [], unused: [] };
    const claim = number => {
      const prior = claims.get(number);
      clearTimeout(prior?.timer);
      if (!prior || prior.writer !== writer || completed.has(number)) begin(number);
      const owner = { writer, time };
      if (rollback.has(number)) {
        owner.timer = setTimeout(() => {
          if (claims.get(number) !== owner || !rollback.has(number)) return;
          claims.delete(number);
          publish(number, rollback.get(number));
        }, leaseMs);
        owner.timer.unref?.();
      }
      claims.set(number, owner);
    };
    if (source === 'slide' && (lines.length || !final)) claim(n);
    for (const [i, line] of lines.entries()) {
      const target = targets[i];
      const obj = source === 'slide' ? null : descriptor(line);
      let change;
      if (sealed && obj?.t === 'slide') {
        change = { type: 'skip', reason: 'too-many' };
      } else if (source === 'combined' && obj?.t && !['deck', 'slide', 'end'].includes(obj.t) && target == null) {
        change = { type: 'skip', reason: 'unknown-slide' };
      } else if (source === 'combined' && target != null) {
        if (!outlined.has(target)) change = { type: 'skip', reason: 'unknown-slide' };
        else {
          claim(target);
          change = assembler.push(line, { source: 'slide', n: target });
        }
      } else {
        change = assembler.push(line, { source, n });
      }
      if (change.type === 'skip') {
        result.skipped.push({ line: i + 1, reason: change.reason });
        continue;
      }
      result.accepted++;
      if (change.type === 'outline') announce(change.n);
      if (change.type === 'slide') {
        if (change.unusedOmitted) result.unusedOmitted = (result.unusedOmitted ?? 0) + change.unusedOmitted;
        for (const detail of change.unused ?? []) {
          result.unused.push({ line: i + 1, reason: 'unused-text', detail });
        }
        patch(change.n);
      }
      if (change.type === 'end' && change.n != null) completeHost(change.n);
    }
    if (final) {
      for (const [number, owner] of claims) {
        if (owner.writer !== writer) continue;
        completeHost(number);
        claims.delete(number);
      }
      writers.delete(writer);
      if (source !== 'slide') seal();
    } else if (last) writers.set(writer, last);
    return result;
  }
  function finish() {
    if (!host || !running()) return;
    seal();
    for (const n of outlined) completeHost(n);
    claims.clear();
    writers.clear();
  }
  function restore() {
    const { title, footer, theme, lang, slides } = saved;
    assembler.push(JSON.stringify({ t: 'deck', title, footer, theme, lang }), { source: 'combined' });
    for (const s of slides) {
      const { n, kind, tone, brief } = s;
      assembler.push(JSON.stringify({ t: 'slide', n, kind, tone, brief, title: s.outlineTitle || s.title }), { source: 'combined' });
      announce(n);
      begin(n);
      publish(n, s.complete ? structuredClone(s) : assembler.fallback(n));
    }
    seal(saved.count);
  }
  send('run.start', { topic, count, restored: Boolean(saved) });
  if (saved) restore();
  else if (host) watchOutline();
  else void outline().catch(() => fail('failed'));
  return {
    id, get status() { return status; }, get done() { return done; }, get editing() { return Boolean(editor); },
    push, finish, deck,
    cancel
  };
}

/** @param {{engine:Engine,topic:string,count:number,theme?:import('../core/types.mjs').ThemeId,concurrency?:number,emit:(type:string,data:object)=>void,onSlide?:(deck:DeckSpec)=>void,canSave?:()=>boolean,dataDir?:string,edit?:boolean,promptVariant?:string,now?:()=>number}} options
 * @returns {Run} */
export function createRun(options) {
  const topic = sanitizeText(options.topic, LIMITS.topic);
  const count = Math.max(1, Math.min(options.count, MAX_SLIDES));
  const concurrency = Math.max(1, Math.min(options.concurrency || 10, 10));
  return session({ ...options, topic, count, concurrency }, null, options.engine.name === 'host');
}

/** @param {{runId:string,deck:DeckSpec,emit:(type:string,data:object)=>void,hostEditable:boolean}} options @returns {Run} */
export function restoreRun({ runId, deck, emit, hostEditable }) {
  return session({ ...deck, runId, emit }, deck, hostEditable);
}
