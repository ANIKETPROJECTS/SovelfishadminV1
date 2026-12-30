import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import {
  claimWhatsAppPaymentConfirmation,
  claimWhatsAppPaymentIntent,
  normalizeRazorpayPaymentLink,
  parseRazorpayPaymentLinkPaidEvent,
  validateWhatsAppPaymentLinkPaidEvent,
  verifyRazorpayWebhookSignature,
} from "../src/services/whatsapp-razorpay-payment.mjs";

const samplePayload = {
  event: "payment_link.paid",
  payload: {
    payment_link: {
      entity: {
        id: "plink_123abc",
        reference_id: "FTW2026123001",
        amount: 220000,
        amount_paid: 220000,
        currency: "INR",
        status: "paid",
      },
    },
    payment: { entity: { id: "pay_123abc" } },
  },
};

test("Razorpay webhook signature validates exact raw bytes", () => {
  const rawBody = Buffer.from(JSON.stringify(samplePayload));
  const secret = "webhook-test-secret";
  const signature = createHmac("sha256", secret).update(rawBody).digest("hex");

  assert.equal(verifyRazorpayWebhookSignature(rawBody, signature, secret), true);
  assert.equal(verifyRazorpayWebhookSignature(Buffer.from(`${rawBody} `), signature, secret), false);
  assert.equal(verifyRazorpayWebhookSignature(rawBody, signature, "wrong-secret"), false);
  assert.equal(verifyRazorpayWebhookSignature(rawBody, "bad-signature", secret), false);
});

test("only extracts a valid payment_link.paid event", () => {
  assert.deepEqual(parseRazorpayPaymentLinkPaidEvent(samplePayload), {
    linkId: "plink_123abc",
    referenceId: "FTW2026123001",
    amount: 220000,
    amountPaid: 220000,
    currency: "INR",
    status: "paid",
    paymentId: "pay_123abc",
  });
  assert.equal(parseRazorpayPaymentLinkPaidEvent({ ...samplePayload, event: "payment_link.expired" }), null);
  assert.equal(parseRazorpayPaymentLinkPaidEvent({
    ...samplePayload,
    payload: { payment_link: { entity: { id: "not-a-link" } } },
  }), null);
});

test("normalizes the Payment Links API response for manual PAID checks", () => {
  assert.deepEqual(normalizeRazorpayPaymentLink({
    id: "plink_123abc",
    reference_id: "FTW2026123001",
    amount: 220000,
    amount_paid: 220000,
    currency: "INR",
    status: "paid",
    payments: [{ payment_id: "pay_123abc" }],
  }), {
    linkId: "plink_123abc",
    referenceId: "FTW2026123001",
    amount: 220000,
    amountPaid: 220000,
    currency: "INR",
    status: "paid",
    paymentId: "pay_123abc",
  });
});

test("matches paid link against stored order amount and reference", () => {
  const draft = { razorpayReferenceId: "FTW2026123001", total: 2200 };
  const paid = parseRazorpayPaymentLinkPaidEvent(samplePayload);
  assert.deepEqual(validateWhatsAppPaymentLinkPaidEvent(draft, paid), {
    ok: true,
    expectedAmount: 220000,
  });
  assert.equal(validateWhatsAppPaymentLinkPaidEvent(draft, { ...paid, amountPaid: 219900 }).reason, "payment_amount_mismatch");
  assert.equal(validateWhatsAppPaymentLinkPaidEvent(draft, { ...paid, referenceId: "different" }).reason, "payment_reference_mismatch");
});

test("payment intent is claimed once and stale processing leases can be reclaimed", async () => {
  let intent = { _id: "plink_123abc", status: "pending" };
  const collection = {
    async updateOne(filter, update) {
      const canClaim = intent._id === filter._id && filter.$or.some((condition) => {
        if (condition.status?.$in?.includes(intent.status)) return true;
        return intent.status === "processing" &&
          condition.processingLeaseUntil?.$lte &&
          intent.processingLeaseUntil <= condition.processingLeaseUntil.$lte;
      });
      if (!canClaim) return { modifiedCount: 0 };
      intent = { ...intent, ...update.$set };
      return { modifiedCount: 1 };
    },
  };

  const now = new Date("2026-12-30T12:00:00.000Z");
  assert.equal(await claimWhatsAppPaymentIntent(collection, "plink_123abc", now), true);
  assert.equal(await claimWhatsAppPaymentIntent(collection, "plink_123abc", now), false);
  assert.equal(await claimWhatsAppPaymentIntent(
    collection,
    "plink_123abc",
    new Date("2026-12-30T12:02:00.000Z"),
  ), true);
});

test("paid-order WhatsApp confirmation is claimed once", async () => {
  let intent = { _id: "plink_123abc", status: "completed" };
  const collection = {
    async updateOne(filter, update) {
      const canClaim = intent._id === filter._id && intent.status === filter.status && filter.$or.some((condition) => {
        if (condition.confirmationStatus?.$exists === false && intent.confirmationStatus === undefined) return true;
        if (condition.confirmationStatus === "retry" && intent.confirmationStatus === "retry") return true;
        return intent.confirmationStatus === "sending" &&
          condition.confirmationLeaseUntil?.$lte &&
          intent.confirmationLeaseUntil <= condition.confirmationLeaseUntil.$lte;
      });
      if (!canClaim) return { modifiedCount: 0 };
      intent = { ...intent, ...update.$set };
      return { modifiedCount: 1 };
    },
  };

  const now = new Date("2026-12-30T12:00:00.000Z");
  assert.equal(await claimWhatsAppPaymentConfirmation(collection, "plink_123abc", now), true);
  assert.equal(await claimWhatsAppPaymentConfirmation(collection, "plink_123abc", now), false);
  intent.confirmationStatus = "sent";
  assert.equal(await claimWhatsAppPaymentConfirmation(collection, "plink_123abc", now), false);
});
