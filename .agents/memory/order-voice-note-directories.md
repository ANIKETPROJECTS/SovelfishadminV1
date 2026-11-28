---
name: Order voice-note directory scope
description: User requirement for sub-hub-specific VPS folders for FTW order audio recordings.
---

Each sub-hub should have its own configurable VPS audio-recordings directory. Playback and completion cleanup use the directory saved for the order's sub-hub.

**Why:** the user asked for an Audio recordings section beside Banner Videos so each sub-hub can point to the folder where its recordings are stored.

**How to apply:** use the per-sub-hub folder for order playback and deletion; use the legacy global environment path only when no sub-hub path is configured.
