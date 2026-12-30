---
name: WhatsApp message throughput
description: Keep inbound bot replies fast across multiple concurrent customer chats.
---

Process inbound messages for different senders concurrently, but process messages from the same sender in order. A slow welcome inventory lookup or multi-message send must not block unrelated customer chats.

**Why:** The user said the system must handle multiple people quickly. The old global sequential worker allowed a slow reply to hold up every queued chat.

**How to apply:** Keep webhook work queued and kicked immediately, use a bounded worker pool with per-sender ordering, and log queue wait and processing time without logging customer message text or phone numbers.
