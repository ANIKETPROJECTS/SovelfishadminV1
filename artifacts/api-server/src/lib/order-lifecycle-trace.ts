export type OrderLifecycleTraceEvent = {
  operation: string;
  requestSource: string;
  orderId?: string | null;
  orderNumber?: string | null;
  reason?: string | null;
  paymentStatus?: string | null;
  orderStatus?: string | null;
  expiryTimestamp?: string | null;
  expiryConditionMet?: boolean;
  isDeletedUpdated?: boolean;
  result?: string | null;
  errorType?: string | null;
  tab?: string | null;
  resultCount?: number;
  orders?: Array<Record<string, unknown>>;
};

export function traceOrderLifecycle(event: OrderLifecycleTraceEvent): void {
  // Keep trace output independent of the application's configurable Pino level.
  // Callers must pass only the whitelisted, non-customer fields above.
  console.info("[ORDER-LIFECYCLE-TRACE] " + JSON.stringify({
    timestamp: new Date().toISOString(),
    ...event,
  }));
}
