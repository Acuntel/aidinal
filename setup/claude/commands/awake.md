---
description: Keep the computer on (no sleep, even with the lid closed) until /asleep
---

Run this exact command with the PowerShell tool, then tell me in one line that the computer will stay awake until I run /asleep:

powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.claude\scripts\awake.ps1"
