export type WhatsAppFlowArea = { name: string; [key: string]: unknown };
export type WhatsAppFlowAreaGroup = {
  id: string;
  title: string;
  areas: WhatsAppFlowArea[];
};

export function buildWhatsAppFlowAreaGroups(areas: unknown[]): WhatsAppFlowAreaGroup[];
export function getWhatsAppFlowAreaGroup(
  areas: unknown[],
  groupId: unknown,
): WhatsAppFlowAreaGroup | undefined;
export function getWhatsAppFlowAreaGroupChoices(): Array<{ id: string; title: string }>;
