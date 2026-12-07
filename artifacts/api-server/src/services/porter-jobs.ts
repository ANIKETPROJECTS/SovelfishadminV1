import mongoose from "mongoose";
import { getSubHubDbConnection } from "../db/sub-hub-connections.js";
import { buildPorterPayloadFromOrder } from "./porter-job-payload.mjs";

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
  return {
    jobId: String(job?._id ?? ""),
    status: String(job?.status ?? "failed"),
    errorMessage: String(job?.errorMessage ?? ""),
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
    { orderObjectId: { $in: orderIds } },
    {
      projection: {
        _id: 1,
        orderObjectId: 1,
        status: 1,
        errorMessage: 1,
        updatedAt: 1,
        finishedAt: 1,
        startedAt: 1,
        createdAt: 1,
        trackingReference: 1,
      },
    },
  ).toArray();
  const byOrderId = new Map(
    dispatches.map((job: any) => [String(job.orderObjectId), porterDispatchSummary(job)]),
  );
  return orders.map((order) => ({
    ...order,
    ...(byOrderId.has(String(order?._id ?? ""))
      ? { porterDispatch: byOrderId.get(String(order?._id ?? "")) }
      : {}),
  }));
}

export async function syncPorterJobToOrder(job: any) {
  const { orders } = await getPorterCollections();
  const summary = porterDispatchSummary(job);
  await orders.updateOne(
    { _id: mongoose.isValidObjectId(job.orderObjectId) ? new mongoose.Types.ObjectId(job.orderObjectId) : job.orderObjectId },
    { $set: { porterDispatch: summary, updatedAt: new Date() } },
  );
  return summary;
}

export async function enqueuePorterJobForOrder(order: any) {
  const { jobs } = await getPorterCollections();
  const orderObjectId = String(order?._id ?? "");
  const existing = await jobs.findOne({ orderObjectId });
  if (existing) return existing;

  const prepared = buildPorterPayloadFromOrder(order);
  const now = new Date();
  const job: Record<string, any> = {
    orderObjectId,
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

export function getDeliveryProvider(): "porter" | "borzo" {
  return String(process.env.DELIVERY_PROVIDER ?? "porter").trim().toLowerCase() === "borzo"
    ? "borzo"
    : "porter";
}
