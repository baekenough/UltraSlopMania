import { KIND_INFO } from './constants.mjs';
import { plainText } from './text.mjs';

export function createLineSplitter(onLine) {
  let pending = '';
  return {
    push(chunk) {
      const lines = (pending + chunk).split('\n');
      pending = lines.pop();
      for (const line of lines) onLine(line);
    },
    pending: () => pending,
    end() { if (pending) onLine(pending); }
  };
}
export function peekOutlineTitle(line) {
  const match = /"n":(\d+).*"title":"([^"]+)/.exec(line);
  return match ? { n: Number(match[1]), title: match[2] } : null;
}
const skip = reason => ({ type: 'skip', reason });
// Exercise per-line diagnostics without reproducing the core's alias parser.
function itemFields(row) {
  const controls = ['t','n','side','icon','mark','op','accent'];
  const fields = { chip:['text','desc'], node:['label'] }[row.t];
  if (!fields) return [];
  return Object.keys(row).filter(k=>!controls.includes(k) && !fields.includes(k) &&
    typeof row[k]==='string' && row[k].trim());
}
export function createDeckAssembler(options = {}, mode = 'live') {
  const slides = [];
  const find = n => slides.find(s => s.n === n);
  let last;
  let reported = 0;
  const state = { title:options.topic || '', topic:options.topic || '', theme:options.theme || 'harbor',
    count: options.count || 10, footer:'', slides };
  function reset(n) {
    const s = find(n);
    Object.assign(s,{ title:s.outlineTitle, items:[], hasHead:false, warnings:[], art:null, sub:'', complete:false, notes:'', fallback:false });
  }
  function push(line, { source, n: forced }) {
    let row;
    try { row = JSON.parse(line); } catch { return skip('not-json'); }
    const { t } = row;
    if (t === 'deck') {
      state.title = row.title;
      state.theme = options.theme || row.theme || 'harbor';
      state.count = options.count || row.count || state.count;
      state.footer = row.footer || '';
      return { type:'deck' };
    }
    if (source === 'outline' && t === 'end') return { type:'end', n:null };
    const n = source === 'slide' ? forced : row.n ?? last;
    if (t === 'slide') {
      if (n > state.count || find(n)) return skip('too-many');
      const kind = n === 1 ? 'cover' : row.kind || 'statement';
      slides.push({ n, kind, outlineTitle:plainText(row.title), brief:row.brief||'', tone:row.tone || KIND_INFO[kind].tone });
      last = n;
      reset(n);
      return { type:'outline', n };
    }
    const s = find(n);
    if (!s) return skip('unknown-slide');
    if (t === 'end') return { type:'end', n };
    if (t === 'head') Object.assign(s,{ hasHead:true, title:row.title, sub:row.sub, plannedItems:row.items ?? 0 });
    else if (t === 'notes') s.notes = row.text;
    else if (t === 'art') {
      if (mode === 'live' && (s.items.length || s.notes || s.complete)) {
        if (!s.warnings.includes('late-art')) s.warnings.push('late-art');
      } else s.art = row;
    }
    else {
      if (t === 'chip' && row.text?.length > 16) s.warnings.push('truncated', 'truncated:chip.text');
      const extra=itemFields(row);
      const unused=extra.slice(0,Math.min(10,200-reported));
      const unusedOmitted=extra.length-unused.length;
      reported+=unused.length;
      if (extra.length && !s.warnings.includes('unused-text')) s.warnings.push('unused-text');
      for (const key of unused) {
        const field='unused-text:'+t+'.'+key;
        if (!s.warnings.includes(field)) s.warnings.push(field);
      }
      for (const key of extra) delete row[key];
      if (t==='chip') row.desc ??= '';
      s.items.push(row);
      return {type:'slide', n, part:'item', ...(unused.length && {unused:unused.map(k=>t+'.'+k)}),
        ...(unusedOmitted && {unusedOmitted})};
    }
    return { type:'slide', n, part:t };
  }
  function complete(n) {
    const s = find(n);
    s.complete = true;
    const soft = s.kind === 'equation' && /99/.test(s.title);
    const ok = s.hasHead && s.items.length >= KIND_INFO[s.kind].min && !soft;
    if (ok) s.notes ||= s.title;
    if (ok && s.warnings.includes('unused-text')) return {ok:false,soft:true,reason:'unused-text'};
    return { ok, soft, reason:ok ? null : soft ? 'headline-mismatch' : 'empty' };
  }
  function fallback(n) {
    if (!find(n)) push(JSON.stringify({ t:'slide', n, title:state.title }), { source:'combined' });
    reset(n);
    const s = find(n);
    return structuredClone(Object.assign(s, { complete:true, fallback:true, notes:s.title }));
  }
  function finish() {
    for (let n = 1; n <= state.count; n++) {
      const result=find(n) && complete(n);
      if (!result?.ok && !result?.soft) fallback(n);
    }
    const issues = [];
    for (const s of slides) {
      if (slides.some(p => p.n < s.n && p.title === s.title)) {
        issues.push({n:s.n,code:'duplicate-title',detail:'같은 제목입니다.'});
      }
    }
    return structuredClone({...state,issues});
  }
  return { push, complete, reset, fallback, finish, deck:() => structuredClone(state), slide:n => structuredClone(find(n)) };
}
export function parseDeckText(text, options) {
  const a = createDeckAssembler(options, 'file');
  const skipped = [], unused = [];
  let unusedOmitted=0;
  text.trimEnd().split('\n').forEach((row,i) => {
    const ch = a.push(row,{ source:'combined' });
    if (ch.reason) skipped.push({ line:i+1,reason:ch.reason });
    unusedOmitted+=ch.unusedOmitted??0;
    for (const detail of ch.unused ?? []) unused.push({line:i+1,reason:'unused-text',detail});
  });
  return { deck:a.deck().slides.length ? a.finish() : a.deck(), skipped, unused, ...(unusedOmitted && {unusedOmitted}) };
}
export function serializeDeck(deck) {
  const lines = [{ t:'deck', title:deck.title, count:deck.count, theme:deck.theme }];
  for (const s of deck.slides) {
    lines.push({ t:'slide', n:s.n, title:s.outlineTitle, kind:s.kind, brief:s.brief || undefined });
    if (s.hasHead && !s.fallback) lines.push({ t:'head', title:s.title }, ...s.items, { t:'notes', text:s.notes });
    lines.push({ t:'end' });
  }
  return lines.map(v => JSON.stringify(v)).join('\n') + '\n';
}

// Minimal replacement for server tests. Detailed validation belongs to A18.
export function reviseSlide(deck,n,lines) {
  const prior=deck.slides.find(s=>s.n===n);
  if (!prior || prior.fallback) return {ok:false};
  try {
    const rows=lines.map(line=>JSON.parse(line));
    const head=rows.find(r=>r.t==='head'),notes=rows.find(r=>r.t==='notes')?.text;
    const items=rows.filter(r=>!['head','art','notes'].includes(r.t));
    if (items.some(item=>itemFields(item).length)) return {ok:false,reason:'finding'};
    if (!head?.title || !notes || notes===head.title || items.length!==prior.items.length ||
        deck.slides.some(s=>s.n!==n && s.title===head.title) ||
        (prior.title===head.title && prior.notes===notes && !head.sub)) return {ok:false};
    return {ok:true,slide:{...prior,items,notes,brief:'',title:head.title,sub:head.sub||'',outlineTitle:plainText(head.title)}};
  } catch { return {ok:false}; }
}
