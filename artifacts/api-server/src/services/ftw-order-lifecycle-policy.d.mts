export const FTW_PENDING_PAYMENT_TIMEOUT_MS: number;
export const FTW_FAILED_PAYMENT_GRACE_MS: number;
export function isFtwOrderId(value: unknown): boolean;
export function getFtwPaymentCleanupDeadline(order: any): number | null;
export function canAcceptFtwPaymentResult(order: any, result: unknown, now?: number): boolean;
export function getFtwPaymentCleanupReason(order: any, now?: number): "payment_failed" | "payment_timeout" | null;
export function ftwWalletRefundIdempotencyKey(orderId: unknown): string;
