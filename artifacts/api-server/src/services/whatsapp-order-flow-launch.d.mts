export function buildWhatsAppOrderFlowInteractive(
  bodyText: string,
  flowId: string,
  flowToken: string,
): Record<string, unknown>;
export function buildWhatsAppOrderFlowInitResponse<T extends Record<string, unknown>>(
  data: T,
): { screen: string; data: T };
export function buildWhatsAppOrderFlowUnavailableMessage(
  supportPhone: string,
  websiteUrl: string,
): string;
export function sendWhatsAppOrderFlowOrUnavailable(options: {
  sendFlow: () => Promise<{ ok: boolean; error?: string }>;
  onFailure: (error: string) => void | Promise<void>;
  onUnavailable: () => void | Promise<void>;
}): Promise<boolean>;
