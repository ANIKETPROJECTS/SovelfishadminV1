import { createHmac, timingSafeEqual } from "node:crypto";

export function verifyMetaWebhookSignature(rawBody, signatureHeader, appSecret) {
  if (!Buffer.isBuffer(rawBody) || !signatureHeader || !appSecret) return false;
  const match = /^sha256=([a-f0-9]{64})$/i.exec(String(signatureHeader).trim());
  if (!match) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody).digest();
  const received = Buffer.from(match[1], "hex");
  return received.length === expected.length && timingSafeEqual(received, expected);
}

export function normalizeWhatsAppNumber(value) {
  return String(value ?? "").replace(/\D/g, "");
}

export function resolveFreshStockSupportPhone(value) {
  const configured = normalizeWhatsAppNumber(value);
  if (!configured) return "919619590694";
  return configured.length === 10 ? `91${configured}` : configured;
}

export function parseMetaMessages(payload) {
  const messages = [];
  for (const entry of payload?.entry ?? []) {
    for (const change of entry?.changes ?? []) {
      const value = change?.value;
      const phoneNumberId = String(value?.metadata?.phone_number_id ?? "");
      for (const message of value?.messages ?? []) {
        const sender = normalizeWhatsAppNumber(message?.from);
        const messageId = String(message?.id ?? "");
        let text = "";
        if (message?.type === "text") text = String(message?.text?.body ?? "").trim();
        if (message?.type === "button") {
          text = String(message?.button?.payload ?? message?.button?.text ?? "").trim();
        }
        if (message?.type === "order") {
          const order = message?.order ?? {};
          const productItems = (Array.isArray(order?.product_items) ? order.product_items : [])
            .slice(0, 50)
            .map((item) => ({
              retailerId: String(item?.product_retailer_id ?? "").trim().slice(0, 100),
              quantity: String(item?.quantity ?? "").trim().slice(0, 24),
              itemPrice: String(item?.item_price ?? "").trim().slice(0, 32),
              currency: String(item?.currency ?? "").trim().slice(0, 8).toUpperCase(),
            }))
            .filter((item) => item.retailerId && item.quantity);
          if (sender && messageId && productItems.length > 0) {
            messages.push({
              sender,
              messageId,
              phoneNumberId,
              text: "",
              catalogOrder: {
                catalogId: String(order?.catalog_id ?? "").trim().slice(0, 64),
                productItems,
              },
            });
            continue;
          }
        }
        if (message?.type === "interactive") {
          const rawFlowReply = message?.interactive?.nfm_reply?.response_json;
          let flowSubmission;
          if (typeof rawFlowReply === "string") {
            try {
              const parsed = JSON.parse(rawFlowReply);
              if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
                const flowToken = String(
                  parsed.flow_token ?? parsed.extension_message_response?.params?.flow_token ?? "",
                ).trim().slice(0, 200);
                if (flowToken) flowSubmission = { flow_token: flowToken };
              }
            } catch {
              flowSubmission = undefined;
            }
          } else if (rawFlowReply && typeof rawFlowReply === "object" && !Array.isArray(rawFlowReply)) {
            const flowToken = String(
              rawFlowReply.flow_token ?? rawFlowReply.extension_message_response?.params?.flow_token ?? "",
            ).trim().slice(0, 200);
            if (flowToken) flowSubmission = { flow_token: flowToken };
          }
          if (sender && messageId && flowSubmission) {
            messages.push({
              sender,
              messageId,
              phoneNumberId,
              text: "",
              flowSubmission,
            });
            continue;
          }
          text = String(
            message?.interactive?.button_reply?.id ??
            message?.interactive?.list_reply?.id ??
            message?.interactive?.button_reply?.title ??
            message?.interactive?.list_reply?.title ??
            "",
          ).trim();
        }
        if (message?.type === "location") {
          const rawLocation = message?.location ?? {};
          const latitude = Number(rawLocation.latitude);
          const longitude = Number(rawLocation.longitude);
          const hasValidCoordinates =
            Number.isFinite(latitude) && latitude >= -90 && latitude <= 90 &&
            Number.isFinite(longitude) && longitude >= -180 && longitude <= 180;
          if (sender && messageId && hasValidCoordinates) {
            messages.push({
              sender,
              messageId,
              phoneNumberId,
              text: "",
              location: {
                latitude,
                longitude,
                ...(String(rawLocation.name ?? "").trim()
                  ? { name: String(rawLocation.name).trim().slice(0, 160) }
                  : {}),
                ...(String(rawLocation.address ?? "").trim()
                  ? { address: String(rawLocation.address).trim().slice(0, 500) }
                  : {}),
              },
            });
            continue;
          }
        }
        if (sender && messageId && text) messages.push({ sender, messageId, phoneNumberId, text });
      }
    }
  }
  return messages;
}

export function buildMetaWhatsAppInteractivePayload(to, interactive) {
  const recipient = String(to ?? "").trim();
  const type = String(interactive?.type ?? "").trim();
  const body = String(interactive?.body?.text ?? "").trim();
  if (!recipient || !body || body.length > 1024) {
    throw new Error("An interactive WhatsApp message needs a recipient and body text.");
  }

  if (type === "button") {
    const buttons = Array.isArray(interactive?.action?.buttons) ? interactive.action.buttons : [];
    const ctaButtons = buttons.filter((button) => button?.type === "cta_url");
    const replyButtons = buttons.filter((button) => button?.type === "reply");
    if (ctaButtons.length === 0 &&
      (buttons.length < 1 || buttons.length > 3 || replyButtons.length !== buttons.length)) {
      throw new Error("WhatsApp button messages must contain one to three reply buttons.");
    }
    if (ctaButtons.length > 0 &&
      (buttons.length > 10 || ctaButtons.length > 2 ||
        ctaButtons.length + replyButtons.length !== buttons.length ||
        buttons.slice(0, ctaButtons.length).some((button) => button?.type !== "cta_url"))) {
      throw new Error("WhatsApp mixed buttons need up to two URL actions before reply buttons.");
    }
    for (const button of ctaButtons) {
      const displayText = String(button?.cta_url?.display_text ?? "").trim();
      const url = String(button?.cta_url?.url ?? "").trim();
      let parsedUrl;
      try {
        parsedUrl = new URL(url);
      } catch {
        parsedUrl = null;
      }
      if (!displayText || displayText.length > 20 || parsedUrl?.protocol !== "https:" ||
        parsedUrl.username || parsedUrl.password) {
        throw new Error("WhatsApp URL buttons need a title and a safe HTTPS URL.");
      }
    }
    for (const button of replyButtons) {
      const id = String(button?.reply?.id ?? "").trim();
      const title = String(button?.reply?.title ?? "").trim();
      if (!id || id.length > 256 || !title || title.length > 20) {
        throw new Error("WhatsApp reply buttons need an ID and a title of at most 20 characters.");
      }
    }
  } else if (type === "cta_url") {
    const action = interactive?.action ?? {};
    const parameters = action?.parameters ?? {};
    const displayText = String(parameters?.display_text ?? "").trim();
    const url = String(parameters?.url ?? "").trim();
    let parsedUrl;
    try {
      parsedUrl = new URL(url);
    } catch {
      parsedUrl = null;
    }
    if (action?.name !== "cta_url" || !displayText || displayText.length > 20 ||
      parsedUrl?.protocol !== "https:" || parsedUrl.username || parsedUrl.password) {
      throw new Error("WhatsApp CTA URL messages need a label and a safe HTTPS URL.");
    }
  } else if (type === "list") {
    const sections = Array.isArray(interactive?.action?.sections) ? interactive.action.sections : [];
    const rows = sections.flatMap((section) => Array.isArray(section?.rows) ? section.rows : []);
    const listButton = String(interactive?.action?.button ?? "").trim();
    if (!listButton || listButton.length > 20 || rows.length < 1 || rows.length > 10) {
      throw new Error("WhatsApp lists need a button title and one to ten rows.");
    }
    for (const row of rows) {
      const id = String(row?.id ?? "").trim();
      const title = String(row?.title ?? "").trim();
      const description = String(row?.description ?? "").trim();
      if (!id || id.length > 200 || !title || title.length > 24 || description.length > 72) {
        throw new Error("WhatsApp list rows exceed Meta's supported ID, title, or description length.");
      }
    }
  } else if (type === "product_list") {
    const catalogId = String(interactive?.action?.catalog_id ?? "").trim();
    const header = interactive?.header ?? {};
    const sections = Array.isArray(interactive?.action?.sections) ? interactive.action.sections : [];
    const products = sections.flatMap((section) =>
      Array.isArray(section?.product_items) ? section.product_items : [],
    );
    if (!/^\d+$/.test(catalogId) || header?.type !== "text" ||
      !String(header?.text ?? "").trim() || String(header.text).length > 60 ||
      sections.length < 1 || sections.length > 10 || products.length < 1 || products.length > 30) {
      throw new Error("WhatsApp product lists need a catalog, text header, and one to thirty products.");
    }
    for (const section of sections) {
      const title = String(section?.title ?? "").trim();
      const sectionProducts = Array.isArray(section?.product_items) ? section.product_items : [];
      if (!title || title.length > 24 || sectionProducts.length < 1 || sectionProducts.length > 30) {
        throw new Error("WhatsApp product-list sections need a title and one to thirty products.");
      }
      for (const product of sectionProducts) {
        const retailerId = String(product?.product_retailer_id ?? "").trim();
        if (!retailerId || retailerId.length > 100) {
          throw new Error("WhatsApp catalog product IDs must be at most 100 characters.");
        }
      }
    }
  } else if (type === "flow") {
    const parameters = interactive?.action?.parameters ?? {};
    const flowId = String(parameters.flow_id ?? "").trim();
    const version = String(parameters.flow_message_version ?? "").trim();
    const cta = String(parameters.flow_cta ?? "").trim();
    const token = String(parameters.flow_token ?? "").trim();
    if (interactive?.action?.name !== "flow" ||
      !/^\d+$/.test(flowId) || version !== "3" || !cta || cta.length > 20 ||
      !token || token.length > 200 ||
      !["navigate", "data_exchange"].includes(String(parameters.flow_action ?? ""))) {
      throw new Error("WhatsApp Flow messages need a valid Flow ID, version, button, token, and action.");
    }
    if (parameters.flow_action === "data_exchange" && "flow_action_payload" in parameters) {
      throw new Error("WhatsApp Flow data_exchange messages must omit flow_action_payload.");
    }
  } else {
    throw new Error("Unsupported WhatsApp interactive message type.");
  }

  return {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: recipient,
    type: "interactive",
    ...(type === "button" && interactive.action.buttons.some((button) => button?.type === "cta_url")
      ? { category: "utility" }
      : {}),
    interactive,
  };
}

export function createWhatsAppMerchantOrderId(dateString, suffix) {
  const date = String(dateString ?? "").replace(/\D/g, "");
  const safeSuffix = String(suffix ?? "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 16);
  if (!/^\d{8}$/.test(date) || safeSuffix.length < 4) throw new Error("Cannot create a valid WhatsApp order ID.");
  return `FTW${date}WA${safeSuffix}`;
}

export function normalizeIncomingCommand(value) {
  return String(value ?? "").trim().toLocaleLowerCase("en-IN").replace(/\s+/g, " ");
}

export function isWhatsAppStaffHandoffCommand(value) {
  return new Set([
    "support:start",
    "support",
    "staff",
    "connect with staff",
    "connect staff",
    "talk to staff",
    "contact staff",
    "human",
    "agent",
  ]).has(normalizeIncomingCommand(value));
}

export function extractMetaWhatsAppSendError(responseData, status) {
  return String(
    responseData?.error?.message ??
    responseData?.error?.error_user_msg ??
    `Meta WhatsApp API returned HTTP ${status}`,
  ).trim().slice(0, 500);
}
