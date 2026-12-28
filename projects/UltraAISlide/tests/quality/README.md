# UltraAISlide quality measurements

Measures the finished product in real browsers against `docs/QUALITY.md`. Development only: the skill folder never imports anything from here.

## Install

Needs Node 22 or newer, `ffmpeg`, Poppler (`pdfinfo`, `pdftotext`, `pdftoppm`), `xmllint`, `zip`, `unzip` and `pgrep`.

```
cd projects/UltraAISlide/tests/quality
npm ci
npx playwright install chromium webkit
npm run selftest
```

## Run

Every tool prints one JSON object and writes `result.json` into `--out`. Exit code 0 = pass, 1 = a check failed, 2 = the tool itself broke. Without `--out`, results go to `$UAS_QA_OUT`, or `uas-quality` in the system's temporary folder. A folder that already holds a result is refused. Browsers use throw-away profiles.

| Command | Purpose |
|---|---|
| `node gates.mjs deck.html --spec deck.ndjson [--only G2,G4]` | hard gates on an exported deck. Without `--spec`, G8 is "not run", which is not a pass. `--browsers chromium` is quicker and leaves G5 and G6 "not run" |
| `node shots.mjs deck.html [--scale 2] [--browser webkit]` | every slide and step, contact sheets, greyscale sheet, all text in `text.txt` |
| `node live.mjs --engine mock --topic T1 [--count 10] [--keyboard]` | one real build: timing, sheets at 4 frames per second, video, still moments, labels over text, exported files before (`deck-first.*`) and after (`deck.*`) the editing step, `edit.txt` with the replaced slides. `--no-edit` switches the step off |
| `node bench.mjs --engine codex,claude --runs 5` | G9: median, worst, first text. A failed run counts as over the limit. Time = finished build (last slide on screen and `run.done`), without the editing step; `--with-edit` keeps it |
| `node pptx.mjs deck.pptx --html deck.html [--render]` | package validity, slide count, titles, notes, native shapes, no pictures, no sentence-ending period, every note line as its own paragraph or break. `--render`: first slide through macOS QuickLook |
| `node round.mjs --engine codex [--topics T1,T3] [--start]` | a scoring round over the test topics, one table. Without `--start` only the plan. Generates one deck at a time, then measures. The same `--out` again continues; a deck is never generated twice. Stops an engine on a usage limit, a missing login or a missing binary |
| `node summary.mjs result.json` | readable summary |

`claude` and `codex` use the account of the logged-in user. `mock` costs nothing, but is not valid for scoring.

## What each gate checks

| Gate | Measured |
|---|---|
| G1 | the file alone in an empty folder, network off: no request, none blocked by the CSP, no external address in the code |
| G2 | text inside the stage and its container, no text over text or icons, nothing painted over text, in every state; stage fits other window sizes; interface text not cut |
| G3 | no console error or uncaught exception during all other checks |
| G4 | contrast against the pixels really behind each run; at least 16 px, body 20 px; icons 3:1 |
| G5 | full walks with five keys, 20 fast presses, held and modified keys, jumps, hash, overview, help, black screen, F and F5 |
| G6 | 50 mixed moves from both windows within 200 ms, close and reopen, main window closed, blocked popup, presenter alone, timer start, black from the presenter, P and F5 in fullscreen, the return click, reload of the main window |
| G7 | line breaks, boxes within 2 px and pictures in Chromium and WebKit; embedded font for every glyph (Chromium) |
| G8 | no break inside a word, no single-syllable last line, number with its unit, no closing punctuation at a line start; notes too. No period at the end of a sentence on slides, in notes or in the spec (dates, decimals, versions, numbering, file names, addresses, abbreviations and `...` keep their dots). One sentence per line in notes, each on its own line in the presenter window. No middle dot except in numbers and units. With `--edited 1,4`: outline title equals headline on those slides |
| G10 | one 16:9 page per slide, all steps, selectable text, same picture as the slide; `#print`; readable without JavaScript |

Thresholds not in `QUALITY.md`: pictures may differ in 0.15 % of the 8 px blocks away from text and 3 % of those with text; a moment is still when fewer than 6 pixels change at half size, timer excluded.

## What needs eyes

- All scores A1 to A10: whether copy is true, whether motion explains something.
- G2 and G7 have a visual pass: look at the slides at full size and at `engines.png`.
- G4: whether an icon carries meaning. Icons in pictures only give a warning.
- Real Windows, Safari, clicker, popup blocker, projector and print dialog.
- The failure screens of the app.

## Self-tests

`UAS_QA_LANES=1` runs one fixture at a time, for a computer that others are measuring on. A gate run still opens Chromium and WebKit.

`selftest-gates.mjs` and `selftest-tools.mjs` run every check on a good fixture and on fixtures with exactly one defect. A check that cannot fail is not a check: add a defect to `fixtures/` with every new check. The rules for periods and middle dots are tables of strings in `fixtures/periods.mjs`. `lib/selectors.mjs` is the only file that knows the DOM of the product.
