---
name: WhatsApp payment template scope
description: User-approved scope for wiring Meta WhatsApp templates into Fresh Stock Xchange.
---

For Meta WhatsApp Cloud API integration, wire only `payment_successful` and `payment_failed_retry` until the user asks to integrate the other templates. Leave order confirmation, delivery, and cancellation template behavior unchanged.

**Why:** The user created all templates but explicitly asked to implement the two payment templates first and handle the others later.

**How to apply:** Keep Meta payment notifications isolated from the existing order-status template senders. Do not change their provider or template names as part of payment-template work.
