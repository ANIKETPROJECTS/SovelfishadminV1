export const WHATSAPP_ORDER_FLOW_ENTRY_SCREEN: string;
export const WHATSAPP_ORDER_FLOW_ROUTING_MODEL: Readonly<Record<string, readonly string[]>>;
export function assertWhatsAppFlowResponseAllowed(
  request: { action?: string; screen?: string },
  response: { screen?: string; [key: string]: unknown },
): { screen?: string; [key: string]: unknown };
