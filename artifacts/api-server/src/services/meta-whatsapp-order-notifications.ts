import {
  buildOrderTemplateVariables,
} from "./meta-whatsapp-template.mjs";
import {
  sendMetaWhatsAppTemplate,
  type MetaWhatsAppLogger,
  type MetaWhatsAppSendResult,
} from "./meta-whatsapp-sender.js";

type OrderTemplateName =
  | "order_confirmed"
  | "order_out_for_delivery"
  | "order_delivered"
  | "order_cancelled";

const DEDUP_TTL_MS = 30_000;
const recentlySent = new Map<string, number>();
const inFlight = new Map<string, Promise<MetaWhatsAppSendResult>>();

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

function itemsSummary(order: any): string {
  const items = Array.isArray(order?.items) ? order.items : [];
  if (!items.length) return "Items not listed";

  const summary = items.map((item: any) => {
    const name = String(item?.name ?? item?.productName ?? item?.title ?? "Item").trim();
    const quantity = Math.max(1, Number(item?.quantity) || 1);
    return `${name} x${quantity}`;
  }).join(", ");

  return summary.length > 900 ? `${summary.slice(0, 897)}...` : summary;
}

export function buildMetaOrderTemplateVariables(
  templateName: OrderTemplateName,
  order: any,
): string[] {
  return buildOrderTemplateVariables(templateName, {
    customerName: order?.customerName,
    orderId: orderReference(order),
    amount: formatAmount(order?.total),
    items: itemsSummary(order),
  });
}

async function sendOrderTemplate(
  templateName: OrderTemplateName,
  order: any,
  log?: MetaWhatsAppLogger,
): Promise<void> {
  const identity = String(order?._id ?? order?.orderId ?? "unknown");
  const dedupKey = `${identity}:${templateName}`;
  const now = Date.now();
  const lastSentAt = recentlySent.get(dedupKey);
  if (lastSentAt !== undefined && now - lastSentAt < DEDUP_TTL_MS) return;

  const activeSend = inFlight.get(dedupKey);
  if (activeSend) {
    await activeSend;
    return;
  }

  const sendPromise = sendMetaWhatsAppTemplate(
    templateName,
    order,
    buildMetaOrderTemplateVariables(templateName, order),
    log,
  );
  inFlight.set(dedupKey, sendPromise);

  try {
    const result = await sendPromise;
    if (result.ok) recentlySent.set(dedupKey, Date.now());
    if (recentlySent.size > 500) {
      const pruneBefore = Date.now() - DEDUP_TTL_MS;
      for (const [key, sentAt] of recentlySent) {
        if (sentAt < pruneBefore) recentlySent.delete(key);
      }
    }
  } finally {
    if (inFlight.get(dedupKey) === sendPromise) inFlight.delete(dedupKey);
  }
}

export const sendOrderConfirmed = (order: any, log?: MetaWhatsAppLogger) =>
  sendOrderTemplate("order_confirmed", order, log);

export const sendOutForDelivery = (order: any, log?: MetaWhatsAppLogger) =>
  sendOrderTemplate("order_out_for_delivery", order, log);

export const sendOrderDelivered = (order: any, log?: MetaWhatsAppLogger) =>
  sendOrderTemplate("order_delivered", order, log);

export const sendOrderCancelled = (order: any, log?: MetaWhatsAppLogger) =>
  sendOrderTemplate("order_cancelled", order, log);
