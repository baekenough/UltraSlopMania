# Commands and exit codes

Every command has the form `node "<skill>/scripts/ultra-ai-doc-maker.mjs" <command> [options]`. The sections named here are those of [SKILL.md](../SKILL.md).

Every command also takes `--json`. `help <command>` prints the same with a short explanation; if it differs from this table, the program is right.

| Command | Options |
|---|---|
| `setup` | `--yes` |
| `doctor` | `--engine <name>`, `--deep` (writes a little text with the user's account, ask first) |
| `build <model.ndjson>` | `--out <folder>`, `--name <name>`, `--given <file>`, `--edit <file>`, `--confirm <file>`, `--overwrite`, `--allow-other-institution` |
| `prose <model.ndjson>` | `--doc <id>` instead of the file, `--given <file>`, `--portion <n>`, `--port <p>` |
| `check <file>` | `--institution <name>`, `--type <type>` |
| `convert <file.hwpx>` | `--out <file.docx>` |
| `forms search <words>` | `--institution <name>`, `--status <status>`, `--limit <n>` |
| `forms show <id>` | `--institution <name>`, `--status <status>`, `--limit <n>` |
| `forms fetch <id>` | |
| `forms analyse <id or file>` | `--out <map.json>` |
| `forms confirm <map.json>` | `--form <id>` |
| `exchange read <file>` | `--out <folder>` |
| `serve` | `--port <p>`, `--engine <host, auto, claude or codex>`, `--strict-engine`, `--no-edit`, `--no-save`, `--data-dir <folder>`, `--idle-exit <minutes>` |
| `push <file>` | `--doc <id>`, `--given <file>`, `--final`, `--edit`, `--confirm`, `--port <p>`, `--allow-other-institution` |
| `fetch` | `--doc <id>`, `--out <folder>`, `--port <p>`, `--wait <seconds>`, `--overwrite` |
| `open`, `stop`, `launch-config` | `--port <p>` |

| Code | Meaning | What to do |
|---|---|---|
| 0 | Done, also for a draft | Read `final`, `reasons`, `findings` |
| 1 | Unexpected error | Show the message. Try once more, then run `doctor --json` |
| 2 | Wrong usage, a file exists, the document has errors, or a field that only people fill in | Read `error.code` and `refused`. For `file-exists` choose a new name; `--overwrite` only for a file of the same document |
| 3 | Packages missing or incomplete, or an engine is missing, not logged in or not isolated | Run `setup --json`: `missing` names the packages and `message` the one repair command, `setup --yes`. Run that only after a yes of the user, section 1, and install nothing by hand. For an engine write the document yourself with `serve` or `build` |
| 4 | Permission denied | Ask for approval of this one command, or use section 4. For the data folder follow the message |
| 5 | The two files are not provably equal, or the HWPX is faulty | See section 4. It is a fault of the tool, tell the user |
| 6 | `confirm-needed`: no document yet, the removed words must be looked at | Section 6 |
| 6 | No server, or it refused the request: `busy`, `not-ready`, `edit-done`, `doc-mismatch` | Nothing was changed. Read the message. `edit-done`: the pass is over |
| 7 | The form is unknown, changed, not available, belongs to another institution, or its places do not fit | [forms.md](forms.md) |
| 8 | File too large or unreadable, or `launch.json` must be merged by hand | Show the message; for `launch.json` show the snippet and let the user decide |
