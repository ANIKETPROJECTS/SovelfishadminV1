---
name: Product sales modes
description: The supported product availability choices for normal and preorder ordering.
---

Products support only two sales modes: `normal` and `preorder_only`. The combined normal-and-preorder mode was intentionally retired. Preorder-only products may additionally use `preorderAvailability` with `type: "all"`, `type: "weekdays"` plus weekday numbers (`0` Sunday through `6` Saturday), `type: "date_range"` with inclusive `startDate` and `endDate` values, or `type: "date_range_and_weekdays"` where both conditions must pass.

Admin POS preorders are an order flow, not a product sales mode: they may include any non-archived, manually available product or eligible combo regardless of current stock or sales mode. Keep each product's configured preorder date/weekday schedule. Normal orders still exclude `preorder_only` products.

**Why:** Admins need to take advance orders for regular products and combos even when stock is currently zero, without changing the product's normal/preorder-only sales configuration.

**How to apply:** Keep new product forms, imports, and product-level sales-mode validation aligned to `normal` and `preorder_only`. Treat any legacy combined-mode record as normal rather than offering or creating it. In Admin POS preorder mode, include eligible products and combos regardless of stock or product sales mode, while honoring saved date/weekday schedules and manual availability. Remove cart items that no longer match the selected date. In the POS calendar, allow the union of schedules before selection, then restrict dates to the intersection of all selected products.