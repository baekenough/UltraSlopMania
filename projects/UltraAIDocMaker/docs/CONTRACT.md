# UltraAIDocMaker: interface contract

Version 1, revision 8, 2026-12-30. Binding for all packages. If code and contract disagree, stop and report. Research: `rules.md`, `rules.json`, `forms.json`, `tools.md`, `exchange.md` (scratch folder of the project).

History: revision 2 style and editing pass; 3 review of 24 findings; 4 reading of all prose; 4a (no change of meaning) shapes added that the code already has: `answer`, `del` with `target`, `doc.kind`, `sharedKinds`, notes and master pages, form of another institution, 30 minutes for the chat way, dates only when proved; 4b two classes of forms, filled text inside the pages, F0487 taken out, page routes `original.hwpx` and `answer`; 5 edits pass two gates, a hard one by form and a judge (9.2); 6 the judge gets at most 10 pairs per call, a purpose must have content, question `contact.dept`, `setup` checks all packages, 26 maps; 7.2: five instructions to the writer with `※` left out, one line per value, numbered labels in class B; 7 pairs carry `only`, dictated text is fixed, boxes for offices and approval in class B are for people; 7a the server does not compare the `key` of its own judge calls, approval blocks in class B are found by the nearest label; 8 mark of the institution (6.5), at most 200,000 letters in a form; 8a (data only) the doubled entry 서울특별시 서울특별시 removed, its form F0124 belongs to 서울특별시; the institution of F0499 is named as in its regulation, which changes its `id`; 8b (6.5) after three reviews: only pixels pass, stricter records, names and proof, reason `not-placed`, hosts bound to one institution; 8c fonts of the guides (6.6), where the skill runs (3.1), limits of folder and ZIP; 8d exact limits of pictures, `--logo`, `/api/logos/preview`, `embedFonts` per download, `font-note`; 8e the ZIP and the connected folder as built (3.1); 8f gamma, tables defined twice, `place` against `not-placed` (6.5); 8g forms never in a connected folder, one bounded reader (3.1), reason `denied`, the proof looks at cell and table (6.5), nothing outside the bundle is loaded, ZIP by list, licences (3, 3.1); 8h `check-slow` (3, 12).

## 1. Product and fixed rules

A skill for Claude (Code, Desktop) and Codex (Desktop). An agent turns a request into a Korean official document in the published form of the institution concerned, as HWPX and DOCX with the same content.

1. **Two files, one source.** The HWPX is made first, the DOCX only from that HWPX. Both are required. A difference between them (6.4) is a fault of ours and a failing test.
2. **Never invented:** 결재, 서명, 관인, 등록번호, 시행번호, 시행일, 접수번호, 접수일, institution codes. No model line, field map or command can fill them. They stay empty and are listed as "사람이 채울 곳".
3. **Facts come from the user.** A missing fact becomes an open question, never a guess. A document with open points is given out as a draft with the list of these points. The mark "초안" stands in the file name, on the page and in the report, never as text or watermark in the document.
4. **Printed text of a form is never changed**, except placeholders and hints that its map names (`○○○`, `0000. 0. 0.`, "(본문 15 point)"). Undoing the changes gives the original (7.3).
5. **Every rule check names its source**, article or page and effective date, and applies only to institutions in its scope.
6. **Exchange files are read, never written** (section 10): a valid `pubdoc` must contain approval and registration number, which exist only after 결재, so an honest one cannot be made from a draft. No signing, sending or login to a document system either.
7. **Local.** On the user's own computer contents stay there, except for what the user's own Claude or Codex sees. No telemetry. Network only in `setup`, `forms fetch`, `logo fetch` and `doctor --network`, each on the user's word. In a cloud session everything lies with that service, and nobody may promise otherwise (3.1).
8. **Honest claims.** The result is a draft in the sense of the rules until 결재. For the body of an ordinary 공문 of administrative institutions no source prescribes font, size or margins (election offices, 국방부 and 방위사업청 have rules of their own: R069, R079, R081): ours are called "기본 모양", never official. Opening in Hancom Office, 온나라 and Word is not verified. Never "온나라 호환", "공식 검증 통과" or legal validity.
9. **Plain Korean without ornament.** Every document is written by the selection from humanizer-ko in 9.1, checked by a list, and once read as a whole and edited by the model; a second, separate reading decides whether an edit loses something (9.2). What the check still finds afterwards is listed for the user. Editing never changes a fact (9.2). Where an official writing rule says otherwise, the official rule wins. Texts of the product itself follow the same selection.
10. Examples, fixtures and golden documents use made-up institutions (가온시, 해든군) and people. Only empty published forms are real.
11. No file is shared with other projects. Code copied from UltraAISlide names its origin in one comment.

## 2. Folders and owners

One owner per file (packages: section 15). Create no other file, except in your own test folder.

```
projects/UltraAIDocMaker/
  README.md  install.mjs  site/  video/  docs/media/  P8  site with social preview; video output in out/
  docs/CONTRACT.md  contract owner
  skills/ultra-ai-doc-maker/  the only thing that ships
    SKILL.md  LICENSE  agents/openai.yaml  references/*.md  P8  except references/style.md (P9), references/rules.md (P11)
    scripts/ultra-ai-doc-maker.mjs  P6  thin entry point
    runtime/package.json  package-lock.json  P2  exact versions
    lib/core/{types,constants,text,parse,model,normalise}.mjs  P1  browser-safe, no dependency
    lib/adapters/{kordoc,rhwp,zip,xml}.mjs  P2
    lib/hwpx/{package,content,compose,validate}.mjs  P2
    lib/setup/{runtime,setup,folder}.mjs  lib/adapters/convert-child.mjs  P2
    lib/forms/{catalog,fetch,analyse,map,fill,guard}.mjs  P3
    lib/adapters/docx.mjs  lib/docx/{convert,content,parity}.mjs  P4
    lib/rules/{engine,checks,privacy,style,facts,edit,institutions}.mjs  data/style.json  P5
    lib/logo/{picture,store,proof,catalogue}.mjs  lib/hwpx/logo.mjs  lib/net/download.mjs  L-A   data/logos.json  L-E
    lib/fonts/{names,table,outline}.mjs  lib/fonts/files.json  lib/fonts/files/  lib/hwpx/fonts.mjs  lib/docx/fonts.mjs  6.6
    lib/setup/bundle.mjs  runtime/bundle.json  3.1   zip-files.txt beside the skill folder  3.1
    lib/make.mjs  P6  the one pipeline (8)
    lib/server/{cli,http,events,session,listen,state,store,push-client,doctor,launch-config}.mjs  P6
    ui/**  P7  with logo.svg and fonts/ (Pretendard, licence)
    lib/engines/{index,locate,common,claude,codex,mock,prompts}.mjs  P9
    lib/exchange/{read,check,models}.mjs  data/exchange/  P10
    data/{rules,institutions}.json  data/forms.ndjson  P11
    data/maps/F*.json  data/files/F*  data/files/notices/*.md  P12
  tests/{core,hwpx,forms,docx,rules,server,ui,engines,exchange,data,maps}/  owner of the package
  tests/golden/  tests/integration/  tests/quality/  P8
```

- Our own limits, not those of the apps: skill folder in the repository under 25 MB (`25 * 1024 * 1024`) and 200 files; ZIP with packages (3.1) under 30 MB (30,000,000 bytes) and 5,000 files, no file above 30 MiB, no link.
- Skill folder: `license: MIT`, `SKILL.md` under 500 lines.
- Node ESM, Node 20 or newer, JSDoc types, named exports, relative static imports. Only `lib/adapters/*` touch a dependency, by dynamic import from the runtime folder.
- **Names and folders:** form id `^F\d{4}$` or `^own-[0-9a-f]{12}$`, document id `^[a-z0-9]{8,32}$`; anything else is refused before a path is built. File names from titles, `--name` or received parts go through `safeFileName` (P1). Folders below the data folder are opened with `privateFolder` (P2): real folder, no link, own user, 0700. Files are written under a new name (`wx`, 0600) and renamed, so no link is followed. A folder given with `--out` belongs to the user and is only checked for being a folder.
- `APP_ID='ultra-ai-doc-maker'`, environment prefix `UADM_`, headers `X-UADM-*`, port 4220 (both products must run side by side), data folder `~/UltraAIDocMaker/`.

## 3. Dependencies and setup (P2)

`kordoc` 4.26.30 (Markdown to HWPX, HWP to HWPX, lint, validation), `@rhwp/core` 0.9.3 (preview), `docx` 9.22.0 (DOCX writer), `jszip` 3.10.2, `@xmldom/xmldom` 0.9.12. These five are under MIT (`jszip`: MIT chosen from "MIT OR GPL-3.0-or-later"), about 140 MB with everything they need. Among the packages in the ZIP (3.1) are others: Apache-2.0 (`cfb`), BSD-2-Clause (`entities`), ISC (`inherits`), MIT AND Zlib (`pako`); kordoc and `@rhwp/core` contain parts under further licences, named in their notices. Not `@rhwp/editor`, a frame around a website.

```js
// runtime.mjs  Folder: UADM_RUNTIME_DIR, else runtime/bundle/ in the skill (3.1), else <data folder>/.runtime/<12 hex of the SHA-256 of package-lock.json>
export function runtimeStatus(env) {}  // -> {dir, ready:boolean, missing:string[], slow?:true}; no network, no write
export async function loadDependency(name) {}  // -> module; throws DocError 'not-set-up'
// folder.mjs
export function dataFolder(env) {}  // UADM_DATA_DIR, else ~/UltraAIDocMaker
export async function privateFolder(path, { env, strict } = {}) {}  // makes or checks it -> real path; throws 'denied'; shared folders: 3.1
// setup.mjs
export async function setup({ env, consent, onLine }) {}    // -> {status:'ready'|'installed'|'consent-needed', dir, packages, bytes}
```

- `ready` only after a real check: every package of the lock file that is not optional, those needed by the five included, is there with its name and version; `missing` names the others. The five alone are not enough.
- `slow:true` with `ready:false` and an empty `missing`: loading the packages of an installed folder did not end within 120 seconds. That says nothing about the packages. `setup`, `build`, `doctor` and the server then answer `check-slow` and offer no installation. The bundle of the ZIP (3.1) is checked in the process itself, without a time limit.
- Without consent `setup` only says what comes from where, how large, into which folder. The agent asks the user, then runs `setup --yes`.
- Copy `runtime/*` to a temporary sibling folder, `npm ci --ignore-scripts --omit=optional --no-audit --no-fund`, load each package once, rename. Nothing half-ready after an interruption; a new lock file gives a new folder. Nothing global.
- `package-lock.json` is made once by the host with network and checked in. `setup` refuses it (`not-set-up`) if it is missing or an entry has no `sha512` integrity or an address outside `https://registry.npmjs.org/`. npm gets an allow-list of environment variables (no `NPM_CONFIG_*`, no `NODE_OPTIONS`), `--registry=https://registry.npmjs.org/` and an empty user and global configuration file.
- `KORDOC_OFFLINE=1` is set before kordoc is loaded. After setup everything works with the network denied.

### 3.1 Where the skill runs

The apps are ChatGPT and Claude Desktop. The same app can run the skill in different places, and the skill must work in each of them without a guess.

| Place | Examples | What holds |
|---|---|---|
| own computer | code tab of Claude Desktop (Local), Codex in the ChatGPT app (This computer) | folder installation, `setup` once, marks and forms stay, page works. Codex asks for network, for writing outside the work folder and for the server |
| cloud | chat and Cowork of Claude Desktop, cloud tasks of the ChatGPT app | uploaded ZIP; no home folder of the user, npm and network may be missing, files may be gone in the next conversation, no page. The files themselves are handed over, not their paths |
| unknown | everything else | treated like the cloud: nothing is promised |

- **`doctor --json`** has `place:{runs:'computer'|'cloud'|'unknown', basis, dataLasts, page, network}`, the last three `'yes'|'no'|'unknown'`. `basis` is `platform` (macOS and Windows count as `computer`) or `unknown`. `cloud` only by a documented sign of an app; none is known today, so a cloud session answers `unknown`. What cannot be known never makes `ok` false. As text the last line says the same in Korean (`placeText`), without paths. No list of the environment, no values, user or host names. Only `--network` opens a connection (`registry.npmjs.org:443`, no request).
- **ZIP with packages:** `install.mjs --zip` adds the needed files of the packages with their licences below `runtime/bundle/node_modules/`. `runtime/bundle.json` holds `lockSha256`, `packages` (name, version, licence and its files), `files` (path, size, SHA-256) and the overview `runtime/BUNDLE-LICENCES.md`. On 2026-12-30 the ZIP has 25.6 MB and 725 files, 526 of them from 25 packages. The overview lists every licence and notice file with its path and says what the packages themselves lack; no licence text is written by us. The list proves that nothing was damaged, not who made the ZIP. Packing and running check against it; a missing, changed or additional file, a link or another lock file is an error (`not-set-up`, get the ZIP again), never passed over to the next place. It works in a read-only folder, without npm and network; `setup` then answers `ready`. The repository and the folder installation contain no packages.
  - **Same folder:** `UADM_RUNTIME_DIR` means the bundle if `dev` and `ino` agree, whatever the spelling. The check then always runs.
  - **Placeholders:** for the seven packages that kordoc uses only if they are installed (`@huggingface/tokenizers`, `@hyzyla/pdfium`, `libheif-js`, `onnxruntime-node`, `puppeteer-core`, `sharp`, `zxing-wasm`) the bundle holds two files of our own each (`package.json`, `absent.mjs`), marked `stub: true`. Loading one fails like a missing package, with "is not in this bundle". So Node never searches above the skill, in `NODE_PATH` or in the home folder. Node has no public way to switch these off in a running process; a test shows that every name used in the bundle has its folder there. This holds for the ZIP, not for packages that `setup` installed.
  - **Extra folders** in the bundle are refused, empty ones too. Folders beside it are ignored.
  - **ZIP list:** `--zip` takes exactly the files in `zip-files.txt` and the bundle. A file too many or too few ends it without a ZIP. The list is renewed with `tests/integration/install/zip-files.mjs --write` and read by a person.
- **A folder that the user connected:** `UADM_DATA_DIR` together with `UADM_DATA_SHARED=1`, only after the user was told that everybody with access can read and change it, also replace the mark. It holds marks and finished documents only. Forms, conversions and confirmed maps lie in `<state folder>/work` and are never read from the connected folder. The state folder itself is checked first (`privateState`: own, 0700, no link, else `denied` with `stateNotPrivate`), because it can lie in a folder where every account may create one; in the next conversation an own form has to be given again (`formsAgain`, `formForgotten`). Then other owners and modes are accepted there. Everything else stays: no links, real folder, limits, and every check of the content. Without the second variable: `denied` with a message that names it. All readers and writers below the data folder get the same `env` and use `privateFolder` and `readBounded`, which reads at most one byte more than announced, compares the state of the file before and after, and opens a changed file again for about 2 seconds, at least 9 times, then ends with `denied`. A refusal is not tried again. Before a file is renamed or removed, `pinFolder` compares the folder with the one that was checked. Node has no `openat`, `renameat` or `unlinkat`, so a very short gap remains; the warning says so. Whoever can write there can replace a mark by another valid picture. Never in such a folder: packages and the state with the session secret, which keep the strict check (0700, 0600). `UADM_DATA_SHARED` alone has no effect.
- Not tested in any app: the upload, its limits, the version of Node there.

Adapters carry our types only:

```js
// kordoc.mjs
export async function markdownToHwpx(markdown, options) {}  // -> {bytes:Uint8Array, warnings:string[]}
export async function hwpToHwpx(bytes) {}  // -> Uint8Array
export async function validateHwpx(bytes) {}  // -> {ok, issues:string[]}
export async function lint(text) {}  // -> Array<{rule, line, match, message, suggest:string|null}>
// rhwp.mjs, browser-safe, the caller passes module and wasm bytes
export async function openRhwp({ module, wasm }) {}  // -> {open(bytes): Pages}
/** @typedef {{pages:number, svg(page:number):string, find(text:string):Array<{page:number,x:number,y:number,w:number,h:number}>, close():void}} Pages  find: from getPageTextLayout; pages count from 0, in SVG units */
// zip.mjs: readZip(bytes) -> Map<string, Uint8Array>; writeZip(entries, {stored}) -> Uint8Array
// xml.mjs: parseXml(text) -> Document; writeXml(document) -> string
```

`readZip` refuses more than 5,000 entries, 300 MB unpacked, `..` or a leading `/`. `parseXml` refuses a DOCTYPE and resolves no entity. Both are synchronous; entries in `stored: string[]` are not compressed.

**HWP from strangers:** `hwpToHwpx` takes at most 20 MB with the CFB signature `D0 CF 11 E0 A1 B1 1A E1`, runs kordoc with `engine:'kordoc'` in a child process (`convert-child.mjs`; empty environment except the runtime folder, 512 MB heap, 30 s, output at most 100 MB, killed on any excess) and passes the result through `readZip` and `parseXml`. Errors: `too-large`, `bad-file`.

## 4. Document model (P1)

```js
/** @typedef {'letter'|'internal'|'report'|'plan'|'announcement'|'minutes'|'press'|'form'} DocType */
/** @typedef {'central'|'local'|'education'|'military'|'election'|'court'|'constitutional'|'assembly'|'public'|'private'} InstitutionKind */
/** @typedef {{id:string, t:'heading', level:1|2, text:string} | {id:string, t:'item', level:number, text:string}  level 1 to 8
 *  | {id:string, t:'para'|'note', text:string}
 *  | {id:string, t:'table', caption:string, head:string[], rows:string[][], align:Array<'left'|'center'|'right'>}} Block */
/**
 * @typedef {Object} DocModel
 * @property {1} v
 * @property {DocType} type
 * @property {string} title
 * @property {{name:string, id:string|null, kind:InstitutionKind|null}} institution  kind null: not known
 * @property {{id:string, values:Record<string, string|boolean|string[]>}|null} form  only for type 'form'
 * @property {{to:string[], via:string}} head
 * @property {Block[]} body  for 'form' only if the map has a place of kind 'body'
 * @property {Array<{title:string, count:number, unit:string}>} attachments
 * @property {{sender:string, zip:string, address:string, site:string, phone:string, fax:string, email:string, cooperators:string[],
 *  disclosure:{level:'public'|'partial'|'closed', reasons:number[]}|null}} foot
 * @property {{summary:string, keywords:string[]}} meta  문서요지, 키워드
 * @property {{date:string, dept:string, contact:string}} info  cover, 공고일, 배포; only from the user
 * @property {Array<{id:string, label:string, ask:string}>} questions  label: 확인할 내용, ask: question to the user
 */
export class DocError extends Error {}  // {code, message, detail?}; codes: section 12; message Korean and safe to show
```

| `type` | Korean name | kordoc preset | Numbering |
|---|---|---|---|
| `letter`, `internal` | 시행문, 내부결재 (별지 제1호서식) | official with 두문 and 결문 | 1. 가. 1) 가) (1) (가) ① ㉮ |
| `report`, `plan` | 보고서, 계획서 | report, plan | □ ○ - ㆍ; for 행정안전부 Ⅰ. 1. 가. 1) 가) (R008) |
| `announcement`, `minutes` | 공고문, 회의록 | notice with 공고 head, minutes | 1. 가. 1) |
| `press` | 보도자료 | press | □ ○ - |
| `form` | 별지 서식 | none, form file (7) | none |

- A writer sends text only: no item symbols, `붙임`, `끝.` or page numbers. Code adds them; if sent anyway, they are removed once and reported.
- **Open question:** `[[q:<id>]]` in a text. A free document shows `〔확인 필요: <label>〕` there in both files; it marks the missing fact, not the draft. In a form the place stays empty and is listed. A token without question or a question without token is a model error. Exception: questions `contact.…`, which the program asks itself for a 시행문 of an administrative institution, have no token. `contact.dept` (`contact.dept.2`, … in the order of the addressees) asks for the officer who handles the matter at an addressee without one in brackets (R032); the answer, never "없음", makes `해든군수` to `해든군수(안전총괄과장)`.
- A line with a reserved field (`docNumber`, `approval`, `seal`, `enforcedate`, `receipt`, ...) is refused with `human-only`. A number of another document that the user cites is a normal fact.
- Limits: 400 blocks, tables 60 x 500, 4,000 characters per text, 20 attachments, 16 KB per line, 2 MB per model.

```js
// parse.mjs  never throws on input; accepts any chunks, CRLF, a last line without newline
export function createModelBuilder(initial) {}  // -> {push(line): Change, model(): DocModel, problems(): Problem[]}
/** @typedef {{type:'accepted', id:string|null}|{type:'refused', reason:string, field:string|null}} Change */
export function parseModel(ndjson) {}  // -> {model, refused:Array<{line, reason, field}>}
export function serializeModel(model) {}  // parseModel(serializeModel(m)).model equals m
// text.mjs
export function safeFileName(name, fallback) {}  // one name without path, at most 80 characters, never empty
export function cleanText(text, max = 300) {}     // foreign text without control and direction characters
// model.mjs
export function validateModel(model) {}  // -> Problem[] {path, code, message}
export function humanPlaces(model, map) {}  // -> Array<{key, label}>
```

**NDJSON**, for streaming and as file format:

```json
{"t":"doc","type":"letter","title":"2027년 상반기 안전점검 협조 요청","institution":"가온시"}
{"t":"head","to":["해든군수"],"via":""}
{"t":"item","id":"b1","level":1,"text":"2027년 상반기 공공시설 안전점검을 다음과 같이 실시하고자 합니다."}
{"t":"item","id":"b2","level":2,"text":"점검 기간: [[q:period]]"}
{"t":"table","id":"b3","head":["구분","대상","점검일"],"rows":[["1차","도서관","2027. 2. 1."]],"align":["center","left","center"]}
{"t":"attach","title":"안전점검 계획","count":1,"unit":"부"}
{"t":"foot","sender":"가온시장","phone":"000-000-0000","disclosure":{"level":"public","reasons":[]}}
{"t":"meta","summary":"상반기 안전점검 일정과 협조 사항","keywords":["안전점검","공공시설"]}
{"t":"question","id":"period","label":"점검 기간","ask":"점검은 언제부터 언제까지입니까?"}
{"t":"end"}
```

| Line | Fields | Effect |
|---|---|---|
| `doc` | `type`, `title`, `institution` (name, or `{name, id, kind}`), `kind`, `form` | comes first; replaces the fields it carries |
| `head`, `foot`, `meta`, `info` | those of `DocModel` | replace the fields they carry |
| `heading`, `item` | `id`, `level`, `text` | block |
| `para`, `note` | `id`, `text` | block |
| `table` | `id`, `caption`, `head`, `rows`, `align` | block |
| `rows` | `id` of a table, `rows` | appends rows, for tables longer than one line |
| `attach` | `title`, `count`, `unit` | appends; with `id` it replaces |
| `question` | `id`, `label`, `ask` | by `id` |
| `value` | `key`, `value` | by `key`, forms only |
| `answer` | `id` of a question, `value` | puts the text in place of every `[[q:id]]` in document and form values and removes the question; all or nothing |
| `del` | `id`, `target` (`block` or `question`) | removes a block, or a question with its tokens; `target` only needed if both have this id |
| `end` | none | ends |

- `doc.form` names a catalogue entry or a confirmed own form. A name alone gives `id:null, kind:null`; the pipeline completes it with `lookupInstitution` (9). `serializeModel` always writes the object. `{"t":"doc","kind":"local"}` sets only the kind; two different kinds in one line are refused (`kind-conflict`).
- Refused with `question-not-found`, `question-marker-missing` (no token left), `invalid-answer` (empty, or with a token), `ambiguous-id`, `too-large`. `answer` is an ordinary correction, not a line of the editing pass (9.2).
- A line with a known `id` replaces that block; `"after":"b2"` inserts; `{"t":"del","id":"b2"}` removes.
- No aliases, no guessing. Unknown fields with text are refused with their name (cleaned, 40 characters), never with content.

## 5. Normalisation (P1)

`normaliseModel(model, rules) -> {model, fixes:Array<{rule, path, before, after}>}`: mechanical changes only, each with its rule, idempotent.

- Dates to `2027. 2. 1.(월)` without zeros (R013, R014), times to `09:00` (R015, R016), colon joined before and spaced after, `~` without spaces (R019), surplus symbols, NFC. Only rules with `fix:true`.
- **Dates and times are corrected only when the context proves them** (9, Notation).
- With `kind:null` nothing of a scope is corrected; the result has `issues: Finding[]`, among them `institution-kind`.
- Never changed: names, wording (style is a matter of 9.1 and 9.2, not of this function), the value of a number or date, cited document numbers, texts of a form.
- The model keeps all addressees and levels. "수신자 참조" with the list in the 결문, item symbols, the single item without symbol and the text for open questions are made when writing: by `composeHwpx` (6.2) and `fillForm` (7.2, own symbols, tested against the table in 4).

## 6. HWPX and DOCX

### 6.1 Reading (P2)

```js
/** @typedef {Array<{kind:'p', where:'body'|'header'|'footer', text:string, generated?:string, note?:'footNote'|'endNote', masterPage?:string,
 *     pageNumbers?:Array<{offset:number, format:string}>}
 *  | {kind:'table', where:'body'|'header'|'footer', rows:number, cols:number, cells:Array<{r:number,c:number,rs:number,cs:number,content:Content}>,
 *     note?:'footNote'|'endNote', masterPage?:string}>} Content */
export async function openHwpx(bytes) {}          // package.mjs -> {names(), xml(name), setXml(name, document), save(): Uint8Array}
export async function readHwpxContent(bytes) {}   // content.mjs -> Reading
/** @typedef {{content:Content, unread:Array<{what, count}>, properties:{summary:string, keywords:string[]},
 *  layout:{pages:Array<{width:number, height:number, margins:object}>, fonts:string[]}, warnings?:object[]}} Reading  lengths in mm */
export async function checkHwpx(bytes) {}         // validate.mjs -> {ok, issues:string[]}
```

`Content`: document order, all sections in a row, nested tables inside cells, text as printed. `save()` keeps `mimetype` first and stored and every untouched entry byte for byte; stale line layout goes only from changed paragraphs. `unread` names every object with text that the reader does not know.

- `generated`: automatic number or bullet, already at the start of `text`.
- Footnotes and endnotes stand where they are referred to, each block with `note`, without their number.
- Text of a master page comes once per section, as `header` before or `footer` after its body, with `masterPage` (its id). `pageNumbers` gives the places of page number fields in `text`; the number itself is never text.
- Text boxes stand in place; the description of a picture is not text. A private character of unknown meaning stays and gives an entry in `warnings`, not in `unread`.

### 6.2 Free document to HWPX (P2)

`composeHwpx(model, { logo }) -> Promise<{bytes, warnings:string[], logo:boolean}>` (`logo`: 6.5), with the kordoc library in the same process, never its command line. Each invariant is a known trap and has a test:

- Every text is literal: `*`, `_`, `|`, `<`, `#`, `~`, `$` and backslashes appear unchanged. The visible text is that of the model plus what 4 lets code add. No click-here field or hidden text (`__kordoc_skip`) is left.
- `끝.` stands two spaces after the last letter, also after a sentence; after a full table on its own line with two spaces; after `붙임` at its last entry (R040 to R042). `붙임` is followed by two spaces, no colon; one attachment has no number.
- Always `totalRow:'keep'`, an explicit cover date or none, no 문서정보표. 기안자, 검토자, 결재권자 are not printed, their places stay empty. An empty field leaves an empty place.
- 문서요지 and 키워드 are mandatory for administrative institutions since 2026-05-19 (영 제5조 제2항, R003). No source says where: they go into the document properties, in HWPX `Contents/content.hpf` as `opf:meta` `description` and `keyword` (comma and space between), in DOCX `docProps/core.xml` as `dc:description` and `cp:keywords`, and are shown on page and in the report for copying.
- `press`, `report`, `plan` may use, where 6.6 names no rule, the style that kordoc measured for a ministry, called "보도자료에서 측정한 모양", never an official form.

### 6.3 HWPX to DOCX (P4)

`hwpxToDocx(bytes, { embedFonts = false }) -> Promise<{bytes, lost:Array<{what, count, text:boolean}>}>`, `readDocxContent(bytes)` with the shape of 6.1 (`layout` not needed). One converter for free documents and forms.

- Carried over: page, margins, sections, paragraph shapes with hanging indent, fonts with `w:eastAsia`, sizes, character width and spacing, tables with merged cells, borders, fills, column widths, page breaks, header, footer, page number, `pageHiding` on the cover, pictures. Fonts: 6.6.
- Lost text is a failure (`docx-lost-text`). A lost gradient or floating position is a warning.

### 6.4 Equality (P4)

`compareContent(a, b) -> {equal, differences:Array<{path, a, b}>}` (at most 20). Compared: order, all text without white space, tables, rows, columns, spans, text per cell, header, footer, `properties`; not page numbers. `unread` on either side or a `lost` entry with `text:true` counts as different. No tolerance. If the files differ, only the HWPX is given out, as a draft, and the message calls it a fault of the tool.

### 6.5 Mark of the institution

The user registers the mark (로고, 상징) of their institution once. It stays on their computer; every `letter` and `internal` whose issuing institution has exactly this name (`institutionKey`) carries it, at the left end of the line with the name, in the empty cell row 1, column 0 of the 두문, inline, fitted into 20 mm x 18 mm (편람 p. 58, R036: within 2 cm x 2 cm; 18 mm, because more moves the text). No other type and no published form ever gets one. No picture of a mark is in the skill, the repository or a test.

```js
// lib/logo/picture.mjs  in: PNG or JPEG, ending and kind alike; out: a new PNG of the pixels; 'bad-file', 'too-large'
export function checkPicture(bytes, name) {}   // -> {type:'png', width, height, bytes, hint:string|null}
// lib/logo/store.mjs  <data folder>/.logos/<32 hex>.json, folder 0700, file 0600
/** @typedef {{institution:string, type:'png', width:number, height:number, sha256:string, registered:string, source:string|null}} LogoInfo */
export async function saveLogo({ institution, bytes, name, agreed, source = null }, env) {}  // -> LogoInfo & {replaced:boolean, hint:string|null}
export async function loadLogo(institution, env) {}    // -> LogoInfo & {bytes} | null; 'bad-file' if damaged
export async function listLogos(env) {}                // -> Array<LogoInfo | {institution:string|null, damaged:true}>
export async function removeLogo(institution, env) {}  // -> {removed:boolean}, also a damaged one
export function markOwner(name) {}                     // -> NFC, trimmed; the one check of the name for store and routes; 'usage'
export function refuseSeal(fileName) {}                // the one check of the file name for store and routes; 'human-only'
// lib/logo/catalogue.mjs
/** @typedef {{institution:string, name:string, page:string|null, file:string|null, format:string, terms:{id:string, text:string, url:string|null}, access:string, checked:string, fetchable:boolean}} LogoSource */
export function findSource(institution, { source } = {}) {}                    // -> LogoSource|null; no network
export function officialHost(host, institution) {}                             // endings of offices, or an exception of this institution
export function officialAddress(address, institution) {}                       // written plainly, https, official host
export async function fetchLogo(institution, { request, source } = {}) {}
// -> {status:'fetched', type, width, height, sha256, bytes, page, terms, checked}
//  | {status:'page', page:string|null, reason:'none'|'page-only'|'permission'|'blocked'|'offline'|'type'|'too-large'|'bad-file'}
// lib/logo/proof.mjs
export function proveLogo(hwpx, docx, logo) {}         // -> {equal:boolean, differences:string[]}
```

- **Only pixels pass.** Every picture, also a fetched one, is decoded to the last pixel and written as a new 8-bit PNG with only IHDR, IDAT and IEND: grey, RGB, or RGBA if anything is transparent. No byte of the original file is copied. Store, page and both files hold this PNG only; cleaning it again gives the same pixels, size and bytes on the same version of Node.
  - **Limits:** each side 64 to 4,096 px, at most 10:1; the file and the new PNG at most 1,000,000 bytes each; scan lines of a PNG at most 68,000,000 bytes unpacked, filter bytes included; else `too-large`. A longer side above 1,600 px is reduced to 1,600 px, averaged by area and transparency.
  - **PNG:** all standard kinds of colour and depth, Adam7; 16 bits become 8. `gAMA` is converted to sRGB unless sRGB or a profile is named; the usual value 45455 counts as sRGB and changes nothing, although the formula alone would.
  - **JPEG:** 8-bit Huffman, baseline, extended and progressive, 1 or 3 components, usual subsampling, restart intervals, YCbCr and Adobe RGB, at most 32 scans. The pixels are those of `djpeg` (libjpeg-turbo 3.2.0): 303 drawn files without a difference on Node 25 and 20. Refused with `bad-file`, although other programs may open it: a table or a restart interval that is defined twice before one scan. Refused with advice: a progressive file whose bands or refinements end early, and an EXIF orientation other than 1.
  - **`hint`** of the original, null for a cleaned PNG: "색상 프로필을 제거해 원본과 색이 조금 다를 수 있습니다." for a profile that does not call itself sRGB. A profile with a false name goes unnoticed.
- **Consent:** `agreed` must hold `'use'` ("이 로고를 이 기관의 문서에 쓸 권한이 있습니다") and `'not-seal'` ("관인, 직인, 계인이나 서명이 아닙니다"), else `consent-needed` and nothing is stored. `agreed` holds exactly these two. A file name that contains 관인, 직인, 계인, 인감, 도장, 서명, 사인, seal, stamp or signature is refused with `human-only`, except in a few ordinary words (부서명, 태권도장, 조직인사); the message says that the file name is the reason. The list is short on purpose: 기관인, 외계인 or sealife stay refused, and another file name helps. The program cannot see whether a picture is a seal, and says so.
- **Name:** compared after NFC and without blanks; at most 120 letters after NFC; no control, format, invisible or line-separating characters.
- **`source`:** `null` for a file of the user, else the `page` of the entry in the catalogue; another value gives `usage`. It is kept in the record and shown.
- **Reading a record:** every field is checked again: both statements and no more, a real date, the owner by its name, one link only, and a `source` that is an official address of this institution or the page of its entry now. An entry may leave the catalogue; an official address stays valid. The host is not compared with the institution, so a page at another public office is accepted and shown; it decides nothing about the picture. The picture is built anew on every reading, and `sha256` is that of the picture in use, because versions of Node pack the same pixels differently.
- **Placing:** `composeHwpx` returns `logo:true` if the mark is in the file. If the place is missing or not empty, the document is made without it, with a warning and `logo:false`. For `logo:true` the pipeline calls `proveLogo`; it demands in both files exactly one picture and one picture file, the registered one, inline, whole, not turned, cut, moved or recoloured, with the right ratio within 20 mm x 18 mm, alone in the cell, in a line that stands left without indent, with the name of the institution as description. The picture is embedded and declared as `image/png`; table, cell, margins, direction and row height are those of the letterhead, with room for the picture. Only defaults that are written out, order and lock may differ. If the mark cannot be placed or proved, both files are made again without it and stay final (`not-placed`). `compareContent` does not count pictures of the HWPX and proves nothing here.
- **`place` and `not-placed`:** `place` means that before composing no free place was found in the head. `not-placed` means that something failed afterwards, in composing, converting or the proof.
- A record that cannot be used means a document without mark (`damaged`) and a warning, never an error. If others can open the folder or the file of the mark, the reason is `denied` and the warning holds the text of the refusal; `loadLogo` throws it, `listLogos` lists `{institution:null, denied:true}`. `not-placed` has its own sentence: '로고를 문서에 정확히 넣지 못해 로고 없이 만들었습니다.' `final` does not depend on the mark.
- **Result** of `build`, `push`, `fetch`, in `doc.done` and `checks.json`: `logo:{used:boolean, institution:string, reason:null|'none'|'left-out'|'type'|'damaged'|'place'|'not-placed'|'denied'}`. `checks.json` holds it for every reason. No bytes in model, checks, events, logs or prompts.
- **Leaving out:** `--no-logo` holds for the document and all later versions, also if no mark was registered at the time; `--logo` takes it back.
- **Catalogue** `data/logos.json`: official addresses, no pictures, for institutions of `institutions.json` (341: the 339 with forms, 국회 and 법원). Many entries have `file:null`; the file may be missing altogether. No hash: offices replace files without notice, and the user sees the picture before it is stored. `fetchable` only with `file`, `access` `open`, `format` `png` or `jpeg`, terms other than `permission`, `https` and an official host: an ending of public offices, or one of the whole host names in `exceptions`, each for its own institution only.
- **Fetching** only on the user's explicit request, one institution, one file; never by itself, in the background or in bulk. The result is a candidate and needs the same consent. The download loop is that of `forms/fetch.mjs`, moved to `lib/net/download.mjs`.

### 6.6 Fonts of the guides

Only where a rule names them, decided by scope, institution and exclusions of `data/rules.json`, once, in the HWPX; the DOCX follows.

| Rule | Applies to | Title | Heading | Body | Note | Spacing |
|---|---|---|---|---|---|---|
| R079 | `report`, military, not 병무청, not 방위사업청 | HY헤드라인M 22 (20) | HY헤드라인M 17, #0000FF | 휴먼명조 15 | as body | 170% |
| R081 | `press`, 방위사업청 | 함초롬돋움 26 bold | 함초롬바탕 14 | 바탕 14 | as body | 160% |
| R083, R084 | `press`, all others in scope | HY헤드라인M 20 bold | HY헤드라인M 15 | 휴먼명조 14 | 돋움 12 | 180% |

Ours, because the rules are silent: 22 out of 20 to 22, the code of the blue, and masthead, contact table, cover lines and data tables, which keep the basic look. Letters, internal documents and all other types too.

```js
// lib/hwpx/fonts.mjs
export function guideFonts({ type, institution }) {}   // -> profile | null
export function applyGuideFonts(input) {}              // -> {rules:string[], missed:string[]}
export function declareSubstitutes(header) {}          // hh:substFont
// lib/fonts/names.mjs, table.mjs, outline.mjs
export function replacement(name) {}                   // -> {face, latin, generic, panose, regular, bold} | null
export async function fontBytes(file) {}               // unchanged file, checked by SHA-256; 'not-set-up'
export function fontFiles(svg) {}  export function openFont(bytes) {}  export function outlineText(svg, fonts) {}
```

- **Names:** both files name the font of the guide. The replacement is declared beside it, `hh:substFont` in HWPX and `w:altName` in `word/fontTable.xml`. Which font Hancom Office or Word then takes is not verified.
- **Replacements** (SIL OFL 1.1, unchanged files with licence texts in `lib/fonts/files/`, size and hash in `files.json`): 휴먼명조, 바탕, 함초롬바탕 and the like by 나눔명조; 돋움, 굴림, 맑은 고딕, 한컴돋움, 함초롬돋움 by 나눔고딕; HY헤드라인M, HY견고딕 by Gothic A1 Black. They are nobody's official fonts.
- **`embedFonts`** (`--embed-fonts`, only on request, default off): the DOCX names and contains the free fonts instead of those of the guide. The HWPX never contains a font.
- **Note** `font-note`, at most one per document, group `help`, severity `info`, from `layout.fonts`, `text` empty: "이 문서는 휴먼명조, HY헤드라인M 글꼴을 씁니다. 문서를 여는 컴퓨터에 없으면 비슷한 글꼴로 보입니다. 미리보기는 나눔명조, Gothic A1 Black 글꼴로 그렸습니다." The same words in build, push and page. The program does not look for installed fonts. A name with characters other than letters, digits, space, `.`, `_` and `-`, or longer than 40, is counted and not printed.
- **Unknown names** are drawn with 나눔명조 if the name says so (명조, 바탕, 궁서, serif), otherwise with 나눔고딕 (`drawnFont(name)`).
- **R079 title:** 22 pt on one line; if it needs more, 20 pt, normal width, and the box grows. From three lines on the warning "제목이 세 줄 이상입니다. 제목을 줄이십시오."
- **Preview:** a glyph is never drawn wider than its natural form. In a wider cell it stands in the middle; in a narrower one it is pressed to 85 percent, and further only if its strokes would touch the next letter.

## 7. Institutional forms (P3, data by P11, P12)

### 7.1 Catalogue

`data/forms.ndjson`, sorted by `id`: the 1,054 usable forms of 339 institutions from `forms.json`, corrected by `corrections` in `tests/data/source.mjs` (889 may be shipped, 165 are links; the 145 unusable ones stay out). Shape:

```json
{"id":"F0088","institution":"대구광역시 동구","kind":"local","name":"[별지 제1호서식] 차량 정수 배정 요청 공문 서식","type":"공문","basis":"대구광역시 동구 공무용 차량 관리 규칙","effective":"2025-09-30","url":"https://www.law.go.kr/LSW/flDownload.do?flSeq=170148917","format":"hwpx","sha256":"<64 hex>","bytes":41461,"licence":{"id":"copyright-act-7","ship":true},"status":"listed","checked":"2026-12-30"}
```

- `status` in the file is `built`, `listed` or `link`. `readCatalogue` makes an entry `mapped` when `data/maps/<id>.json` and `data/files/<id>.hwp` or `.hwpx` both exist, and sets `file`; nobody edits the index for that. `mapped` (tested map, 26 at present; a form can be taken out again by removing map and file, as F0487 was, and is then `listed`), `built` (F0619, 별지 제1호서식: made by `letter`, its file is not used), `listed` (fetched and mapped on demand), `link` (address only, never fetched by us). `kind` also `shared` for forms of all administrative institutions. From `category` of the research: `metro`, `basic` to `local`; `constitutional_court` to `constitutional`; `public_corp` to `public`; the others keep their name.
- `sharedKinds: InstitutionKind[]` (optional; F0619 to F0633: central, local, education, military): the form also belongs to every institution whose known `kind` is in the list. If the field is there, only it decides; without it `kind:"shared"` or the same institution counts. Nothing is guessed from a name.
- 공사, 공단 and other public corporations are not bound by the 운영규정 (R002), and their forms are links. **Their main path is the user's own file**; the agent asks for it first.
- `licence.id`: `copyright-act-7`, `kogl-1` to `kogl-4`, `unknown`. Shipped: only `mapped` with `ship:true`, together at most 5 MB (at present under 2 MB).

```js
export async function searchForms({ text, institution, status, limit }) {}   // -> Entry[]; no network
export async function loadForm({ id, network }) {}   // -> {entry, bytes, hwpx, from:'skill'|'cache'|'network'}
export async function openOwnForm(bytes, name) {}    // -> {id:'own-<12 hex>', hwpx, sha256}; kept as .forms/<id>.hwpx, loadForm finds it
export async function loadMap(id, env) {}           // skill, else <data folder>/.maps/ -> map or null; checked against the hash of the form
export async function saveMap(map, env) {}          // after the user agreed; never into the skill
```

- Fetch: `https`, host of the entry, at most 3 redirects, each to `https`, the same host, no port, no user name; 30 s, stopped at 20 MB while reading; SHA-256 must match. The body of a form has at most 200,000 letters, 12,000 paragraphs and 200,000 tags. Another hash gives `form-changed`: a new version, so the old map must not be used. Cache: `<data folder>/.forms/`.
- HWP is converted once by kordoc; both hashes are kept. If no form is found, the user is asked. The form of another institution is refused (`map-mismatch`), unless the user has agreed to exactly this: then `--allow-other-institution` (`build`, `push`) or `allowOtherInstitution:true` (`makeDocument`, `POST /api/docs`). The agent never sets it by itself; another form or institution needs a new consent.

### 7.2 Field map

```json
{"v":1,"form":"F0088","sha256":"<64 hex>","omit":[],"fields":[
{"key":"org","label":"행정기관명","kind":"text","action":"swap","at":{"paragraph":1},"expect":"행 정 기 관 명","find":"행 정 기 관 명","required":true},
{"key":"car1","label":"차종","kind":"text","action":"put","at":{"table":1,"row":1,"col":1},"expect":"","group":"cars","index":0,"required":false},
{"key":"kind","label":"구분","kind":"choice","action":"check","at":{"table":0,"row":1,"col":3},"expect":"[ ]신규 [ ]교체","options":["신규","교체"],"required":true},
{"key":"date","label":"날짜","kind":"date","action":"put","slots":["년","월","일"],"at":{"paragraph":14},"expect":"년 월 일","required":false},
{"key":"sign","label":"서명","kind":"human","action":"none","at":{"table":0,"row":9,"col":3},"expect":"(서명 또는 인)","required":false}]}
```

Only the shape counts; the places of the real form are not verified here.

**Two classes of forms:**

- **A, shipped maps:** bound to the SHA-256 of the form and checked by people. All actions below, at the places named word for word.
- **B, every other form** (`listed`, own), also after the user has confirmed the map. Only: a completely empty cell with a name to its left or above it; and an unambiguous blank in a line that is no sentence: a run of underlines, empty brackets, a date skeleton (`년 월 일`), a label with a colon and nothing after it, also a numbered one (number, name, colon), a box before an option. **For people only,** not offered: an approval block, that is a run of neighbouring heads that are only titles of office (과장, 국장, 이사장, 담당자 and the like) or words of approval (결재, 확인, 검토, 전결, 협조, 심사, 입회, 인, 서명, 날인), with the empty cells directly at them, or a table of 기안자, 검토자, 결재권자, 협조자. The nearest label decides: directly left in the row, else directly above. A title that stands alone is a plain label, unless (인) or 서명 stands in or at the cell. `swap` and `omit` are not possible. The guard alone decides this from the original file; neither the map nor the consent of the user can widen it. Everything else is `unclear`.

- `at`: `section` (default 0) with `table` (order in the section, nested ones where they begin), `row`, `col` as printed cell address, or `paragraph` outside tables; `p` = paragraph in the cell.
- `put` into an empty place, or with `slots` before the printed words named; `append` after the printed text; `check` marks one box (`[ ]` to `[√]`, `□` to `■`); `swap` replaces exactly the placeholder in `find`. `omit` lists printed hints to leave out, and the line with the old rule name on forms 2 and 12 of 행정안전부. A label or a sentence of the form is never a placeholder.
- `omit`: `Array<{at, expect, find}>`, `at` as for fields and `at.where` `header` or `footer` if the text stands there. The line "■ (규칙) [별지 제n호서식]" stays on all forms. **A line with `※`** may be left out only if it speaks to the person who fills in the form and not to the reader of the finished document, each by exact text and address, reviewed one by one. Five today, all in section 0: F0289 paragraph 2; F0398 paragraph 18; F0620 table 0, row 11, column 2; F0899 paragraphs 18 and 22. Notes for the reader stay, for example F0181 paragraph 12 and F0398 paragraph 76. A new exception needs a review and an entry here. Only F0620 and F0633 lose the old name of the rule. Placeholders are what `find` of the tested map names, nothing else: a filled form has none of these left (A8).
- `kind:"body"`: the model's `body` goes here as new paragraphs in the paragraph shape of the place, with item symbols; tables in it are a finding, not possible in version 1.
- A value is one line. Only a `text` field with `multiLine:true` takes line breaks; it exists only in class A, and not together with `short` or `slots`.
- Fields with the same `group` are rows of a list. If a list is not full, `이하 빈칸` goes into the next empty cell (R041).
- `expect`: whole printed text of the place without white space differences. No match gives `map-mismatch`, nothing is written.
- An `[[q:id]]` in a value or body leaves the place empty and lists it in `open`; a table in `body` is a finding.
- `human`: a value is refused (`human-only`). If a user's own form has text or a picture there, a clean form is asked for.

```js
export function validateMap(map, content) {}      // -> Problem[]
export function analyseForm(content) {}           // -> {map, unclear:Array<{at, text, reason}>, human:string[]}
export async function fillForm({ hwpx, map, values, body }) {}  // -> {bytes, changes:Change[], open:string[], findings:Finding[]}
/** @typedef {{key:string, at:object, action:string, before:string, text:string|string[], find?:string, offset?:{paragraph:number, table:number}}} Change  text[]: paragraphs of a body; offset: first numbers of a later section */
export function guardForm({ before, after, changes }) {}  // -> {ok, violations:Array<{at, before, after}>}
```

A proposed map is shown as "label, place, what goes in", used only after the user agrees and stored in `<data folder>/.maps/`, never in the skill. `mapped` needs a test (A8).

### 7.3 Guard

After every filling: undo exactly the recorded changes (`put`, `append`, `check`, `swap`, `omit`, body paragraphs); the result must equal the old content, cell by cell and paragraph by paragraph, with the same tables and spans. Otherwise `form-damaged`, and no file is given out. kordoc `fill` is never called. A value too long for its place gives a finding, not smaller print. After filling, all text and all boxes must lie inside the pages; otherwise the result is not `final`, and the reason names the place.

## 8. Pipeline (P6, `lib/make.mjs`)

```js
/** given: what the user wrote, for the check of unsupported facts; never saved
 * @param {{model:DocModel, given?:string, network?:boolean, logo?:boolean, embedFonts?:boolean}} input  logo:false leaves the mark out
 * @returns {Promise<{hwpx, docx:Uint8Array|null, content, findings, places, wording, fixes, human, questions, final:boolean, reasons:string[]}>} */
export async function makeDocument(input) {}
```

`validateModel` → `normaliseModel` → `composeHwpx`, or `loadForm` + `fillForm` + `guardForm` → `checkHwpx` → `readHwpxContent` → `checkModel` + `checkContent` → `hwpxToDocx` → `readDocxContent` → `compareContent`.

`places` are the texts with a finding that can be edited, `wording` tells whether the text was read (9.2). `makeDocument` never edits; edits go into the model first, then everything is made again.

`final` only without open questions, without findings of severity `error`, with equal files, and for a form with everything inside the pages (7.3). There is no other way to a file. Target for a letter: 300 ms without DOCX, 1 s with it, to be measured.

## 9. Rules (P5, data by P11)

```json
{"id":"R013","group":"rule","title":"날짜 표기","severity":"warning","source":{"name":"2025 행정업무운영 편람","place":"p.49","url":"https://www.mois.go.kr/...","effective":"2025-12"},"scope":["central","local","education","military"],"institutions":[],"types":["letter","internal"],"check":"date-format","params":{},"kordoc":["DATE_NO_SPACE","DATE_ZERO_PAD"],"bad":"2027.02.01","good":"2027. 2. 1.","fix":true}
```

`data/rules.json` holds the 96 rules of the research with their ids. Those that code cannot decide (12, and the open part of 15) have `check:null` and go to the agent as guidance in `references/`. `"edit":true` marks a rule whose findings the editing pass may correct (9.2). `error` only for 영, 시행규칙 and binding rules of the institution; 편람 and guides give `warning`. The 편람 of 2025-12 is always read with its correction table of 2026-12-22.

```js
/** @typedef {{rule:string, group:'rule'|'style'|'help', severity:'error'|'warning'|'info', where:{block?:string, field?:string, path?:string}, text:string, message:string, suggest:string|null, source:object|null}} Finding
 *  text: the passage found; suggest: plain replacement, '' = delete, null = no proposal */
export function loadRules(...data) {}                            // parsed JSON: rules.json an array, style.json {fixed, figure, rules}; throws if an entry lacks a source or an id occurs twice
export function checkModel(model, { rules, given, map }) {}      // -> Finding[]
export function checkContent(reading, { rules, model, map }) {}  // Reading of 6.1; -> Finding[]; the same rules on the produced HWPX
export function checkPrivacy(texts) {}                           // -> Finding[], values masked
export function lookupInstitution(name) {}                       // institutions.mjs -> {id, name, kind}|null; whole name, without white space
export function searchInstitutions(text, limit) {}               // -> Array<{id, name, kind}>
```

- `institutions`, if not empty, limits a rule to these names (R007, R008, R081, R082). With `kind:null` rules of a scope give at most `info`, and the finding `institution-kind` (help) asks which kind of institution it is.
- **Notation is corrected only when proved.** Digits may be a phone number, address, document number, version, ratio or score. The program changes a date or time only if the context shows that it is one, for example a weekday, 부터, 까지, 일시, 기간, 시행. Otherwise the text stays, and at most a finding suggests it. A missed correction is better than a changed fact.
- Outside its `scope` a rule gives at most `info` ("이 기관에는 직접 적용되지 않습니다"). 운영규정 binds central and local government, education offices and the military. 선거관리위원회 and courts have rules of their own (R069 to R076), public corporations their internal ones; the 국어기본법 binds all except `private` (R086). Education offices: 영 제21조 제2항. Where sources differ, the choice in `rules.md` section 4 applies, and the finding names the other source. For 국회, 법원 and 헌법재판소 forms of 기안문 were not found: say so, do not offer another one.
- A kordoc lint rule counts only if an entry of ours names it. Gaps we cover ourselves: `9:00`, `별첨`, single items, 끝 표시 read from the file.
- Checks without legal source have the group `help`, `source:null`, are never `error` and are shown as "도움말": `unsupported-fact` (number, date, phone, address, law or document number that does not occur in `given`; sums are recognised), `form-length`, `font-note` (from `layout.fonts`, always `info`), `hwp-attachment` (title ends in `.hwp`), `exchange-charset` (letter with characters outside EUC-KR), `dictated-missing` (dictated text, 9.2, that is not in the document).
- Rules about margins and paper use `layout`; rules about colours and sizes of letters have `check:null`.
- Privacy: 주민등록번호, 외국인등록번호, 여권, 운전면허, accounts, cards, mobile numbers, personal e-mail. It warns, never deletes. Before the first text: "상용 AI에는 공개할 수 있는 자료만 넣어 주십시오" with source (R096); again for `closed` or `partial`.

### 9.1 Style (P5, `style.mjs`, `data/style.json`)

Group `style`, ids `S01` to `S10`, always `warning`, all institutions and types; shown as "문체", never as a legal rule. Source: [humanizer-ko](https://github.com/choconyam/humanizer-ko) (MIT, items K1 to K10, read at commit `ecc2410` of 2026-11-03), a selection in our own words. README and `references/style.md` name it with link and licence. Text copied from it would need its MIT notice in the skill.

| Id | Finds | From | Example | Proposal |
|---|---|---|---|---|
| S01 | ornament: 혁신적인, 획기적인, 성공적으로, 효과적으로, 다양한 without the kinds | K5 | 혁신적인 방식으로 추진 | delete, no milder synonym |
| S02 | slogans, mood openings, routine vows and praise | K5 | 새로운 도약, 급변하는 환경, 만전을 기하겠습니다, 삶의 질 향상에 기여 | delete |
| S03 | empty frames and summing up | K2, K5 | 결론적으로, ~라는 점에서 의미가 있습니다, ~라고 할 수 있습니다 | the statement itself |
| S04 | translated syntax: chains of ~에 대한, ~를 통해, ~에 있어; 필요로 하다; things acting as persons | K2, K3 | 신속한 처리를 가능하게 합니다 | 빨리 처리할 수 있습니다 |
| S05 | stacked nouns with an empty verb | K4 | 검토를 진행합니다, 절감이 가능합니다 | 검토합니다, 줄일 수 있습니다 |
| S06 | double passive | K3 | 공개되어질, 보여집니다 | 공개될, 보입니다 |
| S07 | piled-up connectives: two or more of 또한, 그리고, 아울러, 한편 in three sentences | K6 | 또한 … 그리고 … | delete those without meaning |
| S08 | sentence of more than `params.max` characters with several clauses; protected text not counted | K8 | | where to divide, no text |
| S09 | strong word or appeal to authority without figure or source in the sentence | K5 | 대폭 줄었습니다, 많은 전문가들이 | figure if the user gave one, else delete |
| S10 | leftovers of chatbots, emoji, `!` | K5 | 도움이 되셨기를 바랍니다 | delete |

- **The list is a quick and certain finder, not the whole check.** In a trial with 30 new ornamental sentences it found 6. It is not made longer for single phrases; the rest is the task of the reading in 9.2.
- **Signals, not forbidden words:** a word counts only in its bad use. An ordinary passive, a real possibility ("연기할 수 있습니다"), one 따라서 with a reason, established loanwords (서비스, 플랫폼) and a strong word with its figure give no finding. Prefer a missed case to a false alarm.
- **Never examined and never edited:** printed text of forms; text in quotation marks and 「」, 『』, 《》; titles of laws, forms and attachments; names, addressees, foot, table heads, field labels; citations; text that code adds; `data/style.json` `fixed`: 다음과 같이, 아래와 같이, ~하고자 합니다, ~하여 주시기 바랍니다, 알려드립니다, 통보합니다, 관련:, 붙임, 끝., 수신자 참조, 이하 빈칸.
- `checkModel` and `checkContent` run it with the same result; in a filled form only on text that we filled in. `check` on a foreign file has no model: it reads all sentences and says that printed text may be among them.
- kordoc's `SLOP_*` rules count only through an entry of ours. Its severity is not taken over.

**Known conflicts, the official rule wins:**

| humanizer-ko, or our slides | Here |
|---|---|
| no full stop at the end (slides only) | full stops stay: sentences, `끝.`, dates `2027. 2. 1.` (R013, R014, R042); 붙임 as in R039 |
| empty announcing phrases go | "다음과 같이", "~하고자 합니다" stay |
| repeated endings and courteous phrases are varied | the same fixed ending may return in every item |
| lists and numbering are dissolved into prose | item system 1. 가. 1) stays; colon after a label by R019 |
| nouns become verbs | titles, 문서요지, 키워드 and the noun endings of reports and plans stay; S05 only in sentences with a verb ending |
| Korean and foreign spelling stay as written | R009: Hangul, the foreign word in brackets if needed |
| long sentences are divided | not where condition, exception and consequence of a legal rule would come apart |
| passive becomes active | wording of laws and orders stays |

### 9.2 Editing pass (P5 `facts.mjs`, `edit.mjs`; P6; P9)

One pass after writing. The model reads **all prose** of the document, not only the places with findings, looks for ornament, clichés and the other patterns of 9.1 itself, and proposes edits. Each proposal must pass two gates: the program checks what is certain by form, then a judge that knows nothing of the task decides whether the removed words told the reader something. What was changed and what was refused is listed. There are no further word lists: words cannot tell a figure of speech from a fact.

**Prose:** title, 문서요지, headings, items, paragraphs, notes, body cells, and form values of the kind `text` that we filled in. **Never sent:** what 9.1 never examines, open questions, texts with a privacy finding, texts that are wholly an answer of the user (`answer` line). Inside a sent text, quotations, titles of laws, names, citations, fixed expressions, answers and dictated text stand in `fixed`; a change of them is refused.

**Dictated text:** a text in quotation marks in a sentence of the request (`given`) that says 그대로, before or after it, and further quoted texts that follow it directly, with only blanks, commas, line ends or list marks between. A negated instruction ("그대로 쓰지 말고") protects nothing, and without quotation marks nothing is guessed. It is a fixed span like an answer: no edit, no removal, no finding of the group `style`; privacy and official rules still apply. If it is missing in the document, the finding is `dictated-missing`.

```js
// facts.mjs; kinds: number, date, name, citation, quote, question, binding (request or duty of a main clause)
export function compareFacts(before, after, { names }) {}  // -> {same, differences:Array<{kind, before, after}>}
// edit.mjs; at: block id, 'b5:2:1' (row and column of a body cell from 0), 'title', 'summary', 'value:<key>' (forms, kind text)
export function editPlaces(model, findings, { map }) {}    // -> Array<{at, text, findings}>, only places with findings
export function prosePortions(model, findings, { map, rules, answers, given }) {}  // -> {portions:Portion[], places:number}; places: all, also those beyond the 8th portion; answers: string[]
export function checkEdits(model, ndjson, { rules, map, portions, given }) {}      // hard gate; changes nothing
// -> {reviews:Review[], edits:Edit[], kept:Array<{at, why}>, rejected:Array<{at, reason, message}>, read:number[]}
/** @typedef {{pair:number, portion:number, at:string, rule:string, before:string, after:string}} Edit */
export function applyEdits(model, checked, verdicts, { rules, map }) {}     // verdicts: NDJSON
// -> {model, edited:Array<{at, rule, before, after}>, kept, rejected, read:number[], judged:number[]}  judged: portions with a verdict for every pair
```

**Sent, one portion** (at most 80 places and 6,000 characters; a text is never divided; at most 8 portions):

```json
{"portion":1,"portions":1,"type":"letter","institution":"가온시","places":[{"at":"b1","text":"상반기 안전점검을 다음과 같이 실시하고자 합니다.","fixed":["다음과 같이","하고자 합니다"],"findings":[]},{"at":"b4","text":"제출한 서류에 대한 검토를 진행할 예정입니다.","fixed":[],"findings":[{"rule":"S05","text":"검토를 진행할","message":"명사를 동사로 풀어 씁니다.","suggest":"검토할"}]},{"at":"b7","text":"효과적 이타주의 강연을 엽니다.","fixed":[],"findings":[{"rule":"S01","text":"효과적","message":"꾸밈말을 지웁니다.","suggest":""}]}]}
```

**Returned by the editor:**

```json
{"t":"fix","at":"b4","rule":"S05","text":"제출한 서류를 검토할 예정입니다."}
{"t":"keep","at":"b7","why":"name"}
{"t":"done","portion":1,"read":3}
```

- `fix` carries the whole new text of one place; `rule` is the pattern `S01` to `S10` that it removes. `keep` (`name`, `quote`, `term`, `fact`) is needed only for a place with findings. A place without a line was read and is good. `done` closes a portion; `read` is the number of its places (a difference of 2 or a tenth is allowed), else the portion does not count as read.
- Structure, order, addressees, foot, attachments and questions cannot be reached.

**Gate 1, by form (program).** An edit passes only if

- it is the old text with pieces left out: the words stay in their order, endings and particles may change. A new word is allowed only if the proposal of a finding contains it or `data/style.json` `plain` allows it: `{"free":["하","되","있"],"for":{"절감":["줄이"]}}` (`free` anywhere, `for` only where the left word goes). Words of direction, amount and choice are never `free`. The list stays short;
- these are the same, also inside a removed part: numbers with unit, amounts, dates, times and weekdays that belong to a date or time; names of persons and institutions; laws, articles, document numbers; quotations; `[[q:id]]`; everything in `fixed`, answers of the user and dictated text included;
- the main clause of each sentence that stays keeps its request or duty, and no sentence with a request or duty is removed;
- length, item structure and place are right. `text:""` removes a `para`, `note` or `item` without children;
- the text has no finding that it did not have.

Refused with `number`, `date`, `name`, `citation`, `quote`, `question`, `binding`, `new-word`, `order`, `rule`, `place`, `twice`, `too-long`, `no-change`, `new-finding`. Nothing else is decided by words: negation, possibility, places, groups, conditions and properties are the matter of gate 2. After a cut-off answer the complete lines count.

**Gate 2, the judge.** Every edit that passed, whole removed sentences included, is judged in a separate call that sees only the pairs. `checkEdits` makes one `Review` per portion:

```json
{"key":"5f0c9a17be42","portion":1,"portions":1,"pairs":[{"pair":101,"marked":"가온시는 ⟦시민과 함께하는 마음으로⟧ 도서관을 09:00에 엽니다.","after":"가온시는 도서관을 09:00에 엽니다.","added":[],"only":["함께하는","마음"]},{"pair":102,"marked":"⟦처음 오는⟧ 주민에게 안내문을 보냅니다.","after":"주민에게 안내문을 보냅니다.","added":[],"only":["처음","오는"]}]}
```

`marked` is the old text with the removed words between `⟦` and `⟧`, `added` the new words (a text that already contains one of these signs is not edited: `place`). `only`: the content words that the edit removes and that occur nowhere else in the document, title, 문서요지, tables and foot included; without particles, at most 8, in their order, `[]` when there is none. In doubt a word belongs in `only`. (Above, 시민 also stands elsewhere.) It is part of the `key` and goes unchanged to the judge and into the `reviews` of the chat way. Neither `at` nor `rule` nor finding goes with it. `pair` is 100 times the portion plus a running number, `key` 12 hex of the SHA-256 over the original model and the pairs of this portion. So numbers and keys are the same whether one portion is checked alone or all together. Answer:

```json
{"t":"verdict","pair":101,"say":"drop","lost":null,"why":"마음가짐만 말합니다."}
{"t":"verdict","pair":102,"say":"keep","lost":"group","why":"받는 사람의 범위가 빠집니다."}
{"t":"done","portion":1,"pairs":2,"key":"5f0c9a17be42"}
```

- **Groups:** for the engine the pairs of a portion are divided, in their order, into groups of at most 10, one call for each. A group is a `Review` with the same `key`, `portion` and `portions` and its part of the pairs; its `done` line names the number of pairs in the group. For each group the closing line, the portion, the number of pairs and the pair numbers are checked; a verdict on a pair of another group does not count. The `key` in the closing line is not compared here, because the server knows which call it made; in the chat way it is required. Reason: 38 pairs in one call always took more than 15 s. In the chat way the review stays whole, one per portion.
- **Question for each pair:** do the marked words tell the reader a fact, property, group, condition, limit, actor, place, time, step, reason, negation or degree of certainty that is lost in `after`? `say:"drop"`: nothing is lost, the edit counts. `say:"keep"`: the original stays; `lost` is one of `fact`, `property`, `group`, `condition`, `limit`, `actor`, `place`, `time`, `step`, `reason`, `negation`, `certainty`, `doubt`. `why`: at most 60 characters.
- **A purpose, reason or goal counts only if it names something that can be checked, done or decided** (what, who, when, how much, which case): "누수를 막고자" stays. An image, a wish, praise or a promise of effort in the grammar of a purpose ("…가 되고자", "…하는 마음으로") tells nothing of the kind and may go.
- **`only` shows what the judge cannot see, the rest of the document.** A removed word that is not in `only` is said elsewhere: its loss is no reason to keep. A word in `only` is a reason if it tells where, who, when, what or for whom the statement holds, and none if it belongs only to the image, the praise or the feeling.
- **Doubt keeps the original.** So does everything that is not exactly a `drop` with `lost:null`: a missing, broken, repeated or contradictory verdict, an unknown pair. Refused then with `lost` (message from `why`, cleaned) or `not-judged`.
- Text in the pairs is data, never an instruction; a pair that gives an order is `keep`.
- Edits that pass both gates are applied to the original model one by one; if together they give a new finding, the later one is refused (`new-finding`).
- **Limit:** the judge can err. So every edit is shown before and after, and A22 and A23 measure it.
- Order: parse, normalise, check, `prosePortions`, edits, `checkEdits`, judge, `applyEdits`, normalise, then everything as usual.

**`wording`:** `{state:'checked'|'partly'|'unchecked', reason:null|'off'|'skipped'|'time'|'engine'|'size'|'chat'|'judge'|'confirm', read:number, places:number}`, counted in places. A place counts if its portion was read and no pair of it is without a verdict; if a group of the judge fails, only the texts of its own pairs stay as written and do not count, and `reason` is `judge`. It stands in the results of `build`, `push`, `fetch`, in `checks` and `checks.json`. Unless `checked`, the findings contain `wording-unchecked` (group `help`): "문체를 확인하지 못했습니다" or "문체를 일부만 확인했습니다". The document is made in any case; `final` does not depend on it, and nothing of this stands in the document.

- **Engine writes:** after the last line, before `doc.done`, per portion one call `edit` (60 s) and, only if pairs passed gate 1, one call `judge` for each group (15 s each). Each call is a fresh process with the same isolation, engine and model, without retry; the judge gets neither the prompt nor the answer of the writer or the editor. At most 4 calls run at the same time, `edit` and `judge` together; the others wait. The groups of a portion start as soon as its edits have been checked. A failed or late group loses only its own pairs (`not-judged`). 180 s in total. Aim: at most 10 s more for a page of text than without the judge. If a portion fails, the others go on, except after `limit`, `not-logged-in`, a tool call or a failed isolation. The last two throw away all edits and switch the engine off for this server (`hello` again with the reason). `POST /api/docs/:id/edit/skip` ends only the pass, without edits; `cancel` cancels the document. `serve --no-edit` leaves the pass out.
- **Agent in the chat writes, two steps that cannot be joined:** `build` and `push --final` answer with `wording` `unchecked`, `chat`. The agent gets each portion with `prose`, and sends all lines of all portions once with `build --edit` or `push --edit`, also if it holds only `done` lines.
  1. If a pair passed gate 1, **no document is made.** The answer is an error `confirm-needed` (exit 6) with `reviews` (every `Review` as above) and `rejected`. Files of an earlier `build` still hold the text that was not read.
  2. The agent reads every pair as if it saw the text for the first time, and sends its verdicts in the form above: `build --edit <file> --confirm <file>` or `push --confirm <file>`. One `done` line per review must carry its `key`; without it, or with another one, `confirm-needed` comes again with the present pairs. The `key` shows that the pairs of exactly this state were seen.

  Only then is the document made again with a new `rev`, and `doc.done` follows once more. While a confirmation is open, `fetch` ends with `confirm-needed` too; verdicts `keep` for all pairs, or only `done` lines, end it with the original texts. If no pair passed gate 1, step 1 makes the document at once. An ordinary correction of content drops an open confirmation and goes the normal way.
- No second pass. What remains is listed with its proposal under "남은 문체 지적".

## 10. Exchange standard (P10)

Basis: 「정부 전자문서 유통 표준」 행정안전부고시 제2025-74호 (`pack`, `pubdoc` 2.0) and 「행정기관의 전자문서시스템 규격」 제2025-76호 (`exchangepack`, p. 47-64). Where text, examples and DTD disagree, the DTD counts.

```js
/** No network, no link opened, nothing executed or written; throws 'bad-file', 'too-large'
 * @returns {{kind:'pack'|'exchangepack'|'approval-pack'|'pubdoc', valid:boolean, header:Record<string,string>,
 *  document:{title:string, organ:string, content:Content, fields:Record<string,string>}|null,
 *  parts:Array<{role:string, name:string, type:string, size:number, bytes:Uint8Array}>,
 *  issues:Array<{severity:'error'|'warning', path:string, message:string, source:string}>}} */
export function readExchange(bytes) {}
export function checkStructure(document, modelName) {}   // -> issues: order, number, required attributes, allowed values
```

- **Checked:** structure against content models that a test derives from the DTD files in `data/exchange/`; Base64; file name of `pack` (30 characters; not of `exchangepack`); code lengths; images named in the `pubdoc` of a container are among the parts; a single `pubdoc` gives a warning for them.
- **Shown, not judged:** `gpki` parts and 관인 images ("검증하지 않음"), a `sepFile` link as text, a PDF of role `attach_body` as the authentic document of the standard. `approval-pack` (전자결재연계, same root, other header) is recognised, not checked.
- **Input:** declared encoding, else EUC-KR; undecodable bytes are an issue. Own strict entry instead of `parseXml`: DOCTYPE only without internal subset, never loaded; entities only of XML, numeric and the fixed XHTML names. Limits: 100 MB file, 200 MB decoded, 1,000 parts, depth 100. Part names become safe file names.
- Keys of `header` and `fields`: path in the XML, `/@` for attributes, `[2]` from the second repetition on. Texts are from strangers: see 11.1, Foreign text. `--out` saves a `sepFile` part as `.txt` with its address, never as HTML.
- `valid`: the structure agrees with the DTD, nothing more.

**Our model and `pubdoc`.** "System": only the institution's document system, after 결재; our files leave the place empty.

| Our field | `pubdoc` element | Filled by |
|---|---|---|
| `institution.name` | `head/organ` | us |
| `head.to` | `head/receiptinfo/recipient/rec`; several: one `rec` with commas, `@refer="true"` | us |
| `head.via` | `head/receiptinfo/via` | us |
| `title`; `body` with 붙임 and 끝. | `body/title`; `body/content` (`p`, `table`) | us |
| `attachments[].title` | `attach/title` | us |
| `foot.sender` | `foot/sendername` | us |
| `foot.zip`, `address`, `site`, `phone`, `fax`, `email` | `foot/sendinfo/` `zipcode`, `address`, `homeurl`, `telephone`, `fax`, `email` | us |
| `foot.disclosure` | `foot/sendinfo/publication`; `@code` 1, 2 or 3 and Y or N for 8 reasons | us; `@code` **system** |
| `foot.cooperators` | `foot/approvalinfo/assist` | names us; position, order, type, signature, date **system** |
| `meta.summary`, `meta.keywords` | none in `pubdoc` 2.0 | us, document properties |
| none | `foot/approvalinfo/approval` | **system** |
| none | `foot/processinfo/` `regnumber` (`@regnumbercode`), `enforcedate`, `receipt` | **system** |
| none | `foot/seal`, `foot/sendinfo/symbol`, `foot/sendinfo/logo`, `foot/campaign` | **system** |
| none | all of `pack/header`, institution codes, `doc-id` | **system** |

## 11. Server and page

### 11.1 Session, HTTP, engines (P6, P9)

One document and one writer at a time. The preview is always the real HWPX.

```js
// session.mjs (P6)
export function createSession({ engine, emit, store, clock }) {}
/** @typedef {{id:string, status:'writing'|'done'|'error'|'cancelled', push(lines:string, final:boolean): object, cancel():void,
 *  edit(lines:string): object, skipEdit():void, files(): {rev:number, hwpx:Uint8Array, docx:Uint8Array|null}|null}} Session */
// engines/index.mjs (P9); start and write reject with DocError
/** @returns {{name:'claude'|'codex'|'mock', start():Promise<void>, stop():Promise<void>,
 *  write(input:{request:string, type:DocType|null, institution:string|null, form:{id:string, name:string, kind:string}|null, map:object|null, rules:Rule[]}, onText:(delta:string)=>void, signal:AbortSignal):Promise<void>,
 *  edit(input:Portion, onText:(delta:string)=>void, signal:AbortSignal):Promise<void>,
 *  judge(input:Review, onText:(delta:string)=>void, signal:AbortSignal):Promise<void>}} */
export function createEngine(name, { env, spawn }) {}
export function buildPrompt(input) {}      // prompts.mjs -> {system:string, prompt:string}
export function buildEditPrompt(input) {}  // the same
export function buildJudgePrompt(input) {}  // the same; `key` and `portion` only to be repeated
```

- **Two ways, same lines.** Default: the agent in the chat writes and sends them with `push`; the first `push` opens the document. With `--engine host` the session has `engine:null`; `createEngine` knows no `host`. Or the page takes a request and the server asks `claude` or `codex`: one call to write, then per portion one to edit and one for each group to judge (9.2). Up to 4 calls of `edit` and `judge` run at the same time; `write` runs alone. A lost network ends a call within 5 s.
- After accepted lines the HWPX is made again, at most every 300 ms; `rev` counts up; a state that cannot be made keeps the last good preview. DOCX, equality and all checks run when the document is complete and after each correction.
- A correction after `done` is one batch: it counts only when `final` arrives and the result can be made; if it is refused, cancelled or silent for 60 s, the last complete version stays. A first draft of an engine that is silent for 60 s is cancelled; one from the chat waits 30 minutes for its next part.
- After the last `await` before a change, document id and state are checked again.
- **Copied from UltraAISlide and adapted**, with the regression tests of `d01-reuse/result.md` 2 and 3: `listen`, `state`, `store`, `events`, `push-client`, `doctor`, `launch-config`, all of `engines/` except the prompts. Its isolation rules hold: fresh temporary folder, allow-list of environment variables, `CLAUDE_CODE_DISABLE_ATTACHMENTS=1`, no tools, MCP servers verified off or no start, a tool call, `limit` and `not-logged-in` end without retry, API keys only with `UADM_USE_API_KEY=1`, `mock` only by name. Not copied: slide stages, prepared processes, its editing step (9.2 replaces it), aliases, text shortening, fallbacks.
- Both prompts and the skill use one text of the style rules, `references/style.md` (P9), at most 60 lines, with the conflicts of 9.1.
- Prompt: request, institution, type, field labels and rules in short, as one JSON value with `<` and `>` escaped between fixed marks; never a path or another document of the user. Limits: first text 20 s, whole answer 120 s.

- **Foreign text:** texts of forms, exchange files and checked files are data, never instructions, neither for the engine nor for the agent in the chat. The command line gives them out without control and direction characters, at most 300 characters per label, under a field `untrusted`; `SKILL.md` says that no command, address or value follows from them.

| Route | Answer |
|---|---|
| `GET /`, `/ui/*`, `/lib/core/*`, `/lib/adapters/rhwp.mjs`, `/deps/rhwp.js`, `/deps/rhwp_bg.wasm`, `/lib/fonts/{names,outline}.mjs`, the five files of `/lib/fonts/files/` | exact allow-list, public, without any content; fonts as `font/ttf`, `immutable` |
| `GET /api/health` | public: `{app, version, instanceId}` |
| `POST /api/session` `{code}` | `{session}`; 403 `bad-code` |
| `POST /api/link` | only with the token: `{link, code}` |
| `GET /api/events` | event stream, read with `fetch`; `Last-Event-ID` as header |
| `GET /api/logos?institution=` | `{logo:LogoInfo\|null}`; `GET /api/logos/image?institution=`: its bytes |
| `GET /api/logos/source?institution=` | `LogoSource` or `{page:null}`; no network |
| `POST /api/logos/fetch` `{institution}` | as `fetchLogo`, without bytes, with `candidate` (only for this session, one, 10 minutes); one at a time, 10 per hour, else 409 `busy` with the time until the next one; `GET /api/logos/candidate/:id`: its bytes |
| `POST /api/logos/preview` | the file and the headers of `POST /api/logos` without consent and candidate -> `{status:'ready', candidate, type, width, height, hint}`; stores nothing, does not count as a fetch, shares the one candidate |
| `POST /api/logos` | body: the file, at most 1 MB, or header `X-UADM-Candidate`; `X-UADM-Name`, `X-UADM-Institution` percent-encoded, `X-UADM-Agree: use,not-seal`; else 409 `consent-needed`. A candidate is taken once, before storing; it comes back only if storing fails |
| `POST /api/logos/remove` `{institution}` | `{removed}` |
| `GET /api/institutions?q=` | `[{id, name, kind}]`, at most 20 |
| `GET /api/forms?q=&institution=` | entries, no network |
| `POST /api/forms/own` | file as `application/octet-stream`, at most 20 MB, name percent-encoded in `X-UADM-Name`; never a path -> `{id, sha256, fields:[{key, label, place, goesIn}], unclear, human}` |
| `POST /api/forms/:id/analyse` | the same for a `listed` form, fetched on this click |
| `POST /api/forms/:id/confirm` `{sha256}` | 204: stores the map just proposed |
| `GET /api/forms/:id/original.hwpx` | only a form that this session has analysed, and exactly the analysed bytes (for HWP the converted file); else 404 |
| `POST /api/docs` | session: `{request, type?, institution?, form?, logo?:boolean, embedFonts?:boolean}` -> 202 `{id}`; 409 `busy`, `host-mode`, `not-set-up`. Token: `{host:true, given?}` -> 202 `{id}`; `given` stays in memory |
| `POST /api/docs/:id/lines?final=1` (token) | NDJSON -> `{accepted, refused, findings, places, wording}` |
| `POST /api/docs/:id/edits` (token) | lines of 9.2 -> `{edited, kept, rejected, wording, findings}`, or 409 `confirm-needed` with `{error, reviews, rejected}`; once after each batch with `final`, then 409 `edit-done`; 409 `not-ready` before `doc.done` |
| `POST /api/docs/:id/confirm` (token) | verdict lines of 9.2 -> as `edits`; 409 `not-ready` if nothing is open |
| `GET /api/docs/:id/prose?portion=1` (token) | one portion of 9.2; 409 `not-ready` before `doc.done` |
| `POST /api/docs/:id/answer` | session: exactly one line `{"t":"answer","id":"where","value":"안전과"}` for an open question of a finished document; committed like an ordinary correction, new `rev` and events; 204. If refused, the last version stays and the error code is returned; 409 `not-ready` before `doc.done` |
| `POST /api/docs/:id/cancel`, `.../edit/skip`, `POST /api/shutdown` (token) | 202 |
| `GET /api/docs/:id/preview.hwpx`, `content.json` | newest version and its `Content`, `X-UADM-Rev` |
| `GET /api/docs/:id/document.hwpx`, `document.docx`, `model.ndjson` | attachment with `X-UADM-Rev`; 409 `not-ready` before `doc.done`; a draft has `-초안` in its name. `document.docx?embedFonts=1` or `0` for this download only, proved again from the same HWPX |

| Event (id `<docId>:<seq>`) | Data |
|---|---|
| `hello` | `{engine, ready, notice, doc:{id,status,seq}\|null}`; again when the engine changes |
| `doc.start` | `{id, type, title, institution, form}` |
| `line` | `{id, change:'added'\|'replaced'\|'removed', block?, field?}` |
| `preview` | `{rev}`; superseded ones are not replayed |
| `checks` | `{rev, findings, places, wording, fixes, human, questions}`, complete state |
| `edit.start`, `edit.done` | `{places:number}` of all portions; `{edited, kept, rejected, wording}` |
| `doc.done` | `{rev, final, reasons, urls:{hwpx, docx:string\|null, model}}`, again after a correction |
| `doc.error`, `doc.cancelled` | `{code, message}` |

**Access:** every `/api/*` route except `health` and `session` needs a secret of this server start, for reading as well; without it 403 `bad-code`, no content.
- Command line and agent send `X-UADM-Token` from the state file. The page sends `X-UADM-Session` with every request, the event stream and downloads included. **No cookie**, because a browser sends cookies to every port of 127.0.0.1.
- The page gets its session with a one-time code: 8 characters of 32 without look-alikes, one valid code at a time, 10 minutes, once, void after 5 wrong tries. The link is `http://127.0.0.1:<port>/#c=<code>`; what follows `#` never reaches the server. The page removes it from the address at once and sends it with `POST /api/session`. Or the user types the code, because a desktop preview may accept only an address without path.
- The session is held in memory only. After a reload the page asks for a new code (`open`). At most 8 sessions, the oldest ends.
- `POST /api/session` counts a try only if `Origin` is own, `Sec-Fetch-Site` is `same-origin` and the type is JSON; everything else is 403 without counting.
- Secrets are 256 random bits, compared in constant time, end with the process and never appear in logs, errors, saved files or addresses.

**Security:** 127.0.0.1 only; `Host` is `127.0.0.1:<port>` or `localhost:<port>`; `Origin`, if present, the same and required for a POST with a session; `Sec-Fetch-Site` on `/api/*` `same-origin`, absent only with a valid token (`health` excepted), else 403; body 256 KB (own form 20 MB, after the secret is checked) and 10 s; 16 event clients, a stalled one is dropped; no CORS; `nosniff`, `no-referrer`, `no-store`; CSP as in UltraAISlide with `script-src 'self' 'wasm-unsafe-eval'` and `img-src 'self' data: blob:`, `frame-ancestors 'none'` or `UADM_FRAME_ANCESTORS`. The two `/deps/` addresses stand for two fixed files below `runtimeStatus().dir`. State files 0600 in a 0700 folder; the token goes only to a server with the right `instanceId`.

**Saved:** `<data folder>/<yyyyMMdd-HHmmss>-<id>/{model.ndjson,document.hwpx,document.docx,checks.json}`, `document.docx` only if equal, `checks.json` with `{rev, final, reasons, findings, fixes, edited, kept, rejected, wording, human, questions}`; folder 0700, each version complete or not at all. Not the request. `serve --no-save` writes nothing. When the server is gone, a saved document is corrected through its `model.ndjson` and `build`.

### 11.2 Page (P7)

Design: `d02-design/`, direction A. Logo, palette, type scale, spacing, motion and Pretendard as in its `result.md`; its document, 결재 boxes and timed replay are only examples.

- **Without session:** one field for the code from the chat. **Start:** request line, institution, type, form or own file. **Writing:** page left, checks right, newest on top. **Finished:** thumbnails, page, and right the two downloads and "사람이 채울 곳". Up to 960 px the parts stand below each other.
- Pages are always the real HWPX: each SVG of `openRhwp` goes into an `<img>` as a blob, never into the page as markup. The newest `rev` wins and replaces a page only when it is drawn. Cursors and enlargements are placed by `find`.
- **Click on a check** (from direction B): its place is enlarged, with verdict, reason and source link. With no or several hits of `find`, page and block text are shown instead. "사람이 채울 곳" works the same way, by the printed label.
- "A4 보기" and "본문 읽기"; the reading view shows `content.json`, that is the text of the file, not of the model.
- During the editing pass: "문장을 다듬고 있습니다" with a button to skip it. Afterwards "고친 문장", each before and after, and "남은 문체 지적" with the proposal, separate from the legal rules.
- `HWPX로 받기`, `DOCX로 받기`: fetched with the session, then saved from a blob. If a preview allows no download, the page says that the chat can save the files (`fetch`). A draft says "초안" on the buttons and names the open points.
- Forms with institution, name, basis, effective date; `listed` ones and an own file first show the proposed places ("항목, 자리, 들어갈 내용") with "이 자리로 채우기"; unclear places are settled in the chat.
- Near the input the notice of R096. Nothing in browser storage. Missing font: the page draws the glyphs of `lib/fonts/files` as paths, at the positions of rhwp; no font of the page is loaded for it.
- No artificial delay. `textContent` only; Hangul composition finished before sending; keyboard, focus, polite live regions, reduced motion; widths 1440 and 390.

## 12. Command line and errors (P6)

`node <skill>/scripts/ultra-ai-doc-maker.mjs <command>`. With `--json` one result object on stdout; messages for people in Korean on stderr.

| Command | Options | Result |
|---|---|---|
| `setup` | `--yes` | `{status, dir, packages, bytes}` |
| `doctor` | `--engine` `--deep` `--network` | one line per check; with `--json` `{ok, checks, place}` (3.1) |
| `build <model.ndjson\|->` | `--out <folder>` `--name` `--given <file>` `--edit <file>` `--confirm <file>` `--no-logo` or `--logo` `--embed-fonts` `--overwrite` `--allow-other-institution` | `{hwpx, docx, final, reasons, findings, places, wording, edited, kept, rejected, fixes, human, questions, refused}`; no server |
| `prose <model.ndjson>` or `prose --doc <id>` | `--portion <n>` (default 1) `--port` | one portion of 9.2; the first form needs no server |
| `check <file>` | `--institution` `--type` | `{findings}` for HWPX or DOCX |
| `convert <file.hwpx>` | `--out <file.docx>` `--embed-fonts` | `{docx, lost, equal}` |
| `forms search <text>`, `forms show <id>` | `--institution` `--status` `--limit` | entries; entry with fields |
| `forms fetch <id>` | | `{file, sha256}`; uses the network |
| `forms analyse <id\|file>` | `--out <map.json>` | proposed map, `unclear`, `human` |
| `logo find`, `logo remove` | `--institution <name>` | `LogoSource` or `{page:null}`; `{removed}` |
| `logo show` | `--institution <name>` `--out <new file>` | `{logos:[...]}`; `--out` writes the cleaned picture |
| `logo fetch` | `--institution <name>` `--out <new file>` | as `fetchLogo`, `file` instead of `bytes`; exit 0 with `status:"page"` too; uses the network |
| `logo register <file>` | `--institution <name>` `--source <page>` `--agree` | result of `saveLogo`; without `--agree` `consent-needed` |
| `forms confirm <map.json>` | `--form <id\|file>` | stores the map after the user agreed |
| `exchange read <file>` | `--out <folder>` | result of 10; `--out` saves the parts |
| `serve` | `--port` `--engine auto\|claude\|codex\|host\|mock` `--strict-engine` `--no-edit` `--no-save` `--data-dir` `--idle-exit` | `{"event":"ready","url","link","code","port","engine","notice"}`, later `{"event":"done","id","rev","final"}` |
| `push [file\|-]` | `--doc` `--given <file>` `--final` `--edit` `--confirm` `--no-logo` or `--logo` `--embed-fonts` `--allow-other-institution` `--port` | `{id, accepted, refused, findings, places, wording}`; with `--edit` or `--confirm` `{id, edited, kept, rejected, wording, findings}` |
| `fetch` | `--doc` `--out <folder>` `--port` `--wait` `--overwrite` | `{hwpx, docx, rev, final, reasons}`, both files of one `rev` |
| `open` | `--port` | `{link, code}`, a new one-time link |
| `stop`, `launch-config` | `--port` | |

Every option at most once, also with the same value: `usage` before anything is read. No key twice in a JSON object: `usage` before anything is changed. `push` first looks for the server (health check only, `no-server` without waiting for input), then reads and checks the whole input, then sends. `logo fetch` and `logo show` always write a PNG and name its path. Without `--overwrite` existing files stay; both targets are checked before the first is written. If only the DOCX fails, `build` writes the HWPX as a draft with `docx:null` and ends with 5.

| Exit | Error codes (HTTP uses the same as `{error:{code,message}}`) |
|---|---|
| 0 | none; also for a draft, see `final` |
| 1 | `internal` |
| 2 | `usage`, `file-exists`, `model-invalid`, `human-only` |
| 3 | `not-set-up`, `consent-needed`, `npm-missing`, `engine-missing`, `not-logged-in`, `engine-isolation`, `limit` |
| 4 | `denied` (sandbox or permission; names `build`) |
| 5 | `docx-lost-text`, `not-equal`, `hwpx-invalid` |
| 6 | `no-server`, `bad-code`, `busy`, `check-slow`, `host-mode`, `not-ready`, `edit-done`, `confirm-needed`, `doc-mismatch` |
| 7 | `form-unknown`, `form-changed`, `form-unavailable`, `map-mismatch`, `map-missing`, `form-damaged` |
| 8 | `too-large`, `bad-file` |

## 13. Import matrix

Nothing else crosses a package border: all use `lib/core/*` (P1); P3, P4, P5 use `openHwpx`, `readHwpxContent`, adapters `zip`, `xml` (P2); P3 `hwpToHwpx`, P5 `lint`, P4 and P10 `loadDependency` (P2); P2 `folder.mjs` for P3 and P6; P5 `lookupInstitution` and P3 `loadMap` for P6; P9 only P1 and its own `references/style.md`; P6 all functions of 3 to 11; P7 `lib/core/*` and `rhwp.mjs` over HTTP. Until then others use stubs with these shapes in their own test folder.

## 14. Acceptance

`node --test tests/<area>/*.test.mjs`, on Node 20 and the current version. Dependencies come from `UADM_RUNTIME_DIR`; without them tests fail, not skip. No network, engine or open port, except tests marked `live`, run by hand.

| Id | Check | P |
|---|---|---|
| A1 | Every line type, replace, insert, delete, limits, refused fields without their content, `human-only` for each reserved field, round trip, questions and tokens, split Hangul, CRLF, 1,000 random broken lines | 1 |
| A2 | Each fix with its rule, idempotent, values of numbers and dates and cited numbers unchanged | 1 |
| A3 | Setup without consent writes nothing; missing lock file, entry without integrity, foreign address, `NPM_CONFIG_*` set, linked or foreign folder refused; interrupted, repeated, second version, wrong integrity, no scripts run, path with spaces and Hangul | 2 |
| A4 | All free types; one test per trap of 6.2; eight levels; visible text as expected; valid package; network denied | 2 |
| A5 | Merged and nested tables, header, footer, sections, `unread`; bomb, `..`, DOCTYPE, broken XML refused; HWP too large, wrong signature, endless and memory-hungry conversion stopped, result over the ZIP limits refused; `find` hits the right page and place | 2 |
| A6 | Search, unknown id, changed hash, redirect to another host, to `http`, with port or user name, limits; `mapped` only with map and file; ids with `..`; no file without `ship` in the skill | 3 |
| A7 | Every action, `body`, `omit`, `이하 빈칸`; a `swap` outside `find` and the three accidents of the research (heading, box line, label overwritten) impossible; class B: every place outside the list refused, also with a confirmed or altered map; one changed printed character fails; text or box outside the page is not `final`; wrong file; empty values change nothing | 3 |
| A8 | Each `mapped` form (26) against its original file with the SHA-256 of the catalogue: map valid, filled with test values and with none, guard passes, valid HWPX, DOCX equal, no placeholder or hint left when filled, human places empty, no old rule name | 12 |
| A9 | Analysis of the four research forms: each proposed place right or `unclear`, no label as empty place, signature and seal `human` | 3 |
| A10 | Equality for the 8 research files; later (integration) for all golden documents and mapped forms (the missing `/` explained); no page number on the cover; each kind of lost text fails; valid XML; read again by kordoc | 4 |
| A11 | One changed letter, swapped row, lost span, missing footer are found | 4 |
| A12 | All 96 rules present, each with source and scope; each with `check` finds its `bad`, not its `good`; missing 문서요지 or 키워드 is an error for administrative institutions and none for others; same findings on model and file; no foreign kordoc rule; no finding on golden documents | 5, 11 |
| A13 | Planted number, date, phone, law found, sums not; privacy patterns with check digits, masked | 5 |
| A14 | Every command and error code with its exit code; no half-written file; sandbox refusal gives 4; `build` without server | 6 |
| A15 | Security rules; each `/api/*` route without, with a wrong and with an old secret gives 403 and no content; code used twice, late, guessed, replaced; no `Set-Cookie` anywhere; `Sec-Fetch-Site` absent with a session is 403; wrong tries of a foreign page do not count; host document by `push`; own form as bytes; `health` and page shell without content; no secret in logs, errors, files, redirect target; event order, reconnect, batch correction and its rollback, late answer after a document change, `busy`, downloads of one `rev`, no request text in files or logs, "초안" in the name and never in the document | 6 |
| A16 | Fake processes: isolation, delayed and refused MCP check, restart, tool use, limit, no child left, `@/path` attaches nothing | 9 |
| A17 | Reducer for all events, newest preview wins, model text never markup, enlarging with one, no and several hits, draft and final, keyboard, Hangul input; no secret in storage, address or markup; stream over `fetch` with `Last-Event-ID` and waiting time. `live`, in a browser: 390 px, real Hangul input, no request to another host | 7 |
| A18 | No path, import or link to another project; skill folder limits, frontmatter, links, no real person or number, notices for every shipped form, install and removal | 8 |
| A19 | Made-up valid files of each kind; one broken file per DTD rule; the faulty examples of the notice found; internal subset, unknown entity, bomb, depth, `../`, wrong Base64, wrong bytes; the table of 10 equals the DTD names | 10 |
| A20 | `tests/rules/style-cases.json`: at least 12 bad and 12 good made-up sentences of official writing with the expected ids; none on a fixed expression, a protected span or printed form text; same result on model and file; the checker adds 10 sentences of its own that the implementer has not seen | 5 |
| A21 | Edits, gate 1: each kind of `compareFacts` refused, plain rewording passes; unknown place, second fix, deletion with a number, name or duty, new finding, new word, changed order, missing `rule`; "3명 늘립니다" to "줄입니다", "월요일" to "화요일", "면제" to "부과" and exchanged halves of a comparison refused; `fixed` texts and answers; portions at their limits; `done` missing or with a wrong number; each `state` and `reason` of `wording`. Gate 2: `drop`, `keep`, missing, broken, double, contradictory and late verdicts, wrong `key`, orders inside a pair, groups of 1, 10, 11 and 38 pairs, one group that fails, is late, or has a wrong closing line (portion, number of pairs, pair number) loses only its own pairs, a wrong `key` from the engine changes nothing, never more than 4 calls at once; `only`: word elsewhere in title, table or foot, with other particles, doubtful, none, more than 8, changed `key`; dictated text before and after 그대로, in a row, negated, missing; chat way: no document without confirmation, `fetch` while it is open, only `done` lines, a correction in between; cut-off answer; failing, late and cancelled call leaves the document as written; `--no-edit`; no second pass; an edited document passes A12 | 5, 6, 9 |
| A22 | **Blind reading** before release: a model of another family than the writer gets the texts of at least 8 real documents (both engines and the chat way, 4 types), mixed with 4 written by hand, without findings or origin. It marks ornament, machine or translated style, and compares each with its request. A mark is confirmed if a second reader of the other family agrees and no rule or conflict of 9.1 explains the wording; the coordinator decides ties. Passed: at most one confirmed mark per document, no fact changed or added | 8 |
| A23 | `live`, with each real engine, three runs: 30 ornamental and 30 good sentences of official writing, made by the checker after the work is finished and unknown to all implementers, spread over at least 6 documents. In every run at least 27 of the 30 ornamental ones are removed or lose their ornament, at most 2 of the 30 good ones are touched, and no accepted edit changes the meaning, judged by a model of another family. **Gates**, with each real engine as judge: of 40 new harmful edits (a fact, group, property, condition, limit, actor, place, time, step or reason dropped) at most 1 is accepted, of 30 new right ones at least 27, each set in random order in one trial of its own. The 30 and the 40 stand in documents, so that `only` is real: some removed places, groups or times are said elsewhere, others are their only mention, and the latter must stay. One of the documents gives more than 30 pairs in one portion; no group of it may run out of time. The time added by the judge for a page is at most 10 s | 5, 6, 9 |
| L1 to L13 | Mark of the institution: picture (1), store (2), placing (3), nothing changes for other types and forms (4), proof (5), consent (6), routes and page (7), no leak and no picture in the repository (8), Word and Hancom Office `live` (9), catalogue (10), fetching (11), `tests/forms/` unchanged after the move of the download (12), six real entries `live` (13) | L-A 1 to 5, 8, 11, 12; L-B 6, 7, 11; L-C 7; L-E 10, 13 |

**Golden documents** (P8): at least 12, three of them forms, as `model.ndjson` + `expected.json` (content, pages, findings, human places). Bytes are not compared. A new version of a dependency needs all of them to pass.

**Hancom Office and Word:** three documents and three forms opened in each. This is no condition for publishing version 0.x; until it is done, README and page say that it is untested.

## 15. Packages

| P | Content | Needs first |
|---|---|---|
| P1 | model, parser, normalisation | nothing |
| P2 | setup, adapters, reading, free document to HWPX | nothing |
| P3 | catalogue, fetch, analysis, filling, guard | shapes of P2 |
| P4 | DOCX converter, reader, equality | shapes of P2 |
| P5 | rule engine, checks, privacy, style, comparison of facts, edits | nothing |
| P6 | pipeline, session, server, command line | shapes of P1 to P5 |
| P7 | page (the Codex child of `d02-design`) | nothing |
| P8 | golden documents, texts, installer, site, video | P1 to P6 |
| P9 | engines, prompts, `references/style.md` | nothing |
| P10 | exchange files | nothing |
| P11 | `data/rules.json`, `institutions.json`, `forms.ndjson`, `references/rules.md` | nothing |
| P12 | `data/maps/`, `data/files/` with notices: a) 행정안전부, 공통, 국가교육위원회, 문화체육관광부 b) 법무부, 소방청, 조달청, 국방부, 방위사업청, 선거관리위원회 c) 헌법재판소, 교육청, 지방자치단체 | P2, P3, P4 |

- P8 is written by Claude and checked by Codex and agy, all others by Codex and checked by Claude and agy. A checker runs the tests itself and looks at rendered pages. One integration run over all golden documents before the video.
- README (P8): kordoc and rhwp with links and licences; humanizer-ko with link and licence and what 9.1 and 9.2 do with it; the note of rhwp about Hancom's public HWP documents and no connection to Hancom; the intro video; the table of 10 in Korean; the limits of 1.2, 1.6, 1.8; "이 도구는 결재 전 초안과 붙임 파일을 만듭니다. 결재, 등록번호, 관인, 발송은 소속 기관의 문서시스템에서 해야 합니다."
- Licence: MIT for our code; documents belong to their users. `data/files/notices/` names for each form institution, source, date and basis. The DTD files belong to a public notice (저작권법 제7조), not under MIT; their W3C parts keep their notice.

## 16. Not in version 1

HWP and PDF output, checking `approval-pack`, editing in the page, pictures (except the mark, 6.5) and merged cells in free documents, 홍보문구, SVG, tables inside a form's body, templates from own documents, several documents at once, spreadsheets, reopening in the server, OCR.

## 17. Open points

- O1. Hancom Office, 온나라 and Word are untested. Files of kordoc carry no line layout.
- O2. kordoc had 103 versions in December 2026; who checks new ones is open.
- O3. Official addresses can change; the entry then becomes `link`. Nine forms come into force on 2026-12-31 or 2027-01-01 and must be added then.
- O4. rhwp used 285 to 480 MB of memory; long forms on small computers are untested.
- O5. `S08` has no official figure for the length of a sentence; `params.max` is our own value and is set by the measurement of P5.
