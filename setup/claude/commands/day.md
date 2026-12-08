---
description: The two-hour day. Decisions first, then review, then the one thing only Brady can do
---

Brady has about two hours. The system worked while he was away. Walk him through the day in this order and keep the clock. Say the time budget when each part starts. One part at a time: do not print the next until he finishes this one.

Node is at `C:\Users\brady\AppData\Local\Programs\node\node.exe`. Run the box scripts from `C:\Users\brady\Claude\aidinal`.

## 1. Decisions (10 minutes)

Run `node box/decide.js list`. Sort what is waiting by value to Restomo's customers, highest first, and show at most 8. For each: one sentence on what it changes, the files, and the lines added. Ask Yes, No or Mock on each one, by voice or text.

- Record every answer with `node box/decide.js <id> yes|no|mock "<his reason>"`.
- A No is final. Never bring that ticket back.
- A Yes does not land anything. It marks the branch as approved.
- If he wants to see a change first: `node box/decide.js show <id>`.

## 2. Review the drafts (25 minutes)

For each ticket he said Yes or Mock to, and each draft built from a request in `box/inbox/`: show the change in plain words, open a live preview when the repo can run one on this computer, and take his tweaks. Make the tweaks yourself, on the same `box/<id>` branch.

## 3. The one thing only he can do (60 minutes)

Ask what it is, or propose it from what the scorecard and the requests show. This is live work with him: he talks, you build, he watches it change. Use `/live` if he wants the screen beside the orb.

## 4. Ship (15 minutes)

List everything he approved today. Nothing ships without his Yes on that specific item. For each one, follow the repo's own `CLAUDE.md`: in the Restomo repos that is `npm run land`, never a push to main by hand. If landing is not set up on this computer, say so in one sentence and leave the branches ready.

## 5. Tomorrow (10 minutes)

Ask for tomorrow's priorities. Then run `/tickets` for the top one so the students have work overnight, and start it with `node box/run.js --all` in the background if he says go.

End with the scoreboard: `node box/decide.js board`, in two lines.
