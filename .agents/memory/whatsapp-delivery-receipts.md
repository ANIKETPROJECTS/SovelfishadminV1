---
name: WhatsApp delivery receipt diagnostics
description: Distinguish Meta API acceptance from delivery to the recipient's phone.
---

Do not treat a successful Meta send API response as proof that a recipient received the message. Match outbound message IDs to `sent`, `delivered`, `read`, or `failed` webhook receipts and compare provider timestamps before changing send ordering or blaming a client. Log only a stable one-way hash of message IDs because raw WhatsApp IDs may encode recipient information.

**Why:** The welcome flow can have both API sends accepted immediately while the recipient still reports a multi-minute gap; acceptance logs alone cannot identify where delivery stalled.

**How to apply:** Hash Meta message IDs consistently for outbound timing and webhook receipt logs; record receipt states and provider timestamps without logging raw IDs, recipient phone numbers, or message text.
