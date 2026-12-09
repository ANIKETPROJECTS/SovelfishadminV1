import test from "node:test";
import assert from "node:assert/strict";
import { normalizeOfferBulkItems } from "../src/services/offer-bulk-section.mjs";

test("normalizes offer-only price overrides, free products, and custom cutting prices", () => {
  const result = normalizeOfferBulkItems([
    {
      productId: "product-paid",
      priceOverride: "275.5",
      isFree: false,
      cuttingOptions: [
        { id: "clean", name: "Clean", price: "" },
        { id: "butterfly", name: "Butterfly cut", price: "25" },
      ],
    },
    {
      productId: "product-free",
      priceOverride: null,
      isFree: true,
      cuttingOptions: [],
    },
  ]);

  assert.deepEqual(result, {
    valid: true,
    items: [
      {
        productId: "product-paid",
        priceOverride: 275.5,
        isFree: false,
        cuttingOptions: [
          { id: "clean", name: "Clean", price: 0 },
          { id: "butterfly", name: "Butterfly cut", price: 25 },
        ],
      },
      {
        productId: "product-free",
        priceOverride: null,
        isFree: true,
        cuttingOptions: [],
      },
    ],
  });
});

test("rejects duplicate products and duplicate custom option names", () => {
  assert.equal(
    normalizeOfferBulkItems([
      { productId: "product-1" },
      { productId: "product-1" },
    ]).errorMessage,
    "A product can only be selected once in an Offer|Bulk section.",
  );
  assert.equal(
    normalizeOfferBulkItems([
      {
        productId: "product-1",
        cuttingOptions: [
          { id: "one", name: "Clean" },
          { id: "two", name: " clean " },
        ],
      },
    ]).errorMessage,
    "Custom cutting options for product product-1 cannot have duplicate names.",
  );
});

test("requires at least one paid product when an offer contains a free product", () => {
  const result = normalizeOfferBulkItems([
    { productId: "product-1", isFree: true },
  ]);

  assert.equal(result.valid, false);
  assert.match(result.errorMessage, /must also include at least one paid product/);
});

test("rejects negative override prices and cutting-option fees", () => {
  assert.equal(
    normalizeOfferBulkItems([{ productId: "product-1", priceOverride: -1 }]).valid,
    false,
  );
  assert.equal(
    normalizeOfferBulkItems([{
      productId: "product-1",
      cuttingOptions: [{ id: "cut", name: "Special cut", price: -1 }],
    }]).valid,
    false,
  );
});
