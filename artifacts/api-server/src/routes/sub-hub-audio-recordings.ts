import { Router, type IRouter } from "express";
import { SubHub } from "../db/models/sub-hub.js";
import { getSubHubDbConnection } from "../db/sub-hub-connections.js";
import { requireAuth } from "../middlewares/auth.js";
import { loadScope, type ScopedRequest } from "../middlewares/scope.js";
import {
  ensureOrderVoiceNotesDirectory,
  listOrderVoiceNoteAudioRecordings,
  ORDER_VOICE_NOTE_DIRECTORY_SETTING_ID,
} from "../services/order-voice-note-storage.mjs";
import { getConfiguredAudioRecordingsDirectory } from "../services/sub-hub-audio-recordings.js";

const router: IRouter = Router({ mergeParams: true });
router.use(requireAuth as any);
router.use(loadScope as any);

async function getSubHubAudioContext(req: ScopedRequest, res: any) {
  const subHub = await SubHub.findById(String(req.params.id));
  if (!subHub) {
    res.status(404).json({ error: "NotFound", message: "Sub hub not found" });
    return null;
  }

  const scope = req.scope;
  if (scope && !scope.isMaster) {
    const subHubId = String(subHub._id);
    const superHubId = subHub.superHubId ? String(subHub.superHubId) : "";
    if (!scope.subHubIds.includes(subHubId) && !(superHubId && scope.superHubIds.includes(superHubId))) {
      res.status(404).json({ error: "NotFound", message: "Sub hub not found" });
      return null;
    }
  }

  if (!subHub.dbName) {
    res.status(400).json({ error: "NoDB", message: "This sub hub has no database linked." });
    return null;
  }
  const connection = await getSubHubDbConnection(subHub.dbName);
  if (!connection.db) throw new Error("Sub-hub database is unavailable");
  return { db: connection.db, subHubId: String(subHub._id) };
}

function requireMasterAdmin(req: ScopedRequest, res: any): boolean {
  if (req.admin?.role !== "master_admin") {
    res.status(403).json({ error: "Forbidden", message: "Only a Master Admin can change the audio-recordings directory." });
    return false;
  }
  return true;
}

async function listRecordingsForSubHub(subHubId: string, directory: string, req: ScopedRequest) {
  const recordings = await listOrderVoiceNoteAudioRecordings(directory);
  if (recordings.length === 0) return [];

  const connection = await getSubHubDbConnection("orders");
  if (!connection.db) throw new Error("Orders database is unavailable");
  const query: Record<string, unknown> = {
    subHubId,
    voiceNoteId: { $in: recordings.map((recording) => recording.voiceNoteId) },
  };
  if (req.scope && !req.scope.isMaster && req.scope.role === "delivery_person") {
    query.assignedDeliveryPersonId = String(req.admin?.adminId ?? "");
  }
  const orders = await connection.db.collection("orders").find(query, {
    projection: {
      voiceNoteId: 1,
      orderId: 1,
      customerName: 1,
      phone: 1,
      status: 1,
      createdAt: 1,
      deliveryDate: 1,
    },
  }).toArray();
  const ordersByVoiceNoteId = new Map(
    orders.map((order: any) => [String(order.voiceNoteId ?? ""), order]),
  );

  return recordings.map((recording) => {
    const order: any = ordersByVoiceNoteId.get(recording.voiceNoteId);
    return {
      ...recording,
      order: order ? {
        orderId: String(order.orderId ?? order._id ?? ""),
        customerName: String(order.customerName ?? ""),
        phone: String(order.phone ?? ""),
        status: String(order.status ?? ""),
        createdAt: order.createdAt ?? null,
        deliveryDate: order.deliveryDate ?? null,
      } : null,
    };
  });
}

router.get("/", async (req: ScopedRequest, res) => {
  try {
    const ctx = await getSubHubAudioContext(req, res);
    if (!ctx) return;
    const directory = await getConfiguredAudioRecordingsDirectory(ctx.db);
    const recordings = directory ? await listRecordingsForSubHub(ctx.subHubId, directory, req) : [];
    res.json({ directory, total: recordings.length, recordings });
  } catch (err: any) {
    req.log.error({ err }, "Failed to read audio-recordings directory");
    res.status(500).json({ error: "StorageError", message: err.message || "Could not read the configured audio-recordings directory." });
  }
});

router.put("/directory", async (req: ScopedRequest, res) => {
  if (!requireMasterAdmin(req, res)) return;
  try {
    const ctx = await getSubHubAudioContext(req, res);
    if (!ctx) return;
    const rawDirectory = String(req.body?.directory ?? "").trim();
    const settings = ctx.db.collection("menu_settings");

    if (!rawDirectory) {
      await settings.deleteOne({ _id: ORDER_VOICE_NOTE_DIRECTORY_SETTING_ID as any });
      res.json({ directory: "", total: 0, recordings: [] });
      return;
    }

    const directory = await ensureOrderVoiceNotesDirectory(rawDirectory);
    await settings.updateOne(
      { _id: ORDER_VOICE_NOTE_DIRECTORY_SETTING_ID as any },
      { $set: { directory, updatedAt: new Date(), updatedBy: req.admin?.adminId ?? "" } },
      { upsert: true },
    );
    const recordings = await listRecordingsForSubHub(ctx.subHubId, directory, req);
    res.json({ directory, total: recordings.length, recordings });
  } catch (err: any) {
    req.log.error({ err }, "Failed to save audio-recordings directory");
    res.status(400).json({ error: "DirectoryError", message: err.message || "Could not use this directory. Check the path and VPS permissions." });
  }
});

export default router;
