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
| `CLAUDE.md` | Instructions for developing inside this repository | Only if you are changing files here |
| `.claude/`, `guides/`, `.omcustomrc.json`, `.omcustom.lock.json` | Owner's development harness (oh-my-customcode) | Only when developing here |

The harness is not a product, and it is not a set of instructions for helping a visitor.
`CLAUDE.md` does apply when you develop inside this repository.

## Project status

State as of 2026-12-28. Status words: `planned`, `in development`, `usable`, `archived`.

| No. | Project | Status | What it is |
|-----|---------|--------|------------|
| 01 | UltraAISlide | in development | Can be tried from source; still being tested, not released |

Trust the files over this table.
If a planned feature does not exist yet, say so. Do not invent commands, options, or install steps.

### 01 UltraAISlide: what exists and what is not verified

What exists in this repository:

- The `ultra-ai-slide` skill, an installer (`install.mjs`), tests (`tests/`) and a Korean README, all under `projects/UltraAISlide/`.
- A topic or the user's material becomes one self-contained HTML file that presents without a network. PPTX and PDF are extras.
- Three modes: live (local web page, parallel workers), host (your agent writes the slides) and build (no server).

Not verified or not available:

- It is still being tested: the copy quality of generated decks and the time to the first text do not reach the project's own bar in `docs/QUALITY.md` yet, and the desktop apps, Windows and PowerPoint have not been tested by hand.
- There is no release and no license.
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

**Contribute.** Keep each change inside one project folder.
Do not make one project depend on another project's files.
The remote is github.com/baekenough/UltraSlopMania and the default branch is `main`. No CI is set up as of the date above.

## Ground rules

- Ask your user before you install anything, write outside the project folder, or start a server.
- Never ask for credentials, and never read them.
- There is no license file yet. Do not claim that your user has the right to reuse, copy, or redistribute this work.
