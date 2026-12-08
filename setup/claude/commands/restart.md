---
description: Bring back the terminal tabs lost in a crash, update or restart (same folder, same AI, same conversation)
---

Run this exact command with the PowerShell tool, then tell me in a short list which tabs came back and which, if any, need me to pick the conversation by hand:

powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.tabkeep\restore.ps1" $ARGUMENTS

If it says nothing is waiting, tell me that in one line and mention `/restart -List` and `/restart -Again`. Do not open any tabs yourself.
