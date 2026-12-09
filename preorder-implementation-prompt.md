# Preorder Implementation Prompt

```text
Update this project’s customer-facing ordering flow so customers can place preorders for any active product and published combo, regardless of current stock.

First inspect the existing catalog, product model, combo handling, preorder flow, order API, and inventory rules. Implement this in the project’s existing patterns; don’t create a separate ordering system or change normal ordering behavior.

Requirements:
- In preorder mode, show all active, published products and combos, including items with zero stock or insufficient stock. Don’t require a product to be specifically marked preorder-only just to make it available for preorder.
- Keep normal ordering availability and stock checks unchanged.
- For products stored in bulk by kg, let the customer select from that product’s existing configured weight/portion options, even when current stock is zero. Use the chosen option to calculate the quantity and price correctly, and save it on the order line.
- Don’t show a weight selector for products stored as individual fish or other per-piece items. Don’t invent weight options that aren’t configured for the product.
- Show published combos in preorder mode even when their current stock or component stock is insufficient. Preserve each combo’s configured items and pricing.
- For whole-fish preorders that use the saved per-kg rate, calculate the preorder price using that saved rate. Do not derive it from current fish-count stock.
- Update both the UI and server-side validation so the preorder flow does not reject items just because of current stock or normal/preorder sales-mode settings.
- Save enough product, combo, and selected-weight information with each order for the admin system to display the preorder accurately.
- Follow the project’s existing rules for delivery dates, time slots, payment, and order status. Don’t weaken unrelated validation.
- Don’t reserve or deduct unavailable stock at preorder placement in a way that makes inventory negative. Preserve the project’s existing inventory handling for preorder fulfillment.

Add or update tests for zero-stock products, configured bulk weight options, individual-fish products without weight choices, zero-stock combos, saved per-kg whole-fish pricing, and unchanged normal-order stock checks.

Acceptance criteria:
1. Every active product and published combo can be selected in preorder mode, even at zero stock.
2. Bulk-by-kg products show their configured weight options; per-piece products do not get weight options.
3. The selected option, quantity, and price are saved correctly on the order.
4. Whole-fish preorder pricing uses the saved per-kg rate.
5. Normal ordering still applies its existing stock and availability checks.
6. The frontend and API both accept the intended preorder, and the tests pass.
```
