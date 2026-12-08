import { Router, type NextFunction, type Response } from "express";
import mongoose from "mongoose";
import { createHash, timingSafeEqual } from "node:crypto";
import { requireAuth, requireMasterAdmin } from "../middlewares/auth.js";
import { loadScope, type ScopedRequest } from "../middlewares/scope.js";
import {
  enqueuePorterJobForOrder,
  enqueuePorterJobForOrders,
  getPorterCollections,
  getDeliveryProvider,
  porterDispatchSummary,
  resetPorterJobForPendingOrder,
  syncPorterJobToOrder,
} from "../services/porter-jobs.js";
import {
  buildPorterPayloadFromOrder,
  buildPorterPayloadFromOrders,
  validatePorterJobPayload,
} from "../services/porter-job-payload.mjs";
import { isFutureNextDayOrder, isFuturePreorderOrder } from "../lib/next-day-order.mjs";
import { isFtwPaymentOnHold } from "../services/ftw-order-lifecycle.js";
import { sendOrderConfirmed } from "../services/whatsapp.js";
import { logger, porterLogger } from "../lib/logger.js";

const adminRouter = Router();
const workerRouter = Router();
const VALID_WORKER_RESULTS = new Set(["ready_for_review", "failed"]);
const VALID_SETUP_RESULTS = new Set(["succeeded", "failed", "cancelled"]);
const ACTIVE_JOB_STATUSES = ["queued", "running", "ready_for_review"];
const PORTER_SETUP_ID = "scrcpy";
const PORTER_WORKER_PROTOCOL_VERSION = "porter-multistop-v1";

adminRouter.use(requireAuth as any);
adminRouter.use(loadScope as any);

function porterRequestLogger(req: any) {
  return porterLogger.child({ serverRequestId: req.id });
}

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

function isValidScrcpyFolderPath(value: unknown): value is string {
  const folderPath = String(value ?? "").trim();
  return folderPath.length <= 260 && /^[A-Za-z]:\\[^\r\n<>:"|?*]+$/.test(folderPath);
}

function publicJob(job: any) {
  return {
    id: String(job?._id ?? ""),
    orderId: String(job?.orderId ?? ""),
    orderCount: Array.isArray(job?.orderObjectIds) ? job.orderObjectIds.length : 1,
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

function porterPayloadDiagnostics(payload: any) {
  const isMerged = Array.isArray(payload?.Stops);
  const stops = isMerged ? payload.Stops : [payload];
  return {
    shape: isMerged ? "Stops[]" : "single",
    stopCount: stops.length,
    stops: stops.map((stop: any, index: number) => {
      const latitude = Number(stop?.Lat);
      const longitude = Number(stop?.Lng);
      const hasLatitude = stop?.Lat !== undefined && stop?.Lat !== null && String(stop.Lat).trim() !== "";
      const hasLongitude = stop?.Lng !== undefined && stop?.Lng !== null && String(stop.Lng).trim() !== "";
      return {
        stop: index + 1,
        hasLatitude,
        hasLongitude,
        coordinatesValid: hasLatitude && hasLongitude &&
          Number.isFinite(latitude) && latitude >= -90 && latitude <= 90 &&
          Number.isFinite(longitude) && longitude >= -180 && longitude <= 180,
      };
    }),
  };
}

function porterOrderRefs(job: any): string[] {
  if (Array.isArray(job?.orderIds)) return job.orderIds.map(String).filter(Boolean).slice(0, 20);
  return String(job?.orderId ?? "").split(",").map((value) => value.trim()).filter(Boolean).slice(0, 20);
}

function redactPorterText(value: unknown, payload: any): string {
  let text = String(value ?? "");
  const stops = Array.isArray(payload?.Stops) ? payload.Stops : [payload];
  for (const stop of stops) {
    for (const sensitive of [stop?.Lat, stop?.Lng, stop?.House, stop?.RName, stop?.RPhone]) {
      const secret = String(sensitive ?? "");
      if (secret) text = text.split(secret).join("[redacted]");
    }
  }
  return text;
}

function safeLogLines(value: unknown, payload?: any): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .slice(-50)
    .map((line) => redactPorterText(String(line ?? "").slice(0, 1200), payload))
    .filter(Boolean);
}

function porterClientTraceId(req: any): string | undefined {
  const value = String(req.headers?.["x-porter-trace-id"] ?? "").trim();
  return /^[a-zA-Z0-9-]{16,80}$/.test(value) ? value : undefined;
}

function safePorterWorkerVersion(value: unknown): string {
  const text = String(value ?? "").trim();
  return /^[a-zA-Z0-9._-]{1,80}$/.test(text) ? text : "missing";
}

function safePorterWorkerInstanceId(value: unknown): string {
  const text = String(value ?? "").trim();
  return /^[a-zA-Z0-9-]{16,80}$/.test(text) ? text : "missing";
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

adminRouter.get("/setup", requireMasterAdmin as any, async (req: ScopedRequest, res) => {
  try {
    const { setupSettings, setupCommands } = await getPorterCollections();
    const [settings, latestCommand] = await Promise.all([
      setupSettings.findOne({ _id: PORTER_SETUP_ID as any }),
      setupCommands.findOne({}, { sort: { createdAt: -1 } }),
    ]);
    const workerLastSeen = settings?.workerLastSeen ?? null;
    const workerOnline = workerLastSeen instanceof Date &&
      Date.now() - workerLastSeen.getTime() < 15_000;
    const launcherLastSeen = settings?.launcherLastSeen ?? null;
    const launcherOnline = launcherLastSeen instanceof Date &&
      Date.now() - launcherLastSeen.getTime() < 15_000;
    res.json({
      folderPath: String(settings?.folderPath ?? ""),
      workerFolderPath: String(settings?.workerFolderPath ?? ""),
      autoBookingEnabled: settings?.autoBookingEnabled !== false,
      workerOnline,
      scrcpyActive: workerOnline && settings?.scrcpyActive === true,
      phoneConnected: workerOnline && settings?.phoneConnected === true,
      desiredWorkerRunning: settings?.desiredWorkerRunning === true,
      automationQueuePaused: settings?.automationQueuePaused === true,
      automationActive: settings?.automationActive === true,
      workerSupportsScriptCancel: settings?.workerSupportsScriptCancel === true,
      launcherOnline,
      launcherLastSeen,
      launcherMessage: String(settings?.launcherMessage ?? ""),
      workerLastSeen,
      latestCommand: latestCommand ? {
        id: String(latestCommand._id),
        type: String(latestCommand.type ?? ""),
        status: String(latestCommand.status ?? ""),
        message: String(latestCommand.message ?? ""),
        cancelRequested: latestCommand.cancelRequested === true,
        createdAt: latestCommand.createdAt ?? null,
        updatedAt: latestCommand.updatedAt ?? null,
      } : null,
    });
  } catch (error) {
    porterRequestLogger(req).error({ err: error }, "Failed to read Porter setup");
    res.status(500).json({ error: "InternalError", message: "Failed to read Porter setup." });
  }
});

adminRouter.post("/setup/auto-booking", requireMasterAdmin as any, async (req: ScopedRequest, res) => {
  if (typeof req.body?.enabled !== "boolean") {
    res.status(400).json({
      error: "ValidationError",
      message: "Choose whether automatic Porter booking should be enabled.",
    });
    return;
  }
  try {
    const { setupSettings } = await getPorterCollections();
    await setupSettings.updateOne(
      { _id: PORTER_SETUP_ID as any },
      {
        $set: {
          autoBookingEnabled: req.body.enabled,
          updatedAt: new Date(),
          updatedBy: req.admin?.email ?? "",
        },
      },
      { upsert: true },
    );
    res.json({ autoBookingEnabled: req.body.enabled });
  } catch (error) {
    porterRequestLogger(req).error({ err: error }, "Failed to update automatic Porter booking setting");
    res.status(500).json({ error: "InternalError", message: "Could not update the automatic Porter booking setting." });
  }
});

adminRouter.post("/setup/folder", requireMasterAdmin as any, async (req: ScopedRequest, res) => {
  const folderPath = String(req.body?.folderPath ?? "").trim();
  if (!isValidScrcpyFolderPath(folderPath)) {
    res.status(400).json({
      error: "ValidationError",
      message: "Enter a full Windows folder path, such as C:\\Tools\\scrcpy-win64-v5.0.1.",
    });
    return;
  }
  try {
    const { setupSettings, setupCommands } = await getPorterCollections();
    const [activeCommand, settings] = await Promise.all([
      setupCommands.findOne({ status: { $in: ["queued", "running"] } }),
      setupSettings.findOne({ _id: PORTER_SETUP_ID as any }),
    ]);
    if (activeCommand || settings?.desiredWorkerRunning === true) {
      res.status(409).json({
        error: "SetupCommandActive",
        message: "Stop the current connection before changing the saved scrcpy folder.",
      });
      return;
    }
    await setupSettings.updateOne(
      { _id: PORTER_SETUP_ID as any },
      {
        $set: {
          folderPath,
          folderPathCleared: false,
          updatedAt: new Date(),
          updatedBy: req.admin?.email ?? "",
        },
      },
      { upsert: true },
    );
    res.json({ folderPath });
  } catch (error) {
    porterRequestLogger(req).error({ err: error }, "Failed to save Porter scrcpy folder");
    res.status(500).json({ error: "InternalError", message: "Failed to save the scrcpy folder location." });
  }
});

adminRouter.delete("/setup/folder", requireMasterAdmin as any, async (req: ScopedRequest, res) => {
  try {
    const { setupSettings, setupCommands } = await getPorterCollections();
    const [activeCommand, settings] = await Promise.all([
      setupCommands.findOne({ status: { $in: ["queued", "running"] } }),
      setupSettings.findOne({ _id: PORTER_SETUP_ID as any }),
    ]);
    if (activeCommand || settings?.desiredWorkerRunning === true) {
      res.status(409).json({
        error: "SetupCommandActive",
        message: "Stop the current connection before clearing the saved scrcpy folder.",
      });
      return;
    }
    await setupSettings.updateOne(
      { _id: PORTER_SETUP_ID as any },
      {
        $set: {
          folderPath: "",
          folderPathCleared: true,
          updatedAt: new Date(),
          updatedBy: req.admin?.email ?? "",
        },
      },
      { upsert: true },
    );
    res.json({ folderPath: "" });
  } catch (error) {
    porterRequestLogger(req).error({ err: error }, "Failed to clear Porter scrcpy folder");
    res.status(500).json({ error: "InternalError", message: "Failed to clear the saved folder location." });
  }
});

adminRouter.post("/setup/worker-folder", requireMasterAdmin as any, async (req: ScopedRequest, res) => {
  const workerFolderPath = String(req.body?.workerFolderPath ?? "").trim();
  if (!isValidScrcpyFolderPath(workerFolderPath)) {
    res.status(400).json({
      error: "ValidationError",
      message: "Enter the full Windows Tools folder path containing worker.mjs, such as C:\\Tools.",
    });
    return;
  }
  try {
    const { setupSettings, setupCommands } = await getPorterCollections();
    const [activeCommand, settings] = await Promise.all([
      setupCommands.findOne({ status: { $in: ["queued", "running"] } }),
      setupSettings.findOne({ _id: PORTER_SETUP_ID as any }),
    ]);
    if (activeCommand || settings?.desiredWorkerRunning === true) {
      res.status(409).json({
        error: "SetupCommandActive",
        message: "Stop the current connection before changing the Tools folder.",
      });
      return;
    }
    await setupSettings.updateOne(
      { _id: PORTER_SETUP_ID as any },
      {
        $set: {
          workerFolderPath,
          workerFolderCleared: false,
          updatedAt: new Date(),
          updatedBy: req.admin?.email ?? "",
        },
      },
      { upsert: true },
    );
    res.json({ workerFolderPath });
  } catch (error) {
    porterRequestLogger(req).error({ err: error }, "Failed to save Porter worker Tools folder");
    res.status(500).json({ error: "InternalError", message: "Failed to save the Tools folder location." });
  }
});

adminRouter.delete("/setup/worker-folder", requireMasterAdmin as any, async (req: ScopedRequest, res) => {
  try {
    const { setupSettings, setupCommands } = await getPorterCollections();
    const [settings, activeCommand] = await Promise.all([
      setupSettings.findOne({ _id: PORTER_SETUP_ID as any }),
      setupCommands.findOne({ status: { $in: ["queued", "running"] } }),
    ]);
    if (activeCommand || settings?.desiredWorkerRunning === true) {
      res.status(409).json({
        error: "WorkerActive",
        message: "Stop the current connection before clearing the Tools folder.",
      });
      return;
    }
    await setupSettings.updateOne(
      { _id: PORTER_SETUP_ID as any },
      {
        $set: {
          workerFolderPath: "",
          workerFolderCleared: true,
          updatedAt: new Date(),
          updatedBy: req.admin?.email ?? "",
        },
      },
      { upsert: true },
    );
    res.json({ workerFolderPath: "" });
  } catch (error) {
    porterRequestLogger(req).error({ err: error }, "Failed to clear Porter worker Tools folder");
    res.status(500).json({ error: "InternalError", message: "Failed to clear the Tools folder location." });
  }
});

adminRouter.post("/setup/connect", requireMasterAdmin as any, async (req: ScopedRequest, res) => {
  const folderPath = String(req.body?.folderPath ?? "").trim();
  if (!isValidScrcpyFolderPath(folderPath)) {
    res.status(400).json({
      error: "ValidationError",
      message: "Enter a full Windows folder path, such as C:\\Tools\\scrcpy-win64-v5.0.1.",
    });
    return;
  }
  try {
    const { setupSettings, setupCommands } = await getPorterCollections();
    const activeCommand = await setupCommands.findOne({ status: { $in: ["queued", "running"] } });
    if (activeCommand) {
      res.status(409).json({
        error: "SetupCommandActive",
        message: "A mobile connection request is already queued or running.",
      });
      return;
    }
    const currentSetup = await setupSettings.findOne({ _id: PORTER_SETUP_ID as any });
    if (!String(currentSetup?.workerFolderPath ?? "").trim() || currentSetup?.workerFolderCleared === true) {
      res.status(400).json({
        error: "WorkerFolderRequired",
        message: "Save the Tools folder containing worker.mjs before connecting.",
      });
      return;
    }
    const launcherLastSeen = currentSetup?.launcherLastSeen;
    const launcherOnline = launcherLastSeen instanceof Date &&
      Date.now() - launcherLastSeen.getTime() < 15_000;
    if (!launcherOnline) {
      res.status(409).json({
        error: "LauncherOffline",
        message: "Start the Porter launcher on the Windows PC before connecting.",
      });
      return;
    }
    const workerLastSeen = currentSetup?.workerLastSeen;
    if (
      currentSetup?.scrcpyActive === true &&
      workerLastSeen instanceof Date &&
      Date.now() - workerLastSeen.getTime() < 15_000
    ) {
      res.status(409).json({
        error: "ScrcpyAlreadyRunning",
        message: "scrcpy is already connected. Stop the current connection before starting another.",
      });
      return;
    }
    const now = new Date();
    await setupSettings.updateOne(
      { _id: PORTER_SETUP_ID as any },
      {
        $set: {
          folderPath,
          folderPathCleared: false,
          desiredWorkerRunning: true,
          forceTerminateWorker: false,
          automationQueuePaused: false,
          automationActive: false,
          updatedAt: now,
          updatedBy: req.admin?.email ?? "",
        },
        $unset: { activeAutomationJobId: "" },
      },
      { upsert: true },
    );
    const command = {
      type: "connect_mobile",
      folderPath,
      status: "queued",
      message: "Waiting for the Windows Porter worker.",
      createdAt: now,
      updatedAt: now,
      startedAt: null,
      finishedAt: null,
    };
    const inserted = await setupCommands.insertOne(command);
    res.status(201).json({
      command: { id: String(inserted.insertedId), status: command.status, message: command.message },
      folderPath,
    });
  } catch (error) {
    porterRequestLogger(req).error({ err: error }, "Failed to queue Porter mobile connection");
    res.status(500).json({ error: "InternalError", message: "Failed to queue the mobile connection request." });
  }
});

adminRouter.post("/setup/resume", requireMasterAdmin as any, async (_req: ScopedRequest, res) => {
  try {
    const { setupSettings } = await getPorterCollections();
    const settings = await setupSettings.findOne({ _id: PORTER_SETUP_ID as any });
    const workerLastSeen = settings?.workerLastSeen;
    const workerOnline = workerLastSeen instanceof Date &&
      Date.now() - workerLastSeen.getTime() < 15_000;
    if (
      !workerOnline ||
      settings?.desiredWorkerRunning !== true ||
      settings?.scrcpyActive !== true ||
      settings?.phoneConnected !== true ||
      settings?.automationActive === true ||
      Boolean(settings?.activeAutomationJobId)
    ) {
      res.status(409).json({
        error: settings?.automationActive === true || settings?.activeAutomationJobId
          ? "AutomationStillRunning"
          : "WorkerOffline",
        message: settings?.automationActive === true || settings?.activeAutomationJobId
          ? "Wait for the current phone automation to stop before resuming the queue."
          : "Keep the Windows worker and phone connected before resuming the Porter queue.",
      });
      return;
    }
    if (settings?.workerSupportsScriptCancel !== true) {
      res.status(409).json({
        error: "WorkerUpdateRequired",
        message: "Update workers/porter/worker.mjs on the Windows PC before resuming the queue.",
      });
      return;
    }
    await setupSettings.updateOne(
      { _id: PORTER_SETUP_ID as any, automationQueuePaused: true },
      { $set: { automationQueuePaused: false, updatedAt: new Date() } },
    );
    res.json({ resumed: true, automationQueuePaused: false });
  } catch (error) {
    porterRequestLogger(_req).error({ err: error }, "Failed to resume the Porter queue");
    res.status(500).json({ error: "InternalError", message: "Could not resume the Porter queue." });
  }
});

adminRouter.post("/setup/cancel", requireMasterAdmin as any, async (req: ScopedRequest, res) => {
  try {
    const { setupCommands, setupSettings } = await getPorterCollections();
    const command = await setupCommands.findOne(
      { type: "connect_mobile", status: { $in: ["queued", "running"] } },
      { sort: { createdAt: -1 } },
    );
    if (!command) {
      const settings = await setupSettings.findOne({ _id: PORTER_SETUP_ID as any });
      res.status(409).json({
        error: "NoConnectionAttempt",
        message: settings?.scrcpyActive === true
          ? "The connection already started. Use Stop connection instead."
          : "There is no connection attempt to stop.",
      });
      return;
    }

    const now = new Date();
    if (command.status === "queued") {
      const cancelled = await setupCommands.updateOne(
        { _id: command._id, status: "queued" },
        {
          $set: {
            status: "cancelled",
            cancelRequested: true,
            message: "Connection attempt stopped before the worker started it.",
            updatedAt: now,
            finishedAt: now,
          },
        },
      );
      if (cancelled.matchedCount > 0) {
        await setupSettings.updateOne(
          { _id: PORTER_SETUP_ID as any },
          {
            $set: { desiredWorkerRunning: false, scrcpyActive: false, phoneConnected: false, automationQueuePaused: false, automationActive: false },
            $unset: { activeAutomationJobId: "" },
          },
        );
        res.json({ status: "cancelled", message: "Connection attempt cancelled." });
        return;
      }
    }

    const runningCommand = await setupCommands.findOne({ _id: command._id, status: "running" });
    if (!runningCommand) {
      res.status(409).json({
        error: "ConnectionAlreadyFinished",
        message: "The connection already finished. Use Stop connection if it is active.",
      });
      return;
    }
    await setupCommands.updateOne(
      { _id: runningCommand._id, status: "running" },
      {
        $set: {
          cancelRequested: true,
          message: "Stop requested. Waiting for the Windows worker to cancel the attempt.",
          updatedAt: now,
        },
      },
    );
    res.json({
      status: "running",
      message: "Stop requested. The Windows worker is cancelling the connection attempt.",
    });
  } catch (error) {
    porterRequestLogger(req).error({ err: error }, "Failed to cancel Porter connection attempt");
    res.status(500).json({ error: "InternalError", message: "Failed to stop the connection attempt." });
  }
});

adminRouter.post("/setup/reset", requireMasterAdmin as any, async (req: ScopedRequest, res) => {
  try {
    const { setupCommands, setupSettings } = await getPorterCollections();
    const now = new Date();
    const cancelled = await setupCommands.updateMany(
      {
        type: { $in: ["connect_mobile", "disconnect_mobile"] },
        status: { $in: ["queued", "running"] },
      },
      {
        $set: {
          status: "cancelled",
          cancelRequested: true,
          message: "Connection state reset by an administrator.",
          updatedAt: now,
          finishedAt: now,
        },
      },
    );
    await setupSettings.updateOne(
      { _id: PORTER_SETUP_ID as any },
      {
        $set: {
          desiredWorkerRunning: false,
          scrcpyActive: false,
          phoneConnected: false,
          automationQueuePaused: false,
          automationActive: false,
          updatedAt: now,
          updatedBy: req.admin?.email ?? "",
        },
        $unset: { activeAutomationJobId: "" },
      },
      { upsert: true },
    );
    porterRequestLogger(req).info({
      cancelledCommandCount: cancelled.modifiedCount,
    }, "Porter connection state reset");
    res.json({
      reset: true,
      cancelledCommandCount: cancelled.modifiedCount,
      message: "Connection state reset. The worker will stop on its next check.",
    });
  } catch (error) {
    porterRequestLogger(req).error({ err: error }, "Failed to reset Porter connection state");
    res.status(500).json({ error: "InternalError", message: "Could not reset the Porter connection state." });
  }
});

adminRouter.post("/setup/disconnect", requireMasterAdmin as any, async (req: ScopedRequest, res) => {
  try {
    const { setupSettings, setupCommands } = await getPorterCollections();
    const [settings, activeCommand] = await Promise.all([
      setupSettings.findOne({ _id: PORTER_SETUP_ID as any }),
      setupCommands.findOne({ status: { $in: ["queued", "running"] } }),
    ]);
    if (activeCommand) {
      res.status(409).json({
        error: "SetupCommandActive",
        message: "Wait for the current mobile connection request to finish before stopping it.",
      });
      return;
    }
    const workerLastSeen = settings?.workerLastSeen;
    const workerOnline = workerLastSeen instanceof Date &&
      Date.now() - workerLastSeen.getTime() < 15_000;
    const launcherLastSeen = settings?.launcherLastSeen;
    const launcherOnline = launcherLastSeen instanceof Date &&
      Date.now() - launcherLastSeen.getTime() < 15_000;
    if (!launcherOnline && !workerOnline) {
      res.status(409).json({
        error: "WorkerOffline",
        message: "The Windows Porter worker or launcher must be online to stop the connection.",
      });
      return;
    }
    if (settings?.scrcpyActive !== true && settings?.desiredWorkerRunning !== true) {
      res.status(409).json({
        error: "ScrcpyNotRunning",
        message: "There is no active connection or worker to stop.",
      });
      return;
    }
    const now = new Date();
    const command = {
      type: "disconnect_mobile",
      status: "queued",
      message: "Waiting for the Windows worker to stop scrcpy.",
      createdAt: now,
      updatedAt: now,
      startedAt: null,
      finishedAt: null,
    };
    const inserted = await setupCommands.insertOne(command);
    await setupSettings.updateOne(
      { _id: PORTER_SETUP_ID as any },
      {
        $set: { desiredWorkerRunning: false, automationQueuePaused: false, automationActive: false, updatedAt: now },
        $unset: { activeAutomationJobId: "" },
      },
    );
    res.status(201).json({
      command: { id: String(inserted.insertedId), status: command.status, message: command.message },
    });
  } catch (error) {
    porterRequestLogger(req).error({ err: error }, "Failed to queue Porter mobile disconnection");
    res.status(500).json({ error: "InternalError", message: "Failed to queue the stop request." });
  }
});

adminRouter.get("/", async (req: ScopedRequest, res) => {
  if (!canManageJobs(req)) {
    res.status(403).json({ error: "Forbidden", message: "Delivery job management is not available to delivery accounts." });
    return;
  }
  try {
    const { jobs } = await getPorterCollections();
    const filter: Record<string, any> = { mergedIntoJobId: { $exists: false } };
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
        orderObjectIds: 1,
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
    porterRequestLogger(req).error({ err: error }, "Failed to list Porter booking jobs");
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
    porterRequestLogger(req).error({ err: error }, "Failed to queue Porter booking job");
    res.status(500).json({ error: "InternalError", message: "Failed to queue the Porter booking job." });
  }
});

adminRouter.post("/merge", async (req: ScopedRequest, res) => {
  if (!canManageJobs(req)) {
    res.status(403).json({ error: "Forbidden", message: "Delivery job management is not available to delivery accounts." });
    return;
  }
  if (getDeliveryProvider() !== "porter") {
    res.status(409).json({ error: "ProviderMismatch", message: "Porter merge is disabled while Borzo is selected." });
    return;
  }
  const clientTraceId = porterClientTraceId(req);
  let selectedCount = 0;
  let orderRefs: string[] = [];
  try {
    const requestedIds = Array.isArray(req.body?.orderIds)
      ? req.body.orderIds.map((id: unknown) => String(id ?? "").trim()).filter(Boolean)
      : [];
    selectedCount = requestedIds.length;
    if (requestedIds.length < 2) {
      res.status(400).json({ error: "ValidationError", message: "Select at least two orders for a merged Porter booking." });
      return;
    }
    if (new Set(requestedIds).size !== requestedIds.length) {
      res.status(400).json({ error: "ValidationError", message: "The selected order list contains duplicates." });
      return;
    }
    const objectIds = requestedIds.map((id: string) => jobIdFromParam(id));
    if (objectIds.some((id: any) => !id)) {
      res.status(400).json({ error: "ValidationError", message: "One or more selected order IDs are invalid." });
      return;
    }

    const { orders } = await getPorterCollections();
    const foundOrders = await orders.find({
      _id: { $in: objectIds },
      isDeleted: { $ne: true },
    }).toArray();
    const foundById = new Map(foundOrders.map((order: any) => [String(order._id), order]));
    const selectedOrders = objectIds.map((id: any) => foundById.get(String(id))).filter(Boolean) as any[];
    orderRefs = selectedOrders.map((order) => String(order.orderId ?? order._id)).slice(0, 20);
    if (selectedOrders.length !== requestedIds.length) {
      res.status(404).json({ error: "NotFound", message: "One or more selected orders were not found." });
      return;
    }
    if (selectedOrders.some((order) => !canAccessSubHub(req, String(order.subHubId ?? "")))) {
      res.status(403).json({ error: "Forbidden", message: "One or more selected orders are outside your hub access." });
      return;
    }

    const dateKey = (value: unknown) => {
      if (value instanceof Date) return value.toISOString().slice(0, 10);
      return String(value ?? "").trim().slice(0, 10);
    };
    const groupKey = (order: any) => [
      String(order?.subHubId ?? "").trim(),
      dateKey(order?.deliveryDate),
      String(order?.scheduleType ?? "instant").trim().toLowerCase(),
      String(order?.timeslotStart ?? "").trim().toLowerCase(),
      String(order?.timeslotEnd ?? "").trim().toLowerCase(),
    ].join("|");
    const firstGroup = groupKey(selectedOrders[0]);
    if (!selectedOrders[0]?.subHubId || !dateKey(selectedOrders[0]?.deliveryDate) ||
      selectedOrders.some((order) => groupKey(order) !== firstGroup)) {
      res.status(400).json({
        error: "ValidationError",
        message: "All selected orders must share the same sub-hub, delivery date, and delivery window.",
      });
      return;
    }

    const notReady = selectedOrders.find((order) => {
      const orderNumber = String(order?.orderId ?? order?._id);
      if (String(order?.status ?? "").toLowerCase() !== "pending") return `${orderNumber} is not pending.`;
      if (String(order?.deliveryType ?? "delivery").toLowerCase() !== "delivery") {
        return `${orderNumber} is not a delivery order.`;
      }
      if (isFutureNextDayOrder(order) || isFuturePreorderOrder(order)) {
        return `${orderNumber} is scheduled for a future day and cannot be merged yet.`;
      }
      if (isFtwPaymentOnHold(order)) return `${orderNumber} is still on payment hold.`;
      return "";
    });
    if (notReady) {
      res.status(409).json({ error: "OrderNotEligible", message: notReady });
      return;
    }

    const job = await enqueuePorterJobForOrders(selectedOrders);
    const payloadDiagnostics = porterPayloadDiagnostics(job.payload);
    porterRequestLogger(req).info({
      clientTraceId,
      jobId: String(job._id ?? ""),
      orderRefs,
      selectedCount: requestedIds.length,
      payloadShape: payloadDiagnostics.shape,
      payloadStopCount: payloadDiagnostics.stopCount,
      stopCoordinates: payloadDiagnostics.stops,
    }, "Porter merge queued");
    res.status(201).json({
      job: publicJob(job),
      orders: selectedOrders.map((order) => ({
        _id: String(order._id),
        porterDispatch: porterDispatchSummary(job),
      })),
    });
    for (const order of selectedOrders) {
      void sendOrderConfirmed({ ...order, status: "confirmed" }, logger).catch((error) => {
        porterRequestLogger(req).warn({ err: error, orderId: String(order.orderId ?? order._id) }, "Could not send merged Porter order confirmation");
      });
    }
  } catch (error: any) {
    if (error?.code === "PORTER_BATCH_CONFLICT") {
      porterRequestLogger(req).warn({
        clientTraceId,
        selectedCount,
        orderRefs,
        errorCode: String(error.code),
        reason: String(error.message ?? "").slice(0, 300),
      }, "Porter merge rejected");
      res.status(409).json({ error: "MergeConflict", message: error.message });
      return;
    }
    if (error?.code === "PORTER_BATCH_INVALID") {
      porterRequestLogger(req).warn({
        clientTraceId,
        selectedCount,
        orderRefs,
        errorCode: String(error.code),
        reason: String(error.message ?? "").slice(0, 300),
      }, "Porter merge payload rejected");
      res.status(400).json({ error: "ValidationError", message: error.message });
      return;
    }
    porterRequestLogger(req).error({
      err: error,
      clientTraceId,
      selectedCount,
      orderRefs,
    }, "Failed to queue a merged Porter booking");
    res.status(500).json({ error: "InternalError", message: "Failed to queue the merged Porter booking." });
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
    const orderIds = Array.isArray(existing.orderObjectIds) && existing.orderObjectIds.length > 1
      ? existing.orderObjectIds
          .map((value: unknown) => jobIdFromParam(value))
          .filter((value: mongoose.Types.ObjectId | null): value is mongoose.Types.ObjectId => value !== null)
      : [jobIdFromParam(existing.orderObjectId)]
          .filter((value: mongoose.Types.ObjectId | null): value is mongoose.Types.ObjectId => value !== null);
    const foundOrdersForRetry = await orders.find({
      _id: { $in: orderIds },
      isDeleted: { $ne: true },
      status: "confirmed",
      deliveryType: { $ne: "takeaway" },
    }).toArray();
    const retryOrdersById = new Map(foundOrdersForRetry.map((order: any) => [String(order._id), order]));
    const ordersForRetry = orderIds.map((orderId: any) => retryOrdersById.get(String(orderId))).filter(Boolean) as any[];
    if (ordersForRetry.length !== orderIds.length) {
      res.status(409).json({ error: "InvalidOrderState", message: "One or more accepted delivery orders are no longer available for retry." });
      return;
    }
    const prepared = orderIds.length > 1
      ? buildPorterPayloadFromOrders(ordersForRetry)
      : buildPorterPayloadFromOrder(ordersForRetry[0]);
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
    res.json({
      job: job ? publicJob(job) : null,
      order: job ? { _id: String(ordersForRetry[0]._id), porterDispatch: porterDispatchSummary(job) } : null,
    });
  } catch (error) {
    porterRequestLogger(req).error({ err: error }, "Failed to retry Porter booking job");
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
    const { jobs, setupSettings } = await getPorterCollections();
    const existing = await jobs.findOne({ _id: id });
    if (!existing || !canAccessSubHub(req, String(existing.subHubId ?? ""))) {
      res.status(404).json({ error: "NotFound", message: "Porter job not found." });
      return;
    }
    if (!["queued", "running"].includes(String(existing.status))) {
      res.status(409).json({ error: "InvalidJobState", message: "Only queued or running Porter jobs can be stopped." });
      return;
    }

    const stoppingRunningWorker = existing.status === "running";
    if (stoppingRunningWorker) {
      if (!req.scope?.isMaster) {
        res.status(403).json({ error: "Forbidden", message: "Only a Master Admin can stop a running Porter automation." });
        return;
      }
      const settings = await setupSettings.findOne({ _id: PORTER_SETUP_ID as any });
      const workerLastSeen = settings?.workerLastSeen;
      const workerOnline = workerLastSeen instanceof Date &&
        Date.now() - workerLastSeen.getTime() < 15_000;
      if (!workerOnline || settings?.workerSupportsScriptCancel !== true) {
        res.status(409).json({
          error: "WorkerUpdateRequired",
          message: workerOnline
            ? "Update workers/porter/worker.mjs on the Windows PC and restart it before stopping a running job safely."
            : "The Windows worker is offline, so the current automation cannot be stopped safely.",
        });
        return;
      }
      if (settings?.automationActive !== true || settings?.activeAutomationJobId !== String(id)) {
        res.status(409).json({
          error: "WorkerStateMismatch",
          message: "The Windows worker does not confirm that this job is its active automation. Keep the phone connected and refresh the Porter status before retrying.",
        });
        return;
      }
    }

    const primaryOrderObjectId = String(
      existing.orderObjectId ??
      (Array.isArray(existing.orderObjectIds) ? existing.orderObjectIds[0] : "") ??
      "",
    );
    if (!mongoose.isValidObjectId(primaryOrderObjectId)) {
      res.status(409).json({ error: "InvalidJobState", message: "The Porter job has no valid order to return to Pending." });
      return;
    }

    const reset = await resetPorterJobForPendingOrder(primaryOrderObjectId, {
      forceRunning: stoppingRunningWorker,
      expectedJobId: String(id),
      preserveConnection: stoppingRunningWorker,
    });
    if (!reset.ok) {
      res.status(409).json({ error: "InvalidJobState", message: reset.message });
      return;
    }

    const job = await jobs.findOne({ _id: id });
    res.json({
      job: job ? publicJob(job) : null,
      order: { status: "pending", porterDispatch: null },
      affectedOrderCount: reset.affectedOrderObjectIds?.length ?? 1,
      workerStopRequested: reset.workerStopRequested === true,
      automationCancelRequested: reset.automationCancelRequested === true,
    });
  } catch (error) {
    porterRequestLogger(req).error({ err: error }, "Failed to cancel Porter booking job");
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
    porterRequestLogger(req).error({ err: error }, "Failed to mark Porter booking as booked");
    res.status(500).json({ error: "InternalError", message: "Failed to update the Porter booking job." });
  }
});

workerRouter.use(requireWorkerToken as any);

workerRouter.post("/porter-launcher/heartbeat", async (req: any, res) => {
  const localToolsFolder = String(req.body?.toolsFolder ?? "").trim();
  const launcherMessage = String(req.body?.launcherMessage ?? "").trim().slice(0, 300);
  const workerRunningReported = typeof req.body?.workerRunning === "boolean";
  const workerRunning = req.body?.workerRunning === true;
  if (localToolsFolder && !isValidScrcpyFolderPath(localToolsFolder)) {
    res.status(400).json({ error: "ValidationError", message: "The launcher reported an invalid Tools folder." });
    return;
  }
  try {
    const { setupSettings, setupCommands } = await getPorterCollections();
    await setupSettings.updateOne(
      { _id: PORTER_SETUP_ID as any },
      { $set: { launcherLastSeen: new Date(), launcherMessage, launcherWorkerRunning: workerRunning } },
      { upsert: true },
    );
    if (localToolsFolder) {
      await setupSettings.updateOne(
        {
          _id: PORTER_SETUP_ID as any,
          workerFolderCleared: { $ne: true },
          $or: [{ workerFolderPath: { $exists: false } }, { workerFolderPath: "" }],
        },
        { $set: { workerFolderPath: localToolsFolder } },
      );
    }
    const settings = await setupSettings.findOne({ _id: PORTER_SETUP_ID as any });
    let forceTerminateWorker = settings?.forceTerminateWorker === true;
    if (forceTerminateWorker && workerRunningReported && !workerRunning) {
      await setupSettings.updateOne(
        { _id: PORTER_SETUP_ID as any, forceTerminateWorker: true },
        { $set: { forceTerminateWorker: false } },
      );
      forceTerminateWorker = false;
    }
    if (settings?.desiredWorkerRunning !== true) {
      const stopCommand = await setupCommands.findOne({
        type: "disconnect_mobile",
        status: { $in: ["queued", "running"] },
      });
      const stopRequestedAt = stopCommand?.createdAt instanceof Date ? stopCommand.createdAt.getTime() : 0;
      const workerLastSeen = settings?.workerLastSeen;
      const workerIsStale = !(workerLastSeen instanceof Date) || Date.now() - workerLastSeen.getTime() > 15_000;
      const launcherConfirmedStopped = workerRunningReported && !workerRunning;
      const legacyLauncherStopExpired = !workerRunningReported &&
        stopRequestedAt > 0 &&
        Date.now() - stopRequestedAt > 40_000 &&
        workerIsStale;
      if (stopCommand && (launcherConfirmedStopped || legacyLauncherStopExpired)) {
        const now = new Date();
        await setupCommands.updateOne(
          { _id: stopCommand._id, status: { $in: ["queued", "running"] } },
          {
            $set: {
              status: "succeeded",
              message: launcherConfirmedStopped
                ? "The launcher confirmed that the worker and scrcpy have stopped."
                : "The worker stopped responding and its shutdown timeout expired.",
              updatedAt: now,
              finishedAt: now,
            },
          },
        );
        await setupSettings.updateOne(
          { _id: PORTER_SETUP_ID as any },
          { $set: { scrcpyActive: false, phoneConnected: false, desiredWorkerRunning: false } },
        );
      }
    }
    res.json({
      toolsFolder: String(settings?.workerFolderPath ?? ""),
      toolsFolderCleared: settings?.workerFolderCleared === true,
      shouldRunWorker: settings?.desiredWorkerRunning === true,
      forceTerminateWorker,
    });
  } catch (error) {
    porterRequestLogger(req).error({ err: error }, "Porter launcher heartbeat failed");
    res.status(500).json({ error: "InternalError", message: "Could not update launcher status." });
  }
});

workerRouter.get("/porter-setup/worker-state", async (req: any, res) => {
  try {
    const { setupSettings } = await getPorterCollections();
    const settings = await setupSettings.findOne({ _id: PORTER_SETUP_ID as any });
    res.json({
      shouldRunWorker: settings?.desiredWorkerRunning === true,
      automationQueuePaused: settings?.automationQueuePaused === true,
    });
  } catch (error) {
    porterRequestLogger(req).error({ err: error }, "Porter worker could not read its requested state");
    res.status(500).json({ error: "InternalError", message: "Could not read the requested worker state." });
  }
});

workerRouter.get("/porter-jobs/:id/cancel-status", async (req: any, res) => {
  try {
    const id = jobIdFromParam(req.params.id);
    if (!id) {
      res.status(400).json({ error: "ValidationError", message: "Invalid Porter job ID." });
      return;
    }
    const { jobs } = await getPorterCollections();
    const job = await jobs.findOne({ _id: id }, { projection: { status: 1 } });
    res.json({ cancelRequested: !job || job.status === "cancelled" });
  } catch (error) {
    porterRequestLogger(req).error({ err: error }, "Porter worker could not read its cancellation state");
    res.status(500).json({ error: "InternalError", message: "Could not read the job cancellation state." });
  }
});

workerRouter.post("/porter-setup/heartbeat", async (req: any, res) => {
  const localFolder = String(req.body?.folderPath ?? "").trim();
  if (localFolder && !isValidScrcpyFolderPath(localFolder)) {
    res.status(400).json({ error: "ValidationError", message: "The worker reported an invalid scrcpy folder path." });
    return;
  }
  try {
    const { setupSettings } = await getPorterCollections();
    const now = new Date();
    const reportedScrcpyActive = req.body?.scrcpyActive === true;
    const reportedPhoneConnected = req.body?.phoneConnected === true;
    const workerSupportsScriptCancel = req.body?.supportsScriptCancel === true;
    const activeUpdate = await setupSettings.updateOne(
      { _id: PORTER_SETUP_ID as any, desiredWorkerRunning: true },
      {
        $set: {
          workerLastSeen: now,
          scrcpyActive: reportedScrcpyActive,
          phoneConnected: reportedPhoneConnected,
          workerSupportsScriptCancel,
        },
      },
    );
    if (activeUpdate.matchedCount === 0) {
      await setupSettings.updateOne(
        { _id: PORTER_SETUP_ID as any, desiredWorkerRunning: { $ne: true } },
        {
          $set: {
            workerLastSeen: now,
            scrcpyActive: false,
            phoneConnected: false,
            workerSupportsScriptCancel: false,
            automationQueuePaused: false,
          },
        },
      );
    }
    if (localFolder) {
      await setupSettings.updateOne(
        {
          _id: PORTER_SETUP_ID as any,
          folderPathCleared: { $ne: true },
          $or: [{ folderPath: { $exists: false } }, { folderPath: "" }],
        },
        { $set: { folderPath: localFolder } },
      );
    }
    const settings = await setupSettings.findOne({ _id: PORTER_SETUP_ID as any });
    res.json({
      folderPath: String(settings?.folderPath ?? ""),
      folderPathCleared: settings?.folderPathCleared === true,
      automationQueuePaused: settings?.automationQueuePaused === true,
    });
  } catch (error) {
    porterRequestLogger(req).error({ err: error }, "Porter worker heartbeat failed");
    res.status(500).json({ error: "InternalError", message: "Could not update Porter worker status." });
  }
});

workerRouter.get("/porter-setup/commands/next", async (req: any, res) => {
  try {
    const { setupCommands } = await getPorterCollections();
    const now = new Date();
    const command = await setupCommands.findOneAndUpdate(
      { status: "queued", type: { $in: ["connect_mobile", "disconnect_mobile"] } },
      {
        $set: {
          status: "running",
          startedAt: now,
          updatedAt: now,
          message: "Processing the mobile connection request on the Windows PC.",
        },
      },
      { sort: { createdAt: 1 }, returnDocument: "after" },
    );
    if (!command) {
      res.json({ command: null });
      return;
    }
    res.json({
      command: {
        id: String(command._id),
        type: String(command.type ?? ""),
        folderPath: String(command.folderPath ?? ""),
      },
    });
  } catch (error) {
    porterRequestLogger(req).error({ err: error }, "Porter worker could not claim a setup command");
    res.status(500).json({ error: "InternalError", message: "Could not claim the Porter setup command." });
  }
});

workerRouter.get("/porter-setup/commands/:id/cancel-status", async (req: any, res) => {
  const id = jobIdFromParam(req.params.id);
  if (!id) {
    res.status(400).json({ error: "ValidationError", message: "Invalid Porter setup command ID." });
    return;
  }
  try {
    const { setupCommands, setupSettings } = await getPorterCollections();
    const command = await setupCommands.findOne({ _id: id });
    if (!command) {
      res.status(404).json({ error: "NotFound", message: "Porter setup command not found." });
      return;
    }
    await setupSettings.updateOne(
      { _id: PORTER_SETUP_ID as any },
      { $set: { workerLastSeen: new Date() } },
    );
    res.json({
      status: String(command.status ?? ""),
      cancelRequested: command.cancelRequested === true || command.status === "cancelled",
    });
  } catch (error) {
    porterRequestLogger(req).error({ err: error }, "Porter worker could not check cancellation state");
    res.status(500).json({ error: "InternalError", message: "Could not check the connection cancellation status." });
  }
});

workerRouter.post("/porter-setup/commands/:id/result", async (req: any, res) => {
  const id = jobIdFromParam(req.params.id);
  if (!id) {
    res.status(400).json({ error: "ValidationError", message: "Invalid Porter setup command ID." });
    return;
  }
  const status = String(req.body?.status ?? "");
  if (!VALID_SETUP_RESULTS.has(status)) {
    res.status(400).json({ error: "ValidationError", message: "Setup result must be succeeded, failed, or cancelled." });
    return;
  }
  try {
    const { setupSettings, setupCommands } = await getPorterCollections();
    const now = new Date();
    const submittedMessage = String(req.body?.message ?? "").trim().slice(0, 300);
    const command = await setupCommands.findOne({ _id: id, status: "running" });
    if (!command) {
      res.status(409).json({ error: "InvalidCommandState", message: "This setup command is no longer running." });
      return;
    }
    const finalStatus = command.type === "connect_mobile" &&
      command.cancelRequested === true &&
      status === "succeeded"
      ? "cancelled"
      : status;
    const message = finalStatus === "cancelled" && status === "succeeded"
      ? "Connection attempt cancelled. You can try again."
      : submittedMessage;
    const result = await setupCommands.updateOne(
      { _id: id, status: "running" },
      { $set: { status: finalStatus, message, updatedAt: now, finishedAt: now } },
    );
    if (result.matchedCount === 0) {
      res.status(409).json({ error: "InvalidCommandState", message: "This setup command is no longer running." });
      return;
    }
    if (command.type === "disconnect_mobile" && finalStatus === "succeeded") {
      await setupSettings.updateOne(
        { _id: PORTER_SETUP_ID as any },
        { $set: { scrcpyActive: false, phoneConnected: false, desiredWorkerRunning: false, automationQueuePaused: false } },
      );
    } else if (command.type === "connect_mobile") {
      await setupSettings.updateOne(
        { _id: PORTER_SETUP_ID as any },
        {
          $set: {
            scrcpyActive: finalStatus === "succeeded",
            phoneConnected: finalStatus === "succeeded",
            desiredWorkerRunning: finalStatus === "succeeded",
          },
        },
      );
    }
    res.json({ accepted: true, status: finalStatus });
  } catch (error) {
    porterRequestLogger(req).error({ err: error }, "Porter worker could not report setup result");
    res.status(500).json({ error: "InternalError", message: "Could not save the Porter setup result." });
  }
});

workerRouter.get("/porter-jobs/next", async (req: any, res) => {
  try {
    if (getDeliveryProvider() !== "porter") {
      res.json({ job: null });
      return;
    }
    const { jobs, setupSettings } = await getPorterCollections();
    const headerWorkerVersion = String(req.headers?.["x-porter-worker-version"] ?? "").trim();
    const queryWorkerVersion = String(req.query?.workerVersion ?? "").trim();
    const workerVersion = safePorterWorkerVersion(queryWorkerVersion || headerWorkerVersion);
    const workerVersionSource = queryWorkerVersion
      ? "query"
      : headerWorkerVersion
        ? "header"
        : "missing";
    const workerInstanceId = safePorterWorkerInstanceId(
      req.query?.workerInstanceId ?? req.headers?.["x-porter-worker-instance"],
    );
    const claimFilter: Record<string, any> = {
      status: "queued",
      payload: { $ne: null },
    };
    if (workerVersion !== PORTER_WORKER_PROTOCOL_VERSION) {
      claimFilter.$expr = {
        $lte: [
          {
            $size: {
              $cond: [
                { $isArray: "$orderObjectIds" },
                "$orderObjectIds",
                [],
              ],
            },
          },
          1,
        ],
      };
    }
    const now = new Date();
    const job = await jobs.findOneAndUpdate(
      claimFilter,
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
    const expectedStopCount = Array.isArray(job.orderObjectIds) && job.orderObjectIds.length > 0
      ? job.orderObjectIds.length
      : 1;
    const payloadDiagnostics = porterPayloadDiagnostics(job.payload);
    if (expectedStopCount > 1 && workerVersion !== PORTER_WORKER_PROTOCOL_VERSION) {
      const failedAt = new Date();
      const errorMessage =
        "The connected Windows Porter worker needs an update to support merged bookings. Update workers/porter/worker.mjs and restart the worker.";
      porterRequestLogger(req).error({
        jobId: String(job._id),
        orderRefs: porterOrderRefs(job),
        workerVersion,
        workerVersionSource,
        workerInstanceId,
        requiredWorkerVersion: PORTER_WORKER_PROTOCOL_VERSION,
        expectedStopCount,
        payloadShape: payloadDiagnostics.shape,
        payloadStopCount: payloadDiagnostics.stopCount,
      }, "Porter worker update required for merged booking");
      await jobs.updateOne(
        { _id: job._id, status: "running" },
        {
          $set: {
            status: "failed",
            payload: null,
            errorMessage,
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
    const payloadCheck = validatePorterJobPayload(job.payload, expectedStopCount);
    if (!payloadCheck.valid) {
      porterRequestLogger(req).error({
        jobId: String(job._id),
        orderRefs: porterOrderRefs(job),
        workerVersion,
        workerVersionSource,
        workerInstanceId,
        expectedStopCount,
        payloadShape: payloadDiagnostics.shape,
        payloadStopCount: payloadDiagnostics.stopCount,
        stopCoordinates: payloadDiagnostics.stops,
        reason: payloadCheck.errorMessage,
      }, "Porter job payload rejected before phone worker claim");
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
    const validatedPayloadDiagnostics = porterPayloadDiagnostics(payloadCheck.payload);
    porterRequestLogger(req).info({
      jobId: String(job._id),
      orderRefs: porterOrderRefs(job),
      workerVersion,
      workerVersionSource,
      workerInstanceId,
      expectedStopCount,
      payloadShape: validatedPayloadDiagnostics.shape,
      payloadStopCount: validatedPayloadDiagnostics.stopCount,
      stopCoordinates: validatedPayloadDiagnostics.stops,
    }, "Porter job claimed by phone worker");
    await setupSettings.updateOne(
      { _id: PORTER_SETUP_ID as any },
      {
        $set: {
          automationActive: true,
          activeAutomationJobId: String(job._id),
        },
      },
    );
    await syncPorterJobToOrder(job);
    res.json({
      job: {
        id: String(job._id),
        orderId: String(job.orderId ?? ""),
        orderCount: expectedStopCount,
        attempts: Number(job.attempts) || 0,
        payload: payloadCheck.payload,
      },
    });
  } catch (error) {
    porterRequestLogger(req).error({ err: error }, "Porter worker could not claim a booking job");
    res.status(500).json({ error: "InternalError", message: "Could not claim the next Porter job." });
  }
});

workerRouter.post("/porter-jobs/:id/cancel-ack", async (req: any, res) => {
  try {
    const id = jobIdFromParam(req.params.id);
    if (!id) {
      res.status(400).json({ error: "ValidationError", message: "Invalid Porter job ID." });
      return;
    }
    const { jobs, setupSettings } = await getPorterCollections();
    const job = await jobs.findOne({ _id: id, status: "cancelled" }, { projection: { _id: 1 } });
    if (!job) {
      res.status(409).json({ error: "InvalidJobState", message: "This Porter job was not cancelled." });
      return;
    }
    const acknowledged = await setupSettings.updateOne(
      { _id: PORTER_SETUP_ID as any, activeAutomationJobId: String(id) },
      {
        $set: { automationActive: false, automationQueuePaused: false, updatedAt: new Date() },
        $unset: { activeAutomationJobId: "" },
      },
    );
    if (acknowledged.matchedCount === 0) {
      res.status(409).json({
        error: "InvalidAutomationState",
        message: "The active Porter job does not match this cancellation.",
      });
      return;
    }
    res.json({ acknowledged: true });
  } catch (error) {
    porterRequestLogger(req).error({ err: error }, "Porter worker could not acknowledge a stopped automation");
    res.status(500).json({ error: "InternalError", message: "Could not acknowledge the stopped automation." });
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
    const { jobs, setupSettings } = await getPorterCollections();
    const existing = await jobs.findOne({ _id: id, status: "running" });
    if (!existing) {
      res.status(409).json({ error: "InvalidJobState", message: "This job is no longer running." });
      return;
    }
    const now = new Date();
    const errorMessage = status === "failed"
      ? redactPorterText(String(req.body?.errorMessage ?? "Porter automation failed.").trim().slice(0, 500), existing.payload)
      : "";
    const diagnosticLog = safeLogLines(req.body?.log, existing.payload);
    const workerVersion = safePorterWorkerVersion(req.body?.workerVersion);
    const workerInstanceId = safePorterWorkerInstanceId(req.body?.workerInstanceId);
    const failureStage = String(req.body?.failureStage ?? "").trim().slice(0, 80) || undefined;
    const reportedPayloadDiagnostics = req.body?.payloadDiagnostics &&
      typeof req.body.payloadDiagnostics === "object"
      ? {
          payloadShape: String(req.body.payloadDiagnostics.payloadShape ?? "").slice(0, 40),
          payloadStopCount: Number(req.body.payloadDiagnostics.payloadStopCount) || 0,
          stopCoordinates: Array.isArray(req.body.payloadDiagnostics.stopCoordinates)
            ? req.body.payloadDiagnostics.stopCoordinates.slice(0, 20).map((stop: any) => ({
                stop: Number(stop?.stop) || 0,
                hasLatitude: stop?.hasLatitude === true,
                hasLongitude: stop?.hasLongitude === true,
                coordinatesValid: stop?.coordinatesValid === true,
              }))
            : [],
        }
      : undefined;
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
          log: diagnosticLog,
          payload: null,
          finishedAt: now,
          updatedAt: now,
        },
      },
    );
    await setupSettings.updateOne(
      { _id: PORTER_SETUP_ID as any, activeAutomationJobId: String(id) },
      {
        $set: { automationActive: false, updatedAt: now },
        $unset: { activeAutomationJobId: "" },
      },
    );
    const job = await jobs.findOne({ _id: id });
    if (job) await syncPorterJobToOrder(job);
    const resultLogFields = {
      jobId: String(existing._id),
      orderRefs: porterOrderRefs(existing),
      status,
      attempts,
      workerVersion,
      workerInstanceId,
      failureStage,
      workerPayloadDiagnostics: reportedPayloadDiagnostics,
      diagnosticLineCount: diagnosticLog.length,
      ...(status === "failed" ? {
        errorMessage,
        diagnosticTail: diagnosticLog.slice(-8),
      } : {}),
    };
    if (status === "failed") {
      porterRequestLogger(req).warn(resultLogFields, "Porter phone worker reported a failed booking");
    } else {
      porterRequestLogger(req).info(resultLogFields, "Porter phone worker reached review screen");
    }
    res.json({ accepted: true, status: job?.status });
  } catch (error) {
    porterRequestLogger(req).error({ err: error }, "Porter worker could not report a booking result");
    res.status(500).json({ error: "InternalError", message: "Could not save the Porter job result." });
  }
});

export { adminRouter as porterJobsAdminRouter, workerRouter as porterJobsWorkerRouter };
