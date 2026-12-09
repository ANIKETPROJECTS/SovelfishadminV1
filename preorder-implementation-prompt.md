# Preorder Implementation Prompt

```text
Update this project’s customer-facing ordering flow so customers can place preorders for any active product and published combo, regardless of current stock.

First inspect the existing catalog, product model, combo handling, preorder flow, order API, and inventory rules. Implement this in the project’s existing patterns; don’t create a separate ordering system or change normal ordering behavior.

FTW ownership and database contract:
- FTW means an order placed through this customer-facing website. This project is responsible for creating and maintaining all website FTW orders, including preorder records and their payment updates. The Admin system reads and manages these same FTW records.
- Store website orders in the existing shared orders database and `orders` collection through the project’s existing server/API path. Do not create a separate preorder collection or write to the database directly from the browser.
- Before implementing, inspect the existing FTW order creation code, Admin API expectations, and real FTW records. Treat that existing contract as authoritative. Reuse its required field names, types, nested shapes, IDs, and status/payment lifecycle; do not guess a new schema.
- A preorder must be a normal FTW order document with `orderType: "preorder"`—not a different order format. Keep the existing website source marker and FTW order ID format (for example, `#FTWYYYYMMDD<sequence>`), and preserve the Admin’s ability to find, display, update, cancel, and report on it.
- Keep the established order-document structure, including the customer fields, `items` array, totals and discounts, payment fields, delivery/address and hub fields, status, timestamps, and inventory flags. Each item must retain its saved product/combo identity, name, quantity, price, unit, and any configured weight selection or cutting choice using the exact existing item field names. Preserve combo component details if the current contract requires them.
- For online FTW orders, use the existing storefront delivery-fee fields and payment semantics. In this system, FTW storefront fees use `slotCharge` (not the Admin-manual `deliveryCharge` field); FTW payment starts pending, changes to completed after successful payment, and remains failed if payment fails. Match the target project’s current shared contract if its exact field names differ.
- New preorder records must not reserve or deduct current stock at checkout. Set and maintain the inventory flags exactly as the Admin expects for an undeducted preorder; fulfillment must continue to follow the existing preorder lifecycle.

Requirements:
- In preorder mode, show all active, published products and combos, including items with zero stock or insufficient stock. Don’t require a product to be specifically marked preorder-only just to make it available for preorder.
- Keep normal ordering availability and stock checks unchanged.
- For products stored in bulk by kg, let the customer select from that product’s existing configured weight/portion options, even when current stock is zero. Use the chosen option to calculate the quantity and price correctly, and save it on the order line.
- Don’t show a weight selector for products stored as individual fish or other per-piece items. Don’t invent weight options that aren’t configured for the product.
- Show published combos in preorder mode even when their current stock or component stock is insufficient. Preserve each combo’s configured items and pricing.
- For whole-fish preorders that use the saved per-kg rate, calculate the preorder price using that saved rate. Do not derive it from current fish-count stock.
- Update both the UI and server-side validation so the preorder flow does not reject items just because of current stock or normal/preorder sales-mode settings.
- Save enough product, combo, and selected-weight information with each FTW order for the admin system to display the preorder accurately.
- Follow the project’s existing rules for delivery dates, time slots, payment, and order status. Don’t weaken unrelated validation.
- Don’t reserve or deduct unavailable stock at preorder placement in a way that makes inventory negative. Preserve the project’s existing inventory handling for preorder fulfillment.

Add or update tests for zero-stock products, configured bulk weight options, individual-fish products without weight choices, zero-stock combos, saved per-kg whole-fish pricing, unchanged normal-order stock checks, FTW document creation, and Admin/API compatibility with the saved preorder record.

Acceptance criteria:
1. Every active product and published combo can be selected in preorder mode, even at zero stock.
2. Bulk-by-kg products show their configured weight options; per-piece products do not get weight options.
3. The selected option, quantity, and price are saved correctly on the order.
4. Whole-fish preorder pricing uses the saved per-kg rate.
5. The website creates a standard FTW document in the shared orders collection, and the Admin can read and manage it without a schema conversion.
6. The preorder is not deducted from current stock at checkout.
7. Normal ordering still applies its existing stock and availability checks.
8. The frontend and API both accept the intended preorder, and the tests pass.
```
