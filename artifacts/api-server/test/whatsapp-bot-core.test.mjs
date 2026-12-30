import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import {
  createWhatsAppMerchantOrderId,
  buildMetaWhatsAppInteractivePayload,
  extractMetaWhatsAppSendError,
  isWhatsAppStaffHandoffCommand,
  normalizeIncomingCommand,
  normalizeWhatsAppNumber,
  parseMetaMessages,
  resolveFreshStockSupportPhone,
  verifyMetaWebhookSignature,
} from "../src/services/whatsapp-bot-core.mjs";

test("Meta webhook signature accepts only the matching raw-body HMAC", () => {
  const rawBody = Buffer.from('{"entry":[{"id":"test"}]}');
  const appSecret = "test-app-secret";
  const signature = `sha256=${createHmac("sha256", appSecret).update(rawBody).digest("hex")}`;

  assert.equal(verifyMetaWebhookSignature(rawBody, signature, appSecret), true);
  assert.equal(verifyMetaWebhookSignature(rawBody, signature, "wrong-secret"), false);
  assert.equal(verifyMetaWebhookSignature(rawBody, "sha256=bad", appSecret), false);
  assert.equal(verifyMetaWebhookSignature(rawBody, signature, ""), false);
});

test("WhatsApp staff contact uses the configured number or the Fresh Stock default", () => {
  assert.equal(resolveFreshStockSupportPhone(undefined), "919619590694");
  assert.equal(resolveFreshStockSupportPhone("9619590694"), "919619590694");
  assert.equal(resolveFreshStockSupportPhone("+91 9619590694"), "919619590694");
  assert.equal(resolveFreshStockSupportPhone("+44 7700 900123"), "447700900123");
});

test("staff handoff commands are recognized independently of the current order step", () => {
  for (const command of ["support:start", "support", "staff", "Connect with staff", "talk to staff"]) {
    assert.equal(isWhatsAppStaffHandoffCommand(command), true, command);
  }
  assert.equal(isWhatsAppStaffHandoffCommand("2"), false);
  assert.equal(isWhatsAppStaffHandoffCommand("preorder"), false);
});

test("Meta messages parse text and interactive selections without retaining unrelated events", () => {
  const result = parseMetaMessages({
    entry: [{
      changes: [{
        value: {
          metadata: { phone_number_id: "business-phone-id" },
          messages: [
            { id: "wamid.1", from: "919876543210", type: "text", text: { body: "  1  " } },
            { id: "wamid.2", from: "919876543210", type: "interactive", interactive: { list_reply: { id: "item-2" } } },
            { id: "wamid.3", from: "919876543210", type: "image" },
            { id: "wamid.4", from: "919876543210", type: "button", button: { payload: "order:start", text: "Order from WhatsApp" } },
          ],
        },
      }],
    }],
  });

  assert.deepEqual(result, [
    { sender: "919876543210", messageId: "wamid.1", phoneNumberId: "business-phone-id", text: "1" },
    { sender: "919876543210", messageId: "wamid.2", phoneNumberId: "business-phone-id", text: "item-2" },
    { sender: "919876543210", messageId: "wamid.4", phoneNumberId: "business-phone-id", text: "order:start" },
  ]);
});

test("Meta catalog orders preserve retailer IDs, quantity, and catalog ID", () => {
  const result = parseMetaMessages({
    entry: [{
      changes: [{
        value: {
          metadata: { phone_number_id: "business-phone-id" },
          messages: [{
            id: "wamid.order",
            from: "919876543210",
            type: "order",
            order: {
              catalog_id: "1928261248361456",
              product_items: [{
                product_retailer_id: "fsx_abc123",
                quantity: "2",
                item_price: "450.00",
                currency: "INR",
              }],
            },
          }],
        },
      }],
    }],
  });

  assert.deepEqual(result, [{
    sender: "919876543210",
    messageId: "wamid.order",
    phoneNumberId: "business-phone-id",
    text: "",
    catalogOrder: {
      catalogId: "1928261248361456",
      productItems: [{
        retailerId: "fsx_abc123",
        quantity: "2",
        itemPrice: "450.00",
        currency: "INR",
      }],
    },
  }]);
});

test("Meta location messages preserve valid map pins and reject invalid coordinates", () => {
  const result = parseMetaMessages({
    entry: [{
      changes: [{
        value: {
          metadata: { phone_number_id: "business-phone-id" },
          messages: [
            {
              id: "wamid.location",
              from: "919876543210",
              type: "location",
              location: {
                latitude: 19.123456,
                longitude: 72.654321,
                name: "Customer pin",
                address: "Near the market",
              },
            },
            {
              id: "wamid.invalid-location",
              from: "919876543210",
              type: "location",
              location: { latitude: 100, longitude: 72.654321 },
            },
          ],
        },
      }],
    }],
  });

  assert.deepEqual(result, [{
    sender: "919876543210",
    messageId: "wamid.location",
    phoneNumberId: "business-phone-id",
    text: "",
    location: {
      latitude: 19.123456,
      longitude: 72.654321,
      name: "Customer pin",
      address: "Near the market",
    },
  }]);
});

test("Meta Flow completion parses only the flow token from response_json", () => {
  const result = parseMetaMessages({
    entry: [{
      changes: [{
        value: {
          metadata: { phone_number_id: "business-phone-id" },
          messages: [{
            id: "wamid.flow",
            from: "919876543210",
            type: "interactive",
            interactive: {
              type: "nfm_reply",
              nfm_reply: {
                name: "flow",
                response_json: JSON.stringify({
                  flow_token: "order-flow-token",
                  recipient_phone: "9876543210",
                  address: "not retained in the webhook event",
                }),
              },
            },
          }],
        },
      }],
    }],
  });
  assert.deepEqual(result, [{
    sender: "919876543210",
    messageId: "wamid.flow",
    phoneNumberId: "business-phone-id",
    text: "",
    flowSubmission: { flow_token: "order-flow-token" },
  }]);
});

test("Interactive WhatsApp button and list payloads enforce Meta row limits", () => {
  const buttonPayload = buildMetaWhatsAppInteractivePayload("919876543210", {
    type: "button",
    body: { text: "Welcome" },
    action: {
      buttons: [{ type: "reply", reply: { id: "order:start", title: "Order now" } }],
    },
  });
  assert.equal(buttonPayload.type, "interactive");
  assert.equal(buttonPayload.interactive.type, "button");

  const mixedWelcomePayload = buildMetaWhatsAppInteractivePayload("919876543210", {
    type: "button",
    body: { text: "Welcome to Fresh Stock Xchange." },
    action: {
      buttons: [
        {
          type: "cta_url",
          cta_url: {
            display_text: "Order from Website",
            url: "https://freshstockxchange.com/",
          },
        },
        {
          type: "reply",
          reply: { id: "order:start", title: "Order from WhatsApp" },
        },
      ],
    },
  });
  assert.equal(mixedWelcomePayload.category, "utility");
  assert.equal(mixedWelcomePayload.interactive.action.buttons.length, 2);
  assert.equal(mixedWelcomePayload.interactive.action.buttons[0].cta_url.url, "https://freshstockxchange.com/");
  assert.equal(mixedWelcomePayload.interactive.action.buttons[1].reply.id, "order:start");

  const websitePayload = buildMetaWhatsAppInteractivePayload("919876543210", {
    type: "cta_url",
    body: { text: "Welcome to Fresh Stock Xchange." },
    action: {
      name: "cta_url",
      parameters: {
        display_text: "Order from Website",
        url: "https://freshstockxchange.com/",
      },
    },
  });
  assert.equal(websitePayload.interactive.type, "cta_url");
  assert.equal(websitePayload.interactive.action.name, "cta_url");
  assert.equal(websitePayload.interactive.action.parameters.display_text, "Order from Website");
  assert.equal(websitePayload.interactive.action.parameters.url, "https://freshstockxchange.com/");

  const listPayload = buildMetaWhatsAppInteractivePayload("919876543210", {
    type: "list",
    body: { text: "Choose an item" },
    action: {
      button: "Browse",
      sections: [{ title: "Products", rows: [{ id: "pick:0", title: "Fresh fish", description: "₹450 · 8 available" }] }],
    },
  });
  assert.equal(listPayload.interactive.action.sections[0].rows.length, 1);
  const productListPayload = buildMetaWhatsAppInteractivePayload("919876543210", {
    type: "product_list",
    header: { type: "text", text: "Fresh Stock Xchange" },
    body: { text: "Choose products for your order." },
    action: {
      catalog_id: "1928261248361456",
      sections: [{
        title: "Available products",
        product_items: [{ product_retailer_id: "fsx_abc123" }],
      }],
    },
  });
  assert.equal(productListPayload.interactive.type, "product_list");
  assert.equal(productListPayload.interactive.action.catalog_id, "1928261248361456");
  const flowPayload = buildMetaWhatsAppInteractivePayload("919876543210", {
    type: "flow",
    body: { text: "Fill out your order" },
    action: {
      name: "flow",
      parameters: {
        flow_message_version: "3",
        flow_id: "1234567890",
        flow_cta: "Fill order form",
        flow_token: "order-flow-token",
        flow_action: "data_exchange",
      },
    },
  });
  assert.equal(flowPayload.interactive.type, "flow");
  assert.equal(flowPayload.interactive.action.parameters.flow_id, "1234567890");
  assert.equal("flow_action_payload" in flowPayload.interactive.action.parameters, false);
  assert.throws(() => buildMetaWhatsAppInteractivePayload("919876543210", {
    type: "flow",
    body: { text: "Fill out your order" },
    action: {
      name: "flow",
      parameters: {
        flow_message_version: "3",
        flow_id: "1234567890",
        flow_cta: "Fill order form",
        flow_token: "order-flow-token",
        flow_action: "data_exchange",
        flow_action_payload: { screen: "ORDER_ITEM" },
      },
    },
  }), /must omit flow_action_payload/);
  assert.equal(
    extractMetaWhatsAppSendError({ error: { message: "Flow is not available for this phone" } }, 400),
    "Flow is not available for this phone",
  );
  assert.equal(extractMetaWhatsAppSendError({ error: { code: 100 } }, 400), "Meta WhatsApp API returned HTTP 400");
  assert.throws(() => buildMetaWhatsAppInteractivePayload("919876543210", {
    type: "flow",
    body: { text: "Fill out your order" },
    action: { name: "flow", parameters: { flow_id: "bad" } },
  }));
  assert.throws(() => buildMetaWhatsAppInteractivePayload("919876543210", {
    type: "button",
    body: { text: "Welcome" },
    action: { buttons: Array.from({ length: 4 }, (_, index) => ({ type: "reply", reply: { id: `id:${index}`, title: "Pick" } })) },
  }), /one to three reply buttons/);
  assert.throws(() => buildMetaWhatsAppInteractivePayload("919876543210", {
    type: "button",
    body: { text: "Welcome" },
    action: {
      buttons: [
        { type: "reply", reply: { id: "order:start", title: "Order from WhatsApp" } },
        { type: "cta_url", cta_url: { display_text: "Order from Website", url: "https://freshstockxchange.com/" } },
      ],
    },
  }), /URL actions before reply buttons/);
  assert.throws(() => buildMetaWhatsAppInteractivePayload("919876543210", {
    type: "button",
    body: { text: "Welcome" },
    action: {
      buttons: [{
        type: "cta_url",
        cta_url: { display_text: "Order from Website", url: "http://freshstockxchange.com/" },
      }],
    },
  }), /safe HTTPS URL/);
  assert.throws(() => buildMetaWhatsAppInteractivePayload("919876543210", {
    type: "cta_url",
    body: { text: "Welcome" },
    action: {
      name: "cta_url",
      parameters: { display_text: "Order from Website", url: "http://freshstockxchange.com/" },
    },
  }), /safe HTTPS URL/);
  assert.throws(() => buildMetaWhatsAppInteractivePayload("919876543210", {
    type: "product_list",
    header: { type: "text", text: "Fresh Stock" },
    body: { text: "Choose products." },
    action: {
      catalog_id: "not-a-catalog",
      sections: [{ title: "Products", product_items: [{ product_retailer_id: "fsx_abc123" }] }],
    },
  }), /catalog, text header/);
});

test("WhatsApp contact normalization and order IDs are stable and payment-safe", () => {
  assert.equal(normalizeWhatsAppNumber("+91 98765-43210"), "919876543210");
  assert.equal(normalizeIncomingCommand("  CHECK   Payment "), "check payment");
  const id = createWhatsAppMerchantOrderId("20261225", "A1B2C3D4");
  assert.match(id, /^FTW20261225WAA1B2C3D4$/);
  assert.match(id, /^[A-Za-z0-9_-]{2,63}$/);

});
