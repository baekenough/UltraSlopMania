# Commands and exit codes

Every command has the form `node "<skill>/scripts/ultra-ai-doc-maker.mjs" <command> [options]`. The sections named here are those of [SKILL.md](../SKILL.md).

Every command also takes `--json`. `help <command>` prints the same with a short explanation; if it differs from this table, the program is right.

| Command | Options |
|---|---|
| `setup` | `--yes` |
| `doctor` | `--engine <name>`, `--deep` (probe the mock engine), `--network` (one TLS handshake with the npm registry, ask first) |
| `build <model.ndjson>` | `--out <folder>`, `--name <name>`, `--given <file>`, `--edit <file>`, `--confirm <file>`, `--overwrite`, `--allow-other-institution`, `--no-logo` or `--logo`, `--embed-fonts` |
| `prose <model.ndjson>` | `--doc <id>` instead of the file, `--given <file>`, `--portion <n>`, `--port <p>` |
| `check <file>` | `--institution <name>`, `--type <type>` |
| `convert <file.hwpx>` | `--out <file.docx>`, `--embed-fonts` |
| `forms search <words>` | `--institution <name>`, `--status <status>`, `--limit <n>` |
| `forms show <id>` | `--institution <name>`, `--status <status>`, `--limit <n>` |
| `forms fetch <id>` | |
| `forms analyse <id or file>` | `--out <map.json>` |
| `forms confirm <map.json>` | `--form <id>` |
| `exchange read <file>` | `--out <folder>` |
| `logo register <file>` | `--institution <name>`, `--agree` (only after a yes to both questions), `--source <page>` (only the page that `logo find` names) |
| `logo show` | `--institution <name>`, `--out <new file>` |
| `logo remove` | `--institution <name>` |
| `logo find` | `--institution <name>`; uses no network |
| `logo fetch` | `--institution <name>`, `--out <new file>`; uses the network, one institution at a time, registers nothing |
| `serve` | `--port <p>`, `--engine <host, auto, claude or codex>`, `--strict-engine`, `--no-edit`, `--no-save`, `--data-dir <folder>`, `--idle-exit <minutes>` |
| `push <file>` | `--doc <id>`, `--given <file>`, `--final`, `--edit`, `--confirm`, `--port <p>`, `--allow-other-institution`, `--no-logo` or `--logo`, `--embed-fonts` |
| `fetch` | `--doc <id>`, `--out <folder>`, `--port <p>`, `--wait <seconds>`, `--overwrite` |
| `open`, `stop`, `launch-config` | `--port <p>` |

- Give each option only once; twice is `usage`, also with the same value. `--logo` and `--no-logo` exclude each other.
- With `push`, `--no-logo`, `--logo` and `--embed-fonts` are settings of the document: later pushes keep them. They go with a draft or `--final`, not with `--edit` or `--confirm`. With `build`, repeat them in every command.
- `--embed-fonts` puts free replacement fonts into the DOCX, which makes it larger. Default: none. The HWPX never holds fonts.
- `logo` in the result has `used` and `reason`: `null`, `none` (no mark registered), `left-out` (`--no-logo`), `type` (not a 시행문 or 내부결재), `damaged` (stored mark unusable, register it again), `denied` (stored mark not readable because of the rights of its folder or file), `place` or `not-placed` (it did not fit in, the document was made without it).
- `logo register` takes PNG and JPEG and stores PNG. `logo show --out` and `logo fetch` return the real path as `file`.

`doctor --json` also returns `place`: `runs` (`computer`, `cloud`, `unknown`) with `basis`, and `dataLasts`, `page` and `network` (`yes`, `no`, `unknown`). `dataLasts` says whether marks and forms are still there in the next conversation. Treat `unknown` like the cloud.

Marks and forms lie in `~/UltraAIDocMaker`, or in the folder that `UADM_DATA_DIR` names. A folder that others can open, such as a connected one, is accepted only with `UADM_DATA_SHARED=1` as well, and only after a yes of the user to the warning in SKILL.md, section 8: others can read and change it, also replace a mark. It holds only marks and finished documents, never own forms or confirmed places.

| Code | Meaning | What to do |
|---|---|---|
| 0 | Done, also for a draft | Read `final`, `reasons`, `findings` |
| 1 | Unexpected error | Show the message. Try once more, then run `doctor --json` |
| 2 | Wrong usage, a file exists, the document has errors, or something that only people add, such as a seal | Read `error.code` and `refused`. For `file-exists` choose a new name; `--overwrite` only for a file of the same document |
| 3 | `consent-needed` from `logo register`: put its two questions to the user | SKILL.md, section 8 |
| 3 | Packages missing or incomplete, or an engine is missing, not logged in or not isolated | Run `setup --json`: `missing` names the packages and `message` the one repair command, `setup --yes`. Run that only after a yes of the user, section 1, and install nothing by hand. For an engine write the document yourself with `serve` or `build` |
| 4 | Permission denied | Ask for approval of this one command, or use section 4. For the data folder follow the message; for a folder that the user connected see SKILL.md, section 8 |
| 5 | The two files are not provably equal, or the HWPX is faulty | See section 4. It is a fault of the tool, tell the user |
| 6 | `confirm-needed`: no document yet, the removed words must be looked at | Section 6 |
| 6 | No server, or it refused the request: `busy`, `not-ready`, `edit-done`, `doc-mismatch` | Nothing was changed. Read the message. `edit-done`: the pass is over |
| 6 | `check-slow`: the check of the installed packages ran out of time (2 minutes) | It does not mean that packages are missing. Do not offer `setup --yes`. Wait, then run the same command again |
| 7 | The form is unknown, changed, not available, belongs to another institution, or its places do not fit | [forms.md](forms.md) |
| 8 | File too large or unreadable, or `launch.json` must be merged by hand | Show the message; for `launch.json` show the snippet and let the user decide |
