import { Router, type Request } from "express";
import {
  enqueueMetaWebhookPayload,
  enqueuePhonePeWebhookPayload,
  getWhatsAppOrderBotEnabled,
  handleWhatsAppOrderFlowDataExchange,
  refreshPhonePeOrder,
  setWhatsAppOrderBotEnabled,
} from "../services/whatsapp-order-bot.js";
import {
  decryptWhatsAppFlowRequest,
  encryptWhatsAppFlowResponse,
} from "../services/whatsapp-flow-crypto.mjs";
import { assertWhatsAppFlowResponseAllowed } from "../services/whatsapp-flow-routing.mjs";
import {
  verifyMetaWebhookSignature,
  verifyPhonePeShaAuthorization,
} from "../services/whatsapp-bot-core.mjs";
import { logger } from "../lib/logger.js";
import { requireAuth, requireMasterAdmin } from "../middlewares/auth.js";

type WebhookRequest = Request & { rawBody?: Buffer };

const router = Router();

router.get("/bot-status", requireAuth as any, requireMasterAdmin as any, async (_req, res) => {
  try {
    res.setHeader("Cache-Control", "no-store");
    res.json({ enabled: await getWhatsAppOrderBotEnabled() });
  } catch (error) {
    logger.error({ error: String((error as Error)?.message ?? "Unknown error") }, "Could not read WhatsApp bot status");
    res.status(503).json({ error: "Could not read WhatsApp bot status" });
  }
});

router.put("/bot-status", requireAuth as any, requireMasterAdmin as any, async (req, res) => {
  if (typeof req.body?.enabled !== "boolean") {
    res.status(400).json({ error: "enabled must be a boolean" });
    return;
  }
  try {
    const enabled = await setWhatsAppOrderBotEnabled(req.body.enabled);
    res.setHeader("Cache-Control", "no-store");
    res.json({ enabled });
  } catch (error) {
    logger.error({ error: String((error as Error)?.message ?? "Unknown error") }, "Could not update WhatsApp bot status");
    res.status(503).json({ error: "Could not update WhatsApp bot status" });
  }
});

router.get("/webhook", (req, res) => {
  const verifyToken = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN;
  if (!verifyToken) {
    res.status(503).send("WhatsApp webhook verification is not configured.");
    return;
  }
  const mode = String(req.query["hub.mode"] ?? "");
  const token = String(req.query["hub.verify_token"] ?? "");
  const challenge = String(req.query["hub.challenge"] ?? "");
  if (mode !== "subscribe" || token !== verifyToken || !challenge) {
    res.sendStatus(403);
    return;
  }
  res.status(200).type("text/plain").send(challenge);
});

router.post("/webhook", async (req: WebhookRequest, res) => {
  const appSecret = process.env.WHATSAPP_APP_SECRET;
  if (!appSecret || !req.rawBody) {
    res.status(503).json({ error: "WhatsApp webhook signature verification is not configured." });
    return;
  }
  if (!verifyMetaWebhookSignature(req.rawBody, req.get("x-hub-signature-256"), appSecret)) {
    res.sendStatus(401);
    return;
  }
  try {
    const queued = await enqueueMetaWebhookPayload(req.body);
    res.status(200).json({ received: true, queued });
  } catch (error) {
    logger.error({ error: String((error as Error)?.message ?? "Unknown error") }, "WhatsApp bot webhook could not queue messages");
    res.sendStatus(500);
  }
});

router.post("/flow-endpoint", async (req: WebhookRequest, res) => {
  const appSecret = process.env.WHATSAPP_APP_SECRET;
  const privateKey = process.env.META_WHATSAPP_FLOW_PRIVATE_KEY;
  if (!appSecret || !privateKey || !req.rawBody) {
    res.status(503).type("text/plain").send("WhatsApp Flow endpoint is not configured.");
    return;
  }
  if (!verifyMetaWebhookSignature(req.rawBody, req.get("x-hub-signature-256"), appSecret)) {
    res.sendStatus(401);
    return;
  }
  try {
    const { data, aesKey, iv } = decryptWhatsAppFlowRequest(req.body, privateKey);
    const flowResponse = await handleWhatsAppOrderFlowDataExchange(data);
    const response = data.action === "ping"
      ? flowResponse
      : assertWhatsAppFlowResponseAllowed(data, flowResponse);
    res.status(200).type("text/plain").send(encryptWhatsAppFlowResponse(response, aesKey, iv));
  } catch (error) {
    logger.warn({
      error: String((error as Error)?.message ?? "Flow endpoint request failed").slice(0, 160),
    }, "WhatsApp Flow data exchange failed");
    res.status(500).type("text/plain").send("Unable to process this WhatsApp order form.");
  }
});

router.post("/phonepe-webhook", async (req: WebhookRequest, res) => {
  const username = process.env.PHONEPE_WEBHOOK_USERNAME;
  const password = process.env.PHONEPE_WEBHOOK_PASSWORD;
  if (!username || !password || !req.rawBody) {
    res.status(503).json({ error: "PhonePe webhook authentication is not configured." });
    return;
  }
  if (!verifyPhonePeShaAuthorization(req.get("authorization"), username, password)) {
    res.sendStatus(401);
    return;
  }
  try {
    await enqueuePhonePeWebhookPayload(req.body, req.rawBody);
    res.status(200).json({ received: true });
  } catch (error) {
    logger.error({ error: String((error as Error)?.message ?? "Unknown error") }, "PhonePe webhook could not queue payment status");
    res.sendStatus(500);
  }
});

router.get("/payment-return", async (req, res) => {
  const merchantOrderId = String(req.query.merchantOrderId ?? "").trim();
  if (!/^[A-Za-z0-9_-]{2,63}$/.test(merchantOrderId)) {
    res.status(400).send("Invalid payment reference.");
    return;
  }
  try {
    const state = await refreshPhonePeOrder(merchantOrderId);
    const message = state === "COMPLETED"
      ? "Payment confirmed. You can return to WhatsApp."
      : state === "FAILED"
        ? "PhonePe reports that this payment failed. You can return to WhatsApp."
        : "Payment is still processing. You can return to WhatsApp and send PAID to check again.";
    res.status(200).type("text/plain").send(message);
  } catch (error) {
    logger.warn({ error: String((error as Error)?.message ?? "Unknown error") }, "PhonePe return status check failed");
    res.status(503).type("text/plain").send("We could not check the payment right now. Return to WhatsApp and send PAID to check again.");
  }
});

export default router;
