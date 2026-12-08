---
name: reference-tab-keeper
description: "Tab keeper (~\\.tabkeep) behind /restart and `restart`; how to check it without opening tabs; awake now keeps the screen on"
metadata:
  node_type: memory
  type: reference
  originSessionId: 2ed2f91e-aa27-4702-9c2c-4ac104e0572c
  modified: 2026-11-30T07:35:20.414Z
---

Built 2026-11-29 after a Microsoft Store update of Windows Terminal closed every tab while the laptop sat in Modern Standby.

- Lives in `C:\Users\brady\.tabkeep`: `shell.ps1` (loaded by the PowerShell profile in each tab; records folder + running command in `tabs\<WT_SESSION>.json`), `daemon.ps1` (hidden watcher, scheduled task "Tab keeper" at sign-in; notes each tab's Claude/Codex conversation id, moves tabs that die with their Terminal into `lost\<time>\`), `restore.ps1` (`restart` in any tab, `/restart` in Claude via `~\.claude\commands\restart.md`, `restart.cmd` in `.tabkeep\bin` on the user PATH), `lib.ps1` (shared), `log.txt`.
- **`restore.ps1` with no switch opens real tabs on Brady's screen.** To check it use `-DryRun` or `-List`, or point `TABKEEP_ROOT` at a scratch folder. I opened a stray tab once by running it bare as a "nothing lost" check. See [[feedback-no-screen-takeover-tests]].
- Local models (`q`, `qc`, `o`, `e`) and `ch` all run through Codex, so they resume with `<shortcut> resume <id>`; Claude with `c --resume <id>` from the conversation's own folder; Grok with `--continue`; `ollama run` has no saved chat.
- After a Terminal update the watcher reopens the tabs by itself (never exercised for real). Tabs come back idle: a turn that was mid-run is not continued.
- `/awake` (`~\.claude\scripts\awake.ps1`, also the profile's `awake`) now sets screen-off timers to never, because on this laptop screen-off after idle is standby. Originals are kept in `awake-state.json` for `/asleep`.
- 2026-11-30: battery hibernates at 6% (critical action set without admin), so a dead battery keeps every tab. Brady asked that /awake mean "nothing can close my work". `~\.claude\scripts\no-surprise-restarts.ps1` (admin: no Windows Update restart while signed in, Store AutoDownload=2) is written but not applied: the auto-mode classifier blocked launching it elevated, so Brady must run it himself as admin. A Windows Update restart was pending at that time.

Related: [[reference-windows-dev-env]], [[project-aidinal]].
