const INTEGRATION_PATH = "/api/integrations/v1/whatsapp";

export function buildAtWassupUrl(baseUrl, phoneNumberId, resource, query = {}) {
  if (!baseUrl || !phoneNumberId) {
    throw new Error("AtWassup Live Chat is not configured");
  }

  const base = new URL(baseUrl);
  if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash) {
    throw new Error("AtWassup must use a valid HTTPS service URL");
  }

  const path = String(resource || "").replace(/^\/+/, "");
  if (!path || path.split("/").some((segment) => !segment || segment === "." || segment === "..")) {
    throw new Error("Invalid AtWassup API resource");
  }

  const url = new URL(`${INTEGRATION_PATH}/${path}`, base.origin);
  url.searchParams.set("phoneNumberId", String(phoneNumberId));
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && String(value) !== "") {
      url.searchParams.set(key, String(value));
    }
  }
  return url;
}

export function mapAtWassupConversation(value) {
  const conversation = value && typeof value === "object" ? value : {};
  const rawStatus = String(conversation.status ?? "").toUpperCase();
  const chatstate = rawStatus === "OPEN" || rawStatus === "SENT" ? rawStatus : "CLOSED";
  const lastMessage = typeof conversation.lastMessage === "string" ? conversation.lastMessage : "";
  const lastmessage = conversation.lastMessageAt || lastMessage
    ? {
        timestamp: String(conversation.lastMessageAt ?? ""),
        type: "text",
        text: lastMessage ? { body: lastMessage } : undefined,
        from: String(conversation.lastMessageDirection ?? "").toUpperCase() === "INBOUND"
          ? "customer"
          : undefined,
      }
    : undefined;

  return {
    id: String(conversation.contactId ?? conversation.id ?? ""),
    number: String(conversation.contactPhone ?? ""),
    name: String(conversation.contactName ?? ""),
    chatstate,
    windowOpen: conversation.windowOpen === true,
    unread: Number.isFinite(Number(conversation.unread)) ? Number(conversation.unread) : 0,
    lastmessage,
  };
}

export function mapAtWassupMessage(value) {
  const message = value && typeof value === "object" ? value : {};
  const mediaType = String(message.mediaType ?? "").toLowerCase();
  const fallbackType = String(message.type ?? "").toLowerCase();
  const type = mediaType || (fallbackType === "media" ? "" : fallbackType);
  const body = typeof message.body === "string" ? message.body : "";
  const id = String(message.id ?? "");
  const mapped = {
    id,
    timestamp: String(message.createdAt ?? message.sentAt ?? message.deliveredAt ?? ""),
    type: type || undefined,
    status: String(message.status ?? "").toLowerCase() || undefined,
    from: String(message.direction ?? "").toUpperCase() === "INBOUND" ? "customer" : undefined,
    text: body ? { body } : undefined,
  };

  if (["image", "video", "audio", "document", "sticker"].includes(type)) {
    const rawUrl = message.mediaUrl;
    const url = typeof rawUrl === "string"
      ? rawUrl
      : rawUrl && typeof rawUrl === "object" && typeof rawUrl.url === "string"
        ? rawUrl.url
        : undefined;
    const media = {
      id: String(message.mediaId ?? "") || undefined,
      url,
      filename: String(message.mediaFilename ?? "") || undefined,
      caption: body || undefined,
    };
    mapped[type] = media;
  }

  return mapped;
}
