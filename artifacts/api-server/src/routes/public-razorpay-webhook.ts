import { Router, type Request } from "express";
import { logger } from "../lib/logger.js";
import { handleQuickOrderPaymentCapturedWebhook } from "../services/quick-order-checkout.js";
import { verifyRazorpayWebhookSignature } from "../services/razorpay-webhook-signature.mjs";

type WebhookRequest = Request & { rawBody?: Buffer };

const router = Router();

router.post("/webhook", async (req: WebhookRequest, res) => {
  const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!webhookSecret || !req.rawBody) {
    logger.error(
      { webhookSecretConfigured: Boolean(webhookSecret), rawBodyPresent: Boolean(req.rawBody) },
      "Razorpay webhook signature verification is not configured",
    );
    res.status(503).json({ error: "Razorpay webhook signature verification is not configured." });
    return;
  }

  if (!verifyRazorpayWebhookSignature(req.rawBody, req.get("x-razorpay-signature"), webhookSecret)) {
    logger.warn(
      { signatureHeaderPresent: Boolean(req.get("x-razorpay-signature")) },
      "Razorpay webhook signature was rejected",
    );
    res.sendStatus(401);
    return;
  }

  if (String(req.body?.event ?? "") !== "payment.captured") {
    res.status(200).json({ received: true, status: "ignored" });
    return;
  }

  try {
    const result = await handleQuickOrderPaymentCapturedWebhook(req.body);
    res.status(200).json({ received: true, status: result.state });
  } catch (error) {
    logger.error(
      { error: String((error as Error)?.message ?? "Payment webhook processing failed") },
      "Razorpay Quick Order webhook processing failed",
    );
    res.sendStatus(500);
  }
});

export default router;
