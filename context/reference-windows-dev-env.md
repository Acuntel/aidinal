---
name: reference-windows-dev-env
description: "How to run Node, builds and headless screenshots for the Restomo repos on Brady's Windows laptop"
metadata:
  node_type: memory
  type: reference
  originSessionId: 16730778-bd82-4935-b290-3ae9eb29c846
  modified: 2026-12-02T06:14:19.941Z
---

Working facts for the repos under `C:\Users\brady\Claude\repos` (learned 2026-11-29 on restomo-site):

- Node 24 is installed at `%LOCALAPPDATA%\Programs\node` but is not on Git Bash's PATH: `export PATH="/c/Users/brady/AppData/Local/Programs/node:$PATH"`. No Python.
- Chrome is at `C:\Program Files\Google\Chrome\Application\chrome.exe`; Playwright in a repo can drive it headless with `executablePath` (set `CHROMIUM_PATH` for restomo-site's `scripts/interact.mjs`). This is how to check UI without touching his screen, see [[feedback-no-screen-takeover-tests]].
- Git checks files out with CRLF here (`core.autocrlf=true`). Scripts that hash or compare file text must normalise line ends; string searches for multi-line text in a file must too.
- A Bash heredoc into `node -` loses backslashes (`\\r` arrives as a real CR, `\(` loses its slash). Write the script to a file with the Write tool when it contains regexes or escapes.
- The app repo's checkout (`repos\restomo`) may sit on a non-main branch. Read the app as `origin/main` (a detached `git worktree add` in the scratchpad works well), never its working tree.
- Lanes on this PC live in `C:\Users\brady\dev\restomo-wt\<lane>` (worktrees of `repos\restomo`); `npm ci` there takes about 3 minutes and works. Lane notes go in `C:\Users\brady\dev\restomo-progress\<round>\<lane>\STATE.md`.
- Landing from this PC works since lane `win-land` landed on 2026-12-01 (main `edbd9ca00`): `AWS_PROFILE=restomo npm run land -- --lane <name> --wait` with node on PATH, no skip flag. It is slow here (queueing can take 10 minutes, one aws CLI start per object; `land:status` about 4 minutes), so run it in the background. A lane created before that commit must `npm run land:merge` and rewrite its files to LF once (the command is in `docs/features/core-verification.md`). `--no-precheck` and `--approve` are refused by the permission classifier unless Brady says so in the chat. For a protected-path lane the order is: queue it (`npm run land`), then `--approve <lane>`, then queue again; approving first fails because the branch is not on origin yet. No WSL distro is installed.
- The lane proof (test box, about 4 minutes) runs from this PC once lane `land-on-windows` (2026-12-02) is on main; a lane cut before it still falls back to the host's 20 minute gate (`spawn npm ENOENT`) until it runs `npm run land:merge`. It needs AWS's Session Manager plugin on PATH: installed at `%LOCALAPPDATA%\Programs\SessionManagerPlugin\bin` (user PATH; in Git Bash add `/c/Users/brady/AppData/Local/Programs/SessionManagerPlugin/bin`). `scripts/audit-gate.mjs` still spawns `npm` (by hand only). `npm run claude:cap` still refuses Windows.
- restomo-site `npm run land` needs `RESTOMO_WEB_REPO=/c/Users/brady/Claude/repos/restomo` (so does `scripts/check-app-sync.mjs`); it lands locally in about 4 minutes.
- Prod box disk: `aws ssm send-command --document-name restomo-deploy-locked-prod` with `action=status` and the live `<sha>-box-prod` tag is the read-only look (free MB, `docker system df`). `npm run land:status` prints `box disks:` once `land-on-windows` is on main.
- restomo-site: `npm run verify` runs clean on this machine since 2026-11-29; `scripts/check-app-sync.mjs` is the drift check between the drawn app and the live app.
