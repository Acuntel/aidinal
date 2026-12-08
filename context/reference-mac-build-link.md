---
name: reference-mac-build-link
description: "How this PC reaches Brady's Mac for Restomo iPhone (TestFlight) builds, and what still blocks it"
metadata:
  node_type: memory
  type: reference
  originSessionId: 49732813-803a-441f-9863-4df00927b83e
  modified: 2026-12-02T00:55:24.994Z
---

iPhone builds can only run on Brady's Mac (Xcode). This PC cannot build; it can only ask the Mac and watch App Store Connect. Set up 2026-12-01:

- SSH host `restomo-mac` in `~/.ssh/config` on this PC: user `bradyschwartz`, host `Bradys-MacBook-Pro.local`, key `~/.ssh/restomo_mac` (its public half is in the Mac's `authorized_keys`; Remote Login is on).
- On the Mac: repo at `/Users/bradyschwartz/dev/restomo-ios`, Xcode 26.2. Over SSH the PATH lacks Homebrew (`/opt/homebrew/bin`, where xcodegen is) and the App Store Connect variables are missing until `. ~/.appstoreconnect/restomo-asc.sh` is run. So a remote build is: `export PATH=/opt/homebrew/bin:$PATH && . ~/.appstoreconnect/restomo-asc.sh && cd ~/dev/restomo-ios && git pull && BUILD_NUMBER=<n> scripts/release.sh --preview --upload`.
- The Mac sleeps on battery; it must be plugged in and awake to build.
- App Store Connect app id for Restomo Preview (the TestFlight app): 6828353662. Read the newest build with `asc.ps1 "/v1/builds?filter[app]=6828353662&sort=-uploadedDate&limit=2"`; the next BUILD_NUMBER is one above it.
- **Not working yet (2026-12-01):** both machines were on "USC Guest Wireless", on different subnets (PC 10.25.x, Mac 10.23.x); the name did not resolve and port 22 timed out. Campus guest Wi-Fi blocks device-to-device traffic. Direct SSH should work on a home network; for campus it needs Tailscale on both machines (free plan, Brady has not decided).

A TestFlight upload still needs Brady's word each time (see the repo's CLAUDE.md and [[feedback-repo-rules-first]]).
