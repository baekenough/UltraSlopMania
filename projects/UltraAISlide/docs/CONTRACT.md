# UltraAISlide interface contract

Contract version: 1. Status: fixed for the first implementation round.

This document is the only shared interface between the parallel implementers. `QUALITY.md` next to it says how good the result must be. If code and contract disagree, the contract wins. If the contract is wrong or incomplete, report it; do not settle it privately with a local workaround.

Words: **deck** = the whole presentation, **slide spec** = content without coordinates, **scene** = one laid-out slide with absolute coordinates, **run** = one deck generation inside a server process, **host mode** = the desktop agent in the chat writes the content and pushes it in.

---

## 1. Product rules that every module must respect

1. The primary output is **one self-contained `.html` file**. It works from `file://`, with no network, on any PC, looking the same. PPTX and PDF are secondary.
2. The stage is 1280x720 units, scaled to fit. Line breaks are decided at build time from font metrics. No browser text wrapping anywhere inside a slide.
3. Pipeline: `NDJSON lines -> slide spec -> layout() -> scene -> { live UI, HTML deck, PPTX }`. The model never produces HTML, SVG or coordinates.
4. No `npm install`, no build step, no download at run time. Plain Node ESM, **Node >= 20**. Only `node:` built-ins and files inside the skill folder may be imported.
5. `build` works with nothing but Node and the skill folder: no server, port, home directory, state directory, engine or environment variable. It writes only the files named by its arguments. Claude Chat and Cowork run in a remote container whose 127.0.0.1 the user cannot reach, and Codex Desktop may refuse the server, so `build` must always be possible.
6. The live web app is for local sessions (Claude Desktop Code tab, Codex Desktop). Port, engine, model and host mode are configurable. App bundle paths are private and may change: they are the last lookup step and may be absent.
7. Host mode is a first-class path, not an error state.
8. The skill finds its files through `import.meta.url`. It must work from any folder, through a symlink, and from a read-only location; it never writes into its own folder.
9. User-visible text is Korean (합쇼체). Code, comments and identifiers are English. No emoji. The audience is adults at work or in everyday life; there is no child-oriented mode, tone, theme or example.
10. Example content (chips, fixtures, mock, prompt examples) is our own. Do not copy the reference product's texts, and do not use the test topics T1-T11 of `QUALITY.md` in prompts, mock content or example chips.

---

## 2. Directory tree and owners

Exactly one owner per file. Owners: `i01` scene, `i02` deck, `i03` server, `i04` UI (Codex agents); `claude` = a Claude agent. Do not create a file that is not listed here, except inside your own `tests/<area>/` folder.

```
projects/UltraAISlide/
  README.md                                   claude
  install.mjs                                 claude   installs or links the skill folder for both apps
  docs/CONTRACT.md                            claude   this file
  docs/QUALITY.md                             claude   quality bar
  skills/ultra-ai-slide/                      self-contained; the only thing that ships
    SKILL.md                                  claude
    LICENSE                                   claude   MIT, the same text as LICENSE in the repository root
    agents/openai.yaml                        claude   optional display name for Codex
    references/spec-format.md                 claude   NDJSON guide for host mode (derived from section 3)
    scripts/ultra-ai-slide.mjs                i03      thin entry point
    lib/core/                                 i01      browser-safe: no node: imports, no DOM
      types.mjs                               i01      JSDoc typedefs only
      constants.mjs                           i01
      text.mjs                                i01
      spec.mjs                                i01
      themes.mjs                              i01
      icons.mjs                               i01
      measure.mjs                             i01
      art.mjs                                 i01
      layout.mjs                              i01
      layouts/shared.mjs                      i01
      layouts/{cover,statement,dialog,flow,equation,compare,steps,timeline,checklist,closing}.mjs   i01
      scene.mjs                               i01
      render.mjs                              i01
    lib/deck/
      build-html.mjs                          i02
      verify-html.mjs                         i02
      build-pptx.mjs                          i02
      player.client.js                        i02      classic script, inlined as text
      player.css                              i02      inlined as text
    lib/server/
      cli.mjs                                 i03
      http.mjs                                i03
      listen.mjs                              i03
      state.mjs                               i03
      store.mjs                               i03      saved decks on disk
      orchestrator.mjs                        i03
      prompts.mjs                             i03
      push-client.mjs                         i03
      launch-config.mjs                       i03
      doctor.mjs                              i03
      engines/{index,common,locate,claude,codex,host,mock}.mjs   i03
    ui/
      index.html                              i04
      app.mjs                                 i04
      state.mjs                               i04      pure reducer, no DOM
      pacing.mjs                              i04      pure reveal scheduler, no DOM
      geometry.mjs                            i04      pure grid and label placement, no DOM
      cursors.mjs                             i04
      styles.css                              i04
      logo.svg                                i04
    vendor/
      THIRD_PARTY_NOTICES.md                  claude
      pretendard/PretendardVariable.woff2     claude
      pretendard/metrics.mjs                  claude
      pretendard/LICENSE.txt                  claude   OFL-1.1
      lucide/icons.mjs                        claude
      lucide/LICENSE.txt                      claude   ISC (plus the Feather MIT notice)
      pptxgenjs/pptxgen.mjs                   claude
      pptxgenjs/LICENSE.txt                   claude   MIT, plus licences of anything bundled (JSZip)
  tests/
    scene/**                                  i01
    deck/**                                   i02
    server/**                                 i03
    ui/**                                     i04
    integration/**                            claude
    quality/**                                claude   browser harness for the gates of QUALITY.md: gates, shots, live, bench, pptx, round, summary; private package.json (playwright, pngjs); exception in section 14
  video/                                      i02, i03  source of the intro video, not part of the skill; output in out/, which git ignores
  docs/media/ultra-ai-slide-intro.mp4         i02, i03  finished intro video, for people without GitHub's player; not part of the skill
  site/                                       claude   intro page of this project on GitHub Pages, not part of the skill
```

Packaging rules: folder name and frontmatter `name` are both `ultra-ai-slide`; frontmatter keys only `name`, `description` (max 1024 characters), `license`, `compatibility`, `metadata`, `allowed-tools`; `SKILL.md` under 500 lines; no top-level `bin/` in the skill folder; paths in `SKILL.md` are relative to `SKILL.md`. Target: under 100 files and under 8 MB in the skill folder. The skill folder never imports, mentions or needs anything from `tests/`, and least of all the packages of `tests/quality/`.

Licence:
- The project is under the MIT licence, `Copyright (c) 2026 baekenough`. The text stands in `LICENSE` in the repository root and, because only the skill folder ships, as an identical copy in `skills/ultra-ai-slide/LICENSE`. The frontmatter of `SKILL.md` has `license: MIT`.
- Not covered: the vendored parts, which keep their own licences (`LICENSE.txt` in each folder of `vendor/`, overview in `vendor/THIRD_PARTY_NOTICES.md`).
- **Decks belong to their users.** The licence covers the skill, not what is made with it. The project claims no rights in the topic, texts, notes and arrangement of a deck and asks for no credit on the slides, and the drawings that the skill makes for a deck may be used with it without conditions. Only what is embedded in the HTML file as a part of its own keeps its licence and its notice: the player code (MIT), the Pretendard font (OFL-1.1) and the Lucide icons (ISC, partly MIT). The notices stand in the file (7.1) and stay there when it is passed on.

Import rules:
- Imports are relative and static, for example `../core/render.mjs`. Named exports only, except the vendored pptxgenjs.
- `lib/core/**` is loaded by both Node and the browser. `render.mjs`, `scene.mjs`, `constants.mjs` and `text.mjs` must not import, even indirectly, anything from `vendor/`.
- URL paths served by the server mirror the skill folder, so `ui/app.mjs` importing `../lib/core/render.mjs` works in the browser and in Node.

---

## 3. Slide spec: NDJSON input

One JSON object per line, UTF-8. `t` names the line type. One format serves three sources:

| Source | Written by | Lines | Slide number |
|---|---|---|---|
| `outline` | outline worker | `deck`, `slide`, `end` | `slide.n` |
| `slide` | one slide worker | `head`, `art`, items, `notes`, `end` | forced by the caller; an `n` in the line is ignored |
| `combined` | spec file, host agent | all | `n` on the line, else the `n` of the most recent `slide` line |

### 3.1 Outline lines

```json
{"t":"deck","title":"업무 인수인계 하루 만에 끝내기","theme":"harbor","footer":"업무 인수인계","count":10}
{"t":"slide","n":1,"kind":"cover","title":"인수인계, 하루면 끝납니다","tone":"dark"}
{"t":"slide","n":2,"kind":"statement","title":"파일보다 맥락을 먼저 넘깁니다"}
{"t":"slide","n":3,"kind":"equation","title":"질문 12개, 모아서 물으면 24분입니다","brief":"12개 × 2분 = 24분, 2분은 가정"}
{"t":"end"}
```

- `deck` comes first. `theme` (section 5), `footer`, `count`, `lang` are optional. `lang` has the form of a language tag (`ko`, `en-US`), with at most three subtags after the language; anything else becomes `ko`. Title, footer and theme are locked when the first `slide` line is accepted; a later `deck` line is skipped with reason `late-deck`. The outline worker of an engine adds `voice` (8.2); the parser ignores it.
- `slide`: `n` and `title` are required; `kind` defaults to `statement` (`cover` for n = 1); `tone` defaults to the kind's tone; `brief` passes the figures and assumptions of this slide on to its worker, only when it needs them; it is never displayed.
- Slide 1 is always `cover`; the last slide is normally `closing`. A deck of 10 uses at least 8 kinds (exception: a speech of thanks, 8.2). The same kind never appears twice in a row: for source `outline`, the assembler changes a repeated kind to the least used of `steps, compare, statement, flow, checklist` that differs from the previous kind, and adds the warning `kind-changed`.

### 3.2 Common slide lines

```json
{"t":"head","title":"인수인계, *하루면* 끝납니다","sub":"넘길 것은 세 가지뿐입니다","items":4}
{"t":"art","name":"desk","icon":"clipboard-list","extras":["key","users"]}
{"t":"notes","text":"인수인계라고 하면 막막하시지요\n오늘은 하루 안에 끝내는 순서를 함께 보겠습니다"}
{"t":"end"}
```

- `head` comes first. `sub` is optional for every kind. `*...*` marks the emphasised run, in `title` only; in every other field asterisks are removed. `\n` is a preferred line break in `title` and the other multiline fields. Write one sentence per field on screen, without a period at its end; if a field has more, the parser separates them (3.4).
- `items` announces how many items will follow, so that card sizes are right from the first card. For `compare` it is the number of points per side. If absent, the kind's default is used.
- `art` is allowed on `cover`, `statement` and `closing`. `name` is one of `ART_NAMES`: `emblem`, `people`, `desk`, `document`, `phone`, `storefront`, `board`, `path`, `balance`, `clock`, `stack`, `calendar`, `chart`, `target`, `coins`, `handshake` (16; the export in `art.mjs` is the only source, every other list is a copy of it). `icon` is the subject inside the picture, `extras` are up to 2 small related icons; together they make the picture specific to the topic. Unknown or missing name -> `emblem`; for slides written by an engine, the server replaces the name before that (8.2).
- Write `art` directly after `head`, before any `chip` or `notes`. `serializeDeck` always writes pictures in this order. During live streaming, `head` reserves the picture area and fixes the title position. The first accepted line after `head` decides the picture. If it is `art`, draw that picture immediately. If it is `chip`, `notes` or `end`, draw the default picture on `closing` and leave the area empty on `cover` and `statement`. Never replace the picture at completion. A rejected line does not decide the picture. A chip dropped as incomplete under 3.4 does count. For complete files, see 3.4.
- `notes` is last before `end`. Every slide has speaker notes: the words the speaker says to the audience, adding something the slide does not say, without stage directions; if missing, they are title and, if there is one, sub, each on its own line. One sentence per line, separated by `\n`, without a period at the end; the presenter view and PPTX show the lines as they are.
- `end` completes the slide at once, before the engine process closes.

### 3.3 Kinds

`min` = needed for a usable slide. Items above `max` are skipped with reason `too-many`.

| kind | Label | Item line `t` | min | default | max | Default tone |
|---|---|---|---|---|---|---|
| cover | 표지 | none | 0 | 0 | 0 | dark |
| statement | 한마디 | none | 0 | 0 | 0 | accent |
| dialog | 대화 | `say` | 2 | 4 | 5 | light |
| flow | 그림 | `node` | 2 | 4 | 5 | tint |
| equation | 계산 | `term` | 2 | 3 | 4 | dark |
| compare | 비교 | `side` (exactly 2) and `point` | 1 point per side | 3 points per side | 4 points per side | light |
| steps | 순서 | `step` | 2 | 4 | 5 | tint |
| timeline | 시간표 | `moment` | 2 | 4 | 5 | light |
| checklist | 확인표 | `check` | 2 | 4 | 5 | dark |
| closing | 마무리 | `chip` | 0 | 3 | 3 | accent |

Tones: `dark` = the theme's deep colour (navy, forest, ...), `accent` = its strong colour, `light` = a warm or cool off-white, `tint` = a pale version of the accent. If a default tone equals the tone of the previous slide, the next tone in the order `dark, accent, light, tint` is used. An explicit valid tone is kept, except that a third equal tone in a row is changed the same way.

Example lines per kind (each block is one complete slide-worker output):

cover
```json
{"t":"head","title":"인수인계, *하루면* 끝납니다","sub":"넘길 것은 세 가지뿐입니다"}
{"t":"art","name":"desk","icon":"clipboard-list","extras":["key","users"]}
{"t":"notes","text":"인수인계라고 하면 막막하시지요\n오늘은 하루 안에 끝내는 순서를 함께 보겠습니다"}
{"t":"end"}
```

statement
```json
{"t":"head","title":"파일보다 *맥락*을 먼저 넘깁니다","sub":"왜 이렇게 했는지가 빠지면 다시 묻게 됩니다"}
{"t":"art","name":"people","icon":"file-text","extras":["message-circle"]}
{"t":"notes","text":"파일은 받았는데 왜 이렇게 만들었는지 몰라 헤맨 적이 있으실 겁니다\n그 이유가 바로 맥락입니다"}
{"t":"end"}
```

dialog (`side` is `left` or `right`; default alternates)
```json
{"t":"head","title":"최종본이 *세 개*면 최종본이 없습니다","sub":"파일 이름만으로는 알 수 없습니다","items":3}
{"t":"say","who":"후임","side":"left","text":"이 파일이 최종본인가요?"}
{"t":"say","who":"전임","side":"right","text":"아니요, 최종_수정2를 보세요"}
{"t":"say","who":"후임","side":"left","text":"그럼 최종_진짜는 무엇인가요?"}
{"t":"notes","text":"한 번쯤 들어 보신 대화일 겁니다\n이렇게 되묻는 동안 두 사람의 시간이 함께 듭니다"}
{"t":"end"}
```

flow
```json
{"t":"head","title":"파일만 받으면 일이 *멈춥니다*","sub":"질문할 사람이 이미 떠났기 때문입니다","items":4}
{"t":"node","icon":"folder","label":"파일 받기"}
{"t":"node","icon":"message-circle","label":"궁금한 점"}
{"t":"node","icon":"hourglass","label":"답 기다리기"}
{"t":"node","icon":"circle-alert","label":"업무 멈춤","accent":true}
{"t":"notes","text":"가장 오래 걸리는 곳은 답을 기다리는 칸입니다\n그동안 업무는 앞으로 나아가지 못합니다"}
{"t":"end"}
```

equation (`op` is the operator drawn before this term; ignored on the first)
```json
{"t":"head","title":"질문 12개, 모아서 물으면 *24분*입니다","sub":"질문 하나에 2분이 걸린다고 가정했습니다","items":3}
{"t":"term","value":"12","unit":"개","label":"모은 질문"}
{"t":"term","op":"×","value":"2","unit":"분","label":"질문 하나"}
{"t":"term","op":"=","value":"24","unit":"분","label":"한 번에 끝","accent":true}
{"t":"notes","text":"따로 물어도 24분이지만 두 사람이 열두 번 일을 멈춥니다\n모아서 물으면 한 번만 멈춥니다"}
{"t":"end"}
```
Accepted `op`: `+ − × ÷ = ≈ →`. `-`, `*`, `x`, `/` are normalised. If all values are numeric, the calculation is checked. Values, units and headline use the same reading of numbers: sign, thousands commas, decimals, `%` (one hundredth), and `천`, `만`, `억`, also combined (`1억 2,000만` = 120,000,000). `약` makes a number approximate: its tolerance is half of its last written digit (`약 3.9%`: 0.05 percentage points; `약 3.5천`: 50). The result may differ by 1 % (`=`) or 5 % (`≈`), or by the tolerances of all numbers involved, whichever is larger. Units take part in the check. Units of one family are converted: years and months; weeks, days, hours, minutes and seconds; kg and g; km and m; `%` and `배`. 만원 and 억원 are read as amounts in won. Other units are compared by their spelling, and two numbers without a unit count as the same unit.
- If the unit of the result equals that of at least one term, or belongs to the same family, a wrong number makes the slide unusable with reason `equation-mismatch`. So does a division by zero in any case.
- `×` and `÷`: the result is right if the numbers are right as written (`30년 × 12 = 360개월`, `20장 × 3분 = 60분`) or after converting the terms of its family. Counts and unknown units are plain factors. A factor that is written out is not applied a second time.
- `+`, `−` and a direct equality: the terms of the result's family are converted to the unit of the result first (`1시간 + 30분 = 90분` is right, `= 31분` is wrong).
- If no term is related to the unit of the result, the numbers are still compared: `5,000명 × 2만원 = 1억` is right. Only if they do not match either does the slide get the soft reason `unit-mismatch` and stay.
- An equation in words only, such as `받는 도움 − 드는 수고 = 남는 이득`, is allowed. If numbers and words are mixed among the terms and the result, in either direction, the slide stays with the soft reason `non-numeric-result`. A wrong equality of numbers only, or a division by zero, in the same equation still comes first as `equation-mismatch`.
- A number in the headline may equal a term as shown or converted, within the tolerance of `약`. Otherwise the reason is `headline-mismatch` (soft), with two exceptions:
  - A percentage may also be the relative change between two terms of one unit family, 100 × (later / earlier − 1) after conversion. The term that comes first is the baseline, unless the labels of both say the opposite order in time (`인상 후 − 인상 전`). It must fit to half of the last written digit of the percentage. A sign or a word of direction counts: `22% 감소` is a decrease. There is no change from a baseline of zero, or from an estimate that may be zero. Figures that stand only in `sub` or `notes` are no evidence.
  - A 1 that is only a unit of reference is not checked: `1개월`, `1달`, `1주일`, and `1` with a counter and `당`, `마다`, `기준` or `씩`, for example `1인당`. Every other number is, also `1원` and `1%`.

compare (`mark` is `check`, `x` or `dot`; at most one side has the accent: if both ask for it, the side that came first keeps it, because a side already on screen is never recoloured)
```json
{"t":"head","title":"받는 사람은 *이유*가 궁금합니다","sub":"같은 파일도 설명 한 줄이 있으면 다릅니다","items":2}
{"t":"side","side":"left","title":"파일만 전달","icon":"folder","mark":"x"}
{"t":"point","side":"left","text":"어떤 것이 최신인지 모릅니다"}
{"t":"point","side":"left","text":"결정한 이유를 다시 묻습니다"}
{"t":"side","side":"right","title":"맥락까지 전달","icon":"clipboard-check","mark":"check","accent":true}
{"t":"point","side":"right","text":"최신 파일이 하나입니다"}
{"t":"point","side":"right","text":"결정과 이유가 함께 있습니다"}
{"t":"notes","text":"두 경우에 넘긴 파일은 같습니다\n다른 것은 이유를 한 줄 적었는지 여부입니다"}
{"t":"end"}
```

steps
```json
{"t":"head","title":"적고, 함께 해 보고, *질문을 받습니다*","sub":"순서를 바꾸면 두 번 일하게 됩니다","items":3}
{"t":"step","icon":"pencil","title":"목록 적기","desc":"지금 맡은 일을 모두 적습니다"}
{"t":"step","icon":"users","title":"함께 해 보기","desc":"후임이 직접 한 번 처리합니다"}
{"t":"step","icon":"message-circle","title":"질문 받기","desc":"막힌 곳을 문서에 더합니다"}
{"t":"notes","text":"바쁘면 두 번째 단계를 건너뛰기 쉽습니다\n하지만 직접 해 봐야 막히는 곳이 보입니다"}
{"t":"end"}
```

timeline
```json
{"t":"head","title":"*오후*에 직접 해 봐야 끝납니다","sub":"오전에 적고 퇴근 전에 정리합니다","items":3}
{"t":"moment","label":"오전","desc":"업무 목록과 연락처 정리","icon":"list-todo"}
{"t":"moment","label":"오후","desc":"후임이 직접 처리해 보기","icon":"laptop","accent":true}
{"t":"moment","label":"퇴근 전","desc":"남은 질문 모아 답하기","icon":"clock"}
{"t":"notes","text":"그래서 오후에는 회의를 잡지 않으시기를 부탁드립니다"}
{"t":"end"}
```

checklist (an unordered list; `accent` is optional and marks one row: the first line that asks for it keeps it)
```json
{"t":"head","title":"떠나기 전 *세 가지*는 확인합니다","sub":"하나라도 빠지면 연락이 다시 옵니다","items":3}
{"t":"check","icon":"key","title":"계정과 권한","desc":"후임 이름으로 열리는지"}
{"t":"check","icon":"phone","title":"담당자 연락처","desc":"거래처와 사내 담당"}
{"t":"check","icon":"calendar","title":"진행 중인 일","desc":"다음 마감과 현재 상태"}
{"t":"notes","text":"하나라도 비어 있으면 떠난 뒤에 전화를 받게 됩니다\n지금 함께 확인해 보겠습니다"}
{"t":"end"}
```

closing (`desc` of a `chip` is optional: one short sentence under the text of the chip, written with at most 32 characters)
```json
{"t":"head","title":"오늘은 *목록 한 장*만 적어 보세요","sub":"나머지는 내일 함께 채우면 됩니다","items":2}
{"t":"chip","icon":"list","text":"맡은 일 적기","desc":"작은 일도 빼지 않고 적습니다"}
{"t":"chip","icon":"users","text":"후임과 시간 잡기"}
{"t":"notes","text":"완벽하지 않아도 괜찮습니다\n지금 떠오르는 일 하나를 첫 줄에 적어 보시기 바랍니다"}
{"t":"end"}
```

### 3.4 Tolerance rules (parser)

- Nothing throws on bad input. Each rejected line yields `{type:'skip', reason}`. Reasons: `empty`, `too-long`, `not-json`, `unknown-type`, `wrong-source`, `wrong-kind`, `bad-number`, `too-many`, `late-deck`, `unknown-slide`, `missing-text`.
- Markdown fence lines, a leading `- ` and a trailing comma are removed before parsing.
- `{"t":"item"}` is accepted as the kind's item type. `text`, `title`, `label`, `name` stand in for each other when the expected one is missing; `desc` and `description` likewise.
- **No text is lost silently.** In an item line whose type is accepted, every field with text is used or reported. A field that the item type knows keeps its meaning. Any other field with text goes, as far as its meaning is clear, into the matching field of that type that is still empty: a name or heading into the main text, an explanation into `desc`. What finds no place is left out and gives the soft warning `unused-text`, plus one entry `unused-text:<line type>.<field>`, in `SlideSpec.warnings`. The warning never contains the text itself. The name of an unknown field is cleaned like text and cut to 40 characters, `?` if nothing is left. At most 10 fields per line and 200 per deck are reported; the number of those beyond is given as `unusedOmitted`. Fields without text for the audience (`t`, `n`, `side`, `icon`, `mark`, `op`, `accent`) do not count.
- On every accepted line, before applying field length limits or measuring text, normalize text to NFC, remove control characters and pictographs, and collapse horizontal whitespace. Preserve line breaks in multiline fields, including existing blank lines in speaker notes. Normalize CRLF and CR to LF. Convert numbers supplied as text fields to strings. Apply the same rules to live engine output, host input, build input and restored files. Reapplying them must not change the result.
- Remove sentence-final periods in all visible text, including deck and outline titles, the footer, slide content and speaker notes, also immediately before closing quotes, brackets or emphasis marks. Keep question marks, exclamation marks and ellipses. In `notes.text`, start each following sentence on a new line, including after a question mark, exclamation mark or ellipsis. Place the break after any closing marks. In visible text, replace a period separating sentences with LF in multiline fields or a space in single-line fields (`deck.title`, `deck.footer`, `deck.topic`, `say.who`, `term.value`, `term.unit`). Keep dots in numbers, decimal fractions, dates, times, versions, file names, URLs, email addresses, list numbers, abbreviations, initials and units. When in doubt, preserve the dot. A dot that stands alone in brackets or quotes, such as `'.'` or `(.)`, is a character that the text talks about, and stays. Serialize the cleaned text and retain its line breaks when reading it back.
- A middle dot (`·`, `ㆍ`) in deck text becomes a comma and one space, whatever spaces were around it; at the start or end of a line it is removed. It stays inside a number or a unit (`3·1`, `N·m`) and, like the dot above, alone in brackets or quotes. This happens before the caps apply, and a second pass changes nothing.
- Text above its hard cap is cut at a word boundary. For `node.label`, `step.title`, `side.title` and `chip.text` the number is a writing target, not a cap (see below). Hard caps (`LIMITS`), in characters: topic 200, deck title 60, footer 24, title 60, sub 90, say 60, who 10, label 16, desc 48, point 32, value 10, unit 8, chip 16, brief 80, notes 800. Line 8,192 bytes. The prompts ask for about two thirds of these.
- Text that was cut at a hard cap is a soft issue: the slide stays usable, and `SlideSpec.warnings` gets `truncated` plus one entry with the field, `truncated:<line type>.<field>`, for example `truncated:chip.text` or `truncated:head.title`. Cuts in the deck title, topic or footer are noted on the first slide (`truncated:deck.title`). A later line that replaces the field removes its warning. An amount in `term.value` is never cut to a different number: spaces and commas go first, and if that is not enough it becomes `…`.
- For `node.label`, `step.title`, `side.title` and `chip.text`, the cleaned full text is measured in the space reserved for it before anything is shortened: a smaller size down to the body minimum and up to two lines are tried first. The full source is kept, so that a later layout can show more of it. If shortening is necessary, a complete phrase is kept at a word boundary, if possible with the predicate of an action, and an ellipsis marks the omitted side. Then `truncated` and `truncated:<line type>.<field>` go into `SlideSpec.warnings`, and the scene has a `truncated` issue for the element. A chip with no useful phrase left is dropped and its warning stays; the slide stays usable without it. A chip beyond the announced number never displaces an action that was already visible. The input line limit of 8,192 bytes still applies.
- Live streaming through `createDeckAssembler` follows the first-line rule in 3.2, including when the source is `combined`. If the picture has been decided without an explicit `art` line, accept and ignore later `art` lines and add the soft warning `late-art` to `SlideSpec.warnings` once per slide.
- When reading a complete file for build or restore, `parseDeckText` accepts one `art` line anywhere within a `cover`, `statement` or `closing` slide, including after chips or notes. Treat it as if it appeared immediately after `head`. Never emit `late-art` for file input. In both modes, once an explicit picture has been retained, skip any further `art` line for that slide with `too-many`. Skip `art` on other kinds with `wrong-kind`. Report skipped lines at their original input line numbers.
- Two slides with the same or nearly the same headline give the deck-level soft issue `duplicate-title` in `DeckSpec.issues`, for the later slide. The comparison ignores emphasis marks, spaces, punctuation and case, and allows one edit per 8 characters, at most 3; headlines with different numbers are never duplicates. The list is computed again at every `deck()` and `finish()`.
- The soft reasons `unit-mismatch` and `non-numeric-result` (3.3) each appear once in `SlideSpec.warnings` and once in `DeckSpec.issues`, as `{code, n, detail}`. They are computed again at every completion and after reading a saved file, and are not written to it.
- `head` sent twice: the later one wins. Items before `head` are kept; until then the outline title is shown.

### 3.5 Normalised types (`lib/core/types.mjs`)

Copy these typedefs verbatim. Other modules refer to them as `import('../core/types.mjs').Scene`.

```js
/** @typedef {'cover'|'statement'|'dialog'|'flow'|'equation'|'compare'|'steps'|'timeline'|'checklist'|'closing'} Kind */
/** @typedef {'dark'|'accent'|'light'|'tint'} Tone */
/** @typedef {'harbor'|'forest'|'cobalt'|'clay'|'plum'|'honey'|'graphite'} ThemeId */
/** @typedef {{name:string, icon:string, extras:string[], cast?:'family'|'team', parent?:'father'|'mother'|'both', child?:'daughter'|'son'|'neutral'}} Art  cast, parent and child: computed (section 5), never read from a line and never saved */

/** @typedef {{t:'say', who:string, side:'left'|'right', text:string}} SayItem */
/** @typedef {{t:'node', icon:string, label:string, accent:boolean}} NodeItem */
/** @typedef {{t:'term', op:string, value:string, unit:string, label:string, accent:boolean}} TermItem  op is '' on the first term */
/** @typedef {{t:'side', side:'left'|'right', title:string, icon:string, mark:'check'|'x'|'dot', accent:boolean}} SideItem */
/** @typedef {{t:'point', side:'left'|'right', text:string}} PointItem */
/** @typedef {{t:'step', icon:string, title:string, desc:string}} StepItem */
/** @typedef {{t:'moment', label:string, desc:string, icon:string, accent:boolean}} MomentItem */
/** @typedef {{t:'check', icon:string, title:string, desc:string, accent:boolean}} CheckItem */
/** @typedef {{t:'chip', icon:string, text:string, desc:string}} ChipItem  desc is '' if there is none */
/** @typedef {SayItem|NodeItem|TermItem|SideItem|PointItem|StepItem|MomentItem|CheckItem|ChipItem} Item */

/**
 * @typedef {Object} SlideSpec
 * @property {number} n              1-based
 * @property {Kind} kind
 * @property {number} variant        selects the composition (4.2, S10); not saved, computed again when a file is read
 * @property {Tone} tone
 * @property {string} outlineTitle   plain text from the outline; after a correction or edit of a finished deck, the plain new headline (8.4, 8.6)
 * @property {string} brief
 * @property {string} title          may contain *emphasis* and \n; equals outlineTitle until a head line arrives
 * @property {string} sub
 * @property {number} plannedItems   from head.items or the kind default, clamped to min..max
 * @property {Item[]} items          arrival order
 * @property {Art|null} art
 * @property {string} notes
 * @property {boolean} hasHead
 * @property {boolean} complete
 * @property {boolean} fallback
 * @property {string[]} warnings
 */

/**
 * @typedef {Object} DeckSpec
 * @property {1} v
 * @property {string} title
 * @property {string} topic
 * @property {string} footer
 * @property {ThemeId} theme
 * @property {string} lang           a language tag, 'ko' by default (3.1)
 * @property {number} count          number of slides expected
 * @property {SlideSpec[]} slides    ascending n
 * @property {Array<{code:'duplicate-title'|'unit-mismatch'|'non-numeric-result', n:number, detail:string}>} issues  soft issues of the whole deck; not written by serializeDeck
 */

/** @typedef {{type:'deck'}|{type:'outline', n:number}|{type:'slide', n:number, part:'head'|'item'|'art'|'notes', unused?:string[], unusedOmitted?:number}|{type:'end', n:number|null}|{type:'skip', reason:string, n?:number}} Change  unused: fields of this line whose text has no place (3.4), as <line type>.<field>; unusedOmitted: how many more were not reported; both missing if there are none */
```

---

## 4. Scene

### 4.1 Types (also in `types.mjs`)

```js
/** @typedef {string} Color  always '#RRGGBB' in upper case; transparency only through `opacity` */
/** @typedef {'none'|'fade'|'rise'|'grow'|'draw'|'from-left'|'from-right'} Anim */

/**
 * Fields common to all elements. x, y, w, h is the bounding box in stage units, including curve
 * control points and half the stroke width. It is used for cursors, animation and overflow checks.
 * @typedef {Object} ElementBase
 * @property {string} id        stable and unique in the slide: `${group}.${part}`, e.g. 'item-2.card'
 * @property {string} group     'bg' | 'header' | 'head' | 'art' | 'item-1' ...; animates as one unit
 * @property {string|null} container  id of the shape this element must stay inside, or null
 * @property {number} step      build step: 0 = visible on entry (headline and first item, see S5), k = revealed by the k-th click
 * @property {number} x
 * @property {number} y
 * @property {number} w
 * @property {number} h
 * @property {Anim} anim
 * @property {number} opacity   0..1
 */

/** @typedef {ElementBase & {type:'rect', rx:number, ry:number, rw:number, rh:number, radius:number, fill:Color|null, stroke:Color|null, strokeWidth:number}} RectElement
 *  rx, ry, rw, rh = left, top, width, height without stroke; radius = corner radius. */
/** @typedef {ElementBase & {type:'ellipse', cx:number, cy:number, radiusX:number, radiusY:number, fill:Color|null, stroke:Color|null, strokeWidth:number}} EllipseElement */
/** @typedef {ElementBase & {type:'line', x1:number, y1:number, x2:number, y2:number, stroke:Color, strokeWidth:number, dash:boolean, arrow:'none'|'end'}} LineElement  the arrow head is inside the bounding box */
/** @typedef {ElementBase & {type:'path', d:string, fill:Color|null, stroke:Color|null, strokeWidth:number}} PathElement
 *  d uses absolute M, L, C, Z only, in stage units, tokens separated by single spaces. */
/** @typedef {ElementBase & {type:'icon', name:string, d:string, ix:number, iy:number, size:number, stroke:Color, strokeWidth:number}} IconElement
 *  d is in the 24x24 icon space (M L C Z). Draw at translate(ix, iy) scale(size/24). strokeWidth is in icon units; caps and joins are round; no fill. */
/** @typedef {{text:string, fill:Color, weight:500|700|800}} Run */
/** @typedef {{y:number, w:number, runs:Run[]}} TextLine  y = absolute baseline; w = measured width */
/** @typedef {ElementBase & {type:'text', align:'left'|'center'|'right', size:number, lineHeight:number, tracking:number, lines:TextLine[]}} TextElement
 *  lineHeight in stage units, tracking in em. Anchor x: left = x, center = x + w/2, right = x + w. */
/** @typedef {RectElement|EllipseElement|LineElement|PathElement|IconElement|TextElement} SceneElement */

/**
 * @typedef {Object} Scene
 * @property {1} v
 * @property {number} n
 * @property {Kind} kind
 * @property {Tone} tone
 * @property {Color} bg
 * @property {string} title          plain text, for overview, aria-label and window title
 * @property {string} notes
 * @property {number} steps          highest step used by any element; 0 if none
 * @property {SceneElement[]} elements   paint order = placement order
 * @property {Array<{code:'truncated'|'uncovered', id:string, detail:string}>} issues  text that had to be cut; characters missing in the font
 */

/**
 * @typedef {Object} DeckScene
 * @property {1} v
 * @property {string} title
 * @property {string} topic
 * @property {string} footer
 * @property {string} lang
 * @property {ThemeId} theme
 * @property {Color} accent
 * @property {Color} onAccent
 * @property {Scene[]} scenes
 */

/** @typedef {{kind:Kind, tone:Tone, bg:Color, upsert:Array<{index:number, el:SceneElement}>, remove:string[]}} ScenePatch */
```

### 4.2 Invariants

- S1. Every bounding box satisfies `x >= 0`, `y >= 0`, `x + w <= 1280`, `y + h <= 720`. Decoration at an edge is drawn as a clipped path.
- S2. Every text line satisfies `line.w <= el.w + 0.5`, and all lines fit in the element's height.
- S3. Numbers are finite and rounded to 2 decimals. Ids are unique.
- S4. **Placement stability.** With `complete: false` and the same `head`, adding a line never changes an element that already exists (deep equality by id); new elements only get added. This holds for the picture too: it is decided once (3.2) and never replaced. The arrangement (rows, columns, direction, order, which card is large) is decided from the head line, the announced item count and `variant`, never from the text or number of the items that arrive, and it never changes at completion; this matters most for `steps`, `timeline` and `compare`. With `complete: true`, the final pass may only adjust sizes and positions slightly inside that arrangement (equal font sizes across cards, closing a gap if fewer items came than announced).
- S5. Click steps. A slide never opens with a headline alone: the first item belongs to step 0, together with `bg`, `header`, `head` and `art`.
  - `flow`, `steps`, `timeline`, `checklist`, `dialog`: counted from 0, item i has step i, so `steps` = number of items - 1. An arrow or connector belongs to the step of the item it leads to.
  - `equation`: the first term is step 0; each operator comes with the term after it, so `steps` = number of terms - 1.
  - `compare`: the left side with its points is step 0, the right side with its points is step 1.
  - `cover`, `statement` and `closing` have only step 0; chips are step 0.
  - A slide with one item has no steps (`steps` = 0). Group names still count from 1: `item-1` is step 0, `item-2` is step 1.
- S6. **Text size.** Body text (anything the audience must read) is at least 20, the description of an item (`desc`) at least 26; header, speaker names and similar labels at least 18; nothing below 16. If text does not fit at its minimum, first use the room of the arrangement (more lines, a dropped secondary description), then cut at a word boundary with `…` and record a `truncated` issue. The headline is at least 1.35 times as large as the largest item title of its slide; the numbers of an `equation` (`term.value`) are not item titles. Text within two thirds of the hard caps never needs a cut.
- S7. **Korean line breaks.** Lines break only at spaces, never inside an eojeol; no last line of a single syllable; a number stays with its unit; no line starts with closing punctuation; a break inside a two-word emphasis is avoided. Among the allowed breaks, the most even one wins, with three preferences that give way when nothing else fits: a dependent noun (것, 수, 때, ...) stays with the word before it, 한, 두 and 세 stay with the counter after them, and the last line is not a short verb alone. Written line breaks are kept where they fit.
- S8. In `flow` and `timeline`, 2 to 4 units stay free between the painted end of a connector, with its cap or arrow, and the outside of each circle, with its outline. In ruled rows of `steps`, the text from the first cap to the last baseline is centred between the inner edges of the rules. An element with a `container` lies inside that shape. No two text boxes intersect. No text box is covered by a later shape.
- S9. `layout()` is pure and deterministic: same input, same output, in Node and in the browser.
- S10. **Compositions.** `cover` has at least three compositions, every other kind at least two, unless the number of items leaves room for only one. The first `variant` of a kind comes from a stable hash of the deck title, which is locked before the first slide and saved, so that the live build, the exported file and a reopened deck look the same. Every further slide of the same kind takes the next composition. Theme, topic and number of slides have no influence.
- S11. **Lists and headline.** The rows of a list (`steps`, `checklist`, a vertical `timeline`) all have the same width and common left and right edges. A `checklist` has no order, so no row looks different from the others unless its data has `accent`. The headline stands in the same place on all content slides of a deck, that is, on all kinds except `cover`, `statement` and `closing`; the compositions of S10 differ in the arrangement of the items, not in the place of the headline. If the headlines of a deck stand at the left margin, the body starts at the same edge; a centred body goes only with a centred headline. A title at the side has at most three lines; a longer one stands above the content instead. A picture keeps the same margin to the edges of the slide as the text; only background decoration may reach the edge.
- S12. **Chips.** A chip is as wide as its content needs, icon and `desc` included; a short chip is never stretched to the full width or to the width of a longer one. A `desc` stands on the slide with its chip, in step 0, and because the PPTX and the presenter view are made from the same scene, there too.

### 4.3 Example

```json
{"v":1,"n":5,"kind":"equation","tone":"dark","bg":"#12303B","title":"질문 12개","notes":"가정한 숫자입니다","steps":1,"issues":[],
 "elements":[
  {"id":"head.title","group":"head","container":null,"type":"text","step":0,"x":76,"y":84,"w":820,"h":70,"anim":"rise","opacity":1,
   "align":"left","size":56,"lineHeight":70,"tracking":-0.02,
   "lines":[{"y":138.5,"w":238.42,"runs":[{"text":"질문 ","fill":"#FFFFFF","weight":800},{"text":"12개","fill":"#F2935C","weight":800}]}]},
  {"id":"item-1.card","group":"item-1","container":null,"type":"rect","step":0,"x":76,"y":330,"w":296,"h":332,"anim":"rise","opacity":1,
   "rx":76,"ry":330,"rw":296,"rh":332,"radius":12,"fill":"#1D4351","stroke":null,"strokeWidth":0},
  {"id":"item-1.icon","group":"item-1","container":"item-1.card","type":"icon","step":0,"x":100,"y":354,"w":48,"h":48,"anim":"rise","opacity":1,
   "name":"check","d":"M 20 6 L 9 17 L 4 12","ix":100,"iy":354,"size":48,"stroke":"#FFFFFF","strokeWidth":2},
  {"id":"item-2.link","group":"item-2","container":null,"type":"line","step":1,"x":380,"y":487,"w":60,"h":18,"anim":"draw","opacity":1,
   "x1":380,"y1":496,"x2":440,"y2":496,"stroke":"#FFFFFF","strokeWidth":6,"dash":false,"arrow":"end"}
 ]}
```
The numbers illustrate the shape only.

---

## 5. Core module exports (owner i01)

```js
// constants.mjs
export const APP_ID = 'ultra-ai-slide';
export const APP_NAME = 'UltraAISlide';
export const VERSION = '0.1.0';
export const STAGE_W = 1280;
export const STAGE_H = 720;
export const MIN_SLIDES = 3;
export const MAX_SLIDES = 20;
export const DEFAULT_SLIDES = 10;
export const FONT_FAMILY = 'Pretendard Variable';
export const FONT_WEIGHTS = [500, 700, 800];
export const KINDS;          // Kind[] in the order of table 3.3
export const TONES;          // Tone[] = ['dark','accent','light','tint']
export const KIND_INFO;      // Record<Kind, {label:string, itemType:string|null, min:number, defaultItems:number, max:number, tone:Tone, art:boolean}>
export const OUTLINE_LABEL = '목차';
export const WORKER_COLORS = ['#D73C2E','#2774D4','#1A8658','#A6660F','#8A4FD8','#108186','#CF3883','#5A811A','#5A5FDC','#B3562F'];
                             // the worker of slide n uses WORKER_COLORS[(n - 1) % 10]; label text is white (4.5:1)
export const LIMITS;         // {topic:200, deckTitle:60, footer:24, title:60, sub:90, say:60, who:10, label:16, desc:48, point:32, value:10, unit:8, chip:16, brief:80, notes:800, lineBytes:8192}

// text.mjs
/** @param {unknown} value @param {number} maxChars @returns {string} */
export function sanitizeText(value, maxChars) {}
/** Splits *emphasis*. @param {string} text @returns {Array<{text:string, em:boolean}>} */
export function parseEmphasis(text) {}
/** Removes emphasis marks and line breaks. @param {string} text @returns {string} */
export function plainText(text) {}
/** Escapes & < > " ' for XML/HTML text and attributes. @param {string} text @returns {string} */
export function escapeXml(text) {}

// spec.mjs
/** Reassembles lines from arbitrary chunks. A line longer than LIMITS.lineBytes is dropped and reported as ''.
 * pending() returns the unfinished last line. @param {(line:string)=>void} onLine
 * @returns {{push(chunk:string):void, end():void, pending():string}} */
export function createLineSplitter(onLine) {}
/** Reads the title out of an unfinished `slide` outline line, for live typing. Never throws.
 * @param {string} partialLine @returns {{n:number, title:string}|null} */
export function peekOutlineTitle(partialLine) {}
/** A given count or theme overrides the deck line. @param {{topic?:string, count?:number, theme?:ThemeId}} [options] @returns {DeckAssembler} */
export function createDeckAssembler(options) {}
/**
 * @typedef {Object} DeckAssembler
 * @property {(line:string, ctx:{source:'outline'|'slide'|'combined', n?:number}) => Change} push
 * @property {(n:number) => {ok:boolean, soft:boolean, reason:string|null}} complete  marks complete. ok=false: 'empty', 'too-few-items', 'equation-mismatch' (soft=false) or, with soft=true, 'non-numeric-result', 'unit-mismatch', 'headline-mismatch', 'truncated', 'unused-text' or (live streaming only) 'late-art', in this order if several apply: the slide is usable and is not retried. The reason carries no field name; the fields are in warnings
 * @property {(n:number) => void} reset       back to the outline state, for a retry
 * @property {(n:number) => SlideSpec} fallback  usable slide from the outline title: cover and closing keep their kind, others become statement
 * @property {(n:number) => SlideSpec|null} slide  a copy
 * @property {() => DeckSpec} deck            a copy of the current state
 * @property {(options?:{truncate?:boolean}) => DeckSpec} finish  renumbers gaps, replaces unusable slides by fallbacks, fills notes; truncate drops missing trailing slides instead of adding fallbacks
 */
/** Checks and builds the replacement of one finished slide for the editing step (8.6). Pure: deck and slide are not changed, no assembler is involved.
 * @param {DeckSpec} deck the complete deck as it stands @param {number} n @param {string[]} lines the lines between `fix` and `end`
 * @returns {{ok:true, slide:SlideSpec}|{ok:false, reason:'unknown-slide'|'fallback'|'skipped-line'|'missing-head'|'missing-notes'|'item-count'|'finding'|'character'|'repeated'|'notes'|'unchanged'}} slide is complete, with the new outlineTitle and an empty brief */
export function reviseSlide(deck, n, lines) {}
/** @param {string} text combined NDJSON @param {{theme?:ThemeId, topic?:string}} [options]
 * @returns {{deck:DeckSpec, skipped:Array<{line:number, reason:string}>, unused:Array<{line:number, reason:'unused-text', detail:string}>, unusedOmitted?:number}} unused: accepted lines with text that has no place, one entry per field; unusedOmitted: number beyond the limits of 3.4, missing if 0; deck.slides is empty when nothing was usable */
export function parseDeckText(text, options) {}
/** Combined NDJSON; parseDeckText gives back the same content, kinds, tones and pictures: `art` is written directly after `head`. @param {DeckSpec} deck @returns {string} */
export function serializeDeck(deck) {}

// themes.mjs
/** @typedef {{bg:Color, ink:Color, muted:Color, accent:Color, onAccent:Color, card:Color, cardInk:Color, cardMuted:Color, line:Color, decor:Color}} Palette */
/** @typedef {{id:ThemeId, label:string, hint:string, tones:Record<Tone,Palette>}} Theme  hint: English, one line, tells the model when to choose it */
export const THEMES;     // Record<ThemeId, Theme>
export const THEME_IDS;  // ThemeId[]
/** Unknown id -> 'harbor'. @param {string|undefined} id @returns {Theme} */
export function getTheme(id) {}

// icons.mjs
export const ICON_NAMES;  // string[] sorted
/** Resolves aliases; unknown -> 'circle'. @param {string} name @returns {{name:string, d:string}} */
export function resolveIcon(name) {}

// art.mjs
export const ART_NAMES;   // string[]
/** Two compositions of every picture, chosen by variant (even or odd).
 * Pictures with persons also read art.cast ('family' or 'team', default 'team'), art.parent ('father', 'mother' or 'both', default 'both': father and mother side by side, without a child, so that art.child has no effect) and art.child ('daughter', 'son' or 'neutral', default 'neutral': an adult who can be either).
 * The core computes them from the deck title and the headline alone, before the picture is drawn, so that the live build and a reopened deck show the same persons; items and notes have no influence.
 * 'father' or 'mother' only if the deck title and the headline name exactly one of them; if both or neither are named, 'both'.
 * 'daughter' or 'son' only if the deck title or the headline says so; if both or neither are named, 'neutral'.
 * @param {Art} art @param {{x:number,y:number,w:number,h:number}} box @param {Palette} palette @param {number} [variant] default 0
 * @returns {SceneElement[]} group 'art', step 0 */
export function buildArt(art, box, palette, variant) {}

// measure.mjs
/** @param {string} text @param {{size:number, weight:500|700|800, tracking?:number}} style @returns {number} */
export function measureText(text, style) {}
/** Characters of the text that the embedded font lacks. @param {string} text @returns {string[]} */
export function uncoveredChars(text) {}
/**
 * @param {Object} options
 * @param {Array<{text:string, fill:Color, weight:500|700|800}>} options.runs   '\n' inside text is a preferred break
 * @param {number} options.maxWidth
 * @param {number} options.maxHeight
 * @param {number} options.maxLines
 * @param {number} options.size
 * @param {number} options.minSize
 * @param {number} options.lineHeight   ratio, e.g. 1.25
 * @param {number} [options.tracking]
 * @param {boolean} [options.phrase]   default false; true shortens a short label to a complete phrase
 * @returns {{size:number, lineHeight:number, height:number, truncated:boolean, lines:Array<{w:number, baseline:number, runs:Run[]}>}} lineHeight in units; baseline is relative to the top
 */
export function fitText(options) {}

// layout.mjs
/** @param {SlideSpec} slide @param {Theme} theme @param {{footer?:string, count?:number, complete?:boolean}} [ctx] @returns {Scene} */
export function layout(slide, theme, ctx) {}
/** @param {DeckSpec} deck @returns {DeckScene} always laid out with complete: true */
export function layoutDeck(deck) {}

// scene.mjs
/** @param {Scene|null} previous @param {Scene} next @returns {ScenePatch} */
export function diffScene(previous, next) {}
/** Remove first, then upsert in ascending index. applyScenePatch(prev.elements, diffScene(prev, next)) equals next.elements.
 * @param {SceneElement[]} elements @param {ScenePatch} patch @returns {SceneElement[]} new array */
export function applyScenePatch(elements, patch) {}
/** @param {Scene} scene @returns {string[]} violations of S1, S2, S3, S5 (step of every item group, and scene.steps), S6 (sizes) and S8; empty = valid */
export function validateScene(scene) {}

// render.mjs
/** One <g> with data-id, data-group, data-step, data-anim and class "uas-el". @param {SceneElement} el @returns {string} */
export function renderElement(el) {}
/** @param {Scene} scene @param {{className?:string, maxStep?:number}} [options] @returns {string} complete <svg viewBox="0 0 1280 720"> with a background rect */
export function renderSceneSvg(scene, options) {}
```

Renderer rules:
- Presentation attributes and `class` only: no `style` attribute, `id`, `<defs>`, `<marker>`, `<foreignObject>`, `<image>`, `href` or event attributes. Arrow heads are drawn as a small path computed from the line.
- One `<text>` per line with one `<tspan>` per run, `xml:space="preserve"`, `text-anchor` by align, `font-size`, `font-weight`, `letter-spacing` as attributes, `font-family="Pretendard Variable, Pretendard, sans-serif"`.
- Lines and connector paths carry `pathLength="1"` so that `draw` can be animated with CSS.
- Every string goes through `escapeXml`, every number through a finite check.
- `renderSceneSvg` puts class `uas-slide` on the svg. Consumers must apply `font-kerning: none; font-feature-settings: "kern" 0, "liga" 0, "clig" 0, "calt" 0; font-synthesis: none` to `.uas-slide text`: the width table holds plain advance widths, so this keeps measured and drawn widths equal. `clig` must be off because Pretendard substitutes glyphs through it in strings such as `->` and `3x4`, which made drawn widths differ from measured widths by up to 9.8 percent; with `clig` off the largest measured error is 0.062 units.

Themes: every theme defines all four tones. Starting colours (dark / accent / light / tint), to be adjusted for contrast: harbor #12303B / #E27A3F / #F4F1EA / #F8DFCF; forest #17352A / #1F7A4D / #F2F1E8 / #D6EADC; cobalt #101B3B / #2452D6 / #F1F3F8 / #D8E2FB; clay #3A241C / #B6492B / #F6EFE6 / #F1D9CB; plum #35182F / #A8326E / #F7F0F3 / #F3D6E4; honey #2B2614 / #D9A21B / #F7F3E6 / #F6E6B4; graphite #1D1F21 / #4A5560 / #F3F3F1 / #DDE2E6 with one signal colour for emphasis. Contrast: `ink`/`bg`, `muted`/`bg`, `cardInk`/`card`, `cardMuted`/`card`, `onAccent`/`accent` at least 4.5:1; `accent`/`bg` at least 3:1 (used only for text of 32 or larger and for icons). In the `accent` tone the palette's `accent` is the emphasis colour, so it differs from `bg`.

---

## 6. Vendored files (owner claude)

```js
// vendor/pretendard/metrics.mjs
export const FONT_METRICS = {
  family: 'Pretendard Variable', version: '...',
  unitsPerEm: 2048, ascent: 1950, descent: 494, capHeight: 1448,   // real values, font units, descent positive
  weights: [500, 700, 800],
  missing: 2048,                 // width used for a code point outside the table
  advances: {                    // sorted, non-overlapping [first, last, width] runs; a code point outside every run is not covered
    500: [[0x20, 0x20, 510], [0xAC00, 0xD7A3, 1770]],
    700: [], 800: []
  }
};

// vendor/lucide/icons.mjs
export const ICONS = { 'check': 'M 20 6 L 9 17 L 4 12' };   // 24x24, absolute M L C Z only, single-space separated

// vendor/pptxgenjs/pptxgen.mjs
export default class PptxGenJS {}   // single ESM file, JSZip bundled, no other import than node: built-ins
```

- `PretendardVariable.woff2`: all modern Hangul (U+AC00-D7A3, including rare syllables such as 뷁 and 똠), the modern Hangul compatibility jamo U+3131-3163, Latin, digits, punctuation and `… · ← → ↑ ↓ × ÷ − ≈ % ₩ “ ” ‘ ’`, `wght` axis covering 500-800, at most 2.4 MB. It must cover slides, notes and all player UI text. Advance widths are read from the font at each listed weight without kerning or other font features.
- Tracking is added after every character, including the last one of a line; measured widths include it.
- Not covered by the font: Hanja, the old compatibility jamo U+3165-318E (only U+318D is present) and `✔ ✕ ∙ ⋅ ⇄ ∼`. Do not use them in interface text or generated labels; `uncoveredChars` reports them.
- Icons must include `circle`, `check`, `x`, `arrow-right`, and should cover: arrow-up arrow-down plus minus equal circle-check circle-x circle-alert triangle-alert info star heart thumbs-up thumbs-down smile frown user users user-plus message-circle message-square messages-square phone mail send bell megaphone mic video calendar calendar-check clock timer hourglass history rotate-ccw refresh-cw list list-todo list-checks clipboard-list clipboard-check file-text folder book-open pencil search eye flag trophy medal zap flame key lock shield-check settings wrench hammer laptop monitor smartphone wifi cloud database code cpu bot chart-line chart-pie trending-up trending-down coins credit-card wallet shopping-cart gift package truck car bus plane map-pin map compass globe house building store factory school graduation-cap coffee utensils apple leaf sprout sun moon cloud-rain droplet mountain waves cat dog fish stethoscope pill dumbbell bike bed camera image music palette flask-conical scale percent link download upload trash-2 recycle. A name missing in the chosen Lucide version is left out; `resolveIcon` handles it.

---

## 7. Deck module exports (owner i02)

```js
// build-html.mjs
/** @param {DeckScene} deck
 * @param {{clickSteps?:boolean, transition?:'fade'|'push'|'none', fontBytes?:Uint8Array}} [options]
 *   clickSteps default true; false shows all steps on entry. transition default 'fade'. fontBytes default: the vendored woff2.
 * @returns {Promise<string>} complete HTML; throws when verifyDeckHtml finds a problem */
export async function buildDeckHtml(deck, options) {}

// verify-html.mjs
/** Static self-containment check. @param {string} html @returns {{ok:boolean, problems:string[]}} */
export function verifyDeckHtml(html) {}

// build-pptx.mjs
/** @param {DeckScene} deck
 * @param {{PptxGenJS?:Function, fontFace?:string, fontScale?:number}} [options] defaults: vendored class, 'Malgun Gothic', 0.94
 * @returns {Promise<Uint8Array>} */
export async function buildPptx(deck, options) {}
```

### 7.1 HTML file

- One document: `<meta charset>`, viewport, the CSP meta below, title, one `<style>` with the font as a `data:font/woff2;base64,` URL and `player.css`, the slides as static inline SVG, one `<script type="application/json" id="uas-deck">` (options, and per slide `title`, `notes`, `steps`, `kind`, for `equation` also `resultGroup`, the group of the last term, for example `item-3`, and for a slide with a picture `artSide`: `left`, `center` or `right`; the player uses `kind`, `resultGroup` and `artSide` for the entrance of each slide kind, and finds the result by its group, not by the number of steps. `artSide` is missing when the art consists only of drawn lines, such as the default picture of `closing`) and one classic `<script>` with `player.client.js`.
- CSP meta: `default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; img-src data:; base-uri 'none'; form-action 'none'`.
- Licence notices: one block of plain text in the file, not visible on a slide, in the presenter view or in print, with the full text of `LICENSE`, `vendor/pretendard/LICENSE.txt` and `vendor/lucide/LICENSE.txt`, each under the name of the part it belongs to, and a first line saying that the notices apply to these parts and not to the content of the slides. The texts are read from these files, not copied into the code.
- JSON in the page escapes `<`, `>`, `&`, U+2028 and U+2029 as `\uXXXX`.
- Slides are readable with JavaScript off (stacked).
- `verifyDeckHtml` first removes the content of `<text>` elements, `<title>` and the JSON data block, because a slide may legitimately show an address, and the block of licence notices, but only if it is exactly the expected text; a missing or changed block is a problem. In the rest it rejects: any `http:`, `https:`, `ws:` or protocol-relative URL except `http://www.w3.org/2000/svg`; `src` or `href` other than `data:` and `#...`; `url(` other than `data:`; `@import`; `<link`, `<iframe`, `<object`, `<embed`, `<base`; `type="module"`, `import(`, `fetch(`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `sendBeacon`; a missing CSP meta or font.
- Size: at most 4 MB for 20 slides.

### 7.2 Player behaviour

| Input | Action |
|---|---|
| Right, Down, Space, PageDown, Enter (no digits typed), click, tap on the right two thirds, swipe left | next step, then next slide |
| Left, Up, Shift+Space, PageUp, Backspace, tap on the left third, swipe right | previous step, then the previous slide with all its steps shown |
| Shift+Right / Shift+Left | next / previous slide, skipping steps |
| Home / End | first / last slide |
| digits then Enter | jump; digits expire after 2 s; out of range is clamped |
| O or G | overview grid: arrows and Enter or click to choose, Esc to close |
| B or `.` | black screen on/off; any navigation key ends it, and so does leaving fullscreen |
| F | fullscreen on/off |
| F5 | main window: enter fullscreen (some clickers send it); does nothing when already in fullscreen. Presenter window: does nothing, so the notes never go fullscreen. Never reloads |
| P | presenter window; ignored while the presenter is connected and the main window is in fullscreen, so that the audience view stays |
| `[` / `]` | presenter window only: scroll the notes up / down |
| `?` or H | key help |
| Esc | closes overview, help or black screen; when it ends fullscreen, the black screen ends too |

- Keys with Ctrl, Meta or Alt are never handled. A held key (`event.repeat`) is ignored for next/previous. The first and last slide do not wrap.
- An input during an animation finishes the animation at once **and** performs its move, so fast presses lose no step.
- Return click: after P has opened the presenter window, or brought an open one to the front, the first click or tap on the stage of the main window is absorbed; the second one moves. This has no time limit and does not depend on a focus event, because a browser does not guarantee one when the speaker clicks back from another display. Any key in the main window (also Tab), entering fullscreen, or a swipe ends the waiting; the swipe moves at once, and so does the next click after a key or fullscreen. Clicks on controls always work, and a blocked popup starts no waiting.
- Hash: `#<slide>` or `#<slide>.<step>`, updated with `history.replaceState`, read on load and on `hashchange`. `#print` waits for `document.fonts.ready`, shows all slides and calls `print()`. `#presenter=<nonce>` starts the presenter view.
- Browser reload: the main window saves position, nonce and timer (7.3) on `beforeunload` too, and then writes no history for 1 s, because a late presenter command could otherwise rewrite the entry that is being reloaded. Input and answers to the presenter go on meanwhile. If the reload is cancelled, the latest position and timer are written when the second is over.
- The player's own text in the delivered HTML (notices, help, presenter messages) follows the rule of 3.4: no period at the end of a sentence, several sentences on separate lines.
- Slide number and progress bar; both hidden with the mouse cursor after 3 s of inactivity in fullscreen.
- Motion: a step takes 200-500 ms. On entry the groups of step 0, the headline and then the first item, appear one after another, 700 ms in total at most. Each `anim` value has its own motion: arrows and lines are drawn in their direction, an equation result grows, bubbles come from their side. Going back shows the state without animation. `prefers-reduced-motion: reduce` removes all movement and shows the end state.
- Print: `@page { size: 1280px 720px; margin: 0 }`, one slide per page, all steps visible, `print-color-adjust: exact`, no controls, selectable text.

### 7.3 Presenter protocol

The main window opens its own URL with `#presenter=<nonce>` using `window.open` (without `noopener`), and both sides use `postMessage(message, '*')`, because `file://` origins are opaque. A message is accepted only if `event.source` is the known counterpart, `message.app === 'ultra-ai-slide'` and `message.nonce` matches. A rejected message is dropped silently: nothing about it is ever shown to the audience.

| From | Message (plus `app`, `nonce`) |
|---|---|
| presenter | `{type:'hello'}`, every second until the first `state` arrives, then every 2 s as a sign of life |
| presenter | `{type:'cmd', cmd:'next'\|'prev'\|'next-slide'\|'prev-slide'\|'goto'\|'black'\|'timer-toggle'\|'timer-reset', slide?:number, step?:number}` |
| main | `{type:'state', slide, step, steps, count, black, full, timer:{elapsedMs, running}}` after every change and after each `hello`. `full` is a required boolean: whether the main window is in fullscreen. A `state` without it is rejected |

- The main window owns position and timer; the presenter only sends commands and shows the last state. Closing and reopening it returns to the current position and time.
- The talk timer starts by itself at the first move or when the main window enters fullscreen, whichever comes first; `timer-toggle` can start it too.
- Reload of the main window: it keeps the nonce and the timer in `history.state`. After the reload it has lost its reference to the presenter window, so it adopts the sender of the first valid `hello` or `cmd` whose `app` and nonce equal the kept ones; such a `cmd` is also carried out. This happens once per reload; from then on the `event.source` rule applies again. A running timer goes on across the reload, including the time in between. If that gap is longer than 5 minutes, the timer comes back paused at its last value, without the gap.
- Presenter view: current slide at its step, next step or slide, notes readable at arm's length, clock, elapsed timer with pause and reset, position. The same navigation keys work in it.
- Failure cases, each with a short Korean text: `window.open` returns null (popup blocked: how to allow it, the talk goes on); the presenter has no `window.opener`, or no `state` arrives within 3 s (standalone mode: notes, timer and its own navigation work, marked as not connected; it keeps trying); the main window is closed (notes stay readable).
- `BroadcastChannel`, cookies and storage (`localStorage`, `sessionStorage`, IndexedDB) are not used.

### 7.4 PPTX

13.333 x 7.5 in; 1 stage unit = 1/96 in; font points = size x 0.75 x fontScale. rect -> rect or roundRect, ellipse -> ellipse, line -> line with native arrow end, path and icon -> custom geometry, text -> one text box per element with one paragraph per line, blank lines included, wrapping and auto-fit off, zero margins, runs with colour and bold for weight >= 700. Background colour and speaker notes are native; the notes too have one paragraph per line. Everything stays editable: no pictures.

---

## 8. Server module exports (owner i03)

```js
// engines/common.mjs
/** @typedef {{stage:'outline'|'slide'|'edit', topic:string, count:number, n?:number, kind?:Kind, writer?:boolean}} GenerateMeta  claude chooses the process and the model by `stage` and `writer` (edit with the writer's model, 8.6); the rest is for the mock */
/** @typedef {{system:string, prompt:string, onText:(delta:string)=>void, signal:AbortSignal, meta?:GenerateMeta}} GenerateOptions */
/**
 * @typedef {Object} Engine
 * @property {'claude'|'codex'|'host'|'mock'} name
 * @property {(options?:{warm?:Array<{system:string, count:number}>}) => Promise<void>} start  includes the login preflight; rejects with EngineError
 * @property {(options:GenerateOptions) => Promise<{text:string}>} generate  resolves with the full text; rejects with EngineError, or AbortError after signal
 * @property {() => Promise<void>} stop   ends all children; idempotent
 */
/** code: 'not-found'|'not-logged-in'|'limit'|'start-failed'|'timeout'|'failed'|'tool-blocked'|'unsupported'; 'limit' = usage limit of the account reached; 'tool-blocked' = the engine tried to use a tool; message is Korean and safe to display */
export class EngineError extends Error {}

// engines/index.mjs
/** 'auto': UAS_ENGINE, else by the detected desktop app, else the first of UAS_ENGINE_ORDER (default 'claude,codex') whose binary exists, else 'host'. Never picks 'mock' by itself.
 * @param {string} requested @param {{env:Record<string,string|undefined>}} context @returns {Promise<'claude'|'codex'|'host'|'mock'>} */
export async function resolveEngineName(requested, context) {}
/** @param {'claude'|'codex'|'host'|'mock'} name @param {{env:Record<string,string|undefined>, spawn?:Function, mockSpeed?:number}} context @returns {Engine} */
export function createEngine(name, context) {}

// engines/claude.mjs, codex.mjs, host.mjs, mock.mjs: (context) -> Engine
export function createClaudeEngine(context) {}
export function createCodexEngine(context) {}
export function createHostEngine(context) {}     // start() and stop() succeed; generate() rejects 'unsupported'
export function createMockEngine(context) {}

// engines/locate.mjs
/** Order: explicit env var, PATH, app bundle. @param {'claude'|'codex'} tool @param {{env:Record<string,string|undefined>, home?:string}} context @returns {Promise<{path:string, source:'env'|'path'|'app'}|null>} */
export async function locateBinary(tool, context) {}

// prompts.mjs
/** @param {{topic:string, count:number, theme?:ThemeId}} options @returns {{system:string, prompt:string}} */
export function buildOutlinePrompt(options) {}
/** The system part is the same for every slide, so that engines can prepare warm threads.
 * @param {{topic:string, deck:DeckSpec, slide:SlideSpec, voice?:string, retryReason?:string}} options @returns {{system:string, prompt:string}} */
export function buildSlidePrompt(options) {}
/** For the editing step (8.6). @param {{topic:string, voice:string, shared?:string, deck:DeckSpec}} options @returns {{system:string, prompt:string}} */
export function buildEditPrompt(options) {}
export const EDIT_REASONS;   // ['figure','assumption','contact','term','unclear','filler','tone']

// orchestrator.mjs
/** @param {{engine:Engine, topic:string, count:number, theme?:ThemeId, concurrency?:number, emit:(type:string, data:object)=>void, onSlide?:(deck:DeckSpec)=>void, canSave?:()=>boolean, dataDir?:string, edit?:boolean, now?:()=>number}} options @returns {Run} edit: run the editing step (8.6), default true, ignored in host mode; canSave: whether finished slides are being saved; dataDir: absolute data folder, only if it is not the default */
export function createRun(options) {}
/** A finished run from a saved deck; emits the normal event sequence without waiting. @param {{runId:string, deck:DeckSpec, emit:(type:string, data:object)=>void, hostEditable:boolean}} options @returns {Run} with this runId as its id */
export function restoreRun(options) {}
/**
 * @typedef {Object} Run
 * @property {string} id
 * @property {'running'|'done'|'error'|'cancelled'} status
 * @property {Promise<{status:'done'|'error'|'cancelled'}>} done   never rejects
 * @property {(scope:{source:'outline'|'slide'|'combined', n?:number, writer:string}, text:string, final:boolean) => PushResult} push  host engine only
 * @property {() => void} finish    host engine only: missing slides become fallbacks
 * @property {() => void} cancel   also ends a running editing step; the run then stays done
 * @property {boolean} editing     true from `edit.start` to `edit.done`; status is `done` meanwhile
 * @property {() => DeckSpec} deck
 */
/** @typedef {{ok:true, accepted:number, skipped:Array<{line:number, reason:string}>, unused:Array<{line:number, reason:'unused-text', detail:string}>, unusedOmitted?:number}|{ok:false, code:'no-outline'|'slide-busy'|'unknown-slide'|'not-host'|'too-large'}} PushResult */

// http.mjs
/** Does not listen. @param {{engine:Engine, notice?:{code:string,message:string}|null, token:string, instanceId:string, getPort:()=>number, skillRoot:string, store?:DeckStore|null, concurrency?:number, frameAncestors?:string, edit?:boolean, onRunDone?:(deck:DeckSpec)=>void, onEdited?:(deck:DeckSpec, runId:string, changed:number[])=>void, onShutdown?:()=>void}} options
 * @returns {{handler:(req:object, res:object)=>void, startRun:(options:{topic:string, count:number, theme?:ThemeId})=>Run, restore:(saved:{runId:string, deck:DeckSpec})=>Run, close:()=>Promise<void>}} */
export function createApp(options) {}

// listen.mjs
/** @param {{flag?:string, env?:string}} input @returns {{port:number, source:'flag'|'env'|'default'}} throws UsageError */
export function resolvePort(input) {}
export class UsageError extends Error {}
/** code 'listen-denied' (EPERM, EACCES) or 'no-free-port' */
export class ListenError extends Error {}
/** Tries port, then up to 20 following ports. EPERM and EACCES stop at once with ListenError.
 * @param {{handler:Function, port:number, allowReuse:boolean, probe?:(port:number)=>Promise<object|null>, createServer?:Function}} options
 * @returns {Promise<{server:object|null, port:number, reused:object|null}>} reused = health object of our own running server */
export async function listen(options) {}

// state.mjs: address and token of a running server, for `push` and `stop`
/** @typedef {{url:string, port:number, token:string, instanceId:string, pid:number, startedAt:number, dataDir:string|null}} ServerState  dataDir = folder with the saved decks */
export async function writeState(state, env) {}
export async function readStates(env) {}          // newest first, only live pids
export async function removeState(instanceId, env) {}

// store.mjs: saved decks
/** @typedef {{dir:string, restoreDir?:string, save:(runId:string, deck:DeckSpec)=>Promise<string>, saveHtml:(runId:string, html:string)=>Promise<string>, loadLatest:(maxAgeMs:number)=>Promise<{runId:string, deck:DeckSpec}|null>, loadRun:(runId:string)=>Promise<{runId:string, deck:DeckSpec}|null>}} DeckStore  restoreDir = dir, only if it is not the default folder */
/** @param {{dir?:string, env:Record<string,string|undefined>, home:string}} options @returns {Promise<DeckStore|null>} null when no folder is writable */
export async function openStore(options) {}

// push-client.mjs, launch-config.mjs, doctor.mjs
export async function pushLines(options) {}         // -> exit code
export async function stopServer(options) {}        // in push-client.mjs -> exit code
export async function downloadRun(options) {}       // in push-client.mjs, for `fetch` -> {html, pptx, slides, fallbacks}
export async function writeLaunchConfig(options) {} // -> {status:'created'|'merged'|'unchanged'|'manual'|'printed', path:string, snippet:string}
export async function runDoctor(options) {}         // -> {ok:boolean, checks:Array<{name:string, status:'ok'|'warn'|'fail', message:string}>}

// cli.mjs
/** @param {string[]} argv @param {{stdin:object, stdout:object, stderr:object, env:Record<string,string|undefined>, cwd:string}} io @returns {Promise<number>} exit code */
export async function main(argv, io) {}
```

### 8.1 Engines

All: spawn with an argument array, never a shell; a fresh empty temporary directory as cwd; credential files are never read or copied; stderr is kept to the last 4 KB and never sent to the browser; children end on abort, stop, SIGINT, SIGTERM and SIGHUP, and none is left after `stop()`. Children get an allow-list of environment variables: the basic ones (`HOME`, `PATH`, `TMPDIR`, locale, the engine's configuration folder), the proxy variables `HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY`, `NO_PROXY` in both cases, and `NODE_EXTRA_CA_CERTS`. API key variables are **not** passed on by default, because a key could silently move the cost from the user's subscription to the API account. Only when the user sets `UAS_USE_API_KEY=1` does an engine get its own documented API key variables (for claude `ANTHROPIC_API_KEY`), never those of the other engine. Values are never printed or logged. If a key is set but not passed on and the login check fails, the Korean message may mention this option. `doctor` names a set key variable by name only and says whether it is used. `UAS_TOKEN` and session markers of the parent app are not passed on.

**No tools.** The engines only write text. An attempt to use a tool ends the attempt at once with reason `tool-blocked`: the turn is interrupted or the process killed, and nothing more of that attempt is delivered. It is not retried: the slide becomes a fallback at once, and an outline is not asked for again (8.2).

What counts as a tool is decided by its place in the protocol, never by a search through the whole message:
- claude: a non-empty tool list in the `system` line with subtype `init`; a content block of a tool type (`tool_use`, `tool_result` and types ending in `_tool_use` or `_tool_result`), in `content_block_start` or in the `content` array of a message; a delta of the type `input_json_delta`; a line whose own top-level `type` is a tool result or tool progress.
- codex: the `type` of an item, if it is not a message or reasoning (a command, a file change, a search, an MCP call, an unknown item). Requests from the server to the client count as well (see codex below).

A value in any other place is data and never blocks, whatever it is called. Example: the safety report of claude in `event.delta.safeguard_results` has a type that contains `tool_use`, and it comes with normal answers.

**Delivery is never buffered.** Every piece of text goes to `onText` when it arrives, never only at the end of a call: the live build, `outline.partial` and the early start of the slide workers depend on it. The check for forbidden items runs alongside. What was delivered before a forbidden item is removed by the reset of the slide, not by holding text back.

**claude**: one process per call, with the prompt as one JSON line on stdin, not as an argument:
`claude -p --model sonnet --effort low --safe-mode --tools "" --strict-mcp-config --no-session-persistence --system-prompt <system> --input-format stream-json --output-format stream-json --include-partial-messages --verbose`
Without `UAS_CLAUDE_MODEL`, the editing step uses `--model opus` instead (8.6). Because the prompt comes later, processes can be started ahead: the slide processes when the outline starts, and one idle process is kept for the next outline. Unused slide processes end with the run.
File mentions (`@path`) in the topic or in deck text must never attach a file. Without a countermeasure the CLI attaches the named file, also when the mention stands inside the JSON data block; `--safe-mode` and `--tools ""` do not prevent it, and the stream shows neither a tool nor an attachment event, so the check for tools cannot see it (O11). Therefore every claude child gets `CLAUDE_CODE_DISABLE_ATTACHMENTS` with the fixed value `1`: outline, slides, retries, editing step, prepared processes, login check and `doctor`. The environment of the user cannot override it. The `@` in the text is not changed.

The effect is known for one CLI version only, so `doctor --deep` proves it for claude: it writes a random word to a temporary marker file, mentions the file by its absolute path in a real call, and deletes the file afterwards. The check passes only with a real answer that does not contain the word; a call without an answer proves nothing. If the word comes back, the check fails and claude counts as not usable, with a Korean message that points to codex or host mode. The path of the marker file has no spaces; if no such folder is found, the check says "not verified", which is not a pass. The word itself stands neither in the prompt nor in the output of `doctor`.

Text deltas: lines with `type === 'stream_event'` and text in `event.delta.text`. Never `--bare`. Binary: `UAS_CLAUDE_BIN`, PATH, then `~/Library/Application Support/Claude/claude-code/<version>/<hash>/claude.app/Contents/MacOS/claude` (newest version by numeric comparison). Model: `UAS_CLAUDE_MODEL`, if set, for every call, the editing step included. Preflight in `start()`: `claude auth status --json`, 5 s limit; read **only** the boolean `loggedIn` and the exit code, because the output also holds personal data; never log or forward it. If an older binary does not know this subcommand, continue. A `Not logged in` text during generation also maps to `not-logged-in`.

**codex**: one `codex app-server` process, JSON-RPC as one object per line over stdio: `initialize`, `initialized`, then per call `thread/start {model, ephemeral:true, approvalPolicy:"never", sandbox:"read-only", baseInstructions}` and `turn/start {threadId, effort:"low", input:[{type:"text", text}]}`; notifications `item/agentMessage/delta {threadId, delta}` and `turn/completed {threadId, turn.status}`. It is started with `--disable` for `shell_snapshot`, `plugins`, `apps`, `shell_tool` and `unified_exec`, and with `-c web_search="disabled"`; an option that an older CLI rejects is left out. Threads for `warm` systems are created in `start()`, and the pool is refilled after each run. A failed write or a dead app-server is a normal restart: it is started again for the next call. MCP servers of the user are switched off for every thread: their names come from `config/read`, asked next to the login check and again before each refill and before a thread made on demand, and each `thread/start` gets `config.mcp_servers.<name>.enabled = false`. The user's files are not read directly, and no value of the configuration is logged. The lookup has 350 ms; if it fails, it is repeated once with 2 s. An empty list means that there are no servers; a missing or malformed field means unknown. Process, verified names, settings and prepared threads are one unit: no `thread/start` goes out before the names are verified for this very process, no prepared thread of an older process is used, and changed names build a new unit with new threads. An internal error at `thread/start` gets one new process with a new verification; only if that fails too does the isolation count as refused. If the names stay unknown after both lookups, at the start or later, or a thread refuses the settings that switch the servers off, codex is not used: the engine ends with `start-failed` before any text is sent, and never goes on without the settings. In `start()` this leads to host mode like every failed start (below); later, the call fails, 8.2 applies to the run in progress, and the server leaves codex (below). The Korean message says that the MCP servers of the user cannot be switched off and points to host mode, without names or values. `doctor` reports it as a failed check; it tests this on an empty thread, without sending text to the model. A rejected option for commands, web search, `plugins` or `apps` does not stop the engine: `doctor` and `serve` show a Korean warning. All requests from the server to the client, tool calls and approvals included, are always answered with an error, so that nothing waits and nothing runs; such a request during a turn also counts as a forbidden item. Never `codex exec`. Binary: `UAS_CODEX_BIN`, PATH, then `/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex`. Model ids differ between installs: use `UAS_CODEX_MODEL`; else the first entry of `UAS_CODEX_MODEL_ORDER` (default `gpt-6.2-sol,gpt-6-luna`: better text at about the same speed) that appears in the app-server's model list; else leave `model` out, so that the server default applies. Effort `UAS_CODEX_EFFORT` (default `low`), extra arguments `UAS_CODEX_ARGS` as a JSON array.

**host**: content arrives through `Run.push`.

**mock**: canned, deterministic Korean content for every kind and any count 3-20, emitted in small chunks on a timer; `mockSpeed` 0 = no delays, 1 = like a real run (10 slides in about 8 s). The editing step has a fixed example (8.6). `UAS_MOCK_FAIL=3` makes the first attempt of slide 3 fail, `3!` all attempts.

The server listens first and starts the engine afterwards, so that the page opens at once. Until the engine is ready, `hello` and `/api/health` report `"starting": true`; `engine` is then the engine being started and may still become `host`. When it is over, every connected client gets a second `hello` with `"starting": false` and the final `engine` and `notice`. The `ready` line is printed only then.

If `start()` fails, the server prints the Korean reason and switches to host mode before it reports `ready`: the `ready` line says `"engine":"host"` and carries the reason as `notice`, and `hello.notice` holds the same. A `--topic` given with it starts no run and is only echoed in the `ready` line, so the next `push --outline` is never refused as `busy`. `--strict-engine` exits with code 3 instead.

If the isolation of codex cannot be established later, while the server is running, the server prints the Korean reason and changes to host mode for the following runs. The run in progress keeps its engine and ends by the rules of 8.2; a finished deck stays as it is. Every connected page gets a `hello` with `"engine":"host"` and the reason as `notice`, and `/api/health` reports `host`. The server does not go back to codex by itself. With `--strict-engine` the server ends with code 3 instead; the slides saved so far stay.

### 8.2 Orchestration

- The server forwards everything at once and never delays, groups or paces anything. Pacing is the UI's job (section 11.2).
- Outline first. While it streams, the unfinished title goes out as `outline.partial` (at most every 80 ms). As soon as a `slide` outline line is accepted, its worker is queued. At most `concurrency` (default 10) slide workers.
- The accepted `deck` line of the outline carries `voice`, the speaker and the audience, for example `"voice":"강사→수강생"`: at most 48 characters, default `발표자→청중` when it is missing or empty. The server keeps it for this run only and gives the same value to every slide worker and every retry. It is not part of `DeckSpec`, events or the saved deck.
- The same holds for two notes from the outline to the slide workers. `shared` on the `deck` line holds figures, dates and the rule of calculation that several slides need. It is used only if the topic contains a figure; whole sentences and parts without a figure are removed, at most 80 characters remain, and without a figure in the rest it is dropped. A quarter, a year or a slide number alone (`3분기`, `2026년`, `4장`) is no figure. The note for one slide is the first non-empty string of `brief`, `sub`, `subtitle`, `body` and `point` on its `slide` line, at most 80 characters, also without a digit. If the two disagree, the note for the slide wins over `shared`; the prompt says so for the first attempt and the retry. Both are context only: they are never shown and never copied into a subtitle, notes or a fallback.
- Every accepted slide line -> `layout(..., {complete:false})` -> `diffScene` -> one `slide.patch`. Completion -> `layout(..., {complete:true})` -> `slide.done` with the full scene.
- Limits: first text 20 s, slide 45 s, outline 60 s. A failed or unusable slide is reset and retried once, then becomes a fallback; after `tool-blocked` it becomes one without a retry. A complete slide that has only soft problems, such as `headline-mismatch`, is accepted without a retry.
- Outline problems: extra slides are ignored; if it ends with at least 3 but fewer than `count`, the deck gets shorter; with fewer than 3 it is retried once, but only if no slide has been accepted; otherwise the run continues with fallbacks up to 3 slides, or ends with `run.error` code `outline-failed` when there is no slide at all.
- After `tool-blocked` the outline is not repeated: the run continues with the slides accepted so far, or ends with `run.error` code `tool-blocked` when there is none.
- Pictures: when an outline line of a kind with a picture is accepted, its slide gets its own set of allowed `ART_NAMES`, which its worker is told and keeps for the retry. The set starts with names that fit the title and the claim of this slide, then those that fit the topic. A name that clearly does not fit is never the first choice. No name is given to a second slide as long as a name is left that is not clearly unfitting. A greeting (love, respect, health, happiness, thanks) therefore repeats a fitting name before it uses a clearly unfitting one. `emblem` fits only thanks, congratulation and award, and is otherwise the last choice. `target` and `handshake` fit only a slide about a goal that is stated or an agreement between two sides, not success or cooperation in general. Another name, or none, in an `art` line of the worker is replaced by one of the set before the line reaches the assembler, so that the picture on screen never changes. The default picture of a `closing` without an `art` line (3.2) is not covered. Not in host mode.
- A speech of thanks has no `dialog` and no `checklist`. The server recognises it by the topic, the title or `voice`, and only by a clear sign of thanks, such as `고맙습니다` or `감사 인사`. Words of an audit decide against it, because `감사` also means an audit; in doubt the deck is not a speech of thanks and stays unchanged. The server changes such a kind on the outline line before the assembler sees it, to one that differs from the kind before. The replacement for a repeated kind (3.1) must not bring in one of the two either. A speech of thanks may have fewer than 8 kinds. Not in host mode.
- Usage limit (`limit`) and expired login (`not-logged-in`) are not retried: they end the run at once with `run.error` and that code. The Korean message names the engine and the next step (wait or use the other engine; log in again). For `limit`, if at least one real slide is finished and saving works, the message also says that finished slides are saved and gives the command with the id of this run: `serve --engine host --run <id>`, followed by `--data-dir '<absolute folder>'`, quoted for the shell, when the data folder is not the default.
- If more than half of the slides became fallbacks because of the same engine error, the run ends with `run.error` and the code of that error, not with `run.done`. Slides that were finished stay in the saved deck.
- One active run per server.
- After `run.done`, the editing step of 8.6 may follow.

### 8.3 Prompt rules

- Figures, names, quotations, customers, sources and memories come only from the topic. Conditions and uncertainty stay as they are. An assumption is written as a condition, and an assumed figure is named as such in `sub`, only on the slide where it first appears. No quotations of real people: a `dialog` is spoken by roles, such as two colleagues, and its `sub` names the example situation; no other kind does that. In a personal speech, `sub` is never a stage direction.
- Missing data is neither invented nor asked for: the slide shows what to compare or to check instead, and does not put the question to the audience.
- One thing per slide that the audience can check, try or remember. The most concrete example is on screen, not only in the notes. `sub` brings only what has not been said before, and is left out if there is nothing; every kind works without it.
- Figures and dates are calculated once and are the same in the outline, headline, items, equation and notes. `equation` is used only when there are figures.
- A title states the fact itself, in one sentence. A conditional title (`~하면`) stands only where the condition decides the answer, at most three times in a deck. The headline says the claim of its outline title directly. This is guided by the prompt; no code counts or refuses such titles. The titles of the other slides are given to the worker as not to be repeated.
- `voice` is background and shows only in the tone. Notes are one or two sentences that the speaker says to the audience, without stage directions or remarks to the speaker. They answer the question behind the headline (compared with what, when does it change, what if not); a sentence that can go without loss is left out. A premise or a limit is stated once in the deck. One speech level: `-습니다`, `-습니까`, `-십시오`; only bubbles may differ, and in a personal greeting the outline can choose a warm `-요` for all notes by ending `voice` with `-요`.
- No period at the end of a sentence, on screen or in notes; on screen one sentence per field, in notes one sentence per line. The examples in the prompt and the mock content show it; the parser makes sure (3.4).
- As little ornament as possible: decoration is left out, not replaced; no translated syntax, slogans or metaphors; plain verbs; a contrast only for a real choice. Items K1 to K10 of humanizer-ko (https://github.com/choconyam/humanizer-ko) are the standard. The prompt shows this with a few short before-and-after pairs and contains no list of banned words.
- The outline chooses kinds by content (at least 8 different kinds for 10 slides, none twice in a row) and the theme by topic, and its titles are different sentences of at most 30 characters, from the cover on, by the rule for titles above. It sends `deck` and the first `slide` at once, because the first line decides when the user sees something. A speech of thanks has no `dialog` and no `checklist`; the prompt says so, and the server makes sure (8.2).
- Length targets are at most two thirds of `LIMITS`, except `chip`, which may use its full 16 characters as a complete phrase; its `desc` has the target of every `desc`, 32, and is written only if it says something that the chip does not. The prompt offers a short selection of `ICON_NAMES`. Hanja, the symbols missing in the font (section 6), the middle dot and emoji are excluded.
- Output is NDJSON only, `head` first, `art` directly after it on `cover`, `statement` and `closing`, `end` last. The mock content keeps the same order.
- The rules above describe variant `c`, the default. `UAS_PROMPT_VARIANT=a` or `b` selects one of the two earlier prompts when the server starts, for comparison only; every other value means `c`. A reused server keeps its own variant.

### 8.4 Host mode and concurrent writers

- `push --outline` starts a new run and sends outline lines. `push --slide 3` sends lines for one slide of the current run; the server forces the number. `push` without `--outline` or `--slide` sends a combined stream and also starts a new run. Starting a run replaces a finished one; while a run is active it fails as `busy` (exit code 6). `push --finish` without lines starts no run.
- `push --run <id>` (with `--slide` or `--finish`) and `stop --run <id>` name the run that is expected to be the current one. The id is sent with the request, and the server compares it in the same step as the change, so no other run can slip in between. If the current run is another one, or there is none, the server answers `run-mismatch`: nothing is changed or stopped, the client does not retry, and the exit code is 6. Without `--run` nothing is compared.
- Several `push` processes may run at the same time, one slide each. Each process has a random writer id. The first request for a slide claims it; another writer gets `slide-busy` (409) until the claim ends by `final`, or after 60 s of silence. If the writer of an outline or a combined stream is silent for 60 s before its `final`, the run ends with `run.cancelled`, so that the server is free for the next push.
- A slide push that arrives before its outline line gets `no-outline` (409); the client retries every 500 ms for up to 30 s (`--wait <s>`).
- Pushing with `--slide` to a completed slide replaces it, also after `run.done`; this is how the agent corrects a slide. The run then emits `slide.start`, `slide.patch`, `slide.done` and `run.done` again, and the saved `deck.ndjson`, the saved `deck.html` and the `--out` file, if one was given, are rewritten. While a correction is open, the status of the run is `running`. If its writer is silent for 60 s, or the run is cancelled meanwhile, the last complete version of the slide comes back (`slide.done`), and the run returns to `done` with another `run.done`. A correction accepted after `run.done`, also in a reopened deck, sets `outlineTitle` to the plain text of the new headline and empties `brief`, so that no old text stays in the overview or in the saved file; if the last complete version comes back, its `outlineTitle` and `brief` come back too. Before the first `run.done`, both stay as the outline gave them.
- A server with an engine refuses lines with `not-host`. To correct a deck written by an engine: `stop`, then `serve --engine host --run <id>`, which reopens exactly that saved deck (8.5), then `push --slide <n>`. This rewrites the same files as above. If that `serve` gets an `--out` file that already exists, it needs `--overwrite` (section 12).
- The run is done when the outline is final and every slide is complete, or after `push --finish`. A run with only 1 or 2 slides is accepted in host mode.
- Every run has a `runId`. `push` reports it, and `fetch --run <id>` waits for that run and writes its deck. This is the one reliable way for an agent to get a finished deck from a reused server and in host mode.

### 8.5 Saved decks and server life

- The desktop app may end the server between turns. After every `slide.done` the store rewrites `<data dir>/<yyyyMMdd-HHmmss>-<runId>/deck.ndjson` (temporary file, then rename); after `run.done` also `deck.html`. The combined NDJSON is valid input for `build`. The newest folder may belong to another run: never pick a finished deck by date, use `fetch` with the `runId`.
- Data directory: `--data-dir`, then `UAS_DATA_DIR`, then `~/UltraAISlide/`, then `<os.tmpdir()>/ultra-ai-slide-decks/`. A directory with a path segment `.agents`, `.codex` or `.claude`, or inside the skill folder, is refused with exit code 2.
- `serve` without `--topic` and without `--fresh` reopens the newest saved deck if it is less than 12 hours old, as a finished run with `restored: true`. Slides missing in it become fallbacks. Reopening, with or without `--run`, writes nothing: the saved files keep their content and date, the `--out` file is not touched, and no `done` line is printed until a correction has been accepted and finished. In host mode its slides can be replaced with `push --slide`.
- `serve --engine host --run <id>` reopens exactly the saved deck of that run, whatever its age. An id with no usable saved deck in the data directory is a usage error: exit code 2, before anything is started. Without `--run` the 12-hour rule above stays.
- A reopened run keeps its `runId`, and its corrections are saved in the folder it was opened from, so the same id works again after another restart.
- `stop` ends a running server. With `--idle-exit` (default 60 minutes) it ends by itself when there is no active run, no SSE client and no request for that time.

### 8.6 Editing step

After a deck is finished, the same engine reads it once as a whole and may replace a few slides. A writer of one slide cannot see contradictions between slides; this step can.

**When.** Directly after `run.done` of a run that was generated by `claude`, `codex` or `mock`. Never in host mode (the chat agent reviews its own deck), never for a restored run, never after `run.error` or `run.cancelled`, and never with `serve --no-edit`. The run ends exactly as without the step: timer, status, buttons, saved files, `--out`, `done` line. `Run.status` stays `done`, so the step makes nothing `busy` and no download `not-ready`.

**The call.** One `engine.generate` with `meta.stage` `'edit'`, at the usual low effort, without a retry; the only second call is the one with the writer's model below. It uses its own process or thread and takes none that was prepared for an outline or a slide. The limit is 60 s in total; the limit for the first text does not apply (measured times: O10).

**The model.** Codex keeps its model. Claude edits with the model class above its writer, `opus`. If the user has set `UAS_CLAUDE_MODEL`, the step uses that model, because it is the user's choice of cost; there is then no second call, and blocks with the `why` `figure` are dropped unless the model is `opus` (the alias or a full id of that class, such as `claude-opus-…`). Reason for the larger model: in a comparison on one deck, the writer's model replaced a wrong figure by another wrong one, and the larger model corrected it. If `opus` was chosen by default and is refused, that is, if the call fails before any text for another reason than `not-logged-in`, `tool-blocked` or timeout, the call is made once more with `meta.writer` true, which selects the writer's model, within the same 60 s. Blocks of that call with the `why` `figure` are dropped.

**Input** (`buildEditPrompt`): topic, `voice`, `shared`, and for every slide its number, kind, outline title, `head`, items and `notes`, as data between delimiters. `art`, `brief` and fallback slides are left out.

**Task in the prompt.**
- Read as the audience, from the first slide to the last. Correct only what the writer of one slide could not see: contradictions between slides, wrong figures (calculated again from the conditions given), cells that do not say what to do, empty words, mixed speech level.
- Do not change the claim of a slide, its kind, its picture or the number of its items. Add no fact, name, figure or promise. A feeling, a promise or a past of the speaker that the topic does not give counts as `assumption`. After the corrections the deck still has at most three conditional titles (8.3); this too is guided by the prompt. A slide without one of these defects stays untouched. Four slides are the limit, not a target; the worst first.
- The rules of 8.3 for text apply.

**Output**, NDJSON:
```json
{"t":"fix","n":4,"why":"figure"}
{"t":"head","title":"질문 12개, 모아서 물으면 *24분*입니다","sub":"질문 하나에 2분이 걸린다고 가정했습니다","items":3}
{"t":"term","value":"12","unit":"개","label":"모은 질문"}
{"t":"term","op":"×","value":"2","unit":"분","label":"질문 하나"}
{"t":"term","op":"=","value":"24","unit":"분","label":"한 번에 끝","accent":true}
{"t":"notes","text":"따로 물어도 24분이지만 두 사람이 열두 번 일을 멈춥니다\n모아서 물으면 한 번만 멈춥니다"}
{"t":"end"}
{"t":"done"}
```
- `why` is one of `figure`, `assumption`, `contact`, `term`, `unclear`, `filler`, `tone`. A `fix` without a valid `why` or `n`, a second `fix` for the same slide, and a block that is followed by the next `fix` or by `done` without its `end` are dropped. If the answer stops inside a block, it is cut off (see below).
- `{"t":"done"}` or the `end` of the fourth block finishes the call at once. A call that ends normally after a complete block, without `done`, counts too.

**Checks.** The blocks are checked in the order given, each against the deck as changed by the blocks accepted before it. `reviseSlide` (section 5) does this for one slide. A block that fails is dropped, and its original slide stays:
- all lines are accepted by the parser, with a `head` and `notes`; `art` lines are removed first, and the original picture is used
- the same kind and the same number of items, for `compare` per side; an item without `icon` keeps the icon at its position
- no hard finding of `complete()`, and no soft finding, deck issue or scene issue that the original slide did not have
- no character that the font lacks, unless the original had it; middle dots are no reason to drop a block, because the parser has already replaced them (3.4)
- no new sentence of 12 characters or more that also stands on another slide, on screen or in the notes; compared like headlines in 3.4, but for equality. A sentence that the original slide already had does not count, so that an old repetition cannot block the correction of a figure
- the notes differ from the headline
- something visible or spoken has changed, and the original is not a fallback

In an accepted slide, `outlineTitle` becomes the plain text of the new headline, and `brief` is emptied, so that no old figure stays in the overview or in the saved file. Number, kind, tone, `variant` and picture (name, icon, extras) stay; the persons in it follow the new headline (section 5).

**One change.** Replacements are collected and applied together at the end of the call, because they can depend on each other: the same figure on two slides must not be shown half corrected. Until then nothing is sent or changed, and every download, presentation and saved file is the version of `run.done`. Then, in one step without an interruption: the deck changes, `edit.done` goes out with all new scenes, and the saved `deck.ndjson`, `deck.html` and the `--out` file are written once, by the rule for a correction of the same run (section 12). If nothing was accepted, nothing is written.

**When the answer is cut off.** At the time limit, after an error in the middle of the answer (`limit` included), or if the engine ends normally inside a block (a last `fix` without its `end`), the complete blocks that pass the checks are kept only if no block of this answer has the `why` `figure`, `assumption`, `contact` or `term`, because such corrections can depend on each other. Every block counts for this, also one that has only begun or that the checks have dropped; a begun `fix` whose `why` cannot be read counts as one of the four. Otherwise the deck stays as it was. `tool-blocked` and cancelling always discard everything.

**It fails silently.** Whatever the reason, no message is shown, and the run stays `done`. `edit.done` lists the slides that were kept; if there are none, its list is empty, exactly as when nothing needed a change.

**It gives way.** A new run cancels it before `run.start`; so do `POST /api/runs/:id/cancel`, `stop`, a signal and closing the server. The engine call is aborted, and nothing is applied. (`push` cannot meet it: a run of an engine refuses lines with `not-host`.) When the server itself ends, no further event or `edited` line is sent.

**Mock.** For `meta.stage` `'edit'` the mock returns a fixed, valid replacement for one slide of its deck, after about 2 s at `mockSpeed` 1. `UAS_MOCK_FAIL=edit` makes this call fail.

---

## 9. HTTP

Listens on `127.0.0.1` only. JSON responses are UTF-8. Errors: `{"error":{"code":"busy","message":"..."}}` with a Korean message.

| Method and path | Token | Purpose |
|---|---|---|
| `GET /` | | `ui/index.html` with `__UAS_TOKEN__` replaced |
| `GET /ui/*`, `/lib/core/*`, `/vendor/pretendard/PretendardVariable.woff2` | | static, from an allow-list built at start; everything else is 404 |
| `GET /api/health` | | `{"app":"ultra-ai-slide","version":"0.1.0","instanceId":"...","pid":1,"engine":"claude","starting":false,"run":{"id":"...","status":"running"}}`; `run` may be null; `starting` as in 8.1 |
| `GET /api/events` | | Server-Sent Events (section 10) |
| `POST /api/runs` | yes | body `{"topic":"...","count":10,"theme":"cobalt"}`; theme optional -> 202 `{"runId":"..."}`; 409 `starting` until the engine is ready; 409 `busy` while a run is active, else a finished run is replaced and its editing step (8.6) cancelled; in host mode only accepted with header `X-UAS-Client: cli`, else 409 `host-mode` |
| `POST /api/runs/:id/cancel` | yes | 202; during a correction the run returns to `done` (8.4); during the editing step only the step ends (8.6) |
| `POST /api/runs/:id/lines?source=outline\|slide\|combined&n=3&final=1` | yes | NDJSON as `text/plain`, header `X-UAS-Writer`; 200 `{"accepted":4,"skipped":[],"unused":[]}`, with `"unusedOmitted"` only if it is above 0; 409 `no-outline`, `slide-busy`, `not-host`, `run-mismatch` |
| `POST /api/runs/:id/finish` | yes | 202 |
| `POST /api/shutdown` | yes | 202, then the server ends |
| `GET /api/runs/:id/deck.html` | | inline; `?download=1` as attachment; 409 `not-ready` before `run.done` and while a correction is open; 404 `not-found` for an unknown run |
| `GET /api/runs/:id/deck.pptx` | | attachment |
| `GET /api/runs/:id/spec.ndjson` | | attachment; input for `build` |

`POST .../lines`, `POST .../finish` and `POST /api/shutdown` accept the request header `X-UAS-Run` with the expected run id. If it is present and is not the id of the current run, the answer is 409 `run-mismatch`, and nothing is changed. This check comes before all other checks of the run.

The three deck downloads carry the headers `X-UAS-Run` (run id), `X-UAS-Revision` (changes with every correction and every edited deck), `X-UAS-Slides` (number) and `X-UAS-Fallbacks` (slide numbers separated by commas, empty if none), and `X-UAS-Editing: 1` while the editing step runs. They are never refused because of that step. The last 3 finished runs stay available in memory; older ones are unknown to `fetch` too.

### 9.1 Security rules

1. `Host` must be `127.0.0.1:<port>` or `localhost:<port>` (the desktop preview uses `localhost`), else 403. This applies to every request.
2. An `Origin` header, if present, must be one of these two with `http://`; on `/api/*`, `Sec-Fetch-Site` must be absent, `same-origin` or `none`, else 403. `same-site` is refused too, because a page on another port of this computer counts as that. No CORS headers are sent.
3. POST needs `X-UAS-Token`, compared in constant time. The token is random per server process (32 bytes, base64url), or `UAS_TOKEN` if it has at least 32 characters. It appears only in `GET /` and in the state file, never in output or logs.
4. Body limits: runs 8 KB, lines 256 KB per request and 2 MB per run; 10 s to receive a body. At most 16 SSE clients.
5. The UI page sends `Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`; `UAS_FRAME_ANCESTORS` changes the last value. The deck uses its own CSP from 7.1. All responses: `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Cache-Control: no-store`. No Cross-Origin-Opener-Policy on the deck, because the presenter window needs `window.opener`.
6. Model text is data: sanitised by the parser, escaped by the renderer, set with `textContent` in the UI. No model text reaches a file path, a shell, a URL or an attribute unescaped. Download names are built from the title with letters, digits, Hangul, space, `-` and `_` only.
7. State files: `UAS_STATE_DIR`, default `<os.tmpdir()>/ultra-ai-slide-<uid>/`, directory 0700, files 0600, owner checked, no symlinks. If it cannot be written, the server still runs and says that `push` needs `UAS_TOKEN` and `--url`. `push` and `stop` send the token only after `/api/health` returned the `instanceId` from the state file.
8. The topic reaches engines as data between delimiters, with tools disabled (claude) or a read-only sandbox (codex). A file mention in it must attach nothing (8.1, O11).
9. **Accepted limitation: other accounts on the same computer.** `GET /` gives the token to any local caller, and the read routes need no token. Web pages cannot obtain it: the server listens on 127.0.0.1 only, `Host` is checked on every request, `Origin` and `Sec-Fetch-Site` on the API, no CORS headers are sent, and framing is denied by default. What remains is another user account on a shared computer: while the server is running, it can open the page, read decks, start runs with the owner's Claude or Codex account, and use every other API route, including replacing slides and stopping the server. Therefore **do not run the live server on a computer shared with untrusted accounts; use `build` there**, which opens no port. A launch URL with a nonce and a session cookie was considered and not adopted, because the Claude Desktop preview accepts for localhost only an origin without path or query (O6).

---

## 10. Server-Sent Events

`GET /api/events`. On connect: `hello`, then every event of the current run again (or those after `Last-Event-ID`), then live events. If the number in `Last-Event-ID` is higher than the present one of the server, for example after a restart with the restored run, the client gets everything, as on a first connection; a page that sees a `hello.run.seq` below its own number for the same run takes over the number of the server and builds the board again from the events. Ids have the form `<runId>:<seq>`; `hello` has no id. `hello` is sent again when `starting` ends and when the server changes to host mode (8.1); it updates the state of the page and does not reset the board. Comment line `: ping` every 15 s. `data` is one JSON object; all events except `hello` contain `runId` and `t` (ms since the run started). Replayed events keep their original `t`; `hello.run.elapsedMs` lets the client join the timer, `hello.run.seq` tells replayed events from live ones. Superseded `outline.partial` events are not replayed.

| Event | Data (besides `runId`, `t`) |
|---|---|
| `hello` | `{engine, starting:boolean, version, notice:{code,message}\|null, limits:{min:3,max:20,default:10}, run:{id,status,elapsedMs,seq}\|null}`; for a finished run `elapsedMs` is that of `run.done`, whatever comes later; `seq` is the number of its latest event: events up to it are replayed ones |
| `run.start` | `{topic, count, restored:boolean}` |
| `deck.meta` | `{title, theme, footer}` |
| `outline.partial` | `{n, title}`: the title as far as it has been written |
| `outline.line` | `{n, kind, label, title, tone, color}`; title is plain text |
| `outline.done` | `{count}`, the final number of slides |
| `slide.start` | `{n, attempt}`; attempt 1 or 2; for a host correction it continues counting |
| `slide.patch` | `{n, patch: ScenePatch}` |
| `slide.retry` | `{n, reason}`; the client clears the slide |
| `slide.done` | `{n, fallback, scene: Scene}`; replaces everything drawn so far |
| `run.done` | `{elapsedMs, count, fallbacks:number[], urls:{html, pptx, spec}}`; may occur again after a host correction |
| `edit.start` | `{}`; the editing step (8.6) has begun, directly after `run.done` |
| `edit.done` | `{slides:[{n, why, title, scene: Scene}]}`; all replacements at once, ascending `n`; `title` is the new plain outline title; empty if nothing was changed or the step failed or was cancelled |
| `run.error` | `{code, message}`; codes `limit`, `not-logged-in`, `timeout`, `failed`, `start-failed`, `tool-blocked`, `outline-failed`; the message is Korean, names the engine and says what to do |
| `run.cancelled` | `{}`; also when an outline push died (8.4) |

Order: `run.start` < `deck.meta` < first `outline.line`; for each n: `outline.partial`* < `outline.line` < `slide.start` < `slide.patch`* < `slide.done`; `outline.done` may come before or after any `slide.*`; `run.done` is last, except for `edit.start` < `edit.done`, which follow it once, always as a pair.

---

## 11. UI rules (owner i04)

### 11.1 Screens

- Screens: start (logo and name, topic box, count 3-20 with default 10, `만들기`, four example chips), building, finished. A single page driven by the reducer in `state.mjs`. Everything works by keyboard with visible focus.
- Example chips: `팀 회의, 절반만 해도 될까요?`, `중고 거래로 이사 비용 아끼기`, `전세 계약 전에 꼭 볼 서류`, `점심시간 20분 산책 제안`. They are ours and may be reworded within rules 9 and 10 of section 1.
- Status text: `목차 짜는 중` until the first `outline.line`, then `3 / 10장`, then `10장 완성`. Timer `0:10.1`.
- The slides are the hero: `chooseGrid` picks the number of columns that gives the largest 16:9 cards. At 1440x900 with 10 slides a card is at least 320 px wide (the reference's cards take one fifth of the width).
- Buttons when finished, in this order: `HTML로 받기` (primary), `발표하기`, `PPT로 받기`, `PDF로 저장` (opens the deck with `#print`), `새 주제`. Clicking a finished card opens the deck at that slide.
- Failure is visible: a fallback slide is marked, `run.error` and `hello.notice` show what happened and what to do. If the server changes to host mode after a finished deck (8.1), the notice says that the next deck is made through the chat; the finished deck and its buttons stay.
- A topic typed after `새 주제` survives a reload in the same tab (`sessionStorage`, this page only; the exported deck uses no storage, 7.3).
- While `hello.starting` is true, the start screen is shown and the topic can be typed, `만들기` waits, and `engine` is not yet used to choose between the topic form and the host explanation.
- Host mode (`hello.engine === 'host'`): the topic form is replaced by an explanation that the agent in the chat drives the build, for example `채팅창에 주제를 말씀해 주십시오. 에이전트가 만드는 과정이 이 화면에 실시간으로 나타납니다.` The board appears by itself on `run.start`.
- A restored run (`restored: true`) and replayed events are shown at once, without the choreography.
- UI brand: background #0B0C10, own accent mint #5CF2C0 with ink #06140F, own logo. Not the reference product's name, logo, yellow or cursor design.
- The token is read from `<meta name="uas-token" content="__UAS_TOKEN__">`. No inline script or style in `index.html` (CSP). Styles from JavaScript only through `element.style` properties or classes.

### 11.2 Who paces the reveal

**The UI paces, the server never does.** The scheduler in `pacing.mjs` is a pure function of time and of the received events, so it can be tested without a browser.

- Before the first model text: at `run.start` the outline cursor immediately types the user's own topic into card 1 as the working title and moves on over the empty cards. This is truthful: it is the user's text, and no invented title is shown. `outline.partial` then replaces it.
- Reveal queue per slide: elements appear one at a time, the cursor moving to each; headlines are typed. Interval between elements `clamp(60 ms, 900 ms / backlog, 220 ms)`: a burst is spread out over about a second, a slow stream shows each element at once.
- Nothing to place: cursors keep a slow drift near their next slot, and a light in the worker's colour runs around the card's edge until its first element arrives. No placeholder content is invented. There is always a visible change within any 1 s, not counting the timer.
- Completions: checks that would fall together are placed at least 120 ms apart.
- Finish: when `slide.done` arrives, the rest of that slide is shown within 400 ms; after `run.done` everything is on screen within 600 ms. The timer runs from the click on `만들기` (or from `run.start` in host mode) until the last element is visible, so it includes this lag. It is never slowed, paused or rounded down.
- Cursor labels never cover text: `placeLabel` tries positions around the cursor and in the gutters against the boxes of all visible text, and hides the label for that moment if none is free.
- `prefers-reduced-motion: reduce`: elements appear without movement, cursors stay at their card.

### 11.3 After the finish

The finished screen stays calm while the editing step (8.6) runs. Timer, `10장 완성`, buttons and focus do not change.

- `edit.start`: a small text `문장을 다듬고 있습니다` appears beside the number of slides, never over a card, without a spinner or a progress bar.
- `edit.done` with slides: the cards named in it change once, together. Only the drawing inside a card is replaced, so that focus and links stay. A soft highlight of at most 600 ms, by `opacity` only, marks them; no cursor, no element-by-element drawing, no green check.
- The text then becomes `3장을 다듬었습니다`. If the user has already used one of the results (`HTML로 받기`, `PPT로 받기`, `PDF로 저장`, `발표하기` or a click on a card), it is `다듬은 버전으로 다시 받을 수 있습니다` instead. A presentation that is already open is not reloaded or changed.
- `edit.done` without slides: the text disappears without a replacement.
- If `edit.done` arrives before the last element of the build is visible, it waits for that moment.
- The text is in a polite live region of its own, announced at most twice (start and result). `prefers-reduced-motion: reduce`, a hidden tab and replayed events: the cards change at once, without a highlight.
- On the start screen, after `새 주제`, the events change nothing visible. A new `run.start` clears everything that belongs to the step.

---

## 12. CLI

`node scripts/ultra-ai-slide.mjs <command> [options]`. Messages for people are Korean and go to stderr, except the one result line of each command on stdout. `--json` makes the stdout line a JSON object.

| Command | Options | stdout |
|---|---|---|
| `serve` | `--port <p>` `--engine auto\|claude\|codex\|host\|mock` (default auto) `--topic <text>` or `--topic-file <path>` `--count <3-20>` `--theme <id>` `--out <deck.html>` (written on `run.done` as described below) `--overwrite` `--once` (exit after the first run) `--fresh` `--data-dir <dir>` `--strict-engine` `--no-edit` (without the editing step, 8.6) `--run <id>` (only with `--engine host`) `--concurrency <1-10>` `--idle-exit <minutes>` (default 60, 0 = never) | `UltraAISlide http://127.0.0.1:4210/`, followed by `  runId <id>` if there is one; JSON: `{"event":"ready","url","port","engine","reused","runId","notice","topic","out","deckDir"}`, later `{"event":"done","runId","url","out","fallbacks","editing"}`, then, if `editing` is true, `{"event":"edited","runId","url","out","fallbacks","changed"}` |
| `build <spec.ndjson\|->` | `--out <deck.html>` (required) `--pptx <file>` `--overwrite` `--theme <id>` `--topic <text>` `--no-steps` `--transition fade\|push\|none` | path of the HTML; JSON: `{"html","pptx","slides","skipped","issues","fallbacks"}`, and `"unusedOmitted"` if it is above 0 |
| `push [file\|-]` | `--outline` or `--slide <n>`; `--run <id>` (only with `--slide` or `--finish`) `--topic <text>` `--count <n>` `--finish` `--url <u>` `--port <p>` `--wait <s>` | `accepted 5, skipped 0, runId <id>`; JSON: `{"accepted","skipped","issues","runId"}`; the first two are numbers, `issues` is `[{"line","reason"}]`, with `"detail"` for `unused-text`; and `"unusedOmitted"` if it is above 0 |
| `fetch` | `--run <id>` (required) `--out <file.html>` (required) `--pptx <file>` `--overwrite` `--wait <seconds>` (default 120, 0 = check once) `--port <n>` | always JSON, also without `--json`: `{"event":"fetched","runId","out","pptx","slides","fallbacks"}` |
| `stop` | `--run <id>` `--url <u>` `--port <p>` | `stopped` |
| `launch-config` | `--project <dir>` (required) `--engine <name>` `--print` | path, or the snippet |
| `doctor` | `--engine <name>` `--deep` (one tiny real generation, for claude also the check for attached files in 8.1; opt-in because it uses the account) | one line per check |
| `--help`, `--version` | | |

Port: `--port`, then `PORT`, then 4210. An empty `PORT` counts as not set. If it is in use by our own server with the same version and a matching engine setting, reuse it: print `ready` with `"reused":true`, with the run for `--topic` started there, and exit 0; no `done` line follows. If that server has an active run, the command fails as `busy` with exit code 6 and prints no `ready` line. `--out` is not honoured on a reused server: `out` is null, and the finished deck is collected with `fetch --run <runId>`. One exception to the immediate exit: if the port came from `PORT` (a desktop preview supervises the process), stay in the foreground until the reused server is gone, then exit 0. If the port is in use by anything else, take the next free port and say so.

Fields of the `ready` line: `engine` is the one actually in use (`host` after a fallback); `runId` is the run started for the topic, also on a reused server, or the reopened saved deck (with or without `--run`), else null; `notice` is `{code, message}` with the Korean reason, or null; `topic` is the given topic, or null; `out` is the absolute path that will be written, or null; `deckDir` is the folder with the saved decks of all runs (8.5), for information, or null if nothing can be saved. In host mode, however it was reached, `--topic` starts no run.

`serve --run` needs an explicit `--engine host` and cannot be combined with `--topic`, `--topic-file` or `--fresh`; anything else is a usage error (exit code 2). With `--run`, a running server is reused only if its current run is that one; otherwise the next free port is used.

`--topic-file` reads the topic from a UTF-8 file, trims it and treats it exactly like `--topic`, including the length limit. Both options together, an unreadable file or an empty topic are usage errors (exit code 2).

`issues` in the result of `push` tells why lines were skipped, with the reasons of 3.4: at most the first 20, `[]` if there are none. `line` is the 1-based line number in the whole input of that command, and `skipped` stays the full number. An accepted line with text that has no place (3.4) is listed there too, with the reason `unused-text` and the field in `detail`, for example `{"line":4,"reason":"unused-text","detail":"node.desc"}`; each field gives one entry, within the limits of 3.4; the line counts as accepted, not as skipped, and the exit code does not change. `unusedOmitted`, in the results of `push` and `build`, is the number of fields with such text that `issues` does not list: those beyond the limits of 3.4 and, for `push`, also those beyond its own limit of 20. It is there only if it is above 0, together with one Korean line on stderr, and does not change the exit code. `push` adds up all requests of one command. It refuses a reply with malformed counts or lists as a failed request, with exit code 6 and without a retry. (`issues` in the result of `build` are the scene issues of 4.1 as `{n, code, id, detail}`, plus `truncated`, `unused-text`, `duplicate-title`, `unit-mismatch` and `non-numeric-result` of 3.4 with `id` null; for this `truncated` and for `unused-text`, `detail` is the field, for example `chip.text`. `late-art` cannot occur here, because `build` and restoring read complete files; no command reports it.)

`fallbacks`, in `build`, `done` and `fetched`, lists the numbers of the slides that were replaced by a fallback or filled in, `[]` if there are none. The exit code stays 0, so the caller must look at it.

`editing` in the `done` line tells whether the editing step (8.6) follows. If it is true, exactly one `edited` line follows within about 60 s, after the files have been written: `changed` lists the replaced slides, `[]` if nothing changed, and `out` is the path if the file is up to date, or null if it was not written (as for `done`). The deck of `done` is complete and usable; an agent that hands over the file waits for `edited`. `--once` exits after `edited`, or after `done` if `editing` is false. A server that is stopped in between prints no `edited` line. `--no-edit` belongs to the server process: with a reused server its own setting counts, and `serve` says so in Korean.

`fetch` waits until the run is done and its editing step is over (`X-UAS-Editing`), then writes the files; if `--wait` ends during the step, it takes the current version, which is complete, with exit code 0; HTML and PPTX come from the same revision. Without `--port` it asks the running servers of this user which one knows the run, never simply the newest. Exit codes: 6 if no server knows the run, if it is not done within `--wait`, or at once if it ended with an error or was cancelled ("not finished yet" has its own Korean message); 4 if the connection is denied; 2 and 7 as below.

`--out` and `--pptx` never overwrite an existing file that this run did not write, unless `--overwrite` is given. If the file already exists when the command starts, the exit code is 2, nothing is written, and `serve` starts no run. `build` and `fetch` are new processes, so writing to the same path again always needs `--overwrite`. For `serve`, the permission of `--overwrite` belongs only to the first run of that process, and to corrections of that same run. After a correction, `serve` may rewrite the file it wrote itself, if nobody else changed it meanwhile. A later run, also one started by a second `serve` that reuses the server, never replaces a file that another run wrote, even with `--overwrite`: the server keeps the file, says so in Korean, reports `out` as null in `done` and goes on serving, so that the page stays usable. That deck is collected with `fetch`.

If listening is denied (EPERM, EACCES: the default Codex Desktop sandbox is expected to do this), exit at once with code 4 and a Korean message that names both ways on: approve this one server command, or use `build`. `push`, `fetch`, `stop` and every other command that talks to the server exit with code 4 in the same way when the sandbox denies the connection (EPERM, EACCES).

`serve` ends in an orderly way on SIGINT, SIGTERM and SIGHUP: running saves are finished, children ended, the state file removed. A client command or a second `serve` that finds our server with `"starting": true` waits for it, within its `--wait`, or 15 s for `serve`.

`launch-config` creates or merges `<dir>/.claude/launch.json`:
```json
{"version":"0.0.1","configurations":[{"name":"ultra-ai-slide","runtimeExecutable":"/abs/node","runtimeArgs":["/abs/skills/ultra-ai-slide/scripts/ultra-ai-slide.mjs","serve","--fresh"],"port":4210,"autoPort":true}]}
```
The command contains `--fresh`, so a preview always opens on the start screen; a saved deck is reopened with `serve --engine host --run <id>`. `runtimeExecutable` is the absolute path of the `node` entry found in `PATH`, not the versioned file behind it, so that the entry survives an update of Node; if `PATH` has none, the first of `/opt/homebrew/bin/node` and `/usr/local/bin/node` that leads to the running Node is used, else the path of the running Node itself. Other entries, unknown keys and their order are kept; an existing `ultra-ai-slide` entry has only these fields updated. The file may contain comments: if strict `JSON.parse` fails, `configurations` is not an array, or the file is a symlink, nothing is written, the snippet is printed and the exit code is 8. Writes go through a temporary file and rename.

Exit codes: 0 success; 1 unexpected error; 2 usage, or an output file exists and `--overwrite` is missing; 3 engine missing, not logged in or not usable (`--strict-engine`, also when codex can no longer be isolated while the server runs; `doctor`); 4 listening, or connecting to the server, denied by a sandbox or permission; 5 no usable slide in the spec; 6 no running server found, or it refused the request (`busy`, `run-mismatch`, ...), or `fetch` found no finished run; 7 output file cannot be written; 8 manual merge needed; 9 no free port.

Environment: `UAS_ENGINE`, `UAS_ENGINE_ORDER`, `UAS_CLAUDE_BIN`, `UAS_CLAUDE_MODEL` (for all calls, also the editing step; see 8.6), `UAS_CODEX_BIN`, `UAS_CODEX_MODEL`, `UAS_CODEX_MODEL_ORDER`, `UAS_CODEX_EFFORT`, `UAS_CODEX_ARGS`, `UAS_USE_API_KEY` (only the value `1` counts; see 8.1), `UAS_TOKEN`, `UAS_STATE_DIR`, `UAS_DATA_DIR`, `UAS_FRAME_ANCESTORS`, `UAS_MOCK_FAIL`, `UAS_PROMPT_VARIANT` (`a` or `b`, for comparison only; see 8.3), `PORT`. `build` reads none of them.

---

## 13. Import matrix

Every cross-owner import. Nothing else may cross an owner boundary.

| Importing file | Import | Exported by |
|---|---|---|
| `lib/core/measure.mjs` | `FONT_METRICS` | `vendor/pretendard/metrics.mjs` (claude) |
| `lib/core/icons.mjs` | `ICONS` | `vendor/lucide/icons.mjs` (claude) |
| `lib/deck/build-html.mjs` | `renderSceneSvg` | `lib/core/render.mjs` (i01) |
| `lib/deck/build-html.mjs` | `escapeXml` | `lib/core/text.mjs` (i01) |
| `lib/deck/build-html.mjs`, `lib/deck/build-pptx.mjs` | `APP_ID`, `APP_NAME`, `STAGE_W`, `STAGE_H` | `lib/core/constants.mjs` (i01) |
| `lib/deck/build-html.mjs` | file read: `PretendardVariable.woff2` | `vendor/pretendard/` (claude) |
| `lib/deck/verify-html.mjs` (builds the block that `build-html.mjs` puts in) | file read: `LICENSE`, `vendor/pretendard/LICENSE.txt`, `vendor/lucide/LICENSE.txt` | skill folder and `vendor/` (claude) |
| `lib/deck/build-pptx.mjs` | default (dynamic import, only without the `PptxGenJS` option) | `vendor/pptxgenjs/pptxgen.mjs` (claude) |
| `lib/server/orchestrator.mjs` | `createLineSplitter`, `createDeckAssembler`, `peekOutlineTitle`, `reviseSlide` | `lib/core/spec.mjs` (i01) |
| `lib/server/orchestrator.mjs` | `getTheme` | `lib/core/themes.mjs` (i01) |
| `lib/server/orchestrator.mjs` | `layout` | `lib/core/layout.mjs` (i01) |
| `lib/server/orchestrator.mjs` | `diffScene` | `lib/core/scene.mjs` (i01) |
| `lib/server/prompts.mjs` | `THEMES`, `THEME_IDS` | `lib/core/themes.mjs` (i01) |
| `lib/server/prompts.mjs` | `ICON_NAMES` | `lib/core/icons.mjs` (i01) |
| `lib/server/prompts.mjs` | `ART_NAMES` | `lib/core/art.mjs` (i01) |
| `lib/server/*.mjs` | `APP_ID`, `APP_NAME`, `VERSION`, `KIND_INFO`, `KINDS`, `TONES`, `LIMITS`, `WORKER_COLORS`, `MIN_SLIDES`, `MAX_SLIDES`, `DEFAULT_SLIDES` | `lib/core/constants.mjs` (i01) |
| `lib/server/*.mjs` | `sanitizeText`, `plainText` | `lib/core/text.mjs` (i01) |
| `lib/server/cli.mjs`, `lib/server/http.mjs`, `lib/server/store.mjs` | `parseDeckText`, `serializeDeck` | `lib/core/spec.mjs` (i01) |
| `lib/server/cli.mjs`, `lib/server/http.mjs` | `layoutDeck` | `lib/core/layout.mjs` (i01) |
| `lib/server/cli.mjs` | `THEME_IDS` | `lib/core/themes.mjs` (i01) |
| `lib/server/cli.mjs`, `lib/server/http.mjs` | `buildDeckHtml` | `lib/deck/build-html.mjs` (i02) |
| `lib/server/cli.mjs`, `lib/server/http.mjs` | `buildPptx` | `lib/deck/build-pptx.mjs` (i02) |
| `ui/app.mjs` | `renderElement`, `renderSceneSvg` | `lib/core/render.mjs` (i01) |
| `ui/state.mjs`, `ui/app.mjs` | `applyScenePatch` | `lib/core/scene.mjs` (i01) |
| `ui/*.mjs` | `APP_NAME`, `LIMITS`, `OUTLINE_LABEL`, `WORKER_COLORS`, `STAGE_W`, `STAGE_H`, `MIN_SLIDES`, `MAX_SLIDES`, `DEFAULT_SLIDES` | `lib/core/constants.mjs` (i01) |

`THEMES` in `prompts.mjs` is used for `hint` only. The CLI imports server, engine and deck modules lazily, so that `build` loads no server code.

---

## 14. Tests and stubs

- `node:test` and `node:assert/strict` only. Run from `projects/UltraAISlide`: `node --test tests/<area>/*.test.mjs` with real files, or `node --import ./tests/<area>/stubs/register.mjs --test tests/<area>/*.test.mjs` with stubs.
- `register.mjs` installs a module resolution hook (`registerHooks` from `node:module` when it exists, otherwise `register`) that always replaces the listed sibling files by files in the same `stubs/` folder. Production code contains no stub switch.
- Every test must pass in both modes, so tests never assert values that exist only in a stub.
- Tests do not open ports, start real engines, use the network, or write outside a temporary directory.
- **Exception: `tests/quality/`.** It is a development tool that is run by hand, not part of `node --test`, and it measures the finished product in real browsers. It has its own private `package.json` (`playwright`, `pngjs`) and its own requirements (Node 22 or newer and a few command-line tools, see its `README.md`); its installation needs the network. It opens local ports, starts browsers and starts the server. The default engine is `mock`. A real engine, which uses the account of the user, starts only when `--engine claude` or `--engine codex` is given; `round`, which generates many decks, also needs `--start` and otherwise only prints its plan. Results go to `--out` or a temporary folder. Nothing outside this folder may import from it.

## 15. Acceptance checks

| Id | Check | Owner |
|---|---|---|
| A1 | All examples of section 3.3 parse with no skip and give valid scenes in all themes, tones and variants, with no `truncated` issue; two different compositions for each of the 16 pictures; the persons for family and team; father, mother, and both (neither or both named) without a child, whatever `child` says; with one parent daughter, son and neutral (neither or both named); the defaults, the same after saving and reading, and not taken from an `art` line; at least three for `cover`, two for every other kind; the same title gives the same variants live, after saving and after reading, different titles reach every first composition, and slides of the same kind alternate; `compare` never has two accented sides, whatever the lines say, and no accent moves; a `checklist` without `accent` has equal rows, with two requests only the first is marked, and the mark survives saving and reading; S6 and S11 for every kind, item count and variant: one row width and common edges, the headline in one place for all content slides of a deck, the body at the same left edge as a headline at the left margin and centred only under a centred one, side titles of three and four lines, the factor 1.35, descriptions of at least 26, two thirds of the caps without a cut, pictures inside the text margin; chips with one word, two words, 16 characters and with a `desc` of 32: as wide as the content, none stretched, `desc` in the scene, uncut and at least 26, and the same after saving and reading | i01 |
| A2 | Overlong Korean text, missing fields, broken JSON, a `lang` that is no language tag or has more than three subtags (`ko` instead, also with markup in it), 0 to max+3 items: no exception, `validateScene` empty; `truncated` and `duplicate-title` reported; for every item type and every other text field: the text is in the item or `unused-text` names the field, a known field keeps its meaning whatever the order of the fields, and technical fields give no warning; long, empty and unprintable field names, the limits of 10 and 200, and the right `unusedOmitted`; `late-art` in live streaming (also with source `combined`), never from `parseDeckText`; calculations with `약`, `천`, `만`, `억` and with mixed units: wrong results with a related unit refused, `unit-mismatch` only for unrelated units with numbers that do not match, `non-numeric-result` for mixed and none for purely verbal equations, each once in the issues; percent changes and per-unit words in the headline; the four short labels shortened only when they do not fit; sentence-ending periods removed as in 3.4 before the caps apply, two sentences in one field separated by a line break or, in single-line fields, a space, one sentence per line in notes with blank lines kept, all listed and all doubtful dots kept, also a dot alone in brackets or quotes; middle dots replaced as in 3.4, but kept in numbers and units; a second pass changes nothing, older saved files are cleaned when read | i01 |
| A3 | Placement stability S4 for each kind, line by line; same arrangement before and after completion, also with fewer items than announced; no element removed or replaced from `head` to completion, with the picture early, late or missing in live streaming; a complete file keeps its picture wherever its `art` line stands, also after saving and reopening twice; `diffScene`/`applyScenePatch` round trip; steps as in S5: the first item is at step 0 for every item kind, highest step = items - 1 (`compare`: 1), none with one item | i01 |
| A4 | Theme contrast limits; no `style`, `id` or unescaped text in renderer output | i01 |
| A5 | `verifyDeckHtml` is ok for a built deck and fails for each forbidden construct; the built deck contains the three licence texts in full, they are not visible on screen, in the presenter view or in print, and a missing or changed block, also one with an added address, fails | i02 |
| A6 | Player logic: every row of table 7.2, hash round trip, presenter message validation (also a `state` without `full`) and all failure cases of 7.3, rejected messages show nothing, F5 and P in both windows, black screen ends with fullscreen, the return click (absorbed once without a focus event, ended by a key or fullscreen, not started by a blocked popup), `[` and `]`, automatic timer start, reload with a gap below and above 5 minutes, one save on `beforeunload` and none in the second after it, the latest position saved if the reload is cancelled | i02 |
| A7 | PPTX: every element type is mapped, one paragraph per line in text boxes and notes with blank lines kept, no picture used; the `desc` of a chip is in the PPTX and in the slide of the presenter view | i02 |
| A8 | Mock run: event order of section 10, workers start before `outline.done`, retry then fallback; 20 slides with all kinds and no `sub` need no retry, no fallback and give no scene issue; no retry for a soft problem; `limit` and expired login end the run at once, `limit` with the restore command only when a finished slide can be saved, with a safely quoted `--data-dir` when the folder is not the default; `voice`, `shared` and the note for the slide reach the worker and its retry, are filtered as in 8.2, stay separate between runs and are not saved; MCP servers off in every thread, names looked up twice; after two failed lookups or refused settings no text is sent, `start()` fails and the server is in host mode with the message (exit code 3 with `--strict-engine`), and the same later during a run ends without text, changes the server to host mode for the next run and sends the page a `hello` with the reason, or ends it with code 3 with `--strict-engine`; no `thread/start` before the names are verified, checked with a delayed answer, a restart before and after it, two restarts in a row and a stop in between; no prepared thread of an older process; names that change between two runs lead to new settings and new threads; a failed write and a dead process restart without a refusal, one internal error at `thread/start` gets a new process, a second one is a refusal; warning for each rejected option, `plugins` and `apps` included; `CLAUDE_CODE_DISABLE_ATTACHMENTS` is `1` in the environment of every claude start (outline, slide, retry, editing step, prepared process, login check, `doctor`), also when the user has set another value or an empty one; `doctor --deep` with a fake claude: without the word in the answer the check passes, with it the check fails, claude is not usable and the exit code is 3, and in both cases the marker file is gone and the word is not in the output; with only folders that contain a space it says "not verified" and does not pass; every forbidden item ends the attempt as `tool-blocked`, without a retry of the slide or the outline, and nothing is delivered after it: one case for each place in 8.1; recorded real event lines of a normal answer, for claude with its safety report, pass without a block (recordings without account data, session ids or paths); text reaches `onText`, the events and the slide workers while the call is still running, for both engines (a fake process that pauses in the middle); no sentence-ending period in the examples of the prompts and in the mock content; no picture name twice while a name is left that is not clearly unfitting, with a worker that always sends the same, an unknown or no name, and after a retry; the first name fits the slide, also when its title and the topic point to different pictures, and a clearly unfitting one is never first; a greeting repeats a fitting name instead, `emblem` first only for thanks, congratulation and award; a speech of thanks without `dialog` and `checklist`, also when the outline repeats a kind; unchanged: audit decks, also with a word of thanks in them, and decks without a clear sign; a mostly-fallback deck with one cause is an error; `starting` true, then a second `hello` with false; claude processes and codex threads prepared, refilled, restarted, none left after `stop` (fake children); child environment has only the allowed variables, and an API key only with `UAS_USE_API_KEY=1` and only for its own engine | i03 |
| A9 | Security rules 1-4 (`Sec-Fetch-Site`: absent, `same-origin` and `none` pass on `/api/*`, `same-site`, `cross-site` and unknown values give 403) and path traversal, tested against the handler without listening | i03 |
| A10 | Ten concurrent writers in host mode, one slide each; busy and no-outline cases; silent or cancelled correction restores the last complete slide and `done`; a dead outline push frees the server after 60 s; `push --run` and `stop --run` with the right run, another run and no run (`run-mismatch`: exit code 6, nothing changed or stopped); `issues` with correct line numbers and at most 20 entries, also `unused-text` with its field, counted as accepted and with exit code 0; `unusedOmitted` added up over several requests, including `unused-text` beyond the limit of 20, missing at 0, one line on stderr; malformed replies refused without a retry; combined push with an active and a finished run; correction after `run.done` rewrites the saved files and `--out`, its plain headline is the new `outlineTitle` and `brief` is empty in the deck, the saved files and after reopening, while a silent or cancelled correction restores both; `fetch` gets exactly the run it asks for while other runs and servers exist, waits, times out, reports an unknown run | i03 |
| A11 | `build` works with HOME, PATH and the state directory unusable; it reports `unused-text` with the field in `detail`, and `unusedOmitted` with one line on stderr only above 0; every exit code; EPERM on listen and on connect gives 4; fallback to host mode with `--topic` starts no run; `ready` line of a reused server; `runId` and `fallbacks` in every result line of section 12; existing output files kept without `--overwrite`, and by every later run also with it; `--topic-file` | i03 |
| A12 | `launch-config`: new file, merge, comments, symlink, repeated call unchanged, `node` path from `PATH` and the two fallback paths; empty `PORT`; SIGHUP | i03 |
| A13 | Saved decks: written after each slide, restored after a restart without writing anything, engine deck corrected in host mode, `--run` opens exactly the named deck (also one older than 12 hours, and while a newer one exists), unknown id gives 2 and starts nothing, the `runId` and folder stay the same after reopening twice, a `Last-Event-ID` above the present number gets all events, incomplete deck, refused directories, `stop`, idle exit | i03 |
| A14 | Reducer and pacing: normal run, replay after reconnect, retry, host mode, restored run, also after a restart of the server with lower event numbers than the page has seen; a `hello` that changes the engine to `host`, on the start screen, during a run and after it, there with the notice about the chat; a typed topic after a reload | i04 |
| A15 | `index.html` has no inline script or style and no external URL | i04 |
| A16 | Full chain with real modules and engines in both desktop apps | claude |
| A17 | Skill folder limits of section 2, no reference to `tests/`, the picture names in `references/spec-format.md` equal `ART_NAMES`, `LICENSE.txt` present for every vendored part, `LICENSE` identical to the one in the repository root, `license: MIT` in the frontmatter, `SKILL.md` valid | claude |
| A18 | `reviseSlide`: a valid replacement for each kind; one failing input for every `reason`; picture, tone and `variant` kept, `outlineTitle` new and `brief` empty; an old repetition is no obstacle, a new one is; a middle dot in a replacement is converted and does not drop it; input deck unchanged; result valid in `validateScene` and stable after saving and reading | i01 |
| A19 | Editing step with fake engines: event order `run.done` < `edit.start` < `edit.done`, all replacements in one event; at most 4; invalid `why`, second `fix`, missing `end`, fifth block; pictures as before, also when a block has an `art` line; two dependent replacements; the prompt names the three conditional titles and the invented feeling, promise or past; downloads and a second download during the step answer 200 with the old deck, afterwards with the new one; files and `--out` written once, or not at all; timeout at 60 s, an error or `limit` in the middle, and a normal end inside a block, each with one block complete: kept if all reasons are `unclear`, `filler` or `tone`, deck and files as before if a complete, begun, dropped or unreadable block has one of the other four; `tool-blocked` with one block complete: deck and files as before; never a message; cancelled by a new run, `cancel`, `stop` and a signal, with no child left; not in host mode, not for a restored run, not with `--no-edit`; claude without `UAS_CLAUDE_MODEL` edits with `opus`, after a refusal once with the writer's model and without `figure` blocks, both within 60 s, and no second call after `not-logged-in`, `tool-blocked`, a timeout or an error after the first text; with `UAS_CLAUDE_MODEL` one call with that model, `figure` blocks used only if it is `opus`, as alias or full id; codex always one call with its own model; `done` with `editing`, exactly one `edited`, `--once`; `fetch` waits for the step and takes the current version when `--wait` ends; `hello.run.elapsedMs` unchanged by the step, `hello.run.seq` the latest event | i03 |
| A20 | Reducer and view for 11.3: texts for the three outcomes, use of a result before `edit.done`, timer and focus unchanged, one change per card, reload during and after the step without a highlight, `edit.done` before the last element is visible, `새 주제` and a new run during the step, reduced motion | i04 |

Hard gates of `QUALITY.md`. The owner proves the middle column with `node:test`; the Claude agent then measures the gate itself in real browsers with `tests/quality/`.

| Gate | Owner and files | Proved by the owner without a browser |
|---|---|---|
| G1 offline | i02 `build-html`, `verify-html` | A5 |
| G2 no overflow or overlap | i01 `layout`, `layouts/*` | S1, S2, S8 for all kinds, item counts, variants and text lengths, at every step |
| G3 no console errors | i02 `player.client.js`, i04 `ui/*` | no unhandled rejection path; missing APIs (fullscreen, popup) are caught |
| G4 contrast and size | i01 `themes`, `layouts/*`; i02 and i04 for their own interface text | contrast from palette values; minimum sizes S6 |
| G5 keyboard and clicker | i02 `player.client.js`; i04 start screen | full walk forward and back reaches each step once (S5: no state with a headline alone on slides with items); 20 fast presses lose none; no wrap |
| G6 presenter in sync | i02 `player.client.js` | 50 mixed moves over a simulated message channel, close and reopen, reload of the main window (same nonce adopted once, by `hello` or `cmd`, another nonce refused), null opener |
| G7 same in Chromium and WebKit | i01 `measure`, `render`; vendor font | measured widths only, `kern`, `liga`, `clig` and `calt` off, `uncoveredChars` empty for all interface text |
| G8 Korean line breaks and sentence ends | i01 `measure`, `text`, `spec` | S7 on a list of difficult strings; the period rule of 3.4 on a list of sentences and of dots that must stay; notes and card titles use `word-break: keep-all` (i02, i04) |
| G9 time budget | i03 `orchestrator`, `engines/*`, `prompts`; i04 `pacing` | server adds no wait; UI lag at most 600 ms in the scheduler test |
| G10 print | i02 `player.css` | print rules present; all steps visible in the print state |

## 16. Open points

- O1. Codex Desktop: login reuse and an engine started from an approved server command are unverified in a real chat. `doctor --deep` tests it; if it fails there, host mode is the default for that app.
- O2. Closed: no second parallel attempt for a slow last slide. In the G9 series (O8) the worst runs were only about 1 s above the median, so it would gain little.
- O3. PPTX uses `Malgun Gothic`, because Pretendard cannot be embedded there. Check the look on Windows and in Keynote.
- O4. Presenter sync from `file://` in Chrome, Edge and Safari needs a test in real browsers. The standalone mode is the fallback.
- O5. The exported file has not been opened on a real Windows machine.
- O6. Any local account can get the API token from `GET /` (accepted limitation, rule 9 in section 9.1). Reconsider a launch URL with a nonce and a session cookie if the desktop apps accept a full URL.
- O7. Decided: API key variables are not passed to an engine unless the user sets `UAS_USE_API_KEY=1` (8.1). Reason: with `ANTHROPIC_API_KEY` set, `claude -p` always uses that key instead of the subscription (vendor documentation). Still open: which key variables codex documents, and whether it prefers them to the login.
- O8. Gate G9, series of 2026-12-28: topic T1, 10 slides, 5 runs per engine, all counted, `serve --no-edit`, clock started 5 s after `ready` for both engines, code of the working tree at 18:54 (before ba3730a). The times end when the event reaches the client; drawing in the browser is not included, although the gate counts it (up to 0.6 s after `run.done`, 11.2). Limits from `QUALITY.md` in brackets.
  - Codex (product default): `run.done` median 8.2 s (10), worst 9.1 s (15); first text median 1.95 s (2.5), worst 2.1 s. **Met.** Runs, as first text / last outline line / `run.done` in seconds, with the load of the computer at the start: 1.77 / 5.09 / 7.80 (6.2); 1.83 / 5.24 / 8.23 (7.5); 1.95 / 5.18 / 7.99 (7.2); 1.96 / 5.25 / 8.17 (6.8); 2.09 / 5.73 / 9.06 (7.5).
  - Claude (`sonnet`, effort low): `run.done` median 11.1 s (12), worst 12.0 s (18); first text median 2.9 s (2.5), worst 4.5 s. **Missed** because of the first text; a likely reason is in O13. The limit is not relaxed. Runs: 1.16 / 3.49 / 10.30 (5.3); 4.46 / 6.79 / 11.38 (6.2); 3.47 / 5.68 / 10.70 (7.2); 2.91 / 5.03 / 11.12 (6.8); 2.61 / 4.88 / 12.03 (7.8).
  - Prompts and pictures have changed since then, and the series has not been repeated on the release state. 3 and 20 slides have not been measured with real engines in a series. Still open: that repetition, these two sizes, and the first text of Claude.
- O9. Closed: MIT licence, chosen by the owner (section 2). The delivered HTML carries the licence notices (7.1), and `verifyDeckHtml` refuses a changed block; the security review tried 10 changed variants, and all were refused.
- O10. Editing step, measured so far: 8 prototype decks with the writer's model, 9 to 24 s after sending to a process that was already running; then 8 real decks with the product, all finished, 32 of 32 blocks accepted, no wrong figure, `opus` 20 to 40 s, one of them 81 ms before the limit of 40 s that applied then. For this reason the limit is now 60 s. All 8 decks used the full 4 blocks, so it has to be checked whether slides without a defect stay untouched. Still open: 5 fresh runs for each test topic of `QUALITY.md`, whether any deck gets worse, and how often 60 s are not enough. The step costs one more engine call per deck, for claude by default with the larger model.
- O11. File mentions, closed for Claude 2.1.358 (real CLI, code of ba3730a): without the variable, a file named by `@/absolute/path` in the topic or in a title was attached in 5 of 5 calls, and its content reached a slide and an edited headline; with `CLAUDE_CODE_DISABLE_ATTACHMENTS=1` in 0 of 5. Codex attached nothing (1 call). Still untested: `@~/`, relative paths, folders, a mention directly after a quotation mark, and other CLI versions. `doctor --deep` (8.1) covers other versions, but only for an absolute path.
- O12. Partly closed: the names of the MCP servers are looked up again before each refill and before a thread made on demand (8.1), so a server added between two runs is found if codex reports it. Still unknown with the real CLIs: whether codex reads its configuration again at each `thread/start` or only when the process starts, which decides whether a server added between the lookup and `thread/start` could be active; and how claude treats a file mention whose path contains spaces.
- O13. Measured with the real CLIs. Claude: the time to the first text depends on whether the model thinks before the outline. With the same prompt it did so in 4 of 6 calls, for 2.9 to 4.8 s; without thinking the first text came after 1.2 s. Codex: after a restart of the app-server in the middle of a run, 10 slides were finished after 12.2 s, and all 52 of 52 threads had all servers off.
