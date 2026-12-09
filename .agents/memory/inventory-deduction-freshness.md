---
name: Inventory deduction freshness
description: Product policy for fallback inventory deductions on storefront and other active orders.
---

The background and order-list fallback paths may recover active, non-deleted orders regardless of `createdAt` age, but only when their IDs were not present in the read-only baseline captured before the API accepts traffic. Status updates must skip baseline IDs for deductions and item reconciliation, but must restore stock when an already-deducted active order transitions to an inactive status. Keep normal order-creation deduction immediate; post-baseline first-time status transitions retain the separate short freshness guard.

FTW storefront orders can omit `bulkWeightKg` while keeping the selected portion only in the item's `unit` label. Infer a weight only when that label matches a configured bulk option; ranged options use their configured midpoint. A baseline-protected FTW retry is limited to active, same-day records whose ID date and `createdAt` date match in IST, whose payment is not pending or failed, and whose ledger has no prior deduction.

**Why:** Removing the age cutoff naively would replay existing undeducted orders and alter historical stock. A 24-hour retry crossed IST midnight and began backfilling prior-day delivered orders, so same-day ID/date matching is safer. Storefront display labels may be the only saved record of the configured bulk weight, so treating them as plain item counts either blocks deductions or records an incorrect amount.

**How to apply:** Initialize the baseline before starting the server or fallback timers; filter active statuses in MongoDB before selecting the 200-order batch. Keep old baseline IDs protected, except for the narrow same-day FTW case above, and verify its ledger before deduction. On status updates, allow only the active-to-inactive restoration when the order was already deducted; do not restore a baseline order merely because it is opened or edited while already inactive. For a targeted repair, use the normal batch-aware deduction path and mark the order deducted only after success.