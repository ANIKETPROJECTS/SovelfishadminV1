import { SubHub } from "../db/models/sub-hub.js";
import { getSubHubDbConnection } from "../db/sub-hub-connections.js";
import {
  getOrderVoiceNotesDirectory,
  normalizeOrderVoiceNotesDirectory,
  ORDER_VOICE_NOTE_DIRECTORY_SETTING_ID,
} from "./order-voice-note-storage.mjs";

export async function getConfiguredAudioRecordingsDirectory(db: any): Promise<string> {
  const setting = await db.collection("menu_settings").findOne({
    _id: ORDER_VOICE_NOTE_DIRECTORY_SETTING_ID as any,
  });
  const directory = typeof setting?.directory === "string" ? setting.directory.trim() : "";
  return directory ? normalizeOrderVoiceNotesDirectory(directory) : "";
}

export async function getOrderVoiceNotesDirectoryForSubHub(subHubId: unknown): Promise<string> {
  const id = String(subHubId ?? "").trim();
  if (!/^[0-9a-f]{24}$/i.test(id)) return getOrderVoiceNotesDirectory();

  const subHub = await SubHub.findById(id).select("dbName").lean() as { dbName?: string } | null;
  if (!subHub?.dbName) return getOrderVoiceNotesDirectory();

  const connection = await getSubHubDbConnection(String(subHub.dbName));
  if (!connection.db) throw new Error("Sub-hub database is unavailable");
  return await getConfiguredAudioRecordingsDirectory(connection.db) || getOrderVoiceNotesDirectory();
}
