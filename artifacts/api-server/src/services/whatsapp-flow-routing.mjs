export const WHATSAPP_ORDER_FLOW_ENTRY_SCREEN = "ORDER_ITEM";

export const WHATSAPP_ORDER_FLOW_ROUTING_MODEL = Object.freeze({
  ORDER_ITEM: Object.freeze(["ORDER_AREA_GROUP"]),
  ORDER_AREA_GROUP: Object.freeze(["ORDER_AREA_RESULTS"]),
  ORDER_AREA_RESULTS: Object.freeze(["ORDER_DELIVERY"]),
  ORDER_DELIVERY: Object.freeze(["ORDER_REVIEW"]),
  ORDER_REVIEW: Object.freeze([]),
});

export function assertWhatsAppFlowResponseAllowed(request, response) {
  const action = String(request?.action ?? "");
  const targetScreen = String(response?.screen ?? "");
  const screenIds = Object.keys(WHATSAPP_ORDER_FLOW_ROUTING_MODEL);

  if (!screenIds.includes(targetScreen)) {
    throw new Error(`WhatsApp Flow endpoint returned unknown screen: ${targetScreen || "(empty)"}`);
  }

  if (action === "INIT") {
    if (targetScreen !== WHATSAPP_ORDER_FLOW_ENTRY_SCREEN) {
      throw new Error(`WhatsApp Flow INIT must return ${WHATSAPP_ORDER_FLOW_ENTRY_SCREEN}.`);
    }
    return response;
  }

  if (action !== "data_exchange") {
    throw new Error(`Cannot validate WhatsApp Flow response for action: ${action || "(empty)"}`);
  }

  const currentScreen = String(request?.screen ?? "");
  if (
    targetScreen !== currentScreen &&
    !WHATSAPP_ORDER_FLOW_ROUTING_MODEL[currentScreen]?.includes(targetScreen)
  ) {
    throw new Error(`WhatsApp Flow cannot route from ${currentScreen || "(empty)"} to ${targetScreen}.`);
  }

  return response;
}
