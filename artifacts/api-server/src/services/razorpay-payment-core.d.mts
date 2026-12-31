export const WHATSAPP_RAZORPAY_LINK_TIMEOUT_MINUTES: 20;
export function buildRazorpayPaymentLinkPayload(order: any, nowSeconds?: number, timeoutSeconds?: number): {
  amount: number;
  currency: "INR";
  accept_partial: false;
  description: string;
  reference_id: string;
  customer: { name: string; contact?: string; email?: string };
  expire_by: number;
  notify: { sms: false; email: false };
  reminder_enable: false;
  notes: { orderId: string; source: "whatsapp" };
};
export function razorpayKeyMatchesBotMode(keyId: unknown, mode: unknown): boolean;
export function isRazorpayIpAllowlistError(responseBody: unknown): boolean;
export function getRazorpayPaymentLinkResult(paymentLink: unknown): {
  state: "COMPLETED" | "FAILED" | "PENDING";
  paidAmount: number;
  reference: string;
  reason?: string;
};
