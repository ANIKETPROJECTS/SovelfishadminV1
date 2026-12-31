import test from "node:test";
import assert from "node:assert/strict";
import {
  buildRazorpayPaymentLinkPayload,
  getRazorpayPaymentLinkResult,
  isRazorpayIpAllowlistError,
  razorpayKeyMatchesBotMode,
} from "../src/services/razorpay-payment-core.mjs";

test("WhatsApp Razorpay links contain the correct amount, order reference, and expiry", () => {
  const payload = buildRazorpayPaymentLinkPayload({
    orderId: "#FTW20261230WA12345678",
    total: 250,
    phone: "9876543210",
    customerName: "Test Customer",
    paymentExpiresAt: new Date(1_800_001_200_000),
  }, 1_800_000_000);

  assert.equal(payload.amount, 25_000);
  assert.equal(payload.reference_id, "FTW20261230WA12345678");
  assert.equal(payload.accept_partial, false);
  assert.equal(payload.expire_by, 1_800_001_200);
  assert.equal(payload.customer.contact, "+919876543210");
  assert.deepEqual(payload.notes, { orderId: "#FTW20261230WA12345678", source: "whatsapp" });
});

test("WhatsApp payment links default to a 20-minute expiry", () => {
  const nowSeconds = 1_800_000_000;
  const payload = buildRazorpayPaymentLinkPayload({
    orderId: "#FTW20261231WA12345678",
    total: 250,
  }, nowSeconds);

  assert.equal(payload.expire_by, nowSeconds + 20 * 60);
});

test("Razorpay payment links reject invalid amounts and expired windows", () => {
  assert.throws(() => buildRazorpayPaymentLinkPayload({ orderId: "FTW1", total: 0 }, 100), /amount is invalid/);
  assert.throws(() => buildRazorpayPaymentLinkPayload({
    orderId: "FTW1",
    total: 1,
    paymentExpiresAt: new Date(99_000),
  }, 100), /payment window has expired/);
});

test("Razorpay payment links reject an expiry shorter than 15 minutes", () => {
  const nowSeconds = 1_800_000_000;
  assert.throws(() => buildRazorpayPaymentLinkPayload({
    orderId: "FTW20261231WA12345678",
    total: 1,
    paymentExpiresAt: new Date((nowSeconds + 14 * 60) * 1000),
  }, nowSeconds), /at least 15 minutes in the future/);
});

test("WhatsApp payment mode prevents using live Razorpay keys in test mode", () => {
  assert.equal(razorpayKeyMatchesBotMode("rzp_test_example", "test"), true);
  assert.equal(razorpayKeyMatchesBotMode("rzp_live_example", "test"), false);
  assert.equal(razorpayKeyMatchesBotMode("rzp_live_example", "live"), true);
  assert.equal(razorpayKeyMatchesBotMode("rzp_test_example", "live"), false);
});

test("Razorpay access-denied response is recognized as an IP allowlist block", () => {
  assert.equal(isRazorpayIpAllowlistError({
    error: { code: "BAD_REQUEST_ERROR", description: "Access Denied" },
  }), true);
  assert.equal(isRazorpayIpAllowlistError({
    error: { code: "BAD_REQUEST_ERROR", description: "Invalid request" },
  }), false);
});

test("Razorpay paid links resolve the captured payment reference and amount", () => {
  assert.deepEqual(getRazorpayPaymentLinkResult({
    id: "plink_123",
    status: "paid",
    amount_paid: 24900,
    payments: [{ payment_id: "pay_456", amount: 24900 }],
  }), {
    state: "COMPLETED",
    paidAmount: 24900,
    reference: "pay_456",
  });
});

test("expired and cancelled Razorpay links fail the pending payment", () => {
  assert.equal(getRazorpayPaymentLinkResult({ id: "plink_1", status: "expired" }).reason, "razorpay_link_expired");
  assert.equal(getRazorpayPaymentLinkResult({ id: "plink_2", status: "cancelled" }).reason, "razorpay_link_cancelled");
});

test("created and partial Razorpay links stay pending", () => {
  assert.equal(getRazorpayPaymentLinkResult({ id: "plink_3", status: "created" }).state, "PENDING");
  assert.equal(getRazorpayPaymentLinkResult({ id: "plink_4", status: "partially_paid", amount_paid: 250 }).state, "PENDING");
});
