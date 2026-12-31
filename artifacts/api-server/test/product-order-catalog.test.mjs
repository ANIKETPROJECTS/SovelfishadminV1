import test from "node:test";
import assert from "node:assert/strict";
import { buildProductOrderOptions } from "../src/services/product-order-catalog.mjs";

const NOW = new Date("2026-12-25T00:00:00.000Z");

test("website order catalog includes in-stock products and excludes unavailable and preorder-only items", () => {
  const options = buildProductOrderOptions([
    { _id: "p1", name: "Prawns", variantLabel: "500 g", price: 350, quantity: 4, unit: "pack" },
    { _id: "p2", name: "Out of stock", price: 100, quantity: 0, unit: "kg" },
    { _id: "p3", name: "Unavailable", price: 100, quantity: 4, isAvailable: false },
    { _id: "p4", name: "Preorder only", price: 100, quantity: 4, salesMode: "preorder_only" },
  ], [], NOW);

  assert.equal(options.length, 1);
  assert.equal(options[0].name, "Prawns (500 g)");
  assert.equal(options[0].price, 350);
  assert.equal(options[0].availableQuantity, 4);
  assert.ok(!("imageUrl" in options[0]));
});

test("website order catalog keeps stock-limited whole-fish, bulk, and combo options", () => {
  const options = buildProductOrderOptions([
    {
      _id: "fish1",
      name: "Whole Fish",
      fishInventoryMode: "whole_fish",
      batches: [{
        _id: "batch1",
        batchNumber: "B-1",
        quantity: 2,
        fishWeightKg: 1.2,
        fishPrice: 840,
        expiryDate: "2027-01-01",
      }],
    },
    {
      _id: "bulk1",
      name: "Bulk Fish",
      fishInventoryMode: "bulk_portions",
      fishPricePerKg: 600,
      quantity: 2,
      bulkPortionOptions: [{ weightKg: 0.5 }],
    },
    { _id: "prawns", name: "Prawns", price: 400, quantity: 5 },
  ], [{
    _id: "combo1",
    name: "Family Combo",
    price: 1000,
    discountedPrice: 900,
    isActive: true,
    includes: [{ productId: "prawns", quantity: 2 }],
  }], NOW);

  assert.ok(options.some((item) =>
    item.optionKey === "fish:fish1:batch1" && item.price === 840 && item.availableQuantity === 2));
  assert.ok(options.some((item) =>
    item.optionKey === "bulk:bulk1:0.500" && item.price === 300 && item.availableQuantity === 4));
  assert.ok(options.some((item) =>
    item.optionKey === "combo:combo1" && item.price === 900 && item.availableQuantity === 2));
});
