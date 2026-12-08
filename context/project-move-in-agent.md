---
name: project-move-in-agent
description: "Restomo move-in browser agent (Brady calls it the Encircle/\"NCircle\" browser agent): where it lives, audit result, Brady's decisions"
metadata:
  node_type: memory
  type: project
  originSessionId: f7d6a34c-3b6b-4d7c-9baf-8b19ed56c83a
  modified: 2026-12-05T04:07:05.078Z
---

The "browser agent" Brady means is Restomo's move-in agent ("Romo moves you in"), repo `restomo`, feature doc `docs/features/contacts-romo-moves-you-in.md`, code in `lib/server/move-in/`, `lib/move-in/`, `lib/vault/move-in-*`, `components/import/move-in*`. Behind the `MOVE_IN` switch, off in prod. Sam built most of it (rounds dated 11-03 to 11-19, 2026).

Audit on 2026-12-02 (origin/main 7217dc86a, code trace only): Encircle road is close; every other site is blocked by the site gate, the click rule (no typing, refuses names containing import/new/add/close/archive), the record-id pattern and the first-export-ends-the-app rule. No lead kind exists. Review is per app, not approve-once.

Brady's decisions (2026-12-02):
- No cost ask to the owner, ever. Move-in is free for the customer; Restomo eats the model cost. He is willing to spend about $50 per company and to use Opus 5.5 if it helps (this would reverse his own 11-17 "never Opus in a move-in" rule; not yet confirmed as a rule change).
- Goal: Apple-style onboarding. Owner approves once, the agent finds on its own whether a site has an export, and pulls everything.

- Scope cut to two apps: Encircle and Xcelerate ("accelerate" in his dictation). Everything else is the manual file drop; no unknown sites for now.
- Opus 5.5 is allowed in a move-in (confirmed; reverses the 11-17 rule). No spend ceiling shown to the owner.
- Nothing missing and nothing wrong: counts must match the old app's own totals; what cannot be proven is held back, what only the owner knows is asked live. Bring in everything by default, owner can remove single records.
- One-time move, no sync. Unblock Google and Microsoft sign-in. Each company's run isolated and parallel. No Restomo person finishes a run by hand. iPhone and Mac the same.
- First screen says it is new, tested with two apps, may not be fully accurate, can be skipped.
- Test accounts: Restoration 1's own Encircle and Xcelerate (Restoration 1 franchise uses Xcelerate).

- Later the same day: build on Sam's code, Brady's sessions own it for now. First screen is three buttons with real logos (Encircle, Xcelerate, Neither: bring over manually) and a line that only these two work for now, more coming. The owner signs in on the vendor's own page inside our browser, not a Restomo pop-up; that is the only friction. Exports first for both apps. All data from all time. No chat box. Paul is fine with his company's data as the test.
- New feature he asked for: customer profile (AR, Sales, Ops) gets a second to last section with four boxes: Room scan, Drying logs, Equipment logs, Moisture logs.
- Decided 2026-12-03: page-by-page model reader off for these two apps (exports and API only; gaps are held back and reported to Brady). Alert Brady at $5 a company, hard stop at $20. Security plan agreed (two apps' hosts only, no chat box, read-only). Videos are skipped completely.
- Order he set 2026-12-03: mock first (every screen in phone and Mac, plus a Brady-only run report with cost, counts and spot check), he approves, then a test version that is not merged live where he runs Encircle himself and sees cost, effectiveness and accuracy.
- Open: the all-companies monthly total (Sam's code has $27.50 per company a month and $275 for all companies a month; I proposed $500).

- 2026-12-04: Brady approved the mock and said build it so he can test. Build is Encircle only, behind `MOVE_IN` (on for staging, off on prod), so his test is on staging. Lanes: `movein-enc` (reader, tally contract), `movein-start` (start and sign-in screens), `profile-logs` (shown only where move-in is open); then `movein-screens` (Reading, Ask, Review, Done) and `movein-report` (Brady-only run report) once `movein-enc` has landed. Lane notes: `C:\Users\brady\dev\restomo-progress\movein-1204\`. Xcelerate waits for a probe with his login.

- 2026-12-04, later: Brady said Sam is taking move-in over. `movein-enc` landed (main `26bef2914`). Unfinished branches pushed to origin: `lane/movein-start`, `lane/profile-logs`, `lane/movein-report`; `movein-screens` not started. The map for Sam's agents is `docs/features/contacts-move-in-1204-handoff-for-sam.md` with the mock and lane notes in `docs/mocks/move-in-1204/` (lane `movein-handoff`). Do not start new move-in lanes from Brady's sessions unless he says so.

Files: master prompt at `C:\Users\brady\Claude\move-in-master-prompt.md`; mock at https://claude.ai/artifact/1tDind4mjnej3Mj2feqzh3 (5 phone screens, 1 Mac).

**Why:** onboarding friction is the acquisition cost he cares about most.
**How to apply:** when working on move-in, remove owner-facing cost and estimate turns, cap spend on Restomo's side only, and follow [[feedback-repo-rules-first]] (lanes, landing runner, three languages, no new tests).
