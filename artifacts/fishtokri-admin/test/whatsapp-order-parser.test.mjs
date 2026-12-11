import test from "node:test";
import assert from "node:assert/strict";
import { parseWhatsAppOrder } from "../src/lib/whatsapp-order-parser.mjs";

const products = [
  { _id: "prawn", name: "Prawn", unit: "kg", price: 700, quantity: 5 },
  { _id: "bombil", name: "Bombil", unit: "kg", price: 400, quantity: 5 },
];

test("extracts safe matches and warns about multiple phones and cutting instructions", () => {
  const parsed = parseWhatsAppOrder("+91 98203 46879\nRoom no 303, Building 4, Mumbai 400083\n1kg prawns\n1kg bombil\nClean & vertical cut bombil\n+91 80826 14171", products);
  assert.deepEqual(parsed.phones, ["9820346879", "8082614171"]);
  assert.equal(parsed.pincode, "400083");
  assert.equal(parsed.items.length, 2);
  assert.equal(parsed.items[0].quantity, 1);
  assert.match(parsed.warnings.join(" "), /Multiple phone/);
  assert.match(parsed.warnings.join(" "), /Cutting instructions/);
  assert.deepEqual(parsed.cuttingInstructions, ["Clean & vertical cut bombil"]);
});

test("preserves cutting instructions even when product or method is not matched", () => {
  const parsed = parseWhatsAppOrder("Clean & vertical cut bombil\nDeveined & clean prawns\nClean & vertical cut bombil", []);
  assert.deepEqual(parsed.cuttingInstructions, ["Clean & vertical cut bombil", "Deveined & clean prawns"]);
  const configured = parseWhatsAppOrder("1kg Prawns butterfly", [{ ...products[0], cuttingMethods: ["Butterfly"] }]);
  assert.deepEqual(configured.cuttingInstructions, ["1kg Prawns butterfly"]);
});

test("converts grams and refuses ambiguous or insufficient stock matches", () => {
  assert.equal(parseWhatsAppOrder("500g prawns", products).items[0].quantity, 0.5);
  assert.equal(parseWhatsAppOrder("10kg prawns", products).items.length, 0);
  assert.equal(parseWhatsAppOrder("1kg prawns", [...products, { ...products[0], _id: "other" }]).items.length, 0);
});

test("selects the configured bulk portion and preserves its inventory fields", () => {
  const bulk = [{
    _id: "prawn", name: "Prawns", fishInventoryMode: "bulk_portions", quantity: 4, fishPricePerKg: 700,
    bulkSaleOptions: [
      { weightKg: 0.5, weightLabel: "500 g", price: 350, availableQuantity: 8 },
      { weightKg: 1, weightLabel: "1 kg", price: 700, availableQuantity: 4 },
    ],
  }];
  const item = parseWhatsAppOrder("1. 1kg Prawns", bulk).items[0];
  assert.equal(item.bulkWeightKg, 1);
  assert.equal(item.bulkSourceWeightKg, 1);
  assert.equal(item.quantity, 1);
  assert.equal(item.price, 700);
  assert.equal(item.productId, "prawn");
  assert.equal(parseWhatsAppOrder("1kg prawn", bulk).items[0].productId, "prawn");
  assert.equal(parseWhatsAppOrder("Prawns 2 x 500g", bulk).items[0].quantity, 2);
  assert.equal(parseWhatsAppOrder("Prawns 750g", bulk).items[0].bulkWeightKg, 0.75);
});

test("uses custom bulk weights in kilograms and grams without changing catalog portions", () => {
  const bulk = [{
    _id: "prawn", name: "Prawns", fishInventoryMode: "bulk_portions", quantity: 3, fishPricePerKg: 700,
    bulkSaleOptions: [
      { weightKg: 0.5, price: 350, availableQuantity: 6 },
      { weightKg: 1, price: 700, availableQuantity: 3 },
      { weightKg: 2, price: 1400, availableQuantity: 1 },
    ],
  }];
  for (const [message, expectedWeight, expectedPrice] of [
    ["1.58 kg prawns", 1.58, 1106], ["2.23kg prawns", 2.23, 1561],
    ["0.45 kg prawns", 0.45, 315], ["450 grams prawns", 0.45, 315],
  ]) {
    const item = parseWhatsAppOrder(message, bulk).items[0];
    assert.equal(item.bulkWeightKg, expectedWeight);
    assert.equal(item.price, expectedPrice);
    assert.equal(item.quantity, 1);
    assert.equal(item.posWeightOverride, true);
    assert.ok([0.5, 1, 2].includes(item.bulkSourceWeightKg));
  }
  assert.equal(parseWhatsAppOrder("2 x 1.58kg prawns", bulk).items.length, 0);
  assert.equal(parseWhatsAppOrder("0.0001kg prawns", bulk).items.length, 0);
  assert.equal(bulk[0].bulkSaleOptions[0].weightKg, 0.5);
});

test("matches product-first lines, multiple products, and distinct catalog weight variants", () => {
  const variants = [
    { _id: "small", name: "Prawns", netWeight: "500 g", unit: "pack", quantity: 3, price: 350 },
    { _id: "large", name: "Prawns", netWeight: "1 kg", unit: "pack", quantity: 2, price: 700 },
    products[1],
  ];
  const result = parseWhatsAppOrder("Prawns 1kg and 500g bombil", variants);
  assert.deepEqual(result.items.map((item) => [item.productId, item.quantity]), [["large", 1], ["bombil", 0.5]]);
});

test("does not invent missing quantities or select ambiguous batch stock", () => {
  const partial = parseWhatsAppOrder("Prawns please", products);
  assert.equal(partial.items.length, 0);
  assert.match(partial.warnings.join(" "), /without a clear quantity/);
  const fish = [{ _id: "fish", name: "Surmai", wholeFishInventory: true, quantity: 2 }];
  assert.equal(parseWhatsAppOrder("1kg Surmai", fish).items.length, 0);
});
