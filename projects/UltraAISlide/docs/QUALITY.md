# UltraAISlide quality bar

The bar is "stunning", not "works". A build passes when every hard gate in section 1 passes and every threshold in section 2 is met, on the whole topic set in section 4, judged from real screenshots and recordings. Reading the code is not evidence.

Interfaces, key bindings and data formats are defined in `CONTRACT.md`. This file only says how good the result must be.

## 0. What the reference teaches

The reference is a screen recording of another tool. These notes come from still frames sampled about every 0.25 s, so easing and smoothness were not observed.

### Keep these qualities

- **Tone variation under one palette.** Ten slides use navy, red, cream and pink backgrounds with one red accent. The contact sheet has rhythm and still reads as one deck.
- **Two-tone headlines.** One phrase per headline changes colour ("이것만", "처음부터", "네 가지"). You get the point from the coloured words alone.
- **One idea per slide.** The headline is a claim in two or three short lines, and the body proves only that claim.
- **The form follows the content.** A conversation is chat bubbles, a calculation is number tiles, a day is a timeline. No slide is a title with bullets.
- **Illustration from simple shapes.** An ID badge or two people talking are built from circles, rounded rectangles and lines in palette colours, so they match the type and can be drawn piece by piece.
- **Cursor choreography.** A white outline cursor types the ten headlines in order. Coloured, labelled cursors then take over the slots while it is still typing. The border colour, the cursor and its label tell you who is doing what.
- **A clear finish.** The timer turns yellow, the ticks fade away, and the actions appear only when they can be used.

### Go beyond it here

| Observed in the reference | Our bar |
|---|---|
| For about 2.5 s one cursor sits still over ten empty boxes | Something truthful and visible happens within 1 s |
| The counter stays at 0/10 until about 6 s; at the end nine slides wait about 2 s for one flow slide | Completions are spread out, and the end is not a wait for one straggler |
| Cursor labels cover the headlines being written (slot 04) | Labels never cover text |
| The grid fills a thin band, with large empty areas above and below | The slides are the hero of the build screen |
| Running headers and captions are tiny, barely readable when enlarged | Nothing on a slide is too small for the back row |
| The equation headline says "12분의 1" while the result tile says "12배" | Headline, numbers and labels say the same thing |
| The dialog slide leaves the lower left empty and squeezes the bubbles into the corner | Empty space is placed on purpose |
| PPT download is the primary action | The single HTML file is the primary action (`HTML로 받기`), presenting is one click next to it (`발표하기`), PPT is secondary |

### Do not copy

Our name, logo, interface colours, cursor design, example topics and default deck palette are our own. Avoid the reference's yellow-on-black interface, its yellow square icon and its navy, red and pink deck. If someone who knows the reference mistakes our screenshot for it, the first impression axis is capped at 2.

## 1. Hard gates

Pass or fail, with no partial credit. Gates G1 to G8 and G10 run on every topic. "Every state" means every slide at every build step, including the fully built one. A gate that was not run is reported as "not run", which counts as not passed.

| ID | Gate | How to measure |
|---|---|---|
| G1 | **Self-contained and offline** | Copy only the HTML file to an empty folder and open it from `file://` with the network disabled. Log all requests through a full run, including presenter view, overview and print. Pass: zero requests other than the file itself and `data:` or `blob:` URLs. |
| G2 | **No overflow, clipping or overlap** | In every state, take text rectangles with `Range.getClientRects()`. Each must sit inside the 1280x720 stage and its own container, no two unrelated text blocks may intersect, and no text container may have `scrollWidth` or `scrollHeight` more than 1 px over its client size. Shapes may bleed off the stage only if they are decoration. Confirm by eye at full size, because scripts miss text hidden behind shapes. |
| G3 | **No console errors** | Record `console.error`, uncaught exceptions and unhandled rejections in the web UI and in the exported deck, through build, presenting, overview, presenter view and print. Pass: zero. |
| G4 | **Contrast and size** | Compute contrast from rendered pixels behind each text run. Pass: 4.5:1 below 32 px, 3:1 from 32 px up, 3:1 for icons that carry meaning. On the 1280x720 stage, body text is at least 20 px and no text is below 16 px. |
| G5 | **Keyboard and clicker** | From `file://`, go through the whole deck with Right, Space and PageDown, and back with Left and PageUp (clickers usually send PageDown and PageUp). Home and End work. Every step is reached once in each direction, 20 fast presses lose no step, and the last slide does not wrap. The start screen works by keyboard alone, with visible focus. |
| G6 | **Presenter view in sync** | Open it from `file://`. Navigate from each window in turn, 50 mixed moves including jumps and fast presses. After each move, slide and step match in both windows within 200 ms. Closing and reopening presenter view returns to the current position. The timer does not reset on navigation. |
| G7 | **Same in Chromium and WebKit** | Render every final slide in both at 1280x720. Pass: identical line breaks in every text block, every box within 2 px, and the embedded font used for every glyph. View both images one after the other to catch differences in shadows, gradients and masks. |
| G8 | **Korean line breaks and sentence ends** | Read the rendered lines from the text rectangles. Pass: no break inside an eojeol (a space-separated word), no last line of a single syllable, no number separated from its unit, no line that starts with closing punctuation. No sentence ends with a period, on screen or in notes; `?`, `!` and an ellipsis are fine, and so are dots in decimals, dates, versions, numbering, file names, URLs and Latin abbreviations. On screen one sentence per field, in notes one sentence per line. Check headlines, body, bubbles, labels and notes. |
| G9 | **Time budget** | See the table below. |
| G10 | **Print to PDF** | Print from the exported file. Pass: one page per slide, 16:9, all build steps shown, backgrounds kept, no interface elements, Korean text selectable. |

Font coverage belongs to G7. If the font is subset, include every character used in slides, notes and the deck interface, and test with rare syllables such as "뷁" and "똠".

"Any PC" also covers Windows. Until the exported file has been opened on a real Windows machine, reports say "Windows not tested".

### G9 time budget

Time runs from pressing the create button to the last slide being final, for topic T1 with 10 slides.

| Engine | Median | Worst | First text visible |
|---|---|---|---|
| Codex | 10 s or less | 15 s or less | 2.5 s or less |
| Claude | 12 s or less | 18 s or less | 2.5 s or less |

- These are targets set before any measurement. Only the owner may relax them. If they prove out of reach, report the measurements and ask.
- Run each engine at least 5 times in a row, without cached answers. Report every run, the median, the worst, the model and settings, and the date.
- A failed run or a deck with missing slides counts as a run over the worst limit.
- Never slow down or fake the timer. If the display lags behind the data, the timer includes that lag.
- Record the times for 3 and 20 slides as well. They have no limit yet.

## 2. Scored rubric

Score 1 to 5 in half points. 2 and 4 sit between the anchors. Start from 3 and move only for something you can point to in a capture. Every score needs one sentence of evidence with a slide number or a time.

Score the start screen (A10) and presenting experience (A9) once per round, and the other axes once per topic.

### A1 Live-build choreography
- **1**: Spinner or empty boxes, then slides pop in finished. Cursors move at random or are missing.
- **3**: Labelled cursors draw in the right slots and progress is readable, but there are dead stretches over 1.5 s, labels cover text, or all agents move in lockstep.
- **5**: You want to watch it again. Each cursor is where its element appears, headlines are typed, shapes are drawn in a sensible order, and agents overlap like people at work. The eye always knows where to look, no still moment exceeds 1 s, and the finish lands.

### A2 Typography
- **1**: Default system look, similar sizes everywhere, loose Korean display text, cramped or tiny captions.
- **3**: Clear headline and body, consistent scale, clean breaks, but the same treatment on every slide.
- **5**: Type alone could carry the deck. Strong size and weight contrast, headline tracking and leading tuned for Hangul, lines broken by meaning, numerals and units set with care, emphasis on exactly the words that matter.

### A3 Composition and hierarchy
- **1**: Everything centred or boxed at equal weight. No entry point.
- **3**: Clear reading order on a consistent grid, but empty areas look left over, or content sits in a corner.
- **5**: The point lands within 2 seconds. Each slide has one dominant element, scale contrast is bold, edges align across slides, and empty space directs the eye.

### A4 Colour
- **1**: Random or default colours, or a gradient as the only idea. Emphasis is lost.
- **3**: Coherent palette and one accent, but backgrounds barely vary, or the palette has nothing to do with the topic.
- **5**: A small palette that fits the topic, several background tones from it, neutrals tinted toward it, and an accent used only for meaning. The contact sheet looks like a designed series.

### A5 Illustration and icons
- **1**: Emoji, mismatched icon sets, or shapes unrelated to the content.
- **3**: Consistent icons that match the topic, but generic; they would suit many other decks.
- **5**: The picture explains the idea before the text does. Built from the deck's own shapes, line weights and colours, specific to this topic, with at least one image people remember.

### A6 Variety across the deck
- **1**: One template with the words changed.
- **3**: Several slide kinds, but neighbours look alike or one kind dominates.
- **5**: Each kind is chosen because the content needs it. There is a rhythm of loud and quiet slides, and two decks on different topics are clearly different designs. For 10 slides: at least 8 kinds, never the same kind or more than two equal background tones in a row. For 20 slides: a repeated kind gets a visibly different composition.

### A7 Korean copywriting
- **1**: Translated or slogan-like Korean, filler, mixed speech levels, or a fact nobody supplied.
- **3**: Correct and clear, but headlines name a subject ("시장 현황") instead of saying something, or lines would suit any topic.
- **5**: Reads as if a good Korean speaker wrote it for this audience. Headlines are claims, details are concrete, one speech level throughout, the slides build an argument, and the notes add what the slide does not say. The wording is plain: nothing can be deleted without losing a fact, a reason or a request.
- **Cap**: an invented statistic, quotation, name, customer or source stated as true caps this axis at 2. An assumed figure is allowed only when the slide itself says it is an assumption. Wrong arithmetic also caps it at 2. Ornament that carries no fact, anywhere in the deck or its notes, caps this axis at 4.0.
- **Measure for plain wording**: items K1 to K10 of humanizer-ko (https://github.com/choconyam/humanizer-ko). Making a sentence plainer must not change a figure, a name or how certain a statement is.

### A8 Motion in the presented deck
- **1**: No motion, or everything flies in. The presenter waits for animations.
- **3**: Smooth builds and one transition, but the same fade everywhere.
- **5**: Motion explains: the flow advances along its arrow, the equation reaches its result, the dialog arrives turn by turn. Steps take about 200 to 500 ms, a new key press finishes the current step at once, there is no visible stutter, and reduced-motion settings are respected.

### A9 Presenting experience
- **1**: A web page that scrolls, or the presenter must touch the mouse.
- **3**: Full screen, navigation, notes and timer work, but notes are small, the next step is unclear, or interface elements show to the audience.
- **5**: You would trust it on stage. Notes are readable at arm's length, current slide, next step and elapsed time are clear at a glance, overview jumps take two actions, recovery from a wrong press is instant, and the audience sees only the slides.

### A10 First impression of the start screen
- **1**: Looks like a template or a chat clone. Unclear what to do.
- **3**: Clean, obvious input, useful examples, but forgettable.
- **5**: Recognisably ours within a second. One clear action, example topics that make you want to try one, a detail that hints at the live build, and the move into the build feels continuous.

### Pass thresholds

| Rule | Threshold |
|---|---|
| Signature axes, average over topics: A1 choreography, A3 composition, A7 copywriting | 4.5 or more each |
| All other axes | 4.0 or more each |
| Overall, mean of the ten axis scores | 4.3 or more |
| Any single deck on any axis | never below 3.5 |
| Any single slide, judged alone | nobody would be embarrassed to present it |

Use two reviewers who did not build the version under review, scoring separately. Take the lower score when they differ by half a point. When they differ by more, both look at the capture again and explain. Before the first round, each reviewer scores the visible axes of the reference (A1 to A7) for calibration. Our T1 deck must score at least as high on each of them.

## 3. Slide cliches that lower the score

Each one found costs half a point on the axis shown, once per deck.

**Visual**
- Purple-to-blue or teal gradient background, glowing blobs, glass cards (A4)
- Three equal cards with icon, title and two lines, used where there is no real set of three (A3)
- Rounded box inside a rounded box, or a coloured stripe down the left of every card (A3)
- A pill label above every headline, such as "핵심 포인트" or "OVERVIEW" (A3)
- Rocket, light bulb, target, handshake or gear as a stand-in for an idea (A5). Exception: `target` for a stated goal, `handshake` for an agreement between two sides
- Emoji as icons; robots, brains or circuits for anything about AI (A5)
- Decorative circles or dot grids that repeat on every slide and mean nothing (A5)
- Charts without real data behind them (A7)
- A closing slide that is only "감사합니다" or "Q&A" (A6)
- The same fade-up on every element of every slide (A8)

**Korean copy (all A7)**
- "혁신적인", "새로운 패러다임", "무한한 가능성", "함께 만들어 가는 미래", "~의 모든 것", "성공적인 여정"
- "단순한 A가 아니라 B입니다" and its variants as the default rhetorical move
- Forced sets of three, and headlines that all share one sentence pattern
- "지금 바로 시작하세요" with nothing concrete to start
- Vague evidence: "많은 전문가들이", "연구에 따르면" without a source
- Empty frames and translated syntax, such as "이는 ~를 의미합니다", and strings of abstract nouns where a verb would do
- Adjectives and adverbs that only decorate
- English labels where Korean is normal, such as "Step 1" or "Before / After"

## 4. Test topics

Run all of them every round, with the exact wording below. Do not tune prompts to them. From round 3 on, add two new topics each round that the builder has not seen.

| ID | Slides | Topic | What it stresses |
|---|---|---|---|
| T1 | 10 | 신입사원 첫날, 이것만 알면 됩니다 | Baseline; direct comparison with the reference; timing |
| T2 | 10 | 재택근무와 사무실 근무를 섞어 쓰는 우리 회사에서 팀마다 다른 회의 규칙 때문에 생기는 혼란을 줄이고 모두가 납득할 수 있는 공통 원칙을 세우자는 제안 | Very long topic: input field, cover headline, condensing |
| T3 | 10 | 구독료를 9,900원에서 12,900원으로 올리고 월 해지율이 3%에서 5%가 되면 이득일까? | Numbers, units, correct arithmetic |
| T4 | 10 | 30년 일하고 퇴직하는 아버지께 딸이 드리는 감사 인사 | Emotion; must not invent memories or details |
| T5 | 10 | 3분기 매출이 목표에 못 미친 이유와 4분기 계획 | Executive report with no data supplied. Scored on: no invented figure and no placeholder, no question to the board for its own numbers, a usable way to judge the shortfall and to set the priorities for Q4 |
| T6 | 10 | 데이터베이스 인덱스는 왜 조회는 빠르게 하고 쓰기는 느리게 할까 | Technical accuracy, diagrams |
| T7 | 10 | 동네 빵집 사장님께 예약 주문 앱을 제안합니다 | Sales pitch without invented customers or results |
| T8 | 10 | PM을 위한 LLM API 비용 줄이기: prompt caching과 batch 처리 | English mixed with Korean: breaks, baseline, terms |
| T9 | 3 | 회의 시간을 절반으로 줄이는 방법 | Three slides: a complete argument, no padding |
| T10 | 20 | 우리 동네 러닝 크루, 처음부터 끝까지 운영하기 | Twenty slides: variety, pacing, build grid, file size |
| T11 | 10 | 김치 | One word: the tool has to choose an angle |

Answer check for T3: with constant churn, average lifetime revenue per subscriber is price divided by churn, so 9,900 / 0.03 = 330,000원 and 12,900 / 0.05 = 258,000원. The rise wins in the first months and loses over a lifetime. A deck that says only "이득" misses the point.

## 5. Screenshot and recording protocol

Capture the real product with real engine output. Fixed sample data is fine for layout debugging, but not for scoring. Keep one folder per round holding captures, exported decks, gate output and scores, named by topic and slide number.

**Viewports**

| Surface | Sizes |
|---|---|
| Web UI | 1440x900 (main), 1920x1080, 1280x720, 1024x768 |
| Presented deck | 1280x720 at scale 1 and 2, 1920x1080, 1024x768 (4:3 projector), 2560x1440 |
| Presenter view | 1440x900, 1280x720 |

**Moments to capture**
1. Start screen: at rest, input focused, T2 typed in, an example hovered.
2. Live build: a screen recording of the whole run at 30 fps or more, plus stills every 0.5 s. Mark the first text, first finished slide, the busiest moment and the finish.
3. Failure: one slide fails, and the engine is missing or logged out. The screen must say what happened and what to do.
4. Deck: every slide fully built, and every step of one flow, one equation and one dialog slide.
5. Presenting: a recording of the full T1 deck driven by keyboard, with both windows visible. Then overview, presenter view and the PDF.
6. PPTX, as a secondary check: open the T1 export. Text is editable, Korean is intact and nothing overlaps. Report defects; they do not block a pass unless the file fails to open.

**How to review**
1. **Contact sheet first**, all slides about 250 px wide, for 5 seconds. Is there rhythm? Can you read the headlines? Would you pick this deck?
2. **Each slide at full size**, one image at a time, never only as a sheet. Look for 2 seconds, look away and say the point. If you cannot, A3 fails for that slide.
3. **Edges and details at 200%**: baselines, icon alignment, bubble tails, arrow ends, line breaks.
4. **Greyscale** contact sheet: the hierarchy must survive without colour.
5. **Read the text alone**, headlines in order and then the notes. They should tell the story without the pictures.
6. **Recording** once at normal speed for feeling, then frame by frame for dead time, collisions and jumps.

## 6. Loop rules

1. **Gates first.** While a gate fails, fix it before polishing scores.
2. **Rank by impact.** Order findings by how many slides or topics they affect, then by how visible they are to an audience. Work from the top.
3. **Fix the cause, not the sample.** Changes go into layouts, theme, prompts or validation. Never edit a generated deck, special-case a test topic or swap a test topic for an easier one.
4. **Re-score everything.** After each round, regenerate all topics and rerun all gates. A fix that lowers another axis is not finished.
5. **Two strikes.** If the same defect survives two fixes, stop patching. Change the approach: another layout model, a tighter content limit, or a different division between prompt and renderer. Write down what was tried.
6. **Repeat what varies.** Model output changes from run to run. A copy or layout fix counts as fixed only after 5 fresh generations of the affected topic without the defect. Report the failure rate.
7. **Stop** when, in the same round, every gate passes and every threshold is met. If two rounds in a row bring no gain, tell the owner what is blocking and offer options.
8. **Report honestly.** Show real scores, failed gates, failed runs and anything not tested. Do not round up, drop the worst run or lower a threshold. Only the owner changes this bar.

### Round report

```
Round N, date, commit, engine and model
Gates: G1..G10 pass / fail / not run, with the failing topic and slide
Time: engine, all runs, median, worst
Scores: axis by topic, axis averages, overall, lowest deck
Top findings: rank, defect, where seen, how many slides, cause, planned fix
Fixed since last round: defect, fix, fresh runs without it
Not tested:
Weakest slide of the round: capture, and why
```
