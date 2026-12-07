import { Router, type NextFunction, type Response } from "express";
import mongoose from "mongoose";
import { createHash, timingSafeEqual } from "node:crypto";
import { requireAuth } from "../middlewares/auth.js";
import { loadScope, type ScopedRequest } from "../middlewares/scope.js";
import {
  enqueuePorterJobForOrder,
  getPorterCollections,
  getDeliveryProvider,
  porterDispatchSummary,
  syncPorterJobToOrder,
} from "../services/porter-jobs.js";
import { buildPorterPayloadFromOrder, validatePorterPayload } from "../services/porter-job-payload.mjs";

const adminRouter = Router();
const workerRouter = Router();
const VALID_WORKER_RESULTS = new Set(["ready_for_review", "failed"]);
const ACTIVE_JOB_STATUSES = ["queued", "running", "ready_for_review"];

adminRouter.use(requireAuth as any);
adminRouter.use(loadScope as any);

function canManageJobs(req: ScopedRequest): boolean {
  return req.scope?.role !== "delivery_person";
}

function canAccessSubHub(req: ScopedRequest, subHubId: string): boolean {
  if (req.scope?.isMaster) return true;
  return !!subHubId && !!req.scope?.subHubIds.includes(subHubId);
}

function jobIdFromParam(value: unknown) {
  const text = String(value ?? "");
  return mongoose.isValidObjectId(text) ? new mongoose.Types.ObjectId(text) : null;
}

function publicJob(job: any) {
  return {
    id: String(job?._id ?? ""),
    orderId: String(job?.orderId ?? ""),
    status: String(job?.status ?? ""),
    attempts: Number(job?.attempts) || 0,
    errorMessage: String(job?.errorMessage ?? ""),
    createdAt: job?.createdAt ?? null,
    startedAt: job?.startedAt ?? null,
    finishedAt: job?.finishedAt ?? null,
    updatedAt: job?.updatedAt ?? null,
    trackingReference: String(job?.trackingReference ?? ""),
    log: Array.isArray(job?.log) ? job.log.slice(-50) : [],
  };
}

function safeLogLines(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .slice(-50)
    .map((line) => String(line ?? "").slice(0, 1200))
    .filter(Boolean);
}

function constantTimeWorkerTokenMatches(candidate: string, expected: string): boolean {
  const expectedHash = createHash("sha256").update(expected).digest();
  const candidateHash = createHash("sha256").update(candidate).digest();
  return timingSafeEqual(expectedHash, candidateHash);
}

function requireWorkerToken(req: any, res: Response, next: NextFunction) {
  const expected = String(process.env.WORKER_TOKEN ?? "");
  if (!expected) {
    res.status(503).json({ error: "WorkerNotConfigured", message: "The Porter worker token is not configured on the server." });
    return;
  }
  const candidate = String(req.headers["x-worker-token"] ?? "");
  if (!candidate || !constantTimeWorkerTokenMatches(candidate, expected)) {
    res.status(401).json({ error: "Unauthorized", message: "Invalid worker credentials." });
    return;
  }
  next();
}

adminRouter.get("/provider", (req: ScopedRequest, res) => {
  if (!canManageJobs(req)) {
    res.status(403).json({ error: "Forbidden", message: "Delivery job management is not available to delivery accounts." });
    return;
  }
  res.json({ provider: getDeliveryProvider() });
});

adminRouter.get("/", async (req: ScopedRequest, res) => {
  if (!canManageJobs(req)) {
    res.status(403).json({ error: "Forbidden", message: "Delivery job management is not available to delivery accounts." });
    return;
  }
  try {
    const { jobs } = await getPorterCollections();
    const filter: Record<string, any> = {};
    if (!req.scope?.isMaster) {
      if (!req.scope?.subHubIds.length) {
        res.json({ provider: getDeliveryProvider(), jobs: [] });
        return;
      }
      filter.subHubId = { $in: req.scope.subHubIds };
    }
    const orderId = String(req.query.orderId ?? "").trim();
    if (orderId) filter.orderId = orderId;
    const limit = Math.max(1, Math.min(200, Number(req.query.limit) || 100));
    const rows = await jobs.find(filter, {
      projection: {
        orderId: 1,
        status: 1,
        attempts: 1,
        errorMessage: 1,
        createdAt: 1,
        startedAt: 1,
        finishedAt: 1,
        updatedAt: 1,
        trackingReference: 1,
        log: 1,
      },
    }).sort({ createdAt: -1 }).limit(limit).toArray();
    res.json({ provider: getDeliveryProvider(), jobs: rows.map(publicJob) });
  } catch (error) {
    req.log.error({ err: error }, "Failed to list Porter booking jobs");
    res.status(500).json({ error: "InternalError", message: "Failed to fetch Porter booking jobs." });
  }
});

adminRouter.post("/", async (req: ScopedRequest, res) => {
  if (!canManageJobs(req)) {
    res.status(403).json({ error: "Forbidden", message: "Delivery job management is not available to delivery accounts." });
    return;
  }
  if (getDeliveryProvider() !== "porter") {
    res.status(409).json({ error: "ProviderMismatch", message: "Porter is not the selected delivery provider." });
    return;
  }
  try {
    const orderObjectId = jobIdFromParam(req.body?.orderId);
    if (!orderObjectId) {
      res.status(400).json({ error: "ValidationError", message: "A valid order ID is required." });
      return;
    }
    const { orders } = await getPorterCollections();
    const order = await orders.findOne({ _id: orderObjectId, isDeleted: { $ne: true } });
    if (!order) {
      res.status(404).json({ error: "NotFound", message: "Order not found." });
      return;
    }
    if (!canAccessSubHub(req, String(order.subHubId ?? ""))) {
      res.status(404).json({ error: "NotFound", message: "Order not found." });
      return;
    }
    if (order.status !== "confirmed" || order.deliveryType === "takeaway") {
      res.status(409).json({ error: "InvalidOrderState", message: "Only accepted delivery orders can be queued for Porter." });
      return;
    }
    const job = await enqueuePorterJobForOrder(order);
    res.status(201).json({ job: publicJob(job), order: { _id: String(order._id), porterDispatch: porterDispatchSummary(job) } });
  } catch (error) {
    req.log.error({ err: error }, "Failed to queue Porter booking job");
    res.status(500).json({ error: "InternalError", message: "Failed to queue the Porter booking job." });
  }
});

adminRouter.post("/:id/retry", async (req: ScopedRequest, res) => {
  if (!canManageJobs(req)) {
    res.status(403).json({ error: "Forbidden", message: "Delivery job management is not available to delivery accounts." });
    return;
  }
  if (getDeliveryProvider() !== "porter") {
    res.status(409).json({ error: "ProviderMismatch", message: "Porter retries are disabled while Borzo is selected." });
    return;
  }
  try {
    const id = jobIdFromParam(req.params.id);
    if (!id) {
      res.status(400).json({ error: "ValidationError", message: "Invalid Porter job ID." });
      return;
    }
    const { jobs, orders } = await getPorterCollections();
    const existing = await jobs.findOne({ _id: id });
    if (!existing || !canAccessSubHub(req, String(existing.subHubId ?? ""))) {
      res.status(404).json({ error: "NotFound", message: "Porter job not found." });
      return;
    }
    if (existing.status !== "failed") {
      res.status(409).json({ error: "InvalidJobState", message: "Only failed Porter jobs can be retried." });
      return;
    }
    const orderId = jobIdFromParam(existing.orderObjectId);
    const order = orderId ? await orders.findOne({ _id: orderId, isDeleted: { $ne: true } }) : null;
    if (!order || order.status !== "confirmed" || order.deliveryType === "takeaway") {
      res.status(409).json({ error: "InvalidOrderState", message: "The accepted delivery order is no longer available for retry." });
      return;
    }
    const prepared = buildPorterPayloadFromOrder(order);
    const now = new Date();
    const update = prepared.valid
      ? {
          $set: {
            status: "queued",
            payload: prepared.payload,
            attempts: 0,
            errorMessage: "",
            log: [],
            startedAt: null,
            finishedAt: null,
            updatedAt: now,
          },
        }
      : {
          $set: {
            status: "failed",
            payload: null,
            errorMessage: prepared.errorMessage,
            updatedAt: now,
            finishedAt: now,
          },
        };
    await jobs.updateOne({ _id: id, status: "failed" }, update as any);
    const job = await jobs.findOne({ _id: id });
    if (job) await syncPorterJobToOrder(job);
    res.json({ job: job ? publicJob(job) : null, order: job ? { _id: String(order._id), porterDispatch: porterDispatchSummary(job) } : null });
  } catch (error) {
    req.log.error({ err: error }, "Failed to retry Porter booking job");
    res.status(500).json({ error: "InternalError", message: "Failed to retry the Porter booking job." });
  }
});

adminRouter.post("/:id/cancel", async (req: ScopedRequest, res) => {
  if (!canManageJobs(req)) {
    res.status(403).json({ error: "Forbidden", message: "Delivery job management is not available to delivery accounts." });
    return;
  }
  try {
    const id = jobIdFromParam(req.params.id);
    if (!id) {
      res.status(400).json({ error: "ValidationError", message: "Invalid Porter job ID." });
      return;
    }
    const { jobs } = await getPorterCollections();
    const existing = await jobs.findOne({ _id: id });
    if (!existing || !canAccessSubHub(req, String(existing.subHubId ?? ""))) {
      res.status(404).json({ error: "NotFound", message: "Porter job not found." });
      return;
    }
    if (existing.status !== "queued") {
      res.status(409).json({ error: "InvalidJobState", message: "Only queued Porter jobs can be cancelled." });
      return;
    }
    const now = new Date();
    await jobs.updateOne(
      { _id: id, status: "queued" },
      { $set: { status: "cancelled", finishedAt: now, updatedAt: now } },
    );
    const job = await jobs.findOne({ _id: id });
    if (job) await syncPorterJobToOrder(job);
    res.json({ job: job ? publicJob(job) : null, order: job ? { porterDispatch: porterDispatchSummary(job) } : null });
  } catch (error) {
    req.log.error({ err: error }, "Failed to cancel Porter booking job");
    res.status(500).json({ error: "InternalError", message: "Failed to cancel the Porter booking job." });
  }
});

adminRouter.post("/:id/booked", async (req: ScopedRequest, res) => {
  if (!canManageJobs(req)) {
    res.status(403).json({ error: "Forbidden", message: "Delivery job management is not available to delivery accounts." });
    return;
  }
  try {
    const id = jobIdFromParam(req.params.id);
    if (!id) {
      res.status(400).json({ error: "ValidationError", message: "Invalid Porter job ID." });
      return;
    }
    const { jobs } = await getPorterCollections();
    const existing = await jobs.findOne({ _id: id });
    if (!existing || !canAccessSubHub(req, String(existing.subHubId ?? ""))) {
      res.status(404).json({ error: "NotFound", message: "Porter job not found." });
      return;
    }
    if (existing.status !== "ready_for_review") {
      res.status(409).json({ error: "InvalidJobState", message: "Only a booking ready for review can be marked booked." });
      return;
    }
    const trackingReference = String(req.body?.trackingReference ?? "").trim().slice(0, 300);
    const now = new Date();
    await jobs.updateOne(
      { _id: id, status: "ready_for_review" },
      {
        $set: {
          status: "booked",
          trackingReference,
          finishedAt: now,
          updatedAt: now,
        },
      },
    );
    const job = await jobs.findOne({ _id: id });
    if (job) await syncPorterJobToOrder(job);
    res.json({ job: job ? publicJob(job) : null, order: job ? { porterDispatch: porterDispatchSummary(job) } : null });
  } catch (error) {
    req.log.error({ err: error }, "Failed to mark Porter booking as booked");
    res.status(500).json({ error: "InternalError", message: "Failed to update the Porter booking job." });
  }
});

workerRouter.use(requireWorkerToken as any);

workerRouter.get("/porter-jobs/next", async (req: any, res) => {
  try {
    if (getDeliveryProvider() !== "porter") {
      res.json({ job: null });
      return;
    }
    const { jobs } = await getPorterCollections();
    const now = new Date();
    const job = await jobs.findOneAndUpdate(
      { status: "queued", payload: { $ne: null } },
      {
        $set: { status: "running", startedAt: now, updatedAt: now, errorMessage: "" },
        $inc: { attempts: 1 },
      },
      { sort: { createdAt: 1 }, returnDocument: "after" },
    );
    if (!job) {
      res.json({ job: null });
      return;
    }
    const payloadCheck = validatePorterPayload(job.payload);
    if (!payloadCheck.valid) {
      const failedAt = new Date();
      await jobs.updateOne(
        { _id: job._id, status: "running" },
        {
          $set: {
            status: "failed",
            payload: null,
            errorMessage: payloadCheck.errorMessage,
            finishedAt: failedAt,
            updatedAt: failedAt,
          },
        },
      );
      const failedJob = await jobs.findOne({ _id: job._id });
      if (failedJob) await syncPorterJobToOrder(failedJob);
      res.json({ job: null });
      return;
    }
    await syncPorterJobToOrder(job);
    res.json({
      job: {
        id: String(job._id),
        orderId: String(job.orderId ?? ""),
        attempts: Number(job.attempts) || 0,
        payload: payloadCheck.payload,
      },
    });
  } catch (error) {
    req.log.error({ err: error }, "Porter worker could not claim a booking job");
    res.status(500).json({ error: "InternalError", message: "Could not claim the next Porter job." });
  }
});

workerRouter.post("/porter-jobs/:id/result", async (req: any, res) => {
  try {
    const id = jobIdFromParam(req.params.id);
    if (!id) {
      res.status(400).json({ error: "ValidationError", message: "Invalid Porter job ID." });
      return;
    }
    const status = String(req.body?.status ?? "");
    if (!VALID_WORKER_RESULTS.has(status)) {
      res.status(400).json({ error: "ValidationError", message: "Worker result must be ready_for_review or failed." });
      return;
    }
    const { jobs } = await getPorterCollections();
    const existing = await jobs.findOne({ _id: id, status: "running" });
    if (!existing) {
      res.status(409).json({ error: "InvalidJobState", message: "This job is no longer running." });
      return;
    }
    const now = new Date();
    const errorMessage = status === "failed"
      ? String(req.body?.errorMessage ?? "Porter automation failed.").trim().slice(0, 500)
      : "";
    const requestedAttempts = Number(req.body?.attempts);
    const attempts = Number.isFinite(requestedAttempts)
      ? Math.max(Number(existing.attempts) || 1, Math.min((Number(existing.attempts) || 1) + 1, requestedAttempts))
      : Number(existing.attempts) || 1;
    await jobs.updateOne(
      { _id: id, status: "running" },
      {
        $set: {
          status,
          errorMessage,
          attempts,
          log: safeLogLines(req.body?.log),
          payload: null,
          finishedAt: now,
          updatedAt: now,
        },
      },
    );
    const job = await jobs.findOne({ _id: id });
    if (job) await syncPorterJobToOrder(job);
    res.json({ accepted: true, status: job?.status });
  } catch (error) {
    req.log.error({ err: error }, "Porter worker could not report a booking result");
    res.status(500).json({ error: "InternalError", message: "Could not save the Porter job result." });
  }
});

export { adminRouter as porterJobsAdminRouter, workerRouter as porterJobsWorkerRouter };
