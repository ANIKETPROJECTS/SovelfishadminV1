import { Router } from "express";
import fs from "node:fs";
import path from "node:path";
import { getSubHubDbConnection } from "../db/sub-hub-connections.js";
import { requireAuth } from "../middlewares/auth.js";
import { loadScope, type ScopedRequest } from "../middlewares/scope.js";

const router = Router();
router.use(requireAuth as any);
router.use(loadScope as any);

const VOICE_NOTE_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const AUDIO_EXTENSIONS = new Set([".aac", ".m4a", ".mp3", ".ogg", ".opus", ".wav", ".webm"]);

router.get("/:voiceNoteId", async (req: ScopedRequest, res) => {
  const voiceNoteId = String(req.params.voiceNoteId ?? "");
  if (!VOICE_NOTE_ID_PATTERN.test(voiceNoteId)) {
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

    const voiceNotesDir = path.resolve(
      process.env.ORDER_VOICE_NOTES_DIR?.trim()
        || path.join(process.cwd(), "uploads", "order-voice-notes"),
    );
    const matchingFile = (await fs.promises.readdir(voiceNotesDir).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return [];
      throw error;
    })).find((fileName) => {
      const extension = path.extname(fileName).toLowerCase();
      return path.basename(fileName, extension).toLowerCase() === voiceNoteId.toLowerCase()
        && AUDIO_EXTENSIONS.has(extension);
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
