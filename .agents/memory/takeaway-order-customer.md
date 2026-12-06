---
name: Takeaway customer details
description: Customer information is optional for takeaway orders in the Admin POS.
---

Admin takeaway orders may be created without selecting or entering a customer. Delivery orders still require customer details and a valid delivery address. When a takeaway order has no customer name, show it as a walk-in order in Admin.

**Why:** The user requested customer information be optional for takeaway orders.

**How to apply:** Keep the POS and order-create API validation conditional on delivery type. Do not create an incomplete customer record when a takeaway order has no name or contact.
