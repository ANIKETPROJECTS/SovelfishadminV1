import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export function verifyMetaWebhookSignature(rawBody, signatureHeader, appSecret) {
  if (!Buffer.isBuffer(rawBody) || !signatureHeader || !appSecret) return false;
  const match = /^sha256=([a-f0-9]{64})$/i.exec(String(signatureHeader).trim());
  if (!match) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody).digest();
  const received = Buffer.from(match[1], "hex");
  return received.length === expected.length && timingSafeEqual(received, expected);
}

export function phonePeShaAuthorization(username, password) {
  return createHash("sha256").update(`${username}:${password}`).digest("hex");
}

export function verifyPhonePeShaAuthorization(header, username, password) {
  if (!header || !username || !password) return false;
  const expected = Buffer.from(phonePeShaAuthorization(username, password), "hex");
  const normalized = String(header).trim().replace(/^sha256=/i, "");
  if (!/^[a-f0-9]{64}$/i.test(normalized)) return false;
  const received = Buffer.from(normalized, "hex");
  return received.length === expected.length && timingSafeEqual(received, expected);
}

export function normalizeWhatsAppNumber(value) {
  return String(value ?? "").replace(/\D/g, "");
}

export function parseMetaMessages(payload) {
  const messages = [];
  for (const entry of payload?.entry ?? []) {
    for (const change of entry?.changes ?? []) {
      const value = change?.value;
      const phoneNumberId = String(value?.metadata?.phone_number_id ?? "");
      for (const message of value?.messages ?? []) {
        const sender = normalizeWhatsAppNumber(message?.from);
        const messageId = String(message?.id ?? "");
        let text = "";
        if (message?.type === "text") text = String(message?.text?.body ?? "").trim();
        if (message?.type === "interactive") {
          text = String(
            message?.interactive?.button_reply?.id ??
            message?.interactive?.list_reply?.id ??
            message?.interactive?.button_reply?.title ??
            message?.interactive?.list_reply?.title ??
            "",
          ).trim();
        }
        if (sender && messageId && text) messages.push({ sender, messageId, phoneNumberId, text });
      }
    }
  }
  return messages;
}

export function createPhonePeWebhookEventId(rawBody) {
  return createHash("sha256").update(rawBody).digest("hex");
}

export function createWhatsAppMerchantOrderId(dateString, suffix) {
  const date = String(dateString ?? "").replace(/\D/g, "");
  const safeSuffix = String(suffix ?? "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 16);
  if (!/^\d{8}$/.test(date) || safeSuffix.length < 4) throw new Error("Cannot create a valid WhatsApp order ID.");
  return `FTW${date}WA${safeSuffix}`;
}

export function normalizeIncomingCommand(value) {
  return String(value ?? "").trim().toLocaleLowerCase("en-IN").replace(/\s+/g, " ");
}
