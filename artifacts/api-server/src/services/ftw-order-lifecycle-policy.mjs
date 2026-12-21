export const FTW_PENDING_PAYMENT_TIMEOUT_MS = 10 * 60 * 1000;
export const FTW_FAILED_PAYMENT_GRACE_MS = 2 * 60 * 1000;

export function isFtwOrderId(value) {
  return String(value ?? "").trim().replace(/^#+/, "").toUpperCase().startsWith("FTW");
}

function timestamp(value) {
  const parsed = value instanceof Date ? value.getTime() : new Date(value ?? "").getTime();
  return Number.isFinite(parsed) ? parsed : null;
}

export function getFtwPaymentCleanupDeadline(order) {
  if (!isFtwOrderId(order?.orderId)) return null;
  const status = String(order?.paymentStatus ?? "").trim().toLowerCase();
  if (status === "pending") {
    const savedExpiry = timestamp(order?.paymentExpiresAt);
    if (savedExpiry !== null) return savedExpiry;
    const createdAt = timestamp(order?.createdAt);
    return createdAt === null ? null : createdAt + FTW_PENDING_PAYMENT_TIMEOUT_MS;
  }
  if (status === "failed") {
    const failedAt = timestamp(order?.paymentFailedAt);
    return failedAt === null ? null : failedAt + FTW_FAILED_PAYMENT_GRACE_MS;
  }
  return null;
}

export function canAcceptFtwPaymentResult(order, result, now = Date.now()) {
  if (!isFtwOrderId(order?.orderId)) return false;
  if (String(order?.paymentStatus ?? "").trim().toLowerCase() !== "pending") return false;
  if (!["completed", "failed"].includes(String(result ?? "").trim().toLowerCase())) return false;
  const deadline = getFtwPaymentCleanupDeadline(order);
  return deadline !== null && deadline > now && order?.isDeleted !== true;
}

export function getFtwPaymentCleanupReason(order, now = Date.now()) {
  if (!isFtwOrderId(order?.orderId) || order?.isDeleted === true) return null;
  const status = String(order?.paymentStatus ?? "").trim().toLowerCase();
  const deadline = getFtwPaymentCleanupDeadline(order);
  if (deadline === null || deadline > now) return null;
  if (status === "pending") return "payment_timeout";
  if (status === "failed") return "payment_failed";
  return null;
}

export function ftwWalletRefundIdempotencyKey(orderId) {
  return `ftw-payment-cleanup:${String(orderId)}:wallet-refund`;
}
