import fs from "node:fs/promises";
import path from "node:path";

export const ORDER_VOICE_NOTE_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const ORDER_VOICE_NOTE_AUDIO_EXTENSIONS = new Set([
  ".aac",
  ".m4a",
  ".mp3",
  ".ogg",
  ".opus",
  ".wav",
  ".webm",
]);

export function getOrderVoiceNotesDirectory() {
  return path.resolve(
    process.env.ORDER_VOICE_NOTES_DIR?.trim()
      || path.join(process.cwd(), "uploads", "order-voice-notes"),
  );
}

export async function listOrderVoiceNoteFiles(voiceNoteId, directory = getOrderVoiceNotesDirectory()) {
  const id = String(voiceNoteId ?? "").trim();
  if (!ORDER_VOICE_NOTE_ID_PATTERN.test(id)) {
    throw new Error("Invalid order voice note ID");
  }

  const entries = await fs.readdir(directory, { withFileTypes: true });
  return entries
    .filter((entry) => {
      if (!entry.isFile()) return false;
      const extension = path.extname(entry.name).toLowerCase();
      const isVoiceNoteFile = extension === ".json" || ORDER_VOICE_NOTE_AUDIO_EXTENSIONS.has(extension);
      return isVoiceNoteFile
        && path.basename(entry.name, extension).toLowerCase() === id.toLowerCase();
    })
    .map((entry) => entry.name);
}

export async function deleteOrderVoiceNoteFiles(voiceNoteId, directory = getOrderVoiceNotesDirectory()) {
  const files = await listOrderVoiceNoteFiles(voiceNoteId, directory);
  await Promise.all(files.map((fileName) => fs.unlink(path.join(directory, fileName))));
  return files;
}
