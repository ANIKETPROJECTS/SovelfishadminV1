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
});

test("converts grams and refuses ambiguous or insufficient stock matches", () => {
  assert.equal(parseWhatsAppOrder("500g prawns", products).items[0].quantity, 0.5);
  assert.equal(parseWhatsAppOrder("10kg prawns", products).items.length, 0);
  assert.equal(parseWhatsAppOrder("1kg prawns", [...products, { ...products[0], _id: "other" }]).items.length, 0);
});
