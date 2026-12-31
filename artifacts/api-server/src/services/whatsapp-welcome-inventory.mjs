import { createHash, randomUUID } from "node:crypto";

function messageReference(messageId) {
  if (!messageId) return undefined;
  return createHash("sha256").update(String(messageId)).digest("hex").slice(0, 16);
}

export const WHATSAPP_WELCOME_HEADING = "Welcome to Fresh Stock Xchange.";
export const WHATSAPP_ORDER_WEBSITE_URL = "https://freshstockxchange.com/";
export const WHATSAPP_INTERACTIVE_BODY_MAX_LENGTH = 1024;

function validateBodyText(bodyText) {
  const text = String(bodyText ?? "").trim();
  if (!text || text.length > WHATSAPP_INTERACTIVE_BODY_MAX_LENGTH) {
    throw new Error("WhatsApp welcome text must fit Meta's 1024-character limit.");
  }
  return text;
}

export function buildWhatsAppWelcomeMenuInteractive(bodyText) {
  const text = validateBodyText(bodyText);
  return {
    type: "button",
    body: { text },
    action: {
      buttons: [
        {
          type: "cta_url",
          cta_url: {
            display_text: "Order from Website",
            url: WHATSAPP_ORDER_WEBSITE_URL,
          },
        },
        {
          type: "reply",
          reply: { id: "order:start", title: "Order from WhatsApp" },
        },
      ],
    },
  };
}

export function buildWhatsAppWelcomeReplyFallback(bodyText) {
  const text = validateBodyText(bodyText);
  return {
    type: "button",
    body: { text },
    action: {
      buttons: [
        {
          type: "reply",
          reply: { id: "website:start", title: "Order from Website" },
        },
        {
          type: "reply",
          reply: { id: "order:start", title: "Order from WhatsApp" },
        },
      ],
    },
  };
}

export async function deliverWhatsAppWelcome({
  sender,
  bodyText,
  inventoryChunks = [],
  sendText,
  sendInteractive,
  logger,
}) {
  const menuPayload = buildWhatsAppWelcomeMenuInteractive(bodyText);
  const fallbackPayload = buildWhatsAppWelcomeReplyFallback(bodyText);
  const attemptId = randomUUID();
  let deliveredAny = false;
  let uncertainFailure = false;
  let inventoryFinishedAt;
  const isUncertainFailure = (error) => /timeout|timed out|fetch failed|network|socket|econn/i.test(String(error ?? ""));
  const logInfo = (stage, phase, details = {}) => {
    logger?.info?.(
      { attemptId, stage, phase, ...details },
      `[WhatsApp] Welcome ${stage} ${phase}`,
    );
  };

  const logFailure = (label, error) => {
    logger?.error(
      { error: String(error ?? "WhatsApp send failed").slice(0, 300) },
      `[WhatsApp] ${label} failed`,
    );
  };

  for (const [index, chunk] of inventoryChunks.entries()) {
    const startedAt = Date.now();
    logInfo("inventory", "send started", { chunkIndex: index + 1, chunkCount: inventoryChunks.length });
    try {
      const result = await sendText(sender, chunk);
      inventoryFinishedAt = Date.now();
      if (result?.ok) {
        deliveredAny = true;
      } else {
        logFailure("welcome inventory message", result?.error);
        if (isUncertainFailure(result?.error)) uncertainFailure = true;
      }
      logInfo("inventory", "send finished", {
        chunkIndex: index + 1,
        accepted: Boolean(result?.ok),
        durationMs: Date.now() - startedAt,
        messageRef: messageReference(result?.messageId),
      });
    } catch (error) {
      inventoryFinishedAt = Date.now();
      logFailure("welcome inventory message", error?.message ?? error);
      if (isUncertainFailure(error?.message ?? error)) uncertainFailure = true;
      logInfo("inventory", "send finished", {
        chunkIndex: index + 1,
        accepted: false,
        durationMs: Date.now() - startedAt,
      });
    }
  }

  const sendInteractiveSafely = async (label, payload) => {
    const startedAt = Date.now();
    logInfo(label, "send started", {
      msSinceLastInventoryResponse: inventoryFinishedAt === undefined
        ? undefined
        : Math.max(0, startedAt - inventoryFinishedAt),
    });
    try {
      const result = await sendInteractive(sender, payload);
      if (result?.ok) {
        deliveredAny = true;
        logInfo(label, "send finished", {
          accepted: true,
          durationMs: Date.now() - startedAt,
          messageRef: messageReference(result.messageId),
        });
        return { ok: true, error: "", uncertain: false };
      }
      logFailure(label, result?.error);
      logInfo(label, "send finished", {
        accepted: false,
        durationMs: Date.now() - startedAt,
      });
      const error = String(result?.error ?? "");
      const uncertain = isUncertainFailure(error);
      if (uncertain) uncertainFailure = true;
      return { ok: false, error, uncertain };
    } catch (error) {
      logFailure(label, error?.message ?? error);
      logInfo(label, "send finished", {
        accepted: false,
        durationMs: Date.now() - startedAt,
      });
      const message = String(error?.message ?? error);
      const uncertain = isUncertainFailure(message);
      if (uncertain) uncertainFailure = true;
      return { ok: false, error: message, uncertain };
    }
  };

  const menu = await sendInteractiveSafely(
    "welcome actions",
    menuPayload,
  );
  if (menu.ok) {
    return { delivered: true, retryable: false };
  }

  if (!menu.uncertain) {
    const fallback = await sendInteractiveSafely(
      "reply-button welcome fallback",
      fallbackPayload,
    );
    if (fallback.ok) return { delivered: true, retryable: false };
  }
  return {
    delivered: deliveredAny,
    retryable: !deliveredAny && !uncertainFailure,
  };
}

function formatPrice(value) {
  const amount = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(Number(value));
  return `₹${amount}`;
}

function cleanItemName(value) {
  return String(value ?? "")
    .trim()
    .replace(/\s*\(([^()]*)\s+(?:portion|each)\)/gi, " ($1)")
    .replace(/\s+\b(?:portion|each|per pack)\b/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function inventoryItem(option) {
  const quantity = Math.max(0, Number(option?.availableQuantity) || 0);
  const price = Number(option?.price);
  const name = cleanItemName(option?.name);
  if (!name || quantity <= 0 || !Number.isFinite(price) || price <= 0) return null;

  return {
    category: String(option?.category ?? "").trim() || "Other",
    line: `• ${name}: ${formatPrice(price)}`,
  };
}

export function buildWhatsAppWelcomeInventoryText(hubCatalogs) {
  const catalogs = Array.isArray(hubCatalogs) ? hubCatalogs : [];
  const sections = catalogs.map((hub) => ({
    name: String(hub?.name ?? "Delivery hub").trim() || "Delivery hub",
    items: (Array.isArray(hub?.options) ? hub.options : [])
      .map(inventoryItem)
      .filter(Boolean),
    error: Boolean(hub?.error),
  }));
  const activeSections = sections.filter((section) => section.items.length || section.error);
  if (activeSections.length === 0) {
    return `${WHATSAPP_WELCOME_HEADING}\n\nNo items are currently available.`;
  }

  const showHubNames = activeSections.length > 1;
  const sectionTexts = [];
  for (const section of activeSections) {
    const lines = [];
    if (showHubNames) lines.push(`*${section.name}*`, "");
    if (section.error) lines.push("Inventory is temporarily unavailable for this hub.");
    const groups = new Map();
    for (const item of section.items) {
      const items = groups.get(item.category) ?? [];
      items.push(item.line);
      groups.set(item.category, items);
    }
    for (const [category, categoryItems] of [...groups.entries()].sort(([a], [b]) => a.localeCompare(b, "en-IN"))) {
      if (lines.length && lines.at(-1) !== "") lines.push("");
      lines.push(`*${category}*`, ...categoryItems, "");
    }
    sectionTexts.push(lines.join("\n").trim());
  }
  return `${WHATSAPP_WELCOME_HEADING}\n\n${sectionTexts.join("\n\n")}`;
}

export function splitWhatsAppWelcomeText(text, maxLength = 3900) {
  const limit = Math.trunc(Number(maxLength));
  if (!Number.isFinite(limit) || limit < 1) {
    throw new Error("WhatsApp text chunk size must be a positive number.");
  }

  const chunks = [];
  let current = "";
  for (const line of String(text ?? "").split("\n")) {
    const candidate = current ? `${current}\n${line}` : line;
    if (candidate.length <= limit) {
      current = candidate;
      continue;
    }
    if (current) chunks.push(current);
    current = "";
    let remainder = line;
    while (remainder.length > limit) {
      chunks.push(Array.from(remainder).slice(0, limit).join(""));
      remainder = Array.from(remainder).slice(limit).join("");
    }
    current = remainder;
  }
  if (current) chunks.push(current);
  return chunks;
}
