export const WHATSAPP_WELCOME_HEADING: string;
export const WHATSAPP_ORDER_WEBSITE_URL: string;
export const WHATSAPP_INTERACTIVE_BODY_MAX_LENGTH: number;

export function buildWhatsAppWelcomeMenuInteractive(bodyText: string): {
  type: "button";
  body: { text: string };
  action: {
    buttons: Array<
      | { type: "cta_url"; title: string; parameters: { url: string } }
      | { type: "reply"; reply: { id: string; title: string } }
    >;
  };
};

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
