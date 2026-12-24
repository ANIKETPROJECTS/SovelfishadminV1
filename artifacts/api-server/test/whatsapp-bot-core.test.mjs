import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import {
  createPhonePeWebhookEventId,
  createWhatsAppMerchantOrderId,
  normalizeIncomingCommand,
  normalizeWhatsAppNumber,
  parseMetaMessages,
  phonePeShaAuthorization,
  verifyMetaWebhookSignature,
  verifyPhonePeShaAuthorization,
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

test("PhonePe SHA webhook auth compares a computed dashboard credential digest", () => {
  const header = phonePeShaAuthorization("test-user", "test-password");

  assert.equal(verifyPhonePeShaAuthorization(header, "test-user", "test-password"), true);
  assert.equal(verifyPhonePeShaAuthorization(header, "test-user", "wrong-password"), false);
  assert.equal(verifyPhonePeShaAuthorization(`SHA256=${header}`, "test-user", "test-password"), true);
  assert.equal(verifyPhonePeShaAuthorization(undefined, "test-user", "test-password"), false);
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
          ],
        },
      }],
    }],
  });

  assert.deepEqual(result, [
    { sender: "919876543210", messageId: "wamid.1", phoneNumberId: "business-phone-id", text: "1" },
    { sender: "919876543210", messageId: "wamid.2", phoneNumberId: "business-phone-id", text: "item-2" },
  ]);
});

test("WhatsApp contact normalization and order IDs are stable and PhonePe-safe", () => {
  assert.equal(normalizeWhatsAppNumber("+91 98765-43210"), "919876543210");
  assert.equal(normalizeIncomingCommand("  CHECK   Payment "), "check payment");
  const id = createWhatsAppMerchantOrderId("20261225", "A1B2C3D4");
  assert.match(id, /^FTW20261225WAA1B2C3D4$/);
  assert.match(id, /^[A-Za-z0-9_-]{2,63}$/);

  const first = createPhonePeWebhookEventId(Buffer.from('{"event":"completed"}'));
  const second = createPhonePeWebhookEventId(Buffer.from('{"event":"failed"}'));
  assert.notEqual(first, second);
  assert.equal(first, createPhonePeWebhookEventId(Buffer.from('{"event":"completed"}')));
});
