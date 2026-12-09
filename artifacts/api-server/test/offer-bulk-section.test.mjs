import test from "node:test";
import assert from "node:assert/strict";
import { normalizeOfferBulkItems } from "../src/services/offer-bulk-section.mjs";

test("normalizes offer-only price overrides, free products, and custom cutting prices", () => {
  const result = normalizeOfferBulkItems([
    {
      productId: "product-paid",
      priceOverride: "275.5",
      isFree: false,
      weightOptions: [
        { id: "weight-500", weight: "500 g", priceOverride: "140", pieces: "4–5 pieces", serves: "Serves 2" },
        { id: "weight-1kg", weight: "1 kg", priceOverride: null, pieces: "", serves: "" },
      ],
      cuttingOptions: [
        { id: "clean", name: "Clean", price: "" },
        { id: "butterfly", name: "Butterfly cut", price: "25" },
      ],
    },
    {
      productId: "product-free",
      priceOverride: null,
      isFree: true,
      weightOptions: [],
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
        weightOptions: [
          { id: "weight-500", weight: "500 g", priceOverride: 140, pieces: "4–5 pieces", serves: "Serves 2" },
          { id: "weight-1kg", weight: "1 kg", priceOverride: null, pieces: "", serves: "" },
        ],
        cuttingOptions: [
          { id: "clean", name: "Clean", price: 0 },
          { id: "butterfly", name: "Butterfly cut", price: 25 },
        ],
      },
      {
        productId: "product-free",
        priceOverride: null,
        isFree: true,
        weightOptions: [],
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
    "A product can only be selected once in a Bulk section.",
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

test("rejects invalid or duplicate Bulk weight options", () => {
  assert.match(
    normalizeOfferBulkItems([{
      productId: "product-1",
      weightOptions: [{ weight: "   " }],
    }]).errorMessage,
    /needs a weight label/,
  );
  assert.match(
    normalizeOfferBulkItems([{
      productId: "product-1",
      weightOptions: [
        { id: "small", weight: "500 g" },
        { id: "large", weight: " 500 G " },
      ],
    }]).errorMessage,
    /duplicate labels/,
  );
  assert.equal(
    normalizeOfferBulkItems([{
      productId: "product-1",
      weightOptions: [{ weight: "1 kg", priceOverride: -1 }],
    }]).valid,
    false,
  );
  assert.equal(
    normalizeOfferBulkItems([{
      productId: "product-1",
      weightOptions: [{ id: "same", weight: "500 g" }],
      cuttingOptions: [{ id: "same", name: "Clean" }],
    }]).valid,
    false,
  );
});
