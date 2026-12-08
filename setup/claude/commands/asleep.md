---
description: Undo /awake and make closing the lid hibernate (no battery drain). Does not turn the computer off.
disable-model-invocation: true
---

Run this exact command with the PowerShell tool, then tell me the result in one line. It does not turn the computer off:

powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.claude\scripts\asleep.ps1"
