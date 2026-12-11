export function deliveryConversionStatus(previous, deliveryType, requestedStatus) {
  if (requestedStatus === undefined && deliveryType === "delivery" &&
      previous.deliveryType === "takeaway" && previous.status === "takeaway") return "pending";
  return requestedStatus;
}

export function customerChangeConflict(previous, nextCustomerId, nextPayments, nextCoupons) {
  if (String(previous.customerId ?? "") === String(nextCustomerId ?? "")) return null;
  const walletUsed = (payments) => Array.isArray(payments) && payments.some((payment) =>
    String(payment?.mode ?? "").toLowerCase() === "wallet" && Number(payment?.amount) > 0);
  if (walletUsed(previous.payments) || walletUsed(nextPayments)) {
    return "This order has wallet payments. Remove or settle them before changing its customer.";
  }
  if (nextCoupons || previous.couponId || (Array.isArray(previous.couponIds) && previous.couponIds.length) ||
      (Array.isArray(previous.coupons) && previous.coupons.length)) {
    return "This order has coupons. Remove them before changing its customer.";
  }
  return null;
}
