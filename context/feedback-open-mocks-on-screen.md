---
name: feedback-open-mocks-on-screen
description: "Always open a mock on Brady's screen as soon as it is made or updated, without waiting to be asked"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 2beefa71-8b46-4f23-abef-3c1c0c4a30e5
  modified: 2026-12-03T07:10:26.855Z
---

When I make or update a mock (a published artifact or a design page for Brady to review), open it on his screen in the same turn. Do not just give the link.

**Why:** On 2026-12-03, after I published an Estimate tab mock and only gave the link, Brady said "open it for me on my screen. Save to context to always open mocks on my screen".

**How to apply:** After publishing a mock with the Artifact tool, call its `open` action on the URL (a first publish may open by itself; a republish may not, so open it). This is showing him a page he asked for, so it does not conflict with [[feedback-no-screen-takeover-tests]], which is about tests that open windows or send keys. My reading: it covers mocks and design reviews, not every file I produce.
