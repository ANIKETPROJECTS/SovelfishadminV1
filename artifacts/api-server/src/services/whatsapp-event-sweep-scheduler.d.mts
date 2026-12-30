export function createWhatsAppEventSweepScheduler(options: {
  sweepBatch: () => Promise<number>;
  batchLimit: number;
  schedule?: (callback: () => void) => unknown;
  onError?: (error: unknown) => void;
}): { request: () => void };
