---
name: WhatsApp payment template scope
description: User-approved scope for wiring Meta WhatsApp templates into Fresh Stock Xchange.
---

Use the Meta WhatsApp Cloud API for these six operational templates: `payment_successful`, `payment_failed_retry`, `order_confirmed`, `order_out_for_delivery`, `order_delivered`, and `order_cancelled`. Do not assume that unrelated marketing or authentication templates should be sent.

**Why:** The user initially asked to integrate payment templates first, then explicitly requested the other approved order-status templates as well.

**How to apply:** Keep all six transactional template names and their approved variable order exact. Keep marketing and OTP templates out of order-lifecycle changes unless the user separately asks for them.
