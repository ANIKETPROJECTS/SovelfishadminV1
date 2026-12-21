import {
  buildPaymentTemplateVariables,
} from "./meta-whatsapp-template.mjs";
import {
  sendMetaWhatsAppTemplate,
  type MetaWhatsAppLogger,
  type MetaWhatsAppSendResult,
} from "./meta-whatsapp-sender.js";

export type MetaPaymentTemplateName = "payment_successful" | "payment_failed_retry";
export type MetaPaymentSendResult = MetaWhatsAppSendResult;

function formatAmount(value: unknown): string {
  const amount = Number(value);
  const safeAmount = Number.isFinite(amount) && amount >= 0 ? amount : 0;
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(safeAmount);
}

function orderReference(order: any): string {
  const orderId = String(order?.orderId ?? "").trim().replace(/^#+/, "");
  return orderId || `ORD-${String(order?._id ?? "").slice(-6).toUpperCase()}`;
}

function paymentAmount(order: any): string {
  const paidAmount = Number(order?.paidAmount);
  const total = Number(order?.total);
  return formatAmount(Number.isFinite(paidAmount) && paidAmount > 0 ? paidAmount : total);
}

export function buildMetaPaymentVariables(
  templateName: MetaPaymentTemplateName,
  order: any,
): string[] {
  return buildPaymentTemplateVariables(templateName, {
    customerName: order?.customerName,
    amount: paymentAmount(order),
    orderId: orderReference(order),
  });
}

export function sendMetaPaymentTemplate(
  templateName: MetaPaymentTemplateName,
  order: any,
  log?: MetaWhatsAppLogger,
): Promise<MetaPaymentSendResult> {
  return sendMetaWhatsAppTemplate(
    templateName,
    order,
    buildMetaPaymentVariables(templateName, order),
    log,
  );
}

export const sendPaymentSuccessful = (order: any, log?: MetaWhatsAppLogger) =>
  sendMetaPaymentTemplate("payment_successful", order, log);

export const sendPaymentFailedRetry = (order: any, log?: MetaWhatsAppLogger) =>
  sendMetaPaymentTemplate("payment_failed_retry", order, log);
