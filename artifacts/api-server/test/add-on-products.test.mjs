import test from "node:test";
import assert from "node:assert/strict";
import {
  getEligibleAddOnProducts,
  isAddOnEligibleForProduct,
  normalizeAddOnCategoryName,
  normalizeAddOnProductPayload,
  validateAddOnSelections,
} from "../src/services/add-on-products.mjs";

const prawnsMix = {
  _id: "addon-prawns",
  name: "Ready-to-Cook Prawns Curry Mix",
  description: "Specially prepared to cook up to 1 kg of prawns.",
  price: 225,
  weight: "250g pack",
  compatibleCategories: ["Prawns"],
  isEnabled: true,
  isAvailable: true,
};
const fishMix = {
  _id: "addon-fish",
  name: "Ready-to-Cook Fish Curry Mix",
  description: "Specially prepared to cook up to 1 kg of fish.",
  price: 225,
  weight: "250g pack",
  compatibleCategories: ["Fish"],
  isEnabled: true,
  isAvailable: true,
};

test("category matching ignores case and spacing differences", () => {
  assert.equal(normalizeAddOnCategoryName("  Fresh   Fish "), "fresh fish");
  assert.equal(isAddOnEligibleForProduct(fishMix, { category: "Fish" }), true);
  assert.equal(isAddOnEligibleForProduct(prawnsMix, { category: "Fish" }), false);
});

test("only enabled and available add-ons for cart categories are returned", () => {
  const unavailable = { ...fishMix, _id: "unavailable", isAvailable: false };
  const eligible = getEligibleAddOnProducts([prawnsMix, fishMix, unavailable], [
    { category: "Prawns" },
  ]);
  assert.deepEqual(eligible.map((item) => item._id), ["addon-prawns"]);
});

test("add-on payload requires a compatible category and valid product details", () => {
  const normalized = normalizeAddOnProductPayload({
    name: "Mix",
    description: "For cooking",
    price: "225",
    weight: "250g pack",
    compatibleCategories: ["Prawns", " prawns "],
    isEnabled: true,
    isAvailable: true,
  });
  assert.equal(normalized.value.price, 225);
  assert.deepEqual(normalized.value.compatibleCategories, ["Prawns"]);
  assert.match(
    normalizeAddOnProductPayload({
      name: "Mix",
      description: "For cooking",
      weight: "250g pack",
      price: 0,
      compatibleCategories: ["Prawns"],
    }).error,
    /price/i,
  );
});

test("order validation attaches canonical add-on snapshots and prices", () => {
  const result = validateAddOnSelections(
    [{
      productId: "main-prawns",
      name: "Prawns",
      price: 500,
      quantity: 1,
      addOns: [{ addOnProductId: "addon-prawns", quantity: 2, price: 1 }],
    }],
    [{ _id: "main-prawns", name: "Prawns", category: "Prawns" }],
    [prawnsMix],
  );
  assert.equal(result.items[0].addOns[0].price, 225);
  assert.equal(result.items[0].addOns[0].quantity, 2);
  assert.equal(result.items[0].addOns[0].isAddOn, true);
});

test("order validation rejects standalone, unavailable, and incompatible add-ons", () => {
  assert.match(
    validateAddOnSelections([{ isAddOn: true, name: "Mix" }], [], [prawnsMix]).error,
    /attached/i,
  );
  assert.match(
    validateAddOnSelections([{ productId: "addon-prawns", name: prawnsMix.name }], [], [prawnsMix]).error,
    /standalone/i,
  );
  assert.match(
    validateAddOnSelections(
      [{ productId: "main-fish", addOns: [{ addOnProductId: "addon-prawns", quantity: 1 }] }],
      [{ _id: "main-fish", name: "Fish", category: "Fish" }],
      [prawnsMix],
    ).error,
    /compatible/i,
  );
  assert.match(
    validateAddOnSelections(
      [{ productId: "main-prawns", addOns: [{ addOnProductId: "addon-prawns", quantity: 100 }] }],
      [{ _id: "main-prawns", name: "Prawns", category: "Prawns" }],
      [prawnsMix],
    ).error,
    /quantity/i,
  );
});
