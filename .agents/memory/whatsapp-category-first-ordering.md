---
name: WhatsApp category-first ordering
description: Product browsing and per-item cutting selection in the WhatsApp order flow.
---

WhatsApp ordering should show product categories first, then products in the selected category. For products with configured cutting methods, ask for one method or no cutting before quantity. After each line, let the customer add another product or continue to checkout. Do not use Meta Catalog as the bot's product picker.

**Why:** The user chose a chat-based ordering flow instead of Meta Catalog because their WhatsApp-focused Meta app does not expose the needed Catalog API permission.

**How to apply:** Keep the flow powered by current product options, saved categories, and each product's configured cutting methods. Preserve stock and price validation, cart limits, and existing order/payment behavior.
