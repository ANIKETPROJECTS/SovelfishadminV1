import test from "node:test";
import assert from "node:assert/strict";
import { buildAtWassupTemplatePayload } from "../src/services/atwassup-whatsapp-template.mjs";

test("builds an AtWassup template request using the selected WhatsApp account", () => {
  assert.deepEqual(
    buildAtWassupTemplatePayload({
      phoneNumberId: "phone-123",
      to: "919876543210",
      templateName: "order_confirmed",
      languageCode: "en_US",
      clientMessageId: "request-123",
      bodyParameters: ["Customer", "#FTW123", "₹1,250", "Fish x1"],
    }),
    {
      phoneNumberId: "phone-123",
      to: "919876543210",
      templateName: "order_confirmed",
      languageCode: "en_US",
      clientMessageId: "request-123",
      components: [{
        type: "body",
        parameters: [
          { type: "text", text: "Customer" },
          { type: "text", text: "#FTW123" },
          { type: "text", text: "₹1,250" },
          { type: "text", text: "Fish x1" },
        ],
      }],
    },
  );
});

test("sanitizes line breaks in template parameter values", () => {
  const payload = buildAtWassupTemplatePayload({
    phoneNumberId: "phone-123",
    to: "919876543210",
    templateName: "order_confirmed",
    clientMessageId: "request-456",
    bodyParameters: ["Fish x1\nPrawns x2"],
  });

  assert.equal(payload.components[0].parameters[0].text, "Fish x1 | Prawns x2");
});

test("omits body components when the approved template has no variables", () => {
  const payload = buildAtWassupTemplatePayload({
    phoneNumberId: "phone-123",
    to: "919876543210",
    templateName: "order_delivered",
    clientMessageId: "request-789",
    bodyParameters: [],
  });

  assert.equal("components" in payload, false);
});

test("rejects incomplete AtWassup template payloads", () => {
  assert.throws(
    () => buildAtWassupTemplatePayload({
      phoneNumberId: "",
      to: "919876543210",
      templateName: "order_delivered",
      clientMessageId: "request-789",
      bodyParameters: [],
    }),
    /required/,
  );
});
