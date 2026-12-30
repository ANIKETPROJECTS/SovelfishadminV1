import { WHATSAPP_ORDER_FLOW_ENTRY_SCREEN } from "./whatsapp-flow-routing.mjs";

export function buildWhatsAppOrderFlowInteractive(bodyText, flowId, flowToken) {
  return {
    type: "flow",
    body: { text: bodyText },
    action: {
      name: "flow",
      parameters: {
        flow_message_version: "3",
        flow_id: flowId,
        flow_cta: "Fill order form",
        flow_token: flowToken,
        flow_action: "data_exchange",
      },
    },
  };
}

export function buildWhatsAppOrderFlowInitResponse(data) {
  return { screen: WHATSAPP_ORDER_FLOW_ENTRY_SCREEN, data };
}

export async function sendWhatsAppOrderFlowOrUnavailable({ sendFlow, onFailure, onUnavailable }) {
  let errorMessage = "";
  try {
    const result = await sendFlow();
    if (result?.ok) return true;
    errorMessage = String(result?.error ?? "Meta did not accept the WhatsApp Flow message.");
  } catch (error) {
    errorMessage = String(error?.message ?? error ?? "WhatsApp Flow message send failed.");
  }

  await onFailure(errorMessage.slice(0, 500));
  await onUnavailable();
  return false;
}
