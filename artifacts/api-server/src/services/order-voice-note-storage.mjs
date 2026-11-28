import fs from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";

export const ORDER_VOICE_NOTE_DIRECTORY_SETTING_ID = "audio-recordings-directory";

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

export function normalizeOrderVoiceNotesDirectory(rawDirectory) {
  if (typeof rawDirectory !== "string") {
    throw new Error("Enter an absolute audio-recordings directory path on the VPS.");
  }

  const value = rawDirectory.trim();
  if (!value || value.includes("\0") || !path.isAbsolute(value)) {
    throw new Error("Enter an absolute audio-recordings directory path on the VPS.");
  }
  if (value.split(path.sep).includes("..")) {
    throw new Error("Directory paths cannot contain '..' path segments.");
  }

  const directory = path.resolve(value);
  if (directory === path.parse(directory).root) {
    throw new Error("The filesystem root cannot be used as an audio-recordings directory.");
  }
  return directory;
}

export async function ensureOrderVoiceNotesDirectory(rawDirectory) {
  const directory = normalizeOrderVoiceNotesDirectory(rawDirectory);
  await fs.mkdir(directory, { recursive: true });
  const stat = await fs.stat(directory);
  if (!stat.isDirectory()) {
    throw new Error("The configured audio-recordings path is not a directory.");
  }
  await fs.access(directory, constants.R_OK | constants.W_OK);
  return directory;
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

export async function listOrderVoiceNoteAudioRecordings(directory) {
  const normalizedDirectory = normalizeOrderVoiceNotesDirectory(directory);
  const entries = await fs.readdir(normalizedDirectory, { withFileTypes: true });
  const recordings = [];

  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const extension = path.extname(entry.name).toLowerCase();
    const id = path.basename(entry.name, extension);
    if (!ORDER_VOICE_NOTE_AUDIO_EXTENSIONS.has(extension) || !ORDER_VOICE_NOTE_ID_PATTERN.test(id)) continue;
    const stat = await fs.lstat(path.join(normalizedDirectory, entry.name));
    if (!stat.isFile() || stat.isSymbolicLink()) continue;
    recordings.push({
      voiceNoteId: id,
      filename: entry.name,
      size: stat.size,
      modifiedAt: stat.mtime.toISOString(),
    });
  }

  return recordings.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
}

export async function countOrderVoiceNoteAudioFiles(directory) {
  return (await listOrderVoiceNoteAudioRecordings(directory)).length;
}

export async function deleteOrderVoiceNoteFiles(voiceNoteId, directory = getOrderVoiceNotesDirectory()) {
  const files = await listOrderVoiceNoteFiles(voiceNoteId, directory);
  await Promise.all(files.map((fileName) => fs.unlink(path.join(directory, fileName))));
  return files;
}
