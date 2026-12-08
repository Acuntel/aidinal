# Aidinal

Model orbs that live on the desktop. Each orb is a real terminal session (Claude Code, Codex or a local model), and one "Updates" orb in the middle runs the others and reports in plain English.

Windows on Arm64 and x64, Electron. The launchers and the watchdog find their own folder, so the repo can live anywhere.

## Run

```
npm install
npx electron .
```

`aidinal.vbs` starts it without a console window. `watchdog.vbs` runs `watchdog.ps1` with no window; `powershell -NoProfile -File watchdog.ps1 -Plan` prints what the watchdog would do, as JSON, and starts nothing.

## Map

| File | What it is |
|---|---|
| `main.js`, `preload.js` | Electron app: picker, orb windows, tray |
| `orb.html` | One orb: glass rim, real terminal inside (node-pty + xterm) |
| `hub.js`, `hub.html`, `hub.md`, `hubctl.js` | The Updates orb and its controls |
| `server.js`, `app.html` | Picker page, model status, usage, transcription |
| `hook.js`, `settings.json`, `style.md` | Claude Code hooks: orb state and the shared team board |
| `guard.ps1` | Approve/Deny window for anything that sends or spends |
| `accounts.ps1` | Account slots |
| `box/` | Ticket runner, judge and scorecard for local models |
| `models.json` | The models an orb can run |
| `aidinal.vbs`, `aidinal-quiet.vbs` | Start the app from the folder they are in, in front or in the background |
| `watchdog.vbs`, `watchdog.ps1` | Every five minutes: keeps the app and Ollama up, starts the students, leaves a heartbeat |
| `lib/copy.js` | The copy rules for words a model wrote, applied when they are shown |
| `tools/scrub-fixture.js` | Turns a real hook input or transcript record into a test fixture with made-up values |
| `docs/notes-format.md` | The format of saved notes, which live in a private repo |
| `context/` | A pointer to Brady's saved notes in the private memory repo |
| `setup/` | Terminal tabs, tab keeper, dictation helpers and PC helpers |

## Rules

Nothing is sent to a person and no money is spent without a human pressing Approve. No keys in this repo, ever, and no user folder paths, emails or real ids either: the tests check every tracked file. Words a model wrote are shown through `lib/copy.js`, so Plain, Needs, chat and the phone have no em dashes, no exclamation marks and no emoji.
