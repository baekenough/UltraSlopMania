# Slide spec format

How to write deck content for `push` and `build`. Read this completely before you write the first line.

Contents: 1 Basics, 2 Deck and outline lines, 3 Lines of a slide, 4 Kinds, 5 Lengths, 6 Themes, tones, pictures and icons, 7 Writing rules, 8 Complete example, 9 Skipped lines, 10 Final check

## 1. Basics

- NDJSON: one complete JSON object per line, UTF-8. No line breaks inside an object, no comments, no surrounding array, no Markdown fence.
- `t` names the line type.
- You give content only. Position, size, line breaks and animation are decided by the tool.
- No emoji. They are removed.
- The embedded font covers Hangul, Latin letters, digits and common punctuation. It has no Hanja, no obsolete Hangul letters and no `✔ ✕ ∙ ⋅ ⇄ ∼`. Such characters are reported as `uncovered`.

| You use | Lines to send | Slide number |
|---|---|---|
| `push --outline --port <port>` | `deck`, `slide`, `end` | `n` in each `slide` line |
| `push --slide 3 --run <runId> --port <port>` | `head`, `art`, items, `notes`, `end` | given by the option |
| `build`, or `push` without either option | everything in one stream: `deck`, then for each slide its `slide` line followed by its content lines | `n` in the line itself, else that of the latest `slide` line |

`push` without either option starts a new deck, as `push --outline` does. Both fail while a run is active. To correct one slide, use `push --slide <n> --run <runId> --port <port>`.

## 2. Deck and outline lines

The beginning of an outline for 10 slides. A real outline has all 10 `slide` lines before `end`:

```json
{"t":"deck","title":"업무 인수인계 하루 만에 끝내기","theme":"harbor","footer":"업무 인수인계","count":10}
{"t":"slide","n":1,"kind":"cover","title":"인수인계, 하루면 끝납니다","tone":"dark"}
{"t":"slide","n":2,"kind":"statement","title":"파일보다 맥락을 먼저 넘깁니다"}
{"t":"slide","n":3,"kind":"equation","title":"질문 12개, 모아서 물으면 24분입니다","brief":"12개 × 2분 = 24분, 2분은 가정"}
```

- `deck` comes first. `theme`, `footer`, `count` and `lang` are optional. `lang` is the language tag of the deck, such as `ko` or `en-US`; anything else becomes `ko`. Title, footer and theme are fixed with the first `slide` line.
- `count` must be the number of `slide` lines. Missing slides are filled in with plain ones.
- `slide` needs `n` and a `title` of at most 30 characters. Give `kind` as well. `tone` is optional. `brief` passes the figures and assumptions of this slide on to its writer, only when it needs them. It is never shown.
- Slide 1 is `cover`. The last slide is normally `closing`.
- Never use the same kind twice in a row. A deck of 10 uses at least 8 kinds. Exception: a speech of thanks has no `dialog` and no `checklist`, and may use fewer kinds.

## 3. Lines of a slide

Order: `head`, `art` where allowed, then the items of the kind, `notes`, `end`.

```json
{"t":"head","title":"인수인계, *하루면* 끝납니다","sub":"넘길 것은 세 가지뿐입니다"}
{"t":"art","name":"desk","icon":"clipboard-list","extras":["key","users"]}
{"t":"notes","text":"인수인계라고 하면 막막하시지요\n오늘은 하루 안에 끝내는 순서를 함께 보겠습니다"}
{"t":"end"}
```

- `head.title`: put `*...*` around the one phrase that carries the point. `\n` suggests a line break. Asterisks work only here.
- `head.sub`: brings only a fact or a condition that was not said before, in the title or on an earlier slide. Leave it out if there is nothing new.
- `head.items`: how many items follow. Always give it for kinds with items, so that the sizes are right from the first card. For `compare` it is the number of points per side.
- `art`: only on `cover`, `statement` and `closing`, directly after `head`. With `push`, a later `art` line is ignored without a message.
- `notes`: on every slide, one or two sentences that the speaker says to the audience. They add an exception, a reason or a next step and do not read the slide aloud. No stage directions and no remarks to the speaker: "막힌 곳은 그 자리에서 적어 두시기를 부탁드립니다", not "막힌 곳을 적어 두라고 당부합니다". One sentence per line, separated by `\n`, without periods.
- `end` completes the slide.

## 4. Kinds

| kind | Use it for | Item line | Items: min, default, max |
|---|---|---|---|
| `cover` | Opening claim | none | |
| `statement` | One thought that needs room | none | |
| `dialog` | A typical exchange, a misunderstanding | `say` | 2, 4, 5 |
| `flow` | How one thing leads to the next | `node` | 2, 4, 5 |
| `equation` | A calculation | `term` | 2, 3, 4 |
| `compare` | Two options or before and after | `side` twice, and `point` | 1, 3, 4 points per side |
| `steps` | What to do, in order | `step` | 2, 4, 5 |
| `timeline` | Things tied to a time | `moment` | 2, 4, 5 |
| `checklist` | What must not be forgotten | `check` | 2, 4, 5 |
| `closing` | The first concrete action | `chip` | 0, 3, 3 |

Items above the maximum are skipped. `chip.desc` is optional: one short sentence that adds something to the chip. One example line per item type:

```json
{"t":"say","who":"후임","side":"left","text":"이 파일이 최종본인가요?"}
{"t":"node","icon":"hourglass","label":"답 기다리기","accent":true}
{"t":"term","op":"×","value":"2","unit":"분","label":"질문 하나"}
{"t":"side","side":"left","title":"파일만 전달","icon":"folder","mark":"x"}
{"t":"point","side":"left","text":"어떤 것이 최신인지 모릅니다"}
{"t":"step","icon":"pencil","title":"목록 적기","desc":"지금 맡은 일을 모두 적습니다"}
{"t":"moment","label":"오전","desc":"업무 목록과 연락처 정리","icon":"list-todo"}
{"t":"check","icon":"key","title":"계정과 권한","desc":"후임 이름으로 열리는지"}
{"t":"chip","icon":"list","text":"맡은 일 적기","desc":"작은 일도 빼지 않고 적습니다"}
```

- `accent: true` is possible on `node`, `term`, `side`, `moment` and `check`. Use it once per slide, on the item that matters. In `compare` only one side can have it, in `checklist` only one row; if more ask for it, the first one keeps it. Without it, all rows of a `checklist` look the same.
- `say.side` is `left` or `right`. One speaker keeps one side.
- `side.mark` is `check`, `x` or `dot`. Send a `side` line before its points.
- `term.op` is the sign in front of this term: `+ − × ÷ = ≈ →`. The first term has none.
- Calculations are checked, and units of one family are converted: `2년 × 12 = 24개월` is right. A wrong result makes the slide unusable. Only if no term has a unit related to the result does the slide stay, and `build` reports `unit-mismatch`. An equation in words only is allowed: `받는 도움 − 드는 수고 = 남는 이득`. If numbers and words are mixed, the slide stays and `build` reports `non-numeric-result`. Use `≈` for a rounded result. Every number in the headline must also be the `value` of a term.

## 5. Lengths

Aim for the target. All numbers are characters including spaces. Text above the maximum is cut. Fields without a maximum are first set smaller or in two lines, and shortened only if they still do not fit.

| Field | Target | Maximum |
|---|---|---|
| `deck.title` | 40 | 60 |
| `deck.footer` | 16 | 24 |
| `title` | 40 | 60 |
| `sub` | 60 | 90 |
| `say.text` | 40 | 60 |
| `who` | 6 | 10 |
| `node.label`, `step.title`, `side.title` | 10 | none |
| `term.label`, `moment.label`, `check.title` | 10 | 16 |
| `desc`, also of a `chip` | 32 | 48 |
| `point.text` | 21 | 32 |
| `value` | 6 | 10 |
| `unit` | 5 | 8 |
| `chip.text` | 16 | none |
| `brief` | 53 | 80 |
| `notes.text` | 530 | 800 |

A line may have at most 8,192 bytes.

## 6. Themes, tones, pictures and icons

**Theme**: choose by topic. One for the whole deck.

| id | Main colours |
|---|---|
| `harbor` | deep teal navy with orange (default) |
| `forest` | deep green |
| `cobalt` | navy with bright blue |
| `clay` | brown with terracotta |
| `plum` | dark plum with magenta |
| `honey` | dark olive with gold |
| `graphite` | grey with one signal colour |

**Tone** is the background of a slide: `dark`, `accent`, `light` or `tint`. Every kind has a suitable default, which is varied automatically when the previous slide has the same tone. A tone you set is kept, except for the third equal one in a row. Set it only for a reason.

**Picture** (`art.name`): `emblem`, `people`, `desk`, `document`, `phone`, `storefront`, `board`, `path`, `balance`, `clock`, `stack`, `calendar`, `chart`, `target`, `coins`, `handshake`. Choose the name that fits the title of the slide: `target` only for a stated goal, `handshake` only for an agreement between two sides. `icon` is the subject inside the picture, `extras` are up to 2 small related icons. Together they should fit only this topic. Use each name only once in a deck as long as there are unused ones.

**Icons**: Lucide names. An unknown name becomes a plain circle. A safe selection:

- Signs: `circle` `check` `x` `plus` `minus` `equal` `arrow-right` `circle-check` `circle-x` `circle-alert` `triangle-alert` `info` `star` `heart` `flag`
- People and talk: `user` `users` `user-plus` `smile` `frown` `thumbs-up` `thumbs-down` `message-circle` `messages-square` `phone` `mail` `send` `bell` `megaphone` `mic` `video`
- Time: `calendar` `calendar-check` `clock` `timer` `hourglass` `history` `refresh-cw`
- Work: `list` `list-todo` `list-checks` `clipboard-list` `clipboard-check` `file-text` `folder` `book-open` `pencil` `search` `eye` `key` `lock` `shield-check` `settings` `wrench` `hammer` `link` `download` `upload` `trash-2`
- Technology: `laptop` `monitor` `smartphone` `wifi` `cloud` `database` `code` `cpu`
- Money and trade: `chart-line` `chart-pie` `trending-up` `trending-down` `coins` `credit-card` `wallet` `shopping-cart` `package` `scale` `percent`
- Places and travel: `house` `building` `store` `factory` `school` `map` `map-pin` `compass` `globe` `car` `bus` `truck` `bike` `plane`
- Life: `coffee` `utensils` `apple` `leaf` `sprout` `sun` `moon` `droplet` `mountain` `stethoscope` `pill` `dumbbell` `bed` `camera` `image` `music` `palette` `flask-conical` `recycle`

Avoid pictures that stand for any idea at all: rocket, light bulb, gear, and `target` or `handshake` outside the two cases above. Avoid robots and circuits for topics about AI.

## 7. Writing rules

**Truth**
- Never invent figures, names, quotations, customers, sources or memories, and above all no quotations of real people. The speakers of a `dialog` are roles such as "담당자", not named persons, and its `sub` names the example situation; no other kind does that. Use only what the user supplied or the topic says.
- In a personal speech, state no family fact, memory or feeling of others that the topic does not give. Say it as a wish, an offer or a question instead. `sub` is never a stage direction there.
- An assumed figure is allowed only if the slide itself says that it is an assumption, for example in `sub`: "질문 하나에 2분이 걸린다고 가정했습니다". Name an assumption or a condition once, at its first use, not on every slide.
- Missing data is neither invented nor asked for, and there is no placeholder such as "○○%" or "(입력 필요)". The slide shows what to compare or to check instead: "지난달과 이번 달의 정산 시간을 비교합니다". It does not put the question to the audience. The agent names the gap in the chat, not in the deck.
- Numbers in headline, sub, items and notes of a slide are equal, and figures keep the same basis in the whole deck: month number or months elapsed, compared with the target or with last year, revenue or profit. Company, business and contact are the same on all slides. Use `equation` only if the topic has numbers or a clearly marked assumption helps.

**Argument**
- A headline is a claim, not a subject, and states the fact itself: "월말마다 영수증부터 찾습니다", not "영수증 현황". Use a conditional headline ("~하면 ...") only where the condition decides, at most three times in a deck. "~하면 ~할 수 있습니다" on most slides is the most frequent defect.
- `head.title` expresses the claim of the slide's outline title. It may be shorter, but it says the same.
- No two slides have the same headline.
- One idea per slide, with one thing that the audience can check, try or remember. The most concrete example is on screen, not only in the notes. Read in order, the headlines alone must tell the story.
- Choose the kind by content: a conversation is `dialog`, a calculation is `equation`, a day is `timeline`. Do not stretch content into steps or groups of three when one sentence says the same.
- The closing slide names a concrete first action. "감사합니다" or "Q&A" alone is not enough.

**Punctuation**
- No period at the end of a sentence, on slides and in notes. `?` and `!` stay. Periods inside decimals, dates, versions and abbreviations stay: "3.5%", "2026. 5. 1.", "v2.1".
- On screen, one sentence per field. In notes, one sentence per line, separated by `\n` in the JSON string.

**Language**
- One speech level in the whole deck, outline titles included. Korean decks use 합니다체. Only the bubbles in `dialog` may sound like speech.
- Concrete words that fit this topic and audience. Vary the sentence patterns of the headlines.
- As little ornament as possible. Delete evaluative words that carry no fact, and do not replace them by milder ones: "혁신적인", "획기적인", "다양한", "효과적으로", "성공적으로".
- No slogans and no grand closing: "새로운 패러다임", "무한한 가능성", "함께 만들어 가는 미래", "~의 모든 것", "성공적인 여정", "지금 바로 시작하세요" with nothing concrete to start.
- No vague evidence such as "많은 전문가들이" or "연구에 따르면" without a source.
- A chip is a complete phrase of at most 16 characters, such as "후임과 시간 잡기". Shorten the wording, never cut it off.
- Korean labels where Korean is normal: "1단계", not "Step 1".
- The audience is adults, at work or in everyday life.

**Natural Korean**

Read every Korean text once more with these points. They are a selection from [humanizer-ko](https://github.com/choconyam/humanizer-ko) (MIT, items K1 to K10), in our own words. You do not need the link to work.

1. Facts come first. Numbers, units, conditions, negations and uncertainty stay exact: "예정입니다" does not become "했습니다", and "줄 수 있습니다" does not become "줄입니다".
2. Keep one level of politeness, and honour people, not things: "자료가 준비됐습니다", not "준비되셨습니다".
3. Remove empty frames: "이는 ~를 의미합니다", "~라고 할 수 있습니다", "~라는 점에서 의미가 있습니다".
4. Break up chains of "~에 대한", "~를 통해", "~와 관련하여" and repeated "의".
5. Use verbs instead of stacked nouns: "검토합니다", not "검토를 진행합니다"; "줄일 수 있습니다", not "절감이 가능합니다".
6. No things that act like persons: "이 방법으로 빨리 처리합니다", not "이 방법은 빠른 처리를 가능하게 합니다".
7. No double passive such as "보여지다" or "되어지다", and no needless "그의", "당신" or "들".
8. Drop "또한", "그리고" and "따라서" where the connection is clear. Keep words that carry a cause, a condition or a contrast.
9. "단순한 A가 아니라 B" only for a real contrast, never to make B look bigger.
10. No filler of presentations and chatbots: "결론적으로", "이처럼", "도움이 되셨기를 바랍니다", "오늘은 ~에 대해 말씀드리겠습니다".
11. Use the terms of the field, one spelling for each. Do not pile up business loanwords such as "니즈", "시너지", "솔루션".
12. Notes are spoken: short sentences that can be said in one breath. Leave text alone that already sounds natural.

## 8. Complete example

A six-slide deck for `build`. For host mode, the `deck` and `slide` lines plus one `end` are the outline, and the lines below each `slide` line are what you send with `push --slide <n> --run <runId> --port <port>`.

```json
{"t":"deck","title":"영수증은 받은 날 남깁니다","theme":"forest","footer":"경비 정산","count":6}
{"t":"slide","n":1,"kind":"cover","title":"영수증은 받은 날 사진으로 남깁니다"}
{"t":"head","title":"영수증은 *받은 날*\n사진으로 남깁니다","sub":"월말에 몰아서 찾는 일을 없애자는 제안입니다"}
{"t":"art","name":"phone","icon":"camera","extras":["credit-card","folder"]}
{"t":"notes","text":"정산할 때 영수증이 보이지 않아 다시 찾아보신 적이 있으실 겁니다\n받은 날 찍어 두면 월말에 찾을 일이 줄어듭니다"}
{"t":"end"}
{"t":"slide","n":2,"kind":"dialog","title":"월말마다 영수증부터 찾습니다"}
{"t":"head","title":"월말마다 *영수증*부터 찾습니다","sub":"경비를 정산할 때 오가는 대화의 예입니다","items":3}
{"t":"say","who":"담당자","side":"left","text":"지난주 택시비 영수증이 빠졌습니다"}
{"t":"say","who":"직원","side":"right","text":"지갑에 없는데 어디에 뒀을까요?"}
{"t":"say","who":"담당자","side":"left","text":"그럼 카드 내역부터 찾아보겠습니다"}
{"t":"notes","text":"누구의 잘못도 아닙니다\n받았을 때 바로 남겨 두지 않으면 누구나 이렇게 됩니다"}
{"t":"end"}
{"t":"slide","n":3,"kind":"equation","title":"영수증 20장, 찾는 데 60분입니다","brief":"20장 × 3분 = 60분, 20장과 3분은 가정"}
{"t":"head","title":"영수증 20장, 다시 찾는 데 *60분*입니다","sub":"한 달에 영수증 20장, 한 장을 찾는 데 3분이 걸린다고 가정했습니다","items":3}
{"t":"term","value":"20","unit":"장","label":"한 달 영수증"}
{"t":"term","op":"×","value":"3","unit":"분","label":"한 장 찾기"}
{"t":"term","op":"=","value":"60","unit":"분","label":"매달 드는 시간","accent":true}
{"t":"notes","text":"영수증이 늘면 드는 시간도 같은 비율로 늘어납니다"}
{"t":"end"}
{"t":"slide","n":4,"kind":"compare","title":"같은 일도 그날 하면 덜 헤맵니다"}
{"t":"head","title":"같은 일도 *그날* 하면 덜 헤맵니다","sub":"찍는 방법은 같고 찍는 날만 다릅니다","items":2}
{"t":"side","side":"left","title":"월말에 몰아서","icon":"calendar","mark":"x"}
{"t":"point","side":"left","text":"쓴 이유가 가물가물합니다"}
{"t":"point","side":"left","text":"빠진 영수증을 다시 찾습니다"}
{"t":"side","side":"right","title":"받은 날 바로","icon":"camera","mark":"check","accent":true}
{"t":"point","side":"right","text":"쓴 이유를 바로 적습니다"}
{"t":"point","side":"right","text":"빠진 것이 그날 보입니다"}
{"t":"notes","text":"월말에는 여러 장의 용도를 한꺼번에 떠올려야 합니다\n그날은 한 장만 떠올리면 됩니다"}
{"t":"end"}
{"t":"slide","n":5,"kind":"steps","title":"찍고, 적고, 한곳에 올립니다"}
{"t":"head","title":"찍고, 적고, *한곳에* 올립니다","sub":"세 가지 모두 영수증을 받은 자리에서 합니다","items":3}
{"t":"step","icon":"camera","title":"사진 찍기","desc":"금액과 날짜가 보이게 찍습니다"}
{"t":"step","icon":"pencil","title":"용도 적기","desc":"거래처 방문 택시비처럼 적습니다"}
{"t":"step","icon":"upload","title":"폴더에 올리기","desc":"이번 달 폴더 하나만 씁니다"}
{"t":"notes","text":"용도가 비어 있으면 월말에 다시 물어보게 됩니다\n그래서 짧게라도 바로 적으셔야 합니다"}
{"t":"end"}
{"t":"slide","n":6,"kind":"closing","title":"오늘 받은 한 장부터 찍습니다"}
{"t":"head","title":"오늘 받은 *한 장*부터 찍습니다","items":2}
{"t":"art","name":"document","icon":"camera","extras":["check"]}
{"t":"chip","icon":"folder","text":"폴더 만들기"}
{"t":"chip","icon":"camera","text":"한 장 찍기"}
{"t":"notes","text":"종이 원본을 보관해야 하는지는 회사 규정을 확인해 주시기 바랍니다\n그럼 오늘 받으신 영수증부터 시작해 보시지요"}
{"t":"end"}
```

## 9. Skipped lines

A bad line never stops the deck. It is skipped. With `--json`, `build` lists line and reason in `skipped`, and `push` lists them in `issues`. `push` also reports `unused-text` there, which does not count as skipped.

| Reason | Correction |
|---|---|
| `not-json` | One complete object per line. Check quotation marks and commas |
| `empty`, `too-long` | Remove the empty line, or shorten it to at most 8,192 bytes |
| `unknown-type` | Use a line type from this guide |
| `wrong-source` | `deck` and `slide` belong to the outline, `head`, items, `art` and `notes` to a slide |
| `wrong-kind` | The item does not fit the kind of the slide, see section 4 |
| `bad-number` | `n` is missing or not a valid slide number |
| `unknown-slide` | The outline has no slide with this number |
| `too-many` | More items than the maximum |
| `late-deck` | The `deck` line came after the first `slide` line |
| `missing-text` | A required text is missing |

**Replaced slides are something else.** A slide can be unusable as a whole although no line was skipped: it has no content, too few items, or a wrong calculation. It is then replaced by a plain slide with its outline title. The same happens to a slide that is missing. The numbers of these slides are in `fallbacks`, never in `skipped` or `issues`. Correct them and make the deck again.

`build` also reports `issues` with the slide number `n` and a `code`:

| Code | Correction |
|---|---|
| `truncated` | A text was cut because it is too long. Shorten it |
| `uncovered` | The font lacks a character. Replace it |
| `duplicate-title` | An earlier slide has the same or nearly the same headline. Reword this one |
| `unit-mismatch` | The result has another unit than every term, and the numbers do not match. Check figures and units |
| `non-numeric-result` | Numbers and words are mixed in the calculation. Use figures everywhere, or words everywhere |
| `unused-text` | The line has a text field that this item does not have, and the text is not on the slide. Move it to a field of the item or to `notes` |

## 10. Final check

- Do the headlines, read in order, make the argument, and are at most three of them conditional?
- Is every figure supplied by the user, or marked as an assumption on the slide?
- Is there no placeholder, and no slide or note that asks the audience for missing data?
- Is the result of every calculation right, and is each number of the headline the `value` of a term?
- Is the number of `slide` lines the same as `count`?
- Does each slide have `notes` and `end`?
- Is no kind used twice in a row, and no headline or picture name used twice?
- Does every note add something to the slide, in one or two sentences that can be read aloud as they are, one per line and without periods?
- Does every `sub` say something new, and is every assumption named only once?
- Can a word be deleted without losing a fact, a condition or a contrast? Then delete it.
- Read the whole deck once more as the audience: do figures, assumptions, contacts and terms agree on all slides, and does every cell make sense on its own? Correct at most 4 slides, without changing claim, kind, picture or number of items.
