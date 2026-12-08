---
name: project-romo-owner-report
description: "Romo next version, decisions Brady made 2026-12-01: ask-anything stats, multi-step asks, the Sunday owner report, recording switch-on"
metadata:
  node_type: memory
  type: project
  originSessionId: 4256a541-70ec-4398-ae90-3c825fd6e03d
  modified: 2026-12-01T20:47:55.548Z
---

Decisions Brady made on 2026-12-01 about making Romo more useful. Nothing is built yet; mocks only.

**Approved**
- Ask-anything statistics in the Romo panel (close rate by quarter, leads by source), answer first, then table or chart. Statistics are for owners.
- Multi-step asks (move a job, add a note, message Team chat as the person, put someone on the calendar). Romo acts only when told; it never puts things on the calendar by itself. A message in the person's name waits on Allow or Deny.
- Romo must not place moisture points, drying logs or room scans. Reading them is fine. Everything else in the app is in reach.
- The Sunday owner report: an interactive page (not a PDF), in the Dashboard's look, sent once a week when the board resets. Every owner of the company gets it at the same time; a company can have several owners. No one else can open it.
  - Fixed every week: opening sentence and four numbers (new leads, close rate, dollars won, days from inspection to estimate).
  - New every week: three findings picked from what moved most. Shown as two numbers side by side plus one line stating the gap. He rejected bars for these.
  - Also in it: where jobs wait, missing records, and "The week ahead" (estimates waiting, likely to close, payments due). He rejected an "earlier notes, checked" section as not useful.
- Recording (DATA_CAPTURE) must be switched on for Starbone (Paul's company; spelling from dictation) as step one, collecting only for now. As of 2026-12-01 it was still off and waiting on his go for the staging step. The switch is server-wide, not per company.

**Built 2026-12-01 (owner report only):** lane `owner-week` (worktree `C:Usersradydevestomo-wtowner-week`, branch `lane/owner-week`, commit `0d8a68baf`), write-up `docs/features/kpi-owner-week.md`. Page `/dashboard/week`, push kind `kpi.owner_week`. Brady changed two things that day: it sends Monday 8 am on the company's clock (not the Sunday reset), and he gets it too (built as: Owner level plus the company's platform admins). Counted from the KPI ledger, no model call. As of that day it was committed but NOT landed: the permission classifier refused `npm run land` and it was left for Brady's word. Ask-anything stats and multi-step asks are not built.

**How to apply:** mocks of Romo or app screens must be drawn from the live component code and the design constitution, with the newest message sitting on the typing box and few words per area; he rejected mocks drawn from the written description alone. Mock links: Romo panels https://claude.ai/artifact/5rfa2QCekJwAx4eXcBu2XR, owner report https://claude.ai/artifact/QFohFFzJTBRHuLi5knVNqj.

Related: [[user-brady]], [[feedback-repo-rules-first]].

**Landed 2026-12-02:** on main as `eb250e087`, inside the recorded prod deploy `71388f4`. First Monday push is 2026-12-07. Ask-anything statistics, multi-step asks and the recording switch-on are still not done.
