import test from "node:test";
import assert from "node:assert/strict";
import {
  FTW_FAILED_PAYMENT_GRACE_MS,
  FTW_PENDING_PAYMENT_TIMEOUT_MS,
  canAcceptFtwPaymentResult,
  ftwWalletRefundIdempotencyKey,
  getFtwPaymentCleanupDeadline,
  getFtwPaymentCleanupReason,
} from "../src/services/ftw-order-lifecycle-policy.mjs";

const createdAt = new Date("2026-12-21T10:00:00.000Z");

test("pending payment deadline is ten minutes from creation", () => {
  const order = { orderId: "FTW-1", paymentStatus: "pending", createdAt };
  assert.equal(FTW_PENDING_PAYMENT_TIMEOUT_MS, 10 * 60 * 1000);
  assert.equal(getFtwPaymentCleanupDeadline(order), createdAt.getTime() + 10 * 60 * 1000);
  assert.equal(getFtwPaymentCleanupReason(order, createdAt.getTime() + 10 * 60 * 1000), "payment_timeout");
});

test("saved server expiry takes precedence over the creation-time fallback", () => {
  const savedExpiry = new Date("2026-12-21T10:12:00.000Z");
  assert.equal(
    getFtwPaymentCleanupDeadline({ orderId: "FTW-2", paymentStatus: "pending", createdAt, paymentExpiresAt: savedExpiry }),
    savedExpiry.getTime(),
  );
});

test("failed payment remains active for two minutes from its recorded failure time", () => {
  const paymentFailedAt = new Date("2026-12-21T10:04:00.000Z");
  const order = { orderId: "FTW-3", paymentStatus: "failed", paymentFailedAt };
  assert.equal(FTW_FAILED_PAYMENT_GRACE_MS, 2 * 60 * 1000);
  assert.equal(getFtwPaymentCleanupDeadline(order), paymentFailedAt.getTime() + 2 * 60 * 1000);
  assert.equal(getFtwPaymentCleanupReason(order, paymentFailedAt.getTime() + 2 * 60 * 1000 - 1), null);
  assert.equal(getFtwPaymentCleanupReason(order, paymentFailedAt.getTime() + 2 * 60 * 1000), "payment_failed");
});

test("only an unexpired pending FTW order accepts the first completed or failed result", () => {
  const order = { orderId: "FTW-4", paymentStatus: "pending", createdAt };
  const beforeDeadline = createdAt.getTime() + 9 * 60 * 1000;
  const atDeadline = createdAt.getTime() + FTW_PENDING_PAYMENT_TIMEOUT_MS;
  assert.equal(canAcceptFtwPaymentResult(order, "completed", beforeDeadline), true);
  assert.equal(canAcceptFtwPaymentResult(order, "failed", beforeDeadline), true);
  assert.equal(canAcceptFtwPaymentResult(order, "completed", atDeadline), false);
  assert.equal(canAcceptFtwPaymentResult({ ...order, paymentStatus: "failed" }, "completed", beforeDeadline), false);
  assert.equal(canAcceptFtwPaymentResult({ ...order, paymentStatus: "completed" }, "failed", beforeDeadline), false);
  assert.equal(canAcceptFtwPaymentResult({ ...order, isDeleted: true }, "completed", beforeDeadline), false);
});

test("lifecycle policy does not affect FTN and non-storefront orders", () => {
  const order = { orderId: "FTN-5", paymentStatus: "pending", createdAt };
  assert.equal(getFtwPaymentCleanupDeadline(order), null);
  assert.equal(canAcceptFtwPaymentResult(order, "completed", createdAt.getTime()), false);
  assert.equal(getFtwPaymentCleanupReason(order, createdAt.getTime() + 20 * 60 * 1000), null);
});

test("wallet refund idempotency key is stable per order", () => {
  assert.equal(ftwWalletRefundIdempotencyKey("abc123"), "ftw-payment-cleanup:abc123:wallet-refund");
  assert.equal(ftwWalletRefundIdempotencyKey("abc123"), ftwWalletRefundIdempotencyKey("abc123"));
});
