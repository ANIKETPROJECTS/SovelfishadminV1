export const WHATSAPP_ORDER_CONFIRMATION_STATE: "flow_confirm";

export function claimWhatsAppOrderConfirmation(
  sessions: {
    updateOne(filter: Record<string, unknown>, update: Record<string, unknown>): Promise<{ modifiedCount?: number }>;
  },
  sender: unknown,
  now?: Date,
): Promise<boolean>;
