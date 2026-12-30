const BASE_RETRY_DELAY_MS = 2_000;
const MAX_RETRY_DELAY_MS = 15_000;

export function getWhatsAppEventRetryDelayMs(attempts) {
  const attempt = Math.max(1, Math.trunc(Number(attempts) || 1));
  return Math.min(MAX_RETRY_DELAY_MS, BASE_RETRY_DELAY_MS * 2 ** Math.min(attempt - 1, 3));
}
