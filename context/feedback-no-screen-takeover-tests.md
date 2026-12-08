---
name: feedback-no-screen-takeover-tests
description: "Do not open windows or send keystrokes on Brady's screen to test things; test without taking over the screen"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 00bfcc16-6636-4b03-91fb-cd69fffea296
  modified: 2026-11-29T23:55:11.427Z
---

On 2026-11-29, while I was testing a keyboard shortcut by opening terminal windows and sending synthetic key presses, Brady stopped the run and said: "dont take over screen to run tests just do itnernally".

**Why:** he was using the computer; pop-up windows and injected keys interrupt him (and his own typing can land in the test window).
**How to apply:** test with checks that open no windows and send no keys (syntax validation, logic checks, reading logs). If something can only be proven by pressing real keys on screen, say so and let him try it rather than driving the screen. My interpretation: this applies to any visible automation on his desktop, not just this shortcut.

Related: [[feedback-communication-style]].
