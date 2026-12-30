---
name: WhatsApp direct Flow ordering
description: Start regular WhatsApp orders directly in the in-chat form and page delivery locations.
---

When a customer taps “I want to order,” open the native WhatsApp Flow directly and treat it as a normal order. Keep category, product, optional cutting, quantity, and address selection inside that form. Do not offer preorder selection or fall back to the old category-by-category chat picker; if the Flow is unavailable, direct the customer to staff.

On the item screen, show the cart summary without a separate cart item-count or item-limit line. Do not ask for quantity: each Add item action adds one unit, and repeated additions increment the cart line.

The welcome message should show only the greeting and currently available product stock/prices, followed by two actions: a direct website link and the WhatsApp order Flow. Do not add a prompt asking what the customer wants or a visible staff button.

Meta Dropdown components do not provide built-in search and accept at most 200 options without images. For larger location lists, provide a separate text search and page the matching results from the server with at most 180 real locations per page plus navigation entries. Meta accepts `init-value` only on components outside a `Form`; keep inputs at the screen level when their values must be refreshed. Use a Footer `data_exchange` action for server-backed search instead of a Dropdown action inside a Form.

**Why:** The user changed the WhatsApp ordering path to open the form immediately, remove the old chat picker, use regular orders only, and expose all configured delivery locations despite Meta's dropdown limit. Meta rejected init-values inside the delivery Form and rejected its component-level data exchange action.

**How to apply:** Keep Flow options backed by current product inventory, saved categories, configured cutting methods, delivery areas, and server-side validation. Make the first screen an unreferenced entry screen, declare only forward edges, and validate endpoint destinations while allowing same-screen data refreshes. For `flow_action: "data_exchange"`, omit `flow_action_payload`; answer `INIT` with the entry screen and its data. If sending a Flow fails, log Meta's error and direct the customer to staff instead of opening the old chat picker.
