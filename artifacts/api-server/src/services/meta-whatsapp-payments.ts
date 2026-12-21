import { logger as appLogger } from "../lib/logger.js";
import {
  buildMetaWhatsAppTemplatePayload,
  buildPaymentTemplateVariables,
} from "./meta-whatsapp-template.mjs";

const META_GRAPH_VERSION = process.env.META_WHATSAPP_GRAPH_API_VERSION || "v27.0";
const META_TEMPLATE_LANGUAGE = process.env.META_WHATSAPP_TEMPLATE_LANGUAGE || "en_US";
const SEND_TIMEOUT_MS = 12_000;

export type MetaPaymentTemplateName = "payment_successful" | "payment_failed_retry";

type Logger = {
  warn: (obj: object, msg?: string) => void;
  error: (obj: object, msg?: string) => void;
  info: (obj: object, msg?: string) => void;
};

export type MetaPaymentSendResult =
  | { ok: true; messageId: string }
  | { ok: false; error: string };

function formatPhone(phone: unknown): string | null {
  const digits = String(phone ?? "").replace(/\D/g, "");
  if (digits.startsWith("91") && digits.length === 12) return digits;
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 11 && digits.startsWith("0")) return `91${digits.slice(1)}`;
  return null;
}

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

export async function sendMetaPaymentTemplate(
  templateName: MetaPaymentTemplateName,
  order: any,
  log?: Logger,
): Promise<MetaPaymentSendResult> {
  const logger = log ?? appLogger;
  const orderId = String(order?.orderId ?? order?._id ?? "unknown");
  const accessToken = process.env.META_WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = process.env.META_WHATSAPP_PHONE_NUMBER_ID;

  if (!accessToken || !phoneNumberId) {
    const error = "META_WHATSAPP_ACCESS_TOKEN or META_WHATSAPP_PHONE_NUMBER_ID is not configured";
    logger.warn({ orderId, templateName }, `[WhatsApp] ${error}`);
    return { ok: false, error };
  }

  const phone = formatPhone(order?.phone);
  if (!phone) {
    const error = "Customer phone number is missing or invalid";
    logger.warn({ orderId, templateName }, `[WhatsApp] ${error}`);
    return { ok: false, error };
  }

  const payload = buildMetaWhatsAppTemplatePayload({
    to: phone,
    templateName,
    bodyParameters: buildPaymentTemplateVariables(templateName, {
      customerName: order?.customerName,
      amount: paymentAmount(order),
      orderId: orderReference(order),
    }),
    languageCode: META_TEMPLATE_LANGUAGE,
  });

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
  try {
    const response = await fetch(
      `https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(phoneNumberId)}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
        redirect: "error",
      },
    );
    const rawText = await response.text();
    let responseData: any;
    try {
      responseData = JSON.parse(rawText);
    } catch {
      responseData = { rawText };
    }

    const messageId = String(responseData?.messages?.[0]?.id ?? "");
    if (!response.ok || !messageId) {
      const error = String(
        responseData?.error?.message ??
        responseData?.error?.error_user_msg ??
        `Meta WhatsApp API returned HTTP ${response.status}`,
      );
      logger.error(
        { orderId, templateName, httpStatus: response.status, error },
        "[WhatsApp] Meta payment template send failed",
      );
      return { ok: false, error };
    }

    logger.info(
      { orderId, templateName, messageId },
      "[WhatsApp] Meta payment template accepted",
    );
    return { ok: true, messageId };
  } catch (error) {
    const message = (error as Error)?.name === "AbortError"
      ? `Meta WhatsApp request timed out after ${SEND_TIMEOUT_MS}ms`
      : String((error as Error)?.message ?? error);
    logger.error({ orderId, templateName, error: message }, "[WhatsApp] Meta payment template request failed");
    return { ok: false, error: message };
  } finally {
    clearTimeout(timeout);
  }
}

export const sendPaymentSuccessful = (order: any, log?: Logger) =>
  sendMetaPaymentTemplate("payment_successful", order, log);

export const sendPaymentFailedRetry = (order: any, log?: Logger) =>
  sendMetaPaymentTemplate("payment_failed_retry", order, log);
