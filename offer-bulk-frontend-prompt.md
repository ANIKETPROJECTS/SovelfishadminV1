# Frontend implementation prompt: Bulk offers

Implement storefront support for the **Bulk** content type in this separate ordering-system project. This storefront is responsible for website orders (FTW orders), so preserve its existing FTW checkout, order persistence, payment, stock, and fulfillment flows. Inspect the current code and data contracts before changing them; do not replace the order model or invent a parallel checkout path.

## Admin data contract

The admin manages Bulk in two separate records:

1. A **Bulk section** is a basic menu grouping in the existing sections collection. It has no product or offer configuration. Its persisted `type` is `"offer_bulk"`:

```json
{
  "_id": "section-id",
  "title": "Weekend Bulk Offers",
  "type": "offer_bulk",
  "sortOrder": 1,
  "isActive": true
}
```

2. Each **Bulk offer** is a separate record in the sub-hub’s `bulkOffers` collection. An offer belongs to one Bulk section through `sectionId`, and can contain one or many products:

```json
{
  "_id": "bulk-offer-id",
  "name": "Pomfret Family Deal",
  "sectionId": "section-id",
  "sortOrder": 1,
  "isActive": true,
  "items": [
    {
      "productId": "product-mongodb-id",
      "priceOverride": 275,
      "isFree": false,
      "weightOptions": [
        {
          "id": "weight-500g-id",
          "weight": "500 g",
          "priceOverride": 140,
          "pieces": "4–5 pieces",
          "serves": "Serves 2"
        },
        {
          "id": "weight-1kg-id",
          "weight": "1 kg",
          "priceOverride": null,
          "pieces": "",
          "serves": ""
        }
      ],
      "cuttingOptions": [
        { "id": "clean-id", "name": "Clean", "price": 0 },
        { "id": "special-cut-id", "name": "Special cut", "price": 25 }
      ]
    },
    {
      "productId": "free-product-mongodb-id",
      "priceOverride": null,
      "isFree": true,
      "weightOptions": [],
      "cuttingOptions": []
    }
  ]
}
```

- The admin offer API endpoints are `GET/POST /api/sub-hubs/{subHubId}/menu/bulk-offers` and `PUT/DELETE /api/sub-hubs/{subHubId}/menu/bulk-offers/{offerId}`. Public storefront code must use the existing public menu-data API or a server-side integration; never put admin credentials in browser code.
- Resolve each `productId` against the existing product catalog data. The offer stores IDs and offer-specific settings, not full copies of products.
- `priceOverride` is optional and non-negative. `null` means use normal storefront price resolution. An override applies only inside that offer.
- `isFree: true` makes this product’s product price zero within this offer only, regardless of item or weight-option price overrides. It must not alter the catalog price or any other offer. A separately priced cutting option remains an extra charge.
- `weightOptions` is an optional list of offer-only weight choices for that product. Each choice has a stable `id`, required display `weight`, optional non-negative `priceOverride`, and optional `pieces` and `serves` text. A blank/null option price inherits the product’s offer `priceOverride`, or the normal catalog price when that is also blank. These choices do not create or modify catalog product/variant records.
- `cuttingOptions` are offer-specific choices. Each option has a stable `id`, `name`, and extra `price`; `price: 0` means free. The admin may copy the product’s existing cutting methods as independent starting options. These must not replace or modify original product methods.
- Existing legacy section records may have an embedded `offerItems` array. The admin API migrates that data into one separate Bulk offer associated with the section. New code must use the separate `bulkOffers` records.

## Storefront behavior

1. Render active `"offer_bulk"` sections in their configured order. For each section, find its active Bulk offers by matching the offer’s `sectionId`; show offers in `sortOrder` order. The section is only a container; it has no products of its own.
2. Show each offer’s name and products. Support multiple distinct offers inside one Bulk section and multiple products inside one offer.
3. Use catalog records for product name, image, availability, and normal price. Apply item and selected weight-option prices only inside the current offer; do not mutate shared product state or catalog data.
4. If a product has `weightOptions`, let the customer select one of them and show its weight plus any configured Pieces/Serves details. If no weight option is selected, use the product’s offer price. For a selected weight option, use its non-null `priceOverride`; otherwise inherit the product’s offer price and then its normal catalog price. When `isFree` is true, the product price remains zero regardless of the selected weight option.
5. Show `isFree` products as **Free** within their offer. Let customers explicitly select a free product; include it at zero product price only when the cart also contains at least one paid product from that same offer. Do not automatically create repeated free quantities or apply the free flag outside the offer.
6. Show each product’s `cuttingOptions` as choices scoped to that offer. Follow the existing cutting rule (at most one choice per order line, or none). Add a chosen option’s `price` as an extra charge. A free product stays zero-priced, but a separately priced cutting option remains an extra charge.
7. Keep ordinary product listings, combos, other sections, base prices, and original cutting methods unchanged.
8. Add selected items to the existing cart and FTW checkout. Use existing stock/availability and order-validation rules; do not create a separate order flow or bypass server-side checks.
9. Persist an immutable price and configuration snapshot in the existing FTW order item structure: effective product price, whether it was free, selected weight option ID/weight/price/Pieces/Serves (when selected), and selected custom cutting option ID/name/price (when selected). Also preserve the Bulk section and offer references using existing field conventions. Inspect the FTW order schema first and make the smallest compatible extension; do not rewrite existing orders using current catalog prices.
10. Ensure server-side totals use the same price snapshot as the cart, including custom-option fees, and reject a free-only purchase within each offer. Preserve tax, delivery, payment, inventory deduction, and fulfillment behavior.

## Validation and compatibility

- Handle missing/deleted sections, offers, or product IDs safely; do not crash the whole menu.
- Treat missing offer records as an empty list. Do not reinterpret ordinary `"products"` or `"combos"` sections as Bulk.
- Do not apply an offer override to a product fetched for another section, even if that same product appears in both places.
- Preserve existing product IDs, SKU/variant/weight handling, and item quantity semantics. Do not merge distinct weight variants into one product.
- Keep mobile layout and accessibility usable: product names, free status, price, weight/variant, and custom-option fees must remain clear.

## Acceptance checks

- A basic active Bulk section can contain multiple separate offers.
- Each offer renders its products and its own price overrides, free flags, and cutting options.
- A blank/null override uses the normal catalog price; a numeric override affects only its offer.
- A selected weight option shows its Pieces/Serves details when configured. Its own price override wins; otherwise it inherits the offer item price and then the catalog price.
- A free product remains zero-priced for every selected weight option; any custom cutting surcharge remains separate.
- A free product is zero-priced only in its offer and cannot be checked out without a paid item from that same offer.
- A selected custom cutting option is stored on the FTW order line with its fee; unselected options add no charge.
- The selected weight option and its price/Pieces/Serves values are snapshotted on the FTW order line; changes to the Bulk offer later do not rewrite existing orders.
- The FTW order stores the effective price and option snapshot, and existing orders remain unchanged if the catalog is edited later.
- Existing product, combo, cart, checkout, payment, stock, and fulfillment behavior continues to work.

Before implementation, trace the current section and offer menu responses, cart item shape, FTW order schema, and server-side total calculation. Reuse those contracts and report any required API response changes separately rather than adding browser-side database access.
