---
name: WhatsApp category-first ordering
description: Product browsing and per-item cutting selection in the WhatsApp order flow.
---

Prefer a native WhatsApp Flow for selecting category, product, quantity, cutting, and delivery details in one guided form. Keep the existing chat picker as a fallback until the Flow is configured. Do not use Meta Catalog as the bot's product picker.

**Why:** The user chose an in-WhatsApp order form instead of collecting the order through individual chat prompts or the Meta product catalog. Meta requires endpoint-powered Flow routes to be forward-only; current-screen data-exchange responses can refresh a screen without adding a self-edge.

**How to apply:** Keep Flow options backed by current product inventory, saved categories, configured cutting methods, delivery areas, and server-side validation. Make the first screen an unreferenced entry screen, declare only forward edges, and validate endpoint destinations while allowing current-screen refreshes. For `flow_action: "data_exchange"`, omit `flow_action_payload`; answer the endpoint's `INIT` action with the entry screen and its data. If sending a Flow fails, log Meta's error and fall back to the existing chat product picker. Preserve cart limits, order confirmation, and existing payment behavior.
