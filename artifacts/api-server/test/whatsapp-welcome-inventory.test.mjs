import test from "node:test";
import assert from "node:assert/strict";
import {
  buildWhatsAppWelcomeMenuInteractive,
  buildWhatsAppWelcomeInventoryText,
  splitWhatsAppWelcomeText,
  WHATSAPP_ORDER_WEBSITE_URL,
  WHATSAPP_WELCOME_HEADING,
} from "../src/services/whatsapp-welcome-inventory.mjs";

test("welcome menu has exactly the website and WhatsApp-order choices", () => {
  const menu = buildWhatsAppWelcomeMenuInteractive(WHATSAPP_WELCOME_HEADING);
  assert.equal(menu.body.text, WHATSAPP_WELCOME_HEADING);
  assert.equal(menu.action.buttons.length, 2);
  assert.equal(menu.action.buttons[0].title, "Order from Website");
  assert.equal(menu.action.buttons[0].type, "cta_url");
  assert.equal(menu.action.buttons[0].parameters.url, WHATSAPP_ORDER_WEBSITE_URL);
  assert.equal(menu.action.buttons[1].reply.title, "Order from WhatsApp");
  assert.equal(menu.action.buttons[1].reply.id, "order:start");
  assert.throws(() => buildWhatsAppWelcomeMenuInteractive("x".repeat(1025)), /1024-character limit/);
});

test("welcome inventory lists only available options with live price and stock", () => {
  const text = buildWhatsAppWelcomeInventoryText([{
    name: "North Hub",
    options: [
      { name: "Fresh Rohu", kind: "product", unit: "kg", price: 450, availableQuantity: 12 },
      { name: "Out of stock", kind: "product", unit: "unit", price: 200, availableQuantity: 0 },
      { name: "Fish Combo", kind: "combo", unit: "2 kg", price: 1200, availableQuantity: 3 },
    ],
  }]);

  assert.ok(text.startsWith(WHATSAPP_WELCOME_HEADING));
  assert.match(text, /Fresh Rohu — 12 kg available · ₹450\.00 per kg/);
  assert.match(text, /Fish Combo — 3 combos available · ₹1,200\.00 each/);
  assert.doesNotMatch(text, /Out of stock/);
  assert.equal(WHATSAPP_ORDER_WEBSITE_URL, "https://freshstockxchange.com/");
});

test("welcome inventory separates hub prices and reports a failed catalog clearly", () => {
  const text = buildWhatsAppWelcomeInventoryText([
    {
      name: "North Hub",
      options: [{ name: "Rohu", kind: "product", unit: "kg", price: 450, availableQuantity: 2 }],
    },
    { name: "South Hub", options: [], error: true },
  ]);

  assert.match(text, /North Hub:/);
  assert.match(text, /South Hub:/);
  assert.match(text, /Inventory is temporarily unavailable for this hub/);
});

test("long welcome inventory is split below WhatsApp text limits", () => {
  const text = `${WHATSAPP_WELCOME_HEADING}\n\n${Array.from(
    { length: 80 },
    (_, index) => `• Product ${index + 1} — 20 units available · ₹1,250 each`,
  ).join("\n")}`;
  const chunks = splitWhatsAppWelcomeText(text, 500);

  assert.ok(chunks.length > 1);
  assert.ok(chunks.every((chunk) => chunk.length <= 500));
  assert.ok(chunks[0].startsWith(WHATSAPP_WELCOME_HEADING));
  assert.match(chunks.join("\n"), /Product 80/);
});
