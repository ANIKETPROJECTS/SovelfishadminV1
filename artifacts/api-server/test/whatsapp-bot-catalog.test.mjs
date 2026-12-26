import test from "node:test";
import assert from "node:assert/strict";
import { buildWhatsAppCatalogOptions } from "../src/services/whatsapp-bot-catalog.mjs";

const NOW = new Date("2026-12-25T00:00:00.000Z");

const products = [
  {
    _id: "standard-1",
    name: "Prawns",
    price: 400,
    quantity: 5,
    unit: "kg",
    category: "Seafood",
    cuttingMethods: ["Clean and cut", "Fillet"],
    status: "available",
  },
  {
    _id: "bulk-1",
    name: "Bulk fish",
    price: 300,
    fishPricePerKg: 300,
    quantity: 2,
    unit: "kg",
    fishInventoryMode: "bulk_portions",
    bulkPortionOptions: [{ weightKg: 0.5, pieces: "6 pieces", serves: "2 people" }],
    batches: [{ quantity: 2, expiryDate: "2027-01-01" }],
  },
  {
    _id: "whole-1",
    name: "Whole fish",
    fishInventoryMode: "whole_fish",
    wholeFishInventory: true,
    quantity: 1,
    fishPricePerKg: 500,
    batches: [{
      _id: "whole-batch",
      batchNumber: "B-1",
      quantity: 1,
      fishWeightKg: 1.5,
      fishPrice: 900,
      expiryDate: "2027-01-01",
    }],
  },
  {
    _id: "preorder-1",
    name: "Seasonal fish",
    price: 700,
    quantity: 0,
    preorderOnly: true,
    isAvailable: true,
    preorderAvailability: {
      type: "date_range",
      startDate: "2026-12-26",
      endDate: "2027-01-10",
    },
  },
];

const combos = [{
  _id: "combo-1",
  name: "Family combo",
  discountedPrice: 1200,
  weight: "2 kg",
  isActive: true,
  includes: [{ productId: "standard-1", label: "Prawns", quantity: 2 }],
}];

test("normal WhatsApp catalog includes stocked products, bulk portions, whole-fish batches, and combos", () => {
  const options = buildWhatsAppCatalogOptions(products, combos, "normal", "", NOW);

  assert.ok(options.some((item) => item.optionKey === "product:standard-1" &&
    item.price === 400 && item.category === "Seafood" &&
    item.cuttingMethods.join(",") === "Clean and cut,Fillet"));
  assert.ok(options.some((item) => item.optionKey === "bulk:bulk-1:0.500" &&
    item.price === 150 && item.availableQuantity === 4 && item.category === "Fish"));
  assert.ok(options.some((item) => item.optionKey === "fish:whole-1:whole-batch" &&
    item.price === 900 && item.fishWeightKg === 1.5 && item.category === "Fish"));
  assert.ok(options.some((item) => item.optionKey === "combo:combo-1" &&
    item.price === 1200 && item.category === "Combos" &&
    Array.isArray(item.cuttingMethods) && item.cuttingMethods.length === 0));
  assert.ok(!options.some((item) => item.productId === "preorder-1"));
});

test("preorder catalog includes eligible preorder products and whole fish by kilogram without stock reservation", () => {
  const options = buildWhatsAppCatalogOptions(products, combos, "preorder", "2026-12-26", NOW);
  const seasonal = options.find((item) => item.productId === "preorder-1");
  const wholeFishByKg = options.find((item) => item.optionKey === "fishkg:whole-1");

  assert.equal(seasonal?.kind, "preorder_product");
  assert.equal(seasonal?.availableQuantity, 30);
  assert.equal(wholeFishByKg?.kind, "whole_fish_preorder");
  assert.equal(wholeFishByKg?.price, 500);
  assert.equal(wholeFishByKg?.allowDecimalQuantity, true);
  assert.ok(options.some((item) => item.optionKey === "combo:combo-1"));
  assert.ok(!buildWhatsAppCatalogOptions(products, combos, "preorder", "2026-12-20", NOW)
    .some((item) => item.productId === "preorder-1"));
});
