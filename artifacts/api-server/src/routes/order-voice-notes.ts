import { Router } from "express";
import path from "node:path";
import { getSubHubDbConnection } from "../db/sub-hub-connections.js";
import { requireAuth } from "../middlewares/auth.js";
import { loadScope, type ScopedRequest } from "../middlewares/scope.js";
import {
  listOrderVoiceNoteFiles,
  ORDER_VOICE_NOTE_AUDIO_EXTENSIONS,
  ORDER_VOICE_NOTE_ID_PATTERN,
} from "../services/order-voice-note-storage.mjs";
import { getOrderVoiceNotesDirectoryForSubHub } from "../services/sub-hub-audio-recordings.js";

const router = Router();
router.use(requireAuth as any);
router.use(loadScope as any);

router.get("/:voiceNoteId", async (req: ScopedRequest, res) => {
  const voiceNoteId = String(req.params.voiceNoteId ?? "");
  if (!ORDER_VOICE_NOTE_ID_PATTERN.test(voiceNoteId)) {
    res.status(404).json({ error: "NotFound", message: "Voice note not found" });
    return;
  }

  try {
    const scope = req.scope;
    if (!scope) {
      res.status(403).json({ error: "Forbidden", message: "Order access is unavailable" });
      return;
    }

    const orderScope: Record<string, unknown> = {};
    if (!scope.isMaster) {
      if (scope.role === "delivery_person") {
        orderScope.assignedDeliveryPersonId = String(req.admin?.adminId ?? "");
      } else if (scope.subHubIds.length > 0) {
        orderScope.subHubId = { $in: scope.subHubIds };
      } else {
        res.status(404).json({ error: "NotFound", message: "Voice note not found" });
        return;
      }
    }

    const connection = await getSubHubDbConnection("orders");
    const ordersDb = connection.db;
    if (!ordersDb) throw new Error("Orders database is unavailable");
    const order = await ordersDb.collection("orders").findOne({
      ...orderScope,
      voiceNoteId,
    });
    if (!order) {
      res.status(404).json({ error: "NotFound", message: "Voice note not found" });
      return;
    }

    const voiceNotesDir = await getOrderVoiceNotesDirectoryForSubHub(order.subHubId);
    const files = await listOrderVoiceNoteFiles(voiceNoteId, voiceNotesDir).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return [];
      throw error;
    });
    const matchingFile = files.find((fileName) => {
      const extension = path.extname(fileName).toLowerCase();
      return ORDER_VOICE_NOTE_AUDIO_EXTENSIONS.has(extension);
    });

    if (!matchingFile) {
      res.status(404).json({ error: "NotFound", message: "Voice recording is unavailable" });
      return;
    }

    res.setHeader("Content-Disposition", "inline");
    res.setHeader("X-Voice-Note-Extension", path.extname(matchingFile).toLowerCase());
    res.sendFile(matchingFile, { root: voiceNotesDir }, (error) => {
      if (error && !res.headersSent) {
        req.log.error({ err: error, voiceNoteId }, "Failed to serve order voice note");
        res.status(500).json({ error: "InternalError", message: "Could not load voice recording" });
      }
    });
  } catch (error) {
    req.log.error({ err: error, voiceNoteId }, "Failed to load order voice note");
    res.status(500).json({ error: "InternalError", message: "Could not load voice recording" });
  }
});

export default router;
