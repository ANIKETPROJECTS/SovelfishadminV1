import { createHmac, timingSafeEqual } from "node:crypto";

export function verifyRazorpayWebhookSignature(rawBody, signature, secret) {
  if (!Buffer.isBuffer(rawBody) || rawBody.length === 0 || !secret) return false;
  const supplied = String(signature ?? "").trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(supplied)) return false;

  const expected = createHmac("sha256", secret).update(rawBody).digest();
  const provided = Buffer.from(supplied, "hex");
  return expected.length === provided.length && timingSafeEqual(expected, provided);
}

export function parseRazorpayPaymentLinkPaidEvent(payload) {
  if (String(payload?.event ?? "") !== "payment_link.paid") return null;

  const paymentLink = payload?.payload?.payment_link?.entity;
  if (!paymentLink || typeof paymentLink !== "object") return null;
  const linkId = String(paymentLink.id ?? "").trim();
  if (!/^plink_[A-Za-z0-9]+$/.test(linkId)) return null;

  return {
    linkId,
    referenceId: String(paymentLink.reference_id ?? "").trim(),
    amount: Number(paymentLink.amount),
    amountPaid: Number(paymentLink.amount_paid),
    currency: String(paymentLink.currency ?? "").trim().toUpperCase(),
    status: String(paymentLink.status ?? "").trim().toLowerCase(),
    paymentId: String(payload?.payload?.payment?.entity?.id ?? "").trim(),
  };
}

export function normalizeRazorpayPaymentLink(paymentLink) {
  const linkId = String(paymentLink?.id ?? "").trim();
  if (!/^plink_[A-Za-z0-9]+$/.test(linkId)) return null;
  const payment = Array.isArray(paymentLink?.payments)
    ? paymentLink.payments.find((entry) => entry?.payment_id)
    : undefined;
  return {
    linkId,
    referenceId: String(paymentLink?.reference_id ?? "").trim(),
    amount: Number(paymentLink?.amount),
    amountPaid: Number(paymentLink?.amount_paid),
    currency: String(paymentLink?.currency ?? "INR").trim().toUpperCase(),
    status: String(paymentLink?.status ?? "").trim().toLowerCase(),
    paymentId: String(payment?.payment_id ?? "").trim(),
  };
}

export function validateWhatsAppPaymentLinkPaidEvent(orderDraft, payment) {
  const expectedReferenceId = String(orderDraft?.razorpayReferenceId ?? "").trim();
  const expectedAmount = Math.round(Number(orderDraft?.total) * 100);
  if (!payment?.linkId || !/^plink_[A-Za-z0-9]+$/.test(String(payment.linkId))) {
    return { ok: false, reason: "invalid_payment_link_id" };
  }
  if (!expectedReferenceId || payment.referenceId !== expectedReferenceId) {
    return { ok: false, reason: "payment_reference_mismatch" };
  }
  if (payment.currency !== "INR") {
    return { ok: false, reason: "payment_currency_mismatch" };
  }
  if (payment.status !== "paid") {
    return { ok: false, reason: "payment_not_paid" };
  }
  if (!Number.isSafeInteger(expectedAmount) || expectedAmount <= 0 ||
    payment.amount !== expectedAmount || payment.amountPaid !== expectedAmount) {
    return { ok: false, reason: "payment_amount_mismatch" };
  }
  if (!payment.paymentId || !/^pay_[A-Za-z0-9]+$/.test(payment.paymentId)) {
    return { ok: false, reason: "missing_payment_id" };
  }
  return { ok: true, expectedAmount };
}

export async function claimWhatsAppPaymentIntent(
  intents,
  linkId,
  now = new Date(),
  leaseMs = 60_000,
) {
  const result = await intents.updateOne(
    {
      _id: String(linkId),
      $or: [
        { status: { $in: ["pending", "retry"] } },
        { status: "processing", processingLeaseUntil: { $lte: now } },
      ],
    },
    {
      $set: {
        status: "processing",
        processingLeaseUntil: new Date(now.getTime() + leaseMs),
        updatedAt: now,
      },
    },
  );
  return result.modifiedCount > 0;
}

export async function claimWhatsAppPaymentConfirmation(
  intents,
  linkId,
  now = new Date(),
  leaseMs = 60_000,
) {
  const result = await intents.updateOne(
    {
      _id: String(linkId),
      status: "completed",
      $or: [
        { confirmationStatus: { $exists: false } },
        { confirmationStatus: "retry" },
        { confirmationStatus: "sending", confirmationLeaseUntil: { $lte: now } },
      ],
    },
    {
      $set: {
        confirmationStatus: "sending",
        confirmationLeaseUntil: new Date(now.getTime() + leaseMs),
        updatedAt: now,
      },
    },
  );
  return result.modifiedCount > 0;
}
