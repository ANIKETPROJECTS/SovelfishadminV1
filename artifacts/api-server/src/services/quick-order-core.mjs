import { createHmac, timingSafeEqual } from "node:crypto";

export function verifyQuickOrderPaymentSignature(orderId, paymentId, signature, keySecret) {
  const normalizedOrderId = String(orderId ?? "").trim();
  const normalizedPaymentId = String(paymentId ?? "").trim();
  const normalizedSignature = String(signature ?? "").trim().toLowerCase();
  const secret = String(keySecret ?? "");
  if (
    !normalizedOrderId ||
    !normalizedPaymentId ||
    !secret ||
    !/^[a-f0-9]{64}$/.test(normalizedSignature)
  ) {
    return false;
  }

  const expected = createHmac("sha256", secret)
    .update(`${normalizedOrderId}|${normalizedPaymentId}`)
    .digest();
  const received = Buffer.from(normalizedSignature, "hex");
  return received.length === expected.length && timingSafeEqual(received, expected);
}

export function normalizeQuickOrderCart(items, catalogOptions) {
  if (!Array.isArray(items) || items.length === 0 || items.length > 30) {
    return { error: "Choose between 1 and 30 products." };
  }

  const optionByKey = new Map(
    (Array.isArray(catalogOptions) ? catalogOptions : [])
      .map((option) => [String(option?.optionKey ?? ""), option])
      .filter(([key]) => Boolean(key)),
  );
  const requested = new Map();

  for (const entry of items) {
    const optionKey = String(entry?.optionKey ?? "").trim();
    const quantity = Number(entry?.quantity);
    if (!optionKey || !Number.isInteger(quantity) || quantity < 1 || quantity > 50) {
      return { error: "Each product needs a valid quantity." };
    }
    requested.set(optionKey, (requested.get(optionKey) ?? 0) + quantity);
  }

  if (requested.size > 30) return { error: "Choose no more than 30 different products." };

  const lines = [];
  let subtotal = 0;
  for (const [optionKey, quantity] of requested) {
    const option = optionByKey.get(optionKey);
    if (!option) return { error: "A selected product is no longer available. Refresh the product list." };

    const availableQuantity = Math.max(0, Math.floor(Number(option.availableQuantity) || 0));
    if (quantity > availableQuantity) {
      return {
        error: `${String(option.name ?? "A product")} has only ${availableQuantity} available.`,
        code: "InsufficientStock",
      };
    }

    const price = Math.round((Number(option.price) + Number.EPSILON) * 100) / 100;
    if (!Number.isFinite(price) || price <= 0) return { error: "A selected product has an invalid price." };
    const lineTotal = Math.round(price * quantity * 100) / 100;
    subtotal = Math.round((subtotal + lineTotal) * 100) / 100;
    lines.push({ option, quantity, price, lineTotal });
  }

  if (subtotal <= 0) return { error: "The order total must be greater than zero." };
  return { lines, subtotal };
}

export function buildQuickOrderId(istDate, suffix) {
  const date = String(istDate ?? "");
  const token = String(suffix ?? "").replace(/[^a-z0-9]/gi, "").slice(0, 10).toUpperCase();
  if (!/^\d{8}$/.test(date) || token.length < 6) {
    throw new Error("A valid date and unique order suffix are required.");
  }
  return `#FTW${date}QO${token}`;
}
