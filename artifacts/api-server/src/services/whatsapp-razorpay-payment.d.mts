export type RazorpayWhatsAppPaymentLink = {
  linkId: string;
  referenceId: string;
  amount: number;
  amountPaid: number;
  currency: string;
  status: string;
  paymentId: string;
};

export function verifyRazorpayWebhookSignature(
  rawBody: Buffer,
  signature: string | undefined,
  secret: string,
): boolean;

export function parseRazorpayPaymentLinkPaidEvent(payload: unknown): RazorpayWhatsAppPaymentLink | null;
export function normalizeRazorpayPaymentLink(paymentLink: unknown): RazorpayWhatsAppPaymentLink | null;

export function validateWhatsAppPaymentLinkPaidEvent(
  orderDraft: unknown,
  payment: RazorpayWhatsAppPaymentLink | null,
): { ok: true; expectedAmount: number } | { ok: false; reason: string };

export function claimWhatsAppPaymentIntent(
  intents: { updateOne: (...args: any[]) => Promise<{ modifiedCount: number }> },
  linkId: string,
  now?: Date,
  leaseMs?: number,
): Promise<boolean>;

export function claimWhatsAppPaymentConfirmation(
  intents: { updateOne: (...args: any[]) => Promise<{ modifiedCount: number }> },
  linkId: string,
  now?: Date,
  leaseMs?: number,
): Promise<boolean>;
