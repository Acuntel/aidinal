---
name: feedback-asleep-means-lid-hibernate
description: /asleep must never power the computer off; it sets lid close = hibernate so closing it uses no battery
metadata:
  node_type: memory
  type: feedback
  originSessionId: b31929fd-39a0-4cc5-ae91-de90e72355d4
  modified: 2026-11-30T02:35:48.569Z
---

On 2026-11-29 I ran /asleep and it hibernated the computer right away. Brady: "doesn't mean turn off my computer, it means ... when I close my computer it sleeps and doesn't use any battery juice."

`~/.claude/scripts/asleep.ps1` now undoes /awake and sets lid close = hibernate (3) on battery and plugged in, plus hibernate 30 min after idle sleep on battery. It only shuts down with `-Now`. The laptop's built-in sleep is Modern Standby (S0, network connected), which drains the battery, so "sleep" to him means hibernate.

**Why:** he closes the lid to stop for the day and wants zero drain, not a shutdown in the middle of a session.
**How to apply:** never run anything with `shutdown /h` (or `-Now`) unless he says "turn it off now". The lid setting is hidden from `powercfg /q`, so check it in the registry under `HKLM:\...\PowerSchemes\<scheme>\4f971e89...\5ca83367...` (AC/DC index 3 = hibernate).

Related: [[reference-tab-keeper]].
