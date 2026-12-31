import { Router, type Request, type Response, type NextFunction } from "express";
import {
  createQuickOrderCheckout,
  getQuickOrderCatalog,
  QuickOrderError,
  verifyQuickOrderPayment,
} from "../services/quick-order-checkout.js";
import { logger } from "../lib/logger.js";

const router = Router();
const RATE_WINDOW_MS = 15 * 60_000;
const CHECKOUTS_PER_WINDOW = 8;
const VERIFICATIONS_PER_WINDOW = 30;
const requestBuckets = new Map<string, { startedAt: number; count: number }>();

function rateLimit(maxRequests: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    const key = `${req.ip || "unknown"}:${req.path}`;
    let bucket = requestBuckets.get(key);
    if (!bucket || now - bucket.startedAt >= RATE_WINDOW_MS) {
      bucket = { startedAt: now, count: 0 };
      requestBuckets.set(key, bucket);
    }
    bucket.count += 1;

    if (requestBuckets.size > 10_000) {
      for (const [bucketKey, value] of requestBuckets) {
        if (now - value.startedAt >= RATE_WINDOW_MS) requestBuckets.delete(bucketKey);
      }
    }

    if (bucket.count > maxRequests) {
      res.status(429).json({
        error: "RateLimitExceeded",
        message: "Too many checkout attempts. Please wait a few minutes and try again.",
      });
      return;
    }
    next();
  };
}

function sendQuickOrderError(res: Response, error: unknown) {
  if (error instanceof QuickOrderError) {
    res.status(error.status).json({ error: error.code, message: error.message });
    return;
  }
  logger.error(
    { error: String((error as Error)?.message ?? "Unknown error") },
    "Quick Order API request failed",
  );
  res.status(500).json({ error: "InternalError", message: "Quick Order is temporarily unavailable." });
}

router.get("/:subHubId/catalog", async (req, res) => {
  try {
    res.setHeader("Cache-Control", "no-store");
    res.json(await getQuickOrderCatalog(req.params.subHubId));
  } catch (error) {
    sendQuickOrderError(res, error);
  }
});

router.post("/:subHubId/checkouts", rateLimit(CHECKOUTS_PER_WINDOW), async (req, res) => {
  try {
    res.setHeader("Cache-Control", "no-store");
    res.status(201).json(await createQuickOrderCheckout(req.params.subHubId, req.body));
  } catch (error) {
    sendQuickOrderError(res, error);
  }
});

router.post("/verify-payment", rateLimit(VERIFICATIONS_PER_WINDOW), async (req, res) => {
  try {
    res.setHeader("Cache-Control", "no-store");
    res.json(await verifyQuickOrderPayment(req.body));
  } catch (error) {
    sendQuickOrderError(res, error);
  }
});

export default router;
