# For agents: UltraSlopMania

Read this if a user pointed you at this repository. It assumes your user is a visitor, not the owner.
Answer in your user's language.

## What this is

UltraSlopMania is a monorepo of small experimental projects.
Each project lives in its own folder under `projects/` and shares no files with the others.

## Where to look

Paths marked "in development" may be missing or incomplete. Check before you rely on them.

| Path | What it is | When to read it |
|------|------------|-----------------|
| `README.md` | Human-facing overview, in Korean | First overview of the repository |
| `projects/` | One folder per project | To find projects |
| `projects/UltraAISlide/` | Project 01 | Questions about UltraAISlide |
| `projects/UltraAISlide/docs/QUALITY.md` | Quality bar for project 01 | Judging the quality of project 01 |
| `projects/UltraAISlide/docs/CONTRACT.md` | Interface contract for project 01 | Design or implementation details |
| `projects/UltraAISlide/skills/ultra-ai-slide/` (in development) | The `ultra-ai-slide` skill folder, not usable yet | Before trying to use project 01 |
| `CLAUDE.md` | Instructions for developing inside this repository | Only if you are changing files here |
| `.claude/`, `guides/`, `.omcustomrc.json`, `.omcustom.lock.json` | Owner's development harness (oh-my-customcode) | Only when developing here |

The harness is not a product, and it is not a set of instructions for helping a visitor.
`CLAUDE.md` does apply when you develop inside this repository.

## Project status

State as of 2026-12-28. Status words: `planned`, `in development`, `usable`, `archived`.

| No. | Project | Status | What it is |
|-----|---------|--------|------------|
| 01 | UltraAISlide | in development | Nothing is runnable or released yet |

Trust the files over this table.
If a planned feature does not exist yet, say so. Do not invent commands, options, or install steps.

### 01 UltraAISlide: the plan, not the current state

- A skill named `ultra-ai-slide` for Claude Desktop and Codex Desktop.
- A one-line topic becomes a slide deck, built live by parallel agents in a local web app.
- Main output: one self-contained HTML file (CSS, JS, and font inlined) that presents like PowerPoint without a network.
- Secondary outputs: PPTX and PDF.

## How to help a visitor

**Explain a project.** Read its files first.
Separate what exists from what is planned, and say which is which.

**Try a project.** Read that project's `SKILL.md` and README first.
If they do not exist, or the project is still in development, it is not usable yet. Tell your user that and stop.

**Contribute.** Keep each change inside one project folder.
Do not make one project depend on another project's files.
The remote is github.com/baekenough/UltraSlopMania and the default branch is `main`. No CI or install script is set up as of the date above.

## Ground rules

- Ask your user before you install anything, write outside the project folder, or start a server.
- Never ask for credentials, and never read them.
- There is no license file yet. Do not claim that your user has the right to reuse, copy, or redistribute this work.
