export const ORDER_VOICE_NOTE_ID_PATTERN: RegExp;
export const ORDER_VOICE_NOTE_AUDIO_EXTENSIONS: Set<string>;
export function getOrderVoiceNotesDirectory(): string;
export function listOrderVoiceNoteFiles(voiceNoteId: unknown, directory?: string): Promise<string[]>;
export function deleteOrderVoiceNoteFiles(voiceNoteId: unknown, directory?: string): Promise<string[]>;
