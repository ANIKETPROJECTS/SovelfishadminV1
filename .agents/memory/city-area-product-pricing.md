---
name: City/area delivery fee
description: Business rules for customer city/area selection and order-level delivery fees.
---

For delivery orders, the customer must select a city/area from the active list for the chosen sub-hub. Keep catalog product prices unchanged and add the selected area's configured charge once as an order-level delivery fee. Do not add a pincode-based fee; postal codes remain address data.

**Why:** The user changed the pricing rule: area charges should affect delivery only, not inflate each product's price.

**How to apply:** Keep the city/area list and its charge in the sub-hub's MongoDB database, validate the selected value when placing or editing delivery orders, and include the fee once in the order total. Keep item prices and custom items unchanged.
