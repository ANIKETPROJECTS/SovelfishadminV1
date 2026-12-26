import { logger as appLogger } from "../lib/logger.js";
import { buildMetaWhatsAppTemplatePayload } from "./meta-whatsapp-template.mjs";
import {
  buildMetaWhatsAppInteractivePayload,
  extractMetaWhatsAppSendError,
} from "./whatsapp-bot-core.mjs";

const META_GRAPH_VERSION = process.env.META_WHATSAPP_GRAPH_API_VERSION || "v27.0";
const META_TEMPLATE_LANGUAGE = process.env.META_WHATSAPP_TEMPLATE_LANGUAGE || "en_US";
const SEND_TIMEOUT_MS = 12_000;

export type MetaWhatsAppTemplateName =
  | "payment_successful"
  | "payment_failed_retry"
  | "order_confirmed"
  | "order_out_for_delivery"
  | "order_delivered"
  | "order_cancelled";

export type MetaWhatsAppLogger = {
  warn: (obj: object, msg?: string) => void;
  error: (obj: object, msg?: string) => void;
  info: (obj: object, msg?: string) => void;
};

export type MetaWhatsAppSendResult =
  | { ok: true; messageId: string }
  | { ok: false; error: string };

export async function sendMetaWhatsAppText(
  phoneNumber: string,
  text: string,
  log?: MetaWhatsAppLogger,
): Promise<MetaWhatsAppSendResult> {
  const logger = log ?? appLogger;
  const accessToken = process.env.META_WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = process.env.META_WHATSAPP_PHONE_NUMBER_ID;
  const phone = formatPhone(phoneNumber);
  const message = String(text ?? "").trim().slice(0, 4096);

  if (!accessToken || !phoneNumberId) {
    return { ok: false, error: "WhatsApp sender is not configured." };
  }
  if (!phone || !message) {
    return { ok: false, error: "WhatsApp recipient or message is invalid." };
  }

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
        body: JSON.stringify({
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: phone,
          type: "text",
          text: { preview_url: false, body: message },
        }),
        signal: controller.signal,
        redirect: "error",
      },
    );
    const responseData: any = await response.json().catch(() => null);
    const messageId = String(responseData?.messages?.[0]?.id ?? "");
    if (!response.ok || !messageId) {
      const errorCode = String(responseData?.error?.code ?? `HTTP_${response.status}`).slice(0, 80);
      logger.error({ httpStatus: response.status, errorCode }, "[WhatsApp bot] Text message send failed");
      return { ok: false, error: "WhatsApp could not send the message." };
    }
    return { ok: true, messageId };
  } catch (error) {
    const reason = (error as Error)?.name === "AbortError" ? "request timeout" : "request failure";
    logger.error({ reason }, "[WhatsApp bot] Text message request failed");
    return { ok: false, error: "WhatsApp could not send the message." };
  } finally {
    clearTimeout(timeout);
  }
}

export async function sendMetaWhatsAppInteractive(
  phoneNumber: string,
  interactive: Record<string, unknown>,
  log?: MetaWhatsAppLogger,
): Promise<MetaWhatsAppSendResult> {
  const logger = log ?? appLogger;
  const accessToken = process.env.META_WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = process.env.META_WHATSAPP_PHONE_NUMBER_ID;
  const phone = formatPhone(phoneNumber);

  if (!accessToken || !phoneNumberId) {
    return { ok: false, error: "WhatsApp sender is not configured." };
  }
  if (!phone) return { ok: false, error: "WhatsApp recipient is invalid." };

  let payload: Record<string, unknown>;
  try {
    payload = buildMetaWhatsAppInteractivePayload(phone, interactive);
  } catch (error) {
    logger.warn({ error: String((error as Error)?.message ?? "Invalid interactive payload") }, "[WhatsApp bot] Interactive message rejected");
    return { ok: false, error: "WhatsApp interactive message is invalid." };
  }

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
    const responseData: any = await response.json().catch(() => null);
    const messageId = String(responseData?.messages?.[0]?.id ?? "");
    if (!response.ok || !messageId) {
      const errorCode = String(responseData?.error?.code ?? `HTTP_${response.status}`).slice(0, 80);
      const error = extractMetaWhatsAppSendError(responseData, response.status);
      logger.error({ httpStatus: response.status, errorCode, error }, "[WhatsApp bot] Interactive message send failed");
      return { ok: false, error };
    }
    return { ok: true, messageId };
  } catch (error) {
    const reason = (error as Error)?.name === "AbortError" ? "request timeout" : "request failure";
    const message = (error as Error)?.name === "AbortError"
      ? `Meta WhatsApp request timed out after ${SEND_TIMEOUT_MS}ms`
      : String((error as Error)?.message ?? error).slice(0, 500);
    logger.error({ reason, error: message }, "[WhatsApp bot] Interactive message request failed");
    return { ok: false, error: message };
  } finally {
    clearTimeout(timeout);
  }
}

function formatPhone(phone: unknown): string | null {
  const digits = String(phone ?? "").replace(/\D/g, "");
  if (digits.startsWith("91") && digits.length === 12) return digits;
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 11 && digits.startsWith("0")) return `91${digits.slice(1)}`;
  return null;
}

export async function sendMetaWhatsAppTemplate(
  templateName: MetaWhatsAppTemplateName,
  order: any,
  bodyParameters: string[],
  log?: MetaWhatsAppLogger,
): Promise<MetaWhatsAppSendResult> {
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
    bodyParameters,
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
        "[WhatsApp] Meta template send failed",
      );
      return { ok: false, error };
    }

    logger.info(
      { orderId, templateName, messageId },
      "[WhatsApp] Meta template accepted",
    );
    return { ok: true, messageId };
  } catch (error) {
    const message = (error as Error)?.name === "AbortError"
      ? `Meta WhatsApp request timed out after ${SEND_TIMEOUT_MS}ms`
      : String((error as Error)?.message ?? error);
    logger.error({ orderId, templateName, error: message }, "[WhatsApp] Meta template request failed");
    return { ok: false, error: message };
  } finally {
    clearTimeout(timeout);
  }
}
