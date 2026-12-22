import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { getSubHubDbConnection } from "../db/sub-hub-connections.js";
import { getCustomersConnection } from "../db/customers-connection.js";
import { logger } from "../lib/logger.js";
import { traceOrderLifecycle } from "../lib/order-lifecycle-trace.js";
import { applyOrderInventoryOnDelete } from "../routes/inventory.js";
import {
  FTW_FAILED_PAYMENT_GRACE_MS,
  FTW_PENDING_PAYMENT_TIMEOUT_MS,
  ftwWalletRefundIdempotencyKey,
  isFtwOrderId,
} from "./ftw-order-lifecycle-policy.mjs";

export const FTW_PAYMENT_TIMEOUT_MINUTES = FTW_PENDING_PAYMENT_TIMEOUT_MS / 60_000;
export const FTW_FAILED_PAYMENT_GRACE_MINUTES = FTW_FAILED_PAYMENT_GRACE_MS / 60_000;

const FTW_ORDER_ID_FILTER = { $regex: "^#*FTW", $options: "i" };
const FTW_PENDING_FILTER = { $regex: "^pending$", $options: "i" };
const FTW_FAILED_FILTER = { $regex: "^failed$", $options: "i" };
const FTW_CLEANUP_REASONS = ["payment_failed", "payment_timeout"];
const CLEANUP_LEASE_MS = 120_000;
const CLEANUP_RETRY_SECONDS = 30;

function safeIsoTimestamp(value: unknown, offsetMs = 0): string | null {
  const date = value instanceof Date ? value : new Date(value as any);
  if (Number.isFinite(date.getTime())) date.setTime(date.getTime() + offsetMs);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

export { isFtwOrderId as isFtwOrder };

export function isFtwPaymentOnHold(order: any): boolean {
  if (!isFtwOrderId(order?.orderId)) return false;
  const paymentStatus = String(order?.paymentStatus ?? "").trim().toLowerCase();
  return paymentStatus === "pending" || paymentStatus === "failed";
}

/**
 * Persist the server-owned lifecycle timestamps. Version 2 moves existing
 * pending FTW orders from the former five-minute window to ten minutes from
 * their original creation time; it does not extend the window on each sweep.
 */
export async function ensureFtwPendingPaymentExpiryDates(ordersCollection: any): Promise<void> {
  await ordersCollection.updateMany(
    {
      orderId: FTW_ORDER_ID_FILTER,
      isDeleted: { $ne: true },
      paymentStatus: FTW_PENDING_FILTER,
      $or: [
        { ftwPaymentLifecycleVersion: { $ne: 2 } },
        { paymentExpiresAt: { $exists: false } },
        { paymentExpiresAt: null },
        { paymentExpiresAt: { $not: { $type: "date" } } },
      ],
    },
    [
      {
        $set: {
          paymentExpiresAt: {
            $dateAdd: {
              startDate: {
                $ifNull: [
                  {
                    $convert: {
                      input: "$createdAt",
                      to: "date",
                      onError: null,
                      onNull: null,
                    },
                  },
                  "$$NOW",
                ],
              },
              unit: "minute",
              amount: FTW_PAYMENT_TIMEOUT_MINUTES,
            },
          },
          ftwPaymentLifecycleVersion: 2,
        },
      },
    ],
  );

  await ordersCollection.updateMany(
    {
      orderId: FTW_ORDER_ID_FILTER,
      isDeleted: { $ne: true },
      paymentStatus: FTW_FAILED_FILTER,
      $or: [
        { paymentFailedAt: { $exists: false } },
        { paymentFailedAt: null },
        { paymentFailedAt: { $not: { $type: "date" } } },
      ],
    },
    [
      {
        $set: {
          paymentFailedAt: {
            $ifNull: [
              {
                $convert: {
                  input: "$updatedAt",
                  to: "date",
                  onError: null,
                  onNull: null,
                },
              },
              "$$NOW",
            ],
          },
        },
      },
    ],
  );
}

function cleanupEligibilityFilter(reason: "payment_failed" | "payment_timeout"): Record<string, any> {
  if (reason === "payment_failed") {
    return {
      paymentStatus: FTW_FAILED_FILTER,
      paymentFailedAt: { $type: "date" },
      $expr: {
        $lte: [
          {
            $dateAdd: {
              startDate: "$paymentFailedAt",
              unit: "minute",
              amount: FTW_FAILED_PAYMENT_GRACE_MINUTES,
            },
          },
          "$$NOW",
        ],
      },
    };
  }

  return {
    paymentStatus: FTW_PENDING_FILTER,
    paymentExpiresAt: { $type: "date" },
    $expr: { $lte: ["$paymentExpiresAt", "$$NOW"] },
  };
}

async function softDeleteFtwPaymentOrder(
  ordersCollection: any,
  candidate: any,
  reason: "payment_failed" | "payment_timeout",
): Promise<boolean> {
  const expiryTimestamp = reason === "payment_failed"
    ? safeIsoTimestamp(candidate.paymentFailedAt, FTW_FAILED_PAYMENT_GRACE_MINUTES * 60_000)
    : safeIsoTimestamp(candidate.paymentExpiresAt);
  traceOrderLifecycle({
    operation: "expiry_condition_met",
    requestSource: "background:runFtwPaymentLifecycleSweep",
    orderId: String(candidate._id),
    orderNumber: String(candidate.orderId ?? ""),
    reason,
    paymentStatus: String(candidate.paymentStatus ?? ""),
    orderStatus: String(candidate.status ?? ""),
    expiryTimestamp,
    expiryConditionMet: true,
    isDeletedUpdated: false,
    result: "soft_delete_attempt_started",
  });
  const deleted = await ordersCollection.findOneAndUpdate(
    {
      _id: candidate._id,
      orderId: FTW_ORDER_ID_FILTER,
      isDeleted: { $ne: true },
      ...cleanupEligibilityFilter(reason),
    },
    [
      {
        $set: {
          isDeleted: true,
          deletedAt: "$$NOW",
          ftwPaymentCleanupReason: reason,
          ftwPaymentCleanup: {
            $mergeObjects: [
              { $ifNull: ["$ftwPaymentCleanup", {}] },
              {
                status: "pending",
                startedAt: { $ifNull: ["$ftwPaymentCleanup.startedAt", "$$NOW"] },
              },
            ],
          },
        },
      },
    ],
    { returnDocument: "before" },
  );

  if (!deleted) {
    traceOrderLifecycle({
      operation: "soft_delete",
      requestSource: "background:runFtwPaymentLifecycleSweep",
      orderId: String(candidate._id),
      orderNumber: String(candidate.orderId ?? ""),
      reason,
      paymentStatus: String(candidate.paymentStatus ?? ""),
      orderStatus: String(candidate.status ?? ""),
      expiryTimestamp,
      expiryConditionMet: true,
      isDeletedUpdated: false,
      result: "no_match_or_already_deleted",
    });
    return false;
  }
  traceOrderLifecycle({
    operation: "soft_delete",
    requestSource: "background:runFtwPaymentLifecycleSweep",
    orderId: String(deleted._id ?? candidate._id),
    orderNumber: String(deleted.orderId ?? candidate.orderId ?? ""),
    reason,
    paymentStatus: String(deleted.paymentStatus ?? candidate.paymentStatus ?? ""),
    orderStatus: String(deleted.status ?? candidate.status ?? ""),
    expiryTimestamp,
    expiryConditionMet: true,
    isDeletedUpdated: true,
    result: "retained_in_mongodb",
  });
  logger.info({ orderId: deleted.orderId, reason }, "FTW payment order moved to Deleted for cleanup");
  return true;
}

function walletRefundAmount(order: any): number {
  const walletPayments = Array.isArray(order?.payments)
    ? order.payments.filter((payment: any) => String(payment?.mode ?? "").trim().toLowerCase() === "wallet")
    : [];
  const fromPayments = walletPayments.reduce(
    (total: number, payment: any) => total + Math.max(0, Number(payment?.amount) || 0),
    0,
  );
  return fromPayments > 0 ? fromPayments : Math.max(0, Number(order?.walletUsed) || 0);
}

async function refundFtwWalletOnce(order: any, reason: "payment_failed" | "payment_timeout"): Promise<void> {
  const amount = walletRefundAmount(order);
  if (amount <= 0 || String(order?.status ?? "").toLowerCase() === "cancelled") return;
  const customerId = String(order?.customerId ?? "").trim();
  if (!customerId || !mongoose.isValidObjectId(customerId)) {
    throw new Error(`FTW order ${String(order?.orderId ?? order?._id)} has a wallet deduction but no valid customer ID`);
  }

  const customerObjectId = new mongoose.Types.ObjectId(customerId);
  const idempotencyKey = ftwWalletRefundIdempotencyKey(order._id);
  const customerConnection = await getCustomersConnection();
  if (!customerConnection.db) throw new Error("The customers database is unavailable for FTW wallet refund");
  const customers = customerConnection.db.collection("customers");
  const transaction = {
    amount,
    type: "credit",
    reason: reason === "payment_failed"
      ? "FTW payment failed — wallet refunded"
      : "FTW payment timed out — wallet refunded",
    createdAt: new Date(),
    orderId: String(order.orderId ?? ""),
    orderRef: String(order._id),
    idempotencyKey,
  };

  const result = await customers.updateOne(
    {
      _id: customerObjectId,
      "walletTransactions.idempotencyKey": { $ne: idempotencyKey },
    },
    {
      $inc: { walletBalance: amount },
      $push: { walletTransactions: transaction },
    } as any,
  );
  if (result.modifiedCount > 0) return;

  const existing = await customers.findOne(
    { _id: customerObjectId, "walletTransactions.idempotencyKey": idempotencyKey },
    { projection: { _id: 1 } },
  );
  if (!existing) throw new Error(`Could not find customer ${customerId} for FTW wallet refund`);
}

async function finishFtwPaymentCleanup(ordersCollection: any, order: any, leaseOwner: string): Promise<void> {
  const orderId = order._id;
  const reason = String(order.ftwPaymentCleanupReason ?? "") as "payment_failed" | "payment_timeout";
  if (!FTW_CLEANUP_REASONS.includes(reason)) throw new Error("FTW cleanup reason is missing or invalid");
  const cleanup = order.ftwPaymentCleanup ?? {};
  const ownerFilter = { _id: orderId, isDeleted: true, "ftwPaymentCleanup.leaseOwner": leaseOwner };

  if (!cleanup.inventoryRestoredAt) {
    // Inventory restoration consults the movement ledger and is safe to retry:
    // already-reversed source movements are not restored again.
    await applyOrderInventoryOnDelete(order, true, { strict: true });
    await ordersCollection.updateOne(
      ownerFilter,
      {
        $set: {
          "ftwPaymentCleanup.inventoryRestoredAt": new Date(),
          inventoryDeducted: false,
        },
      },
    );
  }

  if (!cleanup.walletReturnedAt) {
    await refundFtwWalletOnce(order, reason);
    await ordersCollection.updateOne(
      ownerFilter,
      { $set: { "ftwPaymentCleanup.walletReturnedAt": new Date() } },
    );
  }

  await ordersCollection.updateOne(
    ownerFilter,
    {
      $set: {
        "ftwPaymentCleanup.status": "completed",
        "ftwPaymentCleanup.completedAt": new Date(),
      },
      $unset: {
        "ftwPaymentCleanup.leaseOwner": "",
        "ftwPaymentCleanup.leaseUntil": "",
        "ftwPaymentCleanup.nextAttemptAt": "",
        "ftwPaymentCleanup.lastError": "",
      },
    },
  );
}

async function claimFtwPaymentCleanup(ordersCollection: any, candidate: any): Promise<{ order: any; leaseOwner: string } | null> {
  const leaseOwner = randomUUID();
  const claimed = await ordersCollection.findOneAndUpdate(
    {
      _id: candidate._id,
      orderId: FTW_ORDER_ID_FILTER,
      isDeleted: true,
      ftwPaymentCleanupReason: { $in: FTW_CLEANUP_REASONS },
      "ftwPaymentCleanup.status": { $ne: "completed" },
      $or: [
        { "ftwPaymentCleanup.nextAttemptAt": { $exists: false } },
        { "ftwPaymentCleanup.nextAttemptAt": null },
        { $expr: { $lte: ["$ftwPaymentCleanup.nextAttemptAt", "$$NOW"] } },
      ],
      $and: [
        {
          $or: [
            { "ftwPaymentCleanup.leaseUntil": { $exists: false } },
            { "ftwPaymentCleanup.leaseUntil": null },
            { $expr: { $lte: ["$ftwPaymentCleanup.leaseUntil", "$$NOW"] } },
          ],
        },
      ],
    },
    [
      {
        $set: {
          ftwPaymentCleanup: {
            $mergeObjects: [
              { $ifNull: ["$ftwPaymentCleanup", {}] },
              {
                leaseOwner,
                leaseUntil: {
                  $dateAdd: {
                    startDate: "$$NOW",
                    unit: "millisecond",
                    amount: CLEANUP_LEASE_MS,
                  },
                },
              },
            ],
          },
        },
      },
    ],
    { returnDocument: "after" },
  );
  return claimed ? { order: claimed, leaseOwner } : null;
}

async function recordCleanupRetry(ordersCollection: any, orderId: any, leaseOwner: string, error: unknown): Promise<void> {
  await ordersCollection.updateOne(
    { _id: orderId, isDeleted: true, "ftwPaymentCleanup.leaseOwner": leaseOwner },
    [
      {
        $set: {
          "ftwPaymentCleanup.status": "pending",
          "ftwPaymentCleanup.lastAttemptAt": "$$NOW",
          "ftwPaymentCleanup.lastError": String((error as Error)?.message ?? error).slice(0, 500),
          "ftwPaymentCleanup.attemptCount": {
            $add: [{ $ifNull: ["$ftwPaymentCleanup.attemptCount", 0] }, 1],
          },
          "ftwPaymentCleanup.nextAttemptAt": {
            $dateAdd: {
              startDate: "$$NOW",
              unit: "second",
              amount: CLEANUP_RETRY_SECONDS,
            },
          },
        },
      },
      {
        $unset: ["ftwPaymentCleanup.leaseOwner", "ftwPaymentCleanup.leaseUntil"],
      },
    ],
  );
}

/**
 * Server-side lifecycle sweep. Expiry is checked against MongoDB's clock.
 * Failed orders stay in the active list for two minutes; cleanup is retried
 * from soft-deleted history until inventory and wallet restoration complete.
 */
let sweepRunning = false;

export async function runFtwPaymentLifecycleSweep(): Promise<void> {
  if (sweepRunning) return;
  sweepRunning = true;
  try {
    const conn = await getSubHubDbConnection("orders");
    if (!conn.db) throw new Error("Orders database connection is unavailable");
    const orders = conn.db.collection("orders");

    await ensureFtwPendingPaymentExpiryDates(orders);

    const projection = {
      _id: 1,
      orderId: 1,
      status: 1,
      paymentStatus: 1,
      paymentExpiresAt: 1,
      paymentFailedAt: 1,
      isDeleted: 1,
      inventoryDeducted: 1,
      subHubId: 1,
      subHubName: 1,
      orderType: 1,
      items: 1,
      customerId: 1,
      payments: 1,
      walletUsed: 1,
      ftwPaymentCleanupReason: 1,
      ftwPaymentCleanup: 1,
    };

    const expiredOrders = await orders
      .find({
        orderId: FTW_ORDER_ID_FILTER,
        isDeleted: { $ne: true },
        ...cleanupEligibilityFilter("payment_timeout"),
      })
      .project(projection)
      .limit(100)
      .toArray();
    for (const order of expiredOrders) {
      traceOrderLifecycle({
        operation: "expiry_candidate_found",
        requestSource: "background:runFtwPaymentLifecycleSweep",
        orderId: String(order._id),
        orderNumber: String(order.orderId ?? ""),
        reason: "payment_timeout",
        paymentStatus: String(order.paymentStatus ?? ""),
        orderStatus: String(order.status ?? ""),
        expiryTimestamp: order.paymentExpiresAt instanceof Date
          ? order.paymentExpiresAt.toISOString()
          : null,
        expiryConditionMet: true,
      });
    }
    for (const order of expiredOrders) {
      try {
        await softDeleteFtwPaymentOrder(orders, order, "payment_timeout");
      } catch (err) {
        traceOrderLifecycle({
          operation: "soft_delete_failed",
          requestSource: "background:runFtwPaymentLifecycleSweep",
          orderId: String(order._id),
          orderNumber: String(order.orderId ?? ""),
          reason: "payment_timeout",
          paymentStatus: String(order.paymentStatus ?? ""),
          orderStatus: String(order.status ?? ""),
          expiryTimestamp: safeIsoTimestamp(order.paymentExpiresAt),
          expiryConditionMet: true,
          isDeletedUpdated: false,
          errorType: String((err as Error)?.name ?? "Error"),
        });
        logger.error({ err, orderId: order.orderId }, "Failed to expire FTW pending-payment order");
      }
    }

    const failedOrders = await orders
      .find({
        orderId: FTW_ORDER_ID_FILTER,
        isDeleted: { $ne: true },
        ...cleanupEligibilityFilter("payment_failed"),
      })
      .project(projection)
      .limit(100)
      .toArray();
    for (const order of failedOrders) {
      traceOrderLifecycle({
        operation: "expiry_candidate_found",
        requestSource: "background:runFtwPaymentLifecycleSweep",
        orderId: String(order._id),
        orderNumber: String(order.orderId ?? ""),
        reason: "payment_failed",
        paymentStatus: String(order.paymentStatus ?? ""),
        orderStatus: String(order.status ?? ""),
        expiryTimestamp: order.paymentFailedAt instanceof Date
          ? new Date(order.paymentFailedAt.getTime() + FTW_FAILED_PAYMENT_GRACE_MINUTES * 60_000).toISOString()
          : null,
        expiryConditionMet: true,
      });
    }
    for (const order of failedOrders) {
      try {
        await softDeleteFtwPaymentOrder(orders, order, "payment_failed");
      } catch (err) {
        traceOrderLifecycle({
          operation: "soft_delete_failed",
          requestSource: "background:runFtwPaymentLifecycleSweep",
          orderId: String(order._id),
          orderNumber: String(order.orderId ?? ""),
          reason: "payment_failed",
          paymentStatus: String(order.paymentStatus ?? ""),
          orderStatus: String(order.status ?? ""),
          expiryTimestamp: safeIsoTimestamp(
            order.paymentFailedAt,
            FTW_FAILED_PAYMENT_GRACE_MINUTES * 60_000,
          ),
          expiryConditionMet: true,
          isDeletedUpdated: false,
          errorType: String((err as Error)?.name ?? "Error"),
        });
        logger.error({ err, orderId: order.orderId }, "Failed to clean up FTW failed-payment order");
      }
    }

    const incompleteCleanups = await orders
      .find({
        orderId: FTW_ORDER_ID_FILTER,
        isDeleted: true,
        ftwPaymentCleanupReason: { $in: FTW_CLEANUP_REASONS },
        "ftwPaymentCleanup.status": { $ne: "completed" },
        $or: [
          { "ftwPaymentCleanup.nextAttemptAt": { $exists: false } },
          { "ftwPaymentCleanup.nextAttemptAt": null },
          { $expr: { $lte: ["$ftwPaymentCleanup.nextAttemptAt", "$$NOW"] } },
        ],
      })
      .project(projection)
      .sort({ deletedAt: 1, _id: 1 })
      .limit(100)
      .toArray();

    for (const candidate of incompleteCleanups) {
      let claim: { order: any; leaseOwner: string } | null = null;
      try {
        claim = await claimFtwPaymentCleanup(orders, candidate);
        if (!claim) continue;
        await finishFtwPaymentCleanup(orders, claim.order, claim.leaseOwner);
      } catch (err) {
        traceOrderLifecycle({
          operation: "payment_cleanup_failed",
          requestSource: "background:runFtwPaymentLifecycleSweep",
          orderId: String(candidate._id),
          orderNumber: String(candidate.orderId ?? ""),
          reason: String(candidate.ftwPaymentCleanupReason ?? ""),
          paymentStatus: String(candidate.paymentStatus ?? ""),
          orderStatus: String(candidate.status ?? ""),
          isDeletedUpdated: candidate.isDeleted === true,
          errorType: String((err as Error)?.name ?? "Error"),
        });
        logger.error({ err, orderId: candidate.orderId }, "FTW payment cleanup step failed; it will retry");
        if (claim) {
          try {
            await recordCleanupRetry(orders, candidate._id, claim.leaseOwner, err);
          } catch (recordError) {
            logger.error({ err: recordError, orderId: candidate.orderId }, "Could not schedule FTW payment cleanup retry");
          }
        }
      }
    }
  } catch (err) {
    traceOrderLifecycle({
      operation: "lifecycle_sweep_failed",
      requestSource: "background:runFtwPaymentLifecycleSweep",
      errorType: String((err as Error)?.name ?? "Error"),
    });
    logger.error({ err }, "FTW payment lifecycle sweep failed");
  } finally {
    sweepRunning = false;
  }
}
