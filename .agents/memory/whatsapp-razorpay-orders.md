---
name: WhatsApp Razorpay orders
description: Preserve the WhatsApp bot's payment behavior in the shared Admin and storefront order database.
---

WhatsApp-created orders use the FTW lifecycle so Admin payment cleanup and inventory restoration continue to apply, carry `source: "whatsapp"`, and use Razorpay Payment Links. Create the internal order only after a verified full-payment event; do not create an order or reserve stock before checkout payment. Keep `PAID` replies as a recovery check. After payment, deduct stock; if stock is unavailable, preserve the paid order and flag it for Admin inventory review instead of marking payment failed.

Any inbound sender may use the WhatsApp bot; test mode does not restrict senders. Keep WhatsApp payments in test mode unless the user explicitly approves switching to live. The paid-payment webhook must be signature-verified, amount-checked, and idempotent.

## Payment link expiry

Razorpay Payment Links require `expire_by` to be at least 15 minutes in the future. Give WhatsApp links a 20-minute expiry margin and keep that timeout separate from the FTW storefront's 10-minute pending-payment timeout.

**Why:** The Admin and storefront share order data, and the user explicitly chose to create WhatsApp orders only after Razorpay confirms payment, accepting that stock is not reserved during checkout.

**How to apply:** Preserve the WhatsApp source check when changing any job that selects FTW orders unless the job explicitly supports WhatsApp Razorpay orders. Keep the bot open to all senders, use the verified payment-link amount and reference when creating the order, and keep the manual `PAID` check available if webhook delivery fails.

**Why:** Razorpay rejected WhatsApp links that inherited the storefront's 10-minute expiration because its API enforces a 15-minute minimum.

**How to apply:** Set WhatsApp's payment-link deadline to 20 minutes without changing the FTW storefront policy.
