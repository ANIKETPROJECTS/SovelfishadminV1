---
name: WhatsApp delivery receipt diagnostics
description: Distinguish Meta API acceptance from delivery to the recipient's phone.
---

Do not treat a successful Meta send API response as proof that a recipient received the message. Match outbound message IDs to `sent`, `delivered`, `read`, or `failed` webhook receipts and compare provider timestamps before changing send ordering or blaming a client.

**Why:** The welcome flow can have both API sends accepted immediately while the recipient still reports a multi-minute gap; acceptance logs alone cannot identify where delivery stalled.

**How to apply:** Log Meta message IDs with outbound send timings, then log webhook receipt states and provider timestamps without logging recipient phone numbers or message text.
