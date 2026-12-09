# Frontend implementation prompt: Bulk sections

Implement storefront support for the **Bulk** content type in this separate ordering-system project. This storefront is responsible for website orders (FTW orders), so preserve its existing FTW checkout, order persistence, payment, stock, and fulfillment flows. Inspect the current code and data contracts before changing them; do not replace the order model or invent a parallel checkout path.

## Admin data contract

The admin menu API returns Bulk sections in the existing sections response. A Bulk section has the persisted API type `type: "offer_bulk"` and an `offerItems` array. The admin UI label is **Bulk**; retain `offer_bulk` as the API/database enum:

```json
{
  "_id": "section-id",
  "title": "Offer title",
  "type": "offer_bulk",
  "sortOrder": 1,
  "isActive": true,
  "offerItems": [
    {
      "productId": "product-mongodb-id",
      "priceOverride": 275,
      "isFree": false,
      "cuttingOptions": [
        { "id": "clean-id", "name": "Clean", "price": 0 },
        { "id": "special-cut-id", "name": "Special cut", "price": 25 }
      ]
    },
    {
      "productId": "free-product-mongodb-id",
      "priceOverride": null,
      "isFree": true,
      "cuttingOptions": []
    }
  ]
}
```

- Resolve each `productId` against the existing product catalog data already used by the storefront. The section contains product IDs and section-specific settings, not copies of full product records.
- `priceOverride` is an optional, non-negative number. `null` means use the product’s normal storefront price-resolution logic. An override applies only inside this Bulk section.
- `isFree: true` means this product’s product price is zero in this section. It must not change the product’s normal price in other sections or pages.
- `cuttingOptions` are custom choices for this product in this section only. Each option has a stable `id`, `name`, and extra `price`; `price: 0` means free. These must not replace or modify the product’s original cutting methods.
- The existing product and section APIs are authenticated/admin-facing in some deployments. Inspect this project’s menu-data source and use its existing public storefront API or server-side integration to expose the same fields. Do not put admin credentials in browser code.

## Storefront behavior

1. Render active sections with `type: "offer_bulk"` in their configured order and show the title plus all selected products. Label this content type **Bulk**. Support one product or many.
2. Use the catalog product record for the name, image, unit/weight choices, availability details, and ordinary price. Apply `priceOverride` only while rendering and ordering that product from this section. Do not mutate shared product state or catalog data.
3. Show `isFree` products as **Free** in this section. Let the customer explicitly select a free product; include it at zero product price only when the cart also contains at least one paid product from the same Bulk section. Do not automatically create repeated free quantities or apply the free flag outside this section.
4. For each product in the section, show its `cuttingOptions` as choices scoped to that Bulk entry. Follow the storefront’s existing rule for cutting selection (at most one choice per order line, or none). Add the chosen option’s `price` as an extra charge. A free product stays zero-priced, but a separately priced cutting option remains an extra charge.
5. Keep ordinary product listings, combos, other sections, base prices, and original cutting methods unchanged.
6. Add selected items to the existing cart and FTW checkout. Use the project’s existing stock/availability and order validation rules; do not create a separate order flow or bypass server-side checks.
7. Persist an immutable price snapshot in the existing FTW order item structure: the effective product price, whether it was free, and the selected custom cutting option’s ID/name/price (when selected). Also preserve the section reference using the project’s existing field conventions. Inspect the existing FTW order schema first and make the smallest compatible extension; do not re-read current product prices to rewrite an already-created order.
8. Ensure server-side order totals use the same price snapshot as the cart display, including custom-option fees, and reject a free-only Bulk purchase. Preserve existing tax, delivery, payment, inventory-deduction, and fulfillment behavior.

## Validation and compatibility

- Handle missing or deleted product IDs safely: skip invalid entries or show an appropriate unavailable-item message without crashing the whole menu.
- Treat absent `offerItems` as an empty list. Do not reinterpret existing `"products"` or `"combos"` sections as Bulk.
- Do not apply an offer override to a product fetched for another section, even if that same product appears in both places.
- Preserve existing product IDs, SKU/variant/weight handling, and item quantity semantics. Do not merge distinct weight variants into one product.
- Keep mobile layout and accessibility usable: product names, free status, price, weight/variant, and custom-option fees must remain clear.

## Acceptance checks

- An active Bulk section with one product renders correctly.
- A section with multiple products shows each product’s own override, free flag, and custom options.
- A blank/null override uses the normal catalog price; a numeric override affects only this section.
- A free product is zero-priced only in this section and cannot be checked out without a paid item from that same section.
- A selected custom cutting option is stored on the FTW order line with its fee; unselected options add no charge.
- The FTW order stores the effective price and option snapshot, and existing orders remain unchanged if the catalog is edited later.
- Existing product, combo, cart, checkout, payment, stock, and fulfillment behavior continues to work.

Before implementation, trace the current menu response, cart item shape, FTW order schema, and server-side total calculation. Reuse those contracts and report any required API response changes separately rather than adding browser-side database access.
