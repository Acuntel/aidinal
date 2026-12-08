# Notes format

Saved notes are plain Markdown files, one note per file, kept in the private memory repo. This page describes the format so agents and tools can read and write notes. The notes themselves never go in this public repo.

## Where notes live

- Each person's notes are under `people/<person>/notes/` in the private memory repo, named `<type>-<slug>.md`, with `MEMORY.md` as that person's index.
- Brady's notes that used to be in this repo's `context/` folder moved there unchanged, under `people/brady/context/`.

## One note

A note starts with front matter, then the body. This example is made up.

```markdown
---
name: feedback-short-replies
description: "Replies stay short and plain; the reason and the rule are in the body."
metadata:
  node_type: memory
  type: feedback
  originSessionId: 00000000-0000-4000-8000-000000000001
  modified: 2026-12-08T09:00:00.000Z
---

Keep replies to a few plain sentences unless the person asks for more.

**Why:** a long reply hides the one line that matters.
**How to apply:** lead with the answer, then stop.

Related: [[user-pat]]
```

- `name` is the file name without `.md`.
- `description` is one sentence in quotes. It says enough to decide whether the note matters without opening it.
- `metadata.node_type` is always `memory`.
- `metadata.type` is `user` (who the person is), `feedback` (how they want work done), `project` (what is being built and what was decided) or `reference` (where things are and how they work).
- `metadata.originSessionId` is optional. It names the conversation the note came from.
- `metadata.modified` is when the note last changed, as an ISO 8601 time in UTC.

The body states the fact or the rule first. Feedback and project notes add a `**Why:**` line and a `**How to apply:**` line. A `Related:` line links other notes by name in double square brackets.

## The index

`MEMORY.md` lists every note, one line each, most important first: a link to the note, then a dash and a short hook.

```markdown
- [Short replies](feedback-short-replies.md) - keep replies to a few plain sentences.
```

Brady's index uses a long dash before the hook. A plain hyphen reads the same, and tools accept either.

## What never goes in a note

Keys, passwords, tokens and sign-in files never go in a note, private repo or not.
