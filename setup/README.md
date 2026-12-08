# Setup

Everything around the app that makes Brady's PC work the way it does. Copied from the machine; paths are his.

| Folder | What it is | Lives on the PC at |
|---|---|---|
| `rules/AGENTS-global.md` | The rules every agent and every model gets: keys, never spend, never send, repo rules first | `~/.claude/CLAUDE.md`, `~/.grok/AGENTS.md`, `~/.codex/AGENTS.md` |
| `claude/commands/` | Slash commands: `/day`, `/live`, `/tickets`, `/awake`, `/asleep`, `/restart` | `~/.claude/commands/` |
| `claude/scripts/` | Power scripts behind `/awake` and `/asleep` | `~/.claude/scripts/` |
| `terminal/profile.ps1` | Terminal tabs: `c`, `ch`, `g`, `q`, `qc`, `o`, `e`, the `ai` menu, a color per model | PowerShell profile |
| `tabkeep/` | Tab keeper: brings back lost tabs with the same folder, AI and conversation | `~/.tabkeep/` |
| `pc/` | Dictation helpers and shortcuts (AutoHotkey), App Store Connect helper, key saver, updater | `C:\Users\brady\PCSetup\` |

How the agents talk (short, plain, straight) is in `../style.md` and `../hub.md`. Saved decisions and preferences are in `../context/`.

Dictation itself (hold Right Alt and talk) is ptt-dictate, in its own repo: https://github.com/Acuntel/nessotalk (`apps/windows`).

No keys are in here. `save-keys.ps1` and `asc.ps1` read keys from the machine and never print them.
