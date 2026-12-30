import test from "node:test";
import assert from "node:assert/strict";
import {
  createNormalWhatsAppOrderSession,
  isLegacyChatOrderState,
  isWhatsAppOrderStartCommand,
  isWhatsAppWebsiteOrderCommand,
} from "../src/services/whatsapp-order-entry.mjs";

test("the order button starts a normal order form without a preorder choice", () => {
  assert.equal(isWhatsAppOrderStartCommand("order:start"), true);
  assert.equal(isWhatsAppOrderStartCommand("2"), true);
  assert.equal(isWhatsAppOrderStartCommand("Order from WhatsApp"), true);
  assert.equal(isWhatsAppOrderStartCommand("1"), false);
  assert.equal(isWhatsAppOrderStartCommand("i want to order"), true);
  assert.equal(isWhatsAppOrderStartCommand("preorder"), false);
  assert.equal(isWhatsAppOrderStartCommand("regular order"), false);
  assert.equal(isWhatsAppWebsiteOrderCommand("website:start"), true);
  assert.equal(isWhatsAppWebsiteOrderCommand("1"), true);
  assert.equal(isWhatsAppWebsiteOrderCommand("Order from Website"), true);
  assert.equal(isWhatsAppWebsiteOrderCommand("order:start"), false);

  const session = createNormalWhatsAppOrderSession({
    orderType: "preorder",
    preorderDate: "2027-01-10",
    cart: [{ optionKey: "old-item", quantity: 1 }],
  });
  assert.equal(session.orderType, "normal");
  assert.equal(session.preorderDate, undefined);
  assert.deepEqual(session.cart, []);
});

test("legacy chat picker and delivery sessions restart in the native form", () => {
  for (const state of ["order_mode", "preorder_date", "categories", "products", "quantity", "area", "confirm"]) {
    assert.equal(isLegacyChatOrderState(state), true);
  }
  for (const state of ["main_menu", "flow_open", "flow_review", "flow_confirm", "awaiting_payment"]) {
    assert.equal(isLegacyChatOrderState(state), false);
  }
});
