export function verifyQuickOrderPaymentSignature(
  orderId: unknown,
  paymentId: unknown,
  signature: unknown,
  keySecret: unknown,
): boolean;

export function normalizeQuickOrderCart(
  items: unknown,
  catalogOptions: unknown[],
):
  | { error: string; code?: string }
  | {
      lines: Array<{
        option: Record<string, any>;
        quantity: number;
        price: number;
        lineTotal: number;
      }>;
      subtotal: number;
    };

export function buildQuickOrderId(istDate: string, suffix: string): string;
