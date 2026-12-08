---
name: feedback-repo-rules-first
description: "Every agent on this PC, and every agent in a Restomo repo, reads and follows the repo's own CLAUDE.md before changing anything"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 6df12ebe-4b84-453b-baa7-1f2f79c2f2d8
  modified: 2026-11-30T23:26:40.826Z
---

Brady said on 2026-11-30, when approving the offline field mode build: every agent that runs on this computer must follow the rules of the repository it works in, and any agent in Restomo follows the Restomo repo's rules, including its rules about context (one lane per agent, short briefs, hand off at about 250k) and about keeping the repo's docs in step with the change.

**Why:** several models and sessions work the same repos; the repo's `CLAUDE.md` at `origin/main` is the one rulebook they share.

**How to apply:** read the repo's `CLAUDE.md` at `origin/main` before any change, open the feature file for the part touched, update `docs/features/` in the same work, and put the same instruction in every subagent brief. The rule is written for all models in `C:\Users\brady\PCSetup\AGENTS-global.md` (section "The repository's rules come first") and its three copies; change all four together. My interpretation: the key rules and the "Never without Brady's go" rules in that file still hold over a repo file.

Related: [[user-brady]], [[reference-windows-dev-env]].
