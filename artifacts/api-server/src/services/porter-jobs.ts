import mongoose from "mongoose";
import { getSubHubDbConnection } from "../db/sub-hub-connections.js";
import {
  buildPorterPayloadFromOrder,
  buildPorterPayloadFromOrders,
} from "./porter-job-payload.mjs";

const ORDERS_DB = "orders";
const JOBS_COLLECTION = "porter_jobs";

let indexesReady: Promise<void> | null = null;

export type PorterJobStatus =
  | "queued"
  | "running"
  | "ready_for_review"
  | "failed"
  | "booked"
  | "cancelled";

export async function getPorterCollections() {
  const connection = await getSubHubDbConnection(ORDERS_DB);
  const database = connection.db!;
  if (!indexesReady) {
    indexesReady = Promise.all([
      database.collection(JOBS_COLLECTION).createIndex(
        { orderObjectId: 1 },
        { unique: true, name: "porter_job_one_per_order" },
      ),
      database.collection(JOBS_COLLECTION).createIndex(
        { status: 1, createdAt: 1 },
        { name: "porter_job_queue_order" },
      ),
      database.collection(JOBS_COLLECTION).createIndex(
        { subHubId: 1, createdAt: -1 },
        { name: "porter_job_scope_order" },
      ),
    ]).then(() => undefined).catch((error) => {
      indexesReady = null;
      throw error;
    });
  }
  await indexesReady;
  return {
    connection,
    jobs: database.collection(JOBS_COLLECTION),
    orders: database.collection("orders"),
    setupSettings: database.collection("porter_setup_settings"),
    setupCommands: database.collection("porter_setup_commands"),
  };
}

export async function isPorterAutoBookingEnabled() {
  const { setupSettings } = await getPorterCollections();
  const settings = await setupSettings.findOne({ _id: "scrcpy" as any });
  return settings?.autoBookingEnabled !== false;
}

export function porterDispatchSummary(job: any) {
  const orderObjectIds = Array.isArray(job?.orderObjectIds)
    ? [...new Set(job.orderObjectIds.map(String))]
    : [String(job?.orderObjectId ?? "")].filter(Boolean);
  return {
    jobId: String(job?._id ?? ""),
    status: String(job?.status ?? "failed"),
    errorMessage: String(job?.errorMessage ?? ""),
    orderCount: orderObjectIds.length,
    updatedAt: job?.updatedAt ?? job?.finishedAt ?? job?.startedAt ?? job?.createdAt ?? new Date(),
    ...(job?.trackingReference ? { trackingReference: String(job.trackingReference) } : {}),
  };
}

export async function attachPorterDispatchToOrders(orders: any[]) {
  if (!Array.isArray(orders) || orders.length === 0) return orders;
  const orderIds = orders.map((order) => String(order?._id ?? "")).filter(Boolean);
  if (orderIds.length === 0) return orders;
  const { jobs } = await getPorterCollections();
  const dispatches = await jobs.find(
    {
      mergedIntoJobId: { $exists: false },
      $or: [
        { orderObjectId: { $in: orderIds } },
        { orderObjectIds: { $in: orderIds } },
      ],
    },
    {
      projection: {
        _id: 1,
        orderObjectId: 1,
        orderObjectIds: 1,
        mergedIntoJobId: 1,
        status: 1,
        errorMessage: 1,
        updatedAt: 1,
        finishedAt: 1,
        startedAt: 1,
        createdAt: 1,
        trackingReference: 1,
        requeueOnPending: 1,
      },
    },
  ).toArray();
  const byOrderId = new Map<string, any>();
  for (const job of dispatches as any[]) {
    for (const orderId of Array.isArray(job.orderObjectIds) ? job.orderObjectIds : [job.orderObjectId]) {
      byOrderId.set(String(orderId), job);
    }
  }
  return orders.map((order) => {
    const job: any = byOrderId.get(String(order?._id ?? ""));
    if (!job) return order;
    if (job.requeueOnPending === true) {
      const { porterDispatch: _staleDispatch, ...withoutDispatch } = order;
      return withoutDispatch;
    }
    return { ...order, porterDispatch: porterDispatchSummary(job) };
  });
}

export async function syncPorterJobToOrder(job: any) {
  const { orders } = await getPorterCollections();
  const summary = porterDispatchSummary(job);
  const orderObjectIds = Array.isArray(job.orderObjectIds) && job.orderObjectIds.length > 0
    ? job.orderObjectIds
    : [job.orderObjectId];
  const objectIds: mongoose.Types.ObjectId[] = [...new Set(orderObjectIds.map((id: unknown) => String(id ?? "")).filter(Boolean))]
    .filter((id: string) => mongoose.isValidObjectId(id))
    .map((id: string) => new mongoose.Types.ObjectId(id));
  await orders.updateMany(
    { _id: { $in: objectIds } },
    { $set: { porterDispatch: summary, updatedAt: new Date() } },
  );
  return summary;
}

export async function requestPorterWorkerStop(
  options: { forceTerminate?: boolean } = {},
) {
  const { setupCommands, setupSettings } = await getPorterCollections();
  const now = new Date();
  await setupCommands.updateMany(
    {
      type: { $in: ["connect_mobile", "disconnect_mobile"] },
      status: { $in: ["queued", "running"] },
    },
    {
      $set: {
        status: "cancelled",
        cancelRequested: true,
        message: "Porter worker force-stop requested by an administrator.",
        updatedAt: now,
        finishedAt: now,
      },
    },
  );
  await setupSettings.updateOne(
    { _id: "scrcpy" as any },
    {
      $set: {
        desiredWorkerRunning: false,
        scrcpyActive: false,
        phoneConnected: false,
        forceTerminateWorker: options.forceTerminate === true,
        automationQueuePaused: false,
        automationActive: false,
        updatedAt: now,
      },
      $unset: { activeAutomationJobId: "" },
    },
    { upsert: true },
  );
}

export async function resetPorterJobForPendingOrder(
  orderObjectId: string,
  options: { forceRunning?: boolean; expectedJobId?: string; preserveConnection?: boolean } = {},
) {
  const { jobs, orders } = await getPorterCollections();
  const forceRunning = options.forceRunning === true;
  let existing = await jobs.findOne({
    orderObjectIds: orderObjectId,
    mergedIntoJobId: { $exists: false },
  });
  if (!existing) existing = await jobs.findOne({ orderObjectId });
  if (existing?.mergedIntoJobId) {
    existing = await jobs.findOne({ _id: existing.mergedIntoJobId });
  }
  if (!existing && options.expectedJobId) {
    return {
      ok: false as const,
      message: "The Porter job changed while it was being stopped. Refresh and try again.",
    };
  }
  if (existing && options.expectedJobId && String(existing._id) !== options.expectedJobId) {
    return {
      ok: false as const,
      message: "The Porter job no longer matches these orders. Refresh and try again.",
    };
  }
  if (!existing) {
    return {
      ok: true as const,
      affectedOrderObjectIds: [orderObjectId],
      forced: false,
      workerStopRequested: false,
    };
  }
  const affectedOrderObjectIds = Array.isArray(existing.orderObjectIds) && existing.orderObjectIds.length > 0
    ? [...new Set(existing.orderObjectIds.map(String))]
    : [String(existing.orderObjectId ?? orderObjectId)];
  const automationCancelRequested =
    existing.status === "running" && forceRunning && options.preserveConnection === true;
  const workerStopRequested = existing.status === "running" && forceRunning && !automationCancelRequested;
  if (existing.status === "running" && !forceRunning) {
    return {
      ok: false as const,
      message: "Porter is still processing this order. Wait for it to finish before returning the order to Pending.",
    };
  }
  if (existing.status === "booked") {
    return {
      ok: false as const,
      message: "This Porter booking is already marked booked. Do not reset it to Pending because that could create a duplicate booking.",
    };
  }
  if (
    !["queued", "ready_for_review", "failed", "cancelled"].includes(String(existing.status)) &&
    !(existing.status === "running" && forceRunning)
  ) {
    return { ok: false as const, message: "The Porter job is in an unsupported state and cannot be reset safely." };
  }
  if (
    existing.status === "cancelled" &&
    existing.requeueOnPending === true &&
    affectedOrderObjectIds.length === 1
  ) {
    return {
      ok: true as const,
      affectedOrderObjectIds,
      forced: false,
      workerStopRequested: false,
    };
  }

  const now = new Date();
  if (automationCancelRequested) {
    const { setupSettings } = await getPorterCollections();
    await setupSettings.updateOne(
      { _id: "scrcpy" as any },
      { $set: { automationQueuePaused: true, updatedAt: now } },
      { upsert: true },
    );
  }
  if (workerStopRequested) {
    await requestPorterWorkerStop({ forceTerminate: true });
  }
  const reset = await jobs.updateOne(
    { _id: existing._id, status: existing.status },
    {
      $set: {
        status: "cancelled",
        payload: null,
        errorMessage: automationCancelRequested
          ? "Automation stopped by a Master Admin. The phone connection remains open; return Porter to Home and resume the queue when ready."
          : workerStopRequested
            ? "An administrator force-returned the order to Pending while Porter was running. Worker stop requested; verify the phone before retrying."
            : "Order returned to Pending; it will be queued again when accepted.",
        requeueOnPending: true,
        orderObjectIds: [String(existing.orderObjectId ?? orderObjectId)],
        updatedAt: now,
        finishedAt: now,
      },
      $unset: { startedAt: "", trackingReference: "", orderIds: "" },
    },
  );
  if (reset.matchedCount > 0) {
    const objectIds: mongoose.Types.ObjectId[] = affectedOrderObjectIds
      .filter((id) => mongoose.isValidObjectId(id))
      .map((id) => new mongoose.Types.ObjectId(id));
    await orders.updateMany(
      { _id: { $in: objectIds }, status: { $in: ["pending", "confirmed"] }, isDeleted: { $ne: true } },
      {
        $unset: { porterDispatch: "" },
        $set: { status: "pending", updatedAt: now },
      },
    );
    return {
      ok: true as const,
      affectedOrderObjectIds,
      forced: workerStopRequested,
      workerStopRequested,
      automationCancelRequested,
    };
  }

  if (automationCancelRequested) {
    const { setupSettings } = await getPorterCollections();
    await setupSettings.updateOne(
      { _id: "scrcpy" as any, automationQueuePaused: true },
      { $set: { automationQueuePaused: false, updatedAt: new Date() } },
    );
  }

  const latest = await jobs.findOne({ orderObjectId });
  if (!latest || (latest.status === "cancelled" && latest.requeueOnPending === true)) {
    return {
      ok: true as const,
      affectedOrderObjectIds,
      forced: false,
      workerStopRequested: false,
    };
  }
  if (latest.status === "running") {
    return {
      ok: false as const,
      message: "Porter started processing this order. Wait for it to finish before returning the order to Pending.",
    };
  }
  if (latest.status === "booked") {
    return {
      ok: false as const,
      message: "This Porter booking is already marked booked. Do not reset it to Pending because that could create a duplicate booking.",
    };
  }
  return {
    ok: false as const,
    message: "The Porter job changed while it was being reset. Refresh the order and try again.",
  };
}

export async function enqueuePorterJobForOrder(
  order: any,
  options: { requeueExistingIfPending?: boolean } = {},
) {
  const { jobs } = await getPorterCollections();
  const orderObjectId = String(order?._id ?? "");
  const existing = await jobs.findOne({ orderObjectId });
  if (existing) {
    if (existing.mergedIntoJobId) {
      const mergedInto = await jobs.findOne({ _id: existing.mergedIntoJobId });
      if (
        Array.isArray(mergedInto?.orderObjectIds) &&
        mergedInto.orderObjectIds.map(String).includes(orderObjectId)
      ) {
        return mergedInto;
      }
    }
    const requeueableTerminalStatus = ["ready_for_review", "failed", "cancelled"].includes(String(existing.status));
    const shouldRequeue =
      existing.requeueOnPending === true ||
      Boolean(existing.mergedIntoJobId) ||
      (options.requeueExistingIfPending === true && requeueableTerminalStatus);
    if (!shouldRequeue || existing.status === "running" || existing.status === "booked") return existing;

    const prepared = buildPorterPayloadFromOrder(order);
    const now = new Date();
    await jobs.updateOne(
      {
        _id: existing._id,
        status: existing.status,
        ...(existing.requeueOnPending === true ? { requeueOnPending: true } : {}),
        ...(existing.mergedIntoJobId ? { mergedIntoJobId: existing.mergedIntoJobId } : {}),
      },
      {
        $set: {
          orderObjectIds: [orderObjectId],
          status: prepared.valid ? "queued" : "failed",
          payload: prepared.valid ? prepared.payload : null,
          attempts: 0,
          errorMessage: prepared.valid ? "" : prepared.errorMessage,
          log: [],
          createdAt: now,
          updatedAt: now,
          startedAt: null,
          finishedAt: prepared.valid ? null : now,
        },
        $unset: { requeueOnPending: "", trackingReference: "", mergedIntoJobId: "", orderIds: "" },
      },
    );
    const refreshed = await jobs.findOne({ _id: existing._id });
    if (!refreshed) throw new Error("The Porter job disappeared while being requeued.");
    await syncPorterJobToOrder(refreshed);
    return refreshed;
  }

  const prepared = buildPorterPayloadFromOrder(order);
  const now = new Date();
  const job: Record<string, any> = {
    orderObjectId,
    orderObjectIds: [orderObjectId],
    orderId: String(order?.orderId ?? orderObjectId),
    subHubId: String(order?.subHubId ?? ""),
    status: prepared.valid ? "queued" : "failed",
    payload: prepared.valid ? prepared.payload : null,
    attempts: 0,
    errorMessage: prepared.valid ? "" : prepared.errorMessage,
    log: [],
    createdAt: now,
    updatedAt: now,
    startedAt: null,
    finishedAt: prepared.valid ? null : now,
  };
  try {
    const inserted = await jobs.insertOne(job);
    job._id = inserted.insertedId;
  } catch (error: any) {
    if (error?.code !== 11000) throw error;
    const raced = await jobs.findOne({ orderObjectId });
    if (raced) return raced;
    throw error;
  }
  await syncPorterJobToOrder(job);
  return job;
}

export async function enqueuePorterJobForOrders(ordersToMerge: any[]) {
  const prepared = buildPorterPayloadFromOrders(ordersToMerge);
  if (!prepared.valid) {
    const error: any = new Error(prepared.errorMessage);
    error.code = "PORTER_BATCH_INVALID";
    throw error;
  }

  const { connection, jobs, orders } = await getPorterCollections();
  const orderObjectIds = ordersToMerge.map((order) => String(order?._id ?? ""));
  const externalOrderIds = ordersToMerge.map((order) => String(order?.orderId ?? order?._id ?? ""));
  const orderObjectIdSet = new Set(orderObjectIds);
  const session = await connection.startSession();
  const newRootId = new mongoose.Types.ObjectId();
  let rootId: any = null;

  try {
    await session.withTransaction(async () => {
      const existingJobs = await jobs.find(
        {
          $or: [
            { orderObjectId: { $in: orderObjectIds } },
            { orderObjectIds: { $in: orderObjectIds } },
          ],
        },
        { session },
      ).toArray();

      const busyJob = existingJobs.find((job: any) =>
        ["running", "booked"].includes(String(job.status)),
      );
      if (busyJob) {
        const error: any = new Error(
          busyJob.status === "running"
            ? "One selected order is already being processed by Porter. Wait for that run to finish before merging."
            : "One selected order is already marked booked and cannot be merged into a new Porter route.",
        );
        error.code = "PORTER_BATCH_CONFLICT";
        throw error;
      }

      const outsideGroup = existingJobs.find((job: any) =>
        !job.mergedIntoJobId &&
        Array.isArray(job.orderObjectIds) &&
        job.orderObjectIds.some((id: unknown) => !orderObjectIdSet.has(String(id))),
      );
      if (outsideGroup) {
        const error: any = new Error("Select every order from the existing merged Porter booking.");
        error.code = "PORTER_BATCH_CONFLICT";
        throw error;
      }

      const root = existingJobs.find((job: any) =>
        !job.mergedIntoJobId &&
        orderObjectIdSet.has(String(job.orderObjectId)) &&
        ["queued", "ready_for_review", "failed", "cancelled"].includes(String(job.status)),
      );
      rootId = root?._id ?? newRootId;
      const now = new Date();
      const jobRecord = {
        orderObjectId: String(root?.orderObjectId ?? orderObjectIds[0]),
        orderObjectIds,
        orderId: externalOrderIds.join(", "),
        orderIds: externalOrderIds,
        subHubId: String(ordersToMerge[0]?.subHubId ?? ""),
        status: "queued",
        payload: prepared.payload,
        attempts: 0,
        errorMessage: "",
        log: [],
        createdAt: now,
        updatedAt: now,
        startedAt: null,
        finishedAt: null,
      };

      if (root) {
        await jobs.updateOne(
          { _id: root._id, status: root.status },
          {
            $set: jobRecord,
            $unset: {
              requeueOnPending: "",
              mergedIntoJobId: "",
              trackingReference: "",
            },
          },
          { session },
        );
      } else {
        await jobs.insertOne({ _id: rootId, ...jobRecord }, { session });
      }

      for (const existing of existingJobs) {
        if (String(existing._id) === String(rootId)) continue;
        await jobs.updateOne(
          { _id: existing._id, status: existing.status },
          {
            $set: {
              status: "cancelled",
              payload: null,
              errorMessage: "This order is part of a merged Porter route.",
              mergedIntoJobId: rootId,
              updatedAt: now,
              finishedAt: now,
            },
            $unset: { requeueOnPending: "", trackingReference: "", orderIds: "" },
          },
          { session },
        );
      }

      const jobForSummary = { _id: rootId, ...jobRecord };
      const summary = porterDispatchSummary(jobForSummary);
      const objectIds = ordersToMerge.map((order) => order._id);
      const updatedOrders = await orders.updateMany(
        {
          _id: { $in: objectIds },
          status: "pending",
          isDeleted: { $ne: true },
        },
        {
          $set: {
            status: "confirmed",
            porterDispatch: summary,
            updatedAt: now,
          },
        },
        { session },
      );
      if (updatedOrders.modifiedCount !== ordersToMerge.length) {
        const error: any = new Error(
          "At least one selected order changed while the merge was starting. Refresh the list and select the orders again.",
        );
        error.code = "PORTER_BATCH_CONFLICT";
        throw error;
      }
    });
  } finally {
    await session.endSession();
  }

  const job = await jobs.findOne({ _id: rootId });
  if (!job) throw new Error("The merged Porter job could not be loaded after creation.");
  return job;
}

export function getDeliveryProvider(): "porter" | "borzo" {
  return String(process.env.DELIVERY_PROVIDER ?? "porter").trim().toLowerCase() === "borzo"
    ? "borzo"
    : "porter";
}
