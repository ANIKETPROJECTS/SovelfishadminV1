---
name: Purchase history is reference-only
description: The purchase-history ledger is for recording buying prices and quantities, separate from operational inventory.
---

Purchase-history entries record what was bought, when, and at what price and quantity. They are not inventory receipts and must not update product quantities, batches, inventory costs, selling prices, or inventory movement history. Current stock and selling price shown beside an entry are read-only live values.

**Why:** The user explicitly wants daily purchase records for reference and comparison, separate from inventory price and quantity.

**How to apply:** Keep this ledger separate from vendor purchases and stock adjustment flows. Any future edit, delete, import, or export of reference purchase entries must leave operational inventory unchanged.
