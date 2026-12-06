---
name: Manual product availability
description: How manual sellability relates to inventory status on product records.
---

Manual sellability is stored as `isAvailable`. Keep the legacy `status` field synchronized to `available` or `unavailable` when the admin changes sellability, for clients that still depend on it. Do not map the availability toggle to `out_of_stock`; stock status is based on inventory quantity.

**Why:** The product editor and list toggle previously shared one status field, so unavailable products appeared available and turning them off changed a product to out of stock despite positive inventory.

**How to apply:** Use `isAvailable` for admin product availability and POS eligibility. For legacy records without it, infer unavailable from `status: unavailable` or `status: out_of_stock`; when an explicit boolean exists, it takes precedence.
