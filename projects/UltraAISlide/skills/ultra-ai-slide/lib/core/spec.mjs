import { DEFAULT_SLIDES, MAX_SLIDES, KINDS, KIND_INFO, LIMITS, TONES } from './constants.mjs';
import { familyContext, headingAlignment, plainText, sanitizeText, titleHash } from './text.mjs';
import { layout } from './layout.mjs';
import { validateScene } from './scene.mjs';
import { uncoveredChars } from './measure.mjs';
import { getTheme, THEME_IDS } from './themes.mjs';
import { ART_NAMES, artDecided } from './art.mjs';

/** @typedef {import('./types.mjs').ThemeId} ThemeId */
/** @typedef {import('./types.mjs').DeckSpec} DeckSpec */
/** @typedef {import('./types.mjs').SlideSpec} SlideSpec */
/** @typedef {import('./types.mjs').Change} Change */

const encoder = new TextEncoder();
const tooLong = s => s.length > LIMITS.lineBytes || encoder.encode(s).length > LIMITS.lineBytes;

/** @param {(line:string)=>void} onLine @returns {{push(chunk:string):void, end():void, pending():string}} */
export function createLineSplitter(onLine) {
  let buffer = '';
  let dropping = false;
  function emit() {
    const line = buffer.replace(/\r$/, '');
    onLine(dropping || tooLong(line) ? '' : line);
    dropping = false;
    buffer = '';
  }
  return {
    push(chunk) {
      if (typeof chunk !== 'string') return;
      let start = 0;
      while (start < chunk.length) {
        const at = chunk.indexOf('\n', start);
        const end = at < 0 ? chunk.length : at;
        // One extra UTF-16 unit allows CRLF across chunks. Check exact bytes on emit.
        if (end - start + buffer.length > LIMITS.lineBytes + 1) dropping = true;
        if (!dropping) buffer += chunk.slice(start, end);
        if (at === -1) return;
        emit();
        start = at + 1;
      }
    },
    end() { if (buffer || dropping) emit(); },
    pending() { return dropping || tooLong(buffer) ? '' : buffer; }
  };
}

function strip(line) {
  return line.trim().replace(/^-\s+/, '').replace(/^```(?:ndjson|jsonl?|jsonlines)?\s*/i, '')
    .replace(/```$/, '').trim().replace(/,$/, '').trim();
}

function noteCut(warnings,fieldName) {
  const warning = 'truncated:'+fieldName;
  if (warnings && !warnings.includes(warning)) {
    if (!warnings.includes('truncated')) warnings.push('truncated');
    warnings.push(warning);
  }
}

const flexible = {flow:'node.label',steps:'step.title',compare:'side.title',closing:'chip.text'};
const labelFields = new Set(Object.values(flexible));

function limited(text, cap, warnings, fieldName) {
  if (text.length<=cap || labelFields.has(fieldName)) return text;
  const chars = Array.from(text);
  if (chars.length<=cap) return text;
  noteCut(warnings,fieldName);
  // Never make a different number by shaving the last group off an amount.
  if (fieldName==='term.value') {
    const parsed = amount(text);
    if (parsed && unitSuffix.test(parsed.rest)) {
      const compact = text.replaceAll(' ','');
      if (compact.length<=cap) return compact;
      const digits = compact.replaceAll(',','');
      return digits.length<=cap ? digits : '…';
    }
  }
  // Keep whole orthographic words, including the particle on the last noun.
  // A cut inside an emphasis must not leave unmatched markup.
  let end = cap;
  while (end>0 && !/\s/u.test(chars[end])) end--;
  let prefix = chars.slice(0,end).join('').trimEnd();
  if ((prefix.match(/\*/g)?.length ?? 0)%2) prefix=prefix.slice(0,prefix.lastIndexOf('*')).trimEnd();
  return prefix || '…';
}

// A dot inside a token is data. At a possible sentence boundary, favour
// preserving dates, list numbers, initials, abbreviations and measurements.
const abbreviation = /^(?:[a-z]|(?:[a-z]{1,3}\.)+[a-z]{1,3}|mr|mrs|ms|dr|prof|sr|jr|st|mt|etc|ex|cf|vs|fig|no|vol|ch|pp|ed|dept|inc|co|corp|ltd|approx|est|avg|max|min|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)$/iu;
const unitForm = /^(?:\d+(?:\.\d+)?)?(?:[cmµμk]?m|[mµμk]?g|[dcμm]?l|[kmg]?hz|[kmgt]?b|in|ft|yd|mi|lb|oz|hr|hrs|min|sec|ms|wk|mo|yr|rpm|pt|pcs|sq|deg|°[cf])$/iu;
const address = /:\/\/|www\.|@[\w.-]+\.|\.[a-z]{2,}\//iu;
const fileSuffix = /\.[a-z][a-z0-9]{0,9}\.?["'”’)\]}）〉》」』】*]*$/iu;
const marks = /([.。．?!！？…⋯]+)(["'”’»›>)\]}）］｝〉》」』】〕〗〙〛*]*)/gu;
const singleLine = new Set(['deck.title','deck.footer','deck.topic','say.who','term.value','term.unit','preview']);

function keepDot(stem) {
  if (/[)\]}）］｝〉》」』】〕〗〙〛]$/u.test(stem)) return false;
  const word = stem.slice(stem.lastIndexOf(':')+1).replace(/^["'“‘«‹(\[{（〈《「『【〔〖〘〚*]+|["'”’»›>)\]}）］｝〉》」』】〕〗〙〛*]+$/gu,'');
  return /\d$/u.test(word) || abbreviation.test(word) || unitForm.test(word) ||
    /^[A-Z]{2,5}$/u.test(word) || /(?:^|[^\p{L}])(?:[a-z]\.)+[a-z]$/iu.test(word);
}

// A quoted punctuation character is part of the text, even when the
// closing mark is followed by a space or a Korean particle.
const pairs = new Map(['()', '[]', '{}', '<>', '（）', '［］', '｛｝', '〈〉', '《》', '「」', '『』',
  '【】', '〔〕', '〖〗', '〘〙', '〚〛', '""', "''", '“”', '‘’', '«»', '‹›'].map(pair=>[...pair]));
function literalDot(text, at) {
  let left=at-1, right=at+1;
  while (text[left]===' ' || text[left]==='*') left--;
  while (text[right]===' ' || text[right]==='*') right++;
  return pairs.has(text[left]) && pairs.get(text[left])===text[right];
}

// Recognise products of unit symbols without treating every pair of
// Latin words as a measurement (e.g. a list of software names).
const unitSymbol = /^(?:[qryzafpnµμmcdhkMGTPEZYRQ]?(?:m|g|s|A|K|mol|cd|rad|sr|Hz|N|Pa|J|W|C|V|F|Ω|S|Wb|T|H|lm|lx|Bq|Gy|Sv|kat|L|l|Wh|Ah)|min|h|d|t|bar|atm|eV|cal|ft|lb|lbf|in|°C)$/u;
function unitProduct(left,right) {
  const a=/[a-zA-ZµμΩ°]+(?=[²³]?$)/u.exec(left)?.[0];
  const b=/^[a-zA-ZµμΩ°]+/u.exec(right)?.[0];
  return (unitSymbol.test(a) && unitSymbol.test(b)) ||
    /(?:인|사람)$/u.test(left) && /^(?:초|분|시간|일|주|월|개월|년)/u.test(right);
}

const trimDots = line=>line.replace(/^[·ㆍ ]+|[·ㆍ ]+$/gu,'');
function middleDots(text) {
  if (!/[·ㆍ]/u.test(text)) return text;
  return text.split('\n').map(line=>trimDots(line).replace(/ *[·ㆍ](?: *[·ㆍ])* */gu,(raw,at,source)=>{
    const end=at+raw.length;
    const dot=at+(raw.startsWith(' ') ? 1 : 0);
    if (literalDot(source,dot) || (raw.length===1 && /\d/u.test(source[at-1]) && /\d/u.test(source[end])) ||
        unitProduct(source.slice(0,at),source.slice(end))) return raw;
    return ', ';
  })).join('\n').trim();
}

// Scan one token at a time. Keep punctuation inside the token, and put
// the separator after a closing quote, bracket or emphasis marker.
function sentences(text, name) {
  const notes = name==='notes.text';
  const separator = singleLine.has(name) ? ' ' : '\n';
  return text.replace(/(\S+)(\s*)/gu,(all,word,space,offset)=>{
    if (!/[.。．?!！？…⋯]/u.test(word) || address.test(word)) return all;
    const file = fileSuffix.test(word);
    let boundary = false;
    const clean = word.replace(marks,(raw,mark,close,at)=>{
      const last = at+raw.length===word.length;
      const stop = mark==='.' || mark==='。' || mark==='．';
      if (stop && literalDot(text,offset+at)) return raw;
      const stem = word.slice(0,at);
      // With no intervening space, require an unambiguous Korean ending.
      // Do not separate particles attached to a closing quotation mark.
      if (!last && !close) {
        const joined = !file && /[가-힣]/u.test(word[at+raw.length]) &&
          (/[?!！？]/u.test(mark) || /(?:니다|세요|지요|해요|예요|어요|아요|시오|한다|된다|있다|없다|했다|이다)$/u.test(stem));
        return joined && (stop || notes) ? (stop ? '' : raw)+separator : raw;
      }
      if (mark==='.' && keepDot(stem)) return raw;
      if (last && (stop || notes)) boundary = true;
      return stop ? close : raw;
    });
    return clean + (boundary && space===' ' ? separator : space);
  }).replace(/ *\n */g,'\n').replace(/ +/g,' ').trim();
}

function cleanText(value, name) {
  if (typeof value==='string' && name!=='head.title') value=value.replaceAll('*','');
  if (!name) return sanitizeText(value,Infinity);
  const single = singleLine.has(name) || name==='slide.brief';
  const lines = typeof value==='string' ? value.split(/\r\n|[\n\r\u2028\u2029]/u) : [value];
  // Strip line-edge bullets before flattening a single-line field. A
  // sentence break may create another edge, handled by middleDots().
  const text = lines.map(line=>trimDots(sanitizeText(line,Infinity))).join(single ? ' ' : '\n').trim();
  const clean = single ? text.replace(/ +/g,' ') : text;
  return middleDots(name==='slide.brief' ? clean : sentences(clean,name));
}

function string(value, cap, warnings, name) {
  return limited(cleanText(value,name),cap,warnings,name);
}

function field(obj, key, cap = LIMITS.label, warnings, name) {
  for (const k of [key, 'text', 'title', 'label', 'name']) {
    const text = cleanText(obj[k],name);
    if (text && (name!=='head.title' || plainText(text))) return limited(text,cap,warnings,name);
  }
  return '';
}

function int(value) {
  return typeof value === 'string' && /^\d+$/.test(value) ? Number(value) :
    Number.isInteger(value) ? value : null;
}

/** @param {string} partialLine @returns {{n:number, title:string}|null} */
export function peekOutlineTitle(partialLine) {
  if (typeof partialLine !== 'string' || tooLong(partialLine)) return null;
  const line = strip(partialLine);
  if (!/^\{/.test(line) || !/"t"\s*:\s*"slide"/.test(line)) return null;
  const n = Number(/"n"\s*:\s*"?(\d+)"?(?=\s*[,}])/.exec(line)?.[1]);
  if (!(n >= 1 && n <= MAX_SLIDES)) return null;
  const content = /"title"\s*:\s*"((?:[^"\\]|\\(?:u[\da-fA-F]{4}|["\\/bfnrt]))*)/.exec(line);
  if (!content) return null;
  try {
    const title = string(JSON.parse('"' + content[1] + '"'), LIMITS.title,undefined,'preview');
    return title ? { n, title } : null;
  } catch {
    return null; // Partial JSON may still contain raw control characters.
  }
}

const operators = new Map([['-', '−'], ['*', '×'], ['x', '×'], ['X', '×'], ['/', '÷']]);
const kinds = ['steps', 'compare', 'statement', 'flow', 'checklist'];
const common = ['head', 'notes', 'art', 'end'];
const itemTypes = ['item', 'side', ...KINDS.map(kind => KIND_INFO[kind].itemType).filter(Boolean)];
const skip = (reason, n) => n == null ? { type: 'skip', reason } : { type: 'skip', reason, n };
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
const nextTone = tone => TONES[(TONES.indexOf(tone) + 1) % TONES.length];
const countKind = (slides, kind) => slides.filter(s => s.kind === kind).length;

// The accepted deck title is available before the first body line and is
// saved verbatim. Salt the other kinds independently; a following statement
// faces the opening illustration and uses its other drawing.
function variantFor(title, kind, previous) {
  let hash = titleHash(title);
  const cover = ((hash ^ (hash >>> 16)) >>> 3)%3;
  for (const ch of kind) hash = Math.imul(hash ^ ch.codePointAt(0),16777619);
  const seed = kind==='cover' ? cover : kind==='statement' ? 1-cover%2 : hash >>> 31;
  return (seed + countKind(previous,kind)) % (kind==='cover' ? 3 : 2);
}

function outline(n, obj, previous, source, deckTitle) {
  let kind = n === 1 ? 'cover' : KINDS.includes(obj.kind) ? obj.kind : 'statement';
  const warnings = [];
  const last = previous.at(-1);
  if (source === 'outline' && last?.kind === kind) {
    kind = kinds.filter(k => k !== kind).sort((a,b) => countKind(previous,a) - countKind(previous,b))[0];
    warnings.push('kind-changed');
  }
  const info = KIND_INFO[kind];
  const explicit = TONES.includes(obj.tone);
  let tone = explicit ? obj.tone : info.tone;
  if (last?.tone === tone && (!explicit || previous.at(-2)?.tone === tone)) tone = nextTone(tone);
  const title = field(obj, 'title', LIMITS.title,warnings,'slide.title');
  const locked = deckTitle || cleanText(title,'deck.title');
  const family = familyContext(locked);
  return {
    ...(family && { family }),
    headingAlign: headingAlignment(locked),
    n, kind, variant: variantFor(locked,kind,previous), tone, outlineTitle: title,
    brief: string(obj.brief,LIMITS.brief,warnings,'slide.brief'), title, sub: '', plannedItems: info.defaultItems,
    items: [], art: null, notes: '', hasHead: false, complete: false, fallback: false, warnings
  };
}

// The geometry is independent of the palette. Ask the layout itself which
// labels need shortening, including when a new head changes the available
// space. Retain the source for reflow and for the scene diagnostic.
function checkLabels(s, appending, droppedChips) {
  const name = flexible[s.kind];
  if (!name || !s.items.length) return;
  const [type,key] = name.split('.');
  const items = s.items.filter(item=>item.t===type);
  // A revised head can restore a retained label, but not a dropped action.
  if (!droppedChips.has(s.n)) s.warnings = withoutField(s.warnings,name);
  if (!items.some(item=>item[key].length>Math.floor((LIMITS[key] ?? LIMITS.chip)*2/3) ||
      (type==='chip' && item.desc?.length>32))) return;
  const scene = layout(s,getTheme(),{complete:true});
  for (const issue of scene.issues) {
    if (issue.code!=='truncated' || !issue.id.startsWith('item-')) continue;
    if (type==='chip' && issue.id.endsWith('.desc')) noteCut(s.warnings,'chip.desc');
    if (!issue.id.endsWith('.'+key)) continue;
    noteCut(s.warnings,name);
    const i = Number(issue.id.split('.')[0].slice(5))-1;
    const item = type==='side' ? items.find(it=>it.side===(i ? 'right':'left')) : items[i];
    const element = scene.elements.find(el=>el.id===issue.id);
    const visible = element?.lines.map(line=>line.runs.map(run=>run.text).join('')).join(' ') ?? '…';
    if (type==='chip' && visible==='…') {
      droppedChips.add(s.n);
      // A surplus chip can narrow the final slots. Never evict an action
      // already on screen to admit a later, unannounced one.
      if (appending && items.length>s.plannedItems && item!==items.at(-1)) {
        s.items.pop();
        break;
      }
      s.items.splice(s.items.indexOf(item),1);
    }
    // Normalizing aliases can add keys to a line near the byte limit.
    else if (tooLong(JSON.stringify(item))) item[key]=visible;
  }
}

// Reserve each known field for its own role before considering aliases.
// Report unclaimed text on every input line, even if another line already
// produced the same slide warning. Never copy a value into diagnostics.
const controls = new Set(['t','n','side','icon','mark','op','accent']);
function hasText(value) {
  const stack=[value];
  while (stack.length) {
    const v=stack.pop();
    if (typeof v==='number' || (typeof v==='string' && v.trim())) return true;
    if (v && typeof v==='object') stack.push(...Object.values(v));
  }
  return false;
}

// Bound diagnostics at the source, before either the live or file consumer
// collects them. Omitted fields still count, but need no name allocation.
function unusedLine(reported=0) {
  return { limit:Math.min(10,200-reported), fields:[], omitted:0 };
}

const prose = new Set(['title','text','heading','label','desc','description','sub','value','unit','note']);
function textFields(obj,t,warnings) {
  const used = new Set();
  function take(key,cap,aliases=[]){
    const name = t+'.'+key;
    for (const k of [key,...aliases]) {
      if (used.has(k)) continue;
      const text = cleanText(obj[k],name);
      if (!text || (name==='head.title' && !plainText(text))) continue;
      used.add(k);
      return limited(text,cap,warnings,name);
    }
    return '';
  }
  function report(line) {
    const item = !common.includes(t);
    for (const k of Object.keys(obj)) {
      if ((item ? controls.has(k) : !prose.has(k)) || used.has(k) || !hasText(obj[k])) continue;
      if (!line.fields.length && !line.omitted && !warnings.includes('unused-text')) warnings.push('unused-text');
      if (line.fields.length >= line.limit) {
        line.omitted++;
        continue;
      }
      const field = t+'.'+(sanitizeText(k,40) || '?');
      const key = 'unused-text:'+field;
      if (!warnings.includes(key)) warnings.push(key);
      line.fields.push(field);
    }
  }
  return {take,report};
}

function appendItem(s, obj, info, unused) {
  const t = obj.t === 'item' ? info.itemType : obj.t;
  if (!t || (t !== info.itemType && !(s.kind === 'compare' && t === 'side'))) return 'wrong-kind';
  const items = s.items;
  const same = items.filter(item => item.t === t);
  const side = ['left','right'].includes(obj.side) ? obj.side :
    t === 'say' ? (same.length % 2 ? 'right' : 'left') :
    t === 'side' ? (same.some(i => i.side === 'left') ? 'right' : 'left') :
    items.findLast(i => i.t === 'side')?.side ?? 'left';
  if (same.filter(i => s.kind !== 'compare' || i.side === side).length >= (t === 'side' ? 1 : info.max)) {
    return 'too-many';
  }
  const icon = string(obj.icon, 64) || 'circle';
  // A later side must never recolour a panel already on screen.
  const accent = t==='side' ? !same.some(i=>i.accent) &&
    (obj.accent===undefined ? side==='right' : obj.accent===true) : obj.accent===true;
  const warnings = s.warnings;
  const {take,report} = textFields(obj,t,warnings);
  const key = t==='term' ? 'value' : ['say','point','chip'].includes(t) ? 'text' :
    ['step','check','side'].includes(t) ? 'title' : 'label';
  // For a named row, a separate text can explain the heading. A term's
  // caption, by contrast, must not accidentally become its numeric value.
  const row = t==='step' || t==='check' || t==='moment';
  const aliases = t==='term' ? ['text','title','name'] :
    row ? ['title','label','name','heading','text','value'] : ['text','title','label','name','heading','value'];
  const main = take(key,key==='text' ? LIMITS[t] : LIMITS[key],aliases);
  if (!main) return 'missing-text';
  const description = ()=>take('desc',LIMITS.desc,['description','sub','detail','explanation','text']);
  switch (t) {
    case 'say': items.push({ t, who:take('who',LIMITS.who,['speaker']),side,text:main }); break;
    case 'node': items.push({ t,icon,label:main,accent }); break;
    case 'term': {
      const raw = operators.get(obj.op) ?? obj.op;
      const op = !same.length ? '' : ['+', '−', '×', '÷', '=', '≈', '→'].includes(raw) ? raw : '→';
      items.push({ t,op,value:main,unit:take('unit',LIMITS.unit),
        label:take('label',LIMITS.label,['title','text','name','heading','desc','description','sub']),accent });
      break;
    }
    case 'side': {
      const mark = ['check','x','dot'].includes(obj.mark) ? obj.mark : 'dot';
      items.push({ t,side,title:main,icon,mark,accent });
      break;
    }
    case 'point': items.push({ t,side,text:main }); break;
    case 'check': case 'step': {
      const flag = t==='check' || typeof obj.accent==='boolean';
      items.push({ t,icon,title:main,desc:description(),...(flag && {accent:accent && !same.some(i=>i.accent)}) });
      break;
    }
    case 'moment': items.push({ t,label:main,desc:description(),icon,accent }); break;
    case 'chip': items.push({ t,icon,text:main,desc:description() }); break;
  }
  report(unused);
  return null;
}

// Shared by the stream parser and the editor. Only the stream handles
// explicit pictures and completion markers.
function acceptBody(s,obj,droppedChips,unused=unusedLine()) {
  const {t}=obj;
  const info = KIND_INFO[s.kind];
  if (t === 'head') {
    const warnings = withoutField(s.warnings,'head.');
    const {take,report} = textFields(obj,t,warnings);
    const title = take('title',LIMITS.title,['text','label','name','heading']);
    if (!title) return 'missing-text';
    s.title = title;
    s.warnings = warnings;
    s.sub = take('sub',LIMITS.sub,['desc','description','text']);
    report(unused);
    s.plannedItems = clamp(int(obj.items) ?? info.defaultItems, info.min, info.max);
    s.hasHead = true;
  } else if (t === 'notes') {
    const warnings = withoutField(s.warnings,'notes.text');
    const {take,report} = textFields(obj,t,warnings);
    const notes = take('text',LIMITS.notes,['note','title','label','name','desc','description']);
    if (!notes) return 'missing-text';
    s.warnings = warnings;
    s.notes = notes;
    report(unused);
  } else {
    const error = appendItem(s, obj, info,unused);
    if (error) return error;
  }
  if (t==='head' || !common.includes(t)) checkLabels(s,t!=='head',droppedChips);
  return null;
}

// The same scanner reads term values and the numbers embedded in prose.
// A following group belongs to this amount only after a scale, as in
// "1억 2,000만". The final group's place is the precision of an estimate.
const unitSuffix = /^[\s\p{L}%％₩$€¥°/²³·]*$/u;
const scales = { '':1, 만:1e4, 억:1e8 };
function amount(source) {
  const prefix = /^(약\s*)?([+−-]?)\s*/u.exec(source);
  let rest = source.slice(prefix[0].length);
  let value = 0, place = 0, previous = Infinity;
  while (rest) {
    const part = /^((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)(?:\s*(천)(?:\s*(\d{1,3}(?:\.\d+)?)(?![\d,]))?)?(?:\s*(만(?!큼|에)|억))?/u.exec(rest);
    if (!part) break;
    // In "2천500만" the major unit applies to the whole group, not just 500.
    const [,digits,thousands,tail,major] = part;
    const scale = scales[major ?? ''];
    if (scale>=previous) break;
    const coefficient = Number(digits.replaceAll(',',''))*(thousands ? 1000 : 1)+Number(tail ?? 0);
    value += coefficient*scale;
    const decimals = (tail ?? digits).split('.')[1]?.length ?? 0;
    place = scale*(thousands && !tail ? 1000 : 1)*10**-decimals;
    previous = scale;
    rest = rest.slice(part[0].length);
    if (scale===1 || !/^\s*\d/u.test(rest)) break;
    rest = rest.trimStart();
  }
  if (!place) return null;
  return { value:/[-−]/.test(prefix[2]) ? -value : value,
    error:prefix[1] ? place/2 : 0, rest };
}

// Read a unit after the numeric scale. Korean 만 and 억 have already
// been applied by amount(), including when the scale came from term.unit.
const units = new Map();
for (const [family,base,aliases] of [
  ['calendar',12,'년 year years yr'], ['calendar',1,'개월 달 월 month months'],
  ['time',604800,'주 주일 week weeks wk'], ['time',86400,'일 day days'],
  ['time',3600,'시간 hour hours hr h'], ['time',60,'분 minute minutes min'],
  ['time',1,'초 second seconds sec s'], ['money',1,'원 ₩ krw'],
  ['mass',1000,'kg 킬로그램'], ['mass',1,'g 그램'],
  ['distance',1000,'km 킬로미터'], ['distance',1,'m 미터'],
  ['ratio',0.01,'% ％ 퍼센트'], ['ratio',1,'배']
]) {
  for (const alias of aliases.split(' ')) units.set(alias,{family,base});
}
const unitNames = [...units.keys()].sort((a,b)=>b.length-a.length);

function quantity(parsed, headline = false) {
  const rest = parsed.rest.trim().toLowerCase();
  const name = headline ? unitNames.find(u=>rest.startsWith(u) && !/^[a-z/]/.test(rest.slice(u.length))) : rest;
  const {family,base} = units.get(name) ?? {family:name,base:1};
  const factor = family==='ratio' ? base : 1;
  return { display:parsed, family, base, value:parsed.value*factor, error:parsed.error*factor,
    scaled:{value:parsed.value*base,error:parsed.error*base} };
}

function termAmount(item) {
  const source = (item.value+' '+item.unit).trim();
  const parsed = amount(source);
  // A suffix can name a unit, but a second number or expression is not a unit.
  if (!parsed || !unitSuffix.test(parsed.rest)) return null;
  return quantity(parsed);
}

function headlineNumbers(title) {
  let rest = plainText(title);
  const result = [];
  while (rest) {
    const start = rest.search(/(?:약\s*)?[+−-]?\s*(?:\d|\.\d)/u);
    if (start<0) break;
    const source = rest.slice(start);
    const parsed = amount(source);
    if (!parsed) break;
    result.push({...parsed,raw:source.slice(0,source.length-parsed.rest.length).trim()});
    rest = parsed.rest;
  }
  return result;
}

// Carry rounding uncertainty through operands as well as the displayed result.
function combine(a, op, b) {
  if (op==='+' || op==='−') {
    return { value:a.value+(op==='+' ? b.value : -b.value), error:a.error+b.error };
  }
  if (op==='×') return { value:a.value*b.value,
    error:Math.abs(a.value)*b.error+Math.abs(b.value)*a.error+a.error*b.error };
  const value = a.value/b.value;
  const denominator = Math.abs(b.value)-b.error;
  return { value, error:denominator>0 ? (a.error+Math.abs(value)*b.error)/denominator : 0 };
}

function matches(a,b,relative = 0) {
  const tolerance = Math.max(Math.abs(a.value)*relative,a.error+b.error)+1e-10;
  return Number.isFinite(a.value) && Math.abs(a.value-b.value)<=tolerance;
}

// Preserve multiplication and division precedence in each equality.
function evaluate(terms,items,start) {
  const zero={value:0,error:0};
  let sum=zero, product=terms[0];
  for (let i=1;i<terms.length;i++) {
    const op=items[start+i].op;
    const next=terms[i];
    if (op==='×' || op==='÷') product=combine(product,op,next);
    else {
      sum=combine(sum,'+',product);
      product=op==='+' ? next : combine(zero,'−',next);
    }
  }
  return combine(sum,'+',product);
}

function checkResult(terms,items,start,result,tolerance) {
  const written = evaluate(terms,items,start);
  if (!Number.isFinite(written.value)) return 'equation-mismatch';
  const matchesWritten = matches(written,result,tolerance);
  const related = t=>t.family===result.family;
  if (!terms.some(related)) {
    // A unitless price total or a change of measure may be intentional.
    // Check the numbers anyway, including ratios where the units cancel.
    if (matchesWritten) return null;
    if ((!result.family || result.family==='ratio') && terms.length===2 &&
        items[start+1].op==='÷' && terms[0].family===terms[1].family &&
        matches(combine(terms[0].scaled,'÷',terms[1].scaled),result,tolerance)) return null;
    return 'unit-mismatch';
  }
  // An explicit factor can already express the conversion (30 years × 12).
  // Addition and subtraction require a common scale even if the digits add up.
  const product = terms.length>1 && terms.slice(1).every((_,i)=>['×','÷'].includes(items[start+i+1].op));
  if (product && matchesWritten) return null;
  // Convert only the result's family to its displayed unit. Counters and
  // unrelated factors retain their value. Money and ratios are already scaled.
  const converted = terms.map(t=>{
    if (!related(t) || t.base===result.base || t.family==='ratio') return t;
    return {value:t.scaled.value/result.base,error:t.scaled.error/result.base};
  });
  return matches(evaluate(converted,items,start),result,tolerance) ? null : 'equation-mismatch';
}

// Keep unit bases out of the equation's figure check, but keep them in
// the duplicate-title fingerprint. A plain count, price or percent is data.
const unitBasis = /^\s*(?:(?:개월|달(?!러)|주일)|(?:인|명|사람|개|건|장|번|회|곳|대|권|병|팀|가구|계정|좌석|시간|분|초|일|주|년|월|km|m|kg|g)\s*(?:당|마다|기준|씩))/iu;
const percentage = /^\s*(?:[%％]|퍼센트)/u;

function timeOrder(label) {
  if (/(?:^|\s)(?:전|이전|기존|변경전|인상전)(?:\s|$)/u.test(label)) return -1;
  if (/(?:^|\s)(?:후|이후|변경후|인상후)(?:\s|$)/u.test(label)) return 1;
  return 0;
}

function explainsPercent(num,items,values) {
  if (!percentage.test(num.rest)) return false;
  // A derived change may be rounded to the last printed digit. A sign
  // or a stated direction constrains it; "22% 감소" is a negative change.
  const places = num.raw.split('.')[1]?.length ?? 0;
  const magnitude = Math.abs(num.value);
  const precision = 0.5 * 10**-places;
  const suffix = num.rest.replace(percentage,'').trimStart();
  const falling = /^(?:감소|하락|줄|줍|내려|낮아|떨어)/u.test(suffix);
  const rising = /^(?:증가|상승|늘|올라|오르|높아)/u.test(suffix);
  for (let i=0;i<values.length;i++) for (let j=i+1;j<values.length;j++) {
    const a=values[i], b=values[j];
    if (!a || !b || a.family!==b.family) continue;
    // In a difference, "after - before" can put the baseline second.
    // Only explicit labels on both terms can reverse the written order.
    const reversed = timeOrder(items[i].label)===1 && timeOrder(items[j].label)===-1;
    const [first,last] = reversed ? [b.scaled,a.scaled] : [a.scaled,b.scaled];
    if (Math.abs(first.value)<=first.error) continue;
    const ratio = combine(last,'÷',first);
    const change = (ratio.value-1)*100;
    if ((falling || num.value<0) && change>0) continue;
    if ((rising || num.raw.includes('+')) && change<0) continue;
    if (matches({value:Math.abs(change),error:ratio.error*100},{value:magnitude,error:precision})) return true;
  }
  return false;
}

const equationWarnings = new Map([
  ['non-numeric-result','계산식에 숫자와 문구가 섞여 있습니다. 각 항과 결과가 수치인지 확인하십시오.'],
  ['unit-mismatch','계산 결과의 단위가 각 항의 단위와 다르고 값도 맞지 않습니다. 수치와 단위를 확인하십시오.']
]);

function equation(items, title) {
  const values = items.map(termAmount);
  const mixed = values.some(Boolean) && !values.every(Boolean);
  let uncertain = false;
  let start = 0;
  for (let i=1;i<values.length;i++) {
    const {op} = items[i];
    if (op==='→') { start=i; continue; }
    if (op==='÷' && values[i]?.value===0) return 'equation-mismatch';
    if (op!=='=' && op!=='≈') continue;
    const terms = values.slice(start,i);
    const result = values[i];
    // A trailing word must not hide an earlier incorrect numeric equality.
    if (result && terms.every(Boolean)) {
      const reason = checkResult(terms,items,start,result,op==='=' ? 0.01 : 0.05);
      if (reason==='equation-mismatch') return reason;
      if (reason==='unit-mismatch') uncertain=true;
    }
    start=i;
  }
  if (mixed) return 'non-numeric-result';
  if (uncertain) return 'unit-mismatch';
  const mismatch = headlineNumbers(title).some(num=>{
    if (num.raw==='1' && unitBasis.test(num.rest)) return false;
    const q=quantity(num,true);
    const direct = values.some(v=>v && (matches(v.display,num) ||
      (q.family && q.family===v.family && matches(v.scaled,q.scaled))));
    return !direct && !explainsPercent(num,items,values);
  });
  return mismatch ? 'headline-mismatch' : null;
}

function problem(s) {
  if (!s || (!s.fallback && !s.hasHead && !s.items.length && !s.art && !s.notes &&
      !s.warnings.includes('truncated:chip.text'))) return 'empty';
  if (s.kind === 'compare') {
    for (const side of ['left', 'right']) {
      const items = s.items.filter(i => i.side === side);
      if (!items.some(i => i.t === 'side') || !items.some(i => i.t === 'point')) return 'too-few-items';
    }
  } else if (s.items.length < KIND_INFO[s.kind].min) return 'too-few-items';
  return s.kind === 'equation' ? equation(s.items, s.title) : null;
}

function completeSlide(s) {
  const reason = problem(s);
  const soft = reason==='headline-mismatch' || equationWarnings.has(reason);
  if (s) {
    s.complete = true;
    s.warnings = s.warnings.filter(w=>!equationWarnings.has(w));
    if (equationWarnings.has(reason)) s.warnings.push(reason);
    if (!reason || soft) {
      s.notes ||= cleanText([s.title,s.sub].filter(Boolean).join('\n'),'notes.text');
    }
  }
  if (!reason) {
    const warning = ['truncated','unused-text','late-art'].find(code=>s.warnings.includes(code));
    if (warning) return {ok:false,soft:true,reason:warning};
  }
  return { ok: !reason, soft, reason };
}

// Compare the words on screen, ignoring emphasis, case, spacing and punctuation.
// Only long enough titles admit edits. Keep changed numbers and signs distinct.
function similarTitle(a,b) {
  if (a.figures!==b.figures) return false;
  if (a.text===b.text) return true;
  const x=a.text, y=b.text;
  const limit=Math.min(3,Math.floor(Math.max(x.length,y.length)/8));
  if (!limit || Math.abs(x.length-y.length)>limit) return false;
  const distance=Array.from({length:y.length+1},(_,j)=>j);
  for (let i=1;i<=x.length;i++) {
    let diagonal=distance[0];
    distance[0]=i;
    let best=i;
    for (let j=1;j<=y.length;j++) {
      const previous=distance[j];
      distance[j]=Math.min(previous+1,distance[j-1]+1,diagonal+(x[i-1]===y[j-1] ? 0 : 1));
      diagonal=previous;
      best=Math.min(best,distance[j]);
    }
    if (best>limit) return false;
  }
  return true;
}

// Forget warnings for a field replaced by a later head or notes line.
function withoutField(warnings, name) {
  const replaced = name==='head.' || name==='notes.text';
  const source = name.split('.')[0];
  const kept = warnings.filter(w=>!w.startsWith('truncated:'+name) &&
    !(replaced && w.startsWith('unused-text:'+source+'.')));
  // After the report limit, an unrelated item may have only the general warning.
  if (replaced && warnings.some(w=>w.startsWith('unused-text:'+source+'.')) &&
      !kept.some(w=>w.startsWith('unused-text:')) && kept.includes('unused-text'))
    kept.splice(kept.indexOf('unused-text'),1);
  return kept.some(w=>w.startsWith('truncated:')) ? kept : kept.filter(w=>w!=='truncated');
}

function titleKey(value) {
  const title=plainText(value).normalize('NFKC').toLowerCase();
  const text=title.replace(/[^\p{L}\p{N}]/gu,'');
  const figures=headlineNumbers(title).map(num=>num.value+(/^\s*%/.test(num.rest) ? '%' : '')).join('|');
  return {text,figures};
}

// Recompute on each public snapshot. A retry, replacement or renumbering must
// never leave stale slide numbers behind. No parser diagnostics enter NDJSON.
function withIssues(deck) {
  const previous = [];
  deck.issues = [];
  for (const s of deck.slides) {
    if (s.fallback || (!s.hasHead && !s.complete)) continue;
    for (const code of s.warnings) {
      if (equationWarnings.has(code)) deck.issues.push({code,n:s.n,detail:equationWarnings.get(code)});
    }
    const candidate = {...titleKey(s.title),n:s.n};
    if (!candidate.text) continue;
    const match = previous.find(other=>similarTitle(other,candidate));
    if (match) deck.issues.push({code:'duplicate-title',n:s.n,detail:match.n+'장과 '+s.n+'장의 제목이 같거나 매우 비슷합니다.'});
    previous.push(candidate);
  }
  return deck;
}

// Require equality for sentence reuse. As for headline similarity, keep
// signs, decimal places and percentages significant in the figure key.
function audienceFields(slide) {
  const fields = [slide.title,slide.sub,slide.notes];
  for (const item of slide.items) {
    fields.push(item.who,item.text,item.title,item.label,item.desc,item.value,item.unit);
  }
  return fields.filter(Boolean);
}

function sentenceKeys(slide) {
  const keys = new Set();
  for (const field of audienceFields(slide)) {
    const parts=sentences(field,'notes.text').split('\n');
    // An explicit line break on screen can be inside a single sentence.
    // Notes contain one sentence per line.
    if (field!==slide.notes && field.includes('\n')) parts.push(field);
    for (const line of parts) {
      const {text,figures} = titleKey(line);
      if (Array.from(text).length>=12) keys.add(text+'|'+figures);
    }
  }
  return keys;
}

function introducesRepetition(deck,original,slide) {
  const added = sentenceKeys(slide);
  for (const key of sentenceKeys(original)) added.delete(key);
  if (!added.size) return false;
  return deck.slides.some(other=>other.n!==slide.n &&
    [...sentenceKeys(other)].some(key=>added.has(key)));
}

function badCharacters(slide) {
  return new Set(uncoveredChars(audienceFields(slide).join('\n')));
}

function sameItemCounts(original,slide) {
  if (original.items.length!==slide.items.length) return false;
  if (slide.kind!=='compare') return true;
  for (const side of ['left','right']) {
    const count = s=>s.items.filter(i=>i.t==='point' && i.side===side).length;
    if (count(original)!==count(slide)) return false;
  }
  return true;
}

function newFinding(deck,original,slide,status) {
  if (!status.ok && !status.soft) return true;
  if (status.reason==='headline-mismatch' && problem(original)!==status.reason) return true;
  if (slide.warnings.some(w=>!original.warnings.includes(w))) return true;
  // The duplicate may be reported on a later slide. Compare pairs against
  // the current slide list, not deck.issues from before a preceding fix.
  const before=titleKey(original.title), after=titleKey(slide.title);
  return deck.slides.some(other=>{
    if (other.n===slide.n || other.fallback) return false;
    const key=titleKey(other.title);
    return key.text && similarTitle(key,after) && !similarTitle(key,before);
  });
}

/**
 * Check one edit against the current finished deck. No state is committed.
 * @param {DeckSpec} deck
 * @param {number} n
 * @param {string[]} lines Body lines only, without fix and end.
 * @returns {{ok:true, slide:SlideSpec}|{ok:false, reason:'unknown-slide'|'fallback'|'skipped-line'|'missing-head'|'missing-notes'|'item-count'|'finding'|'character'|'repeated'|'notes'|'unchanged'}}
 */
export function reviseSlide(deck,n,lines) {
  const original=deck.slides.find(s=>s.n===n);
  if (!original) return {ok:false,reason:'unknown-slide'};
  if (original.fallback) return {ok:false,reason:'fallback'};
  if (!Array.isArray(lines)) return {ok:false,reason:'skipped-line'};
  const slide={...original,art:structuredClone(original.art),brief:'',title:'',sub:'',
    hasHead:false,complete:false,items:[],notes:'',warnings:[]};
  const droppedChips=new Set();
  for (const line of lines) {
    if (typeof line!=='string' || tooLong(line)) return {ok:false,reason:'skipped-line'};
    let obj;
    try { obj=JSON.parse(strip(line)); }
    catch { return {ok:false,reason:'skipped-line'}; }
    if (obj?.t==='art') continue;
    if (obj?.t!=='head' && obj?.t!=='notes' && !itemTypes.includes(obj?.t)) return {ok:false,reason:'skipped-line'};
    // An announcement cannot rearrange the existing slide. Verify the
    // number of actual items, including the two sides, after parsing.
    if (obj.t==='head') obj.items=original.plannedItems;
    const index=slide.items.length;
    if (acceptBody(slide,obj,droppedChips)) return {ok:false,reason:'skipped-line'};
    const item=slide.items[index];
    if (item && 'icon' in item && !string(obj.icon,64)) {
      const prior=item.t==='side' ? original.items.find(i=>i.t==='side' && i.side===item.side) : original.items[index];
      if (prior?.icon) item.icon=prior.icon;
    }
  }
  if (!slide.hasHead) return {ok:false,reason:'missing-head'};
  if (!slide.notes) return {ok:false,reason:'missing-notes'};
  if (!sameItemCounts(original,slide)) return {ok:false,reason:'item-count'};
  slide.outlineTitle=plainText(slide.title);
  const existing=badCharacters(original);
  for (const ch of badCharacters(slide)) if (!existing.has(ch)) return {ok:false,reason:'character'};
  const status=completeSlide(slide);
  if (newFinding(deck,original,slide,status)) return {ok:false,reason:'finding'};
  const theme=getTheme(deck.theme);
  const context={footer:deck.footer,count:deck.count,complete:true};
  const before=layout(original,theme,context), after=layout(slide,theme,context);
  if (validateScene(after).length || after.issues.some(issue=>
    !before.issues.some(old=>old.code===issue.code && old.id===issue.id))) return {ok:false,reason:'finding'};
  if (introducesRepetition(deck,original,slide)) return {ok:false,reason:'repeated'};
  const notes=titleKey(slide.notes), title=titleKey(slide.title);
  if (notes.text===title.text && notes.figures===title.figures) return {ok:false,reason:'notes'};
  if (after.notes===before.notes && JSON.stringify(after.elements)===JSON.stringify(before.elements)) {
    return {ok:false,reason:'unchanged'};
  }
  return {ok:true,slide};
}

function replacement(s, previous, deckTitle) {
  const kind = ['cover','closing'].includes(s.kind) ? s.kind : 'statement';
  return { ...s, kind, variant: variantFor(deckTitle,kind,previous), plannedItems: KIND_INFO[kind].defaultItems,
    title: s.outlineTitle, sub: '', items: [], art: null, notes: cleanText(s.outlineTitle,'notes.text'),
    hasHead: false, complete: true, fallback: true };
}

/**
 * @typedef {Object} DeckAssembler
 * @property {(line:string,ctx:{source:'outline'|'slide'|'combined',n?:number})=>Change} push
 * @property {(n:number)=>{ok:boolean,soft:boolean,reason:string|null}} complete
 * @property {(n:number)=>void} reset
 * @property {(n:number)=>SlideSpec} fallback
 * @property {(n:number)=>SlideSpec|null} slide
 * @property {()=>DeckSpec} deck
 * @property {(options?:{truncate?:boolean})=>DeckSpec} finish
 */

/** @param {{topic?:string,count?:number,theme?:ThemeId}} [options] @returns {DeckAssembler} */
export function createDeckAssembler(options = {}) {
  return createAssembler(options, 'live');
}

// Combined lines can also be streamed. Only a complete file has no picture
// on screen to protect, so accept its art in place and preserve line numbers.
/** @param {{topic?:string,count?:number,theme?:ThemeId}} options @param {'live'|'file'} mode @returns {DeckAssembler} */
function createAssembler(options, mode) {
  const optionWarnings = [];
  const topic = string(options.topic,LIMITS.topic,optionWarnings,'deck.topic');
  let deckWarnings = [...optionWarnings];
  const fixed = int(options.count);
  const forced = THEME_IDS.includes(options.theme) ? options.theme : null;
  const initial = new Map();
  const droppedChips = new Set();
  const slides = [];
  let reportedUnused = 0;
  let last = null;
  let expected = fixed;
  const deck = {
    v: 1, title: string(topic,LIMITS.deckTitle,deckWarnings,'deck.title'), topic, footer: '', theme: forced ?? 'harbor',
    lang: 'ko', count: clamp(fixed ?? DEFAULT_SLIDES, 1, MAX_SLIDES), slides, issues: []
  };
  const find = n => slides.find(s => s.n === n);
  const earlier = n => slides.filter(s => s.n < n);
  function push(line, ctx) {
    if (typeof line !== 'string') return skip('not-json');
    if (tooLong(line)) return skip('too-long');
    const raw = strip(line);
    if (!raw) return skip('empty');
    let obj;
    try { obj = JSON.parse(raw); } catch { return skip('not-json'); }
    const t = obj?.t;
    if (!['deck','slide',...common,...itemTypes].includes(t)) return skip('unknown-type');
    const source = ctx?.source;
    if (source !== 'combined' && !(source === 'outline' && ['deck','slide','end'].includes(t)) &&
        !(source === 'slide' && t !== 'deck' && t !== 'slide')) return skip('wrong-source');
    if (t === 'deck') {
      if (slides.length) return skip('late-deck');
      const warnings = [...optionWarnings];
      const title = field(obj,'title',LIMITS.deckTitle,warnings,'deck.title');
      if (!title) return skip('missing-text');
      expected = fixed ?? int(obj.count);
      deck.count = clamp(expected ?? DEFAULT_SLIDES, 1, MAX_SLIDES);
      deck.title = title;
      deckWarnings = warnings;
      deck.footer = string(obj.footer,LIMITS.footer,warnings,'deck.footer');
      deck.theme = forced ?? (THEME_IDS.includes(obj.theme) ? obj.theme : 'harbor');
      if (!topic) deck.topic = string(obj.topic,LIMITS.topic,warnings,'deck.topic') || title;
      deck.lang = typeof obj.lang==='string' && /^[a-z]{2,3}(-[a-z0-9]{2,8}){0,3}$/i.test(obj.lang) ? obj.lang : 'ko';
      return { type: 'deck' };
    }
    if (t === 'end' && (source === 'outline' || (source === 'combined' && !last && obj.n == null))) {
      return { type: 'end', n: null };
    }
    const rawN = source === 'slide' ? ctx.n : (t === 'slide' || obj.n !== undefined ? obj.n : last);
    const n = int(rawN);
    if (rawN == null && t !== 'slide' && source === 'combined') return skip('unknown-slide');
    if (!n || n < 1 || n > MAX_SLIDES) return skip('bad-number');
    const s = find(n);
    if (t === 'slide') {
      if (s || (expected != null && n > deck.count)) return skip('too-many', n);
      const slide = outline(n, obj, earlier(n), source, deck.title);
      if (!slide.title) return skip('missing-text', n);
      if (n===1) slide.warnings = [...new Set([...slide.warnings,...deckWarnings])];
      deck.title ||= cleanText(slide.title,'deck.title');
      deck.topic ||= deck.title;
      if (expected == null) deck.count = Math.max(deck.count, n);
      slides.push(slide);
      slides.sort((a,b) => a.n - b.n);
      initial.set(n, structuredClone(slide));
      last = n;
      return { type: 'outline', n };
    }
    if (!s) return skip('unknown-slide', n);
    if (t === 'end') {
      completeSlide(s);
      return { type: 'end', n };
    }
    const info = KIND_INFO[s.kind];
    const diagnostics = unusedLine(reportedUnused);
    if (t === 'art') {
      if (!info.art) return skip('wrong-kind', n);
      if (s.art) return skip('too-many', n);
      if (mode === 'live' && artDecided(s)) {
        if (!s.warnings.includes('late-art')) s.warnings.push('late-art');
        // Keep the existing picture and do not reopen an ended slide.
        return { type: 'slide', n, part: 'art' };
      }
      textFields(obj,t,s.warnings).report(diagnostics);
      const name = ART_NAMES.includes(obj.name) ? obj.name : 'emblem';
      const extras = Array.isArray(obj.extras) ? obj.extras.map(v => string(v, 64)).filter(Boolean).slice(0,2) : [];
      s.art = { name, icon: string(obj.icon, 64) || 'circle', extras };
    } else {
      const error=acceptBody(s,obj,droppedChips,diagnostics);
      if (error) return skip(error,n);
    }
    s.complete = false;
    const {fields:unused,omitted:unusedOmitted} = diagnostics;
    reportedUnused += unused.length;
    return { type: 'slide', n, part: common.includes(t) ? t : 'item',
      ...(unused.length && {unused}), ...(unusedOmitted && {unusedOmitted}) };
  }
  return {
    push,
    complete: n => completeSlide(find(n)),
    reset(n) {
      droppedChips.delete(n);
      if (initial.has(n)) Object.assign(find(n), structuredClone(initial.get(n)));
    },
    fallback(n) {
      droppedChips.delete(n);
      const base = initial.get(n) ?? outline(n, {title: deck.title}, earlier(n), 'combined', deck.title);
      const slide = replacement(base, earlier(n), deck.title);
      if (find(n)) Object.assign(find(n), slide);
      else {
        slides.push(slide);
        slides.sort((a,b) => a.n - b.n);
        initial.set(n, base);
      }
      return structuredClone(slide);
    },
    slide: n => structuredClone(find(n) ?? null),
    deck: () => withIssues(structuredClone(deck)),
    finish({ truncate = false } = {}) {
      const result = structuredClone(deck);
      const done = [];
      for (const slide of result.slides) {
        slide.n = done.length + 1;
        if (slide.n === 1 && slide.kind !== 'cover') slide.kind = 'cover';
        const status = completeSlide(slide);
        const final = status.ok || status.soft ? slide : replacement(slide, done, deck.title);
        if (final.kind === 'cover') {
          final.items = [];
          final.plannedItems = 0;
        }
        final.variant = variantFor(deck.title,final.kind,done);
        done.push(final);
      }
      if (done.length && !truncate && expected != null) {
        while (done.length < deck.count) {
          const n = done.length + 1;
          const kind = n === deck.count ? 'closing' : 'statement';
          done.push(replacement(outline(n, {kind, title: deck.title}, done, 'combined', deck.title), done, deck.title));
        }
      }
      return withIssues({ ...result, count: done.length, slides: done });
    }
  };
}

/** @param {string} text @param {{theme?:ThemeId,topic?:string}} [options]
 * @returns {{deck:DeckSpec,skipped:Array<{line:number,reason:string}>,unused:Array<{line:number,reason:'unused-text',detail:string}>,unusedOmitted?:number}} */
export function parseDeckText(text, options = {}) {
  const assembler = createAssembler({ theme: options.theme, topic: options.topic }, 'file');
  const skipped = [], unused = [];
  let unusedOmitted = 0;
  const lines = typeof text === 'string' ? text.split(/\r?\n/) : [];
  if (lines.at(-1) === '') lines.pop();
  lines.forEach((line, i) => {
    const change = assembler.push(line, { source: 'combined' });
    if (change.type === 'skip') skipped.push({ line: i + 1, reason: change.reason });
    if (change.type === 'slide') {
      unusedOmitted += change.unusedOmitted ?? 0;
      for (const detail of change.unused ?? []) unused.push({line:i+1,reason:'unused-text',detail});
    }
  });
  return { deck: assembler.finish(), skipped, unused, ...(unusedOmitted && {unusedOmitted}) };
}

/** @param {DeckSpec} deck @returns {string} */
export function serializeDeck(deck) {
  const { title, theme, footer, count, topic, lang } = deck;
  const lines = [{ t: 'deck', title, theme, footer, count, topic, lang }];
  for (const s of deck.slides) {
    lines.push({ t: 'slide', n: s.n, kind: s.kind, title: s.outlineTitle, tone: s.tone, brief: s.brief });
    if (!s.fallback && s.hasHead) lines.push({ t: 'head', title: s.title, sub: s.sub, items: s.plannedItems });
    if (s.art) lines.push({ t: 'art', name:s.art.name, icon:s.art.icon, extras:s.art.extras });
    lines.push(...s.items);
    if (s.notes && !s.fallback) lines.push({ t: 'notes', text: s.notes });
    if (s.complete) lines.push({ t: 'end' });
  }
  return lines.map(line => JSON.stringify(line)).join('\n') + '\n';
}
