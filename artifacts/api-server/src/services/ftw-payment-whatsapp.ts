import { randomUUID } from "node:crypto";
import { getSubHubDbConnection } from "../db/sub-hub-connections.js";
import { logger } from "../lib/logger.js";
import {
  FTW_FAILED_PAYMENT_GRACE_MS,
  FTW_PENDING_PAYMENT_TIMEOUT_MS,
} from "./ftw-order-lifecycle-policy.mjs";
import {
  sendPaymentFailedRetry,
  sendPaymentSuccessful,
  type MetaPaymentSendResult,
  type MetaPaymentTemplateName,
} from "./meta-whatsapp-payments.js";

const FTW_ORDER_ID_FILTER = { $regex: "^#*FTW", $options: "i" };
const NOTIFICATION_RETRY_SECONDS = 30;
const NOTIFICATION_LEASE_SECONDS = 60;
const CANDIDATES_PER_TEMPLATE = 20;
const SENDS_PER_BATCH = 5;
const BASELINE_STATE_ID = "meta-payment-templates-baseline-v1";

const templateSenders: Record<
  MetaPaymentTemplateName,
  (order: any) => Promise<MetaPaymentSendResult>
> = {
  payment_successful: sendPaymentSuccessful,
  payment_failed_retry: sendPaymentFailedRetry,
};

function notificationStatePath(templateName: MetaPaymentTemplateName): string {
  return `whatsappPaymentNotifications.${templateName}`;
}

function retryAndLeaseEligibility(path: string): Record<string, any> {
  return {
    $or: [
      { [`${path}.status`]: { $exists: false } },
      {
        [`${path}.status`]: "retry",
        $or: [
          { [`${path}.nextAttemptAt`]: { $exists: false } },
          { [`${path}.nextAttemptAt`]: null },
          { $expr: { $lte: [`$${path}.nextAttemptAt`, "$$NOW"] } },
        ],
      },
      {
        [`${path}.status`]: "sending",
        $or: [
          { [`${path}.leaseUntil`]: { $exists: false } },
          { [`${path}.leaseUntil`]: null },
          { $expr: { $lte: [`$${path}.leaseUntil`, "$$NOW"] } },
        ],
      },
    ],
  };
}

async function initializeNotificationBaseline(connection: any, orders: any): Promise<void> {
  const state = connection.db.collection("whatsapp_notification_state");
  const session = await connection.startSession();
  const historicalOrderCutoff = new Date(Date.now() - FTW_PENDING_PAYMENT_TIMEOUT_MS);
  try {
    await session.withTransaction(async () => {
      const existing = await state.findOne({ _id: BASELINE_STATE_ID }, { session });
      if (existing) return;

      await orders.updateMany(
        {
          orderId: FTW_ORDER_ID_FILTER,
          source: { $ne: "whatsapp" },
          isDeleted: { $ne: true },
          paymentStatus: { $regex: "^completed$", $options: "i" },
          createdAt: { $lt: historicalOrderCutoff },
          "whatsappPaymentNotifications.payment_successful.status": { $exists: false },
        },
        { $set: { "whatsappPaymentNotifications.payment_successful.status": "skipped_existing" } },
        { session },
      );
      await orders.updateMany(
        {
          orderId: FTW_ORDER_ID_FILTER,
          source: { $ne: "whatsapp" },
          isDeleted: { $ne: true },
          paymentStatus: { $regex: "^failed$", $options: "i" },
          createdAt: { $lt: historicalOrderCutoff },
          "whatsappPaymentNotifications.payment_failed_retry.status": { $exists: false },
        },
        { $set: { "whatsappPaymentNotifications.payment_failed_retry.status": "skipped_existing" } },
        { session },
      );
      await state.insertOne(
        { _id: BASELINE_STATE_ID, initializedAt: new Date() },
        { session },
      );
    });
  } finally {
    await session.endSession();
  }
}

function paymentStatusFilter(templateName: MetaPaymentTemplateName): Record<string, any> {
  if (templateName === "payment_successful") {
    return { paymentStatus: { $regex: "^completed$", $options: "i" } };
  }
  return {
    paymentStatus: { $regex: "^failed$", $options: "i" },
    paymentFailedAt: { $type: "date" },
    $expr: {
      $gt: [
        {
          $dateAdd: {
            startDate: "$paymentFailedAt",
            unit: "millisecond",
            amount: FTW_FAILED_PAYMENT_GRACE_MS,
          },
        },
        "$$NOW",
      ],
    },
  };
}

async function claimNotification(
  orders: any,
  candidateId: any,
  templateName: MetaPaymentTemplateName,
): Promise<{ order: any; claimId: string } | null> {
  const path = notificationStatePath(templateName);
  const claimId = randomUUID();
  const claim = await orders.findOneAndUpdate(
    {
      _id: candidateId,
      orderId: FTW_ORDER_ID_FILTER,
      source: { $ne: "whatsapp" },
      isDeleted: { $ne: true },
      ...paymentStatusFilter(templateName),
      ...retryAndLeaseEligibility(path),
    },
    [
      {
        $set: {
          [`${path}.status`]: "sending",
          [`${path}.claimId`]: claimId,
          [`${path}.leaseUntil`]: {
            $dateAdd: {
              startDate: "$$NOW",
              unit: "second",
              amount: NOTIFICATION_LEASE_SECONDS,
            },
          },
          [`${path}.attemptCount`]: {
            $add: [{ $ifNull: [`$${path}.attemptCount`, 0] }, 1],
          },
        },
      },
    ],
    { returnDocument: "after" },
  );
  return claim ? { order: claim, claimId } : null;
}

async function processNotification(
  orders: any,
  candidateId: any,
  templateName: MetaPaymentTemplateName,
): Promise<void> {
  const claim = await claimNotification(orders, candidateId, templateName);
  if (!claim) return;

  const path = notificationStatePath(templateName);
  const ownership = { _id: candidateId, [`${path}.claimId`]: claim.claimId };
  const result = await templateSenders[templateName](claim.order);
  if (result.ok) {
    await orders.updateOne(
      ownership,
      {
        $set: {
          [`${path}.status`]: "sent",
          [`${path}.messageId`]: result.messageId,
          [`${path}.sentAt`]: new Date(),
        },
        $unset: {
          [`${path}.claimId`]: "",
          [`${path}.leaseUntil`]: "",
          [`${path}.nextAttemptAt`]: "",
          [`${path}.lastError`]: "",
        },
      },
    );
    return;
  }

  await orders.updateOne(
    ownership,
    [
      {
        $set: {
          [`${path}.status`]: "retry",
          [`${path}.lastError`]: result.error.slice(0, 500),
          [`${path}.nextAttemptAt`]: {
            $dateAdd: {
              startDate: "$$NOW",
              unit: "second",
              amount: NOTIFICATION_RETRY_SECONDS,
            },
          },
        },
      },
      { $unset: [`${path}.claimId`, `${path}.leaseUntil`] },
    ],
  );
}

let notificationSweepRunning = false;

export async function runFtwPaymentWhatsAppSweep(): Promise<void> {
  if (notificationSweepRunning) return;
  notificationSweepRunning = true;
  try {
    const connection = await getSubHubDbConnection("orders");
    if (!connection.db) throw new Error("Orders database connection is unavailable");
    const orders = connection.db.collection("orders");
    await initializeNotificationBaseline(connection, orders);
    const projection = {
      _id: 1,
      orderId: 1,
      paymentStatus: 1,
      paymentFailedAt: 1,
      paymentExpiresAt: 1,
      customerName: 1,
      phone: 1,
      paidAmount: 1,
      total: 1,
      isDeleted: 1,
    };

    for (const templateName of Object.keys(templateSenders) as MetaPaymentTemplateName[]) {
      const path = notificationStatePath(templateName);
      const candidates = await orders
        .find({
          orderId: FTW_ORDER_ID_FILTER,
          source: { $ne: "whatsapp" },
          isDeleted: { $ne: true },
          ...paymentStatusFilter(templateName),
          ...retryAndLeaseEligibility(path),
        })
        .project(projection)
        .sort({ updatedAt: 1, _id: 1 })
        .limit(CANDIDATES_PER_TEMPLATE)
        .toArray();

      for (let i = 0; i < candidates.length; i += SENDS_PER_BATCH) {
        const batch = candidates.slice(i, i + SENDS_PER_BATCH);
        await Promise.all(batch.map(async (candidate: any) => {
          try {
            await processNotification(orders, candidate._id, templateName);
          } catch (error) {
            logger.error(
              { err: error, orderId: candidate.orderId, templateName },
              "FTW payment WhatsApp notification attempt failed",
            );
          }
        }));
      }
    }
  } catch (error) {
    logger.error({ err: error }, "FTW payment WhatsApp sweep failed");
  } finally {
    notificationSweepRunning = false;
  }
}
