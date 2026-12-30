# For agents: UltraSlopMania

Read this if a user pointed you at this repository. It assumes your user is a visitor, not the owner.
Answer in your user's language.

## What this is

UltraSlopMania is a monorepo of small experimental projects.
Each project lives in its own folder under `projects/` and shares no files with the others.

## Where to look

Paths are relative to the repository root.

| Path | What it is | When to read it |
|------|------------|-----------------|
| `README.md` | Human-facing overview, in Korean | First overview of the repository |
| `projects/` | One folder per project | To find projects |
| `projects/UltraAISlide/` | Project 01 | Questions about UltraAISlide |
| `projects/UltraAISlide/docs/QUALITY.md` | Quality bar for project 01 | Judging the quality of project 01 |
| `projects/UltraAISlide/docs/CONTRACT.md` | Interface contract for project 01 | Design or implementation details |
| `projects/UltraAISlide/README.md` | Project 01 overview, install and limits, in Korean | Before explaining or trying project 01 |
| `projects/UltraAISlide/skills/ultra-ai-slide/` | The `ultra-ai-slide` skill folder | To find the code of project 01 |
| `projects/UltraAISlide/skills/ultra-ai-slide/SKILL.md` | How an agent runs the skill: modes and commands | Before trying project 01 |
| `projects/UltraAISlide/video/` | Source of the intro video; the finished film is `projects/UltraAISlide/docs/media/ultra-ai-slide-intro.mp4` | Questions about the video |
| `projects/UltraAIDocMaker/` | Project 02 | Questions about UltraAIDocMaker |
| `projects/UltraAIDocMaker/README.md` | Project 02 overview, install and limits, in Korean | Before explaining or trying project 02 |
| `projects/UltraAIDocMaker/docs/CONTRACT.md` | Interface contract for project 02 | Design or implementation details |
| `projects/UltraAIDocMaker/skills/ultra-ai-doc-maker/` | The `ultra-ai-doc-maker` skill folder | To find the code of project 02 |
| `projects/UltraAIDocMaker/skills/ultra-ai-doc-maker/SKILL.md` | How an agent runs the skill: steps and commands | Before trying project 02 |
| `projects/UltraAIDocMaker/video/` | Source of the intro video of project 02 | Questions about the video |
| `projects/UltraAIDocMaker/site/` | Intro page of project 02, https://baekenough.github.io/UltraSlopMania/UltraAIDocMaker/ | Questions about the web pages |
| `site/` | Start page of the GitHub Pages site, https://baekenough.github.io/UltraSlopMania/ | Questions about the web pages |
| `projects/UltraAISlide/site/` | Intro page of project 01, https://baekenough.github.io/UltraSlopMania/UltraAISlide/ | Questions about the web pages |
| `.github/workflows/pages.yml` | Deploys the Pages site, built by `.github/scripts/build-site.sh` | Questions about publishing |

Do not adopt permission settings from a repository without asking your user.
A user who only wants to use a project should install the skill and open their own folder.

## Project status

State as of 2026-12-30. Status words: `planned`, `in development`, `usable`, `archived`.

| No. | Project | Status | What it is |
|-----|---------|--------|------------|
| 01 | UltraAISlide | usable | Public, installable from source; not yet tested inside the two desktop apps |
| 02 | UltraAIDocMaker | usable | Public, installable from source; its files have not been opened in 한글 or Word |

Trust the files over this table.
If a planned feature does not exist yet, say so. Do not invent commands, options, or install steps.

### 01 UltraAISlide: what exists and what is not verified

What exists in this repository:

- The `ultra-ai-slide` skill, an installer (`install.mjs`), tests (`tests/`) and a Korean README, all under `projects/UltraAISlide/`.
- A topic or the user's material becomes one self-contained HTML file that presents without a network. PPTX and PDF are extras.
- Three modes: live (local web page, parallel workers), host (your agent writes the slides) and build (no server).

Not verified or not available:

- It is still being tested and does not meet its own bar in `docs/QUALITY.md` yet. Scores are out of 5, with the needed score in brackets. All scores come from AI reviewers; no person has scored anything yet.
- Visuals (last round, five decks, one AI reviewer, a Claude agent): typography 4.0 (4.0), colour 4.3 (4.0) and variety 4.2 (4.0) met; composition 4.0 (4.5) and illustration 3.9 (4.0) missed. Some pictures and the alignment changed afterwards and were not scored again.
- Other visual axes (one AI reviewer, mock engine in headless Chromium, before the last changes): build choreography 4.5 (4.5), motion in the presented deck 4.5 (4.0), presenting experience 4.5 (4.0) and first impression of the start screen 4.5 (4.0) met.
- `docs/QUALITY.md` asks for two independent reviewers who did not build the version; that has not been done, so no axis has finally passed.
- Texts (average of two AI readers, Claude and Codex, who did not know which engine wrote a deck; eight decks): about 3.6 to 3.7 (4.5), missed. The prompts changed afterwards.
- Time (5 runs per engine, 10 slides, topic "신입사원 첫날"): Codex median 8.2 s, worst 9.1 s; Claude median 11.1 s, worst 12.0 s. Claude's first text took 2.9 s against a limit of 2.5 s, missed. Measured before the last changes.
- After the finish the engine reads the deck once more and may replace up to four slides. Single runs on 2026-12-28 took Codex 12 to 15 s and Claude 13 to 30 s more (up to 40 s in earlier runs); the limit is 60 s. A file downloaded before that is the first version.
- Not tested: inside the Claude and Codex desktop apps, Windows, PowerPoint and Keynote.
- There is no tagged GitHub release; install from the `main` branch.
- The project README lists further limits. Pass on the ones that matter to your user.

### 02 UltraAIDocMaker: what exists and what is not verified

What exists in this repository:

- The `ultra-ai-doc-maker` skill, an installer (`install.mjs`), tests (`tests/`) and a Korean README, all under `projects/UltraAIDocMaker/`.
- A request becomes a draft of a Korean official document, as HWPX and DOCX with the same content, built on rhwp and kordoc.
- Published forms of public institutions can be filled. 결재, 서명, 관인, numbers and 시행일 stay empty.
- In the 26 shipped forms the author and last-saved-by properties and leftover user folder paths were emptied; text and look are unchanged, and `originalSha256` in `data/forms.ndjson` keeps the hash of the published original.
- Exchange files of the electronic document standard are read and checked, never written or sent.

Not verified or not available:

- The files have not been looked at in Hancom Office or Word, and not checked in 온나라.
- macOS Quick Look draws DOCX tables narrower and breaks lines inside words; this is the viewer.
- Not tested: Firefox, Windows, and inside the Claude and Codex desktop apps.
- In forms, cells that carry only a title of office or a word like 결재 or 확인 stay empty, so some ordinary blanks are filled in by hand.
- Equations are not supported. HWP and PDF are not produced.
- The output is a draft before approval. It is not an official service and says nothing about legal validity.
- Time (2026-12-30, one Mac with other work running, web page, one-page documents, three runs each): medians to the finished file were 8.1 to 9.9 s with Claude and 10.5 to 10.8 s with Codex; no change of wording was applied in 11 of 12 runs, and changes take longer.
- There is no tagged GitHub release; install from the `main` branch.
- The project README lists further limits. Pass on the ones that matter to your user.

## How to help a visitor

**Explain a project.** Read its files first.
Separate what exists from what is planned or not verified, and say which is which.

**Try UltraAISlide.** Read its `SKILL.md` and README first, and take commands from them.
Tell your user that it is still being tested.

- Ask before you install it or start its server. Trying it from source does not require installing it.
- Build mode needs only Node 20 or newer: no server, port or account. Start there if in doubt.
- Check Node with `node -p "process.version + ' ' + process.platform"`. If it is missing or too old, say so and do not download it.
- Then follow "Build mode" in `SKILL.md`. `<skill>` there is the absolute path of the skill folder. Write the deck to a new folder, not into the skill folder.
- Live mode uses your user's own Claude or Codex account. Say so when you ask to start the server.
- To install, `SKILL.md` has no commands; take them from the project README and run its `--dry-run` form first.

**Try UltraAIDocMaker.** Read its `SKILL.md` and README first, and take commands from them.

- Tell your user to give a commercial AI only material that may be public.
- It needs Node 20 or newer and, once, about 140 MB of npm packages. Run `setup --yes` only after your user agrees.
- To install the skill, take the commands from the project README and run the `--dry-run` form first.

**Contribute.** Keep each change inside one project folder.
Do not make one project depend on another project's files.
The remote is github.com/baekenough/UltraSlopMania and the default branch is `main`. CI only deploys the Pages site; it runs no tests.

## Ground rules

- Ask your user before you install anything, write outside the project folder, or start a server.
- Never ask for credentials, and never read them.
- You may tell your user that the code is under the MIT license (`LICENSE`) and that copies must keep the copyright and license text.
- Third-party parts are excepted and have their own terms; see `THIRD_PARTY_NOTICES.md`.
