import test from "node:test";
import assert from "node:assert/strict";
import {
  buildWhatsAppWelcomeMenuInteractive,
  buildWhatsAppWelcomeInventoryText,
  buildWhatsAppWelcomeReplyFallback,
  deliverWhatsAppWelcome,
  splitWhatsAppWelcomeText,
  WHATSAPP_ORDER_WEBSITE_URL,
  WHATSAPP_WELCOME_HEADING,
} from "../src/services/whatsapp-welcome-inventory.mjs";

test("welcome menu has exactly the website and WhatsApp-order choices", () => {
  const menu = buildWhatsAppWelcomeMenuInteractive(WHATSAPP_WELCOME_HEADING);
  assert.equal(menu.type, "button");
  assert.equal(menu.body.text, WHATSAPP_WELCOME_HEADING);
  assert.equal(menu.action.buttons.length, 2);
  assert.equal(menu.action.buttons[0].type, "cta_url");
  assert.equal(menu.action.buttons[0].cta_url.display_text, "Order from Website");
  assert.equal(menu.action.buttons[0].cta_url.url, WHATSAPP_ORDER_WEBSITE_URL);
  assert.equal(menu.action.buttons[1].type, "reply");
  assert.equal(menu.action.buttons[1].reply.title, "Order from WhatsApp");
  assert.equal(menu.action.buttons[1].reply.id, "order:start");

  const fallback = buildWhatsAppWelcomeReplyFallback(WHATSAPP_WELCOME_HEADING);
  assert.deepEqual(fallback.action.buttons.map((button) => button.reply.title), [
    "Order from Website",
    "Order from WhatsApp",
  ]);
  assert.throws(() => buildWhatsAppWelcomeMenuInteractive("x".repeat(1025)), /1024-character limit/);
});

test("welcome delivery sends stock once and presents both actions as buttons together", async () => {
  const textSends = [];
  const interactiveSends = [];
  await deliverWhatsAppWelcome({
    sender: "919876543210",
    bodyText: WHATSAPP_WELCOME_HEADING,
    inventoryChunks: ["stock listing"],
    sendText: async (sender, text) => {
      textSends.push({ sender, text });
      return { ok: true };
    },
    sendInteractive: async (sender, payload) => {
      interactiveSends.push({ sender, payload });
      return { ok: true };
    },
  });

  assert.equal(textSends.length, 1);
  assert.equal(interactiveSends.length, 1);
  assert.equal(interactiveSends[0].payload.action.buttons.length, 2);
  assert.equal(interactiveSends[0].payload.action.buttons[0].cta_url.url, WHATSAPP_ORDER_WEBSITE_URL);
  assert.equal(interactiveSends[0].payload.action.buttons[1].reply.id, "order:start");
});

test("welcome delivery falls back to working reply buttons if Meta rejects the URL action", async () => {
  const interactiveSends = [];
  const loggedErrors = [];
  await deliverWhatsAppWelcome({
    sender: "919876543210",
    bodyText: WHATSAPP_WELCOME_HEADING,
    sendText: async () => ({ ok: true }),
    sendInteractive: async (sender, payload) => {
      interactiveSends.push(payload);
      return interactiveSends.length === 1
        ? { ok: false, error: "Unsupported CTA URL action" }
        : { ok: true };
    },
    logger: { error: (details, message) => loggedErrors.push({ details, message }) },
  });

  assert.deepEqual(interactiveSends.map((payload) => payload.type), ["button", "button"]);
  assert.deepEqual(interactiveSends[1].action.buttons.map((button) => button.reply.id), [
    "website:start",
    "order:start",
  ]);
  assert.equal(loggedErrors.length, 1);
});

test("welcome delivery handles a failed stock chunk without throwing or resending it", async () => {
  let textAttempts = 0;
  const interactiveSends = [];
  await deliverWhatsAppWelcome({
    sender: "919876543210",
    bodyText: WHATSAPP_WELCOME_HEADING,
    inventoryChunks: ["large stock chunk"],
    sendText: async () => {
      textAttempts += 1;
      return { ok: false, error: "Meta rejected text" };
    },
    sendInteractive: async (_sender, payload) => {
      interactiveSends.push(payload);
      return { ok: true };
    },
    logger: { error() {} },
  });

  assert.equal(textAttempts, 1);
  assert.equal(interactiveSends.length, 1);
});

test("welcome delivery is retryable when every send is definitely rejected", async () => {
  const result = await deliverWhatsAppWelcome({
    sender: "919876543210",
    bodyText: WHATSAPP_WELCOME_HEADING,
    sendText: async () => ({ ok: false, error: "Meta rejected text" }),
    sendInteractive: async () => ({ ok: false, error: "Meta rejected button payload" }),
    logger: { error() {} },
  });

  assert.deepEqual(result, { delivered: false, retryable: true });
});

test("welcome delivery does not retry after a partial send or ambiguous network timeout", async () => {
  const partial = await deliverWhatsAppWelcome({
    sender: "919876543210",
    bodyText: WHATSAPP_WELCOME_HEADING,
    inventoryChunks: ["stock listing"],
    sendText: async () => ({ ok: true }),
    sendInteractive: async () => ({ ok: false, error: "Meta rejected button payload" }),
    logger: { error() {} },
  });
  const uncertain = await deliverWhatsAppWelcome({
    sender: "919876543210",
    bodyText: WHATSAPP_WELCOME_HEADING,
    sendText: async () => ({ ok: false, error: "request timed out" }),
    sendInteractive: async () => ({ ok: false, error: "request timed out" }),
    logger: { error() {} },
  });

  assert.deepEqual(partial, { delivered: true, retryable: false });
  assert.deepEqual(uncertain, { delivered: false, retryable: false });
});

test("welcome inventory groups categories and shows compact item labels with prices", () => {
  const text = buildWhatsAppWelcomeInventoryText([{
    name: "North Hub",
    options: [
      { name: "Prawns (1 kg portion)", category: "Prawns", kind: "bulk_portion", unit: "pack", price: 700, availableQuantity: 28 },
      { name: "Prawns (2 kg portion)", category: "Prawns", kind: "bulk_portion", unit: "pack", price: 1400, availableQuantity: 14 },
      { name: "Rawas (0.86 kg each)", category: "Rawas", kind: "whole_fish", unit: "per fish", price: 860, availableQuantity: 1 },
      { name: "Out of stock", category: "Prawns", kind: "product", unit: "unit", price: 200, availableQuantity: 0 },
    ],
  }]);

  assert.ok(text.startsWith(WHATSAPP_WELCOME_HEADING));
  assert.match(text, /\*Prawns\*\n• Prawns \(1 kg\): ₹700\n• Prawns \(2 kg\): ₹1,400/);
  assert.match(text, /\*Rawas\*\n• Rawas \(0\.86 kg\): ₹860/);
  assert.doesNotMatch(text, /Out of stock/);
  assert.doesNotMatch(text, /\b(?:each|per pack|portion|available)\b/i);
  assert.equal(WHATSAPP_ORDER_WEBSITE_URL, "https://freshstockxchange.com/");
});

test("welcome inventory separates hub prices and reports a failed catalog clearly", () => {
  const text = buildWhatsAppWelcomeInventoryText([
    {
      name: "North Hub",
      options: [{ name: "Rohu", category: "Fish", kind: "product", unit: "kg", price: 450, availableQuantity: 2 }],
    },
    { name: "South Hub", options: [], error: true },
  ]);

  assert.match(text, /\*North Hub\*/);
  assert.match(text, /\*South Hub\*/);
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
