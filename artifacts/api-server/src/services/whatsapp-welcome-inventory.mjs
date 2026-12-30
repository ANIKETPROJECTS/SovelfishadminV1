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

export function buildWhatsAppWebsiteCtaInteractive(bodyText) {
  const text = validateBodyText(bodyText);
  return {
    type: "cta_url",
    body: { text },
    action: {
      name: "cta_url",
      parameters: {
        display_text: "Order from Website",
        url: WHATSAPP_ORDER_WEBSITE_URL,
      },
    },
  };
}

export function buildWhatsAppOrderReplyInteractive(bodyText = "Order from WhatsApp") {
  const text = validateBodyText(bodyText);
  return {
    type: "button",
    body: { text },
    action: {
      buttons: [{
        type: "reply",
        reply: { id: "order:start", title: "Order from WhatsApp" },
      }],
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
  const logFailure = (label, error) => {
    logger?.error(
      { error: String(error ?? "WhatsApp send failed").slice(0, 300) },
      `[WhatsApp] ${label} failed`,
    );
  };

  for (const chunk of inventoryChunks) {
    try {
      const result = await sendText(sender, chunk);
      if (!result?.ok) logFailure("welcome inventory message", result?.error);
    } catch (error) {
      logFailure("welcome inventory message", error?.message ?? error);
    }
  }

  const sendInteractiveSafely = async (label, payload) => {
    try {
      const result = await sendInteractive(sender, payload);
      if (result?.ok) return { ok: true };
      logFailure(label, result?.error);
      return { ok: false, error: String(result?.error ?? "") };
    } catch (error) {
      logFailure(label, error?.message ?? error);
      return { ok: false, error: String(error?.message ?? error) };
    }
  };

  const website = await sendInteractiveSafely(
    "website action",
    buildWhatsAppWebsiteCtaInteractive(bodyText),
  );
  if (!website.ok) {
    const uncertain = /timeout|timed out|fetch failed|network|socket|econn/i.test(website.error);
    if (!uncertain) {
      await sendInteractiveSafely(
        "reply-button welcome fallback",
        buildWhatsAppWelcomeReplyFallback(bodyText),
      );
    }
    return;
  }

  await sendInteractiveSafely(
    "WhatsApp-order action",
    buildWhatsAppOrderReplyInteractive("Or order directly on WhatsApp:"),
  );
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
