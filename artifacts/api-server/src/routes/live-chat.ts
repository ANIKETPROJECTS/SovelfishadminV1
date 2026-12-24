import { Router } from "express";
import { randomUUID } from "node:crypto";
import { requireAuth } from "../middlewares/auth.js";
import {
  buildAtWassupUrl,
  mapAtWassupConversation,
  mapAtWassupMessage,
} from "../services/atwassup-live-chat.mjs";

const router = Router();
router.use(requireAuth as any);

const WABA_BASE = "https://verifiedwhatsapp.admarksolution.com";
const apiKey = () => process.env.WABA_API_KEY || "";
const phoneId = () => process.env.WABA_PHONE_ID || "";

class AtWassupRequestError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function getAtWassupPhoneNumberId() {
  const value = process.env.META_WHATSAPP_PHONE_NUMBER_ID;
  if (!value) throw new AtWassupRequestError(503, "WhatsApp phone number ID is not configured");
  return value;
}

async function requestAtWassup(
  resource: string,
  query: Record<string, string | number> = {},
  options: { method?: string; body?: unknown } = {},
) {
  const baseUrl = process.env.AIRAVATA_API_BASE_URL;
  const tenantKey = process.env.AIRAVATA_API_KEY;
  const phoneNumberId = getAtWassupPhoneNumberId();
  if (!baseUrl || !tenantKey) {
    throw new AtWassupRequestError(503, "AtWassup Live Chat is not configured");
  }

  let url: URL;
  try {
    url = buildAtWassupUrl(baseUrl, phoneNumberId, resource, query);
  } catch {
    throw new AtWassupRequestError(503, "AtWassup Live Chat has an invalid service URL");
  }

  const response = await fetch(url, {
    method: options.method ?? "GET",
    headers: {
      Authorization: `Bearer ${tenantKey}`,
      Accept: "application/json",
      ...(options.body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    signal: AbortSignal.timeout(15_000),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const message = response.status === 401
      ? "AtWassup rejected the server API key or phone number ID"
      : response.status === 400
        ? "AtWassup rejected the Live Chat request"
        : "AtWassup Live Chat is temporarily unavailable";
    throw new AtWassupRequestError(502, message);
  }
  if (!data || typeof data !== "object") {
    throw new AtWassupRequestError(502, "AtWassup returned an invalid response");
  }
  return data as Record<string, any>;
}

function sendAtWassupError(res: any, error: unknown) {
  if (error instanceof AtWassupRequestError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  res.status(502).json({ error: "Unable to connect to AtWassup Live Chat" });
}

// ── GET /api/live-chat/contacts ───────────────────────────────────────────────
router.get("/contacts", async (req, res) => {
  try {
    const statuses = ["SENT", "OPEN", "CLOSED"];
    const responses = await Promise.all(statuses.map((status) =>
      requestAtWassup("conversations", { status, limit: 50 }),
    ));
    const conversations = responses.flatMap((response) =>
      Array.isArray(response.conversations) ? response.conversations : [],
    );
    const unique = new Map<string, ReturnType<typeof mapAtWassupConversation>>();
    for (const conversation of conversations) {
      const contact = mapAtWassupConversation(conversation);
      if (contact.id && contact.number) unique.set(contact.id, contact);
    }
    res.setHeader("Cache-Control", "no-store");
    res.json([...unique.values()].sort((a, b) =>
      (b.lastmessage?.timestamp ?? "").localeCompare(a.lastmessage?.timestamp ?? ""),
    ));
  } catch (error) {
    sendAtWassupError(res, error);
  }
});

// ── GET /api/live-chat/messages/:contactId ────────────────────────────────────
router.get("/messages/:contactId", async (req, res) => {
  try {
    const contactId = String(req.params.contactId ?? "");
    if (!contactId || contactId.length > 256 || contactId.includes("/")) {
      res.status(400).json({ error: "Invalid conversation ID" });
      return;
    }
    const response = await requestAtWassup(
      `conversations/${encodeURIComponent(contactId)}/messages`,
      { limit: 50 },
    );
    res.setHeader("Cache-Control", "no-store");
    res.json({
      messages: Array.isArray(response.messages)
        ? response.messages.map(mapAtWassupMessage)
        : [],
    });
  } catch (error) {
    sendAtWassupError(res, error);
  }
});

// ── GET /api/live-chat/media/:mediaId ─────────────────────────────────────────
// Retrieve inbound WhatsApp media through Meta without exposing the access token.
router.get("/media/:mediaId", async (req, res) => {
  try {
    const { mediaId } = req.params;
    if (!/^[a-zA-Z0-9._:-]{1,256}$/.test(mediaId)) {
      res.status(400).json({ error: "Invalid media ID" });
      return;
    }
    const accessToken = process.env.META_WHATSAPP_ACCESS_TOKEN;
    if (!accessToken) {
      res.status(503).json({ error: "Media service is not configured" });
      return;
    }

    const version = process.env.META_WHATSAPP_GRAPH_API_VERSION || "v27.0";
    if (!/^v\d+\.\d+$/.test(version)) {
      res.status(503).json({ error: "Media service is not configured" });
      return;
    }
    const metadataUrl = new URL(`https://graph.facebook.com/${version}/${encodeURIComponent(mediaId)}`);
    metadataUrl.searchParams.set("fields", "url,mime_type");
    const metadataResponse = await fetch(metadataUrl, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (!metadataResponse.ok) {
      res.status(metadataResponse.status === 404 ? 404 : 502).json({ error: "Unable to retrieve media" });
      return;
    }
    const metadata = await metadataResponse.json() as { url?: unknown; mime_type?: unknown };
    if (typeof metadata.url !== "string") {
      res.status(502).json({ error: "Media metadata is unavailable" });
      return;
    }
    const downloadUrl = new URL(metadata.url);
    if (downloadUrl.protocol !== "https:" ||
      !(/(^|\.)fbcdn\.net$/i.test(downloadUrl.hostname) || /(^|\.)fbsbx\.com$/i.test(downloadUrl.hostname))) {
      res.status(502).json({ error: "Media URL is not trusted" });
      return;
    }
    const mediaResponse = await fetch(downloadUrl, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(30_000),
    });
    if (!mediaResponse.ok) {
      res.status(mediaResponse.status === 404 ? 404 : 502).json({ error: "Unable to retrieve media" });
      return;
    }
    const content = Buffer.from(await mediaResponse.arrayBuffer());
    if (!content.length) {
      res.status(502).json({ error: "Media content is empty" });
      return;
    }

    const mimeType = typeof metadata.mime_type === "string" && /^[a-zA-Z0-9.+-]+\/[a-zA-Z0-9.+-]+$/.test(metadata.mime_type)
      ? metadata.mime_type
      : "application/octet-stream";
    res.setHeader("Content-Type", mimeType);
    res.setHeader("Content-Length", content.length);
    res.setHeader("Cache-Control", "private, max-age=300");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.send(content);
  } catch {
    res.status(502).json({ error: "Unable to retrieve media" });
  }
});

// ── POST /api/live-chat/send ──────────────────────────────────────────────────
// Body: { number: string; message: string }
router.post("/send", async (req, res) => {
  try {
    const { number, message } = req.body ?? {};
    const recipient = String(number ?? "").replace(/[^\d+]/g, "");
    const text = String(message ?? "").trim();
    if (!/^\+?[1-9]\d{7,14}$/.test(recipient) || !text || text.length > 4096) {
      res.status(400).json({ error: "A valid phone number and message are required" });
      return;
    }
    await requestAtWassup("messages/text", {}, {
      method: "POST",
      body: {
        phoneNumberId: getAtWassupPhoneNumberId(),
        to: recipient,
        text,
        clientMessageId: randomUUID(),
      },
    });
    res.json({ success: true });
  } catch (error) {
    sendAtWassupError(res, error);
  }
});

// ── GET /api/live-chat/templates ─────────────────────────────────────────────
let templatesCache: { data: any[]; at: number } | null = null;

async function getAtWassupTemplates() {
  const now = Date.now();
  if (templatesCache && now - templatesCache.at < 10 * 60 * 1000) {
    return templatesCache.data;
  }
  const response = await requestAtWassup("templates");
  const templates = Array.isArray(response.templates) ? response.templates : [];
  const enriched = templates.map((template: any) => {
    const components: any[] = Array.isArray(template.components) ? template.components : [];
    const body = components.find((component) => String(component.type).toUpperCase() === "BODY");
    const footer = components.find((component) => String(component.type).toUpperCase() === "FOOTER");
    return {
      name: String(template.name ?? ""),
      language: String(template.language ?? "en_US"),
      category: String(template.category ?? "").toUpperCase(),
      body: typeof template.body === "string" ? template.body : body?.text ?? null,
      footer: footer?.text ?? null,
    };
  });
  templatesCache = { data: enriched, at: now };
  return enriched;
}

router.get("/templates", async (_req, res) => {
  try {
    const templates = await getAtWassupTemplates();
    res.setHeader("Cache-Control", "private, max-age=600");
    res.json(templates);
  } catch (error) {
    sendAtWassupError(res, error);
  }
});

router.post("/send-template", async (req, res) => {
  try {
    const { number, templateName, languageCode, parameters } = req.body ?? {};
    const recipient = String(number ?? "").replace(/[^\d+]/g, "");
    const name = String(templateName ?? "");
    const language = String(languageCode ?? "");
    const values = Array.isArray(parameters) ? parameters.map((value: unknown) => String(value ?? "")) : [];
    if (!/^\+?[1-9]\d{7,14}$/.test(recipient) || !name || !language ||
      values.length > 10 || values.some((value: string) => !value.trim() || value.length > 1024)) {
      res.status(400).json({ error: "Valid recipient, approved template, and parameter values are required" });
      return;
    }

    const templates = await getAtWassupTemplates();
    const template = templates.find((item: any) =>
      item.name === name && item.language === language && item.category === "UTILITY",
    );
    if (!template) {
      res.status(400).json({ error: "Choose an approved utility template for this WhatsApp account" });
      return;
    }
    const variableNumbers = [...new Set(
      [...String(template.body ?? "").matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((match) => Number(match[1])),
    )].sort((a, b) => a - b);
    if (values.length !== variableNumbers.length) {
      res.status(400).json({ error: "Template parameter count does not match the approved template" });
      return;
    }

    await requestAtWassup("messages/template", {}, {
      method: "POST",
      body: {
        phoneNumberId: getAtWassupPhoneNumberId(),
        to: recipient,
        templateName: name,
        languageCode: language,
        clientMessageId: randomUUID(),
        ...(values.length ? {
          components: [{
            type: "body",
            parameters: values.map((text: string) => ({ type: "text", text })),
          }],
        } : {}),
      },
    });
    res.json({ success: true });
  } catch (error) {
    sendAtWassupError(res, error);
  }
});

// ── GET /api/live-chat/wa-contacts ───────────────────────────────────────────
router.get("/wa-contacts", async (req, res) => {
  try {
    const url = new URL(`${WABA_BASE}/get-contacts`);
    url.searchParams.set("api-key", apiKey());
    url.searchParams.set("phoneNumberId", phoneId());
    const resp = await fetch(url.toString());
    if (!resp.ok) { res.status(resp.status).json({ error: `Admark ${resp.status}` }); return; }
    res.json(await resp.json());
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

// ── POST /api/live-chat/wa-contacts/edit ─────────────────────────────────────
router.post("/wa-contacts/edit", async (req, res) => {
  try {
    const { number, name } = req.body ?? {};
    if (!number) { res.status(400).json({ error: "number required" }); return; }
    const resp = await fetch(`${WABA_BASE}/edit-contact`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "api-key": apiKey() },
      body: JSON.stringify({ phoneNumberId: phoneId(), number, name }),
    });
    res.status(resp.ok ? 200 : resp.status).json(await resp.json().catch(() => ({ ok: resp.ok })));
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

// ── POST /api/live-chat/wa-contacts/delete ───────────────────────────────────
router.post("/wa-contacts/delete", async (req, res) => {
  try {
    const { number } = req.body ?? {};
    if (!number) { res.status(400).json({ error: "number required" }); return; }
    const resp = await fetch(`${WABA_BASE}/delete-contact`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "api-key": apiKey() },
      body: JSON.stringify({ phoneNumberId: phoneId(), number }),
    });
    res.status(resp.ok ? 200 : resp.status).json(await resp.json().catch(() => ({ ok: resp.ok })));
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

// ── GET /api/live-chat/wa-groups ─────────────────────────────────────────────
router.get("/wa-groups", async (_req, res) => {
  try {
    const url = new URL(`${WABA_BASE}/get-groups`);
    url.searchParams.set("api-key", apiKey());
    url.searchParams.set("phoneNumberId", phoneId());
    const resp = await fetch(url.toString());
    if (!resp.ok) { res.status(resp.status).json({ error: `Admark ${resp.status}` }); return; }
    res.json(await resp.json());
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

// ── POST /api/live-chat/wa-groups/create ─────────────────────────────────────
router.post("/wa-groups/create", async (req, res) => {
  try {
    const { name } = req.body ?? {};
    if (!name) { res.status(400).json({ error: "name required" }); return; }
    const resp = await fetch(`${WABA_BASE}/create-group`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "api-key": apiKey() },
      body: JSON.stringify({ phoneNumberId: phoneId(), name }),
    });
    res.status(resp.ok ? 200 : resp.status).json(await resp.json());
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

// ── POST /api/live-chat/wa-groups/delete ─────────────────────────────────────
router.post("/wa-groups/delete", async (req, res) => {
  try {
    const { name } = req.body ?? {};
    if (!name) { res.status(400).json({ error: "name required" }); return; }
    const resp = await fetch(`${WABA_BASE}/delete-group`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "api-key": apiKey() },
      body: JSON.stringify({ phoneNumberId: phoneId(), name }),
    });
    res.status(resp.ok ? 200 : resp.status).json(await resp.json());
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

// ── GET /api/live-chat/wa-tags ───────────────────────────────────────────────
router.get("/wa-tags", async (_req, res) => {
  try {
    const url = new URL(`${WABA_BASE}/get-tags`);
    url.searchParams.set("api-key", apiKey());
    url.searchParams.set("phoneNumberId", phoneId());
    const resp = await fetch(url.toString());
    if (!resp.ok) { res.status(resp.status).json({ error: `Admark ${resp.status}` }); return; }
    res.json(await resp.json());
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

// ── POST /api/live-chat/wa-tags/create ───────────────────────────────────────
router.post("/wa-tags/create", async (req, res) => {
  try {
    const { name, color } = req.body ?? {};
    if (!name) { res.status(400).json({ error: "name required" }); return; }
    const resp = await fetch(`${WABA_BASE}/create-tag`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "api-key": apiKey() },
      body: JSON.stringify({ phoneNumberId: phoneId(), name, color: color ?? "#4caf50" }),
    });
    res.status(resp.ok ? 200 : resp.status).json(await resp.json());
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

// ── POST /api/live-chat/wa-tags/delete ───────────────────────────────────────
router.post("/wa-tags/delete", async (req, res) => {
  try {
    const { name } = req.body ?? {};
    if (!name) { res.status(400).json({ error: "name required" }); return; }
    const resp = await fetch(`${WABA_BASE}/delete-tag`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "api-key": apiKey() },
      body: JSON.stringify({ phoneNumberId: phoneId(), name }),
    });
    res.status(resp.ok ? 200 : resp.status).json(await resp.json());
  } catch (err: any) { res.status(500).json({ error: err.message }); }
});

export default router;
