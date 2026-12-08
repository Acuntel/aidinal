# Aidinal

Model orbs that live on the desktop. Each orb is a real terminal session (Claude Code, Codex or a local model), and one "Updates" orb in the middle runs the others and reports in plain English.

Windows on ARM64, Electron. Early and personal: paths are hard-coded to one machine.

## Run

```
npm install
npx electron .
```

`aidinal.vbs` starts it without a console window.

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
| `context/` | Saved memory: decisions, preferences, what is built |
| `setup/` | Agent rules, slash commands, terminal tabs, tab keeper, dictation helpers |

## Rules

Nothing is sent to a person and no money is spent without a human pressing Approve. No keys in this repo, ever.
