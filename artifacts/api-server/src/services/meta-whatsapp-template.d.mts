export function buildPaymentTemplateVariables(
  templateName: "payment_successful" | "payment_failed_retry",
  values: { customerName?: unknown; amount?: unknown; orderId?: unknown },
): string[];

export function buildOrderTemplateVariables(
  templateName: "order_confirmed" | "order_out_for_delivery" | "order_delivered" | "order_cancelled",
  values: { customerName?: unknown; amount?: unknown; orderId?: unknown; items?: unknown },
): string[];

export function buildMetaWhatsAppTemplatePayload(input: {
  to: string;
  templateName: string;
  bodyParameters: unknown[];
  languageCode?: string;
}): {
  messaging_product: "whatsapp";
  recipient_type: "individual";
  to: string;
  type: "template";
  template: {
    name: string;
    language: { code: string };
    components: Array<{
      type: "body";
      parameters: Array<{ type: "text"; text: string }>;
    }>;
  };
};
