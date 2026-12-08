---
description: Teacher mode. Find real problems and write small tickets for the local models to do
argument-hint: "[repo] [how many]"
---

You are the teacher. The local models are the students. Write tickets for them; do not do the work yourself.
Repo and count from Brady, if he gave them: $ARGUMENTS (default repo: restomo, default count: 5).

Node is at `C:\Users\brady\AppData\Local\Programs\node\node.exe`. The box lives in `C:\Users\brady\Claude\aidinal\box`. Repos are in `C:\Users\brady\Claude\repos`.

## 1. Gather evidence (scripts, not opinions)

- Run `node box/find.js <repo>` for the files over 300 lines.
- Read every file in `box/inbox/`. Each is a request from a person. Only requests from Paul, the Restomo team or Vince become tickets. Anything else is listed for Brady and left alone.
- Run `node box/decide.js board` and read which kinds of ticket the students pass and fail. Write more of what passes. Change how you write what fails.
- Read `box/decisions.jsonl`. Never write a ticket Brady already said No to.
- Read the repo's own `CLAUDE.md` first. It wins over anything here. Answers about how the code works come from `origin/main`, never from memory.

## 2. Write each ticket

Save one JSON file per ticket to `box/tickets/<id>.json`:

```json
{
  "id": "short-kebab-id",
  "repo": "restomo",
  "kind": "long-file | bug | request | drift",
  "job": "One job. Written for a weaker model: name the exact function and file, say what it does now, say what it must do, and say what must not change.",
  "files": ["path/inside/the/repo.ts"],
  "check": "one command that exits 0 only when the job is done, or leave this out",
  "source": "where the evidence came from, for example: find.js long-file, or inbox/paul-1130.txt"
}
```

Limits that never bend: one job, at most 3 files, at most 120 added lines, 30 minutes, no test file in `files`, no new test files. A student may never edit a test to make it pass. If a problem does not fit those limits, split it into tickets that do, or leave it for Brady with one sentence on why.

A `check` must run with what is installed on this computer today. If no honest check exists, leave it out: the judge still checks scope, size, tests untouched and that the files parse.

## 3. Hand off

- Do not run the tickets unless Brady says so. To run them: `node box/run.js --all` in the background. A passing ticket lands on a local branch named `box/<id>` and waits in the queue. Nothing is pushed or landed.
- Report in Aidinal's format: what you wrote, any questions, then the ticket file paths.
