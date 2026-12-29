---
name: ultra-ai-slide
description: >-
  Creates a presentation (slide deck, pitch deck, PPT) from a topic or from the user's material and
  delivers it as one self-contained HTML file that presents full screen without a network, with
  click-by-click builds, speaker notes and a presenter view. PPTX and PDF are possible as extras.
  Slides can be watched live in a local web page while parallel agents write them. Use this skill
  whenever the user asks to make, draft or revise slides, a deck, a presentation, a talk or a pitch,
  in Korean or English, for example "발표 자료 만들어 줘", "슬라이드 10장으로 정리해 줘", "PPT 만들어 줘",
  "피치덱 필요해", "프레젠테이션 준비해 줘", "make slides about", "build a pitch deck", "turn this into a
  presentation", and also when they want to correct a slide of a deck made with this skill. Do not
  use it for editing an existing PPTX or Keynote file, or for documents, posters and web pages.
license: MIT
compatibility: Needs Node.js 20 or newer and a shell. The live view also needs a local session on the user's own computer.
metadata:
  version: "0.1.0"
---

# UltraAISlide

Turn a topic into a deck. The result is **one `.html` file** that contains everything and needs no network.

Rules that always apply:

- Answer in the user's language. Write the deck in that language too, unless the user asks for another one. The embedded font covers Hangul and Latin letters, not Hanja. For a deck in another script, warn the user first.
- You write content as NDJSON lines. Never write slide HTML, SVG or coordinates. The tool does the layout.
- Never invent figures, names, quotations, customers or sources. Where data is missing, the slide shows what to compare or to check instead, without a placeholder and without asking the audience for it. Name the gap in the chat when you deliver the deck (section 7).
- Deck text has no period at the end of a sentence, neither on slides nor in notes, and no ornamental words. Every time you write or correct a slide, follow the writing rules in section 7 of [references/spec-format.md](references/spec-format.md).
- Do not interview the user. Ask only if there is no topic at all. Default: 10 slides. Up to 20 are possible. For 1 or 2 slides use host or build mode, because `serve --count` starts at 3.
- Never read, print or ask for login data.
- Write nothing into this skill folder, nor into `.claude`, `.agents` or `.codex`, except through `launch-config` as described below.

`<skill>` below means the absolute path of the folder that contains this file. Every command has the form:

```sh
node "<skill>/scripts/ultra-ai-slide.mjs" <command> [options]
```

- **Folder**: create a new folder for every deck, where the user can find it. Use only letters, digits and hyphens in its name. This is `<folder>` below. Use absolute paths. If your tool takes the command and its arguments separately, pass them that way. Otherwise quote every path for the shell in use, and avoid folders with quotes, `$` or backticks in their path.
- **User text**: never put the user's words into a shell command. Write them to a file with your file tool and pass the file.
- **Existing files**: `--out` and `--pptx` refuse a file that exists. Add `--overwrite` only to replace a file of the same deck on purpose.
- **Output**: with `--json`, the result is on stdout. Messages for people are on stderr.
- `...` and `<...>` in the examples are placeholders, not valid input.

## 1. Choose the mode

Check Node first:

```sh
node -p "process.version + ' ' + process.platform"
```

If Node is missing or older than 20, tell the user and stop. Do not download it yourself.

| Situation | Mode |
|---|---|
| Local session on the user's own computer: Claude Desktop Code tab, or Codex Desktop with a local project or worktree | **Live** (section 2) |
| Live, and the user gave facts, documents or detailed wishes, or no engine can start | **Host** (section 3) |
| Remote session: Claude Chat, Cowork, SSH, a cloud task. Also when a server is refused, or when you are not sure | **Build** (section 4) |

On a machine shared with untrusted accounts, use build mode.

In a remote session the user cannot open your `127.0.0.1`, so never offer that address there. A platform that differs from the user's computer is a sign of a remote session.

Why host mode for detailed material: `serve` passes on only the topic, at most 200 characters. In host mode you write the slides, so everything the user told you can be used.

## 2. Live mode

The server starts the user's own Claude or Codex command-line tool, and up to 10 workers write slides at the same time.

1. Tell the user in one sentence that you start a local server on this computer, and that the slides are generated with their own Claude or Codex account. If the app asks for approval, request it for this one command only. Do not change sandbox or permission settings.
2. Write the topic to `<folder>/topic.txt` (UTF-8). Start the server as a background or long-running command, with the number of slides the user wants:

   ```sh
   node "<skill>/scripts/ultra-ai-slide.mjs" serve --topic-file "<folder>/topic.txt" --count <count> --json
   ```

   Optional: `--theme <id>` (ids are in [references/spec-format.md](references/spec-format.md)), `--engine claude|codex`, `--port <p>`, `--no-edit` (without the final reading described in step 4).
3. Read the first stdout line before anything else: `{"event":"ready","url","port","engine","reused","runId","notice","topic","out","deckDir"}`. **Note `port`, `runId` and `deckDir`**; the port can differ from the one you asked for. Open `url` in the in-app browser. If you cannot, give the user the link. Then:
   - `engine` is `host`: the topic was not started. `notice` holds the reason if an engine could not start. Tell the user briefly and continue with section 3, beginning at "Whose server is it".
   - Otherwise the slides are being written. Get the deck with `fetch`.

   Do not wait for the `serve` command to end. A new server keeps running. If `reused` is `true`, the command normally ends at once, but it stays as long as the server if the port came from the `PORT` variable.
4. Get the deck. `fetch` waits for exactly this run and writes its file:

   ```sh
   node "<skill>/scripts/ultra-ai-slide.mjs" fetch --run <runId> --port <port> --out "<folder>/deck.html"
   ```

   In live mode the server then reads the finished deck once more and may correct up to 4 slides. `fetch` waits for that too, so the file is the final version.

   It prints `{"event":"fetched","runId","out","pptx","slides","fallbacks"}`. It waits up to 120 seconds; `--wait <seconds>` changes that. Add `--pptx "<folder>/deck.pptx"` if the user wants PowerPoint.
5. Check `fallbacks` (section 5), then go to section 7.

`fetch` is the only way to get a file from the server, in live and in host mode. Do not give `serve` an `--out` file, and never take a deck from `deckDir` because it is the newest: it can belong to another chat.

### Claude Desktop, Code tab

The Browser pane shows servers listed in `.claude/launch.json`. To use it:

1. Ask the user whether you may add an entry to `.claude/launch.json` in the session folder. It contains absolute paths of this computer, so it should not be committed. If they decline, start the server as above and give them the link.
2. Run `launch-config --project "<session folder>"`. For host mode, add `--engine host`.
3. Start the entry `ultra-ai-slide` with the app's preview tool and note its port.
4. Live mode: run the `serve` command of step 2 with `--port <port>` as a background command and continue with step 3. If `reused` is `false`, a second server was started: use the `url` and `port` of that line. Host mode: skip this and continue in section 3 with the port of the preview.

### Codex Desktop

The sandbox normally refuses to open a port. Expect exit code 4 without approval. `push`, `fetch` and `stop` connect to the same local server and can fail with code 4 too. If approvals are refused or become a nuisance, use build mode.

## 3. Host mode

You and your subagents write the slides, and the page shows them as they arrive. This is a normal way to work, not an error state.

1. Start the server as a background command, read the `ready` line, note `port` and `deckDir`, and open `url`:

   ```sh
   node "<skill>/scripts/ultra-ai-slide.mjs" serve --engine host --fresh --json
   ```

   **Whose server is it?** If `reused` is `true` and you did not start that server in this chat, another chat may be using it. Leave it alone and start your own with another `--port`.
2. Read [references/spec-format.md](references/spec-format.md) completely.
3. Write the outline to `<folder>/outline.ndjson`: one `deck` line, one `slide` line per slide, `end`. Its `count`, the number of `slide` lines and `--count` must be the same number. Push it:

   ```sh
   node "<skill>/scripts/ultra-ai-slide.mjs" push "<folder>/outline.ndjson" --outline --count <count> --port <port> --json
   ```

   It prints `{"accepted","skipped","issues","runId"}`, and `unusedOmitted` if it is above 0 (step 5). **Note the `runId`** and give it to every later command: `push --run` and `stop --run` act only while this run is the current one. If another run has taken its place, they change nothing and end with code 6. `fetch --run` still works then: a server keeps its last three finished runs.

   If a line was skipped, `issues` holds its number and the reason. End this run with `push --finish --run <runId> --port <port>`, correct the file and push the whole outline again. That gives a new `runId`.
4. Write the slides, one file and one `push` per slide:

   ```sh
   node "<skill>/scripts/ultra-ai-slide.mjs" push "<folder>/slide-3.ndjson" --slide 3 --run <runId> --port <port> --json
   ```

   - **With subagents** (preferred): one slide per subagent, as many at the same time as the app allows, the rest in a queue. Never two writers for the same slide.
   - **Without subagents**: write and push slide 1, then slide 2, and so on. Push each slide as soon as it is written, so that the user sees progress.
5. Read each result. Correct everything listed in `issues`, also when `skipped` is 0, and push that complete slide again. `unusedOmitted` counts further texts that are not on the slide and that `issues` had no room to list. Correct the listed `unused-text` entries, push again and look again. If `issues` is empty but `unusedOmitted` remains, the limit of the run is used up: compare the fields of the slide with section 4 of `references/spec-format.md`, correct them, push once more and go on.
6. When every slide is pushed, read the whole deck once as the audience, before you `fetch`. Correct at most 4 slides, and only for one of these reasons: a wrong figure, a contradiction in assumptions, contacts or terms between slides, a cell that does not say what to do, empty words, mixed speech level. Keep the claim, the kind, the picture and the number of items, and add no facts. Push each corrected slide completely with `--slide <n> --run <runId>`. If nothing is wrong, change nothing.
7. Get the deck with `fetch` (section 2, step 4) and check `fallbacks` (section 5). Use `push --finish --run <runId> --port <port>` only to give up on missing slides.

Give each subagent exactly this:

- the absolute path of `references/spec-format.md`, to be read first
- the topic, the audience and all facts the user supplied that matter for this slide
- the path of the outline file, and the number and kind of its own slide
- the path of the file to write, and the exact `push` command with slide number, `runId` and port filled in
- the instruction to push only its own slide, to correct everything in `issues` and push again until it is empty, to compare the fields with section 4 of the guide and push only once more if `unusedOmitted` still remains, to change no other files and to return one line: slide number, accepted, skipped, `unusedOmitted` if any, exit code

## 4. Build mode

Works with nothing but Node: no server, no port, no account.

1. Read [references/spec-format.md](references/spec-format.md) completely.
2. Write the whole deck to `<folder>/deck.ndjson`. Before the final `build`, read it once as the audience and correct it by the rules of section 3, step 6.
3. Build it:

   ```sh
   node "<skill>/scripts/ultra-ai-slide.mjs" build "<folder>/deck.ndjson" --out "<folder>/deck.html" --json
   ```

   Optional: `--pptx "<folder>/deck.pptx"` if the user wants PowerPoint, `--theme <id>`, `--transition fade|push|none`, `--no-steps` to show each slide complete at once.
4. Read the JSON `{"html","pptx","slides","skipped","issues","fallbacks"}`, which can also hold `unusedOmitted` (section 3, step 5). Exit code 0 alone does not mean that the deck is good:
   - `slides` is the number you wrote.
   - `skipped`: correct these lines.
   - `issues`: shorten a text marked `truncated`, replace characters marked `uncovered`, reword the headline of a slide marked `duplicate-title`, check figures and units of a calculation marked `unit-mismatch`, use either figures or words for all terms of one marked `non-numeric-result`, and move a text marked `unused-text` to a field of the item or to `notes`.
   - `fallbacks`: see section 5.

   Build again with `--overwrite` until all three lists are empty and `unusedOmitted` is gone.

In a remote session, save the file where the app offers files to the user, and hand it over there.

## 5. Replaced slides and corrections

`fallbacks` lists the numbers of slides that could not be used or were missing. They now show only their outline title. Repair each one, for example by correcting a wrong calculation, and make the deck again. If you cannot, tell the user the slide numbers. Never hand over such a deck without saying so.

To correct a slide:

- **Build mode**: change the lines of that slide in `<folder>/deck.ndjson` and build again with `--overwrite`.
- **Host mode, your server still runs**: push the complete slide again with `--slide <n> --run <runId>`, not only the changed line. Then `fetch` again.
- **Live mode, or the server is gone**: reopen exactly this deck in host mode.
  1. `stop --run <runId> --port <port>`. Code 6 means that this server is gone or busy with another deck: leave it alone and go on.
  2. Start a server for this deck as a background command:

     ```sh
     node "<skill>/scripts/ultra-ai-slide.mjs" serve --engine host --run <runId> --data-dir "<deckDir>" --json
     ```

     Use the `port` of its `ready` line. The `runId` stays the same.
  3. Push the complete slide with `--slide <n> --run <runId>`, then `fetch`.
- **Change the kind, add, remove or reorder slides**: copy `deck.ndjson` from the folder in `deckDir` whose name ends with your `runId` into `<folder>`, edit the copy and use `build` with a new `--out` name.

`fetch` needs a new file name, or `--overwrite` to replace the file of this deck on purpose.

If `deckDir` was null, the deck exists only in the running server. Do not stop it: first save `<url>api/runs/<runId>/spec.ndjson` as `<folder>/deck.ndjson`, then correct that file and use `build`.

If you no longer know the `runId`, compare title and slides in the saved decks with what the user means, and ask if it is not clear.

## 6. Exit codes

| Code | Meaning | What to do |
|---|---|---|
| 0 | Success | Continue, but check `fallbacks` |
| 1 | Unexpected error | Show the user the message. Try once more, then use build mode |
| 2 | Wrong usage, the output file exists, or `serve --run` does not know the id | Read the message. Correct the command, choose a new file name, or add `--overwrite` for a file of the same deck. Also given when the data folder is inside `.agents`, `.codex`, `.claude` or the skill folder |
| 3 | Engine missing, not logged in or not usable, for example because Codex cannot switch off the user's MCP servers or Claude still attaches files. Only from `doctor` and `serve --strict-engine` | Say so in one sentence and go on in host mode with `serve --engine host` (section 3). The user can log in themselves |
| 4 | Opening the port, or connecting to the server, was denied | Ask for approval of this one command. If it is refused, use build mode |
| 5 | No usable slide in the file | Compare the lines with `references/spec-format.md`, correct them and build again |
| 6 | No running server, or it refused the request, for example because a run is still active, `--run` names another run than the current one, or `fetch` found no finished run | This request changed nothing. Read the message. If `fetch` ran out of time, run it again. If another run is active or has replaced yours, leave that server alone: use another `--port` for a new deck, or reopen yours as in section 5 |
| 7 | Output file cannot be written | Choose another folder or name. The file may be open or write-protected |
| 8 | `launch.json` must be merged by hand | Nothing was written. Show the printed snippet and let the user decide, or start the server without the preview |
| 9 | No free port | Try another `--port`, or use build mode |

Do not repeat a refused command in another form. If an engine is refused, with code 3 or in `notice`, never work around it by changing the user's configuration. To find out why an engine does not start, run `doctor`, or `doctor --engine codex`. `doctor --deep` generates a little text with the user's account, so ask before you use it.

## 7. Finish

Check that the `.html` file exists. Then always tell the user:

1. **The full path of the `.html` file**, and that this single file is everything they need.
2. **How to present**: open the file in a normal browser and press `F` for full screen.
   - Right arrow, Space or a clicker: next. Left arrow: back.
   - `P`: presenter window with notes and timer. If it does not open, allow pop-ups for the file.
   - `O`: overview. `B`: black screen. `?`: all keys.
   - PDF: add `#print` to the address in the browser.
3. **What would make the deck stronger**, in one or two sentences: which of their figures or facts are missing or only assumed, and on which slides. Offer to put them in.
4. **Replaced slides**, if any are left, with their numbers.

Offer one next step, such as correcting a slide or a PPTX copy. For PPTX, run the same `fetch` or `build` again with `--pptx "<folder>/deck.pptx"` and a new HTML name such as `--out "<folder>/deck-pptx.html"`, so that the delivered file stays untouched.

Say only what you have checked. Do not promise how the file looks in programs you have not tried.

## 8. Stop the server

Leave the server running while the user looks at the page. When they are done, stop the server you started:

```sh
node "<skill>/scripts/ultra-ai-slide.mjs" stop --run <runId> --port <port>
```

Code 6 means that no server is running there, or that it now shows another deck. In both cases there is nothing left to stop.

By default the server ends by itself after 60 minutes without an active run, an open page or a request. The `.html` file does not need the server. Never end a process that this skill did not start.
