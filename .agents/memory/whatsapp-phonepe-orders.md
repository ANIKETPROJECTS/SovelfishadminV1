---
name: WhatsApp PhonePe orders
description: Preserve the WhatsApp bot's payment behavior in the shared Admin and storefront order database.
---

WhatsApp-created orders use the FTW lifecycle so Admin payment cleanup and inventory restoration continue to apply, but carry `source: "whatsapp"` and use PhonePe. Exclude this source from storefront-only UPI/Razorpay repair and existing FTW payment-template sweeps.

**Why:** The Admin and storefront share order data, and the user chose PhonePe for the scripted WhatsApp ordering flow.

**How to apply:** When changing any job that selects FTW orders, preserve the WhatsApp source check unless the job explicitly supports PhonePe WhatsApp orders.
