# The live page

The page shows the document while you write it, with preview, findings and downloads. Use it only on the user's own computer, that is in the 코드 탭 of Claude Desktop or in Codex or Work of the ChatGPT 앱 when they run on this computer, and only if the user wants to watch or to work on the page. In the cloud, as in 채팅 and Cowork, the user cannot open `127.0.0.1`: use `build` there, and also if a server is refused or you are not sure where you run (section 1). The sections named here are those of [SKILL.md](../SKILL.md); its rules hold here too. The page saves finished documents in the data folder; if that is a folder shared with `UADM_DATA_SHARED=1`, others can read and change them, so the yes of section 8 is needed first.

1. Start the server as a background command. It starts no AI program, you write:

   ```sh
   node "<skill>/scripts/ultra-ai-doc-maker.mjs" serve --json
   ```

   The first stdout line is `{"event":"ready","url","link","code","port","engine","notice"}`. Note `port`; it can differ from 4220. Give `port` to every later command.
2. Open `link` in the in-app browser, or give it to the user. It works once and for ten minutes. **After a reload, or if the page asks for a code, get a new one** with `open --port <port> --json`. Give links and codes to nobody but the user.
3. Send the document. The first `push` opens it and returns its `id`. Give `--given` here, and only here; the server keeps it for all later steps. `--no-logo` and `--embed-fonts` are settings of the document too: give them with a draft or with `--final`, never with `--edit` or `--confirm`; later pushes keep them, and `push --doc <id> --final --logo --port <port>` puts the mark back:

   ```sh
   node "<skill>/scripts/ultra-ai-doc-maker.mjs" push "<folder>/model.ndjson" --given "<folder>/request.txt" --final --port <port> --json
   ```

   You can also push parts one after the other: the first without `--doc`, the next ones with `--doc <id>`, the last one with `--final`. The reply has `refused`, `findings`, `places`, `human`, `final` and `wording`, as in section 4. An unfinished document waits 30 minutes for the next part.
4. Correct a finished document with changed lines only, in one `push "<file>" --doc <id> --final`. The `answer` and `del` lines of section 4 go the same way. The text of `--given` stays that of the first `push`, so an answer can come back as `unsupported-fact`: if the user said it, leave it. If a line is refused, the last finished version stays.
5. When no question is open, do sections 5 and 6 with these commands. The third one is for the verdicts, after `confirm-needed`:

   ```sh
   node "<skill>/scripts/ultra-ai-doc-maker.mjs" prose --doc <id> --portion 1 --port <port> --json
   node "<skill>/scripts/ultra-ai-doc-maker.mjs" push "<folder>/edits.ndjson" --doc <id> --edit --port <port> --json
   node "<skill>/scripts/ultra-ai-doc-maker.mjs" push "<folder>/verdicts.ndjson" --doc <id> --confirm --port <port> --json
   ```

   On this way the edits cannot be replaced while the pairs wait: if one removal of a pair must stay, answer `keep` for the pair. The page keeps the old text until the verdicts are in, and `fetch` ends with `confirm-needed` too.

6. Get both files:

   ```sh
   node "<skill>/scripts/ultra-ai-doc-maker.mjs" fetch --doc <id> --out "<folder>" --port <port> --json
   ```

   It returns `hwpx`, `docx`, `rev`, `final`, `reasons` and `wording`. The files are called `document`. For section 7, take `human`, `edited`, `rejected` and `findings` from the last reply of `push`.
7. When the user is done, stop the server that you started: `stop --port <port> --json`. It also ends by itself after 60 minutes without use. Never end a process that this skill did not start.

If the user prefers to type the request on the page and to let their own Claude or Codex account write, start `serve --engine auto` instead. Say so before: it uses their account. `notice` names the reason if no engine can start. If a message says that the connection failed, tell the user to check the network and try again; change no settings.

**Claude Desktop, 코드 탭**: ask whether you may add an entry to `.claude/launch.json` of the session folder. It contains absolute paths of this computer and should not be committed. If yes, run `launch-config --json` **with the session folder as the working directory**, start the entry `ultra-ai-doc-maker` with the preview tool, note its port, and get the link with `open --port <port>`. If no, use step 1.

**ChatGPT 앱, Codex or Work on this computer**: the sandbox can refuse to open a port, and `push`, `fetch`, `open` and `stop` can fail with code 4 too. Announce these approvals together with the others of section 1, then ask for approval of the one command. If it is refused, use `build`. If the app has its own browser, open `link` there.
