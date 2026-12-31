export const WHATSAPP_RAZORPAY_LINK_TIMEOUT_MINUTES = 20;
const RAZORPAY_MIN_PAYMENT_LINK_TIMEOUT_SECONDS = 15 * 60;

export function buildRazorpayPaymentLinkPayload(
  order,
  nowSeconds = Math.floor(Date.now() / 1000),
  timeoutSeconds = WHATSAPP_RAZORPAY_LINK_TIMEOUT_MINUTES * 60,
) {
  const orderId = String(order?.orderId ?? "").trim() || String(order?._id ?? "");
  const amountRupees = Number(order?.dueAmount ?? order?.total ?? 0);
  const amount = Math.round(amountRupees * 100);
  const referenceId = orderId.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40);
  const configuredExpiry = order?.paymentExpiresAt
    ? Math.floor(new Date(order.paymentExpiresAt).getTime() / 1000)
    : nowSeconds + Math.max(60, Math.trunc(Number(timeoutSeconds) || 600));
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error("The order amount is invalid.");
  if (!referenceId) throw new Error("The order reference is invalid.");
  if (!Number.isSafeInteger(configuredExpiry) || configuredExpiry <= nowSeconds) {
    throw new Error("This order's payment window has expired.");
  }
  if (configuredExpiry < nowSeconds + RAZORPAY_MIN_PAYMENT_LINK_TIMEOUT_SECONDS) {
    throw new Error("Razorpay payment links must expire at least 15 minutes in the future.");
  }

  const digits = String(order?.phone ?? "").replace(/\D/g, "");
  const name = String(order?.customerName ?? "Customer").trim().slice(0, 100) || "Customer";
  return {
    amount,
    currency: "INR",
    accept_partial: false,
    description: `Fresh Stock order ${orderId}`.slice(0, 2048),
    reference_id: referenceId,
    customer: {
      name,
      ...(digits ? { contact: `+91${digits.slice(-10)}` } : {}),
      ...(String(order?.email ?? "").trim() ? { email: String(order.email).trim().slice(0, 254) } : {}),
    },
    expire_by: configuredExpiry,
    notify: { sms: false, email: false },
    reminder_enable: false,
    notes: { orderId, source: "whatsapp" },
  };
}

export function razorpayKeyMatchesBotMode(keyId, mode) {
  const isLiveKey = String(keyId ?? "").startsWith("rzp_live_");
  const normalizedMode = String(mode ?? "").trim().toLowerCase();
  return normalizedMode === "live" ? isLiveKey : normalizedMode === "test" && !isLiveKey;
}

export function isRazorpayIpAllowlistError(responseBody) {
  return responseBody?.error?.code === "BAD_REQUEST_ERROR"
    && String(responseBody?.error?.description ?? "").trim().toLowerCase() === "access denied";
}

export function getRazorpayPaymentLinkResult(paymentLink) {
  const status = String(paymentLink?.status ?? "").trim().toLowerCase();
  const payments = Array.isArray(paymentLink?.payments) ? paymentLink.payments : [];
  const paidAmount = Math.max(0, Number(paymentLink?.amount_paid) || 0);
  const payment = payments.find((entry) => entry?.payment_id) ?? {};

  if (status === "paid") {
    return {
      state: "COMPLETED",
      paidAmount,
      reference: String(payment.payment_id ?? paymentLink?.id ?? ""),
    };
  }
  if (status === "expired" || status === "cancelled") {
    return {
      state: "FAILED",
      paidAmount,
      reference: String(payment.payment_id ?? paymentLink?.id ?? ""),
      reason: `razorpay_link_${status}`,
    };
  }
  return {
    state: "PENDING",
    paidAmount,
    reference: String(payment.payment_id ?? paymentLink?.id ?? ""),
  };
}
