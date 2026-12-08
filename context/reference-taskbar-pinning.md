---
name: reference-taskbar-pinning
description: "How taskbar pins work on Brady's PC and why new pins can't be added programmatically"
metadata:
  node_type: memory
  type: reference
  originSessionId: b7bfb534-431f-4305-acf8-c233f55bd081
  modified: 2026-11-30T02:19:33.736Z
---

Taskbar pins on Brady's Windows PC come from `C:\Users\brady\PCSetup\TaskbarLayout.xml` (policy-applied, see `pin-taskbar.ps1` there). Web apps are Start Menu `.lnk` files running `chrome.exe --app=<url>` with icons in `PCSetup`.

Adding a new pin to that XML and restarting Explorer does not work after the first application (failed for App Store Connect on 2026-11-28 and Apple Notes on 2026-11-29, several reloads each). The `IPinnedList3::Modify` COM call returns S_OK and does nothing on this build (26H1 28000).

**How to apply:** create the Start Menu shortcut and icon, then ask Brady to right-click it in Start and choose Pin to taskbar (that worked for Apple Notes). Don't restart Explorer repeatedly or hand-edit the `Taskband\Favorites` registry blob. See [[feedback-no-screen-takeover-tests]].

Credentials live in standard machine locations, never in chat or memory: `gh` keyring, `~/.aws/credentials` (AWS CLI v2 installed 2026-11-29), `~/.appstoreconnect/private_keys/`. Brady enters them with `C:\Users\brady\PCSetup\save-keys.ps1`; agents call Apple through `PCSetup\asc.ps1`. The rules every agent gets are in `PCSetup\AGENTS-global.md`, copied to `~/.claude/CLAUDE.md`, `~/.grok/AGENTS.md`, `~/.codex/AGENTS.md` (built 2026-11-29; change all four together).
