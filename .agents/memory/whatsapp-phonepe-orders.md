---
name: WhatsApp PhonePe orders
description: Preserve the WhatsApp bot's payment behavior in the shared Admin and storefront order database.
---

WhatsApp-created orders use the FTW lifecycle so Admin payment cleanup and inventory restoration continue to apply, but carry `source: "whatsapp"` and use PhonePe. Exclude this source from storefront-only UPI/Razorpay repair and existing FTW payment-template sweeps.

Any inbound sender may use the WhatsApp bot; test mode does not restrict senders. Keep PhonePe sandbox as the default and do not add a sender allowlist unless the user asks. Confirmed normal orders still appear in Admin and reserve stock.

**Why:** The Admin and storefront share order data, the user chose PhonePe for the scripted WhatsApp ordering flow, and explicitly approved removing the single-sender restriction after being informed that anyone messaging the number could confirm an order.

**How to apply:** Preserve the WhatsApp source check when changing any job that selects FTW orders unless the job explicitly supports PhonePe WhatsApp orders. Keep the bot open to all senders and disclose the shared-order and stock effects when guiding tests.
