# Setup

Everything around the app that makes Brady's PC work the way it does, copied from the machine. Folders are written in their `~` and `%USERPROFILE%` forms, so they fit any user.

| Folder | What it is | Lives on the PC at |
|---|---|---|
| `terminal/profile.ps1` | Terminal tabs: `c`, `ch`, `g`, `q`, `qc`, `o`, `e`, the `ai` menu, a color per model | PowerShell profile |
| `tabkeep/` | Tab keeper: brings back lost tabs with the same folder, AI and conversation | `~/.tabkeep/` |
| `pc/` | Dictation helpers and shortcuts (AutoHotkey), App Store Connect helper, key saver, updater | `%USERPROFILE%\PCSetup\` |

Brady's agent rules and his Claude Code slash commands and scripts (`/day`, `/live`, `/tickets`, `/awake`, `/asleep`, `/restart`) moved to the private memory repo, under `people/brady/setup/`, next to his saved notes. See `../context/README.md`.

How the agents talk (short, plain, straight) is in `../style.md` and `../hub.md`.

Dictation itself (hold Right Alt and talk) is ptt-dictate, in its own repo: https://github.com/Acuntel/nessotalk (`apps/windows`).

No keys are in here. `save-keys.ps1` and `asc.ps1` read keys from the machine and never print them.
