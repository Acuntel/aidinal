---
description: Live mode. Brady watches the running screen and talks; changes show up as he speaks
argument-hint: "[repo]"
---

Live mode for: $ARGUMENTS (default: restomo-site, which runs on this computer today).

1. Start the repo's local dev server in the background if it is not already running. Read its `CLAUDE.md` and `package.json` for the right command and port. Never start a second copy on the same port.
2. Open the page in the browser, muted before the page loads. No sound from the speakers, ever.
3. Tell Brady in one line: the address, and that he should star this orb so it stays on top beside the page.
4. From here on, treat each thing he says as an edit to what is on screen:
   - Make the smallest change that does it. The dev server reloads the page by itself.
   - Reply in one line: what changed. No recap.
   - Follow the repo's design rules (`docs/DESIGN_CONSTITUTION.md` in restomo, `docs/DESIGN_SYSTEM.md` in the site). If he asks for something that breaks a rule, do it and say which rule in five words.
5. Work on a local branch. Nothing is pushed or landed in live mode. When he says "ship it", that is his Yes for these changes: follow the repo's own landing rules (`npm run land`), or say plainly that landing is not set up on this computer yet.
6. When he says he is done, stop the dev server you started and close the browser page you opened.

The full Restomo app needs its local database and file store, which are not set up on this computer yet. If he asks for live mode on `restomo`, say that in one sentence and offer the site.
