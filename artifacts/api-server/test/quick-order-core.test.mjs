import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import {
  buildQuickOrderId,
  normalizeQuickOrderCart,
  verifyQuickOrderPaymentSignature,
} from "../src/services/quick-order-core.mjs";

test("quick-order payment signatures require the exact order and payment IDs", () => {
  const orderId = "order_quick_123";
  const paymentId = "pay_quick_456";
  const secret = "test-secret";
  const signature = createHmac("sha256", secret).update(`${orderId}|${paymentId}`).digest("hex");

  assert.equal(verifyQuickOrderPaymentSignature(orderId, paymentId, signature, secret), true);
  assert.equal(verifyQuickOrderPaymentSignature(orderId, "pay_other", signature, secret), false);
  assert.equal(verifyQuickOrderPaymentSignature(orderId, paymentId, "invalid", secret), false);
});

test("quick-order cart uses current server prices and stock", () => {
  const result = normalizeQuickOrderCart([
    { optionKey: "fish:1", quantity: 2 },
    { optionKey: "fish:1", quantity: 1 },
  ], [
    { optionKey: "fish:1", name: "Pomfret (1 kg)", price: 1650, availableQuantity: 4 },
  ]);

  assert.equal(result.error, undefined);
  assert.equal(result.subtotal, 4950);
  assert.equal(result.lines[0].quantity, 3);
  assert.equal(result.lines[0].price, 1650);
});

test("quick-order cart rejects changed products, invalid quantities, and overselling", () => {
  const options = [
    { optionKey: "p1", name: "Pomfret", price: 100, availableQuantity: 2 },
  ];
  assert.match(normalizeQuickOrderCart([{ optionKey: "missing", quantity: 1 }], options).error, /no longer available/);
  assert.match(normalizeQuickOrderCart([{ optionKey: "p1", quantity: 1.5 }], options).error, /valid quantity/);
  assert.equal(
    normalizeQuickOrderCart([{ optionKey: "p1", quantity: 3 }], options).code,
    "InsufficientStock",
  );
});

test("quick-order IDs use the FTW prefix with the selected IST date", () => {
  assert.equal(buildQuickOrderId("20261231", "a1b2c3d4"), "#FTW20261231QOA1B2C3D4");
});
