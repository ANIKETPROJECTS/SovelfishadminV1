import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  countOrderVoiceNoteAudioFiles,
  deleteOrderVoiceNoteFiles,
  ensureOrderVoiceNotesDirectory,
  listOrderVoiceNoteAudioRecordings,
  listOrderVoiceNoteFiles,
  normalizeOrderVoiceNotesDirectory,
} from "../src/services/order-voice-note-storage.mjs";

const voiceNoteId = "f9252577-6d6f-4754-8b4f-987af23348f8";
const otherVoiceNoteId = "c54b8ff0-90c0-4ba1-9dc5-3f53e7b266d6";

test("order voice-note cleanup removes the matching audio and JSON sidecar only", async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "order-voice-note-test-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));

  const audioPath = path.join(directory, `${voiceNoteId}.webm`);
  const metadataPath = path.join(directory, `${voiceNoteId}.json`);
  const otherAudioPath = path.join(directory, `${otherVoiceNoteId}.webm`);
  const unrelatedPath = path.join(directory, "keep.txt");
  await Promise.all([
    fs.writeFile(audioPath, "audio"),
    fs.writeFile(metadataPath, JSON.stringify({ mimeType: "audio/webm", attachedToOrder: true })),
    fs.writeFile(otherAudioPath, "other audio"),
    fs.writeFile(unrelatedPath, "keep"),
  ]);

  const deleted = await deleteOrderVoiceNoteFiles(voiceNoteId, directory);
  assert.deepEqual(new Set(deleted), new Set([`${voiceNoteId}.webm`, `${voiceNoteId}.json`]));
  await assert.rejects(fs.access(audioPath), { code: "ENOENT" });
  await assert.rejects(fs.access(metadataPath), { code: "ENOENT" });
  await fs.access(otherAudioPath);
  await fs.access(unrelatedPath);
});

test("voice-note file lookup rejects invalid IDs and missing storage", async () => {
  await assert.rejects(listOrderVoiceNoteFiles("../not-a-uuid", os.tmpdir()), /invalid order voice note ID/i);
  await assert.rejects(
    listOrderVoiceNoteFiles(voiceNoteId, path.join(os.tmpdir(), `missing-voice-notes-${Date.now()}`)),
    { code: "ENOENT" },
  );
});

test("audio directory setting requires a non-root absolute path without parent traversal", () => {
  assert.equal(
    normalizeOrderVoiceNotesDirectory("/var/www/uploads/order-voice-notes"),
    "/var/www/uploads/order-voice-notes",
  );
  assert.throws(() => normalizeOrderVoiceNotesDirectory("uploads/order-voice-notes"), /absolute/i);
  assert.throws(() => normalizeOrderVoiceNotesDirectory("/"), /filesystem root/i);
  assert.throws(() => normalizeOrderVoiceNotesDirectory("/var/www/../etc"), /cannot contain/i);
});

test("audio directory can be created and reports supported UUID recordings only", async (t) => {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), "audio-recordings-test-"));
  t.after(() => fs.rm(parent, { recursive: true, force: true }));
  const directory = path.join(parent, "new", "order-voice-notes");
  const createdDirectory = await ensureOrderVoiceNotesDirectory(directory);
  assert.equal(createdDirectory, directory);

  await Promise.all([
    fs.writeFile(path.join(directory, `${voiceNoteId}.webm`), "audio"),
    fs.writeFile(path.join(directory, `${otherVoiceNoteId}.mp3`), "audio"),
    fs.writeFile(path.join(directory, `${voiceNoteId}.json`), "{}"),
    fs.writeFile(path.join(directory, "not-a-uuid.webm"), "ignored"),
    fs.writeFile(path.join(directory, "notes.txt"), "ignored"),
  ]);

  const recordings = await listOrderVoiceNoteAudioRecordings(directory);
  assert.equal(await countOrderVoiceNoteAudioFiles(directory), 2);
  assert.deepEqual(
    new Set(recordings.map((recording) => recording.voiceNoteId)),
    new Set([voiceNoteId, otherVoiceNoteId]),
  );
  assert.ok(recordings.every((recording) => recording.size === 5 && recording.modifiedAt));
});
