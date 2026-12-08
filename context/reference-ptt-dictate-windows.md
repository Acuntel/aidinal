---
name: reference-ptt-dictate-windows
description: "Dictation on the PC is ptt-dictate (NessoTalk Windows port) on Right Alt since 2026-12-02; where it lives, how to control and roll back"
metadata:
  node_type: memory
  type: reference
  originSessionId: 5eaa1178-ac05-4490-816e-00f12c997c3e
  modified: 2026-12-02T08:07:37.788Z
---

Since 2026-12-02 Brady's PC dictation is **ptt-dictate**, the Windows port in `Acuntel/nessotalk` (`apps/windows`), cloned at `C:\Users\brady\Claude\repos\nessotalk`. It replaced the Handy app as the thing listening on Right Alt. His Mac runs the same product (PttDictate v8.28).

- Installed at `%LOCALAPPDATA%\ptt-dictate` (config, `.dev` marker = no license needed, `ptt.log`). Starts at sign-in through the scheduled task `ptt-dictate`; the .NET 9 host is the private SDK in the repo's `apps/windows/.tools/dotnet` (moving the repo breaks the task).
- Engine: `ENGINE=handy` runs `handy.exe --transcribe-file` (Parakeet, native Arm64). Handy must stay installed but must NOT be running, or both fire on Right Alt. The Aidinal orbs use the same Handy command line.
- Control from `apps/windows`: `.\ptt.ps1 status|restart|stop|log|build`. Roll back: `.\ptt.ps1 uninstall`, then open Handy.
- Invisible checks: `--self-test`, `--transcribe-file <wav>`, `--miccheck`, `--render-pill out.png` (draws the pill to a file). Never use `ptt.ps1 tap` or `--paste-self-test` on his screen ([[feedback-no-screen-takeover-tests]]).
- The changes were left uncommitted on `main` in the clone; nothing was pushed.
- `PCSetup\dictation-repaste.ahk` (double-tap ".") still reads Handy's history, so it pastes the last Handy-era dictation until it is pointed at ptt-dictate.

Related: [[project-aidinal]].
