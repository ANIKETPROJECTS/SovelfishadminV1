import { randomUUID } from "node:crypto";
import { logger as appLogger } from "../lib/logger.js";
import { buildAtWassupUrl } from "./atwassup-live-chat.mjs";
import { buildAtWassupTemplatePayload } from "./atwassup-whatsapp-template.mjs";

const TEMPLATE_LANGUAGE = process.env.META_WHATSAPP_TEMPLATE_LANGUAGE || "en_US";
const SEND_TIMEOUT_MS = 12_000;

export type WhatsAppTemplateName =
  | "payment_successful"
  | "payment_failed_retry"
  | "order_confirmed"
  | "order_out_for_delivery"
  | "order_delivered"
  | "order_cancelled";

export type WhatsAppLogger = {
  warn: (obj: object, msg?: string) => void;
  error: (obj: object, msg?: string) => void;
  info: (obj: object, msg?: string) => void;
};

export type WhatsAppSendResult =
  | { ok: true; messageId: string }
  | { ok: false; error: string };

function formatPhone(phone: unknown): string | null {
  const digits = String(phone ?? "").replace(/\D/g, "");
  if (digits.startsWith("91") && digits.length === 12) return digits;
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 11 && digits.startsWith("0")) return `91${digits.slice(1)}`;
  return null;
}

export async function sendWhatsAppTemplate(
  templateName: WhatsAppTemplateName,
  order: any,
  bodyParameters: string[],
  log?: WhatsAppLogger,
): Promise<WhatsAppSendResult> {
  const logger = log ?? appLogger;
  const orderId = String(order?.orderId ?? order?._id ?? "unknown");
  const tenantKey = process.env.AIRAVATA_API_KEY;
  const baseUrl = process.env.AIRAVATA_API_BASE_URL;
  const phoneNumberId = process.env.META_WHATSAPP_PHONE_NUMBER_ID;

  if (!tenantKey || !baseUrl || !phoneNumberId) {
    const error = "AtWassup API credentials or WhatsApp phone number ID are not configured";
    logger.warn({ orderId, templateName }, `[WhatsApp] ${error}`);
    return { ok: false, error };
  }

  const phone = formatPhone(order?.phone);
  if (!phone) {
    const error = "Customer phone number is missing or invalid";
    logger.warn({ orderId, templateName }, `[WhatsApp] ${error}`);
    return { ok: false, error };
  }

  const clientMessageId = randomUUID();
  const payload = buildAtWassupTemplatePayload({
    phoneNumberId,
    to: phone,
    templateName,
    bodyParameters,
    languageCode: TEMPLATE_LANGUAGE,
    clientMessageId,
  });

  try {
    const url = buildAtWassupUrl(baseUrl, phoneNumberId, "messages/template");
    const response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tenantKey}`,
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      redirect: "error",
    });
    const responseData: any = await response.json().catch(() => null);

    if (!response.ok || responseData?.success === false || responseData?.error) {
      const error = String(
        responseData?.error?.message ??
        (typeof responseData?.error === "string" ? responseData.error : null) ??
        responseData?.message ??
        `AtWassup returned HTTP ${response.status}`,
      );
      logger.error(
        { orderId, templateName, httpStatus: response.status, error },
        "[WhatsApp] AtWassup template send failed",
      );
      return { ok: false, error };
    }

    const messageId = String(
      responseData?.messageId ??
      responseData?.message?.id ??
      responseData?.id ??
      responseData?.data?.id ??
      clientMessageId,
    );
    logger.info(
      { orderId, templateName, messageId },
      "[WhatsApp] AtWassup template accepted",
    );
    return { ok: true, messageId };
  } catch (error) {
    const errorName = (error as Error)?.name;
    const message = errorName === "AbortError" || errorName === "TimeoutError"
      ? `AtWassup WhatsApp request timed out after ${SEND_TIMEOUT_MS}ms`
      : String((error as Error)?.message ?? error);
    logger.error({ orderId, templateName, error: message }, "[WhatsApp] AtWassup template request failed");
    return { ok: false, error: message };
  }
}
