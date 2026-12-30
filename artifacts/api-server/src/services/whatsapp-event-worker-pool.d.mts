export type WhatsAppInboundEvent = { sender?: unknown; [key: string]: unknown };

export function runWhatsAppEventWorkerPool(options: {
  claimNext: (activeSenders: string[]) => Promise<WhatsAppInboundEvent | null>;
  processEvent: (event: WhatsAppInboundEvent) => Promise<void>;
  maxEvents?: number;
  concurrency?: number;
}): Promise<number>;
