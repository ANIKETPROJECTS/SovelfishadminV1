export const WHATSAPP_WELCOME_HEADING = "Welcome to Fresh Stock Xchange.";
export const WHATSAPP_ORDER_WEBSITE_URL = "https://freshstockxchange.com/";
export const WHATSAPP_INTERACTIVE_BODY_MAX_LENGTH = 1024;

export function buildWhatsAppWelcomeMenuInteractive(bodyText) {
  const text = String(bodyText ?? "").trim();
  if (!text || text.length > WHATSAPP_INTERACTIVE_BODY_MAX_LENGTH) {
    throw new Error("The WhatsApp welcome menu needs body text within Meta's 1024-character limit.");
  }
  return {
    type: "button",
    body: { text },
    action: {
      buttons: [
        {
          type: "cta_url",
          title: "Order from Website",
          parameters: { url: WHATSAPP_ORDER_WEBSITE_URL },
        },
        {
          type: "reply",
          reply: { id: "order:start", title: "Order from WhatsApp" },
        },
      ],
    },
  };
}

function formatQuantity(value) {
  return Number(value).toLocaleString("en-IN", { maximumFractionDigits: 3 });
}

function formatPrice(value) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(Number(value));
}

function pluralUnit(unit, quantity) {
  if (!unit) return "units";
  if (["kg", "g", "ml", "l"].includes(unit)) return unit;
  if (Number(quantity) === 1 || unit.endsWith("s")) return unit;
  if (unit === "unit") return "units";
  return `${unit}s`;
}

function inventoryLine(option) {
  const quantity = Math.max(0, Number(option?.availableQuantity) || 0);
  const price = Number(option?.price);
  const name = String(option?.name ?? "").trim();
  if (!name || quantity <= 0 || !Number.isFinite(price) || price <= 0) return null;

  const unit = String(option?.unit ?? "").trim().toLocaleLowerCase("en-IN");
  let stockUnit = unit;
  let priceUnit = unit ? `per ${unit.replace(/^per /, "")}` : "each";
  if (option.kind === "combo") {
    stockUnit = "combos";
    priceUnit = "each";
  } else if (option.kind === "whole_fish") {
    stockUnit = "fish";
    priceUnit = "per fish";
  } else if (unit === "pack") {
    stockUnit = "packs";
    priceUnit = "per pack";
  } else {
    stockUnit = pluralUnit(unit, quantity);
  }

  return `• ${name} — ${formatQuantity(quantity)} ${stockUnit} available · ${formatPrice(price)} ${priceUnit}`;
}

export function buildWhatsAppWelcomeInventoryText(hubCatalogs) {
  const catalogs = Array.isArray(hubCatalogs) ? hubCatalogs : [];
  const sections = catalogs.map((hub) => ({
    name: String(hub?.name ?? "Delivery hub").trim() || "Delivery hub",
    lines: (Array.isArray(hub?.options) ? hub.options : [])
      .map(inventoryLine)
      .filter(Boolean),
    error: Boolean(hub?.error),
  }));
  const activeSections = sections.filter((section) => section.lines.length || section.error);
  if (activeSections.length === 0) {
    return `${WHATSAPP_WELCOME_HEADING}\n\nNo items are currently available.`;
  }

  const lines = [WHATSAPP_WELCOME_HEADING, ""];
  const showHubNames = activeSections.length > 1;
  for (const section of activeSections) {
    lines.push("");
    if (showHubNames) lines.push(`${section.name}:`);
    if (section.error) lines.push("Inventory is temporarily unavailable for this hub.");
    lines.push(...section.lines);
  }
  return lines.join("\n");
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
