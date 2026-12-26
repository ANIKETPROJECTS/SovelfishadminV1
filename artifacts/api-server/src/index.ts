import app from "./app.js";
import { logger } from "./lib/logger.js";
import { connectDB } from "./db/index.js";
import {
  initializeInventoryDeductionBaseline,
  runInventoryBackgroundDeduction,
} from "./routes/inventory.js";
import { getSubHubDbConnection } from "./db/sub-hub-connections.js";
import { runFtwPaymentLifecycleSweep } from "./services/ftw-order-lifecycle.js";
import { runFtwPaymentWhatsAppSweep } from "./services/ftw-payment-whatsapp.js";
import { runWhatsAppBotEventSweep, runWhatsAppCatalogSyncSweep } from "./services/whatsapp-order-bot.js";

/**
 * Background job: auto-set paymentMode="upi" and upiVariant="RZPAY" on
 * eligible storefront orders. Pending or failed FTW checkout records are
 * excluded so their provisional payment details remain untouched.
 */
async function autoFixStorefrontPaymentMode() {
  try {
    const conn = await getSubHubDbConnection("orders");
    const col = conn.db.collection("orders");

    // Fetch all active (non-terminal) orders and filter in JS to avoid relying
    // on MongoDB regex lookahead support. FTN orders may arrive pre-paid, but
    // FTW provisional orders must retain their own pending/failed payment state.
    const candidates: any[] = await col
      .find({
        status: { $nin: ["delivered", "cancelled", "rejected"] },
        isDeleted: { $ne: true },
      })
      .project({ _id: 1, orderId: 1, paymentMode: 1, upiVariant: 1, paymentStatus: 1, source: 1 })
      .toArray();

    // Keep only storefront orders: orderId starts with FT but NOT FTS
    const toFix = candidates.filter((o: any) => {
      const oid = String(o.orderId ?? "").replace(/^#+/, "").toUpperCase();
      if (!oid.startsWith("FT") || oid.startsWith("FTS")) return false;
      if (String(o.source ?? "").trim().toLowerCase() === "whatsapp") return false;
      if (oid.startsWith("FTW") && ["pending", "failed"].includes(String(o.paymentStatus ?? "").trim().toLowerCase())) return false;
      const alreadyUpi = String(o.paymentMode ?? "").toLowerCase() === "upi";
      const alreadyRzpay = String(o.upiVariant ?? "") === "RZPAY";
      return !alreadyUpi || !alreadyRzpay;
    });

    if (toFix.length === 0) return;

    const ids = toFix.map((o: any) => o._id);
    const result = await col.updateMany(
      { _id: { $in: ids } },
      { $set: { paymentMode: "upi", upiVariant: "RZPAY" } }
    );

    logger.info(
      { matched: result.matchedCount, modified: result.modifiedCount },
      "autoFixStorefrontPaymentMode: applied UPI+RZPAY"
    );
  } catch (err) {
    logger.error({ err }, "autoFixStorefrontPaymentMode failed (non-fatal)");
  }
}

/**
 * Idempotent migration that runs on every startup and fixes two classes of
 * payment inconsistency in the orders collection:
 *
 * 1. Takeaway orders that are still "unpaid" — these are always collected at
 *    pickup, so mark them paid: paidAmount = total, dueAmount = 0.
 *
 * 2. Any order already marked "paid" but still carrying a dueAmount > 0 —
 *    just zero out the due.
 */
async function fixPaidOrdersDueAmount() {
  try {
    const conn = await getSubHubDbConnection("orders");
    const col = conn.db.collection("orders");

    // Fix 1: takeaway orders that are not yet marked as paid.
    const takeawayFix = await col.updateMany(
      {
        deliveryType: "takeaway",
        paymentStatus: { $ne: "paid" },
        $nor: [{
          orderId: { $regex: "^#*FTW", $options: "i" },
          paymentStatus: { $regex: "^(pending|failed)$", $options: "i" },
        }],
      },
      [
        {
          $set: {
            paymentStatus: "paid",
            paidAmount: { $ifNull: ["$total", 0] },
            dueAmount: 0,
          },
        },
      ]
    );
    if (takeawayFix.modifiedCount > 0) {
      logger.info(
        { count: takeawayFix.modifiedCount },
        "Migration: marked unpaid takeaway orders as fully paid"
      );
    }

    // Fix 2: any order already "paid" but with a stale dueAmount > 0.
    const dueFix = await col.updateMany(
      { paymentStatus: { $in: ["paid", "completed"] }, dueAmount: { $gt: 0 } },
      { $set: { dueAmount: 0 } }
    );
    if (dueFix.modifiedCount > 0) {
      logger.info(
        { count: dueFix.modifiedCount },
        "Migration: reset dueAmount=0 for paid orders"
      );
    }
  } catch (err) {
    logger.error({ err }, "Migration: fixPaidOrdersDueAmount failed (non-fatal)");
  }
}

async function fixSettledFtwUnpaidOrders() {
  try {
    const conn = await getSubHubDbConnection("orders");
    const result = await conn.db.collection("orders").updateMany(
      {
        orderId: { $regex: "^#*FTW", $options: "i" },
        paymentStatus: { $regex: "^unpaid$", $options: "i" },
        createdAt: {
          $gte: new Date("2026-10-09T18:30:00.000Z"),
          $lt: new Date("2026-10-11T18:30:00.000Z"),
        },
        total: { $gt: 0 },
        paidAmount: { $exists: true, $ne: null },
        dueAmount: 0,
        $expr: { $gte: ["$paidAmount", "$total"] },
      },
      { $set: { paymentStatus: "paid", dueAmount: 0 } },
    );
    if (result.modifiedCount > 0) {
      logger.info({ count: result.modifiedCount }, "Migration: repaired fully paid FTW orders for Oct 10-11, 2026");
    }
  } catch (err) {
    logger.error({ err }, "Migration: settled FTW payment repair failed (non-fatal)");
  }
}

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error("PORT environment variable is required but was not provided.");
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

connectDB()
  .then(async () => {
    await initializeInventoryDeductionBaseline();
    app.listen(port, (err) => {
      if (err) {
        logger.error({ err }, "Error listening on port");
        process.exit(1);
      }
      logger.info({ port }, "Server listening");

      runFtwPaymentLifecycleSweep().catch(() => {});
      setInterval(() => {
        runFtwPaymentLifecycleSweep().catch((e) =>
          logger.error({ err: e }, "FTW payment lifecycle sweep failed")
        );
      }, 5_000);
      runFtwPaymentWhatsAppSweep().catch(() => {});
      setInterval(() => {
        runFtwPaymentWhatsAppSweep().catch((e) =>
          logger.error({ err: e }, "FTW payment WhatsApp sweep failed")
        );
      }, 5_000);

      runWhatsAppBotEventSweep().catch(() => {});
      setInterval(() => {
        runWhatsAppBotEventSweep().catch((e) =>
          logger.error({ err: e }, "WhatsApp bot event sweep failed")
        );
      }, 2_000);
      runWhatsAppCatalogSyncSweep().catch(() => {});
      setInterval(() => {
        runWhatsAppCatalogSyncSweep().catch((e) =>
          logger.error({ err: e }, "WhatsApp catalog sync sweep failed")
        );
      }, 5_000);

      // Migration: fix paid orders that still have dueAmount > 0 (old takeaway bug).
      fixPaidOrdersDueAmount().catch(() => {});
      fixSettledFtwUnpaidOrders().catch(() => {});

      // Auto-fix storefront (FT*) orders: set UPI+RZPAY immediately, then every 30s.
      autoFixStorefrontPaymentMode().catch(() => {});
      setInterval(() => {
        autoFixStorefrontPaymentMode().catch((e) =>
          logger.error({ err: e }, "autoFixStorefrontPaymentMode (poll) failed")
        );
      }, 30_000);

      // Run after the read-only startup baseline is initialized. The fallback
      // scan protects existing orders, with a guarded same-day FTW retry.
      setTimeout(() => {
        runInventoryBackgroundDeduction().catch((e) =>
          logger.error({ err: e }, "bg inventory deduction (startup) failed")
        );
      }, 15_000);

      setInterval(() => {
        runInventoryBackgroundDeduction().catch((e) =>
          logger.error({ err: e }, "bg inventory deduction (poll) failed")
        );
      }, 60_000);
    });
  })
  .catch((err) => {
    logger.error({ err }, "Failed to connect to MongoDB");
    process.exit(1);
  });
