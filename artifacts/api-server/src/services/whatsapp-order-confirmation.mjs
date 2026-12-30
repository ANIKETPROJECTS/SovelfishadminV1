export const WHATSAPP_ORDER_CONFIRMATION_STATE = "flow_confirm";

export async function claimWhatsAppOrderConfirmation(sessions, sender, now = new Date()) {
  const result = await sessions.updateOne(
    { _id: String(sender), state: WHATSAPP_ORDER_CONFIRMATION_STATE },
    { $set: { state: "placing_order", updatedAt: now } },
  );
  return Number(result?.modifiedCount) > 0;
}
