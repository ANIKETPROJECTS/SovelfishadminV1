import { createHash } from "node:crypto";
import { Router, type Request } from "express";
import {
  enqueueMetaWebhookPayload,
  getWhatsAppOrderBotEnabled,
  handleWhatsAppOrderFlowDataExchange,
  handleWhatsAppRazorpayPaymentLinkPaid,
  setWhatsAppOrderBotEnabled,
} from "../services/whatsapp-order-bot.js";
import {
  decryptWhatsAppFlowRequest,
  encryptWhatsAppFlowResponse,
} from "../services/whatsapp-flow-crypto.mjs";
import { assertWhatsAppFlowResponseAllowed } from "../services/whatsapp-flow-routing.mjs";
import { verifyMetaWebhookSignature } from "../services/whatsapp-bot-core.mjs";
import { logger, whatsappWelcomeLogger } from "../lib/logger.js";
import { requireAuth, requireMasterAdmin } from "../middlewares/auth.js";
import { verifyRazorpayWebhookSignature } from "../services/whatsapp-razorpay-payment.mjs";
import { handleQuickOrderPaymentCapturedWebhook } from "../services/quick-order-checkout.js";

type WebhookRequest = Request & { rawBody?: Buffer };

const router = Router();

function hashWhatsAppMessageId(messageId: string) {
  return createHash("sha256").update(messageId).digest("hex").slice(0, 16);
}

function logWhatsAppDeliveryStatuses(payload: any) {
  const entries = Array.isArray(payload?.entry) ? payload.entry : [];
  for (const entry of entries) {
    const changes = Array.isArray(entry?.changes) ? entry.changes : [];
    for (const change of changes) {
      const statuses = Array.isArray(change?.value?.statuses) ? change.value.statuses : [];
      for (const status of statuses) {
        const messageId = String(status?.id ?? "").slice(0, 200);
        const deliveryStatus = String(status?.status ?? "").slice(0, 40);
        if (!messageId || !deliveryStatus) continue;

        const errorCodes = Array.isArray(status?.errors)
          ? status.errors
              .map((error: any) => String(error?.code ?? "").slice(0, 40))
              .filter(Boolean)
          : [];
        whatsappWelcomeLogger.info(
          {
            messageRef: hashWhatsAppMessageId(messageId),
            deliveryStatus,
            providerTimestamp: String(status?.timestamp ?? "").slice(0, 40),
            errorCodes,
          },
          "[WhatsApp] Provider delivery status received",
        );
      }
    }
  }
}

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
    logger.error(
      { appSecretConfigured: Boolean(appSecret), rawBodyPresent: Boolean(req.rawBody) },
      "WhatsApp webhook cannot verify its signature",
    );
    res.status(503).json({ error: "WhatsApp webhook signature verification is not configured." });
    return;
  }
  if (!verifyMetaWebhookSignature(req.rawBody, req.get("x-hub-signature-256"), appSecret)) {
    logger.warn(
      { signatureHeaderPresent: Boolean(req.get("x-hub-signature-256")) },
      "WhatsApp webhook signature was rejected",
    );
    res.sendStatus(401);
    return;
  }
  try {
    logWhatsAppDeliveryStatuses(req.body);
    const queued = await enqueueMetaWebhookPayload(req.body);
    res.status(200).json({ received: true, queued });
  } catch (error) {
    logger.error({ error: String((error as Error)?.message ?? "Unknown error") }, "WhatsApp bot webhook could not queue messages");
    res.sendStatus(500);
  }
});

router.post("/razorpay-webhook", async (req: WebhookRequest, res) => {
  const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!webhookSecret || !req.rawBody) {
    logger.error(
      { webhookSecretConfigured: Boolean(webhookSecret), rawBodyPresent: Boolean(req.rawBody) },
      "Razorpay WhatsApp webhook cannot verify its signature",
    );
    res.status(503).json({ error: "Razorpay webhook signature verification is not configured." });
    return;
  }
  if (!verifyRazorpayWebhookSignature(req.rawBody, req.get("x-razorpay-signature"), webhookSecret)) {
    logger.warn(
      { signatureHeaderPresent: Boolean(req.get("x-razorpay-signature")) },
      "Razorpay WhatsApp webhook signature was rejected",
    );
    res.sendStatus(401);
    return;
  }
  try {
    if (String(req.body?.event ?? "") === "payment.captured") {
      const result = await handleQuickOrderPaymentCapturedWebhook(req.body);
      res.status(200).json({ received: true, status: result.state });
      return;
    }
    const result = await handleWhatsAppRazorpayPaymentLinkPaid(req.body);
    res.status(200).json({ received: true, status: result.state });
  } catch (error) {
    logger.error(
      { error: String((error as Error)?.message ?? "Payment webhook processing failed") },
      "Razorpay WhatsApp payment webhook processing failed",
    );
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

export default router;
