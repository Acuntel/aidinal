# Covort

Model orbs that live on the desktop. Each orb is a real terminal running the real Claude Code (or a local model), drawn in water, and each has its own colour and a name, from its work or a number when nothing names it yet. At rest it is a small round orb; opened, it is dark glass with a thin edge and a soft glow in its own colour, a rectangle when you drag one of its corners, and it keeps the size you left it at until it is minimized back to the round orb. Plain shows what it is doing in words, Terminal shows Claude Code itself. One main orb in the middle, Updates, holds a short Needs you list and a chat that runs the others in plain English. Nothing is sent to a person and no money is spent until someone presses Approve.

Windows 10 or 11, on Arm64 and x64, with Electron. The launchers and the watchdog find their own folder, so the repo can live anywhere.

## Install

You need Claude Code 2.1.329 or later, Node, and Windows PowerShell. Install Git for Windows too, so orbs can run Bash commands.

```
npm install
npm run doctor
```

`npm run doctor` reads this computer and says, one line each, whether orbs can start: Claude Code and its version, Node, PowerShell, Git Bash, the work folder, the guard and every part it loads, the hook, the status line, the settings files orbs load, the terminal part and the work folder's trust. It changes nothing.

## Run

```
npx electron .
```

`aidinal.vbs` starts it without a console window, and `aidinal-quiet.vbs` starts it in the background with the orbs that were open. `watchdog.vbs` runs `watchdog.ps1` every five minutes with no window; `powershell -NoProfile -File watchdog.ps1 -Plan` prints what the watchdog would do, as JSON, and starts nothing.

Settings and Commands are in the tray menu. Settings has five sections, listed on its left: Account, Preferences, Devices, Workspace and Context. This computer's own settings are in `%APPDATA%\aidinal\config.json`, and orbs work in the Claude folder in your home folder unless Settings names another.

Context shows what every orb is told, each file with where it lives and when it changed, kept apart by who reads it. Only you: your own `CLAUDE.md` in the `.claude` folder of your home folder (or wherever `CLAUDE_CONFIG_DIR` points), the files it pulls in with `@` lines, every rule file under its `rules` folder, Claude's memory for the folders orbs work in, and your Covort preferences in words. Where your orbs work: `CLAUDE.md`, `CLAUDE.local.md`, `.claude/CLAUDE.md`, `AGENTS.md` and `.claude/rules` in the folders orbs work in and the folders above them, then the projects right inside the work folder, each marked as in a repo or only on this computer. Everyone in a workspace: its shared rules, `workspace.json` and each person's notes list, from Covort's copy of the private repo. From Covort: the rules files it writes for orbs, the main orb and a workspace's orbs, and the newest context block an orb was given. It only reads: a file opens in place in parts, Open in editor and Show in folder hand it to Windows (Open in editor only for plain text kinds such as .md, .txt and .json, since Windows runs a script it is asked to open), and nothing it reads is sent anywhere, shown on the phone or written to a log. An @ line that points at a share on another computer is not followed. What looks like a key, a token or a password (a link's password too) is hidden in the view, which keeps it off a shared screen but is not a lock; the file itself is unchanged.

## Test

```
npm test
npm run cover
npm run smoke
npm run smoke:real -- --no-prompt
powershell -NoProfile -ExecutionPolicy Bypass -File guard.ps1 -Check test/fixtures/guard/cases.jsonl
```

`npm test` runs every `node --test` file in `test/`. `npm run cover` runs them again and fails below 80 percent of the lines in `lib/`. `npm run smoke` is the hidden self-check: the whole app runs with the fake Claude Code in temp folders, and no window is shown, nothing is typed on screen and nothing is sent. `npm run smoke:real -- --no-prompt` runs the same check with the real Claude Code started in a temp folder and never given a prompt, so nothing is spent. The guard's check prints its verdict for each case and opens nothing. Pages are drawn hidden for people to look at with `npx electron tools/render/harness.js <screen> --out <folder>`.

## The phone

The phone page shows your orbs, Needs you and the chat with your main orb, and it is a remote: it is reached only inside your own tailnet.

- Text any of your own orbs from its sheet, typed or dictated with the phone's keyboard. The words go in as that orb's next prompt, exactly as if typed at the computer, so the phone reaches whatever the orb can: the screen, through computer use, and every connector its Claude Code has. A message from the box at the bottom goes to the main orb. Words that start with `!` or `/`, an orb waiting for a key or a menu choice, and a teammate's orb stay on the computer.
- Approve on the phone. While the guard's Approve window is open, it writes what the window shows, word for word, to `guard-asks/<id>.json` in Covort's data folder, and the phone shows it at the top of Needs you with who it goes to, the exact text, Deny and Approve. Tapping one writes `<id>.answer.json`; the window takes it within half a second and closes, and its files go, so a decision on either side clears the ask on both. Computer use's sends and spends come the same way (see Computer use), each ask's dot in its orb's own colour. Sends, spends, going live and the screen can be approved there; a change to Covort's own files, text too long to show whole, and text that holds a key or a password say to approve them on the computer, and Deny always works. Like the guard, this is a tripwire, not a lock: the guard asks before an orb writes into `guard-asks` or `phone.json`, but a program the person runs could still write there.

- Do on any paired device what you do at the computer. The gear opens Settings with the computer's five groups, each row changed through the computer's own settings, so the change shows there at once ("Changed from iPhone."), and Context to read, masked, as plain text. The New tile starts an orb on any model with its cost in view, on the space and account you pick, with a first message. An orb's sheet has its model chip, its account pill with usage, Stop, Close (asked first), Start again after its Claude Code ended, and its helpers with their own Stop. A teammate's orb gets Suggest and Start my own. On an iPad or another computer's browser the page is two panes. What stays on the computer: pairing, who you are, whose a new sign-in is, folders and the private repo's address, raw keys into a terminal, and loosening an Approve or the visible Stop (the device may only make them stricter). A device is named by the kind its browser says it is.

Settings, Devices, Connect your phone checks each step itself and shows only the next one:

1. Tailscale on this computer, running and signed in.
2. Tailscale on the phone, signed in to the same tailnet. Covort sees the phone in the tailnet by itself.
3. HTTPS certificates for the tailnet, the one step only you can do: in the Tailscale admin console, open DNS (`https://login.tailscale.com/admin/dns`), check that MagicDNS is on, and under HTTPS Certificates choose Enable HTTPS. The card's Open the DNS page button opens it.
4. Turn on phone access; once it is on, the Phone page switch turns it off again. Covort listens on 127.0.0.1 only (port 47318) and publishes that with `tailscale serve` at `https://<this computer's MagicDNS name>:8443/phone`, never with funnel. If Tailscale needs something first, Covort says what, once.
5. Pair a phone: point the iPhone camera at the QR code of that address, open it, choose Add to Home Screen, then press Make a code and type the six digits in the app. Each phone gets its own token and can be removed on its own.

While phone access is off, the card only reads `tailscale status`; it never runs `serve` until you turn access on.

Turning the phone page off stops the listener but leaves Tailscale's serve entry in place. Remove it by hand with:

```
tailscale serve --https=8443 off
```

## Computer use

Every orb, the main orb included, can see and drive this computer, ported from the command tools of LocalFlow for Mac. Covort gives each one's Claude Code a small MCP server called computer, so its tools are `mcp__computer__screenshot` (any display, or a region of one), `click`, `move`, `drag`, `scroll`, `type`, `key`, `open_app`, `list_windows`, `focus_window`, `element_at` and `wait`. It asks first only for the steps below. While an orb drives, it becomes the Live on screen panel in a corner, and the panel's Stop halts the action in flight at once, as Esc in the orb does; while its Approve waits, the panel says so and glows orange. While the main orb drives, its own page shows a bar with Stop, which halts its action and its Approve and ends its turn.

A click on a control named Send, Pay, Place order and the like, Enter or Space on such a control when it has the keyboard, Enter or a typed line break in a mail or chat app, in a field named for a send or on a browser's checkout page, ctrl+enter, alt+s in a mail app, a button with no name in a mail or chat app, and a press Covort could not read in a mail or chat app or a browser wait for Approve. So does Enter or a typed line break where it would run a command past the guard: a terminal, Start's search, the Run box, Task Manager's Create new task and File Explorer's address bar. Its Approve shows the whole command the orb typed; after any other key or a click Covort no longer knows the line, so it says it could not read the command and only the computer can approve it. A step that names Covort's own files (the guard's protected list, its app and data folders) in one of those, in a file dialog, or Ctrl+S in a window titled with one asks too, and also only on the computer. It is one Approve in two places: a line in the main orb's Needs you, with the whole message in a box that scrolls, and the same ask on the phone, each with the orb in its own colour and the exact words, recipient and window when the screen names them, or a sentence saying who it goes to could not be read. Approve or Deny on either side decides it and clears it from both, and nothing happens until someone presses Approve. This is a tripwire, not a lock: computer use can still change files the guard protects by a road these words do not know, and the guard never sees its steps. It reads the words on the screen, so a send drawn as a picture in an app it does not know as mail or chat, a form a plain Enter submits on a page whose title says nothing of paying, or a send it does not know, goes through, as the guard's own word lists can miss a command. `open_app` opens apps by name only, never a path or a script. Covort's own windows are never clicked or typed into, and nothing acts while any Approve waits. The mouse and keys go through one hidden Windows PowerShell helper (`lib/computer-input.ps1`), with no native add-on, so it runs the same on Arm64 and x64. The guard allows these twelve tools, so by default they skip its hook (`guard.mcpMatcher` sends every other MCP tool to it, including any other tool under the name computer); a settings file that still holds the old `mcp__.*` gets the new default. Each orb's computer server is started with its own token, in `generated/computer-<orb>.json` in Covort's data folder; the guard keeps orbs from writing there but not from reading, so one orb could call the door under another orb's name, and its Approve would name that orb.

## Map

### The app

| File | What it is |
|---|---|
| `main.js` | The desktop shell: the Covort home's window, each orb's window and its Claude Code, the tray, the start gate, and the ctx that parts add to. |
| `preload.js` | The only way a page reaches the shell: call and on for the doors, and the orb's and the picker's own channels. |
| `server.js` | The loopback server on 127.0.0.1: the pages, their state and events, the routes parts add, and the word feed. |
| `hook.js` | What Claude Code runs from its hooks inside an orb, one step word at a time; lib/hook-run.js does the work. |
| `hub.js` | The main orb, Updates: its Needs you list, and one Claude Code in a terminal on its own account, with its Plain feed and its chat log. |
| `hubctl.js` | The main orb's hands: it lists the orbs, tells or opens one, proposes a model and asks its person first. |
| `computer-mcp.js` | Computer use's MCP server, as an orb's Claude Code starts it over stdio; lib/computer-mcp.js does the work. |
| `orb.html` | One orb in its own colour: a small round orb of water at rest, and opened, a square of dark glass with a thin edge and a soft glow in that colour around Plain (a feed of what you asked and what it did) and the real terminal, its state as a chip, a rectangle when a corner is dragged, its size remembered, and the round orb again when minimized. |
| `hub.html` | The main orb's page: its tabs Needs you, Plain and Terminal on dark glass with a thick orange edge and glow, a square that becomes a rectangle when a corner is dragged, its size remembered. |
| `app.html` | The Covort home: the main orb first, the running orbs as sub orbs, Settings and its sections, and Start a new orb with every model as a water drop. |
| `viewer.html` | The read-only viewer: a helper's Plain and Terminal in a square of glass edged and lit in its orb's colour that a corner drag makes a rectangle, a teammate's small round orb with its owner's name and its card, and Suggest. |
| `settings.html` | The settings page and the Commands list. |
| `phone.html` | The phone page, built at phone width. |
| `style.md` | The rules every orb reads, filled in at each start into a generated rules file. |
| `hub.md` | The rules the main orb reads, filled in the same way. |
| `models.json` | The models an orb can run, with each one's colour, kind, cost, what it is good at and its usage limit keys. |
| `shortcuts.json` | Every key and gesture, which drive the orb's own keys, the key helper and the Commands list. |
| `guard.ps1` | The Approve guard, a PreToolUse hook: a send, a spend, a ship, driving the screen or a change to Covort's own files waits for the person's Approve. |
| `guard/` | The guard's parts, which guard.ps1 loads in this order: util, rules, paths, words, psread, pswalk, programs, ruletext, gitstate, inner, runners, valuerun, writes, sed, anywrite, loops, runwritten, capscan, commands, ships, drive, connectors, say, log, asks, window and check. |
| `guard-rules.json` | What the guard judges: the programs that send, spend and ship, the connectors, the screen and browser tools, and the files it protects. |
| `accounts.ps1` | Sign-in slots: each account signed in once, in its own folder, for CLAUDE_CONFIG_DIR. |
| `aidinal.vbs` | Starts Covort from the folder it is in. |
| `aidinal-quiet.vbs` | Starts Covort in the background with the orbs that were open; the watchdog runs this. |
| `watchdog.vbs` | Runs watchdog.ps1 with no window. |
| `watchdog.ps1` | Every five minutes: keeps the app and Ollama up, starts the students when tickets wait, and leaves a heartbeat. |
| `package.json` | The npm scripts (test, cover, smoke, smoke:real and doctor) and the packages the app needs. |
| `package-lock.json` | The exact package versions npm installs. |
| `.gitignore` | What git leaves out: node_modules, and what the app and the box write while they run. |
| `README.md` | This file. |
| `aidinal.ico` | The app's icon, in the tray and on its windows. |
| `icon.svg` | The icon the pages show. |
| `aidinal-logo.png` | The logo. |
| `aidinal-logo.svg` | The logo, drawn as a vector. |
| `voice-orb-mock.html` | Brady's approved mock of the orb's feel; lib/water.js is ported from it, and test/water-parity.test.js runs it whole. |
| `water-terminal-mock.html` | Brady's water orb mock, where the drop came from. A design reference: its links point at a server page that no longer exists. |
| `water-terminal-preview.png` | A picture of the water orb mock. |
| `orb-terminal-mock.html` | The earlier orb terminal mock, kept as a design reference, with the same old links. |
| `orb-terminal-preview.png` | A picture of the earlier mock. |
| `logo-mocks.html` | Logo studies. |
| `logo-orb.html` | The orb logo study. |

### lib/

| File | What it is |
|---|---|
| `lib/` | The app's logic, in small modules with tests. A module whose first line is `// page-safe` is also served to pages. |
| `lib/account-switch.js` | The next account for an orb whose account ran out, always for the same model, and how its chat comes along. |
| `lib/accounts.js` | Accounts as sign-in slots: the menu of yours and pooled ones, with their tags. |
| `lib/asks.js` | The asks waiting for Approve: what the guard's window shows, word for word, read for the phone, answered once from either side. |
| `lib/atomic.js` | Files that never end half written: JSON written through a temp file and a rename, and capped logs. |
| `lib/auth.js` | The checks every request to a loopback listener passes: its Host, no other site's Origin, the token and the body size. |
| `lib/bg-output.js` | Where a shell's command and output are kept, and where a background task's output file is. |
| `lib/board.js` | The team board, board.json, with one writer. |
| `lib/computer-actions.js` | Computer use's actions as the input helper's small steps, with pauses an app keeps up with, and Stop between any two of them. |
| `lib/computer-ask.js` | Computer use's Approve: a send or a spend waits as one ask, a line in the main orb's Needs you and the same ask on the phone, until Approve or Deny on either. |
| `lib/computer-capture.js` | Computer use's screenshot through Electron's desktopCapturer: a display at the model's size, or a region at its real pixels. |
| `lib/computer-helper.js` | The main process's side of the input helper: one hidden PowerShell process, started on the first request and again after it ends. |
| `lib/computer-input.ps1` | The input helper: the mouse and keys through SendInput, the control under a point through UI Automation, and the open windows, per-monitor DPI aware. |
| `lib/computer-keys.js` | The key tool's words as Windows virtual keys, and typed text split into the steps the helper sends. |
| `lib/computer-listener.js` | The loopback door computer use's MCP server calls, with each orb's own token. |
| `lib/computer-mcp.js` | Computer use's stdio MCP server: it lists the tools and takes every call to Covort over loopback. |
| `lib/computer-own.js` | What computer use never drives: Covort's own windows and the guard's open Approve windows. |
| `lib/computer-rules.js` | Computer use's tripwire: which clicks and keys send or spend and wait for Approve, and the line an Approve shows. |
| `lib/computer-run.js` | One computer-use call from an orb, from its arguments to its result, one acting call at a time. |
| `lib/computer-screen.js` | Computer use's screen geometry: displays numbered from 1, screenshot sizes, regions, and a pixel mapped back to the screen. |
| `lib/computer-tools.js` | Computer use's tools as Claude Code sees them, each call's arguments checked, and what a call gives back. |
| `lib/config.js` | This computer's own settings, config.json, with a default and a check for every key. |
| `lib/context-block.js` | The small capped block every orb is given about the other orbs and its main orb. |
| `lib/context-files.js` | What every orb is told, found where it lives for Settings, Context: your own files, the folders orbs work in, each workspace's shared files and Covort's own. |
| `lib/context-pack.js` | A workspace's context files found and checked (names, sizes, secrets, at most 40), and rendered as the whole pack, the capped section a workspace orb's rules end with, and the short digest. |
| `lib/context-text.js` | The words and text of Settings, Context: keys hidden, long files in parts, when a file changed, and the settings in words. |
| `lib/copy.js` | The copy rules for words a model wrote, applied where they are shown: no em dashes, no exclamation marks, no emoji. |
| `lib/device-rows.js` | The Devices rows in settings: this computer, and each teammate's computer online or offline. |
| `lib/doctor.js` | The start gate, and `npm run doctor`: what orbs need on this computer, each in one sentence. |
| `lib/doors.js` | The doors between pages and the shell: named, open only to the window kinds they list, and capped at 64 KB. |
| `lib/feed-keeper.js` | Each open orb's Plain feed for the status part: rebuilt after a restart, its turn summaries written, sent to its page. |
| `lib/feed-words.js` | The Plain feed's words: a step in a few past-tense words, a helper's label, a turn's summary, never code or a path. |
| `lib/git-sync.js` | The app's own copy of a workspace's private repo, kept in step with git without forcing anything. |
| `lib/github.js` | GitHub through the GitHub CLI's gh api only, with the person's own sign-in: gh found by its full path, names checked before a route, answers cleaned, a repo never deleted and no token ever asked for. |
| `lib/home.js` | What the Covort home shows: the main orb first, the running orbs as sub orbs, and the entries into Settings. |
| `lib/hook-checks.js` | A listed check's record: the commit and the working folder taken before the check runs. |
| `lib/hook-prewrite.js` | The gates before a write and before a prompt: Covort's own files wait for the guard, and another orb's work is held. |
| `lib/hook-ram.js` | The memory gate: new agents, builds and test runs wait while starting one would leave less free memory than this computer keeps, oldest first, and are refused after the longest wait. |
| `lib/hook-run.js` | What hook.js does: one event line per step, the shell files, the session and the checks. |
| `lib/hook-settings.js` | Claude Code's hook settings for orbs, generated at each start in exec form from where the app is. |
| `lib/hub-chat.js` | The main orb's chat log in hub.json, the messages waiting for its Claude Code to start, its brief and its Needs you lines as its page shows them. |
| `lib/join-guide.js` | How a person joins: Covort's own guide (docs/JOIN.md here), which is what Claude Code follows, and the JOIN.md in a workspace repo, which is for people to read and which no Claude Code follows; the one line the inviter sends, naming that guide at the inviter's full commit and the workspace repo; the Join line's words; and the Covort repos a Join line may offer. |
| `lib/launch.js` | The program, arguments, folder and clean environment an orb or the main orb starts with. |
| `lib/live-panel.js` | Live on screen: when an orb becomes a small panel in a corner while its agent drives the screen. |
| `lib/mailbox.js` | The mailbox in a workspace's private repo: each computer writes only its own folder and only public keys. |
| `lib/main-limit.js` | The main orb's usage limit: the account marked out, a switch now or one offered in Needs you, and the line going once a turn stops. |
| `lib/main-model.js` | The main orb's model: kept in its folder, switched from the chip beside its name by /model typed in, or by a restart on an account that has it. |
| `lib/main-session.js` | The main orb's Claude Code in a terminal joined to its chat log, its brief and its Plain feed: a message typed at once, or once it is ready. |
| `lib/main-term.js` | The main orb's one long-running Claude Code in a terminal: words typed as a paste once its session starts, its last output kept, a saved conversation resumed once. |
| `lib/main-watch.js` | What the main orb's Claude Code is doing, read from its own folder: its state, what it waits for, driving, its session, usage, prompts and answers. |
| `lib/memory-watch.js` | The memory guard's words and decisions in Covort: the level with its release line, when new work is held, the home's line, a held orb's sentence, Needs you once a spell, this computer's rule text and the Memory rows. |
| `lib/model-pick.js` | Which model a new orb runs, picked from what each model is good at among the connected ones. |
| `lib/model-switch.js` | The rules for switching an open orb's model: the menu, typed or restarted, held while it works, confirmed by the meter or "Set model to", and its number and status on the new model. |
| `lib/needs.js` | The Needs you list, saved to needs.json. |
| `lib/notes.js` | Saved notes in the private repo, one file per note, as docs/notes-format.md describes. |
| `lib/open-glass.js` | An open orb's look: dark glass with a thin edge and a soft glow in its own colour, the glow moving with a voice, and its state as a chip in the head row. |
| `lib/orb-frame.js` | An open orb's square or rectangle laid out from its window: the glass, the face, the corner grips and the drag. |
| `lib/orb-identity.js` | Each orb's own glass colour from a palette of 12 and its number among the orbs of its model, kept across restarts, and when a prompt is too vague to name an orb. |
| `lib/orb-keys.js` | What a key press in an orb does, from the shortcuts file and the dictation program's keys. |
| `lib/orb-look.js` | An orb's title under its glass, and how its state looks on its outline: mint breathing while it works, orange when it needs you. |
| `lib/orb-name.js` | An orb's name, project then current idea, numbered after its model while nothing names it, and when it changes. |
| `lib/orb-size.js` | An open orb's size as the shell changes it: a corner drag, and the menu's bigger, smaller and square. |
| `lib/overlap.js` | Whether another orb already touches what an orb is about to change. |
| `lib/parts.js` | Parts, the bus, and the tables of pages and routes that parts fill. |
| `lib/paths.js` | The tools and folders Covort needs, found on whatever computer it runs on. |
| `lib/personal-pack.js` | Personal context: your own Covort context files kept on this computer, their checks, and the "Only you" section every orb is given, with This computer and, outside a workspace, each workspace's digest. |
| `lib/phone-connect.js` | Connect your phone: which setup step the phone is on, and only the next one, as settings rows. |
| `lib/phone-file.js` | The file of paired phones, phone.json: each phone as a hash, the pairing code and the setup state, read and written in its own shape. |
| `lib/phone-auth.js` | Pairing a phone with a six-digit code, and each phone's own token, kept only as hashes. |
| `lib/phone-server.js` | The phone's own listener on 127.0.0.1, with its short list of routes and the route modules it adds, sharing one budget a device. |
| `lib/phone-mock.js` | A finished line's mock on the phone: its page and the files beside it, behind a key for that line only. |
| `lib/artifact-links.js` | Pages an orb made on claude.ai: the artifact links found in its answers and its terminal's output, each told once as a Needs you line, and the web links a phone may be given. |
| `lib/phone-orbs.js` | The phone's orb routes: an orb's Plain feed, and its terminal read-only, for your own orbs and the main orb only; a terminal stream opened with ?meter=1 also hears the status line's four facts as a meter event, sent only when they change. |
| `lib/phone-meter.js` | The phone's live status line facts: the model, tokens, effort and context from an orb's meter.json, live only for a meter this start of Claude Code reported, never money, limits, the model id or a path, the orb's folder found as the phone's uploads find it, and a reader that reads the file again only when its time or size changed and never one over 64 KB. |
| `lib/phone-voice.js` | The phone's microphone route: one part of a recording, 16 kHz mono WAV of at most 110 seconds and 4 MB, written down by LocalFlow's warm door or its slower start, with nothing kept on disk or in a log. |
| `lib/phone-uploads.js` | Photos and files from the phone: one file a post into your own orb's or the main orb's inbox under Covort's own name, checked by its first bytes (Office files with no macros or embedded objects), every refusal before the body is read, the terminal's paste of its path, the 30-minute expiry and the sweep. |
| `lib/phone-state.js` | The state the phone draws: your orbs and teammates' public views, the asks, Needs you lines with only the phone's buttons and the sheets they open, and the main orb's chat. |
| `lib/phone-remote.js` | The phone as a remote: Approve and Deny on an ask, and a message typed into one of your own orbs as its prompt, never while words wait unsent in its prompt at the computer. |
| `lib/phone-view.js` | What the phone says about its connection: Online, or Offline with when Covort was last seen. |
| `lib/remote-policy.js` | What a paired device may do with each Settings row: yes, read-only, computer only or never sent. One-way rows only add an ask or keep the visible Stop, and a row nobody decided is read-only. |
| `lib/remote-settings.js` | Settings, Commands and Context as a paired device sees them: each row with what the remote may do, keys masked and paths shown from the home folder, a change through the computer's own write (202 after 3 s), and the Context list without file paths with the reader cut to 64 KB. |
| `lib/remote-routes.js` | The remote's routes for the phone listener: Settings, Commands, Context, New orb, a download, an orb's model, account, Stop, Close and Start again, a teammate's orb, and the main orb's space, each behind another site refused, JSON only, limits per device, ids checked by shape, and ETag and 304. |
| `lib/remote-orbs.js` | The computer's orbs from a paired device: New orb's models and accounts, a new orb through the main orb's own open, a download, the model chip, the account pill, Stop, Close, Start again, the main orb's space, and Start my own and Suggest on a teammate's orb, each through the computer's own function. |
| `lib/remote-orbs-say.js` | The sentences lib/remote-orbs.js answers a paired device with. |
| `lib/remote-late.js` | A paired device's settings change that said Saving and then did not take: told once on the computer, and given back to that device in its next look at Settings for a minute. |
| `lib/remote-helper-routes.js` | The phone's helper routes: an open orb's helpers with Stop's own words, a helper's Stop or the whole orb's after its confirm, and a helper's newest output masked, never a teammate's or the main orb's. |
| `lib/qr.js` | A QR code for a short text, such as the phone page's address, drawn as an SVG path. |
| `lib/place.js` | Where an orb's window goes in each of its modes. |
| `lib/plain-feed.js` | An orb's Plain feed: what you asked, its steps, plan, background work, questions and summaries, folded from its event lines. |
| `lib/plain-model.js` | An orb's Plain face, built from its status and its meter. |
| `lib/redact.js` | Keeps secrets, paths and code out of anything that leaves the computer. |
| `lib/resize.js` | An open orb's glass resized from its corners, made bigger, smaller or square, and its size remembered. |
| `lib/restart-all.js` | Restart all terminals, its plan and its steps: one after another through the memory gate, a working terminal when its turn ends, the main orb's chat read from its own terminal, a lost chat named once, and Start again. |
| `lib/routes.js` | The loopback server's route table. |
| `lib/rules-file.js` | The rules files, style.md and hub.md, filled in from their placeholders. |
| `lib/sat-control.js` | A helper's Stop and the whole orb's, the rules the viewer window and the remote share: a queued TaskStop message or Esc, nothing typed while the orb waits on a menu or holds unsent words, the whole orb asked first and ended by its process tree, Resume, each helper as the remote lists it, and ctx.sats. |
| `lib/sat-sources.js` | Satellites from what Claude Code writes beside a session: task notes, Stop lists and workflow files. |
| `lib/satellite-model.js` | Every satellite as a water drop around its orb: its words, its colour and where it sits. |
| `lib/settings-model.js` | The settings page's data, in sections that parts add, each in one of five groups. |
| `lib/short-reply.js` | Whether a prompt is a short reply such as "yes", "go ahead" or "hi", which keeps the task an orb works on and so its title, and the words of its own a prompt says. |
| `lib/shortcuts.js` | The shortcuts file, and the key helper it writes for AutoHotkey. |
| `lib/slots.js` | Keeps the person's own Claude Code setup in every sign-in slot. |
| `lib/status.js` | An orb's hook lines folded into the status it publishes: its main agent, satellites, plan and state. |
| `lib/statusline.js` | Claude Code's status line command: saves the model, tokens, effort, Claude Code's own context percentage, cost and limits to meter.json when they change, and sets the file's time at every run, so a time at or after an orb's start means this start reported it. |
| `lib/step-words.js` | A tool call in plain words, from its name and the description the model gave it. |
| `lib/stop-now.js` | Whether a helper's Stop may type into its orb now: never while it waits on a menu or words wait unsent. |
| `lib/stop-plan.js` | How one helper is stopped through the orb's own Claude Code, or why it cannot be stopped alone. |
| `lib/suggest.js` | A teammate's suggestion, from their Suggest box to the owner's Needs you as From the teammate. |
| `lib/tail.js` | Reads only the new lines of a growing file, and only the end of a long log. |
| `lib/tailscale.js` | Publishes the phone listener in the person's tailnet with `tailscale serve`, never with funnel. |
| `lib/task-notes.js` | The task notes Claude Code writes in a session when a background task reports. |
| `lib/term-mask.js` | Secret-looking text in a terminal's output masked in place, so the phone's Terminal tab shows no key. |
| `lib/term-size.js` | Who sets each orb's terminal size, the computer or the paired phone showing it (the latest wins), the computer's own grid put back, and a phone's keys typed into your own orbs and the main orb only. |
| `lib/term-taps.js` | Each open orb's terminal output, kept and passed on read-only, for the phone's Terminal tab. |
| `lib/touching.js` | What an orb touches: a project and paths inside it, the same on every computer. |
| `lib/transcribe.js` | Holding an orb with the mouse: the recording becomes words with what this computer has, the running LocalFlow's warm door first. |
| `lib/transcript-text.js` | A sub-agent's transcript as read-only terminal lines. |
| `lib/usage.js` | Usage per model, from what Claude Code already reports. |
| `lib/viewer-drag.js` | A helper's viewer resized from its corners: what the page may say of a drag, the window's bounds from it, and the size the next one opens at. |
| `lib/voice-level.js` | The loudness math: the microphone's level each frame becomes a push on the water, or a gentle swell under reduced motion. |
| `lib/voice-meter.js` | The page side of talking: the microphone metered only while a window is talked into, and a hold's recording as PCM. |
| `lib/water-loop.js` | When an orb's frame loop runs, and the one step down it may take when frames are slow. |
| `lib/water.js` | Brady's water, ported expression for expression from his mock: a small orb's round drop, and an open orb's square of water on a rounded rectangle. |
| `lib/windows.js` | The one window factory: every window starts hidden, has no menu bar, and is never named after a program. |
| `lib/word-feed.js` | The main process's side of the word feed: the window the talk key talks into listens until the end. |
| `lib/workspace.js` | The workspace.json file in a workspace's private repo: its people, its ship gate and its checks. |
| `lib/ws-grants.js` | What Covort itself gave each GitHub login in a workspace, kept on this computer only in `<data>/workspaces/<id>/grants.json`: Remove takes back only what is there, never what a workspace.json lists. |
| `lib/ws-join.js` | The pure half of Join: the Needs you line naming who invited and which account owns the Covort repo, the refusals before any change, the config entry Join sets and puts back, the member it adds once, and its notices. |
| `lib/remove-tree.js` | Removes a folder whole, read-only git files included, which Windows otherwise refuses to delete. |
| `lib/ws-seed.js` | A new workspace's private Covort repo: the files it starts with, its code repos as projects, and the seed that adds only the missing ones on main, never forced. |
| `lib/ws-team.js` | Who reaches a workspace's repos, as data: the code repos typed, the Covort repo Create aims at, invites and members kept in workspace.json, what Remove takes back, and the Workspace team rows before and after the workspace part's own. |

### parts/

| File | What it is |
|---|---|
| `parts/` | Parts add to the app through ctx instead of editing main.js, and start in name order. |
| `parts/.gitkeep` | Keeps the folder in git. |
| `parts/20-status.js` | The status part: every orb's status, its satellites, its Plain feed, Needs you lines, the board and the context block. |
| `parts/30-accounts.js` | Each orb's account, usage per model, and the offer of the next account when one runs out. |
| `parts/35-views.js` | The orb face: links that open in the browser, Plain or Terminal, and the satellite drops. |
| `parts/36-viewer.js` | The viewer windows: a helper's Plain, Terminal and Stop, resized from its corners, and teammates' orbs with Suggest and Start mine. |
| `parts/40-sync.js` | Workspaces: the private repo kept in step, the mailbox, teammates' orbs and the ship gate. |
| `parts/42-workspace-context.js` | Workspace context: each workspace's know-how files, Add and Remove through the sync, pending files moved on Connect, the pack and digest kept current, and one notice per teammate change. |
| `parts/44-workspace-team.js` | Settings > Workspace: Code repos, Create (the private Covort repo made, seeded with the team's files and connected), Invite with the line to send, Remove and New workspace, through gh with the person's own sign-in, at the computer only. |
| `parts/45-memory.js` | The memory guard in the app: free memory read every 2 seconds, ctx.memory, held orb starts let go one by one, Let them run now, an orb's waiting line, Needs you and Settings > Preferences > Memory. |
| `parts/46-workspace-join.js` | Join in Needs you: the Covort repos this person was invited to or already reaches become one line each, and Join accepts, connects and adds them as a member, on the computer only. |
| `parts/60-phone.js` | The phone: its listener with the remote's routes, its place in the tailnet, Connect your phone, pairing, and the asks it shows. |
| `parts/62-artifacts.js` | Pages orbs make on claude.ai reach Needs you: every orb's terminal, the main orb's and the answers on the board are watched for artifact links. |
| `parts/65-devices.js` | Devices in settings: this computer, and teammates' computers from the workspace mailbox. |
| `parts/70-settings.js` | The settings page, its sections, the door that opens it at a section, and the keys. |
| `parts/72-context.js` | Settings, Context: the doors that list what every orb is told, read a file in parts, and open it or its folder, for the settings page only. |
| `parts/73-personal.js` | Personal context reaching every orb: the two rules values, a personal orb's own rules file at its start, and the rules written again when the pack changes. |
| `parts/75-models.js` | Which models can run here now, the picker's routes, and the main orb's model picking. |
| `parts/77-model.js` | An open orb's model switched from its chip: the doors orb.models and orb.switchModel, the switch held, typed, confirmed or restarted, and the orb's records following it. |
| `parts/78-restart.js` | Restart all terminals: the main orb's doors restart.plan, restart.run and restart.state, every own orb and the main orb restarted with --resume, models.json read again first, Needs you's Start again, and a paired device's Settings row. |
| `parts/80-live.js` | Live on screen: the orb becomes a panel in a corner while its agent drives the screen. |
| `parts/82-computer.js` | Computer use: every orb's Claude Code gets the computer server, its calls run as that orb, and Stop halts them. |
| `parts/85-home.js` | The Covort home's doors: its state, bringing the main orb or a sub orb forward, Settings at a section, and Home. |

### web/

| File | What it is |
|---|---|
| `web/` | Scripts and files the pages load. |
| `web/context-page.js` | Settings, Context, drawn from data: each group of files, and a file opened in place with Open in editor and Show in folder. |
| `web/grow.js` | A message box that grows with its words from one line to 40 percent of the visible height, then scrolls inside (the boxes marked data-grow, such as the New orb first message); Enter sends with a keyboard, Return makes a new line on a phone. The phone's Plain box and Covort's box in the terminal grow through web/phone-compose.js, which takes its Enter rule and its height rule from here. |
| `web/phone-compose.js` | The phone's one message box, Plain's and Covort's box in the terminal alike: one rounded box with the + inside at the left and the microphone inside at the right, one row when empty, the words on their own full-width line above the +, the microphone and send from the first non-space character, growing to six lines or what 40 percent of its frame leaves, then scrolling inside; both boxes' look from one rule list filled with each box's names, the focus drawn on the box's own edge, one press rule (a press around the words never moves the focus, a first touch on the words focuses them without scrolling, turned off for the page's life if iOS refuses that focus), and Plain's wiring in a page: the shape set before any frame, dictated words moved in at the caret, hardware Enter sends, and a box filled while hidden fitted the moment it shows. |
| `web/hub-needs.js` | The main orb's Needs you tab: its lines and buttons, an answer typed in place, Approve's wake, the count on the tab and the Live bar's words. |
| `web/hub-restart.js` | Restart all terminals on the main orb's window: the button beside Hide, and the sheet that asks first with the count, then shows each terminal restarting, restarted, waiting for its turn or for memory, or in Needs you. |
| `web/hub-term.js` | The main orb's Terminal tab, its real Claude Code drawn over the hub doors, its keys, and the rules for which tab shows. |
| `web/orb-account.js` | The open orb's account pill and its menu of accounts, wired to the orb's page. |
| `web/orb-model.js` | The model chip after an orb's name, and the main orb's, with its menu of models in their own colours. |
| `web/phone.js` | The phone page, drawn from the state its route gives; at boot it wires the one message box (web/phone-compose.js), a box drawn again gets its words back with their shape and height in the same task, and its sender empties and refills the boxes through the same module. |
| `web/phone-sw.js` | The phone page's service worker: the page opens and says Offline even when the computer is away, and a page too old to reload itself is reloaded once, when nobody can be typing in it. |
| `web/phone-sheet.js` | The phone's sheets: an orb's and the main orb's, with their Plain and Terminal tabs, the Plain message box drawn as Covort's box in the terminal (the words, the + and the microphone with send inside one rounded box, in web/phone-compose.js's classes), and the sender that empties a box after a send and gives words back to it. |
| `web/phone-keys.js` | The phone terminal's keys: typing straight in through xterm's own box (each change sent once, predictive bar and IME included), the picker keys kept only for a key wait whose picker cannot be read, the microphone's paste with no Enter, and the sender that posts keys in order, with posts that go alone, never merged, and a finish that lets a send outlive its view. |
| `web/phone-voice.js` | The microphone in every phone and remote message box: it records after a tap, shows the level and timer with Stop and Cancel, turns the sound into 16 kHz WAV parts, and puts the words at the cursor, not sent. |
| `web/phone-term.js` | The phone's Terminal tab: an orb's real terminal, live. On a touch screen Claude Code's transcript down to its last line in one dark frame with Covort's own box at its foot (the + and the microphone inside it) and the status line's model, tokens, effort and context under it, Claude Code's own box and all under it hidden, the room's rows claimed with those hidden rows and a part row counted, so neither the box growing nor the keyboard opening and closing redraws the terminal (while the keyboard is up the room and the columns from before it are kept, and a claim on its way changes nothing on screen until Claude Code redraws); on a paired computer the grid at 12 px typed straight into xterm with the + and the microphone in its dock; a key wait, or a picker on screen nobody reported, showing the whole terminal and answered by a tap or a swipe in it. |
| `web/phone-viewport.js` | The visible part of the phone's screen: the visual viewport's height and top, the keyboard's height and whether it is open or up (which the terminal asks), a short visible part, and the home bar's height. A focus in either box places the page at the keyboard's height and holds it until the keyboard reaches it, and a page at rest short of the window by 40 px or less is the window. The page is followed every frame while it settles, a sheet that must never scroll is put back to its top, the keyboard's height is kept across launches only once it is at rest under a field and dropped when no keyboard comes to a focus placed at it, and the home's scroll is kept while its terminal holds the keyboard. |
| `web/phone-term-text.js` | The phone terminal's words as a selectable layer over xterm's rows: highlight and copy like normal, frozen while a selection is open, Copy all (never the rows Covort's box hides), a finger scroll xterm follows and output never pulls back, links for web addresses across wrapped rows and Claude Code's OSC 8 links, the one blinking caret while Claude Code hides its cursor on a paired computer, the rows from a line on drawn empty while the crop is on, and the geometry, row pitch, scroll and each placing the crop reads, with the line it rested on put back after a remount. |
| `web/phone-term-pick.js` | A key wait answered in the phone's terminal itself: the picker read from the screen (a no-break space read as a space, a footer that names esc in either case, and a numbered picker above a prompt row that is still drawn, though a tap answers only the lowest pointer's), what a tap on a row sends, the swipe right that is Esc, and the hint the first three waits show. |
| `web/phone-term-look.js` | The phone terminal's look: the text layer, the caret, a paired computer's dock above the layer with the + and the microphone, Copy all, the picker keys kept for a wait whose picker cannot be read, output selected in the system's own colour and the frame a layer of its own under the sheet's menus; on a touch screen the frame in the terminal's own look around the transcript, Covort's box and the status line, the box's scroll bar hidden, the terminal's top row fading into the frame's top edge (a band the frame draws outside the scroller, none on a short visible part, where the last line may be the only one), the crop's cover, Copy all at the bottom left and the wait's note as a card over the terminal's top. |
| `web/phone-term-box.js` | Claude Code's screen read for the phone terminal: its input box (the 2.1.358 rules with a no-break space after the mark, or the old rounded box), its mark and own words, how much of the screen's foot Covort may hide under its own box, the slash menu above the box or under it with names a tap may type, the gap a draft needs after Claude Code's own words, and whether Covort's typing mirrors a slash command or bash mode live. |
| `web/phone-term-field.js` | Covort's typing in its own box in the phone terminal on a touch screen: words sent on Return or the send arrow as one paste and then Enter alone, joined to Claude Code's own words with the gap they need, those words shown as a grey line (bash mode alone as "!"), slash commands and bash mode live from the person's own edits with menu rows tapped by item, key waits with the draft set aside, hardware keys, a send that outlives its view (words it was refused come back in that orb's next field), and the microphone's words that never move the terminal. |
| `web/phone-term-compose.js` | Covort's own box at the foot of the phone terminal on a touch screen, in place of Claude Code's input box: the one message box of web/phone-compose.js inside the terminal's frame (the + and the microphone inside it, one row when empty and the words on their own line at its top from the first letter, six lines at most or what 40 percent of the terminal's frame leaves, iOS's own blue caret and selection, the focus on its own edge, the shared press rule), with what only the terminal's box has: Claude Code's own words as a read-only grey line, the older shape's commands list above it, the voice note, and dimmed in place during a key wait without moving. |
| `web/phone-term-status.js` | The phone terminal's status line under Covort's box: the model, tokens, effort and context on one line from the stream's meter event, the off sentence, empty at its height when nothing is true, dimmed while the stream is broken, and heard as sentences on demand. |
| `web/phone-term-crop.js` | The phone terminal on a touch screen hides Claude Code's own input box and everything under it: it reads the screen once a frame, rests the box so the last row with words above Claude Code's box (its top edge when the transcript reaches it) sits at the terminal's visible bottom, by xterm's drawn row height and never by the text layer's scroll, with a cover over the hidden rows where xterm draws them (drawnTop; nothing there can be touched, selected or copied), takes it off at once for a key wait and 300 ms after the first look that lost the box (missedAt), reads a kept crop's row again from the screen so a box redrawn in pieces or moved by xterm's own reflow never has words under its cover (keptFrom), starts a screen wait for a picker nobody reported while Claude Code's box is gone (never for the transcript above a box nor for Sam's past messages), gives the rows a tap may read a picker from, and moves the hidden rows under the room with the foot Claude Code draws. |
| `web/phone-term-size.js` | The phone terminal's sizes: the font that fits the computer's columns, the rows drawn for a grid the computer holds, the grid a phone takes at 12 px with hidden rows under the room and a part row counted on a touch screen (fill), the room measured as if Covort's box were at rest and no note showed, a row count kept through layout's fractions of a pixel, whether the keyboard is up (keyboardOf: the page's viewport first, else the visual viewport; a hardware keyboard's bar and any shortness while a field has the focus count as up, a zoom never), the room and columns a claim is made from while it is up (heldClaim, so the keyboard never makes Claude Code draw again), one row as drawn, the visual viewport's height for the page, and the watch that fits again. |
| `web/phone-attach.js` | The + in the phone's message boxes and terminal: one hidden file input, photos made ready on the phone (2048 px JPEG, HEIC converted), one upload at a time with progress, chips with Remove and Try again, and the terminal's ring and line. |
| `web/phone-main.js` | The main orb on the phone's home: its own Plain and Terminal tabs right there, and the drop of water that jiggles while an orb works. |
| `web/phone-update.js` | The phone keeping itself current: it reloads once for a new shell when no words would be lost, and looks for one when it comes back. |
| `web/phone-needs.js` | Needs you on the phone: the most relevant line on the home with See more, which opens the full Needs you page listing every ask and line with the same buttons; See his orb and Open orb open that orb's sheet here. |
| `web/phone-drops.js` | The phone's orbs row: each orb's water drop in its own glass with its name and count, the working ones moving every frame. |
| `web/phone-nav.js` | The remote's navigation: the Settings button, the New tile, the remote's own sheets and the Needs you page with an address each, two panes on a wide screen, and the hand-off to the Settings, New orb, orb tools and helpers modules. |
| `web/phone-nav-look.js` | The look of the remote's navigation: the Settings button, the New tile's ring, and from 760 px two panes with the orbs as a list. The docked Terminal sheet and the docked main orb never scroll, hold the visible part with the keyboard up and keep their heads still; on a short pane the status line steps aside, and the main orb's head gives up the margin under it. |
| `web/phone-settings.js` | Settings on the remote: the computer's five groups from the settings route, each row drawn by kind, changed through it, read-only and computer-only rows with their reason, one-way rows greyed, confirms in place. |
| `web/phone-settings-look.js` | The look of Settings on the remote: its title, Close and groups staying put over the status bar while the rows scroll, each kind of row, and the groups as a list down the left when wide. |
| `web/phone-context.js` | Context on the remote: what every orb is told and a file read in parts as plain text with keys hidden, the Commands list, and the remote's small kit. |
| `web/phone-new.js` | New orb on the remote: every model with its word and cost, a download asked first, Joins, the account, the first message (its focus drawn on the row's own edge) and Start, and the remote's request kit. |
| `web/phone-model-chip.js` | The model chip and its menu, shared by an orb's sheet and the phone's home: the main orb's chip beside its name and each own orb's model under its name in the orbs row, a press away from the same menu, saying Switching to until a switch is done. |
| `web/phone-orb-tools.js` | An orb's controls on the remote: the model chip beside its name in the sheet's bar, then under it the account pill, Stop, Start again and Close; the main orb's chip, Stop and space; and a teammate's Suggest and Start my own. |
| `web/phone-helpers.js` | The remote's helpers sheet: each helper's kind, running or done, minutes and step, Stop with its words and what can be stopped instead, the whole orb's confirm and Resume, a helper's output read only in its colours, and the way in from an orb's sheet. |
| `web/phone.webmanifest` | What the phone needs to add the page to its home screen. |
| `web/phone-icon-180.png` | The phone's home screen icon. |
| `web/plain.js` | An orb's Plain face, drawn from data. |
| `web/plain-feed.js` | The Plain feed drawn from data, kept in an orb's page as a history that follows its newest line, with the drop that jiggles while it works. |
| `web/jump.js` | Jump to the newest line: the round button at the bottom right of a feed or a terminal scrolled up, with a dot for new output, and its smooth glide back. |
| `web/satellites.js` | The satellite drops' water, and a button over each drop, so it can be clicked and found by a screen reader. |
| `web/settings.js` | The settings page and the Commands list, drawn from data. |
| `web/viewer.js` | The viewer, the orb's account menu and the Live panel, drawn from data. |

### Tests and checks

| File | What it is |
|---|---|
| `test/` | The `node --test` files, one or more per module, named after what they test. |
| `test/account-switch.test.js` | The next account for the same model, and the chat carried over. |
| `test/accounts-part.test.js` | The accounts part and accounts.ps1. |
| `test/accounts-slots.test.js` | The account menu, its tags, and the slot folders. |
| `test/asks.test.js` | The asks waiting for Approve: listed, answered once, raised and swept, and what the phone sees of each. |
| `test/atomic-config.test.js` | Files that never end half written, and the per-computer config. |
| `test/board.test.js` | The team board. |
| `test/computer-actions.test.js` | Computer use's actions as small steps, and Stop between them. |
| `test/computer-ask.test.js` | Computer use's Approve lines in Needs you, and the same ask on the phone decided from either side. |
| `test/computer-capture.test.js` | The screenshot through a stand-in for Electron, and what is Covort's own. |
| `test/computer-guard.test.js` | The guard lets the computer tools pass and still asks for other screen tools. |
| `test/computer-helper.test.js` | The input helper, with a stand-in and the real one in its dry mode. |
| `test/computer-keys.test.js` | Keys and typed text for the input helper. |
| `test/computer-listener.test.js` | The loopback door computer use's server calls. |
| `test/computer-mcp.test.js` | Computer use's MCP server and the script Claude Code starts. |
| `test/computer-part.test.js` | The computer-use part on a fake ctx. |
| `test/computer-rules.test.js` | Which clicks and keys wait for Approve, and the line an Approve shows. |
| `test/computer-run.test.js` | One computer-use call, from its arguments to its result. |
| `test/computer-screen.test.js` | Displays, screenshot sizes, regions and the mapping back to the screen. |
| `test/computer-seams.test.js` | Where computer use joins launch, main.js, the main orb, the Live part and the main orb's page. |
| `test/computer-tools.test.js` | The computer tools' schemas, their arguments and their results. |
| `test/context-overlap.test.js` | The context block, and who else touches what an orb changes. |
| `test/context-block.test.js` | The line that tells a running orb its workspace's context changed, kept under the block's cap. |
| `test/context-files.test.js` | What every orb is told, found on a made-up computer in a temp folder. |
| `test/context-pack.test.js` | Context files found, checked and rendered as the pack, the section cut at a file or heading boundary, and the digest. |
| `test/context-page.test.js` | Settings, Context drawn from data, its clicks, and its place in the settings page. |
| `test/context-part.test.js` | The context doors: open only to the settings page, keys hidden, nothing logged, nothing opened in the self-check. |
| `test/context-doors.test.js` | The doors that add context: settings page only, pieces under the door's limit, refusals of type, size and secrets, only your own files removed, no dialog or folder in the self-check. |
| `test/context-layers.test.js` | The two layers of context in the list: This computer, your own files and digests, each person's workspace files with their dot, files kept until the repo is connected, and what Covort adds. |
| `test/context-page-add.test.js` | Settings, Context adding: the three buttons, the Paste box kept through redraws and sent in pieces, and Remove asked once more. |
| `test/context-text.test.js` | Keys hidden from a line, long files in parts, times and sizes in words, and the settings in words. |
| `test/ctx-integration.test.js` | Both layers of context and the memory gate end to end in one temp data folder: Settings adding through the real workspace part, the rules files a Restomo orb, a personal orb and the main orb are given, and an Agent call held by the generated precheck. |
| `test/copy.test.js` | Every string the app shows keeps the copy rule. |
| `test/doctor.test.js` | The start gate and npm run doctor. |
| `test/fake-claude.test.js` | The fake Claude Code: its hooks, tool calls, files and terminal titles. |
| `test/fake-claude-model.test.js` | The fake Claude Code's /model: it moves to the model, says Set model to, and runs its status line on it. |
| `test/feed-keeper.test.js` | The Plain feed kept by the status part: sent to the page, its summaries written, and the same after a restart. |
| `test/feed-words.test.js` | The Plain feed's words: steps in the past, labels, summaries and the measurement line. |
| `test/finish.test.js` | The fonts and the state colours every surface shares. |
| `test/git-sync.test.js` | The workspace repo kept in step. |
| `test/github.test.js` | The GitHub door on a stand-in gh: every status, header and refusal sentence, the scope check, the name checks, the calls Covort never makes and the dropped environment. |
| `test/guard-asks.test.js` | The guard's asks on the phone: written while its window is open, closed by the phone's answer, run without a window. |
| `test/guard-main-orb.test.js` | Any Approve window ends the main orb's driving lease in its own folder too, and leaves the rest of that folder alone. |
| `test/guard.test.js` | The Approve guard, run without a window. |
| `test/home-model.test.js` | What the Covort home shows, and how it opens Settings at a section. |
| `test/home-page.test.js` | The Covort home's page and the main orb's name and Home button, read as text. |
| `test/home-part.test.js` | The Covort home's doors and the changes that tell it to read again. |
| `test/home-shell.test.js` | The Covort home opens at the start, comes back from the tray, and only steps aside when a model is picked. |
| `test/hook-e2e.test.js` | The generated hook settings played through the fake Claude Code, end to end. |
| `test/hook-main-brief.test.js` | The main orb's brief printed by the hook when it changed and again after compact, resume or clear, never to a sub orb, and a bad brief told without blocking the prompt. |
| `test/hook-ram.test.js` | The memory gate: its defaults, which steps wait, eight hooks at once against made-up free memory, the refusal, and its bench. |
| `test/hook-run.test.js` | What hook.js writes for each step, and the prewrite gate. |
| `test/hook-settings.test.js` | The generated hook settings. |
| `test/hub-page.test.js` | The main orb's page: its three tabs, a box per tab, words that go in at once, Plain's whole answers and Earlier, and its look. |
| `test/hub-restart-page.test.js` | The main orb's Restart all button and its sheet on a stand-in DOM: the confirm's count, the run as it goes, Cancel, Esc and a press elsewhere, and hub.html wiring it without a line more. |
| `test/hub-screen-page.test.js` | The main orb's Needs you list and its Live bar: Approve's wake, the count on the tab, and See it and Stop. |
| `test/hub-term-page.test.js` | The main orb's Terminal tab and its tab rules, drawn by a stand-in xterm over stand-in doors. |
| `test/join-guide.test.js` | Covort's own guide and a workspace repo's JOIN.md for people word for word, the one line to send pinned to a full commit, the Join line's words and which Covort repos it offers. |
| `test/launch.hub-fake.js` | Loads hub.js under plain Node for launch.test.js. |
| `test/launch.spawn-check.js` | Runs one program in a real terminal for launch.test.js. |
| `test/launch.test.js` | How an orb and the main orb start. |
| `test/launchers.test.js` | The launchers find their own folder, and the watchdog's -Plan only looks. |
| `test/live-panel.test.js` | Live on screen. |
| `test/mailbox-suggest.test.js` | The mailbox and suggestions between teammates. |
| `test/main-limit.test.js` | The main orb's usage limit, with the same words as before. |
| `test/main-model.test.js` | The main orb's model on a stand-in session: typed, held, confirmed, given up, a restart, kept in its folder and followed. |
| `test/main-orb-limit.test.js` | The main orb's account and usage limit: the line in Needs you, a switch, and going on where it left off. |
| `test/main-orb-logic.test.js` | The main orb's chat, the messages waiting for its Claude Code, its brief and model picking, without Electron. |
| `test/main-orb-model.test.js` | The main orb's model chip behind hub.js: /model typed in, held while it works, confirmed, kept for its next start, and a restart on another account. |
| `test/main-orb-models.test.js` | The models part beside the main orb, and hubctl.js. |
| `test/main-orb-part.test.js` | The main orb in the shell. |
| `test/main-orb-remote.test.js` | The main orb's ctx.hub for the remote: open on a picked account answering the new orb's id, hubctl's open never choosing an account, and stop, models, switchModel, setSpace and press as the doors' own functions. |
| `test/main-orb-phone.test.js` | The main orb and the phone meet on the chat: the phone's message goes in at once. |
| `test/main-orb-screen.test.js` | The main orb driving the screen: its bar with Stop and its Approve shown whole. |
| `test/main-orb-size.test.js` | The main orb's square, resized from its corners. |
| `test/main-orb-term.test.js` | The main orb's Claude Code in a terminal: messages typed at once, its brief, Stop, driving, its Terminal and Plain doors, and a quit. |
| `test/main-session.test.js` | The main orb's session on a fake terminal: typing, waiting for a key, answers and who sent each into its chat and feed, and nothing lost. |
| `test/main-session-stop.test.js` | The main orb's Stop as one Esc a turn, typing held behind a key or menu, a refused restart, a lost conversation and a message's space. |
| `test/main-term-held.test.js` | The main orb's terminal holding its paste and Enter while Claude Code waits for a key, words typed first, and a refused restart. |
| `test/main-term-start.test.js` | The main orb's terminal starting, resuming once, ending, stopping and restarting, on a fake terminal. |
| `test/main-term.test.js` | The main orb's terminal: words typed as a paste with Enter, keys, size and the output kept, on a fake terminal. |
| `test/main-watch-turn-end.test.js` | How the main orb's watch ends a turn: a person's Esc, a long quiet turn, and an answer that reaches the transcript late. |
| `test/main-watch.test.js` | What the main orb is doing, read from its hook lines, its transcript, session.json and meter.json. |
| `test/memory-home.test.js` | The home's low memory line, its refresh on the bus, and Let them run now. |
| `test/memory-hub.test.js` | The main orb's start and tell to an orb whose start waits for free memory. |
| `test/memory-main.test.js` | How main.js holds a fresh start while memory is low: the words kept, Enter starting it anyway, restarts never waiting, a stop calling it off. |
| `test/memory-part.test.js` | The memory part on a fake ctx and a stand-in gate: the sample, admitting and holding orb starts, one by one, Let them run now, Needs you, the orb's line and Settings. |
| `test/memory-phone.test.js` | The phone's home line while memory is low, read-only. |
| `test/memory-remote.test.js` | A paired device and the memory guard: the phone's read-only line, the hold that may go on but never off, no route that lets held work run, and Start again leaving a held orb held. |
| `test/memory-plain.test.js` | Plain's foot while a step waits for free memory: the one sentence beside the drop. |
| `test/memory-watch.test.js` | The memory guard's level, home line, held sentence, Needs you timing, rule text and Settings rows. |
| `test/model-part.test.js` | An open orb's model switched from its chip on a fake ctx: typed, held, confirmed, given up, restarted on an account that has it, fresh after a lost chat, and followed. |
| `test/model-switch.test.js` | The rules for switching an open orb's model: the menu, typed or restarted, held, the words typed, what confirms it, and the status on the new model. |
| `test/needs.test.js` | The Needs you list. |
| `test/artifact-links.test.js` | Artifact links found in answers and terminal output, split, coloured or wrapped, each new one once, the Needs you line it makes, and the links a phone may get. |
| `test/artifacts-part.test.js` | The artifacts part: it watches every orb's terminal, the main orb's and the board's answers, keeps what it told in the app's data folder, and stops at quit. |
| `test/hub-needs-artifacts.test.js` | The computer's Needs you for a page an orb made: Open through the link door, Done as Dismiss, and a mock's Open named by what it is. |
| `test/orb-frame.test.js` | An open orb's square or rectangle laid out from its window, its corner grips and its drag. |
| `test/orb-identity.test.js` | The palette measured in OKLab, the lowest free colour and number, and which prompts are too vague to name an orb. |
| `test/orb-identity-part.test.js` | An orb's colour and number in status.json, its events, the board and the main orb's list, its numbered name, and a restored orb named again. |
| `test/orb-answer.test.js` | An answer never names an orb, with every line built as the real hooks build it, and a new request after a question still moves it on. |
| `test/orb-look.test.js` | An orb's title, and the look of each state on its outline. |
| `test/open-glass.test.js` | An open orb's edge and glow in its own colour, the glow's breath and voice, its state chip and its head row's name. |
| `test/orb-account-page.test.js` | The open orb's account pill and menu on a made-up page: the doors asked, a switch, and the menu closed. |
| `test/orb-model-page.test.js` | The model chip and its menu on a made-up page: the doors asked, a pick, the model event, keys, and the menu closed. |
| `test/orb-resize.test.js` | An open orb resized from a corner and from its menu, and its size remembered. |
| `test/orb-size.test.js` | An open orb's corner drag and size items, with a made-up window. |
| `test/no-secrets.test.js` | No keys, tokens, emails or real ids in any tracked file. |
| `test/no-user-paths.test.js` | No user folder path in any tracked file. |
| `test/paths.test.js` | Tools and folders found on any computer. |
| `test/phone-colors.test.js` | Every orb on the phone in its own colour, its asks too, a teammate's with its owner's name, and an Approve never listed twice. |
| `test/phone-connect.test.js` | Connect your phone: each step from what Tailscale says, the QR code row, and the part's buttons. |
| `test/phone-icon.test.js` | The phone's home-screen icon: the Covort c with its orange orb, at the 180 by 180 iOS asks for. |
| `test/phone-offline.test.js` | The phone when the computer cannot be reached. |
| `test/phone-server.test.js` | The phone's listener, its part and its page. |
| `test/phone-remote.test.js` | The phone as a remote: Approve and Deny on the phone, and a message to one of your orbs. |
| `test/phone-orbs.test.js` | The phone's orb routes: the feed, the terminal stream, and every phone, site and teammate they refuse. |
| `test/phone-term-meter.test.js` | The terminal stream's meter event: only with ?meter=1, after the replay and its wait, on started and exit, on bus events, at every watch and at most every 300 ms of data, only when it changed, the main orb, a teammate refused, a resync resending, and nothing after a stream ends. |
| `test/phone-meter.test.js` | The phone meter: the four facts from meter.json, every reason for none, freshness against the start, the whitelist, the status line's two off causes agreeing with the generated settings, the orb's folder, and the reader reading again only on a changed stamp and never keeping a failed read. |
| `test/phone-orbs-links.test.js` | Your own orbs' answers reach the phone with their web links, a real artifact link survives the secret checks, and a file, a secret or a script never leaves. |
| `test/phone-mock-files.test.js` | Pictures and PDFs an orb writes open from a finished line under the mock's folder and size rules, and each mock says what it is. |
| `test/phone-needs-artifacts.test.js` | The phone's Needs you for a page an orb made: Open in a new tab and Done, and a picture or a PDF opened at its keyed address in a new tab. |
| `test/phone-state-artifacts.test.js` | The phone's state for artifacts: an artifact line's link and Done, a picture or PDF mock named, and a chat message with an artifact link kept. |
| `test/phone-orb-keys.test.js` | A phone's keys and size for a terminal: your own orbs and the main orb only, and every teammate, site, flood and stopped orb refused. |
| `test/phone-keys.test.js` | The phone terminal's keys: typing through xterm's box with the events a phone sends (letters, the predictive bar, an IME, Backspace in an empty box), the picker keys, the paste and the ordered sender. |
| `test/phone-voice.test.js` | The phone microphone's sound: the resampler keeping a tone whole and dropping what is above 8 kHz, the WAV header byte for byte, parts of 110 seconds, the words at the cursor and its sentences. |
| `test/phone-voice-page.test.js` | The phone microphone on a page: the mic before each send button, the audio started in the tap, Stop, Cancel, a hidden page, parts in order, the words at the cursor, and what it says when it cannot. |
| `test/phone-voice-route.test.js` | The phone microphone's route: the warm door, then the slower start from a temp file that is gone after, and every refusal: another site, not a WAV, too large or long, too often, two at once, and no paired phone. |
| `test/phone-sheet.test.js` | The phone's sheets with their Plain and Terminal tabs, and the feed kept fresh. |
| `test/phone-tabs.test.js` | The phone page with the main orb's row, its tabs and its words. |
| `test/phone-term.test.js` | The phone's Terminal tab: the grid it takes at 12 px, typing straight in, a key wait answered in the terminal and its safety-net keys, the + and Copy all, the caret, the microphone's paste, its links, a grid the computer holds fitted by font size, and what it says when it cannot show. |
| `test/phone-term-wait.test.js` | The terminal stream's wait event: what an orb waits for that only a key answers (keys, a picker, the main orb's sign-in), said after the replay and when it changes. |
| `test/phone-term-page.test.js` | The phone page with its terminal: a slash command from Plain opens that orb's Terminal on the home and a sheet, and words in a terminal's box survive a reload. |
| `test/phone-main.test.js` | The main orb on the phone's home: its tabs, its Plain mid-turn with the drop and no status words, and the drop itself. |
| `test/phone-send.test.js` | A message from the phone shows at once, is replaced by its real line, keeps its words when it fails; a slash command runs and Terminal shows. |
| `test/phone-update.test.js` | The phone reloading once for a new shell, never over held words and never in a loop, and what comes back after. |
| `test/phone-needs.test.js` | Needs you on the phone, drawn and pressed, the remote's new buttons, and See his orb and Open orb opening a sheet. |
| `test/px-model-chip.test.js` | The model chip and its menu: Model and the model's name, Switching to while a switch is on its way, the home's menus, picks through the model route, and nothing for a teammate's orb. |
| `test/px-home-models.test.js` | The phone's home with the remote: the main orb's chip beside its name and each own orb's model in the orbs row opening the same menu without the sheet. |
| `test/px-needs.test.js` | Needs you on the phone shows its most relevant line and See more, which opens the full Needs you page, closing by itself once nothing is left. |
| `test/px-int.test.js` | Where the PX packages meet: Start again on an orb Restart all could not resume, an opus orb back on Opus 5.6, the main orb's unsent words holding its restart, a model switch held while the picker keys show, and the Needs you page's address. |
| `test/py-int.test.js` | Where the PY packages meet: the five new modules in the page, the listener's shell and the service worker's, no picker keys or xterm scroll bar left in phone.html, one LEAD settling a line with files by the words the computer typed, send hidden in the box's row shape with no chip and shown with one, the map and the line caps. |
| `test/py-composer.test.js` | The phone's message box as Covort's box in the terminal across the bottom: its markup and shared look, a message that waits for its files and carries their ids, its line with its file count, and the reload held while files go. |
| `test/py-viewport.test.js` | The visible part of the phone's screen: the iOS 26 offset, the keyboard's threshold, its height kept per orientation once at rest under a box, the bar placed ahead on a focus and held until the keyboard reaches it, the look again after a focusout, and the home bar's height. |
| `test/py-term-text.test.js` | The phone terminal's text layer: cells and letter spacing, the line diff, trimming at the cap, the alternate screen, freeze and snapshot, held grid claims, Copy all, links found across wrapped rows and OSC 8 links (whole address on each piece, no name before the host, a page of their own), a finger never pulled back, and the cut that draws the rows Covort's box hides as empty and leaves them out of Copy all. |
| `test/py-term-pick.test.js` | The picker read from the phone terminal's screen in Claude Code's shapes, what a tap sends, the swipe right and the hint count. |
| `test/pz-term-box.test.js` | Claude Code's input line read from made-up screens: both line shapes, the marks, placeholder and caret, words on two rows, the slash menu under the box, and when Covort's typing goes live and what it sends. |
| `test/pz-term-field.test.js` | Covort's typing kept from the earlier round, now on Covort's own box: words kept in the box until Return, live slash commands and bash mode only from the person's own edits, key waits with the draft set aside and the focus kept, hardware keys, and kept words coming back into the box, never into Claude Code. |
| `test/pz-term-send.test.js` | Words stay on the phone until Return: one paste then Enter alone 600 ms after, held during a key wait, refusals (after the view stopped too), the 10 s finish, single keys during a wait, a slash command typed during a send, and the field's own sent words never shown as Claude Code's own. |
| `test/pz-term-mic.test.js` | The mic keeps you where you pressed it, and the terminal view hands typing to Covort's own box on a touch screen: presses in the dock, the corner and the status line, no grid while recording, restore after a remount, mic words into the box with no scroll, a tap putting the focus in the box, kept lines never typed by themselves, a send outliving its view, and a fine pointer keeping xterm's typing. |
| `test/pz-header.test.js` | The model chip beside the title on an orb's sheet and beside Main orb on the home: the frame's title group only with a piece beside the title, the orb tools' bar piece, the menus under the bar and above the row, no stacking context or container on the bar, the chip's words hidden by media queries, and the viewport tag. |
| `test/pz-page.test.js` | The home kept where it was while its terminal holds the keyboard, a new shell held while the terminal's typing line is still sending, the home's Open pill beside the chip, and the narrow home's scroll bar kept so a growing box never wraps again under a new one. |
| `test/pz-int.test.js` | Where the PZ packages met, as the TC and TD rounds left them: the terminal's modules and the one message box in the page in the order each needs and in the listener's and the service worker's shells, the real page loading each once with only made-up pages injecting them, the viewport tag with no field under 16 px, the reload held for the typing line, the map, and the line caps. |
| `test/tc-term-read.test.js` | Claude Code 2.1.358's screen read from the phone terminal: its input box with a no-break space after the mark on every real screen, the crop under it and when it is refused, the slash menu above the box (and under it in the older shape), the gap before words pasted after Claude Code's own, and the pickers read with no-break spaces, numbered above a drawn prompt but never a past message, an esc footer in either case, and a tap's lowest pointer only. |
| `test/tc-term-crop.test.js` | The crop and the steady size: a crop kept through a partial repaint, the hidden rows growing and shrinking with the foot, the resting room and a steady row count, the grid with hidden rows, and on the real screens the cover, the cut and the box's scroll in both buffers, off for a key wait or a lost box, the screen wait for an unreported picker (never while a box is read, nor for Sam's past messages), the rows a tap may read a picker from, and one reserve change. |
| `test/tc-term-view.test.js` | The terminal view on a touch screen: Covort's box and the status line in the frame with no dock, one claim at open and none when the box grows, a note shows or a send goes, the crop and a scroll never into the hidden rows, a tap on the cover, on a past message or on a numbered block above a drawn box (no key, even in a stream wait), key and screen waits, Copy all and Jump in the box, the note out of the frame's flow and under a dialog drawn from the top, the frame's stacking context, the status line's facts, a view without the text layer, a paired computer unchanged (its row taken on every fit), and the optional loader. |
| `test/tc-compose.test.js` | Covort's own box: its markup and order, the + and the microphone inside it, no mark of its own, its look from the shared rule list with the focus on its own edge and a key wait's dim edge over it, iOS's caret and selection, the quiet controls, the row and stack shapes set in the same handler, growth and its cap, presses that never move the focus, the commands list and the voice note above the text layer, a key wait whose copy keeps the words' height, recording, and the page's microphone and + modules booted on it. |
| `test/tc-field.test.js` | Covort's typing in its own box: the send arrow and its refusal during a key wait, Claude Code's own words as a grey line after 150 ms and never the field's own, bash mode with an empty line as "!", the gap, slash taps above and below the box, steady(), key waits (one already up when the field is made), a field with no text layer, and the microphone's words never moving the terminal. |
| `test/tc-term-status.test.js` | The phone terminal's status line: its format at sample numbers matching the computer's footer, each missing fact, off and empty, the heard sentences with no live region, a bad payload as none, text only, and its look. |
| `test/tc-int.test.js` | Where the TC packages meet: PZ's dock, veil and old slash rows gone from the box reader with no web module naming them, nothing marked data-zoom-held and no pointer mark drawn by the phone; the real view, Covort's box, its typing line and the status line in one frame on a touch screen, the send arrow heard by the typing line, the stream asking for the meter, a stopped view stopping the box once, a paired computer unchanged; and tc-int.js covering every end-to-end step. |
| `test/td-keyboard.test.js` | What a focus does to the phone page: keyboard() for the terminal, a page short by 40 px or less rested, the terminal's box placed ahead, the keyboard's height kept across launches (checked on read, never taken from a step of a slide or a close after a blur), a placement held through a slide read every frame, the settle loop, the short room, keepStill, and the home's kept scroll. The CSS: the Terminal sheet and the wide panes never scroll, the heads stay still, and the keyboard's room is the page's own ground. |
| `test/td-term-hold.test.js` | The keyboard never makes Claude Code draw again on a touch screen: keyboardOf (a keyboard, a hardware keyboard's bar and any shortness while a field has the focus read up; the whole window, a zoom and a page short by 40 px or less at rest read down; the page's viewport asked first), gridFor counting a part row, heldClaim keeping the room and the columns while it is up, a turn's new columns with the kept rows and a fresh measure after a claim made while up; on the view no size post for an instant, sliding, 55 px or short keyboard round, one for a room change with it down, a foot held while up claimed once it closes, a claim on its way changing nothing on screen, a short session keeping its header and last line in view with the keyboard up, and a paired computer still claiming on its keyboard. |
| `test/td-term-cut.test.js` | The cut line on a touch screen: keptFrom reading a kept crop's row again from the screen (after xterm's own reflow, a bottom rule erased, a clear and a few rows; never Sam's past message nor an old transcript rule), the 300 ms counted from the first look that missed the box, the cover placed from the row xterm draws and the box's rest from xterm's drawn row height (the same at any scroll of the text layer into the history), the rest at the last row with words above Claude Code's box when blank rows lie between (the 2.1.358 screens, a session longer than the room, the keyboard down, a held touch), and the top fade drawn by the frame, the only new z-index 8. |
| `test/td-compose.test.js` | The phone's one message box: its shape and cap, a fit that never measures an empty box or one not laid out, a box filled while hidden fitted the moment it shows, one rule list filling both boxes' look, the focus on the box's own edge with a key wait's dim edge over it, Plain's markup, the shape set before any bubble listener hears the input, dictated words at the caret once each, hardware Enter, a resize refit, the press rule and its first tap with the off switch, and the page's own wiring: the look at boot, a box drawn again back in its shape in the same task, and a send and a give-back through the shared set. |
| `test/td-int.test.js` | Where the TD packages meet: the one message box in the page right after web/grow.js and before Covort's box in the terminal and the page script, and in the listener's and the service worker's shells; no render file naming the lanes' page helper; the keyboard's 40 px hold the same in the viewport and the terminal's sizes; Plain's markup in the shared box's classes; no .composer-field and no grid in phone.html's composer rules, the box's shape written only by the shared module; the line caps; and td-int.js covering every end-to-end step. |
| `test/py-term-caret.test.js` | The phone terminal's caret: DECTCEM watched, the parked cursor or Claude Code's own inverse caret, the patch so one caret shows, and when it shows. |
| `test/phone-uploads.test.js` | The phone's files route: every refusal before the body, each kind by its bytes and the lies about it, the Office checks, names, a junction inbox, the caps, the expiry, the sweep, compose and the terminal's paste. |
| `test/py-say-files.test.js` | A message with files through the real listener: the raw route past 16 KB, the words, lead and file lines typed once, a slash command with files refused, another phone's or orb's file refused, the say memory with files, and Try again. |
| `test/phone-attach-page.test.js` | Photos and files on a phone page: the type map, photo sizes from headers, preparation with a made-up bitmap, the hidden input, chips after a repaint, one upload at a time, 429 retries, Remove, Try again and the terminal's +. |
| `test/phone-drops.test.js` | The phone's orbs row and its water drops, exactly as the page drew them before they moved out. |
| `test/phone-plugin.test.js` | The phone page's plug-in point: byte for byte the same page without one, and its parts, taps and events with one. |
| `test/phone-server-modules.test.js` | The phone listener's route modules: each gets every shared check, is closed with the listener, and hears no broadcast after. |
| `test/phone-nav.test.js` | The remote's navigation: the layout by width, one history entry a sheet, a reload by its address, the settings event and the modules' taps. |
| `test/phone-settings-page.test.js` | Settings on the remote: each row kind, escaping, reasons, one-way rows, confirms, and the route calls. |
| `test/phone-context-page.test.js` | Context on the remote: the list, the reader as plain text with keys hidden, no full path, and keeping place through a repaint. |
| `test/phone-context-layers.test.js` | Context on the remote with both layers: the new rows from the real list, Added by with the dot, Left out, and nothing to add or remove. |
| `test/phone-new-page.test.js` | New orb on the remote: the models in order with their words, downloads asked first, Joins, ready accounts only, the first message checked, and Start opening the new orb. |
| `test/phone-orb-tools.test.js` | An orb's controls on the remote: the chip and its menu, the account pill and its usage, Stop, Start again, Close with its confirm, the main orb's space and view, and a teammate's Suggest and Start my own. |
| `test/phone-helpers.test.js` | The helpers sheet: escaping, each helper and answer, the output and its asking, the way in. |
| `test/remote-policy.test.js` | Every Settings row is decided as the plan says: one-way rows, trust roots and folders at the computer, a private row never sent, an unknown row read-only. |
| `test/remote-policy-keys.test.js` | Every Settings row key in parts/, hub.js and the row libraries is decided by the remote's table. |
| `test/remote-settings.test.js` | The remote's view and change of Settings, Commands and Context with a real settings model: redaction, one-way values, confirms, 202 after 3 s, no file path, the reader cut to 64 KB, no live code. |
| `test/remote-routes.test.js` | The remote's routes: matches, refusals, limits per device, ids by shape, ETag, the 202, phone access off, orbs through a fake module, and the settings event. |
| `test/remote-orbs.test.js` | The remote's orb actions with a made-up computer: a new orb, its account and the started-from mail, the chip, the account pill, Stop, Close, Start again, the space, and a teammate's orb. |
| `test/remote-helper-routes.test.js` | The helper routes: their matches, every refusal and limit, masking, ETags and Stop's answers. |
| `test/remote-needs.test.js` | Needs you on the remote: Yes and Go ahead anyway only on a detail shown whole, words only with Answer and Reword, the main orb's press, sheets that never post, and a device named by its browser. |
| `test/remote-server.test.js` | The remote through the real phone listener: every route refuses Funnel, a wrong Host, no cookie, a removed device, another site and a bad body, answers its happy path, and shares one budget a device. |
| `test/remote-page.test.js` | The remote put together on the phone page: Settings, New orb, an orb's controls and helpers asking for their own views, a slider sent once, and Open orb on Terminal. |
| `test/place-windows.test.js` | Where windows go, and the window factory. |
| `test/qr.test.js` | The QR code against the standard's own numbers, read back by a reader of its own. |
| `test/plain-copy.test.js` | The copy rules for words a model wrote. |
| `test/plain-feed-main.test.js` | The main orb's Plain feed: who sent each message, whole answers with their links, its own steps' words, and Earlier. |
| `test/plain-feed.test.js` | An orb's Plain feed folded from its event lines, and rebuilt from them. |
| `test/plain-feed-page.test.js` | The Plain feed drawn, merged, made from a teammate's public view, and its drop. |
| `test/plain-feed-links.test.js` | An answer's links drawn as buttons in Plain whenever it has them, so your own orbs' answers show theirs on the phone. |
| `test/plain-model.test.js` | An orb's Plain face. |
| `test/preload.test.js` | Every channel preload.js uses is one main.js handles or sends. |
| `test/product-name.test.js` | A person reads Covort everywhere, and every outside name keeps aidinal. |
| `test/readme-map.test.js` | This map names every tracked file and nothing else. |
| `test/resize.test.js` | An open orb's glass resized from its corners and from its menu. |
| `test/restart-all.test.js` | Restart all's steps over made-up terminals: the confirm's count, one after another, a working one at its turn's end, the memory gate, a lost chat, the main orb, and Start again. |
| `test/restart-hub.test.js` | The main orb's side of Restart all: ctx.hub restarts its Claude Code on the chat it is in, says when its chat is back, and the part counts it. |
| `test/restart-part.test.js` | Restart all on a fake ctx: the main orb's doors, resume ids, a working orb, a lost chat in Needs you, teammates untouched, the main orb, the memory gate, a paired device asked first, and models.json read again. |
| `test/restart-phone.test.js` | Restart all on a paired device's Settings: its button, its confirm with the count in Consolas, and Restarting with the run's note. |
| `test/routes-auth.test.js` | The checks every request passes, and the route table. |
| `test/rules-file.test.js` | The rules files filled in. |
| `test/personal-pack.test.js` | Your own context files and the "Only you" section: names, checks, the forty-file limit, and the 8,000-character cap. |
| `test/personal-part.test.js` | Personal context in every rules file: nothing left unfilled whichever packages are present, digests only outside a workspace, and the rules written again when the pack changes. |
| `test/sat-sprites.test.js` | The satellites' water drops drawn in a page. |
| `test/satellite-model.test.js` | Satellites as water drops. |
| `test/satellite-tools.test.js` | Satellites in the status, their transcripts, and how one is stopped. |
| `test/sat-control.test.js` | A helper's Stop and the whole orb's on the module, the list, and ctx.sats through the viewer part. |
| `test/seams.test.js` | Parts, doors, events, and main.js started under plain Node. |
| `test/server.test.js` | The loopback server. |
| `test/settings-groups.test.js` | Settings in five groups, the Devices rows, and the door that opens Settings at a section. |
| `test/settings.test.js` | The settings page and its part. |
| `test/settings-api.test.js` | The settings part's ctx.settingsApi: one write path for the Settings window and paired devices, settings.changed and bus settings once per write, no key helper look from sections() or commands(), and private rows left out of Your Covort preferences. |
| `test/settings-page.test.js` | The computer's Settings page shows "Changed from iPhone." under a row for 8 seconds, and a change made on the computer ends it. |
| `test/short-reply.test.js` | Which prompts are short replies that keep an orb's task. |
| `test/shortcuts-keys.test.js` | The shortcuts file and the orb's keys. |
| `test/smoke-main-chat.test.js` | The self-check's checks that the main orb takes a message at once, against stand-in main orbs. |
| `test/smoke-runner.test.js` | The hidden self-check's runner and launcher, without Electron. |
| `test/sources.test.js` | New lines of a file, task notes, and satellites from a session's files. |
| `test/status-part.test.js` | The status part. |
| `test/status.test.js` | An orb's status. |
| `test/statusline.test.js` | The status line command: what it saves to meter.json, Claude Code's effort and its own context percentage with no fallback, the file left alone but its time set when nothing changed, and the line it prints. |
| `test/step-words-hubctl.test.js` | The main orb's hubctl.js calls in plain words, never their message, read in one pass. |
| `test/step-words-redact.test.js` | Steps in plain words, and nothing private leaving the computer. |
| `test/stop-now.test.js` | A helper's Stop never types into an orb that waits. |
| `test/sync-part.test.js` | The workspace part. |
| `test/tb-computer.test.js` | The computer's boxes growing, the Needs you box among them, Paste text in Settings, and the main orb's and an orb's terminal jump. |
| `test/tb-grow.test.js` | A box's height from its words, the 40 percent room, and Enter, Shift with Enter and Return on a phone. |
| `test/tb-join.test.js` | Where the growing boxes and the phone microphone meet: the mic before send in every box TBG draws, the box growing with words written down, a recording holding a new shell back, a real message keeping its line breaks from the hook's prompt line to your orbs' and the main orb's Plain on the phone, the main orb's answers, Earlier and chat judged for secrets as one line too, the microphone's body read in linear time with a total time cap, the main orb refusing CR and the line separators, and the helper's feed loading the jump button. |
| `test/tb-jump.test.js` | Jump to the newest line: when it shows, its dot, its glide or its jump at once, in a feed and a terminal. |
| `test/tb-lines.test.js` | A phone message with new lines going through whole inside one paste, and ESC and every other control character still refused. |
| `test/tb-phone-boxes.test.js` | The phone's message boxes with the hidden voice box beside the words and their send marks, the approved look kept in one box, the terminal box's new lines, and a multi-line message shown whole. |
| `test/tb-you-lines.test.js` | A message with new lines shown in the phone's Plain feed with its breaks, end to end, and still never a key or more than its length. |
| `test/tailscale-auth.test.js` | The phone's setup through Tailscale, and pairing. |
| `test/term-mask.test.js` | Keys and passwords masked in a terminal's output, even split between two pieces. |
| `test/term-mask-artifacts.test.js` | A whole claude.ai artifact link stays readable in the phone's terminal while every other secret-looking run is still masked. |
| `test/term-size.test.js` | Who sets a terminal's size: a phone that opens or types, the computer used again, two phones, and keys only into a running orb. |
| `test/term-taps.test.js` | Each orb's terminal output kept and passed on read-only. |
| `test/touching-name.test.js` | What an orb touches, and its name. |
| `test/transcribe.test.js` | Holding an orb with the mouse to talk. |
| `test/transcribe-warm.test.js` | Holding an orb with LocalFlow running: its warm door first, and the next engine when it fails. |
| `test/tree-cross.test.js` | A check's working folder fingerprint, the same from the hook and the guard. |
| `test/usage.test.js` | Usage per model. |
| `test/viewer-page.test.js` | The viewer's drawing, the account menu and the Live panel. |
| `test/viewer-part.test.js` | The viewer part. |
| `test/viewer-square.test.js` | A helper's viewer as a square of water: its corner drag, its size for the session, and its page. |
| `test/views-part.test.js` | The orb face's part and its drawing. |
| `test/water-box.test.js` | The open orb's water on its rounded rectangle. |
| `test/water-loop.test.js` | The water's frame loop. |
| `test/water-parity.test.js` | The water drop against Brady's own mock code. |
| `test/voice-level.test.js` | The loudness math that moves the water while someone talks. |
| `test/voice-meter.test.js` | The microphone meter, who is talking into a window, and a recording as PCM. |
| `test/water.test.js` | The water drop on its own. |
| `test/word-feed.test.js` | The word feed. |
| `test/workspace-notes.test.js` | The workspace file and saved notes. |
| `test/workspace-e2e.test.js` | Create, Invite and Join end to end: two computers and one temp bare repo, Sam's Create and Invite on a stand-in gh, Brady's Join from Needs you, then each reading the other's mailbox status and the workspace context. |
| `test/workspace-context-part.test.js` | The workspace context part with the sync part on temp bare repos: the section, Add, Remove, Connect, teammate notices and secrets. |
| `test/workspace-join-part.test.js` | The Join part with a stand-in gh and ctx.mail: lines found, Join pressed once and twice, every refusal, Dismiss, the self-check, and a paired device's Join refused. |
| `test/workspace-team-part.test.js` | Create, Invite and Remove on a stand-in gh: Create makes, seeds and connects a temp bare repo and changes nothing pressed again, refusals before any change, only what Covort granted is taken back. |
| `test/ws-grants.test.js` | The grant ledger: where it lives, grants added and taken out, a round trip on disk, and a forged, broken, oversized or other-version file read as nothing it is not. |
| `test/ws-join.test.js` | The Join line's words, the refusals, the config entry and its putting back, the member added once, the code repos' invitations and the notices. |
| `test/remove-tree.test.js` | A folder with read-only git objects goes whole, a missing one is nothing, a link inside is removed as a link, and the seed and sync use it. |
| `test/ws-seed.test.js` | The seed on temp bare repos: an empty remote, one with files kept, another workspace's refused, a push behind once, and JOIN.md brought up to date. |
| `test/ws-team.test.js` | The team data: repos parsed, the Covort repo aimed at, invites and members edits, the team files kept out, New workspace, the rows before and after Connect, and every row key decided. |
| `test/fixtures/` | What the tests read: made-up hook inputs, settings, repos, status files and stand-ins, in a folder for each test or topic. |
| `test-support/` | Stand-ins the tests share. |
| `test-support/fake-ctx.js` | A stand-in for the shell's ctx, to test a part under plain Node. |
| `test-support/fake-electron.js` | A stand-in for Electron that draws nothing, for the self-check runner's tests. |
| `test-support/mock-dom.js` | Runs Brady's mock code in a vm, so the water tests compare against the mocks themselves. |
| `smoke/` | The hidden self-check, which `npm run smoke` starts. |
| `smoke/index.js` | The runner: each step in name order, every window checked at each step's end, and smoke.json written. |
| `smoke/steps/` | The steps, each one part of the app in the running app. |
| `smoke/steps/00-picker-orb.js` | The picker, a picked orb with Claude Code running, its name, pin, fold and close. |
| `smoke/steps/05-doors.js` | The doors from a real page. |
| `smoke/steps/15-hooks.js` | The hook settings orbs start with. |
| `smoke/steps/16-memory.js` | The memory gate with made-up free memory: a heavy command waits in its hook while memory is low, the app counts it, a light one never waits, and it runs once memory frees. |
| `smoke/steps/20-status.js` | The status part with the fake Claude Code. |
| `smoke/steps/22-satellites.js` | Satellites from what the fake Claude Code wrote. |
| `smoke/steps/30-plain.js` | The orb's Plain face, its terminal and its links. |
| `smoke/steps/32-words.js` | The talk key moves the orb's water by sound, and pasted text moves nothing. |
| `smoke/steps/36-viewer.js` | The viewer window and its Stop. |
| `smoke/steps/40-accounts.js` | Accounts on made-up sign-in slots. |
| `smoke/steps/42-model.js` | An orb's model switched from its chip: /model typed into the running fake, confirmed, and the orb's records following it. |
| `smoke/steps/45-overlap.js` | Two orbs on one file: the second is held. |
| `smoke/steps/50-peer.js` | A teammate's orbs through a made-up workspace repo. |
| `smoke/steps/60-phone.js` | The phone's routes, paired as the installed app pairs. |
| `smoke/steps/64-remote.js` | The remote in the running app: a device pairs as an iPhone, starts an orb, changes Jiggle (the computer says Changed from iPhone.), switches the orb's model, stops it, reads Context masked, stops the whole orb and starts it again, and closes it, with the phone page drawn hidden. |
| `smoke/steps/62-phone-tabs.js` | The phone's Plain and Terminal tabs for an orb and the main orb, on its own page in a hidden window. |
| `smoke/steps/70-settings.js` | The settings page. |
| `smoke/steps/75-live.js` | Live on screen. |
| `smoke/steps/90-hub.js` | The main orb. |
| `tools/` | Tools for tests and checks, run by hand or by the scripts. |
| `tools/smoke.js` | Starts the hidden self-check with temp folders for everything the app touches. |
| `tools/fake-claude.js` | A stand-in for Claude Code that plays markers as tool calls, runs hooks as written and never calls a model. |
| `tools/capture-hooks.js` | Captures real hook inputs, scrubbed, to become test fixtures. |
| `tools/scrub-fixture.js` | Replaces user paths, ids, emails and tokens in a captured input with made-up values. |
| `tools/feed-check.js` | Checks a dictation engine against the word feed without Covort running. |
| `tools/hold-bench.js` | Times holding an orb to talk, from letting go to the words, in a hidden window, warm beside cold. |
| `tools/resume-probe.js` | Checks by hand whether a chat resumes across two sign-in slots. |
| `tools/rename-product.js` | Renames the app to Covort in every text a person reads; running it again changes nothing. |
| `tools/render/` | Draws the pages in hidden windows, for people to look at. |
| `tools/render/harness.js` | The render harness: hidden offscreen windows, pictures and numbers. |
| `tools/render/term-sample.js` | Made-up terminal screens the phone's Terminal tab draws: a sub orb's, the main orb's and a wide one, and Claude Code 2.1.358's fullscreen shape at any grid with a no-break space after the live mark: idle, words, live /mo with its menu above the box, bash mode, working with a todo list, the ? panel, a permission dialog, /model's picker, the trust prompt and the normal shape, and the row of the box's top rule in each. |
| `tools/render/feed-sample.js` | A made-up Plain feed the screens draw: a long history, a plan at 4 of 7, a workflow, an agent done and a question. |
| `tools/render/hub-sample.js` | Made-up lines, a Plain feed mid-turn and terminal screens for the main orb's render screen. |
| `tools/render/model-shots.js` | The model chip's pictures for the orb and hub screens: the chip, its menu, a held, a pending and a done switch, and the smallest glass. |
| `tools/render/screens/` | One file per screen: the orb, Plain, the main orb and picker, the viewer, settings and its Context group, the phone, computer use's Approve lines and the listening look. |
| `tools/render/screens/computer.js` | The main orb with computer use's Approve lines: a send in Outlook with its recipient and message, Enter in a chat, and a spend. |
| `tools/render/screens/context.js` | Settings, Context at 900, 600 and 520 px from a made-up computer, a file open with a key hidden, and a long file on its second part. |
| `tools/render/screens/home.js` | The Covort home at 1180 by 720 and 760 by 520, busy and quiet, every door it calls, and the main orb's Home button. |
| `tools/render/screens/hub.js` | The main orb on each tab, at its smallest and wide, in the states of the Main, NeedsYou and Workspace boards, and the home asking before a download. |
| `tools/render/screens/orb.js` | The water orb open while someone talks, small in each state, the Covort home's drops and Brady's own mock, and a bench of 300 frames. |
| `tools/render/screens/orb-states.js` | Small and open orbs in each state, each in its own colour, three of one model with numbered names, with their titles, short and too long, and what each page shows. |
| `tools/render/screens/phone-terminal.js` | The phone's Terminal as only the terminal, typed straight into: the home's main orb and an orb's sheet showing the whole grid with the + and the microphone at its bottom right, both with the keyboard open, the caret on and off, a selection with Copy all, the history scrolled by a finger, a picker answered by a tap with no keys, the safety-net keys for a wait it cannot read, a slash command from Plain opening each one's Terminal, and a teammate's orb on Plain only. |
| `tools/render/screens/phone-send.js` | A phone message on its way with its drop, not sent with Try again, taken, a slash command's Terminal, and a message that waits for its files and goes with their ids. |
| `tools/render/screens/phone-voice.js` | The phone's microphone in its boxes, from their own markup: the mic inside the box, recording with the level and timer while the words keep the focus and their place, Writing it down., the words put in at the caret with the box grown, the microphone refused, and the New orb first message, from a made-up sound. |
| `tools/render/screens/pt-artifacts.js` | Pages orbs made reaching the phone and the computer: Needs you with Open and Done, a picture mock, and an orb's answer with its links. |
| `tools/render/screens/px-home.js` | The phone's home with Needs you showing its most relevant line and See more, the full Needs you page, the main orb's model chip and its menu, each own orb's model in the orbs row, and an orb's sheet with its chip beside its name. |
| `tools/render/screens/py-composer.js` | The phone's message bar as Covort's box in the terminal: empty with no send, with 3 lines and with 8 capped at six, recording with the words kept, on the keyboard on the home and an orb's sheet, an orb sheet's bar, two panes, and the New orb row. |
| `tools/render/screens/py-attach.js` | Photos and files on a made-up phone page from the shared box and the C2 dock: a ready photo thumbnail, chips going and waiting, a failed chip with Try again, the row slid, and the terminal's + ring and line. |
| `tools/render/screens/pz-header.js` | The model chip beside the title on own, main and teammate sheets, its menu lit over the dimming, and beside Main orb on the home with and without a held line, at 320, 375, 390 and 430 px and docked two panes wide. |
| `tools/render/screens/tc-box.js` | Covort's own box rendered hidden on a made-up page at 320, 390 and 430: the first tap focusing without a scroll, empty with the focus on its own edge, one word, grown and capped, with the keyboard up, key waits over short and long drafts that never move it, Claude Code's own words with and without a draft and a long one, its bash mode as a grey "!", recording, writing it down, and the voice note and the older shape's commands list taking taps over a stand-in of the text layer. |
| `tools/render/screens/tc-status.js` | The phone terminal's status line rendered under a stand-in box inside the terminal's frame: full, without context or effort, a long model name, 999,999 tokens, under 1 percent, off, empty and stale, at 320, 375, 390 and 430 px. |
| `tools/render/screens/tc-int.js` | The TC round end to end on the real phone page with a coarse pointer and Claude Code 2.1.358's screens fed at the grid it claims: the idle crop with one claim at open (a part row counted), typing taking the stack shape at once and Return as one paste then Enter alone, the box grown to six lines with no size post, the keyboard up and down with no size post, live /mo with its menu tapped, Claude Code's own words in the box and the gap they need, a keys wait, the trust prompt and /model's picker as screen waits, Copy all without the hidden rows, the meter event, the microphone with the keyboard up moving nothing, the normal shape after one reserve change, the home with the keyboard up, the status line at 320, 390 and 430, and a paired computer unchanged. |
| `tools/render/screens/tc-term.js` | The Terminal tab on a touch screen on the real page with Claude Code 2.1.358's screens fed at the grid it claims: the transcript down to its last line with its box hidden (idle, a turn done, working, live /mo, bash mode), the ? panel, a permission dialog, the trust prompt and /model's picker whole, the normal shape short, scrolled up with Jump and after a reserve change, a foot taller and shorter than the reserve, a selection with Copy all, and the keyboard open on a sheet and on the home; each shot waits for its screen, and the checks cover hidden rows out of reach, no money in the text layer, one claim at open (a part row counted), the last row with words right above Covort's box with the keyboard open, and Covort's box never moving. |
| `tools/render/screens/td-keyboard.js` | A focus on the real phone page with focus emulation and a kept keyboard height: placed at once on the sheet and the home, no reveal or pan moves anything, every landmark where it was before the tap, a top moved with no event followed, the short room at 230 px, the wide panes sideways with their heads still and Covort's box inside the frame, and only the page's ground under a placed sheet or card. |
| `tools/render/screens/td-term.js` | The terminal on a touch screen through the keyboard, on the real page at scale 3, with a stand-in stream whose redraw can come late and in pieces and a sampler of every painted frame on the sheet and the home: the size posts (none for any keyboard round, one for a room or reserve change with it down), no words under the cover, no rule in sight, the box at the crop's rest with no blank rows above the visible bottom while it is scrolled, the last line's gap to Covort's box steady through each keyboard round, redraws in pieces, partial repaints after a quiet spell, xterm's rows against the text layer's, the top fade in the picture, short sessions with the keyboard up (a new session's header from the top, a longer one's last line right above Covort's box), and the text layer scrolled into the history while Claude Code writes (the box never moves). |
| `tools/render/screens/td-plain.js` | The Plain box as Covort's box in the terminal, on the real phone page at 320, 390 and 430 on the home's bar and an orb's sheet: the first tap focusing without a scroll, empty with no send and the focus on its own edge, one word stacked, 3 lines, 10 lines capped at six, with the keyboard up, a file with and without words, a file still going up, recording in both shapes with the focus kept, two recordings each written once, Writing it down., the voice note and offline; a box filled while the home shows Terminal fitted the first frame it shows, sideways, and two panes. |
| `tools/render/screens/td-int.js` | The TD round end to end on the real phone page at scale 3 with a coarse pointer, focus emulation and Claude Code 2.1.358's screens fed at the grid it claims: the focus look whole on the edge of the four boxes (sheet and home, Terminal and Plain) with the keyboard down and up, nothing over its top; the real first tap on each with no scroll and no pan, the screen still and the box placed at the keyboard; every keyboard round with no size post and a sampler of every painted frame (no words under the cover, no rule, the last line's gap to the box steady); the Plain box's shapes, cap, chips, recording and dictated words at 320, 390 and 430, a redrawn part back in its shape, Return and Enter; both boxes holding 10 lines with the keyboard up; and a paired computer's terminal as before. |
| `tools/render/screens/py-int.js` | Photos and files end to end on the real phone page and a real phone listener: the box's + giving chips and a message with their ids typed with each file's path, and the terminal's + typing a path with no Enter; then with a coarse pointer Covort's own box on the real page at 16 px with xterm's box never focused, and every zoom check passing on the real page and on a copy of it without maximum-scale=1. |
| `tools/render/screens/phone.js` | The phone page at phone size: online, three orbs of one model in their own colours beside a teammate's, a send waiting for Approve, offline, after the computer went away, a question opened, an orb with its message box, a mock and pairing. |
| `tools/render/screens/remote-wide.js` | The remote's navigation: the Settings button and New tile on a phone, no orbs, Settings on a phone, and the two panes at 1024 and 1440 with the main orb, an orb and Settings docked. |
| `tools/render/screens/remote-settings.js` | Settings and Context on the remote at 390, 1024 and 1440 px from made-up route answers. |
| `tools/render/screens/restart-all.js` | Restart all terminals: the main orb's button, its confirm, the run and its end, the smallest main orb, an open orb whose turn is not over, and the phone's Settings row, its confirm and its run. |
| `tools/render/screens/remote-orbs.js` | New orb and an orb's controls on the remote at phone size, pressed through a stand-in page as the plug-in places them. |
| `tools/render/screens/remote-helpers.js` | The helpers sheet at 390 by 844: the way in, the list, a shell's output, a Stop that offers the whole orb, its confirm, and Resume. |
| `tools/render/screens/tb-grow.js` | Boxes that grow and Jump to the newest line: the phone's main orb box with four lines, a sheet's and the terminal's boxes grown, the button on a scrolled feed and terminal on the phone and the computer, and the main orb's Plain box grown. |
| `tools/render/screens/plain.js` | The orb's Plain feed at each size, scrolled back with Latest, a question and a failure, the terminal that opens for keys, the satellite drops and a bench. |
| `tools/render/screens/settings.js` | The settings page and the Commands list, each scrolled to its end, the page after two refused changes, and Connect your phone at its certificates step and its QR code. |
| `tools/render/screens/voice.js` | The listening look at silence, a normal voice and a loud voice, with a made-up microphone, and where holding still talks. |
| `tools/render/screens/workspace-join.js` | Join in the main orb's Needs you, joining, joined, two that could not finish, and the phone's view of the line without Join. |
| `tools/render/screens/viewer.js` | The viewer: a helper's square, a rectangle and the smallest, a corner dragged and the window resized, its Plain, Terminal and Stop, a teammate's orb and its card, the account menu and Live on screen. |
| `tools/render/screens/workspace-team.js` | Settings > Workspace with Create, Invite and its two code repo toggles, the line to send with Copy, people with Remove, Also on GitHub, and Create refused for no gh, a missing scope and a repo that holds another workspace. |

### Around the app

| File | What it is |
|---|---|
| `box/` | Brady's ticket runner for local models: finders, a runner, a script judge, a scorecard and his answers. |
| `box/decide.js` | Brady's Yes, No or Mock on each finished ticket. |
| `box/find.js` | Finders that write real problems as tickets, by script. |
| `box/judge.js` | The judge, a script and never a model. |
| `box/lib.js` | Shared pieces of the box. |
| `box/models.js` | Local model upkeep, by replay score. |
| `box/replay.js` | Replay tests built from a repo's own history. |
| `box/run.js` | Runs one ticket on its own branch and puts the result on the scorecard. |
| `box/student.js` | A local model doing one ticket, writing only the files it names. |
| `box/words.json` | Dictation fixes: what was heard and what was meant. |
| `docs/` | Formats documented in public. |
| `docs/notes-format.md` | The format of a saved note. |
| `docs/JOIN.md` | Covort's own join guide, the steps an invited person's Claude Code follows, generated by lib/join-guide.js. |
| `docs/word-feed.md` | The word feed a dictation engine posts to. |
| `context/` | Where Brady's saved notes went: the private memory repo. |
| `context/README.md` | Says where Brady's saved notes moved, and where the format of a note is described. |
| `setup/` | Brady's PC setup around the app: terminal tabs, the tab keeper, dictation helpers and PC helpers. |
| `setup/README.md` | What is in setup and where each piece lives on the PC. |
| `setup/pc/` | Dictation helpers and shortcuts for AutoHotkey, and PC helpers that read keys without printing them. |
| `setup/pc/asc.ps1` | A helper for the App Store Connect API: it reads its key from the PC without printing it, and changes nothing unless told it may. |
| `setup/pc/dictation-repaste.ahk` | A double tap of the period key pastes the last dictation again, wherever the cursor is. |
| `setup/pc/double-slash.ahk` | A double tap of the slash key in the terminal clears what is typed at the prompt. |
| `setup/pc/pin-taskbar.ps1` | Pins the taskbar layout for the person signed in, with one admin prompt, and restarts Explorer. |
| `setup/pc/save-keys.ps1` | Saves Brady's AWS and Apple keys where the agents on the PC find them, typed in a terminal and never in a chat. |
| `setup/pc/shortcuts.ahk` | Two-key shortcuts for AutoHotkey: copy or paste, a new terminal window, and a screenshot. |
| `setup/pc/update-terminal-ai.ps1` | Updates Claude Code and the Codex CLI to their latest stable release before a new tab starts either one. |
| `setup/tabkeep/` | The tab keeper: brings back lost terminal tabs. |
| `setup/tabkeep/daemon.ps1` | The tab keeper's hidden watcher: notes which tabs are alive and which conversation each has open, and keeps the lost ones. |
| `setup/tabkeep/lib.ps1` | The code the watcher and restart share. |
| `setup/tabkeep/restore.ps1` | Restart: reopens the lost tabs in the same folder, with the same AI tool and the same conversation. |
| `setup/tabkeep/shell.ps1` | Loaded in every terminal tab: keeps a small file with the tab's folder and the command it is running. |
| `setup/terminal/` | The terminal profile and its AI shortcuts. |
| `setup/terminal/profile.ps1` | The PowerShell profile: the c, ch, g, q, qc, o and e shortcuts, the ai menu, and a colour for each model's tab. |
| `walkthrough/` | A walkthrough page with its pictures. |
| `walkthrough/board.png` | The full team board page, with orbs, the board list and a conversation. |
| `walkthrough/live.png` | The orb terminal with ten model orbs and a conversation panel. |
| `walkthrough/logo.png` | The Covort logo beside its name. |
| `walkthrough/sample.png` | The sample view: lines between orbs, and the handoff inspector with a note from one model to another. |
| `walkthrough/walkthrough.html` | What Covort is now, step by step. |

## Rules

Nothing is sent to a person and no money is spent without a human pressing Approve. No keys in this repo, ever, and no user folder paths, emails or real ids either: the tests check every tracked file. Words a model wrote are shown through `lib/copy.js`, so Plain, Needs, chat and the phone have no em dashes, no exclamation marks and no emoji.
