export const WHATSAPP_WELCOME_HEADING: string;
export const WHATSAPP_ORDER_WEBSITE_URL: string;
export const WHATSAPP_INTERACTIVE_BODY_MAX_LENGTH: number;

export function buildWhatsAppWelcomeMenuInteractive(bodyText: string): {
  type: "button";
  body: { text: string };
  action: {
    buttons: [
      { type: "cta_url"; cta_url: { display_text: string; url: string } },
      { type: "reply"; reply: { id: string; title: string } },
    ];
  };
};

export function buildWhatsAppWelcomeReplyFallback(bodyText: string): {
  type: "button";
  body: { text: string };
  action: { buttons: Array<{ type: "reply"; reply: { id: string; title: string } }> };
};

type WhatsAppSendResult = { ok: boolean; error?: string };

export function deliverWhatsAppWelcome(input: {
  sender: string;
  bodyText: string;
  inventoryChunks?: string[];
  sendText: (sender: string, text: string) => Promise<WhatsAppSendResult>;
  sendInteractive: (sender: string, payload: Record<string, unknown>) => Promise<WhatsAppSendResult>;
  logger?: {
    info?: (obj: Record<string, unknown>, message?: string) => void;
    error: (obj: Record<string, unknown>, message?: string) => void;
  };
}): Promise<{ delivered: boolean; retryable: boolean }>;

export function buildWhatsAppWelcomeInventoryText(
  hubCatalogs: Array<{
    name?: string;
    options?: Array<{
      name?: unknown;
      kind?: unknown;
      unit?: unknown;
      price?: unknown;
      availableQuantity?: unknown;
    }>;
    error?: boolean;
  }>,
): string;

export function splitWhatsAppWelcomeText(text: string, maxLength?: number): string[];
