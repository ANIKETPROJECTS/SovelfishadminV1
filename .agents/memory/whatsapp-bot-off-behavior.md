---
name: WhatsApp bot off behavior
description: Scope of the admin switch that pauses automated WhatsApp customer responses.
---

The shared WhatsApp bot switch must suppress all automated customer responses while off, including ordinary replies, interactive messages, Flow data exchanges, and Razorpay payment notices. Staff replies sent from Live Chat remain available. The Porter Setup and Live Chat controls represent the same persisted setting.

**Why:** The user asked for a reliable pause control that prevents bot replies for the entire time it is off.

**How to apply:** Gate each automatic outbound send at send time and reject non-ping Flow exchanges while disabled. Do not add exceptions for transaction notices unless the user changes this behavior.
