export const ORDER_VOICE_NOTE_DIRECTORY_SETTING_ID: string;
export const ORDER_VOICE_NOTE_ID_PATTERN: RegExp;
export const ORDER_VOICE_NOTE_AUDIO_EXTENSIONS: Set<string>;
export function getOrderVoiceNotesDirectory(): string;
export function normalizeOrderVoiceNotesDirectory(rawDirectory: unknown): string;
export function ensureOrderVoiceNotesDirectory(rawDirectory: unknown): Promise<string>;
export function listOrderVoiceNoteFiles(voiceNoteId: unknown, directory?: string): Promise<string[]>;
export function listOrderVoiceNoteAudioRecordings(directory: string): Promise<Array<{
  voiceNoteId: string;
  filename: string;
  size: number;
  modifiedAt: string;
}>>;
export function countOrderVoiceNoteAudioFiles(directory: string): Promise<number>;
export function deleteOrderVoiceNoteFiles(voiceNoteId: unknown, directory?: string): Promise<string[]>;
