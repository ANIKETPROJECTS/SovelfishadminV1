---
name: WhatsApp Razorpay orders
description: Preserve the WhatsApp bot's payment behavior in the shared Admin and storefront order database.
---

WhatsApp-created orders use the FTW lifecycle so Admin payment cleanup and inventory restoration continue to apply, carry `source: "whatsapp"`, and use Razorpay Payment Links. The bot checks link status when the customer replies `PAID`. Keep payment records linked to the internal order and avoid applying storefront-only payment repairs to WhatsApp orders.

Any inbound sender may use the WhatsApp bot; test mode does not restrict senders. Keep WhatsApp payments in test mode unless the user explicitly approves switching to live. Confirmed normal orders still appear in Admin and reserve stock.

**Why:** The Admin and storefront share order data, and the user switched the WhatsApp payment provider from PhonePe to Razorpay while preserving the existing order and inventory lifecycle.

**How to apply:** Preserve the WhatsApp source check when changing any job that selects FTW orders unless the job explicitly supports WhatsApp Razorpay orders. Keep the bot open to all senders and disclose the shared-order and stock effects when guiding tests.
